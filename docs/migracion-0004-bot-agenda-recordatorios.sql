-- ============================================================================
-- Migración 0004 — Bot de WhatsApp, agenda con disponibilidad, recordatorios
-- y estado de cirugía (Clínica Veterinaria Salud Animal)
-- ============================================================================
-- CÓMO APLICARLA (manual, en el SQL Editor de Supabase, proyecto "nextli"):
--   1. Abre el proyecto en https://supabase.com/dashboard
--   2. SQL Editor → New query → pega todo este archivo → Run
--   3. Debe terminar en "Success. No rows returned" (o con los conteos).
--
-- NO está aplicada automáticamente: la app funciona sin ella (los datos
-- nuevos viven en el estado local de la app), pero para que el origen de
-- la cita, el teléfono de WhatsApp, el recordatorio y el estado de cirugía
-- se guarden en Supabase, hay que correr esta migración.
--
-- Después de aplicarla, los servicios de sincronización (supabaseService)
-- pueden incluir las columnas nuevas en sus insert/update; hoy no las
-- envían para no romper la base que aún no las tiene.
-- ============================================================================

-- 1) Origen de la cita y teléfono de WhatsApp del tutor (agenda).
ALTER TABLE public.salud_animal_turnos_clinica
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'pagina'
        CHECK (source IN ('pagina', 'whatsapp'));

ALTER TABLE public.salud_animal_turnos_clinica
    ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT;

-- 2) Marca de recordatorio enviado (2 horas antes de la cita).
ALTER TABLE public.salud_animal_turnos_clinica
    ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;

-- 3) Estado de cirugía / operación del paciente + cuándo cambió.
ALTER TABLE public.salud_animal_pacientes
    ADD COLUMN IF NOT EXISTS surgery_status TEXT
        CHECK (surgery_status IS NULL OR surgery_status IN ('en_espera', 'en_cirugia', 'en_recuperacion', 'alta'));

ALTER TABLE public.salud_animal_pacientes
    ADD COLUMN IF NOT EXISTS surgery_status_updated_at TIMESTAMPTZ;

-- 4) La vista de turnos de clínica expone las columnas nuevas para que la
--    app las lea igual que el resto de campos.
CREATE OR REPLACE VIEW public.salud_animal_vw_turnos_clinica AS
SELECT a.id, a.patient_id AS "patientId", p.name AS "patientName",
    p.species, p.breed, t.name AS "ownerName", a.vet_name AS "vetName",
    TO_CHAR(a.date, 'YYYY-MM-DD') AS date, a.time, a.reason, a.status,
    a.notes, a.created_at AS "createdAt",
    a.source, a.whatsapp_phone AS "whatsappPhone",
    a.reminder_sent_at AS "reminderSentAt"
FROM public.salud_animal_turnos_clinica a
LEFT JOIN public.salud_animal_pacientes p ON p.id = a.patient_id
LEFT JOIN public.salud_animal_tutores t ON t.id = p.owner_id;

-- 5) Verificación: deben existir las columnas nuevas.
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('salud_animal_turnos_clinica', 'salud_animal_pacientes')
  AND column_name IN ('source', 'whatsapp_phone', 'reminder_sent_at', 'surgery_status', 'surgery_status_updated_at')
ORDER BY table_name, column_name;
