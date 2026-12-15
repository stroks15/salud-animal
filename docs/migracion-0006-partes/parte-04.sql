RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_norm     text := public.salud_animal_normalizar_telefono(p_tutor_telefono);
  v_dedupe   text;
  v_alerta_id uuid;
  v_folio    text;
  v_replay   boolean := false;
BEGIN
  IF length(btrim(coalesce(p_tutor_nombre, ''))) NOT BETWEEN 2 AND 120
     OR length(btrim(coalesce(p_mascota_nombre, ''))) NOT BETWEEN 1 AND 80
     OR length(v_norm) <> 10
     OR length(coalesce(p_descripcion, '')) > 1000 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: revisa nombre, mascota, teléfono (10 dígitos) y descripción';
  END IF;

  PERFORM public.salud_animal_rate_limit_check(
    'portal_urgencia:' || v_norm, 'portal_urgencia', 3, 3600);

  v_dedupe := CASE
    WHEN nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL THEN NULL
    ELSE 'urgencia:portal:' || btrim(p_idempotency_key) END;
  IF v_dedupe IS NOT NULL THEN
    SELECT true INTO v_replay
    FROM public.salud_animal_alertas_internas
    WHERE dedupe_key = v_dedupe;
    v_replay := coalesce(v_replay, false);
  END IF;

  v_alerta_id := public.salud_animal_crear_alerta(
    'urgencia', 'critica',
    'URGENCIA: ' || btrim(p_mascota_nombre),
    format('Urgencia reportada por %s (%s) para %s%s.%s',
           btrim(p_tutor_nombre), p_tutor_telefono, btrim(p_mascota_nombre),
           CASE WHEN nullif(btrim(coalesce(p_especie, '')), '') IS NOT NULL
                THEN ' (' || btrim(p_especie) || ')' ELSE '' END,
           CASE WHEN nullif(btrim(coalesce(p_descripcion, '')), '') IS NOT NULL
                THEN ' Descripción: ' || btrim(p_descripcion) ELSE '' END),
    NULL, btrim(p_tutor_nombre), p_tutor_telefono, btrim(p_mascota_nombre),
    jsonb_build_object('source', 'portal', 'especie', p_especie,
                       'descripcion', p_descripcion),
    v_dedupe);

  SELECT folio INTO v_folio
  FROM public.salud_animal_alertas_internas
  WHERE id = v_alerta_id;

  PERFORM public.salud_animal_encolar_whatsapp(
    'urgencia_acuse', p_tutor_telefono, 'urgencia_recibida',
    jsonb_build_object(
      'folio_alerta', v_folio,
      'tutor_nombre', btrim(p_tutor_nombre),
      'mascota_nombre', btrim(p_mascota_nombre),
      'texto', format('Hola %s, recibimos tu urgencia para %s (folio %s). '
                      'El equipo la está revisando ahora; si es una emergencia '
                      'que pone en riesgo su vida, llama de inmediato a la clínica.',
                      btrim(p_tutor_nombre), btrim(p_mascota_nombre), v_folio)),
    'urgencia_acuse:' || v_alerta_id::text,
    NULL, v_alerta_id, now());

  RETURN jsonb_build_object(
    'alerta_id', v_alerta_id,
    'folio_alerta', v_folio,
    'idempotent_replay', v_replay,
    'mensaje', 'Urgencia registrada. El equipo fue alertado de inmediato.');
END;
$$;

