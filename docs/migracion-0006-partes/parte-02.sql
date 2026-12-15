  DO UPDATE SET contador = public.salud_animal_rate_limit_publico.contador + 1
  RETURNING contador INTO v_contador;

  IF v_contador > p_max THEN
    RAISE EXCEPTION 'RATE_LIMIT: demasiados intentos, espera unos minutos';
  END IF;
END;
$$;

-- Representación segura de un turno (nunca token_hash ni idempotency_key).
CREATE OR REPLACE FUNCTION public.salud_animal_turno_json(
  p_turno public.salud_animal_turnos_clinica
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT jsonb_build_object(
    'turno_id',            p_turno.id,
    'folio',               p_turno.folio_publico,
    'estado',              p_turno.estado,
    'source',              p_turno.source,
    'fecha',               p_turno.fecha,
    'hora',                p_turno.hora,
    'inicio',              p_turno.inicio,
    'fin',                 p_turno.fin,
    'duracion_min',        p_turno.duracion_min,
    'veterinario',         p_turno.veterinario,
    'motivo',              p_turno.motivo,
    'notas',               p_turno.notas,
    'tutor_nombre',        p_turno.tutor_nombre,
    'tutor_telefono',      coalesce(p_turno.tutor_telefono, p_turno.whatsapp_phone),
    'mascota_nombre',      p_turno.mascota_nombre,
    'especie',             p_turno.especie,
    'raza',                p_turno.raza,
    'cliente_provisional', p_turno.cliente_provisional,
    'paciente_id',         p_turno.paciente_id,
    'confirmada_at',       p_turno.confirmada_at,
    'cancelada_at',        p_turno.cancelada_at,
    'veces_reagendada',    p_turno.veces_reagendada,
    'created_at',          p_turno.created_at,
    'updated_at',          p_turno.updated_at
  )
$$;

-- Crea alerta interna (idempotente por dedupe_key). Devuelve su id.
CREATE OR REPLACE FUNCTION public.salud_animal_crear_alerta(
  p_tipo           text,
  p_severidad      text,
  p_titulo         text,
  p_mensaje        text,
  p_turno_id       uuid DEFAULT NULL,
  p_tutor_nombre   text DEFAULT NULL,
  p_tutor_telefono text DEFAULT NULL,
  p_mascota_nombre text DEFAULT NULL,
  p_metadata       jsonb DEFAULT '{}'::jsonb,
  p_dedupe_key     text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.salud_animal_alertas_internas
    (tipo, severidad, titulo, mensaje, turno_id, tutor_nombre,
     tutor_telefono, mascota_nombre, metadata, dedupe_key)
  VALUES
    (p_tipo, coalesce(p_severidad, 'media'), p_titulo, p_mensaje, p_turno_id,
     p_tutor_nombre, p_tutor_telefono, p_mascota_nombre,
     coalesce(p_metadata, '{}'::jsonb), p_dedupe_key)
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL AND p_dedupe_key IS NOT NULL THEN
    SELECT id INTO v_id
    FROM public.salud_animal_alertas_internas
    WHERE dedupe_key = p_dedupe_key;
  END IF;
  RETURN v_id;
END;
$$;

-- Encola un WhatsApp saliente (idempotente por dedupe_key).
-- El payload NUNCA lleva el token público en claro.
CREATE OR REPLACE FUNCTION public.salud_animal_encolar_whatsapp(
  p_tipo          text,
  p_telefono      text,
  p_plantilla     text,
  p_payload       jsonb,
  p_dedupe_key    text,
  p_turno_id      uuid DEFAULT NULL,
  p_alerta_id     uuid DEFAULT NULL,
  p_programado_para timestamptz DEFAULT now()
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_id   uuid;
  v_norm text := public.salud_animal_normalizar_telefono(p_telefono);
BEGIN
  IF v_norm = '' OR length(v_norm) <> 10 THEN
    RETURN NULL;  -- sin teléfono válido no se encola (no rompe la cita)
  END IF;

  INSERT INTO public.salud_animal_outbox_whatsapp
    (turno_id, alerta_id, telefono, telefono_norm, tipo, plantilla,
     payload, dedupe_key, programado_para)
  VALUES
    (p_turno_id, p_alerta_id, p_telefono, v_norm, p_tipo, p_plantilla,
     coalesce(p_payload, '{}'::jsonb), p_dedupe_key,
     coalesce(p_programado_para, now()))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id
    FROM public.salud_animal_outbox_whatsapp
    WHERE dedupe_key = p_dedupe_key;
  END IF;
  RETURN v_id;
END;
$$;

-- Payload estándar de WhatsApp para un turno.
CREATE OR REPLACE FUNCTION public.salud_animal_payload_turno(
  p_turno public.salud_animal_turnos_clinica,
  p_texto text
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT jsonb_build_object(
    'folio',          p_turno.folio_publico,
    'tutor_nombre',   p_turno.tutor_nombre,
    'mascota_nombre', p_turno.mascota_nombre,
    'veterinario',    p_turno.veterinario,
    'fecha',          p_turno.fecha,
    'hora',           p_turno.hora,
    'inicio',         p_turno.inicio,
    'texto',          p_texto
  )
$$;

-- Agendar (núcleo compartido portal/bot). Confirmación automática.
-- Devuelve turno_json + token_publico (solo en la creación; en replay de
-- idempotencia token_publico = null porque solo se guarda el hash).
CREATE OR REPLACE FUNCTION public.salud_animal_agendar_core(
  p_source          text,
  p_veterinario     text,
  p_fecha           date,
  p_hora            text,
  p_tutor_nombre    text,
  p_tutor_telefono  text,
  p_mascota_nombre  text,
  p_especie         text,
  p_raza            text,
  p_motivo          text,
  p_notas           text,
  p_paciente_id     uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_inicio    timestamptz;
  v_norm      text := public.salud_animal_normalizar_telefono(p_tutor_telefono);
  v_turno     public.salud_animal_turnos_clinica;
  v_token     text;
  v_intento   integer;
  v_constraint text;
BEGIN
  IF nullif(btrim(coalesce(p_veterinario, '')), '') IS NULL THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: falta el veterinario';
  END IF;
  IF length(btrim(coalesce(p_tutor_nombre, ''))) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: nombre del tutor no válido';
  END IF;
  IF length(btrim(coalesce(p_mascota_nombre, ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: nombre de la mascota no válido';
  END IF;
  IF length(v_norm) <> 10 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: teléfono debe ser de 10 dígitos';
  END IF;
  IF length(coalesce(p_motivo, '')) > 300 OR length(coalesce(p_notas, '')) > 1000 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: motivo/notas demasiado largos';
  END IF;

  v_inicio := public.salud_animal_validar_horario_consulta(p_fecha, p_hora, 60);

  -- Replay de idempotencia: mismo turno, sin re-emitir token.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_turno
    FROM public.salud_animal_turnos_clinica
    WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_turno.tutor_telefono_norm IS DISTINCT FROM v_norm THEN
        RAISE EXCEPTION 'IDEMPOTENCIA_CONFLICTO: la clave ya se usó con otro teléfono';
      END IF;
      RETURN public.salud_animal_turno_json(v_turno)
             || jsonb_build_object('token_publico', NULL,
                                   'idempotent_replay', true);
    END IF;
  END IF;

  v_intento := 0;
  LOOP
    v_intento := v_intento + 1;
    v_token := encode(gen_random_bytes(32), 'hex');
    BEGIN
      INSERT INTO public.salud_animal_turnos_clinica (
        paciente_id, fecha, hora, veterinario, motivo, estado, notas, source,
        whatsapp_phone, duracion_min,
        tutor_nombre, tutor_telefono, mascota_nombre, especie, raza,
        cliente_provisional, folio_publico, public_token_hash,
        public_token_expires_at, idempotency_key, confirmada_at
      ) VALUES (
        p_paciente_id, p_fecha, btrim(p_hora), btrim(p_veterinario),
        coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'Consulta'),
        'confirmed', nullif(btrim(coalesce(p_notas, '')), ''), p_source,
        CASE WHEN p_source = 'whatsapp' THEN p_tutor_telefono ELSE NULL END,
        60,
        btrim(p_tutor_nombre), p_tutor_telefono, btrim(p_mascota_nombre),
        nullif(btrim(coalesce(p_especie, '')), ''),
        nullif(btrim(coalesce(p_raza, '')), ''),
        p_paciente_id IS NULL,
        'SA-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
        public.salud_animal_hash_token(v_token),
        greatest(v_inicio + interval '30 days', now() + interval '30 days'),
        p_idempotency_key, now()
      )
      RETURNING * INTO v_turno;
      EXIT;
    EXCEPTION
      WHEN exclusion_violation THEN
        RAISE EXCEPTION 'HORARIO_OCUPADO: ese horario ya está ocupado con %',
          btrim(p_veterinario);
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'uq_salud_animal_turnos_idempotency'
           AND p_idempotency_key IS NOT NULL THEN
          SELECT * INTO v_turno
          FROM public.salud_animal_turnos_clinica
          WHERE idempotency_key = p_idempotency_key;
          RETURN public.salud_animal_turno_json(v_turno)
                 || jsonb_build_object('token_publico', NULL,
                                       'idempotent_replay', true);
        ELSIF v_intento >= 3 THEN
          RAISE;
        END IF;
        -- colisión de folio/token (improbable): reintentar con valores nuevos
    END;
  END LOOP;

  -- Alerta interna + confirmación por WhatsApp, misma transacción.
  PERFORM public.salud_animal_crear_alerta(
    'nueva_cita',
    CASE WHEN v_turno.fecha = (now() AT TIME ZONE 'America/Mexico_City')::date
         THEN 'alta' ELSE 'media' END,
    'Nueva cita confirmada ' || v_turno.folio_publico,
    format('%s (%s) con %s el %s a las %s. Origen: %s.%s',
           v_turno.mascota_nombre, v_turno.tutor_nombre, v_turno.veterinario,
           v_turno.fecha, v_turno.hora, v_turno.source,
           CASE WHEN v_turno.cliente_provisional
                THEN ' Cliente provisional: vincular paciente a mano.' ELSE '' END),
    v_turno.id, v_turno.tutor_nombre, v_turno.tutor_telefono,
    v_turno.mascota_nombre,
    jsonb_build_object('source', v_turno.source,
                       'cliente_provisional', v_turno.cliente_provisional),
    'nueva_cita:' || v_turno.id::text
  );

  PERFORM public.salud_animal_encolar_whatsapp(
    'confirmacion', v_turno.tutor_telefono, 'cita_confirmada',
    public.salud_animal_payload_turno(v_turno,
      format('Hola %s, tu cita para %s quedó confirmada el %s a las %s con %s. Folio %s. '
             'Si necesitas cancelar o reagendar, hazlo con al menos 2 horas de anticipación.',
             v_turno.tutor_nombre, v_turno.mascota_nombre, v_turno.fecha,
             v_turno.hora, v_turno.veterinario, v_turno.folio_publico)),
    'confirmacion:' || v_turno.id::text,
    v_turno.id, NULL, now()
  );

  RETURN public.salud_animal_turno_json(v_turno)
         || jsonb_build_object('token_publico', v_token,
                               'idempotent_replay', false);
END;
$$;

-- Cancelar (núcleo). p_forzar solo lo usan rutas service_role (bot/staff).
CREATE OR REPLACE FUNCTION public.salud_animal_cancelar_core(
  p_turno_id uuid,
  p_motivo   text,
  p_forzar   boolean,
  p_origen   text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  SELECT * INTO v_turno
  FROM public.salud_animal_turnos_clinica
  WHERE id = p_turno_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CITA_NO_ENCONTRADA';
  END IF;

  IF v_turno.estado = 'cancelled' THEN
    RETURN public.salud_animal_turno_json(v_turno)
           || jsonb_build_object('ya_estaba_cancelada', true);
  END IF;
  IF v_turno.estado NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'ESTADO_NO_CANCELABLE: la cita está en estado %', v_turno.estado;
  END IF;
  IF NOT coalesce(p_forzar, false)
     AND v_turno.inicio IS NOT NULL
     AND v_turno.inicio - now() < interval '2 hours' THEN
    RAISE EXCEPTION 'ANTICIPACION_INSUFICIENTE: solo se cancela hasta 2 horas antes; llama a la clínica';
  END IF;

  UPDATE public.salud_animal_turnos_clinica
  SET estado = 'cancelled',
      cancelada_at = now(),
      motivo_cancelacion = nullif(btrim(coalesce(p_motivo, '')), '')
  WHERE id = p_turno_id
  RETURNING * INTO v_turno;

  -- Mensajes ya encolados de esta cita dejan de tener sentido.
  UPDATE public.salud_animal_outbox_whatsapp
  SET estado = 'cancelado', claim_token = NULL, claim_expires_at = NULL
  WHERE turno_id = p_turno_id
    AND tipo IN ('confirmacion', 'recordatorio', 'reagendada')
    AND estado IN ('pendiente', 'error');

  PERFORM public.salud_animal_crear_alerta(
    'cancelacion', 'media',
    'Cita cancelada ' || v_turno.folio_publico,
    format('%s (%s) canceló su cita del %s a las %s con %s. Origen: %s.%s',
           v_turno.mascota_nombre, v_turno.tutor_nombre, v_turno.fecha,
           v_turno.hora, v_turno.veterinario, p_origen,
           CASE WHEN v_turno.motivo_cancelacion IS NOT NULL
                THEN ' Motivo: ' || v_turno.motivo_cancelacion ELSE '' END),
    v_turno.id, v_turno.tutor_nombre, v_turno.tutor_telefono,
    v_turno.mascota_nombre,
    jsonb_build_object('origen', p_origen),
    'cancelacion:' || v_turno.id::text
  );

  PERFORM public.salud_animal_encolar_whatsapp(
    'cancelacion', v_turno.tutor_telefono, 'cita_cancelada',
    public.salud_animal_payload_turno(v_turno,
      format('Hola %s, tu cita para %s del %s a las %s quedó cancelada. Folio %s.',
             v_turno.tutor_nombre, v_turno.mascota_nombre, v_turno.fecha,
             v_turno.hora, v_turno.folio_publico)),
    'cancelacion:' || v_turno.id::text,
    v_turno.id, NULL, now()
  );

  RETURN public.salud_animal_turno_json(v_turno)
         || jsonb_build_object('ya_estaba_cancelada', false);
END;
$$;

-- Reagendar (núcleo): mismo turno/folio/token; reinicia recordatorio.
CREATE OR REPLACE FUNCTION public.salud_animal_reagendar_core(
  p_turno_id     uuid,
  p_nueva_fecha  date,
  p_nueva_hora   text,
  p_veterinario  text,
  p_forzar       boolean,
  p_origen       text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno        public.salud_animal_turnos_clinica;
  v_antes        text;
  v_nuevo_inicio timestamptz;
BEGIN
  SELECT * INTO v_turno
  FROM public.salud_animal_turnos_clinica
