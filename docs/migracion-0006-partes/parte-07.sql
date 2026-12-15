    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('v', 'm')
      AND (c.relname LIKE 'salud\_animal\_%' ESCAPE '\'
           OR c.relname = 'vw_turnos')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated',
                   r.vista);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated, service_role',
                   r.vista);
    IF r.relkind = 'v' THEN
      BEGIN
        EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', r.vista);
      EXCEPTION WHEN others THEN
        RAISE WARNING 'MIGRACION_0006: no se pudo poner security_invoker en % (¿PostgreSQL < 15?): %',
          r.vista, SQLERRM;
      END;
    END IF;
  END LOOP;

  -- Secuencias salud_animal_*: anon fuera.
  FOR r IN
    SELECT c.relname AS secuencia
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'S'
      AND c.relname LIKE 'salud\_animal\_%' ESCAPE '\'
  LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon', r.secuencia);
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO authenticated', r.secuencia);
    EXECUTE format('GRANT ALL ON SEQUENCE public.%I TO service_role', r.secuencia);
  END LOOP;
END;
$$;

-- Funciones salud_animal_*: anon SOLO ejecuta las RPC públicas del portal.
-- authenticated conserva ejecución salvo núcleo/bot/worker (service_role).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.proname AS nombre,
           pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname LIKE 'salud\_animal\_%' ESCAPE '\'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon',
                   r.nombre, r.args);
    IF r.nombre NOT LIKE 'salud_animal_bot_%'
       AND r.nombre NOT LIKE 'salud_animal_claim_%'
       AND r.nombre NOT IN (
         'salud_animal_agendar_core', 'salud_animal_cancelar_core',
         'salud_animal_reagendar_core', 'salud_animal_rate_limit_check',
         'salud_animal_crear_alerta', 'salud_animal_encolar_whatsapp',
         'salud_animal_payload_turno', 'salud_animal_turno_json',
         'salud_animal_portal_autenticar_turno',
         'salud_animal_portal_autenticar_token',
         'salud_animal_completar_outbox', 'salud_animal_hash_token',
         'salud_animal_validar_horario_consulta',
         'salud_animal_set_updated_at',
         'salud_animal_turnos_before_write') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated',
                     r.nombre, r.args);
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role',
                   r.nombre, r.args);
  END LOOP;
END;
$$;