-- Grants RPC públicas: anon y authenticated pueden ejecutar; nadie más.
REVOKE ALL ON FUNCTION public.salud_animal_portal_disponibilidad(text, date, date)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_portal_agendar(text, date, text, text, text, text, text, text, text, text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_portal_consultar(text, text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_portal_cancelar(text, text, text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_portal_reagendar(text, text, text, date, text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_portal_urgencia(text, text, text, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_disponibilidad(text, date, date)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_agendar(text, date, text, text, text, text, text, text, text, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_consultar(text, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_cancelar(text, text, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_reagendar(text, text, text, date, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_urgencia(text, text, text, text, text, text)
  TO anon, authenticated, service_role;


-- 9.7 Contrato usado por el frontend público (/agendar y /cita/<token>).
--     El cliente no elige veterinario ni escribe folio: hay una sola agenda
--     y el enlace lleva un token aleatorio; además se exige el teléfono.
CREATE OR REPLACE FUNCTION public.salud_animal_estado_publico(p_estado text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT CASE lower(btrim(coalesce(p_estado, '')))
    WHEN 'confirmed' THEN 'confirmada'
    WHEN 'pending' THEN 'pendiente'
    WHEN 'cancelled' THEN 'cancelada'
    WHEN 'completed' THEN 'completada'
    WHEN 'in_progress' THEN 'en_consulta'
    WHEN 'no_show' THEN 'no_asistio'
    ELSE lower(btrim(coalesce(p_estado, '')))
  END
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_portal_autenticar_token(
  p_token text,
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
  WHERE public_token_hash = public.salud_animal_hash_token(coalesce(p_token, ''))
    AND public_token_expires_at > now()
    AND tutor_telefono_norm =
        public.salud_animal_normalizar_telefono(p_telefono);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCESO_INVALIDO: enlace o teléfono no coinciden, o el acceso venció';
  END IF;
  RETURN v_turno;
END;
$$;
REVOKE ALL ON FUNCTION public.salud_animal_portal_autenticar_token(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_autenticar_token(text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.salud_animal_disponibilidad_publica(
  p_fecha date
)
RETURNS TABLE (hora text, disponible boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
  SELECT d.hora, d.disponible
  FROM public.salud_animal_portal_disponibilidad('Veterinaria', p_fecha, p_fecha) d
  ORDER BY d.hora
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_agendar_cita_publica(
  p_tutor_nombre text,
  p_tutor_telefono text,
  p_mascota_nombre text,
  p_especie text,
  p_raza text,
  p_motivo text,
  p_fecha date,
  p_hora text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v jsonb;
BEGIN
  v := public.salud_animal_portal_agendar(
    'Veterinaria', p_fecha, p_hora, p_tutor_nombre, p_tutor_telefono,
    p_mascota_nombre, p_especie, p_raza, p_motivo, NULL, p_idempotency_key);
  RETURN jsonb_build_object(
    'cita_id', v -> 'turno_id',
    'folio', v -> 'folio',
    'fecha', v -> 'fecha',
    'hora', v -> 'hora',
    'estado', public.salud_animal_estado_publico(v ->> 'estado'),
    -- En un replay idempotente el token no se puede reemitir (solo hay hash).
    'token', v -> 'token_publico',
    'idempotent_replay', coalesce((v ->> 'idempotent_replay')::boolean, false)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_consultar_cita_publica(
  p_token text,
  p_telefono text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
  v jsonb;
BEGIN
  PERFORM public.salud_animal_rate_limit_check(
    'portal_consultar_token:' ||
      public.salud_animal_normalizar_telefono(p_telefono),
    'portal_consultar', 30, 3600);
  v_turno := public.salud_animal_portal_autenticar_token(p_token, p_telefono);
  v := public.salud_animal_turno_json(v_turno);
  RETURN jsonb_build_object(
    'folio', v -> 'folio',
    'tutor_nombre', v -> 'tutor_nombre',
    'mascota_nombre', v -> 'mascota_nombre',
    'especie', v -> 'especie',
    'raza', v -> 'raza',
    'motivo', v -> 'motivo',
    'fecha', v -> 'fecha',
    'hora', v -> 'hora',
    'estado', public.salud_animal_estado_publico(v ->> 'estado'),
    'puede_modificar',
      v_turno.estado IN ('pending', 'confirmed')
      AND v_turno.inicio IS NOT NULL
      AND v_turno.inicio - now() >= interval '2 hours'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_cancelar_cita_publica(
  p_token text,
  p_telefono text,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
  v jsonb;
BEGIN
  PERFORM public.salud_animal_rate_limit_check(
    'portal_cancelar_token:' ||
      public.salud_animal_normalizar_telefono(p_telefono),
    'portal_cancelar', 20, 3600);
  v_turno := public.salud_animal_portal_autenticar_token(p_token, p_telefono);
  v := public.salud_animal_cancelar_core(v_turno.id, p_motivo, false, 'portal');
  RETURN jsonb_build_object(
    'folio', v -> 'folio',
    'estado', public.salud_animal_estado_publico(v ->> 'estado')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_reagendar_cita_publica(
  p_token text,
  p_telefono text,
  p_fecha date,
  p_hora text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
  v jsonb;
BEGIN
  PERFORM public.salud_animal_rate_limit_check(
    'portal_reagendar_token:' ||
      public.salud_animal_normalizar_telefono(p_telefono),
    'portal_reagendar', 20, 3600);
  v_turno := public.salud_animal_portal_autenticar_token(p_token, p_telefono);
  v := public.salud_animal_reagendar_core(
    v_turno.id, p_fecha, p_hora, NULL, false, 'portal');
  RETURN jsonb_build_object(
    'folio', v -> 'folio',
    'fecha', v -> 'fecha',
    'hora', v -> 'hora',
    'estado', public.salud_animal_estado_publico(v ->> 'estado')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_registrar_urgencia_publica(
  p_tutor_nombre text,
  p_tutor_telefono text,
  p_mascota_nombre text,
  p_descripcion text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v jsonb;
BEGIN
  v := public.salud_animal_portal_urgencia(
    p_tutor_nombre, p_tutor_telefono, p_mascota_nombre,
    NULL, p_descripcion, NULL);
  RETURN v || jsonb_build_object('estado', 'pendiente');
END;
$$;

REVOKE ALL ON FUNCTION public.salud_animal_disponibilidad_publica(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_agendar_cita_publica(text, text, text, text, text, text, date, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_consultar_cita_publica(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_cancelar_cita_publica(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_reagendar_cita_publica(text, text, date, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.salud_animal_registrar_urgencia_publica(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.salud_animal_disponibilidad_publica(date)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_agendar_cita_publica(text, text, text, text, text, text, date, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_consultar_cita_publica(text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_cancelar_cita_publica(text, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_reagendar_cita_publica(text, text, date, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_registrar_urgencia_publica(text, text, text, text)
  TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 10. RPC internas del bot/worker — SOLO service_role.
--     El backend del bot usa la service key; nunca exponerla en el front.
-- ----------------------------------------------------------------------------

-- 10.1 Agendar por WhatsApp (identidad = teléfono del chat).
--      paciente_id solo si el backend ya lo vinculó con certeza; si no,
--      cliente provisional. Devuelve token_publico al backend (service_role)
--      por si quiere mandar el enlace de gestión en la respuesta directa.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_agendar(
  p_veterinario     text,
  p_fecha           date,
  p_hora            text,
  p_tutor_nombre    text,
  p_tutor_telefono  text,
  p_mascota_nombre  text,
  p_especie         text DEFAULT NULL,
  p_raza            text DEFAULT NULL,
  p_motivo          text DEFAULT 'Consulta',
  p_notas           text DEFAULT NULL,
  p_paciente_id     uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  RETURN public.salud_animal_agendar_core(
    'whatsapp', p_veterinario, p_fecha, p_hora, p_tutor_nombre,
    p_tutor_telefono, p_mascota_nombre, p_especie, p_raza, p_motivo,
    p_notas, p_paciente_id,
    CASE WHEN nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL
         THEN NULL ELSE 'whatsapp:' || btrim(p_idempotency_key) END);
END;
$$;

-- 10.2 Consultar citas por teléfono (para "¿cómo va mi cita?" del bot).
CREATE OR REPLACE FUNCTION public.salud_animal_bot_consultar_por_telefono(
  p_telefono     text,
  p_solo_futuras boolean DEFAULT true,
  p_limite       integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_norm text := public.salud_animal_normalizar_telefono(p_telefono);
  v_out  jsonb;
BEGIN
  IF length(v_norm) <> 10 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: teléfono debe ser de 10 dígitos';
  END IF;
  SELECT coalesce(jsonb_agg(public.salud_animal_turno_json(t)
                            ORDER BY t.inicio), '[]'::jsonb)
  INTO v_out
  FROM (
    SELECT *
    FROM public.salud_animal_turnos_clinica
    WHERE tutor_telefono_norm = v_norm
      AND estado IN ('pending', 'confirmed', 'in_progress')
      AND inicio IS NOT NULL
      AND (CASE WHEN coalesce(p_solo_futuras, true)
                THEN inicio > now()
