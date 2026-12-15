-- ============================================================================
-- MIGRACIÓN 0006 — Portal público de citas + agenda + bot de WhatsApp
-- Repo: stroks15/salud-animal (React) · Proyecto Supabase: nextli (compartido)
-- ----------------------------------------------------------------------------
-- ⚠️  BORRADOR REVISABLE — NO APLICADO. Revisar antes de ejecutar en producción.
--     No contiene secretos. No toca tablas de NEXTLI: solo objetos salud_animal_*
--     (y la vista vw_turnos) + bucket veterinaria-archivos.
--
-- Contexto asumido (verificado contra el esquema real descrito):
--   · salud_animal_turnos_clinica(id uuid, paciente_id uuid NULL, fecha date,
--     hora text, veterinario text NOT NULL, motivo text NOT NULL,
--     estado text DEFAULT 'pending', notas, source text DEFAULT 'pagina'
--     CHECK (source IN ('pagina','whatsapp')), whatsapp_phone,
--     reminder_sent_at, created_at)
--   · salud_animal_consultas_clinicas(... ) + 0005 (sintomas, recomendaciones,
--     proxima_cita_id, veterinario_user_key/nombre/cedula, POS y trigger
--     anti-solape exacto fecha+hora).
--   · RLS hoy: turnos/peluquería/detalle/pagos/presupuestos/recordatorios sin
--     RLS; 10 tablas con políticas ALL permisivas sa_all_*; bucket
--     veterinaria-archivos público con políticas anon.
--   · Roles SOLO desde app_metadata.role:
--     maestro | admin | administrador | master | veterinario | recepcion | staff.
--     NUNCA user_metadata (lo edita el propio usuario).
--
-- Reglas de negocio implementadas:
--   · Confirmación automática: portal/WhatsApp nacen en estado 'confirmed'.
--   · Consulta 60 min, Lun–Sáb 08:00–19:00, último inicio 18:00,
--     inicios cada 30 min, horizonte 30 días, zona America/Mexico_City.
--   · Cancelar/reagendar (cliente) hasta 2 h antes del inicio.
--   · Cliente provisional: paciente_id queda NULL y cliente_provisional=true;
--     NUNCA se vincula automáticamente a un paciente existente. El snapshot
--     tutor/mascota guarda lo que el cliente escribió.
--   · Peluquería separada: esta migración no agenda peluquería en turnos;
--     solo le aplica RLS/grants como al resto de tablas salud_animal_*.
--   · Urgencia: crea alerta interna crítica inmediata (no promete un turno).
--
-- Decisiones que conviene confirmar antes de aplicar:
--   1. Hay UNA sola agenda médica de la clínica (como ya calcula la app):
--      el anti-solape es global por intervalo, sin importar el nombre de
--      veterinario guardado en el turno. Portal y bot usan el texto
--      'Veterinaria' si no se asigna una persona concreta; recepción puede
--      cambiar el nombre después sin crear un segundo hueco.
--   2. El token público se devuelve UNA sola vez al agendar; en BD solo va su
--      hash SHA-256. No viaja en el payload del outbox de WhatsApp. Si el
--      cliente pierde el token, el bot (por teléfono) o recepción pueden
--      cancelar/reagendar; el portal no puede recuperarlo.
--   3. Reagendar modifica el mismo turno (mismo id/folio/token), no crea otro.
--   4. consultas.cita_id lleva índice único parcial: una consulta por turno.
--      Si se necesitan varias notas por turno, quitar ese índice.
--   5. Las políticas por rol endurecen el acceso actual: anon pierde TODO
--      acceso directo a tablas/vistas salud_animal_* y solo puede ejecutar
--      las RPC públicas. Si alguna pantalla actual lee con la anon key sin
--      sesión de personal, dejará de funcionar: debe pasar a RPC o a sesión
--      authenticated con rol en app_metadata.
--   6. El bucket veterinaria-archivos pasa a privado: las URL públicas
--      guardadas dejarán de abrir; el front debe usar signed URLs.
--
-- Idempotencia: razonable. Re-ejecutar no duplica columnas/índices/políticas
-- (las políticas salud_animal_* se recrean). No es un rollback: ver notas al
-- final del archivo.
-- ============================================================================

BEGIN;

-- search_path de la sesión: public + extensions (Supabase instala extensiones
-- a veces en el esquema `extensions`; sin esto, digest/gen_random_bytes y los
-- opclasses gist de btree_gist pueden no resolverse).
SET LOCAL search_path = public, extensions, pg_temp;