-- Re-otorgar a anon únicamente las RPC públicas (el bucle anterior las revocó).
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_disponibilidad(text, date, date)
  TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_agendar(text, date, text, text, text, text, text, text, text, text, text)
  TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_consultar(text, text, text)
  TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_cancelar(text, text, text, text)
  TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_reagendar(text, text, text, date, text, text)
  TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_portal_urgencia(text, text, text, text, text, text)
  TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_disponibilidad_publica(date) TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_agendar_cita_publica(text, text, text, text, text, text, date, text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_consultar_cita_publica(text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_cancelar_cita_publica(text, text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_reagendar_cita_publica(text, text, date, text) TO anon;
GRANT EXECUTE ON FUNCTION public.salud_animal_registrar_urgencia_publica(text, text, text, text) TO anon;

-- ----------------------------------------------------------------------------
-- 12. Storage: bucket veterinaria-archivos privado + políticas authenticated
--     DO seguro: si no existe el esquema storage (p. ej. Postgres local), se
--     omite con aviso en vez de romper la migración.
--     ⚠️ Las políticas previas que mencionen este bucket se eliminan; si una
--     política cubría varios buckets, hay que recrear la parte de los demás.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  p record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage')
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL THEN
    RAISE WARNING 'MIGRACION_0006: no existe storage.buckets/objects; se omite el bucket veterinaria-archivos.';
    RETURN;
  END IF;

  EXECUTE $sql$
    INSERT INTO storage.buckets (id, name, public)
    VALUES ('veterinaria-archivos', 'veterinaria-archivos', false)
    ON CONFLICT (id) DO UPDATE SET public = false
  $sql$;

  -- En Supabase storage.objects pertenece a otro rol y RLS ya viene activo;
  -- no intentar ALTER TABLE (falla con 42501 must be owner). Solo verificar.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage' AND c.relname = 'objects' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'MIGRACION_0006: storage.objects sin RLS; activar desde Supabase antes de continuar.';
  END IF;

  FOR p IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (coalesce(qual, '') ILIKE '%veterinaria-archivos%'
           OR coalesce(with_check, '') ILIKE '%veterinaria-archivos%')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', p.policyname);
  END LOOP;

  EXECUTE $sql$
    CREATE POLICY sa_veterinaria_archivos_select ON storage.objects
      FOR SELECT TO authenticated
      USING (bucket_id = 'veterinaria-archivos'
             AND public.salud_animal_es_personal())
  $sql$;
  EXECUTE $sql$
    CREATE POLICY sa_veterinaria_archivos_insert ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'veterinaria-archivos'
                  AND public.salud_animal_es_personal())
  $sql$;
  EXECUTE $sql$
    CREATE POLICY sa_veterinaria_archivos_update ON storage.objects
      FOR UPDATE TO authenticated
      USING (bucket_id = 'veterinaria-archivos'
             AND public.salud_animal_es_personal())
      WITH CHECK (bucket_id = 'veterinaria-archivos'
                  AND public.salud_animal_es_personal())
  $sql$;
  EXECUTE $sql$
    CREATE POLICY sa_veterinaria_archivos_delete ON storage.objects
      FOR DELETE TO authenticated
      USING (bucket_id = 'veterinaria-archivos'
             AND public.salud_animal_es_admin())
  $sql$;
END;
$$;

-- ----------------------------------------------------------------------------
-- 13. Realtime: turnos y alertas en supabase_realtime (si la publicación
--     existe). RLS manda: anon no recibe eventos (sin SELECT); el personal
--     sí. REPLICA IDENTITY FULL para recibir el registro anterior en UPDATE.
-- ----------------------------------------------------------------------------
ALTER TABLE public.salud_animal_turnos_clinica    REPLICA IDENTITY FULL;
ALTER TABLE public.salud_animal_alertas_internas  REPLICA IDENTITY FULL;

DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication
                 WHERE pubname = 'supabase_realtime') THEN
    RAISE WARNING 'MIGRACION_0006: no existe la publicación supabase_realtime; se omite Realtime.';
    RETURN;
  END IF;

  FOREACH t IN ARRAY ARRAY['salud_animal_turnos_clinica',
                           'salud_animal_alertas_internas']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                   WHERE pubname = 'supabase_realtime'
                     AND schemaname = 'public'
                     AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 14. Verificaciones seguras (solo lectura; no modifican nada)
-- ----------------------------------------------------------------------------
-- 14.1 Columnas nuevas presentes en turnos/consultas.
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND ((table_name = 'salud_animal_turnos_clinica'
        AND column_name IN ('duracion_min','inicio','fin','tutor_nombre',
                            'tutor_telefono','mascota_nombre','especie','raza',
                            'cliente_provisional','folio_publico',
                            'public_token_hash','public_token_expires_at',
                            'idempotency_key','confirmada_at','cancelada_at',
                            'motivo_cancelacion','updated_at','creada_por'))
       OR (table_name = 'salud_animal_consultas_clinicas'
           AND column_name = 'cita_id'))
ORDER BY table_name, column_name;

-- 14.2 Constraints clave de turnos (source, anti-solape, duración, intervalo).
SELECT conname, pg_get_constraintdef(oid) AS definicion
FROM pg_constraint
WHERE conrelid = 'public.salud_animal_turnos_clinica'::regclass
  AND conname IN ('salud_animal_turnos_source_check',
                  'salud_animal_turnos_sin_solape',
                  'salud_animal_turnos_duracion_check',
                  'salud_animal_turnos_intervalo_check',
                  'salud_animal_turnos_estado_check')
ORDER BY conname;

-- 14.3 Solapes activos restantes: debe ser 0.
SELECT count(*) AS solapes_activos
FROM public.salud_animal_turnos_clinica a
JOIN public.salud_animal_turnos_clinica b
  ON a.id < b.id
 AND a.veterinario_key = b.veterinario_key
 AND a.estado IN ('pending', 'confirmed', 'in_progress')
 AND b.estado IN ('pending', 'confirmed', 'in_progress')
 AND a.inicio IS NOT NULL AND b.inicio IS NOT NULL
 AND tstzrange(a.inicio, a.fin, '[)') && tstzrange(b.inicio, b.fin, '[)');

-- 14.4 Turnos activos sin inicio/fin (legado incompleto fuera del
--      anti-solape): revisar a mano si > 0.
SELECT count(*) AS turnos_activos_sin_inicio
FROM public.salud_animal_turnos_clinica
WHERE estado IN ('pending', 'confirmed', 'in_progress')
  AND (inicio IS NULL OR fin IS NULL);

-- 14.5 anon NO debe tener grants directos en tablas/vistas salud_animal_*
--      ni vw_turnos: debe devolver 0 filas.
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'PUBLIC')
  AND (table_name LIKE 'salud_animal_%' OR table_name = 'vw_turnos');

-- 14.6 anon solo debe ejecutar las RPC públicas del portal.
SELECT grantee, routine_name, privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND grantee = 'anon'
  AND routine_name LIKE 'salud_animal_%'
ORDER BY routine_name;

-- 14.7 Políticas por tabla salud_animal_* (resumen).
SELECT tablename, count(*) AS politicas,
       string_agg(policyname, ', ' ORDER BY policyname) AS nombres
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'salud_animal_%'
GROUP BY tablename
ORDER BY tablename;

-- 14.8 RLS activado en todas las tablas salud_animal_* (rls_activo = true).
SELECT c.relname AS tabla, c.relrowsecurity AS rls_activo
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname LIKE 'salud\_animal\_%' ESCAPE '\'
ORDER BY c.relname;

-- 14.9 Realtime (0 filas si no existe la publicación en este entorno).
SELECT pubname, schemaname, tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
  AND tablename IN ('salud_animal_turnos_clinica',
                    'salud_animal_alertas_internas');

