                ELSE inicio > now() - interval '30 days' END)
    ORDER BY inicio
    LIMIT least(greatest(coalesce(p_limite, 10), 1), 20)
  ) t;
  RETURN v_out;
END;
$$;

-- Resuelve turno por id o folio y verifica que el teléfono coincida.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_resolver_turno(
  p_turno_id uuid,
  p_folio    text,
  p_telefono text
)
RETURNS public.salud_animal_turnos_clinica
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  SELECT * INTO v_turno
  FROM public.salud_animal_turnos_clinica
  WHERE (p_turno_id IS NOT NULL AND id = p_turno_id)
     OR (p_turno_id IS NULL
         AND folio_publico = upper(btrim(coalesce(p_folio, ''))));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CITA_NO_ENCONTRADA';
  END IF;
  IF v_turno.tutor_telefono_norm IS DISTINCT FROM
     public.salud_animal_normalizar_telefono(p_telefono) THEN
    RAISE EXCEPTION 'ACCESO_INVALIDO: el teléfono no coincide con la cita';
  END IF;
  RETURN v_turno;
END;
$$;
REVOKE ALL ON FUNCTION public.salud_animal_bot_resolver_turno(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_resolver_turno(uuid, text, text)
  TO service_role;

-- 10.3 Cancelar por WhatsApp. p_forzar=true solo para staff vía backend
--      (salta la regla de 2 h); el flujo normal del cliente va sin forzar.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_cancelar(
  p_turno_id uuid,
  p_folio    text,
  p_telefono text,
  p_motivo   text DEFAULT NULL,
  p_forzar   boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  v_turno := public.salud_animal_bot_resolver_turno(p_turno_id, p_folio, p_telefono);
  RETURN public.salud_animal_cancelar_core(
    v_turno.id, p_motivo, coalesce(p_forzar, false), 'whatsapp');
END;
$$;

-- 10.4 Reagendar por WhatsApp.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_reagendar(
  p_turno_id    uuid,
  p_folio       text,
  p_telefono    text,
  p_nueva_fecha date,
  p_nueva_hora  text,
  p_veterinario text DEFAULT NULL,
  p_forzar      boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  v_turno := public.salud_animal_bot_resolver_turno(p_turno_id, p_folio, p_telefono);
  RETURN public.salud_animal_reagendar_core(
    v_turno.id, p_nueva_fecha, p_nueva_hora, p_veterinario,
    coalesce(p_forzar, false), 'whatsapp');
END;
$$;

-- 10.5 Claim de mensaje entrante (webhook idempotente + lease).
--      claimed=false => otro worker lo tiene o ya se procesó: no responder
--      de nuevo. Reclamar de nuevo solo si error o lease vencido.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_claim_mensaje(
  p_proveedor          text,
  p_mensaje_externo_id text,
  p_telefono           text DEFAULT NULL,
  p_tipo               text DEFAULT NULL,
  p_payload_hash       text DEFAULT NULL,
  p_lease_seg          integer DEFAULT 120
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_token uuid := gen_random_uuid();
  v_row   public.salud_animal_bot_mensajes_procesados;
BEGIN
  IF nullif(btrim(coalesce(p_mensaje_externo_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: falta mensaje_externo_id';
  END IF;

  INSERT INTO public.salud_animal_bot_mensajes_procesados
    (proveedor, mensaje_externo_id, telefono_norm, tipo, payload_hash,
     estado, claim_token, claim_expires_at, intentos)
  VALUES
    (coalesce(nullif(btrim(coalesce(p_proveedor, '')), ''), 'whatsapp'),
     btrim(p_mensaje_externo_id),
     nullif(public.salud_animal_normalizar_telefono(p_telefono), ''),
     p_tipo, p_payload_hash, 'procesando', v_token,
     now() + make_interval(secs => least(greatest(coalesce(p_lease_seg, 120), 10), 3600)),
     1)
  ON CONFLICT (proveedor, mensaje_externo_id) DO UPDATE
    SET estado = 'procesando',
        claim_token = v_token,
        claim_expires_at = EXCLUDED.claim_expires_at,
        intentos = public.salud_animal_bot_mensajes_procesados.intentos + 1,
        telefono_norm = coalesce(EXCLUDED.telefono_norm,
                                 public.salud_animal_bot_mensajes_procesados.telefono_norm),
        tipo = coalesce(EXCLUDED.tipo,
                        public.salud_animal_bot_mensajes_procesados.tipo)
    WHERE public.salud_animal_bot_mensajes_procesados.estado IN ('recibido', 'error')
       OR (public.salud_animal_bot_mensajes_procesados.estado = 'procesando'
           AND public.salud_animal_bot_mensajes_procesados.claim_expires_at < now())
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    SELECT * INTO v_row
    FROM public.salud_animal_bot_mensajes_procesados
    WHERE proveedor = coalesce(nullif(btrim(coalesce(p_proveedor, '')), ''), 'whatsapp')
      AND mensaje_externo_id = btrim(p_mensaje_externo_id);
    RETURN jsonb_build_object(
      'claimed', false,
      'mensaje_id', v_row.id,
      'estado', v_row.estado,
      'intentos', v_row.intentos);
  END IF;

  RETURN jsonb_build_object(
    'claimed', true,
    'mensaje_id', v_row.id,
    'claim_token', v_token,
    'estado', v_row.estado,
    'intentos', v_row.intentos);
END;
$$;

-- 10.6 Completar mensaje reclamado (solo con su claim_token).
CREATE OR REPLACE FUNCTION public.salud_animal_bot_completar_mensaje(
  p_mensaje_id  uuid,
  p_claim_token uuid,
  p_resultado   jsonb DEFAULT NULL,
  p_error       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.salud_animal_bot_mensajes_procesados
  SET estado = CASE WHEN p_error IS NULL THEN 'procesado' ELSE 'error' END,
      resultado = p_resultado,
      error = p_error,
      procesado_at = CASE WHEN p_error IS NULL THEN now() ELSE procesado_at END,
      claim_token = NULL,
      claim_expires_at = NULL
  WHERE id = p_mensaje_id
    AND claim_token = p_claim_token
    AND estado = 'procesando';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('ok', v_count > 0);
END;
$$;

-- 10.7 Claim de sesión del bot. Si está pausada (atención humana), claimed
--      =false y pausada=true: el bot no debe responder.
--      Sesión vencida (>24 h sin actividad) se reinicia paso/contexto.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_claim_sesion(
  p_telefono  text,
  p_canal     text DEFAULT 'whatsapp',
  p_lease_seg integer DEFAULT 120
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_norm  text := public.salud_animal_normalizar_telefono(p_telefono);
  v_token uuid := gen_random_uuid();
  v_row   public.salud_animal_bot_sesiones;
BEGIN
  IF length(v_norm) <> 10 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: teléfono debe ser de 10 dígitos';
  END IF;

  INSERT INTO public.salud_animal_bot_sesiones
    (telefono, telefono_norm, canal, ultimo_mensaje_at, expira_at)
  VALUES
    (p_telefono, v_norm, coalesce(nullif(btrim(coalesce(p_canal, '')), ''), 'whatsapp'),
     now(), now() + interval '24 hours')
  ON CONFLICT (telefono_norm, canal) DO NOTHING;

  UPDATE public.salud_animal_bot_sesiones
  SET claim_token = v_token,
      claim_expires_at = now() + make_interval(
        secs => least(greatest(coalesce(p_lease_seg, 120), 10), 3600)),
      estado = 'activa',
      pausa_hasta = CASE WHEN pausa_hasta <= now() THEN NULL ELSE pausa_hasta END,
      paso = CASE WHEN expira_at IS NOT NULL AND expira_at < now()
                  THEN NULL ELSE paso END,
      contexto = CASE WHEN expira_at IS NOT NULL AND expira_at < now()
                      THEN '{}'::jsonb ELSE contexto END,
      ultimo_mensaje_at = now(),
      expira_at = now() + interval '24 hours'
  WHERE telefono_norm = v_norm
    AND canal = coalesce(nullif(btrim(coalesce(p_canal, '')), ''), 'whatsapp')
    AND (claim_token IS NULL OR claim_expires_at < now())
    AND (pausa_hasta IS NULL OR pausa_hasta <= now())
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    SELECT * INTO v_row
    FROM public.salud_animal_bot_sesiones
    WHERE telefono_norm = v_norm
      AND canal = coalesce(nullif(btrim(coalesce(p_canal, '')), ''), 'whatsapp');
    RETURN jsonb_build_object(
      'claimed', false,
      'pausada', coalesce(v_row.pausa_hasta > now(), false),
      'pausa_hasta', v_row.pausa_hasta,
      'sesion_id', v_row.id,
      'estado', v_row.estado);
  END IF;

  RETURN jsonb_build_object(
    'claimed', true,
    'pausada', false,
    'sesion_id', v_row.id,
    'claim_token', v_token,
    'paso', v_row.paso,
    'contexto', v_row.contexto,
    'version', v_row.version);
END;
$$;

-- 10.8 Actualizar sesión reclamada (paso/contexto) y liberar el claim.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_actualizar_sesion(
  p_sesion_id   uuid,
  p_claim_token uuid,
  p_paso        text DEFAULT NULL,
  p_contexto    jsonb DEFAULT NULL,
  p_estado      text DEFAULT 'activa',
  p_liberar     boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_row public.salud_animal_bot_sesiones;
BEGIN
  IF coalesce(p_estado, 'activa') NOT IN ('activa', 'cerrada') THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: estado de sesión no válido';
  END IF;
  UPDATE public.salud_animal_bot_sesiones
  SET paso = p_paso,
      contexto = coalesce(p_contexto, contexto),
      estado = coalesce(p_estado, 'activa'),
      version = version + 1,
      expira_at = now() + interval '24 hours',
      claim_token = CASE WHEN coalesce(p_liberar, true) THEN NULL ELSE claim_token END,
      claim_expires_at = CASE WHEN coalesce(p_liberar, true) THEN NULL ELSE claim_expires_at END
  WHERE id = p_sesion_id
    AND claim_token = p_claim_token
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', v_row.id IS NOT NULL, 'version', v_row.version);
END;
$$;

-- 10.9 Pausar el bot para un teléfono (atención humana) + alerta interna.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_pausar_sesion(
  p_telefono    text,
  p_minutos     integer DEFAULT 720,
  p_motivo      text DEFAULT NULL,
  p_pausada_por text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_norm text := public.salud_animal_normalizar_telefono(p_telefono);
  v_row  public.salud_animal_bot_sesiones;
BEGIN
  IF length(v_norm) <> 10 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: teléfono debe ser de 10 dígitos';
  END IF;

  INSERT INTO public.salud_animal_bot_sesiones
    (telefono, telefono_norm, canal, estado, pausa_hasta, pausa_motivo, pausada_por)
  VALUES
    (p_telefono, v_norm, 'whatsapp', 'pausada',
     now() + make_interval(mins => least(greatest(coalesce(p_minutos, 720), 1), 10080)),
     p_motivo, p_pausada_por)
  ON CONFLICT (telefono_norm, canal) DO UPDATE
    SET estado = 'pausada',
        pausa_hasta = EXCLUDED.pausa_hasta,
        pausa_motivo = EXCLUDED.pausa_motivo,
        pausada_por = EXCLUDED.pausada_por,
        claim_token = NULL,
        claim_expires_at = NULL
  RETURNING * INTO v_row;

  PERFORM public.salud_animal_crear_alerta(
    'bot_pausa', 'baja',
    'Bot en pausa para ' || v_norm,
    format('Atención humana hasta %s.%s%s', v_row.pausa_hasta,
           CASE WHEN p_pausada_por IS NOT NULL THEN ' Pausado por: ' || p_pausada_por || '.' ELSE '' END,
           CASE WHEN p_motivo IS NOT NULL THEN ' Motivo: ' || p_motivo ELSE '' END),
    NULL, NULL, p_telefono, NULL,
    jsonb_build_object('pausa_hasta', v_row.pausa_hasta),
    'bot_pausa:' || v_norm || ':' || to_char(now(), 'YYYYMMDDHH24MI'));

  RETURN jsonb_build_object(
    'sesion_id', v_row.id, 'estado', v_row.estado,
    'pausa_hasta', v_row.pausa_hasta);
END;
$$;

-- 10.10 Reanudar el bot para un teléfono.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_reanudar_sesion(
  p_telefono text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_norm text := public.salud_animal_normalizar_telefono(p_telefono);
  v_row  public.salud_animal_bot_sesiones;
BEGIN
  UPDATE public.salud_animal_bot_sesiones
  SET estado = 'activa', pausa_hasta = NULL, pausa_motivo = NULL,
      pausada_por = NULL, claim_token = NULL, claim_expires_at = NULL
  WHERE telefono_norm = v_norm AND canal = 'whatsapp'
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', v_row.id IS NOT NULL, 'estado', v_row.estado);
END;
$$;

-- 10.11 Claim del outbox para el worker de envío (lease + SKIP LOCKED).
--       Antes cancela mensajes obsoletos (confirmación/recordatorio de una
--       cita ya cancelada/completada no se envían).
CREATE OR REPLACE FUNCTION public.salud_animal_claim_outbox(
  p_limite    integer DEFAULT 20,
  p_lease_seg integer DEFAULT 120,
  p_tipos     text[] DEFAULT NULL
)
RETURNS SETOF public.salud_animal_outbox_whatsapp
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  UPDATE public.salud_animal_outbox_whatsapp o
  SET estado = 'cancelado', claim_token = NULL, claim_expires_at = NULL
  FROM public.salud_animal_turnos_clinica t
  WHERE o.turno_id = t.id
    AND o.estado IN ('pendiente', 'error')
    AND (
      (o.tipo IN ('confirmacion', 'recordatorio', 'reagendada')
       AND t.estado IN ('cancelled', 'completed', 'no_show'))
      OR (o.tipo = 'recordatorio' AND t.inicio IS NOT NULL
          AND o.dedupe_key <> 'recordatorio:' || t.id::text || ':'
              || extract(epoch FROM t.inicio)::bigint::text)
    );

  RETURN QUERY
  WITH candidatos AS (
    SELECT o.id
    FROM public.salud_animal_outbox_whatsapp o
