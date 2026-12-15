    WHERE o.programado_para <= now()
      AND o.intentos < o.max_intentos
      AND (p_tipos IS NULL OR o.tipo = ANY (p_tipos))
      AND (
        (o.estado IN ('pendiente', 'error')
         AND (o.proximo_intento_at IS NULL OR o.proximo_intento_at <= now()))
        OR (o.estado = 'enviando' AND o.claim_expires_at < now())
      )
    ORDER BY o.programado_para, o.created_at
    LIMIT least(greatest(coalesce(p_limite, 20), 1), 100)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.salud_animal_outbox_whatsapp o
  SET estado = 'enviando',
      claim_token = gen_random_uuid(),
      claim_expires_at = now() + make_interval(
        secs => least(greatest(coalesce(p_lease_seg, 120), 10), 3600))
  FROM candidatos c
  WHERE o.id = c.id
  RETURNING o.*;
END;
$$;

-- 10.12 Completar envío del outbox. Éxito de recordatorio marca
--       reminder_sent_at en el turno. Fallo: backoff exponencial (tope 60m).
CREATE OR REPLACE FUNCTION public.salud_animal_completar_outbox(
  p_outbox_id          uuid,
  p_claim_token        uuid,
  p_exito              boolean,
  p_proveedor_mensaje_id text DEFAULT NULL,
  p_error              text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_row public.salud_animal_outbox_whatsapp;
BEGIN
  UPDATE public.salud_animal_outbox_whatsapp
  SET estado = CASE WHEN coalesce(p_exito, false) THEN 'enviado' ELSE 'error' END,
      intentos = CASE WHEN coalesce(p_exito, false) THEN intentos ELSE intentos + 1 END,
      enviado_at = CASE WHEN coalesce(p_exito, false) THEN now() ELSE enviado_at END,
      proveedor_mensaje_id = coalesce(p_proveedor_mensaje_id, proveedor_mensaje_id),
      ultimo_error = CASE WHEN coalesce(p_exito, false) THEN NULL ELSE p_error END,
      proximo_intento_at = CASE
        WHEN coalesce(p_exito, false) THEN NULL
        ELSE now() + make_interval(
               mins => least(power(2, intentos + 1)::integer, 60))
        END,
      claim_token = NULL,
      claim_expires_at = NULL
  WHERE id = p_outbox_id
    AND claim_token = p_claim_token
    AND estado = 'enviando'
  RETURNING * INTO v_row;

  IF v_row.id IS NOT NULL AND coalesce(p_exito, false)
     AND v_row.tipo = 'recordatorio' AND v_row.turno_id IS NOT NULL THEN
    UPDATE public.salud_animal_turnos_clinica
    SET reminder_sent_at = now()
    WHERE id = v_row.turno_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', v_row.id IS NOT NULL,
    'estado', v_row.estado,
    'intentos', v_row.intentos,
    'proximo_intento_at', v_row.proximo_intento_at);
END;
$$;