-- 14.10 Bucket privado (aviso en logs si storage no existe aquí).
DO $$
DECLARE
  v_public boolean;
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    EXECUTE 'SELECT public FROM storage.buckets WHERE id = $1'
      INTO v_public USING 'veterinaria-archivos';
    RAISE NOTICE 'MIGRACION_0006: bucket veterinaria-archivos public = % (esperado: false)',
      v_public;
  END IF;
END;
$$;

COMMIT;

-- ============================================================================
-- NOTAS POST-APLICACIÓN / CHECKLIST (no ejecutable; todo comentado)
-- ----------------------------------------------------------------------------
-- Antes de aplicar en producción:
--   [ ] Respaldo / branch de Supabase y ventana de baja actividad: la
--       migración corre en una transacción y crea índices sin CONCURRENTLY
--       (bloqueo breve de escritura en turnos).
--   [ ] Revisar estados y source legados:
--         SELECT estado, count(*) FROM salud_animal_turnos_clinica GROUP BY 1;
--         SELECT source, count(*) FROM salud_animal_turnos_clinica GROUP BY 1;
--   [ ] Revisar dependencias de vw_turnos (el DROP falla si otra vista la usa):
--         SELECT dependent_ns.nspname, dependent_view.relname
--         FROM pg_depend
--         JOIN pg_rewrite ON pg_depend.objid = pg_rewrite.oid
--         JOIN pg_class AS dependent_view ON pg_rewrite.ev_class = dependent_view.oid
--         JOIN pg_namespace AS dependent_ns ON dependent_view.relnamespace = dependent_ns.oid
--         WHERE pg_depend.refobjid = 'public.vw_turnos'::regclass
--           AND dependent_view.relname <> 'vw_turnos';
--   [ ] Confirmar que TODO el personal tiene app_metadata.role válido
--       (maestro/admin/administrador/master/veterinario/recepcion/staff). Sin rol,
--       la sesión authenticated pierde acceso a salud_animal_*.
--       Asignar rol es tarea de dashboard/service_role, p. ej. (NO ejecutar
--       a ciegas; sustituir el UUID y el rol):
--         -- UPDATE auth.users
--         -- SET raw_app_meta_data =
--         --       coalesce(raw_app_meta_data, '{}'::jsonb)
--         --       || jsonb_build_object('role', 'recepcion')
--         -- WHERE id = '<uuid-del-usuario>';
--   [ ] Buscar en el front lecturas con anon key a tablas salud_animal_* o
--       vw_turnos y URLs públicas del bucket: dejarán de funcionar
--       (pasar a RPC del portal / sesión personal / signed URLs).
--   [ ] Revisar el trigger anti-solape exacto de 0005: si no filtra por
--       estado, puede bloquear reagendar sobre un hueco cancelado. La
--       exclusion constraint de esta migración ya cubre el anti-solape;
--       retirar el trigger de 0005 en una migración posterior verificada.
--   [ ] Plantillas WhatsApp (Meta) cita_confirmada / cita_recordatorio /
--       cita_cancelada / cita_reagendada / urgencia_recibida aprobadas, o
--       el worker debe enviar payload.texto dentro de la ventana de 24 h.
--   [ ] Worker del outbox + claim_recordatorios programados (cron/backend
--       con service_role). Sin worker, confirmaciones/recordatorios quedan
--       encolados y las alertas solo se ven en la app/Realtime.
--
-- Ejemplos de llamada (comentados; NO ejecutar contra producción):
--   -- SELECT * FROM salud_animal_portal_disponibilidad(
--   --   'Dra. Ejemplo', CURRENT_DATE, CURRENT_DATE + 6);
--   -- SELECT salud_animal_portal_agendar(
--   --   'Dra. Ejemplo', DATE '2026-12-21', '09:30',
--   --   'Tutor Ejemplo', '5512345678', 'Firulais', 'Perro', NULL,
--   --   'Consulta general', NULL, 'clave-idempotente-del-front');
--   -- SELECT salud_animal_portal_consultar('SA-XXXXXXXXXX', '<token>', '5512345678');
--   -- SELECT salud_animal_portal_cancelar('SA-XXXXXXXXXX', '<token>', '5512345678', 'No puedo asistir');
--   -- SELECT salud_animal_portal_reagendar('SA-XXXXXXXXXX', '<token>', '5512345678', DATE '2026-12-22', '10:00');
--   -- SELECT salud_animal_portal_urgencia('Tutor Ejemplo', '5512345678', 'Firulais', 'Perro', 'No come desde ayer');
--   -- Solo backend con service_role:
--   -- SELECT * FROM salud_animal_claim_recordatorios(50, 24, 120);
--   -- SELECT * FROM salud_animal_claim_outbox(20, 120);
--
-- Rollback (manual, NO incluido como script): quitar RPC/políticas nuevas,
-- restaurar políticas sa_all_* y bucket público solo si se decide revertir el
-- endurecimiento; las columnas/tablas nuevas pueden quedarse sin uso. No hay
-- rollback automático seguro una vez que el portal/bot ya agendó citas.
-- ============================================================================
