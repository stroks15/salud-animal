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
