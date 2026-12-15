  WHERE id = p_turno_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CITA_NO_ENCONTRADA';
  END IF;
  IF v_turno.estado NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'ESTADO_NO_REAGENDABLE: la cita está en estado %', v_turno.estado;
  END IF;
  IF NOT coalesce(p_forzar, false)
     AND v_turno.inicio IS NOT NULL
     AND v_turno.inicio - now() < interval '2 hours' THEN
    RAISE EXCEPTION 'ANTICIPACION_INSUFICIENTE: solo se reagenda hasta 2 horas antes; llama a la clínica';
  END IF;

  v_nuevo_inicio := public.salud_animal_validar_horario_consulta(
                      p_nueva_fecha, p_nueva_hora, 60);
  v_antes := format('%s %s con %s', v_turno.fecha, v_turno.hora, v_turno.veterinario);

  BEGIN
    UPDATE public.salud_animal_turnos_clinica
    SET fecha = p_nueva_fecha,
        hora = btrim(p_nueva_hora),
        veterinario = coalesce(nullif(btrim(coalesce(p_veterinario, '')), ''),
                               veterinario),
        duracion_min = 60,
        estado = 'confirmed',
        reagendada_at = now(),
        veces_reagendada = veces_reagendada + 1,
        reminder_sent_at = NULL,
        public_token_expires_at = greatest(
          coalesce(public_token_expires_at, now()),
          v_nuevo_inicio + interval '30 days')
    WHERE id = p_turno_id
    RETURNING * INTO v_turno;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'HORARIO_OCUPADO: ese horario ya está ocupado';
  END;

  -- El recordatorio del horario anterior queda obsoleto; se borra el no
  -- enviado para que claim_recordatorios genere uno nuevo (dedupe por
  -- turno+inicio) incluso si se regresa al horario original. Una
  -- confirmación aún no enviada también sobra: el aviso de reagendada
  -- hace sus veces.
  DELETE FROM public.salud_animal_outbox_whatsapp
  WHERE turno_id = p_turno_id
    AND tipo = 'recordatorio'
    AND estado IN ('pendiente', 'error');
  UPDATE public.salud_animal_outbox_whatsapp
  SET estado = 'cancelado', claim_token = NULL, claim_expires_at = NULL
  WHERE turno_id = p_turno_id
    AND tipo = 'confirmacion'
    AND estado IN ('pendiente', 'error');

  PERFORM public.salud_animal_crear_alerta(
    'reagendada', 'media',
    'Cita reagendada ' || v_turno.folio_publico,
    format('%s (%s) reagendó: antes %s; ahora %s a las %s con %s. Origen: %s.',
           v_turno.mascota_nombre, v_turno.tutor_nombre, v_antes,
           v_turno.fecha, v_turno.hora, v_turno.veterinario, p_origen),
    v_turno.id, v_turno.tutor_nombre, v_turno.tutor_telefono,
    v_turno.mascota_nombre,
    jsonb_build_object('origen', p_origen, 'antes', v_antes),
    'reagendada:' || v_turno.id::text || ':' || v_turno.veces_reagendada::text
  );

  PERFORM public.salud_animal_encolar_whatsapp(
    'reagendada', v_turno.tutor_telefono, 'cita_reagendada',
    public.salud_animal_payload_turno(v_turno,
      format('Hola %s, tu cita para %s quedó reagendada para el %s a las %s con %s. Folio %s.',
             v_turno.tutor_nombre, v_turno.mascota_nombre, v_turno.fecha,
             v_turno.hora, v_turno.veterinario, v_turno.folio_publico)),
    'reagendada:' || v_turno.id::text || ':' || v_turno.veces_reagendada::text,
    v_turno.id, NULL, now()
  );

  RETURN public.salud_animal_turno_json(v_turno);
END;
$$;