-- 10.13 Claim de recordatorios sin duplicar: crea el outbox de las citas
--       activas dentro de la anticipación (dedupe por turno+inicio, así una
--       reagendada genera recordatorio nuevo) y reclama los pendientes.
CREATE OR REPLACE FUNCTION public.salud_animal_claim_recordatorios(
  p_limite             integer DEFAULT 50,
  p_anticipacion_horas integer DEFAULT 24,
  p_lease_seg          integer DEFAULT 120
)
RETURNS SETOF public.salud_animal_outbox_whatsapp
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  -- Recordatorios obsoletos (cita cancelada/completada) no se envían.
  UPDATE public.salud_animal_outbox_whatsapp o
  SET estado = 'cancelado', claim_token = NULL, claim_expires_at = NULL
  FROM public.salud_animal_turnos_clinica t
  WHERE o.turno_id = t.id
    AND o.tipo = 'recordatorio'
    AND o.estado IN ('pendiente', 'error')
    AND (t.estado NOT IN ('pending', 'confirmed')
         OR (t.inicio IS NOT NULL
             AND o.dedupe_key <> 'recordatorio:' || t.id::text || ':'
                 || extract(epoch FROM t.inicio)::bigint::text));

  INSERT INTO public.salud_animal_outbox_whatsapp
    (turno_id, telefono, telefono_norm, tipo, plantilla, payload,
     dedupe_key, programado_para)
  SELECT
    t.id,
    coalesce(t.tutor_telefono, t.whatsapp_phone),
    t.tutor_telefono_norm,
    'recordatorio',
    'cita_recordatorio',
    public.salud_animal_payload_turno(t,
      format('Hola %s, te recordamos la cita de %s el %s a las %s con %s. Folio %s. '
             'Si necesitas cancelar o reagendar, hazlo con al menos 2 horas de anticipación.',
             t.tutor_nombre, t.mascota_nombre, t.fecha, t.hora,
             t.veterinario, t.folio_publico)),
    'recordatorio:' || t.id::text || ':'
      || extract(epoch FROM t.inicio)::bigint::text,
    now()
  FROM public.salud_animal_turnos_clinica t
  WHERE t.estado IN ('pending', 'confirmed')
    AND t.reminder_sent_at IS NULL
    AND t.inicio > now()
    AND t.inicio <= now() + make_interval(
          hours => least(greatest(coalesce(p_anticipacion_horas, 24), 1), 168))
    AND t.tutor_telefono_norm IS NOT NULL
    AND length(t.tutor_telefono_norm) = 10
  ON CONFLICT (dedupe_key) DO NOTHING;

  RETURN QUERY
  SELECT * FROM public.salud_animal_claim_outbox(
    least(greatest(coalesce(p_limite, 50), 1), 100),
    p_lease_seg,
    ARRAY['recordatorio']);
END;
$$;