-- ----------------------------------------------------------------------------
-- 0. Extensiones
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto  WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
-- Nota: si ya existen en otro esquema, IF NOT EXISTS no las mueve; el
-- search_path de arriba (y el de cada función) incluye `extensions`.

-- ----------------------------------------------------------------------------
-- 1. Funciones helper (roles, teléfono, token, horario)
-- ----------------------------------------------------------------------------

-- Rol del personal desde app_metadata (nunca user_metadata).
CREATE OR REPLACE FUNCTION public.salud_animal_rol_actual()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT lower(btrim(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')))
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_es_personal()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT public.salud_animal_rol_actual()
         IN ('maestro', 'admin', 'administrador', 'master', 'veterinario', 'recepcion', 'staff')
$$;

CREATE OR REPLACE FUNCTION public.salud_animal_es_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT public.salud_animal_rol_actual() IN ('maestro', 'admin', 'administrador', 'master')
$$;

-- Normaliza teléfono MX a 10 dígitos: quita no-dígitos y prefijos 52 / 521.
CREATE OR REPLACE FUNCTION public.salud_animal_normalizar_telefono(p_telefono text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v text := regexp_replace(coalesce(p_telefono, ''), '[^0-9]', '', 'g');
BEGIN
  IF length(v) = 13 AND left(v, 3) = '521' THEN
    v := right(v, 10);
  ELSIF length(v) = 12 AND left(v, 2) = '52' THEN
    v := right(v, 10);
  END IF;
  RETURN v;
END;
$$;

-- Hash del token público (solo se guarda el hash).
CREATE OR REPLACE FUNCTION public.salud_animal_hash_token(p_token text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, extensions, pg_temp
AS $$
  SELECT encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

-- Valida el horario de consulta y devuelve el inicio (timestamptz).
-- Errores con prefijo estable para que el front/bot los traduzca:
--   HORARIO_INVALIDO / FECHA_FUERA_DE_HORIZONTE / HORARIO_EN_EL_PASADO
CREATE OR REPLACE FUNCTION public.salud_animal_validar_horario_consulta(
  p_fecha       date,
  p_hora        text,
  p_duracion_min integer DEFAULT 60
)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_hora    time;
  v_inicio  timestamptz;
  v_hoy_mx  date := (now() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  IF p_fecha IS NULL OR p_hora IS NULL OR btrim(p_hora) = '' THEN
    RAISE EXCEPTION 'HORARIO_INVALIDO: falta fecha u hora';
  END IF;
  IF coalesce(p_duracion_min, 60) <> 60 THEN
    RAISE EXCEPTION 'HORARIO_INVALIDO: la consulta del portal/bot dura 60 minutos';
  END IF;

  BEGIN
    v_hora := btrim(p_hora)::time;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'HORARIO_INVALIDO: hora no válida (%)', p_hora;
  END;

  -- Lun(1)–Sáb(6); domingo cerrado.
  IF extract(isodow FROM p_fecha) = 7 THEN
    RAISE EXCEPTION 'HORARIO_INVALIDO: domingo no hay consultas';
  END IF;
  -- Inicios cada 30 min, 08:00–18:00 (fin máximo 19:00).
  IF extract(minute FROM v_hora)::integer % 30 <> 0
     OR extract(second FROM v_hora) <> 0
     OR v_hora < time '08:00'
     OR v_hora > time '18:00' THEN
    RAISE EXCEPTION 'HORARIO_INVALIDO: inicios cada 30 min entre 08:00 y 18:00 (Lun–Sáb)';
  END IF;
  IF p_fecha < v_hoy_mx OR p_fecha > v_hoy_mx + 30 THEN
    RAISE EXCEPTION 'FECHA_FUERA_DE_HORIZONTE: solo se agenda hasta 30 días adelante';
  END IF;

  v_inicio := (p_fecha + v_hora) AT TIME ZONE 'America/Mexico_City';
  IF v_inicio <= now() THEN
    RAISE EXCEPTION 'HORARIO_EN_EL_PASADO: ese horario ya pasó';
  END IF;
  RETURN v_inicio;
END;
$$;

-- Estas helpers no son API pública.
REVOKE ALL ON FUNCTION public.salud_animal_rol_actual()                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_es_personal()                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_es_admin()                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_normalizar_telefono(text)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_hash_token(text)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salud_animal_validar_horario_consulta(date, text, integer)
                                                                        FROM PUBLIC, anon, authenticated;
-- OJO: las políticas RLS se evalúan como el usuario que consulta, así que
-- authenticated SÍ necesita EXECUTE sobre es_personal/es_admin/rol_actual.
GRANT EXECUTE ON FUNCTION public.salud_animal_rol_actual()  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_es_personal() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_es_admin()    TO authenticated, service_role;
-- normalizar_telefono también a authenticated: el trigger de turnos la llama
-- con los privilegios de quien inserta/actualiza (personal con sesión).
GRANT EXECUTE ON FUNCTION public.salud_animal_normalizar_telefono(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_hash_token(text)          TO service_role;
GRANT EXECUTE ON FUNCTION public.salud_animal_validar_horario_consulta(date, text, integer)
                                                                        TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Columnas nuevas en turnos
-- ----------------------------------------------------------------------------
ALTER TABLE public.salud_animal_turnos_clinica
  ADD COLUMN IF NOT EXISTS duracion_min           integer NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS inicio                 timestamptz,
  ADD COLUMN IF NOT EXISTS fin                    timestamptz,
  ADD COLUMN IF NOT EXISTS veterinario_key        text,
  -- Snapshot del cliente provisional (lo que escribió; no vincula paciente)
  ADD COLUMN IF NOT EXISTS tutor_nombre           text,
  ADD COLUMN IF NOT EXISTS tutor_telefono         text,
  ADD COLUMN IF NOT EXISTS tutor_telefono_norm    text,
  ADD COLUMN IF NOT EXISTS mascota_nombre         text,
  ADD COLUMN IF NOT EXISTS especie                text,
  ADD COLUMN IF NOT EXISTS raza                   text,
  ADD COLUMN IF NOT EXISTS cliente_provisional    boolean NOT NULL DEFAULT false,
  -- Acceso público sin cuenta: folio visible + token (solo hash)
  ADD COLUMN IF NOT EXISTS folio_publico          text
      DEFAULT ('SA-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))),
  ADD COLUMN IF NOT EXISTS public_token_hash      text,
  ADD COLUMN IF NOT EXISTS public_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS idempotency_key        text,
  -- Ciclo de vida
  ADD COLUMN IF NOT EXISTS confirmada_at          timestamptz,
  ADD COLUMN IF NOT EXISTS cancelada_at           timestamptz,
  ADD COLUMN IF NOT EXISTS motivo_cancelacion     text,
  ADD COLUMN IF NOT EXISTS reagendada_at          timestamptz,
  ADD COLUMN IF NOT EXISTS veces_reagendada       integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS creada_por             uuid,
  ADD COLUMN IF NOT EXISTS creada_por_rol         text,
  ADD COLUMN IF NOT EXISTS updated_at             timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN public.salud_animal_turnos_clinica.cliente_provisional IS
  'true = agendado por portal/WhatsApp sin vincular a paciente; recepción vincula a mano si aplica.';
COMMENT ON COLUMN public.salud_animal_turnos_clinica.public_token_hash IS
  'SHA-256 hex del token público. El token en claro solo se devuelve al agendar.';
COMMENT ON COLUMN public.salud_animal_turnos_clinica.idempotency_key IS
  'Clave con ámbito (portal:/whatsapp:) para reintentos seguros de agendar.';
COMMENT ON COLUMN public.salud_animal_turnos_clinica.inicio IS
  'Inicio real (fecha+hora en America/Mexico_City). Lo mantiene el trigger.';
COMMENT ON COLUMN public.salud_animal_turnos_clinica.fin IS
  'inicio + duracion_min. Lo mantiene el trigger; base del anti-solape.';

-- Ampliar `source`: portal/whatsapp/veterinario/telefono/presencial/pagina.
-- Se normalizan valores legados y se reemplaza cualquier CHECK previo sobre
-- source (el de 0005/página solo permitía pagina/whatsapp).
UPDATE public.salud_animal_turnos_clinica
SET source = CASE lower(btrim(coalesce(source, '')))
               WHEN ''            THEN 'pagina'
               WHEN 'web'         THEN 'pagina'
               WHEN 'whatsapp_web' THEN 'whatsapp'
               WHEN 'wa'          THEN 'whatsapp'
               ELSE lower(btrim(source))
             END
WHERE source IS NULL
   OR source <> lower(btrim(source))
   OR lower(btrim(source)) IN ('', 'web', 'whatsapp_web', 'wa');

DO $$
DECLARE
  r record;
BEGIN
  -- Si queda algún valor fuera del conjunto nuevo, fallar con mensaje claro
  -- en vez de dejar que el CHECK reviente sin contexto.
  IF EXISTS (
    SELECT 1 FROM public.salud_animal_turnos_clinica
    WHERE source NOT IN ('portal','whatsapp','veterinario','telefono','presencial','pagina')
  ) THEN
    RAISE EXCEPTION 'MIGRACION_0006: hay valores de source fuera del conjunto permitido; revisar: %',
      (SELECT string_agg(DISTINCT source, ', ')
       FROM public.salud_animal_turnos_clinica
       WHERE source NOT IN ('portal','whatsapp','veterinario','telefono','presencial','pagina'));
  END IF;

  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.salud_animal_turnos_clinica'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%source%'
  LOOP
    EXECUTE format('ALTER TABLE public.salud_animal_turnos_clinica DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.salud_animal_turnos_clinica
    ALTER COLUMN source SET DEFAULT 'pagina',
    ADD CONSTRAINT salud_animal_turnos_source_check
      CHECK (source IN ('portal','whatsapp','veterinario','telefono','presencial','pagina'));
END;
$$;

-- Checks de integridad (idempotentes).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'salud_animal_turnos_duracion_check'
                   AND conrelid = 'public.salud_animal_turnos_clinica'::regclass) THEN
    ALTER TABLE public.salud_animal_turnos_clinica
      ADD CONSTRAINT salud_animal_turnos_duracion_check
      CHECK (duracion_min BETWEEN 15 AND 480);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'salud_animal_turnos_intervalo_check'
                   AND conrelid = 'public.salud_animal_turnos_clinica'::regclass) THEN
    ALTER TABLE public.salud_animal_turnos_clinica
      ADD CONSTRAINT salud_animal_turnos_intervalo_check
      CHECK (inicio IS NULL OR fin IS NULL OR fin > inicio);
  END IF;

  -- CHECK de estado solo si los datos actuales ya cumplen el conjunto
  -- conocido; si hay estados legados distintos se avisa y NO se fuerza.
  IF EXISTS (SELECT 1 FROM public.salud_animal_turnos_clinica
             WHERE estado NOT IN ('pending','confirmed','in_progress',
                                  'completed','cancelled','no_show')) THEN
    RAISE WARNING 'MIGRACION_0006: estados legados fuera de pending/confirmed/in_progress/completed/cancelled/no_show (%); no se crea CHECK de estado. Revisar antes de confiar en el anti-solape.',
      (SELECT string_agg(DISTINCT estado, ', ')
       FROM public.salud_animal_turnos_clinica
       WHERE estado NOT IN ('pending','confirmed','in_progress',
                            'completed','cancelled','no_show'));
  ELSIF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'salud_animal_turnos_estado_check'
                      AND conrelid = 'public.salud_animal_turnos_clinica'::regclass) THEN
    ALTER TABLE public.salud_animal_turnos_clinica
      ADD CONSTRAINT salud_animal_turnos_estado_check
      CHECK (estado IN ('pending','confirmed','in_progress',
                        'completed','cancelled','no_show'));
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Trigger de normalización: hora, inicio/fin, claves, updated_at
--    fecha+hora mandan: si el front/bot cambia fecha u hora, inicio/fin se
--    recalculan. Si solo llega inicio, se derivan fecha/hora (MX).
--    Acepta hora 'HH:MM', 'HH:MM:SS' y 'h:MM AM/PM'; guarda 'HH24:MI'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.salud_animal_turnos_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_txt   text;
  v_match text[];
  v_h     integer;
  v_m     integer;
  v_ampm  text;
BEGIN
  NEW.veterinario     := coalesce(nullif(btrim(coalesce(NEW.veterinario, '')), ''), 'Veterinaria');
  -- Recurso único de agenda: la clave ya no identifica a una persona, sino
  -- el único carril de consultas que hoy usa la clínica.
  NEW.veterinario_key := 'agenda-clinica';
  NEW.source          := lower(btrim(coalesce(NEW.source, 'pagina')));
  NEW.duracion_min    := coalesce(NEW.duracion_min, 60);
  NEW.tutor_nombre    := nullif(btrim(coalesce(NEW.tutor_nombre, '')), '');
  NEW.mascota_nombre  := nullif(btrim(coalesce(NEW.mascota_nombre, '')), '');

  -- Teléfonos snapshot <-> whatsapp_phone se completan entre sí.
  NEW.tutor_telefono := nullif(btrim(coalesce(NEW.tutor_telefono, '')), '');
  NEW.whatsapp_phone := nullif(btrim(coalesce(NEW.whatsapp_phone, '')), '');
  IF NEW.tutor_telefono IS NULL THEN
    NEW.tutor_telefono := NEW.whatsapp_phone;
  END IF;
  IF NEW.whatsapp_phone IS NULL AND NEW.source = 'whatsapp' THEN
    NEW.whatsapp_phone := NEW.tutor_telefono;
  END IF;
  NEW.tutor_telefono_norm :=
    nullif(public.salud_animal_normalizar_telefono(
             coalesce(NEW.tutor_telefono, NEW.whatsapp_phone)), '');

  IF NEW.fecha IS NOT NULL AND nullif(btrim(coalesce(NEW.hora, '')), '') IS NOT NULL THEN
    v_txt   := upper(btrim(NEW.hora));
    v_match := regexp_match(v_txt, '^([0-9]{1,2}):([0-5][0-9])(?::([0-5][0-9]))?[[:space:]]*(AM|PM)?$');
    IF v_match IS NULL THEN
      RAISE EXCEPTION 'HORARIO_INVALIDO: hora no reconocida (%). Formato esperado HH:MM', NEW.hora;
    END IF;
    v_h    := v_match[1]::integer;
    v_m    := v_match[2]::integer;
    v_ampm := v_match[4];
    IF v_ampm = 'PM' AND v_h < 12 THEN
      v_h := v_h + 12;
    ELSIF v_ampm = 'AM' AND v_h = 12 THEN
      v_h := 0;
    END IF;
    IF v_h > 23 THEN
      RAISE EXCEPTION 'HORARIO_INVALIDO: hora fuera de rango (%)', NEW.hora;
    END IF;
    NEW.hora   := lpad(v_h::text, 2, '0') || ':' || lpad(v_m::text, 2, '0');
    NEW.inicio := (NEW.fecha + make_time(v_h, v_m, 0))
                  AT TIME ZONE 'America/Mexico_City';
    NEW.fin    := NEW.inicio + make_interval(mins => NEW.duracion_min);
  ELSIF NEW.inicio IS NOT NULL THEN
    NEW.fecha := (NEW.inicio AT TIME ZONE 'America/Mexico_City')::date;
    NEW.hora  := to_char(NEW.inicio AT TIME ZONE 'America/Mexico_City', 'HH24:MI');
    NEW.fin   := NEW.inicio + make_interval(mins => NEW.duracion_min);
  ELSE
    -- Sin fecha/hora ni inicio (legado incompleto): queda fuera del
    -- anti-solape; las RPC nunca crean turnos así.
    NEW.inicio := NULL;
    NEW.fin    := NULL;
  END IF;

  IF NEW.folio_publico IS NULL OR btrim(NEW.folio_publico) = '' THEN
    NEW.folio_publico := 'SA-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  ELSE
    NEW.folio_publico := upper(btrim(NEW.folio_publico));
  END IF;

  IF NEW.estado = 'confirmed' AND NEW.confirmada_at IS NULL THEN
    NEW.confirmada_at := now();
  END IF;
  IF NEW.estado = 'cancelled' AND NEW.cancelada_at IS NULL THEN
    NEW.cancelada_at := now();
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := coalesce(NEW.created_at, now());
    NEW.updated_at := coalesce(NEW.updated_at, now());
  ELSIF coalesce(current_setting('salud_animal.backfill', true), '') <> 'on' THEN
    NEW.updated_at := now();
    -- Si el personal mueve la cita directo en tabla, el recordatorio del
    -- horario anterior ya no vale: se reinicia para el nuevo inicio.
    IF OLD.inicio IS DISTINCT FROM NEW.inicio
       AND NEW.reminder_sent_at IS NOT DISTINCT FROM OLD.reminder_sent_at THEN
      NEW.reminder_sent_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.salud_animal_turnos_before_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_salud_animal_turnos_before_write
  ON public.salud_animal_turnos_clinica;
CREATE TRIGGER trg_salud_animal_turnos_before_write
  BEFORE INSERT OR UPDATE ON public.salud_animal_turnos_clinica
  FOR EACH ROW EXECUTE FUNCTION public.salud_animal_turnos_before_write();

-- Backfill sin tocar updated_at (GUC que el trigger respeta).
SELECT set_config('salud_animal.backfill', 'on', true);
UPDATE public.salud_animal_turnos_clinica
SET duracion_min = coalesce(duracion_min, 60)
WHERE inicio IS NULL
   OR fin IS NULL
   OR veterinario_key IS NULL
   OR folio_publico IS NULL
   OR tutor_telefono_norm IS NULL;
SELECT set_config('salud_animal.backfill', 'off', true);

-- Índices de turnos (únicos parciales donde aplica).
CREATE UNIQUE INDEX IF NOT EXISTS uq_salud_animal_turnos_folio
  ON public.salud_animal_turnos_clinica (folio_publico)
  WHERE folio_publico IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_salud_animal_turnos_idempotency
  ON public.salud_animal_turnos_clinica (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_salud_animal_turnos_token_hash
  ON public.salud_animal_turnos_clinica (public_token_hash)
  WHERE public_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_salud_animal_turnos_vet_inicio
  ON public.salud_animal_turnos_clinica (veterinario_key, inicio)
  WHERE estado IN ('pending', 'confirmed', 'in_progress');
CREATE INDEX IF NOT EXISTS idx_salud_animal_turnos_telefono_norm
  ON public.salud_animal_turnos_clinica (tutor_telefono_norm, inicio DESC)
  WHERE tutor_telefono_norm IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_salud_animal_turnos_fecha_estado
  ON public.salud_animal_turnos_clinica (fecha, estado);
CREATE INDEX IF NOT EXISTS idx_salud_animal_turnos_paciente
  ON public.salud_animal_turnos_clinica (paciente_id)
  WHERE paciente_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_salud_animal_turnos_recordatorio
  ON public.salud_animal_turnos_clinica (inicio)
  WHERE reminder_sent_at IS NULL AND estado IN ('pending', 'confirmed');

-- ----------------------------------------------------------------------------
-- 4. Pre-chequeo de solapes + exclusion constraint por intervalos
--    El trigger de 0005 solo evitaba fecha+hora exactas; con duraciones
--    distintas puede haber solapes reales. Si existen, se aborta con detalle
--    para resolverlos a mano (cancelar/reagendar) antes de aplicar.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_total   integer;
  v_muestra text;
BEGIN
  SELECT count(*) INTO v_total
  FROM public.salud_animal_turnos_clinica a
  JOIN public.salud_animal_turnos_clinica b
    ON a.id < b.id
   AND a.estado IN ('pending', 'confirmed', 'in_progress')
   AND b.estado IN ('pending', 'confirmed', 'in_progress')
   AND a.inicio IS NOT NULL AND b.inicio IS NOT NULL
   AND tstzrange(a.inicio, a.fin, '[)') && tstzrange(b.inicio, b.fin, '[)');

  IF coalesce(v_total, 0) > 0 THEN
    SELECT string_agg(linea, E'\n  ') INTO v_muestra
    FROM (
      SELECT format('%s (%s %s) <-> %s (%s %s) [%s]',
                    a.id, a.fecha, a.hora, b.id, b.fecha, b.hora,
                    a.veterinario) AS linea
      FROM public.salud_animal_turnos_clinica a
      JOIN public.salud_animal_turnos_clinica b
        ON a.id < b.id
           AND a.estado IN ('pending', 'confirmed', 'in_progress')
       AND b.estado IN ('pending', 'confirmed', 'in_progress')
       AND a.inicio IS NOT NULL AND b.inicio IS NOT NULL
       AND tstzrange(a.inicio, a.fin, '[)') && tstzrange(b.inicio, b.fin, '[)')
      ORDER BY a.inicio
      LIMIT 20
    ) s;
    RAISE EXCEPTION E'MIGRACION_0006: hay % pares de turnos activos solapados en la agenda única. Resolverlos (cancelar/reagendar) y reintentar. Muestra (máx. 20):\n  %',
      v_total, v_muestra;
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'salud_animal_turnos_sin_solape'
                   AND conrelid = 'public.salud_animal_turnos_clinica'::regclass) THEN
    ALTER TABLE public.salud_animal_turnos_clinica
      ADD CONSTRAINT salud_animal_turnos_sin_solape
      EXCLUDE USING gist (
        tstzrange(inicio, fin, '[)') WITH &&
      )
      WHERE (estado IN ('pending', 'confirmed', 'in_progress')
             AND inicio IS NOT NULL AND fin IS NOT NULL);
  END IF;
END;
$$;

COMMENT ON CONSTRAINT salud_animal_turnos_sin_solape
  ON public.salud_animal_turnos_clinica IS
  'Anti-solape global por intervalos para turnos activos de la agenda única. Sustituye en la práctica al trigger exacto fecha+hora de 0005 (que puede retirarse después, no aquí).';

-- ----------------------------------------------------------------------------
-- 5. Consultas: vínculo al turno (cita_id)
-- ----------------------------------------------------------------------------
ALTER TABLE public.salud_animal_consultas_clinicas
  ADD COLUMN IF NOT EXISTS cita_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'salud_animal_consultas_cita_fk'
                   AND conrelid = 'public.salud_animal_consultas_clinicas'::regclass) THEN
    ALTER TABLE public.salud_animal_consultas_clinicas
      ADD CONSTRAINT salud_animal_consultas_cita_fk
      FOREIGN KEY (cita_id)
      REFERENCES public.salud_animal_turnos_clinica (id)
      ON DELETE SET NULL;
  END IF;
END;
$$;

-- Una consulta por turno (quitar si se permiten varias notas por turno).
CREATE UNIQUE INDEX IF NOT EXISTS uq_salud_animal_consultas_cita
  ON public.salud_animal_consultas_clinicas (cita_id)
  WHERE cita_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_salud_animal_consultas_paciente_fecha
  ON public.salud_animal_consultas_clinicas (paciente_id, fecha DESC);

-- ----------------------------------------------------------------------------
-- 6. Tablas nuevas: alertas, bot, outbox WhatsApp, rate limit público
-- ----------------------------------------------------------------------------

-- Trigger genérico de updated_at para las tablas nuevas.
CREATE OR REPLACE FUNCTION public.salud_animal_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.salud_animal_set_updated_at() FROM PUBLIC, anon, authenticated;

-- 6.1 Alertas internas (urgencias, nuevas citas, cancelaciones, bot en pausa)
CREATE TABLE IF NOT EXISTS public.salud_animal_alertas_internas (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  folio          text NOT NULL UNIQUE
                   DEFAULT ('AL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))),
  tipo           text NOT NULL
                   CHECK (tipo IN ('urgencia','nueva_cita','cancelacion',
                                   'reagendada','bot_pausa','sistema')),
  severidad      text NOT NULL DEFAULT 'media'
                   CHECK (severidad IN ('baja','media','alta','critica')),
  titulo         text NOT NULL,
  mensaje        text NOT NULL,
  turno_id       uuid REFERENCES public.salud_animal_turnos_clinica (id) ON DELETE SET NULL,
  paciente_id    uuid,
  tutor_nombre   text,
  tutor_telefono text,
  mascota_nombre text,
  estado         text NOT NULL DEFAULT 'pendiente'
                   CHECK (estado IN ('pendiente','vista','atendida','descartada')),
  asignada_a     uuid,
  vista_at       timestamptz,
  atendida_at    timestamptz,
  atendida_por   uuid,
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_salud_animal_alertas_dedupe
  ON public.salud_animal_alertas_internas (dedupe_key)
  WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_salud_animal_alertas_pendientes
  ON public.salud_animal_alertas_internas (severidad, created_at DESC)
  WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_salud_animal_alertas_turno
  ON public.salud_animal_alertas_internas (turno_id)
  WHERE turno_id IS NOT NULL;

-- 6.2 Sesiones del bot (una por teléfono+canal; claim con lease; pausa humana)
CREATE TABLE IF NOT EXISTS public.salud_animal_bot_sesiones (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telefono         text NOT NULL,
  telefono_norm    text NOT NULL,
  canal            text NOT NULL DEFAULT 'whatsapp'
                     CHECK (canal IN ('whatsapp')),
  estado           text NOT NULL DEFAULT 'activa'
                     CHECK (estado IN ('activa','pausada','cerrada','expirada')),
  paso             text,
  contexto         jsonb NOT NULL DEFAULT '{}'::jsonb,
  pausa_hasta      timestamptz,
  pausa_motivo     text,
  pausada_por      text,
  ultimo_mensaje_at timestamptz,
  expira_at        timestamptz,
  claim_token      uuid,
  claim_expires_at timestamptz,
  version          integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_salud_animal_bot_sesiones_telefono_canal
    UNIQUE (telefono_norm, canal)
);
CREATE INDEX IF NOT EXISTS idx_salud_animal_bot_sesiones_pausa
  ON public.salud_animal_bot_sesiones (pausa_hasta)
  WHERE estado = 'pausada';

-- 6.3 Mensajes entrantes procesados (idempotencia del webhook + claim)
CREATE TABLE IF NOT EXISTS public.salud_animal_bot_mensajes_procesados (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proveedor          text NOT NULL DEFAULT 'whatsapp',
  mensaje_externo_id text NOT NULL,
  telefono_norm      text,
  tipo               text,
  payload_hash       text,
  estado             text NOT NULL DEFAULT 'recibido'
                       CHECK (estado IN ('recibido','procesando','procesado',
                                         'error','ignorado')),
  claim_token        uuid,
  claim_expires_at   timestamptz,
  intentos           integer NOT NULL DEFAULT 0,
  resultado          jsonb,
  error              text,
  recibido_at        timestamptz NOT NULL DEFAULT now(),
  procesado_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_salud_animal_bot_mensajes_externo
    UNIQUE (proveedor, mensaje_externo_id)
);
CREATE INDEX IF NOT EXISTS idx_salud_animal_bot_mensajes_estado
  ON public.salud_animal_bot_mensajes_procesados (estado, claim_expires_at);
CREATE INDEX IF NOT EXISTS idx_salud_animal_bot_mensajes_telefono
  ON public.salud_animal_bot_mensajes_procesados (telefono_norm, recibido_at DESC)
  WHERE telefono_norm IS NOT NULL;

-- 6.4 Outbox de WhatsApp (confirmación/recordatorio/cancelación/…)
--     El worker reclama con lease (claim_outbox) y confirma con
--     completar_outbox. dedupe_key evita duplicados por reintentos.
CREATE TABLE IF NOT EXISTS public.salud_animal_outbox_whatsapp (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turno_id             uuid REFERENCES public.salud_animal_turnos_clinica (id) ON DELETE SET NULL,
  alerta_id            uuid REFERENCES public.salud_animal_alertas_internas (id) ON DELETE SET NULL,
  telefono             text NOT NULL,
  telefono_norm        text NOT NULL,
  tipo                 text NOT NULL
                         CHECK (tipo IN ('confirmacion','recordatorio','cancelacion',
                                         'reagendada','urgencia_acuse','mensaje')),
  plantilla            text,
  payload              jsonb NOT NULL DEFAULT '{}'::jsonb,
  estado               text NOT NULL DEFAULT 'pendiente'
                         CHECK (estado IN ('pendiente','enviando','enviado',
                                           'error','cancelado')),
  dedupe_key           text NOT NULL UNIQUE,
  programado_para      timestamptz NOT NULL DEFAULT now(),
  intentos             integer NOT NULL DEFAULT 0,
  max_intentos         integer NOT NULL DEFAULT 5
                         CHECK (max_intentos BETWEEN 1 AND 20),
  proximo_intento_at   timestamptz,
  claim_token          uuid,
  claim_expires_at     timestamptz,
  proveedor_mensaje_id text,
  ultimo_error         text,
  enviado_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_salud_animal_outbox_pendientes
  ON public.salud_animal_outbox_whatsapp (programado_para, created_at)
  WHERE estado IN ('pendiente', 'error');
CREATE INDEX IF NOT EXISTS idx_salud_animal_outbox_turno
  ON public.salud_animal_outbox_whatsapp (turno_id)
  WHERE turno_id IS NOT NULL;

-- 6.5 Rate limit público (ventana fija; solo se guarda hash de la clave)
CREATE TABLE IF NOT EXISTS public.salud_animal_rate_limit_publico (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clave_hash     text NOT NULL,
  accion         text NOT NULL,
  ventana_inicio timestamptz NOT NULL,
  contador       integer NOT NULL DEFAULT 1 CHECK (contador >= 1),
  expira_at      timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_salud_animal_rate_limit_ventana
    UNIQUE (clave_hash, accion, ventana_inicio)
);
CREATE INDEX IF NOT EXISTS idx_salud_animal_rate_limit_expira
  ON public.salud_animal_rate_limit_publico (expira_at);

-- Triggers updated_at de las tablas nuevas.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'salud_animal_alertas_internas',
    'salud_animal_bot_sesiones',
    'salud_animal_bot_mensajes_procesados',
    'salud_animal_outbox_whatsapp',
    'salud_animal_rate_limit_publico'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.salud_animal_set_updated_at()', t, t);
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Núcleo interno (sin EXECUTE para anon/authenticated; lo usan las RPC
--    SECURITY DEFINER y service_role). Alertas y outbox se crean en la MISMA
--    transacción que el cambio de turno: o todo o nada.
-- ----------------------------------------------------------------------------

-- Rate limit de ventana fija. Lanza RATE_LIMIT al exceder.
CREATE OR REPLACE FUNCTION public.salud_animal_rate_limit_check(
  p_clave        text,
  p_accion       text,
  p_max          integer,
  p_ventana_seg  integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_hash    text := public.salud_animal_hash_token(coalesce(p_clave, ''));
  v_ventana timestamptz :=
    to_timestamp(floor(extract(epoch FROM now()) / p_ventana_seg) * p_ventana_seg);
  v_contador integer;
BEGIN
  -- Limpieza oportunista de ventanas vencidas de esta clave/acción.
  DELETE FROM public.salud_animal_rate_limit_publico
  WHERE clave_hash = v_hash AND accion = p_accion AND expira_at < now();

  INSERT INTO public.salud_animal_rate_limit_publico
    (clave_hash, accion, ventana_inicio, contador, expira_at)
  VALUES
    (v_hash, p_accion, v_ventana, 1,
     v_ventana + make_interval(secs => p_ventana_seg))
  ON CONFLICT (clave_hash, accion, ventana_inicio)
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