-- El núcleo no es invocable directo por anon/authenticated.
REVOKE ALL ON FUNCTION public.salud_animal_rate_limit_check(text, text, integer, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_turno_json(public.salud_animal_turnos_clinica)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_crear_alerta(text, text, text, text, uuid, text, text, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_encolar_whatsapp(text, text, text, jsonb, text, uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_payload_turno(public.salud_animal_turnos_clinica, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_agendar_core(text, text, date, text, text, text, text, text, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_cancelar_core(uuid, text, boolean, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_reagendar_core(uuid, date, text, text, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salud_animal_crear_alerta(text, text, text, text, uuid, text, text, text, jsonb, text)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 8. Vista vw_turnos (snapshot con coalesce; sin token_hash)
--    DROP+CREATE porque CREATE OR REPLACE no permite cambiar columnas
--    existentes. Si otra vista depende de vw_turnos, el DROP falla sin
--    CASCADE (a propósito): revisar dependencias antes de aplicar.
--    security_invoker: respeta la RLS de quien consulta.
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.vw_turnos;
CREATE VIEW public.vw_turnos
WITH (security_invoker = true) AS
SELECT
  t.id,
  t.paciente_id,
  t.fecha,
  t.hora,
  t.inicio,
  t.fin,
  t.duracion_min,
  t.veterinario,
  t.motivo,
  t.estado,
  t.source,
  t.notas,
  coalesce(t.tutor_nombre, '')                       AS tutor_nombre,
  coalesce(t.tutor_telefono, t.whatsapp_phone, '')   AS tutor_telefono,
  coalesce(t.mascota_nombre, '')                     AS mascota_nombre,
  coalesce(t.especie, '')                            AS especie,
  coalesce(t.raza, '')                               AS raza,
  t.cliente_provisional,
  t.folio_publico,
  t.confirmada_at,
  t.cancelada_at,
  t.motivo_cancelacion,
  t.reagendada_at,
  t.veces_reagendada,
  t.reminder_sent_at,
  t.created_at,
  t.updated_at
FROM public.salud_animal_turnos_clinica t;

COMMENT ON VIEW public.vw_turnos IS
  'Turnos con snapshot del cliente provisional (coalesce). Solo personal authenticated; anon sin acceso.';

-- Vista que realmente lee la app React. Se conservan las columnas y el
-- orden de la 0005 y se añaden al final duración/snapshot/folio. Para un
-- cliente provisional (paciente_id NULL) el nombre visible sale del
-- snapshot, sin vincularlo automáticamente a una ficha existente.
CREATE OR REPLACE VIEW public.salud_animal_vw_turnos_clinica AS
SELECT a.id, a.paciente_id AS "patientId",
  coalesce(p.nombre, a.mascota_nombre, 'Paciente') AS "patientName",
  coalesce(p.especie, a.especie) AS species,
  coalesce(p.raza, a.raza) AS breed,
  coalesce(t.nombre, a.tutor_nombre) AS "ownerName",
  a.veterinario AS "vetName",
  to_char(a.fecha, 'YYYY-MM-DD') AS date, a.hora AS "time",
  a.motivo AS reason, a.estado AS status, a.notas AS notes,
  a.source, coalesce(a.whatsapp_phone, a.tutor_telefono) AS "whatsappPhone",
  a.reminder_sent_at AS "reminderSentAt", a.created_at AS "createdAt",
  a.duracion_min, a.inicio, a.fin,
  a.tutor_nombre, a.tutor_telefono, a.mascota_nombre, a.especie, a.raza,
  a.cliente_provisional, a.folio_publico, a.updated_at
FROM public.salud_animal_turnos_clinica a
LEFT JOIN public.salud_animal_pacientes p ON p.id = a.paciente_id
LEFT JOIN public.salud_animal_tutores t ON t.id = p.tutor_id;

-- La vista de consultas expone la cita atendida (cita_id) al final,
-- conservando las columnas de la 0005.
CREATE OR REPLACE VIEW public.salud_animal_vw_consultas_clinicas AS
SELECT id, paciente_id AS "patientId", fecha AS date,
  veterinario_nombre AS "vetName", diagnostico AS notes,
  tratamiento AS prescription, null::text[] AS attachments,
  null::text[] AS "attachmentUrls", null::text AS "prescriptionUrl",
  created_at AS "createdAt",
  sintomas, recomendaciones, proxima_cita_id AS "proximaCitaId",
  veterinario_user_key AS "veterinarioUserKey",
  veterinario_cedula AS "veterinarioCedula",
  cita_id AS "citaId"
FROM public.salud_animal_consultas_clinicas;

-- ----------------------------------------------------------------------------
-- 9. RPC públicas (anon + authenticated). SECURITY DEFINER, search_path fijo.
--    Es la ÚNICA vía de anon: sin acceso directo a tablas/vistas.
--    Errores con prefijo estable: HORARIO_OCUPADO, HORARIO_INVALIDO,
--    ANTICIPACION_INSUFICIENTE, ACCESO_INVALIDO, RATE_LIMIT, DATOS_INVALIDOS.
-- ----------------------------------------------------------------------------

-- 9.1 Disponibilidad: solo huecos libre/ocupado, sin datos de pacientes.
--     Rango máximo 31 días; para un día, desde = hasta.
CREATE OR REPLACE FUNCTION public.salud_animal_portal_disponibilidad(
  p_veterinario text,
  p_desde       date,
  p_hasta       date
)
RETURNS TABLE (
  fecha      date,
  hora       text,
  inicio     timestamptz,
  fin        timestamptz,
  disponible boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_hoy_mx date := (now() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  IF nullif(btrim(coalesce(p_veterinario, '')), '') IS NULL THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: falta el veterinario';
  END IF;
  IF p_desde IS NULL OR p_hasta IS NULL OR p_hasta < p_desde
     OR p_hasta - p_desde > 31 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: rango de fechas no válido (máx. 31 días)';
  END IF;

  RETURN QUERY
  SELECT
    d.fecha_ts::date,
    to_char(s.hora_inicio, 'HH24:MI'),
    s.inicio,
    s.inicio + interval '60 minutes',
    s.inicio > now()
      AND NOT EXISTS (
        SELECT 1
        FROM public.salud_animal_turnos_clinica t
        WHERE t.estado IN ('pending', 'confirmed', 'in_progress')
          AND t.inicio IS NOT NULL
          AND tstzrange(t.inicio, t.fin, '[)')
              && tstzrange(s.inicio, s.inicio + interval '60 minutes', '[)')
      )
  FROM generate_series(greatest(p_desde, v_hoy_mx),
                       least(p_hasta, v_hoy_mx + 30),
                       interval '1 day') AS d(fecha_ts)
  CROSS JOIN LATERAL (
    SELECT
      (time '08:00' + make_interval(mins => n * 30)) AS hora_inicio,
      ((d.fecha_ts::date
        + (time '08:00' + make_interval(mins => n * 30)))
       AT TIME ZONE 'America/Mexico_City') AS inicio
    FROM generate_series(0, 20) AS n  -- 08:00 … 18:00 cada 30 min
  ) s
  WHERE extract(isodow FROM d.fecha_ts::date) <> 7  -- domingo cerrado
  ORDER BY d.fecha_ts::date, s.inicio;
END;
$$;

-- 9.2 Agendar desde el portal (confirmación automática, cliente provisional).
CREATE OR REPLACE FUNCTION public.salud_animal_portal_agendar(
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
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF length(coalesce(p_idempotency_key, '')) > 128 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: idempotency_key demasiado larga';
  END IF;
  PERFORM public.salud_animal_rate_limit_check(
    'portal_agendar:' || public.salud_animal_normalizar_telefono(p_tutor_telefono),
    'portal_agendar', 5, 3600);

  RETURN public.salud_animal_agendar_core(
    'portal', p_veterinario, p_fecha, p_hora, p_tutor_nombre,
    p_tutor_telefono, p_mascota_nombre, p_especie, p_raza, p_motivo,
    p_notas, NULL,
    CASE WHEN nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL
         THEN NULL ELSE 'portal:' || btrim(p_idempotency_key) END);
END;
$$;

-- Autenticación del cliente sin cuenta: folio + token + teléfono.
-- Error genérico ACCESO_INVALIDO (no revela qué parte falló).
CREATE OR REPLACE FUNCTION public.salud_animal_portal_autenticar_turno(
  p_folio    text,
  p_token    text,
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
  WHERE folio_publico = upper(btrim(coalesce(p_folio, '')))
    AND public_token_hash = public.salud_animal_hash_token(coalesce(p_token, ''))
    AND public_token_expires_at > now()
    AND tutor_telefono_norm =
        public.salud_animal_normalizar_telefono(p_telefono);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCESO_INVALIDO: folio, token o teléfono no coinciden, o el acceso venció';
  END IF;
  RETURN v_turno;
END;
$$;
REVOKE ALL ON FUNCTION public.salud_animal_portal_autenticar_turno(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_autenticar_turno(text, text, text)
  TO service_role;

-- 9.3 Consultar mi cita (folio + token + teléfono).
CREATE OR REPLACE FUNCTION public.salud_animal_portal_consultar(
  p_folio    text,
  p_token    text,
  p_telefono text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  PERFORM public.salud_animal_rate_limit_check(
    'portal_consultar:' || upper(btrim(coalesce(p_folio, ''))) || ':'
      || public.salud_animal_normalizar_telefono(p_telefono),
    'portal_consultar', 30, 3600);
  v_turno := public.salud_animal_portal_autenticar_turno(p_folio, p_token, p_telefono);
  RETURN public.salud_animal_turno_json(v_turno);
END;
$$;

-- 9.4 Cancelar mi cita (hasta 2 h antes).
CREATE OR REPLACE FUNCTION public.salud_animal_portal_cancelar(
  p_folio    text,
  p_token    text,
  p_telefono text,
  p_motivo   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  PERFORM public.salud_animal_rate_limit_check(
    'portal_cancelar:' || upper(btrim(coalesce(p_folio, ''))) || ':'
      || public.salud_animal_normalizar_telefono(p_telefono),
    'portal_cancelar', 20, 3600);
  v_turno := public.salud_animal_portal_autenticar_turno(p_folio, p_token, p_telefono);
  RETURN public.salud_animal_cancelar_core(v_turno.id, p_motivo, false, 'portal');
END;
$$;

-- 9.5 Reagendar mi cita (hasta 2 h antes; mismo folio/token).
CREATE OR REPLACE FUNCTION public.salud_animal_portal_reagendar(
  p_folio       text,
  p_token       text,
  p_telefono    text,
  p_nueva_fecha date,
  p_nueva_hora  text,
  p_veterinario text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_turno public.salud_animal_turnos_clinica;
BEGIN
  PERFORM public.salud_animal_rate_limit_check(
    'portal_reagendar:' || upper(btrim(coalesce(p_folio, ''))) || ':'
      || public.salud_animal_normalizar_telefono(p_telefono),
    'portal_reagendar', 20, 3600);
  v_turno := public.salud_animal_portal_autenticar_turno(p_folio, p_token, p_telefono);
  RETURN public.salud_animal_reagendar_core(
    v_turno.id, p_nueva_fecha, p_nueva_hora, p_veterinario, false, 'portal');
END;
$$;

-- 9.6 Urgencia: alerta interna crítica inmediata. NO crea turno ni promete
--     horario; recepción/veterinario contacta al tutor. Acuse por WhatsApp.
CREATE OR REPLACE FUNCTION public.salud_animal_portal_urgencia(
  p_tutor_nombre    text,
  p_tutor_telefono  text,
  p_mascota_nombre  text,
  p_especie         text DEFAULT NULL,
  p_descripcion     text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