-- 10.14 Confirmar una cita desde la respuesta CONFIRMAR del recordatorio.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_confirmar_cita(
  p_cita_id uuid,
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
  v_turno := public.salud_animal_bot_resolver_turno(p_cita_id, NULL, p_telefono);
  IF v_turno.estado NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'ESTADO_NO_CONFIRMABLE: la cita está en estado %', v_turno.estado;
  END IF;
  UPDATE public.salud_animal_turnos_clinica
  SET estado = 'confirmed', confirmada_at = coalesce(confirmada_at, now())
  WHERE id = v_turno.id
  RETURNING * INTO v_turno;
  PERFORM public.salud_animal_crear_alerta(
    'sistema', 'baja',
    'Cita confirmada por WhatsApp ' || coalesce(v_turno.folio_publico, ''),
    format('%s confirmó por WhatsApp la cita de %s el %s a las %s.',
           coalesce(v_turno.tutor_nombre, 'El tutor'),
           coalesce(v_turno.mascota_nombre, 'su mascota'),
           v_turno.fecha, v_turno.hora),
    v_turno.id, v_turno.tutor_nombre, v_turno.tutor_telefono,
    v_turno.mascota_nombre,
    jsonb_build_object('source', 'whatsapp', 'accion', 'confirmar'),
    'confirmada_whatsapp:' || v_turno.id::text || ':' ||
      coalesce(extract(epoch FROM v_turno.inicio)::bigint::text, 'sin-inicio'));
  RETURN public.salud_animal_turno_json(v_turno)
         || jsonb_build_object('confirmada', true);
END;
$$;

-- 10.15 Urgencia detectada por el bot: alerta crítica persistente, sin
--       prometer un hueco y sin duplicar si Evolution reenvía el mensaje.
CREATE OR REPLACE FUNCTION public.salud_animal_bot_registrar_urgencia(
  p_telefono text,
  p_mensaje text,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_norm text := public.salud_animal_normalizar_telefono(p_telefono);
  v_alerta_id uuid;
  v_folio text;
BEGIN
  IF length(v_norm) <> 10 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: teléfono debe ser de 10 dígitos';
  END IF;
  IF length(coalesce(p_mensaje, '')) > 2000 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: mensaje de urgencia demasiado largo';
  END IF;
  v_alerta_id := public.salud_animal_crear_alerta(
    'urgencia', 'critica',
    'URGENCIA por WhatsApp',
    format('Urgencia reportada por WhatsApp desde %s. Mensaje: %s',
           p_telefono, coalesce(nullif(btrim(p_mensaje), ''), '(sin texto)')),
    NULL, NULL, p_telefono, NULL,
    jsonb_build_object('source', 'whatsapp', 'mensaje', p_mensaje),
    CASE WHEN nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL
         THEN NULL ELSE 'urgencia:whatsapp:' || btrim(p_idempotency_key) END);
  SELECT folio INTO v_folio
  FROM public.salud_animal_alertas_internas
  WHERE id = v_alerta_id;
  RETURN jsonb_build_object(
    'alerta_id', v_alerta_id,
    'folio_alerta', v_folio,
    'estado', 'pendiente');
END;
$$;

-- Grants bot/worker: SOLO service_role.
REVOKE ALL ON FUNCTION public.salud_animal_bot_agendar(text, date, text, text, text, text, text, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_consultar_por_telefono(text, boolean, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_cancelar(uuid, text, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_reagendar(uuid, text, text, date, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_claim_mensaje(text, text, text, text, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_completar_mensaje(uuid, uuid, jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_claim_sesion(text, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_actualizar_sesion(uuid, uuid, text, jsonb, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_pausar_sesion(text, integer, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_reanudar_sesion(text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_claim_outbox(integer, integer, text[])
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_completar_outbox(uuid, uuid, boolean, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_claim_recordatorios(integer, integer, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.salud_animal_bot_agendar(text, date, text, text, text, text, text, text, text, text, uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_consultar_por_telefono(text, boolean, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_cancelar(uuid, text, text, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_reagendar(uuid, text, text, date, text, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_claim_mensaje(text, text, text, text, text, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_completar_mensaje(uuid, uuid, jsonb, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_claim_sesion(text, text, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_actualizar_sesion(uuid, uuid, text, jsonb, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_pausar_sesion(text, integer, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_reanudar_sesion(text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_claim_outbox(integer, integer, text[])
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_completar_outbox(uuid, uuid, boolean, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_claim_recordatorios(integer, integer, integer)
  TO service_role;
REVOKE ALL ON FUNCTION public.salud_animal_bot_confirmar_cita(uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_bot_registrar_urgencia(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_confirmar_cita(uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_bot_registrar_urgencia(text, text, text)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 11. RLS + grants: anon sin acceso directo; personal por rol; service_role bot
--     Se aplica a TODAS las tablas public.salud_animal_* existentes (turnos,
--     consultas, peluquería, detalle, pagos, presupuestos, recordatorios,
--     POS de 0005 y las nuevas), porque los nombres exactos de algunas no se
--     conocen aquí. Se eliminan las políticas previas (incluidas sa_all_*
--     permisivas) y se recrean por rol. NO se toca ninguna tabla NEXTLI.
--     Roles desde app_metadata.role vía salud_animal_es_personal/es_admin.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  r              record;
  p              record;
  v_select_expr  text;
  v_insert_expr  text;
  v_update_expr  text;
  v_delete_expr  text;
  v_grants       text;
  v_personal     CONSTANT text := 'public.salud_animal_es_personal()';
  v_admin        CONSTANT text := 'public.salud_animal_es_admin()';
  v_vet_admin    CONSTANT text :=
    '(public.salud_animal_es_admin() OR public.salud_animal_rol_actual() = ''veterinario'')';
  v_admin_recep  CONSTANT text :=
    '(public.salud_animal_es_admin() OR public.salud_animal_rol_actual() = ''recepcion'')';
BEGIN
  FOR r IN
    SELECT c.relname AS tabla
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relname LIKE 'salud\_animal\_%' ESCAPE '\'
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tabla);

    -- Fuera políticas previas (sa_all_* permisivas incluidas).
    FOR p IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = r.tabla
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',
                     p.policyname, r.tabla);
    END LOOP;

    EXECUTE format(
      'REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', r.tabla);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', r.tabla);

    -- Política por tipo de tabla.
    IF r.tabla = 'salud_animal_rate_limit_publico' THEN
      -- Solo funciones SECURITY DEFINER / service_role. Sin acceso staff.
      v_grants := NULL;
      v_select_expr := NULL; v_insert_expr := NULL;
      v_update_expr := NULL; v_delete_expr := NULL;
    ELSIF r.tabla IN ('salud_animal_bot_sesiones',
                      'salud_animal_bot_mensajes_procesados') THEN
      v_grants := 'SELECT, UPDATE';
      v_select_expr := v_admin; v_insert_expr := NULL;
      v_update_expr := v_admin; v_delete_expr := NULL;
    ELSIF r.tabla = 'salud_animal_outbox_whatsapp' THEN
      v_grants := 'SELECT, INSERT, UPDATE, DELETE';
      v_select_expr := v_personal; v_insert_expr := v_admin;
      v_update_expr := v_admin;    v_delete_expr := v_admin;
    ELSIF r.tabla = 'salud_animal_alertas_internas' THEN
      v_grants := 'SELECT, INSERT, UPDATE, DELETE';
      v_select_expr := v_personal; v_insert_expr := v_personal;
      v_update_expr := v_personal; v_delete_expr := v_admin;
    ELSIF r.tabla = 'salud_animal_consultas_clinicas' THEN
      -- Historia clínica: lee todo el personal; escribe veterinario/admin.
      v_grants := 'SELECT, INSERT, UPDATE, DELETE';
      v_select_expr := v_personal;  v_insert_expr := v_vet_admin;
      v_update_expr := v_vet_admin; v_delete_expr := v_admin;
    ELSIF r.tabla LIKE '%pago%' OR r.tabla LIKE '%presupuesto%' THEN
      v_grants := 'SELECT, INSERT, UPDATE, DELETE';
      v_select_expr := v_personal;    v_insert_expr := v_admin_recep;
      v_update_expr := v_admin_recep; v_delete_expr := v_admin;
    ELSE
      -- Turnos, peluquería, pacientes, detalle, recordatorios, POS, etc.
      v_grants := 'SELECT, INSERT, UPDATE, DELETE';
      v_select_expr := v_personal; v_insert_expr := v_personal;
      v_update_expr := v_personal; v_delete_expr := v_admin;
    END IF;

    IF v_grants IS NOT NULL THEN
      EXECUTE format('GRANT %s ON TABLE public.%I TO authenticated',
                     v_grants, r.tabla);
    END IF;
    IF v_select_expr IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY sa_personal_select ON public.%I '
        'FOR SELECT TO authenticated USING (%s)', r.tabla, v_select_expr);
    END IF;
    IF v_insert_expr IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY sa_personal_insert ON public.%I '
        'FOR INSERT TO authenticated WITH CHECK (%s)', r.tabla, v_insert_expr);
    END IF;
    IF v_update_expr IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY sa_personal_update ON public.%I '
        'FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',
        r.tabla, v_update_expr, v_update_expr);
    END IF;
    IF v_delete_expr IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY sa_admin_delete ON public.%I '
        'FOR DELETE TO authenticated USING (%s)', r.tabla, v_delete_expr);
    END IF;
  END LOOP;
END;
$$;

-- Vistas salud_animal_* y vw_turnos: anon fuera; personal solo lectura.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname AS vista, c.relkind
    FROM pg_class c
