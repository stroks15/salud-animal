-- =============================================================================
-- SALUD ANIMAL — Esquema de Supabase (Clínica Veterinaria Salud Animal)
-- Proyecto: stroks15/salud-animal · App: https://salud-animal.vercel.app/
--
-- CÓMO USARLO: en Supabase Dashboard → SQL Editor → New query, pega todo
-- este archivo y pulsa Run. Es idempotente: se puede correr varias veces
-- sin duplicar datos (ON CONFLICT DO NOTHING en las semillas).
--
-- Crea:
--   * 15 tablas public.salud_animal_* (las que usa src/domain/services/supabaseService.ts)
--   * 12 vistas public.salud_animal_vw_* con los campos en camelCase que
--     espera la app (la vista de pacientes y la de turnos unen tutores para
--     traer nombre y teléfono del tutor)
--   * Bucket público de Storage "veterinaria-archivos" (comprobantes,
--     recetas y adjuntos de consultas) con políticas para la anon key
--   * Datos semilla FICTICIOS de demostración (los mismos del modo demo):
--     19 vacunas, 7 tutores, 7 pacientes, 4 notas clínicas, 6 dosis,
--     6 productos y 5 servicios. SIN cobros, gastos ni facturas: las
--     finanzas de la clínica empiezan en cero, como deben.
--
-- SEGURIDAD: este diseño sigue el del sistema original — RLS desactivado
-- en las tablas y políticas abiertas en el bucket, porque la app usa la
-- anon key directamente. Cualquiera con la anon key puede leer/escribir.
-- Cuando la clínica esté en uso real, conviene activar RLS con políticas
-- por usuario autenticado (Supabase Auth) y cerrar el bucket. No es un
-- error: es la configuración con la que el sistema original funcionaba.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- PASO 1: TABLAS
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.salud_animal_tutores (
    id VARCHAR(50) PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    address TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_pacientes (
    id VARCHAR(50) PRIMARY KEY,
    owner_id VARCHAR(50) REFERENCES public.salud_animal_tutores(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    species TEXT NOT NULL,
    breed TEXT,
    sex TEXT,
    birth_date DATE,
    photo_url TEXT,
    status TEXT DEFAULT 'active',
    weight_kg NUMERIC(6,2),
    alerts TEXT[],
    weight_history JSONB DEFAULT '[]'::jsonb,
    required_vaccines TEXT[] DEFAULT '{}'::text[],
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_consultas_clinicas (
    id VARCHAR(50) PRIMARY KEY,
    patient_id VARCHAR(50) REFERENCES public.salud_animal_pacientes(id) ON DELETE CASCADE,
    date TIMESTAMPTZ NOT NULL,
    vet_name TEXT NOT NULL,
    notes TEXT NOT NULL,
    prescription TEXT,
    attachments TEXT[],
    attachment_urls TEXT[],
    prescription_url TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_vacunas_catalogo (
    id VARCHAR(50) PRIMARY KEY,
    name TEXT NOT NULL,
    frequency_days INT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_dosis_vacunas (
    id VARCHAR(50) PRIMARY KEY,
    patient_id VARCHAR(50) REFERENCES public.salud_animal_pacientes(id) ON DELETE CASCADE,
    vaccine_id VARCHAR(50) REFERENCES public.salud_animal_vacunas_catalogo(id) ON DELETE SET NULL,
    vaccine_name TEXT NOT NULL,
    application_date DATE NOT NULL,
    expiration_date DATE NOT NULL,
    vet_name TEXT NOT NULL,
    batch TEXT,
    status TEXT DEFAULT 'ok',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_turnos_clinica (
    id VARCHAR(50) PRIMARY KEY,
    patient_id VARCHAR(50) REFERENCES public.salud_animal_pacientes(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    time TEXT NOT NULL,
    vet_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_turnos_peluqueria (
    id VARCHAR(50) PRIMARY KEY,
    patient_id VARCHAR(50) REFERENCES public.salud_animal_pacientes(id) ON DELETE CASCADE,
    service_name TEXT NOT NULL,
    date DATE NOT NULL,
    time TEXT NOT NULL,
    duration_minutes INT NOT NULL,
    price NUMERIC(12,2) NOT NULL,
    status TEXT DEFAULT 'pending',
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_productos (
    id VARCHAR(50) PRIMARY KEY,
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    current_stock INT NOT NULL DEFAULT 0,
    min_stock INT NOT NULL DEFAULT 0,
    price NUMERIC(12,2) NOT NULL DEFAULT 0,
    barcode TEXT,
    price_last_updated DATE DEFAULT CURRENT_DATE,
    update_frequency_days INT DEFAULT 30,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_catalogo_servicios (
    id VARCHAR(50) PRIMARY KEY,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    quantity INT DEFAULT 1,
    is_active BOOLEAN DEFAULT TRUE,
    price NUMERIC(12,2) NOT NULL DEFAULT 0,
    price_last_updated DATE,
    last_sold_at DATE,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_recibos (
    id VARCHAR(50) PRIMARY KEY,
    patient_id VARCHAR(50) REFERENCES public.salud_animal_pacientes(id) ON DELETE SET NULL,
    date DATE NOT NULL,
    document_type TEXT NOT NULL,
    invoice_number TEXT NOT NULL,
    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    perceptions NUMERIC(12,2) DEFAULT 0,
    currency TEXT DEFAULT 'MXN',
    total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL,
    emit_factura BOOLEAN DEFAULT FALSE,
    fiscal_folio TEXT,
    fiscal_folio_vigencia TEXT,
    discount_total NUMERIC(12,2) DEFAULT 0,
    patient_name TEXT,
    owner_name TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_detalle_recibos (
    id VARCHAR(50) PRIMARY KEY,
    receipt_id VARCHAR(50) REFERENCES public.salud_animal_recibos(id) ON DELETE CASCADE,
    product_id VARCHAR(50) REFERENCES public.salud_animal_productos(id) ON DELETE SET NULL,
    service_id VARCHAR(50) REFERENCES public.salud_animal_catalogo_servicios(id) ON DELETE SET NULL,
    description TEXT NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    unit_price NUMERIC(12,2) NOT NULL DEFAULT 0,
    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.salud_animal_facturas_proveedores (
    id VARCHAR(50) PRIMARY KEY,
    supplier_name TEXT NOT NULL,
    cuit TEXT,
    razon_social TEXT,
    linea_negocio TEXT,
    document_type TEXT,
    invoice_number TEXT NOT NULL,
    date DATE NOT NULL,
    payment_date DATE,
    subtotal NUMERIC(12,2) DEFAULT 0,
    tax_amount NUMERIC(12,2) DEFAULT 0,
    perceptions NUMERIC(12,2) DEFAULT 0,
    currency TEXT DEFAULT 'MXN',
    amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    items_count INT DEFAULT 1,
    status TEXT DEFAULT 'pending',
    voucher_name TEXT,
    voucher_url TEXT,
    items JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_presupuestos_proveedores (
    id VARCHAR(50) PRIMARY KEY,
    supplier_name TEXT NOT NULL,
    title TEXT NOT NULL,
    date DATE NOT NULL,
    amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    status TEXT DEFAULT 'draft',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_gastos (
    id VARCHAR(50) PRIMARY KEY,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    date DATE NOT NULL,
    month_key TEXT,
    responsible TEXT,
    allocation TEXT,
    payment_method TEXT,
    note TEXT,
    voucher_file TEXT,
    voucher_url TEXT,
    status TEXT DEFAULT 'paid',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salud_animal_pagos_proveedores (
    id VARCHAR(50) PRIMARY KEY,
    bill_id VARCHAR(50) REFERENCES public.salud_animal_facturas_proveedores(id) ON DELETE CASCADE,
    bill_invoice_number TEXT,
    supplier_name TEXT,
    date DATE,
    amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_method TEXT,
    note TEXT,
    voucher_name TEXT,
    voucher_url TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Columnas que la app usa y que el esquema viejo no tenía (por si las
-- tablas ya existían de una versión anterior).
ALTER TABLE public.salud_animal_pacientes
    ADD COLUMN IF NOT EXISTS weight_history JSONB DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS required_vaccines TEXT[] DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.salud_animal_consultas_clinicas
    ADD COLUMN IF NOT EXISTS attachment_urls TEXT[],
    ADD COLUMN IF NOT EXISTS prescription_url TEXT;
ALTER TABLE public.salud_animal_recibos
    ADD COLUMN IF NOT EXISTS emit_factura BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS fiscal_folio TEXT,
    ADD COLUMN IF NOT EXISTS fiscal_folio_vigencia TEXT,
    ADD COLUMN IF NOT EXISTS discount_total NUMERIC(12,2) DEFAULT 0,
    ADD COLUMN IF NOT EXISTS patient_name TEXT,
    ADD COLUMN IF NOT EXISTS owner_name TEXT,
    ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.salud_animal_facturas_proveedores
    ADD COLUMN IF NOT EXISTS voucher_name TEXT,
    ADD COLUMN IF NOT EXISTS voucher_url TEXT,
    ADD COLUMN IF NOT EXISTS items JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.salud_animal_gastos
    ADD COLUMN IF NOT EXISTS responsible TEXT,
    ADD COLUMN IF NOT EXISTS allocation TEXT,
    ADD COLUMN IF NOT EXISTS payment_method TEXT,
    ADD COLUMN IF NOT EXISTS note TEXT,
    ADD COLUMN IF NOT EXISTS voucher_file TEXT,
    ADD COLUMN IF NOT EXISTS voucher_url TEXT;

-- -----------------------------------------------------------------------------
-- PASO 2: VISTAS (los nombres en camelCase que espera la app)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.salud_animal_vw_pacientes AS
SELECT p.id, p.owner_id AS "ownerId", t.name AS "ownerName", t.phone AS "ownerPhone",
    p.name, p.species, p.breed, p.sex,
    TO_CHAR(p.birth_date, 'YYYY-MM-DD') AS "birthDate",
    p.photo_url AS "photoUrl", p.status, p.weight_kg AS "weightKg", p.alerts,
    p.weight_history AS "weightHistory", p.required_vaccines AS "requiredVaccines",
    p.created_at AS "createdAt"
FROM public.salud_animal_pacientes p
LEFT JOIN public.salud_animal_tutores t ON t.id = p.owner_id;

CREATE OR REPLACE VIEW public.salud_animal_vw_consultas_clinicas AS
SELECT id, patient_id AS "patientId", date, vet_name AS "vetName", notes,
    prescription, attachments, attachment_urls AS "attachmentUrls",
    prescription_url AS "prescriptionUrl", created_at AS "createdAt"
FROM public.salud_animal_consultas_clinicas;

CREATE OR REPLACE VIEW public.salud_animal_vw_dosis_vacunas AS
SELECT id, patient_id AS "patientId", vaccine_id AS "vaccineId",
    vaccine_name AS "vaccineName",
    TO_CHAR(application_date, 'YYYY-MM-DD') AS "applicationDate",
    TO_CHAR(expiration_date, 'YYYY-MM-DD') AS "expirationDate",
    vet_name AS "vetName", batch, status, created_at AS "createdAt"
FROM public.salud_animal_dosis_vacunas;

CREATE OR REPLACE VIEW public.salud_animal_vw_turnos_clinica AS
SELECT a.id, a.patient_id AS "patientId", p.name AS "patientName",
    p.species, p.breed, t.name AS "ownerName", a.vet_name AS "vetName",
    TO_CHAR(a.date, 'YYYY-MM-DD') AS date, a.time, a.reason, a.status,
    a.notes, a.created_at AS "createdAt"
FROM public.salud_animal_turnos_clinica a
LEFT JOIN public.salud_animal_pacientes p ON p.id = a.patient_id
LEFT JOIN public.salud_animal_tutores t ON t.id = p.owner_id;

CREATE OR REPLACE VIEW public.salud_animal_vw_turnos_peluqueria AS
SELECT a.id, a.patient_id AS "patientId", p.name AS "patientName",
    p.species, p.breed, t.name AS "ownerName",
    a.service_name AS "serviceName",
    TO_CHAR(a.date, 'YYYY-MM-DD') AS date, a.time,
    a.duration_minutes AS "durationMinutes", a.price, a.status, a.notes,
    a.created_at AS "createdAt"
FROM public.salud_animal_turnos_peluqueria a
LEFT JOIN public.salud_animal_pacientes p ON p.id = a.patient_id
LEFT JOIN public.salud_animal_tutores t ON t.id = p.owner_id;

CREATE OR REPLACE VIEW public.salud_animal_vw_productos AS
SELECT id, sku, name, category, current_stock AS "currentStock",
    min_stock AS "minStock", price, barcode,
    price_last_updated AS "priceLastUpdated",
    update_frequency_days AS "updateFrequencyDays",
    created_at AS "createdAt"
FROM public.salud_animal_productos;

CREATE OR REPLACE VIEW public.salud_animal_vw_recibos AS
SELECT id, patient_id AS "patientId", date,
    document_type AS "documentType",
    invoice_number AS "invoiceNumber", invoice_number AS "receiptNumber",
    subtotal, tax_amount AS "taxAmount", perceptions, currency,
    total_amount AS "totalAmount", total_amount AS "total",
    payment_method AS "paymentMethod",
    emit_factura AS "emitFactura", fiscal_folio AS "fiscalFolio",
    fiscal_folio_vigencia AS "fiscalFolioVigencia",
    discount_total AS "discountTotal",
    patient_name AS "patientName", owner_name AS "ownerName",
    created_at AS "createdAt"
FROM public.salud_animal_recibos;

CREATE OR REPLACE VIEW public.salud_animal_vw_detalle_recibos AS
SELECT id, receipt_id AS "receiptId", product_id AS "productId",
    service_id AS "serviceId", description, quantity,
    unit_price AS "unitPrice", subtotal
FROM public.salud_animal_detalle_recibos;

CREATE OR REPLACE VIEW public.salud_animal_vw_facturas_proveedores AS
SELECT id, supplier_name AS "supplierName", cuit,
    razon_social AS "razonSocial", linea_negocio AS "lineaNegocio",
    document_type AS "documentType", invoice_number AS "invoiceNumber",
    TO_CHAR(date, 'YYYY-MM-DD') AS date,
    TO_CHAR(payment_date, 'YYYY-MM-DD') AS "paymentDate",
    subtotal, tax_amount AS "taxAmount", perceptions, currency, amount,
    items_count AS "itemsCount", status,
    voucher_name AS "voucherName", voucher_url AS "voucherUrl",
    items, created_at AS "createdAt"
FROM public.salud_animal_facturas_proveedores;

CREATE OR REPLACE VIEW public.salud_animal_vw_presupuestos_proveedores AS
SELECT id, supplier_name AS "supplierName", title,
    TO_CHAR(date, 'YYYY-MM-DD') AS date, amount, status,
    created_at AS "createdAt"
FROM public.salud_animal_presupuestos_proveedores;

CREATE OR REPLACE VIEW public.salud_animal_vw_gastos AS
SELECT id, category, description, amount,
    TO_CHAR(date, 'YYYY-MM-DD') AS date, month_key AS "monthKey",
    responsible, allocation, payment_method AS "paymentMethod",
    note, voucher_file AS "voucherFile", voucher_url AS "voucherUrl",
    status, created_at AS "createdAt"
FROM public.salud_animal_gastos;

CREATE OR REPLACE VIEW public.salud_animal_vw_pagos_proveedores AS
SELECT id, bill_id AS "billId", bill_invoice_number AS "billInvoiceNumber",
    supplier_name AS "supplierName",
    TO_CHAR(date, 'YYYY-MM-DD') AS date, amount,
    payment_method AS "paymentMethod", note,
    voucher_name AS "voucherName", voucher_url AS "voucherUrl",
    created_at AS "createdAt"
FROM public.salud_animal_pagos_proveedores;

-- -----------------------------------------------------------------------------
-- PASO 3: RLS DESACTIVADO (mismo diseño del sistema original: la app usa
-- la anon key directamente; ver nota de seguridad al inicio del archivo)
-- -----------------------------------------------------------------------------
ALTER TABLE public.salud_animal_tutores DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_pacientes DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_consultas_clinicas DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_vacunas_catalogo DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_dosis_vacunas DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_turnos_clinica DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_turnos_peluqueria DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_productos DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_catalogo_servicios DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_recibos DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_detalle_recibos DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_facturas_proveedores DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_presupuestos_proveedores DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_gastos DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.salud_animal_pagos_proveedores DISABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- PASO 4: STORAGE — bucket público "veterinaria-archivos"
-- (comprobantes de facturas, comprobantes de gastos, recetas y adjuntos)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('veterinaria-archivos', 'veterinaria-archivos', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "public read veterinaria-archivos" ON storage.objects;
CREATE POLICY "public read veterinaria-archivos"
ON storage.objects FOR SELECT
USING (bucket_id = 'veterinaria-archivos');

DROP POLICY IF EXISTS "anon upload veterinaria-archivos" ON storage.objects;
CREATE POLICY "anon upload veterinaria-archivos"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'veterinaria-archivos');

DROP POLICY IF EXISTS "anon update veterinaria-archivos" ON storage.objects;
CREATE POLICY "anon update veterinaria-archivos"
ON storage.objects FOR UPDATE
USING (bucket_id = 'veterinaria-archivos');

DROP POLICY IF EXISTS "anon delete veterinaria-archivos" ON storage.objects;
CREATE POLICY "anon delete veterinaria-archivos"
ON storage.objects FOR DELETE
USING (bucket_id = 'veterinaria-archivos');

-- -----------------------------------------------------------------------------
-- PASO 5: DATOS SEMILLA FICTICIOS (los mismos del modo demo de la app)
-- Sin cobros, gastos ni facturas: las finanzas empiezan en cero.
-- -----------------------------------------------------------------------------

INSERT INTO public.salud_animal_vacunas_catalogo (id, name, frequency_days) VALUES
('vac-1', 'SÉXTUPLE CANINA', 365),
('vac-2', 'ANTIRRÁBICA', 365),
('vac-3', 'QUÍNTUPLE CANINA', 365),
('vac-4', 'TRIPLE FELINA', 365),
('vac-5', 'TOS DE LAS PERRERAS / KC', 365),
('vac-6', 'LEUCEMIA FELINA', 365),
('vac-7', 'PUPPY DP / PRIMOVACUNACIÓN', 30),
('vac-8', 'GIARDIA CANINA', 365),
('vac-9', 'ANTIPARASITARIA INTERNA', 90),
('vac-10', 'ANTIPARASITARIA EXTERNA (Pipeta / Comprimido)', 30),
('vac-11', 'CORONAVIRUS CANINO', 365),
('vac-12', 'LEPTOSPIROSIS REFUERZO', 365),
('vac-13', 'MOQUILLO-SARAMPION', 365),
('vac-14', 'MOQUILLO-HEPATITIS', 365),
('vac-15', 'PARVOVIRUS', 365),
('vac-16', 'PANLEUCOPENIA', 365),
('vac-17', 'ANTITETÁNICA', 365),
('vac-18', 'ANTICONCEPTIVA', 365),
('vac-19', 'COMPLEJO RESPIRATORIO', 365)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.salud_animal_tutores (id, name, phone, address) VALUES
('owner-0', 'Sin tutor asignado', '', ''),
('owner-1', 'Ana García', '55 0000 0001', 'Calle Ejemplo 100, Col. México, Nezahualcóyotl'),
('owner-2', 'Luis Hernández', '55 0000 0002', 'Calle Ejemplo 200, Col. México, Nezahualcóyotl'),
('owner-3', 'María Torres', '55 0000 0003', 'Calle Ejemplo 300, Col. México, Nezahualcóyotl'),
('owner-4', 'Jorge Ramírez', '55 0000 0004', 'Calle Ejemplo 400, Col. México, Nezahualcóyotl'),
('owner-5', 'Carmen López', '55 0000 0005', 'Calle Ejemplo 500, Col. México, Nezahualcóyotl'),
('owner-6', 'Pedro Sánchez', '55 0000 0006', 'Calle Ejemplo 600, Col. México, Nezahualcóyotl')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.salud_animal_pacientes
(id, owner_id, name, species, breed, sex, birth_date, status, weight_kg, alerts, weight_history, required_vaccines) VALUES
('patient-1', 'owner-1', 'Rocky', 'Canino', 'Pug', 'Macho', '2021-03-10', 'active', 9.5,
 ARRAY['Esterilizado']::text[], '[{"date": "2021-03-10", "weightKg": 9.5}]'::jsonb, '{}'::text[]),
('patient-2', 'owner-2', 'Luna', 'Felino', 'Siamés', 'Hembra', '2022-06-15', 'active', 4.2,
 '{}'::text[], '[{"date": "2022-06-15", "weightKg": 4.2}]'::jsonb, '{}'::text[]),
('patient-3', 'owner-3', 'Max', 'Canino', 'Labrador', 'Macho', '2020-01-20', 'active', 28,
 ARRAY['Esterilizado']::text[], '[{"date": "2020-01-20", "weightKg": 28}]'::jsonb, '{}'::text[]),
('patient-4', 'owner-4', 'Mishi', 'Felino', 'Mestizo', 'Hembra', '2023-02-05', 'active', 3.8,
 '{}'::text[], '[{"date": "2023-02-05", "weightKg": 3.8}]'::jsonb, '{}'::text[]),
('patient-5', 'owner-5', 'Toby', 'Canino', 'Chihuahua', 'Macho', '2024-05-12', 'active', 2.5,
 '{}'::text[], '[{"date": "2024-05-12", "weightKg": 2.5}]'::jsonb, '{}'::text[]),
('patient-6', 'owner-6', 'Coco', 'Canino', 'Schnauzer', 'Hembra', '2019-11-30', 'active', 8,
 ARRAY['Esterilizada']::text[], '[{"date": "2019-11-30", "weightKg": 8}]'::jsonb, '{}'::text[]),
('patient-7', 'owner-0', 'Firulais', 'Canino', 'Mestizo', 'Macho', '2022-01-01', 'active', 12,
 '{}'::text[], '[]'::jsonb, '{}'::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.salud_animal_consultas_clinicas
(id, patient_id, date, vet_name, notes) VALUES
('note-1', 'patient-1', '2026-11-20T00:00:00Z', 'Veterinario',
 'DIAGNÓSTICO: CONTROL

Rocky se encuentra bien, sin tos ni secreciones. Se revisó peso y se mantiene en 9.5 kg.

Temperatura: 38.5°C'),
('note-2', 'patient-3', '2026-12-02T00:00:00Z', 'Veterinario',
 'DIAGNÓSTICO: CONSULTA GENERAL

Max acudió por revisión anual. Buen estado general, se recomienda continuar con ejercicio diario.

Temperatura: 38.7°C'),
('note-3', 'patient-2', '2026-12-03T00:00:00Z', 'Veterinario',
 'DIAGNÓSTICO: ESTERILIZACIÓN

Luna fue esterilizada sin complicaciones. Se indicó reposo y revisión en 10 días.

Temperatura: 38.4°C'),
('note-4', 'patient-5', '2026-11-18T00:00:00Z', 'Veterinario',
 'DIAGNÓSTICO: CONTROL

Toby, revisión general y baño. Sin hallazgos relevantes.

Temperatura: 38.6°C')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.salud_animal_dosis_vacunas
(id, patient_id, vaccine_id, vaccine_name, application_date, expiration_date, vet_name, batch, status) VALUES
('dose-1', 'patient-1', 'vac-2', 'ANTIRRÁBICA', '2026-11-20', '2027-11-20', 'Veterinario', 'DEMO-001', 'ok'),
('dose-2', 'patient-2', 'vac-4', 'TRIPLE FELINA', '2026-10-05', '2027-10-05', 'Veterinario', 'DEMO-002', 'ok'),
('dose-3', 'patient-3', 'vac-1', 'SÉXTUPLE CANINA', '2026-12-02', '2027-12-02', 'Veterinario', 'DEMO-003', 'ok'),
('dose-4', 'patient-4', 'vac-4', 'TRIPLE FELINA', '2026-09-12', '2027-09-12', 'Veterinario', 'DEMO-004', 'ok'),
('dose-5', 'patient-5', 'vac-7', 'PUPPY DP / PRIMOVACUNACIÓN', '2026-11-18', '2026-12-18', 'Veterinario', 'DEMO-005', 'due_soon'),
('dose-6', 'patient-6', 'vac-2', 'ANTIRRÁBICA', '2026-08-30', '2027-08-30', 'Veterinario', 'DEMO-006', 'ok')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.salud_animal_productos
(id, sku, name, category, current_stock, min_stock, price, price_last_updated, update_frequency_days) VALUES
('prod-1', 'ALI-CROQ-15', 'Croquetas perro adulto 15 kg', 'Alimentación', 12, 4, 850, '2026-12-01', 30),
('prod-2', 'ALI-GATO-7', 'Croquetas gato 7 kg', 'Alimentación', 8, 3, 620, '2026-12-01', 30),
('prod-3', 'MED-ANTIR-10', 'Vacuna antirrábica (dosis)', 'Medicamentos', 20, 5, 180, '2026-12-01', 30),
('prod-4', 'MED-DESP-01', 'Desparasitante interno', 'Medicamentos', 15, 5, 120, '2026-12-01', 30),
('prod-5', 'INS-SHAM-01', 'Shampoo medicado 500 ml', 'Insumos Clínicos', 6, 2, 150, '2026-12-01', 30),
('prod-6', 'ACC-COLL-01', 'Collar isabelino', 'Accesorios', 10, 3, 90, '2026-12-01', 30)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.salud_animal_catalogo_servicios
(id, category, name, description, quantity, is_active, price, price_last_updated) VALUES
('srv-1', 'clinica', 'Consulta médica', 'Consulta general veterinaria', 1, true, 350, '2026-12-01'),
('srv-2', 'clinica', 'Esterilización canina', 'Cirugía de esterilización para perro', 1, true, 1200, '2026-12-01'),
('srv-3', 'clinica', 'Vacunación antirrábica', 'Aplicación de vacuna antirrábica', 1, true, 250, '2026-12-01'),
('srv-4', 'peluqueria', 'Baño y secado completo', 'Baño con shampoo neutro y secado', 1, true, 300, '2026-12-01'),
('srv-5', 'peluqueria', 'Corte y peinado', 'Corte de raza o a máquina con tijera', 1, true, 450, '2026-12-01')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- VERIFICACIÓN (corre estas consultas después para confirmar conteos)
-- -----------------------------------------------------------------------------
-- SELECT 'tutores', COUNT(*) FROM public.salud_animal_tutores
-- UNION ALL SELECT 'pacientes', COUNT(*) FROM public.salud_animal_pacientes
-- UNION ALL SELECT 'consultas', COUNT(*) FROM public.salud_animal_consultas_clinicas
-- UNION ALL SELECT 'vacunas_catalogo', COUNT(*) FROM public.salud_animal_vacunas_catalogo
-- UNION ALL SELECT 'dosis', COUNT(*) FROM public.salud_animal_dosis_vacunas
-- UNION ALL SELECT 'productos', COUNT(*) FROM public.salud_animal_productos
-- UNION ALL SELECT 'servicios', COUNT(*) FROM public.salud_animal_catalogo_servicios
-- UNION ALL SELECT 'recibos', COUNT(*) FROM public.salud_animal_recibos
-- UNION ALL SELECT 'gastos', COUNT(*) FROM public.salud_animal_gastos
-- UNION ALL SELECT 'facturas_proveedores', COUNT(*) FROM public.salud_animal_facturas_proveedores;
-- Esperado: 7, 7, 4, 19, 6, 6, 5, 0, 0, 0.
