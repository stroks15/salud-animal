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
