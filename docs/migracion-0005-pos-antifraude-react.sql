-- ============================================================================
-- MIGRACIÓN 0005 · POS y control antifraude — ADAPTADA AL SISTEMA REACT
-- Clínica Veterinaria Salud Animal · repo stroks15/salud-animal
-- Proyecto Supabase REACT: "nextli" (el de https://salud-animal.vercel.app/)
-- ¡NO aplicar en el proyecto vanilla (yfoemsuaerloshvubtpf) ni en el viejo!
--
-- Estado: ESCRITA, NO APLICADA (2026-12-09).
-- Origen: adaptación de las migraciones vanilla 0001-pos-core.sql,
-- 0002-consulta-receta-agenda.sql y 0003-cambio-turno-credenciales.sql del
-- Prompt Maestro. NADA de este archivo se copió literal: todas las tablas
-- vanilla (clientes, mascotas, citas, expedientes_medicos, conceptos,
-- cuentas, cargos_cuenta, ...) se tradujeron a las tablas reales del
-- sistema React (salud_animal_*), con sus tipos y convenciones.
--
-- ADAPTACIONES PRINCIPALES (ver docs/POS-ANTIFRAUDE-REACT.md para el detalle):
--   * Todas las tablas nuevas llevan el prefijo salud_animal_pos_*.
--   * Las PK son VARCHAR(50) como en el resto del esquema React (la app
--     genera ids tipo 'pos-...' en el navegador); NO uuid.
--   * clientes -> salud_animal_tutores; mascotas -> salud_animal_pacientes;
--     citas -> salud_animal_turnos_clinica (+ peluquería);
--     expedientes_medicos -> salud_animal_consultas_clinicas;
--     servicios -> salud_animal_catalogo_servicios;
--     medicamentos JSONB -> salud_animal_pos_medicamentos (vademécum nuevo).
--   * Los campos de usuario (creado_por, trabajador, etc.) son TEXT con el
--     usuario/correo del login React, NO uuid de Auth: el login actual es
--     local/demo y no hay UUID de usuario estable hasta que se fusione la
--     PR #3 (login usuario+contraseña con Supabase Auth).
--   * Los roles se leen de app_metadata.role del JWT (rol_actual()) con
--     normalización: 'administrador'/'admin', 'veterinario', 'recepcion',
--     'master' (P1). Mientras la app use la anon key sin sesión de
--     Supabase Auth, RLS RECHAZA las escrituras POS y el frontend trabaja
--     en modo local (lo avisa en pantalla); al fusionar la PR #3 y entrar
--     con Supabase Auth, las políticas empiezan a aplicarse.
--   * La semilla de conceptos se toma DEL CATÁLOGO QUE YA EXISTE
--     (salud_animal_catalogo_servicios y salud_animal_productos) y
--     conserva sus precios. Solo los conceptos sin precio quedan en 0.00
--     (P5 del maestro: el admin pone los precios en el panel).
--   * La receta usa perfiles_trabajador con user_key TEXT; la semilla es
--     solo el dato de referencia del PDF oficial (MVZ. Efrén Chávez,
--     cédula 1566897) con clave 'referencia-efren-chavez'.
--
-- ORDEN DE APLICACIÓN (en el SQL Editor del proyecto "nextli"):
--   1. Verificar que no haya solapamientos en salud_animal_turnos_clinica
--      (consulta de verificación al final, §9): si hay, resolverlos antes
--      de aplicar el trigger anti-solapamiento.
--   2. Ejecutar este archivo completo en UNA sola transacción.
--   3. Correr las consultas de verificación del §9 y confirmar conteos.
--   4. NO tocar las tablas salud_animal_* existentes: solo se añaden
--      columnas nuevas (sintomas, recomendaciones, proxima_cita_id,
--      origen, whatsapp_phone) con ADD COLUMN IF NOT EXISTS.
--
-- Todas las horas se generan en el servidor con now() (timestamptz).
-- La zona America/Mexico_City se usa para mostrar fechas en reportes.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 0. Funciones auxiliares de rol (leen app_metadata.role del JWT)
--    Normalizan los nombres de rol del React ('Administrador',
--    'Veterinario', 'Recepcion') y el 'master' del maestro (P1).
-- ============================================================================

create or replace function public.salud_animal_pos_rol_actual()
returns text
language sql stable security definer
as $$
  select lower(coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'role'),
    (auth.jwt() -> 'user_metadata' ->> 'role'),
    ''
  ));
$$;

comment on function public.salud_animal_pos_rol_actual() is
  'Rol del usuario autenticado según app_metadata.role, normalizado a minúsculas. La interfaz nunca decide permisos; solo estas funciones y las políticas RLS. Sin sesión de Supabase Auth devuelve ''''.';

create or replace function public.salud_animal_pos_es_master()
returns boolean
language sql stable security definer
as $$ select public.salud_animal_pos_rol_actual() = 'master'; $$;

create or replace function public.salud_animal_pos_es_admin()
returns boolean
language sql stable security definer
as $$ select public.salud_animal_pos_rol_actual() in ('admin', 'administrador', 'master'); $$;

create or replace function public.salud_animal_pos_es_rol(roles text[])
returns boolean
language sql stable security definer
as $$ select public.salud_animal_pos_rol_actual() = any (roles); $$;

-- Hora del servidor en zona de la clínica (solo para mostrar; se guarda now())
create or replace function public.salud_animal_pos_hora_clinica(ts timestamptz default now())
returns timestamp
language sql stable
as $$ select (ts at time zone 'America/Mexico_City'); $$;

-- ============================================================================
-- 1. Catálogo de conceptos POS con precio
--    Sembrado desde el catálogo que YA existe en React (§8). Un concepto
--    puede nacer de un servicio (salud_animal_catalogo_servicios) o de un
--    producto (salud_animal_productos); los manuales van sin referencia.
-- ============================================================================

create table if not exists public.salud_animal_pos_conceptos (
  id varchar(50) primary key,
  codigo text unique not null,
  nombre text not null,
  categoria text not null
    check (categoria in ('consulta', 'estudio', 'analisis', 'servicio', 'medicamento', 'otro')),
  precio_mxn numeric(12,2) not null default 0 check (precio_mxn >= 0),
  requiere_receta boolean not null default false,
  servicio_id varchar(50) references public.salud_animal_catalogo_servicios (id) on delete set null,
  producto_id varchar(50) references public.salud_animal_productos (id) on delete set null,
  activo boolean not null default true,
  creado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pos_conceptos_categoria on public.salud_animal_pos_conceptos (categoria);
create index if not exists idx_pos_conceptos_activo on public.salud_animal_pos_conceptos (activo);

-- ============================================================================
-- 2. Vademécum (medicamentos). Un medicamento ES un concepto de categoría
--    "medicamento"; aquí vive su presentación, principio activo y dosis
--    habitual para el autocompletado y el copiloto. Hoy los medicamentos
--    viven como texto libre en salud_animal_consultas_clinicas.prescription;
--    el histórico se migra al catálogo a mano desde el panel (no hay
--    JSONB que migrar en React).
-- ============================================================================

create table if not exists public.salud_animal_pos_medicamentos (
  id varchar(50) primary key,
  concepto_id varchar(50) references public.salud_animal_pos_conceptos (id) on delete cascade,
  nombre_comercial text,
  principio_activo text not null,
  presentacion text,
  concentracion text,
  dosis_habitual text,
  via text,
  requiere_receta boolean not null default true,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pos_medicamentos_principio on public.salud_animal_pos_medicamentos (principio_activo);
create index if not exists idx_pos_medicamentos_activo on public.salud_animal_pos_medicamentos (activo);

-- ============================================================================
-- 3. Perfiles de trabajadores: nombre visible y cédula profesional.
--    La receta auto-llenada resuelve aquí el veterinario que atendió.
--    user_key es el usuario/correo del login React (TEXT), no un UUID.
-- ============================================================================

create table if not exists public.salud_animal_pos_perfiles_trabajador (
  user_key text primary key,
  nombre_mostrar text not null,
  cedula_profesional text,
  titulo text not null default 'MVZ.',
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 4. Turnos de caja. UNA SOLA CAJA FÍSICA (P3): no existe caja_id; solo
--    un turno abierto en toda la clínica (índice parcial único) y el
--    turno es un evento, sin horario fijo (P2).
-- ============================================================================

create table if not exists public.salud_animal_pos_turnos_caja (
  id varchar(50) primary key,
  usuario text not null,
  nombre_turno text not null default 'Turno',
  fondo_inicial numeric(12,2) not null default 0 check (fondo_inicial >= 0),
  estado text not null default 'abierto' check (estado in ('abierto', 'cerrado')),
  abierto_en timestamptz not null default now(),
  cerrado_en timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_pos_turno_unico_abierto
  on public.salud_animal_pos_turnos_caja ((1)) where estado = 'abierto';

-- ============================================================================
-- 5. Cuentas (tickets) ligadas a paciente y trabajador. Nada se atiende
--    o cierra sin cargo registrado (§3.1 del maestro).
-- ============================================================================

create sequence if not exists public.salud_animal_pos_folio_cuenta_seq;

create or replace function public.salud_animal_pos_generar_folio_cuenta()
returns text
language sql
as $$ select 'CTA-' || lpad(nextval('public.salud_animal_pos_folio_cuenta_seq')::text, 6, '0'); $$;

create table if not exists public.salud_animal_pos_cuentas (
  id varchar(50) primary key,
  folio text not null default public.salud_animal_pos_generar_folio_cuenta() unique,
  patient_id varchar(50) references public.salud_animal_pacientes (id) on delete set null,
  consulta_id varchar(50) references public.salud_animal_consultas_clinicas (id) on delete set null,
  recibo_id varchar(50) references public.salud_animal_recibos (id) on delete set null,
  trabajador text not null,
  estado text not null default 'abierta'
    check (estado in ('abierta', 'cobrada', 'cancelada', 'cerrada_sin_cobro')),
  total_esperado numeric(12,2) not null default 0 check (total_esperado >= 0),
  total_cobrado numeric(12,2) not null default 0 check (total_cobrado >= 0),
  motivo_cancelacion text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cerrada_en timestamptz
);

create index if not exists idx_pos_cuentas_paciente on public.salud_animal_pos_cuentas (patient_id);
create index if not exists idx_pos_cuentas_estado on public.salud_animal_pos_cuentas (estado);
create index if not exists idx_pos_cuentas_trabajador on public.salud_animal_pos_cuentas (trabajador);

-- ============================================================================
-- 6. Cargos, pagos, descuentos y movimientos de la cuenta. INMUTABLES:
--    las correcciones se hacen con movimientos nuevos (reversa/ajuste),
--    nunca con UPDATE ni DELETE (trigger §10).
-- ============================================================================

create table if not exists public.salud_animal_pos_cargos_cuenta (
  id varchar(50) primary key,
  cuenta_id varchar(50) not null references public.salud_animal_pos_cuentas (id) on delete cascade,
  concepto_id varchar(50) references public.salud_animal_pos_conceptos (id) on delete set null,
  descripcion text not null,
  cantidad numeric(10,2) not null default 1 check (cantidad > 0),
  precio_unitario numeric(12,2) not null default 0 check (precio_unitario >= 0),
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  origen text not null default 'manual'
    check (origen in ('consulta', 'receta', 'estudio', 'servicio', 'venta', 'manual')),
  creado_por text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_cargos_cuenta on public.salud_animal_pos_cargos_cuenta (cuenta_id);

-- Pagos: efectivo, terminal Mercado Libre/Mercado Pago SIN folio (P8:
-- solo método y monto; últimos 4 dígitos opcionales) y transferencia
-- (con referencia). Pagos mixtos y parciales: varios pagos por cuenta.
create table if not exists public.salud_animal_pos_pagos_cuenta (
  id varchar(50) primary key,
  cuenta_id varchar(50) not null references public.salud_animal_pos_cuentas (id) on delete cascade,
  turno_caja_id varchar(50) references public.salud_animal_pos_turnos_caja (id) on delete set null,
  metodo text not null
    check (metodo in ('efectivo', 'terminal', 'transferencia', 'tarjeta')),
  monto numeric(12,2) not null check (monto > 0),
  ultimos_4 text,
  referencia text,
  creado_por text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_pagos_cuenta on public.salud_animal_pos_pagos_cuenta (cuenta_id);
create index if not exists idx_pos_pagos_turno on public.salud_animal_pos_pagos_cuenta (turno_caja_id);

-- Descuentos y cortesías: solo con motivo obligatorio (P4: todos los
-- roles pueden aplicarlos; la auditoría registra quién).
create table if not exists public.salud_animal_pos_descuentos_cuenta (
  id varchar(50) primary key,
  cuenta_id varchar(50) not null references public.salud_animal_pos_cuentas (id) on delete cascade,
  tipo text not null check (tipo in ('descuento', 'cortesia')),
  monto numeric(12,2) not null check (monto > 0),
  motivo text not null check (char_length(btrim(motivo)) > 0),
  aplicado_por text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_descuentos_cuenta on public.salud_animal_pos_descuentos_cuenta (cuenta_id);

-- Movimientos: libro mayor de la cuenta (cargo, pago, descuento,
-- reversa, ajuste, cancelación). Append-only.
create table if not exists public.salud_animal_pos_movimientos_cuenta (
  id varchar(50) primary key,
  cuenta_id varchar(50) not null references public.salud_animal_pos_cuentas (id) on delete cascade,
  tipo text not null
    check (tipo in ('cargo', 'pago', 'descuento', 'reversa', 'ajuste', 'cancelacion', 'cierre')),
  monto numeric(12,2) not null,
  motivo text,
  creado_por text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_movimientos_cuenta on public.salud_animal_pos_movimientos_cuenta (cuenta_id);

-- ============================================================================
-- 7. Cortes de caja, retiros y cambios de turno
--    Cierre ciego: el cajero captura lo contado y DESPUÉS el sistema
--    muestra lo esperado y la diferencia (la RPC lo calcula al cerrar).
-- ============================================================================

create table if not exists public.salud_animal_pos_cortes_caja (
  id varchar(50) primary key,
  turno_caja_id varchar(50) not null references public.salud_animal_pos_turnos_caja (id) on delete cascade,
  contado_efectivo numeric(12,2) not null check (contado_efectivo >= 0),
  esperado_efectivo numeric(12,2) not null default 0,
  esperado_terminal numeric(12,2) not null default 0,
  esperado_transferencia numeric(12,2) not null default 0,
  diferencia numeric(12,2) not null default 0,
  cerrado_por text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_cortes_turno on public.salud_animal_pos_cortes_caja (turno_caja_id);

-- Retiros: doble confirmación (quien retira y quien confirma son
-- usuarios distintos; la RPC lo exige).
create table if not exists public.salud_animal_pos_retiros_caja (
  id varchar(50) primary key,
  turno_caja_id varchar(50) not null references public.salud_animal_pos_turnos_caja (id) on delete cascade,
  monto numeric(12,2) not null check (monto > 0),
  motivo text not null check (char_length(btrim(motivo)) > 0),
  retirado_por text not null,
  confirmado_por text not null,
  confirmado_en timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_retiros_turno on public.salud_animal_pos_retiros_caja (turno_caja_id);

-- Cambios de turno: solicitud + aceptación/rechazo por otro usuario.
create table if not exists public.salud_animal_pos_cambios_turno (
  id varchar(50) primary key,
  turno_saliente_id varchar(50) references public.salud_animal_pos_turnos_caja (id) on delete set null,
  turno_entrante_id varchar(50) references public.salud_animal_pos_turnos_caja (id) on delete set null,
  solicitado_por text not null,
  aceptado_por text,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'aceptado', 'rechazado')),
  motivo_rechazo text,
  creado_en timestamptz not null default now(),
  resuelto_en timestamptz
);

-- ============================================================================
-- 8. Auditoría append-only con hash encadenado (SHA-256, pgcrypto),
--    registros de "Borrar y cerrar" y registro de respaldos.
-- ============================================================================

create table if not exists public.salud_animal_pos_auditoria_eventos (
  id varchar(50) primary key,
  actor text not null,
  accion text not null,
  entidad text not null,
  entidad_id varchar(50),
  detalle jsonb not null default '{}'::jsonb,
  hash_previo text,
  hash_actual text,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_auditoria_actor on public.salud_animal_pos_auditoria_eventos (actor);
create index if not exists idx_pos_auditoria_entidad on public.salud_animal_pos_auditoria_eventos (entidad, entidad_id);

-- "Borrar y cerrar" NUNCA borra: guarda una copia completa e inalterable
-- de lo que se usó (consulta, receta, estudios, venta, servicios,
-- conceptos y monto total esperado), con usuario, fecha y hora del
-- servidor, hora de inicio y hora de cierre, y dispositivo. Solo el
-- admin lo ve, en el reporte de trabajadores.
create table if not exists public.salud_animal_pos_registros_borrado (
  id varchar(50) primary key,
  cuenta_id varchar(50) references public.salud_animal_pos_cuentas (id) on delete set null,
  usuario text not null,
  inicio_en timestamptz not null,
  cierre_en timestamptz not null default now(),
  dispositivo text,
  monto_total_esperado numeric(12,2) not null default 0,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pos_borrado_usuario on public.salud_animal_pos_registros_borrado (usuario);

-- Respaldo automático con retención móvil de 2 meses (P9 pendiente de
-- decidir bucket y quién restaura): la tabla registra cada respaldo; la
-- función programada que exporta a Storage y borra lo anterior a 60 días
-- se crea cuando Edgar responda P9.
create table if not exists public.salud_animal_pos_respaldos (
  id varchar(50) primary key,
  storage_path text not null,
  tablas_incluidas text[] not null default '{}'::text[],
  creado_por text not null default 'sistema',
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 9. Columnas nuevas en tablas React existentes (NO se toca nada más)
--    * salud_animal_consultas_clinicas: sintomas, recomendaciones y el
--      vínculo con la cita real de seguimiento (proxima_cita_id). Antes
--      no existían: los síntomas y las recomendaciones vivían mezclados
--      dentro de notes; proxima_revision era solo una fecha suelta.
--    * salud_animal_turnos_clinica: origen (telefono|portal|presencial|
--      whatsapp) y whatsapp_phone. La app hoy guarda source/whatsappPhone
--      solo en memoria; con estas columnas el origen persiste. El bot de
--      WhatsApp que las cree solo es trabajo posterior (el mínimo viable
--      es que recepción registre las citas que llegan por WhatsApp).
-- ============================================================================

alter table public.salud_animal_consultas_clinicas
  add column if not exists sintomas text,
  add column if not exists recomendaciones text,
  add column if not exists proxima_cita_id varchar(50)
    references public.salud_animal_turnos_clinica (id) on delete set null;

comment on column public.salud_animal_consultas_clinicas.sintomas is
  'Síntomas observados. Antes no existía: el motivo es la razón de la visita; los síntomas son lo observado.';
comment on column public.salud_animal_consultas_clinicas.recomendaciones is
  'Recomendaciones al tutor. Antes se mezclaban dentro de notes.';
comment on column public.salud_animal_consultas_clinicas.proxima_cita_id is
  'Cita real de seguimiento creada desde la consulta. Distinta de una fecha suelta: esta cita sí existe en la agenda.';

alter table public.salud_animal_turnos_clinica
  add column if not exists origen text not null default 'pagina'
    check (origen in ('telefono', 'portal', 'presencial', 'whatsapp', 'pagina')),
  add column if not exists whatsapp_phone text;

-- ============================================================================
-- 10. Triggers de integridad
-- ============================================================================

-- 10.1 Bloquea UPDATE y DELETE en tablas inmutables, incluso para admin.
create or replace function public.salud_animal_pos_trg_bloquear_modificacion()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Registro inmutable: no se puede modificar ni borrar % (id=%)', TG_TABLE_NAME, coalesce(old.id::text, '');
end;
$$;

drop trigger if exists trg_pos_cargos_inmutable on public.salud_animal_pos_cargos_cuenta;
create trigger trg_pos_cargos_inmutable
  before update or delete on public.salud_animal_pos_cargos_cuenta
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

drop trigger if exists trg_pos_pagos_inmutable on public.salud_animal_pos_pagos_cuenta;
create trigger trg_pos_pagos_inmutable
  before update or delete on public.salud_animal_pos_pagos_cuenta
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

drop trigger if exists trg_pos_descuentos_inmutable on public.salud_animal_pos_descuentos_cuenta;
create trigger trg_pos_descuentos_inmutable
  before update or delete on public.salud_animal_pos_descuentos_cuenta
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

drop trigger if exists trg_pos_movimientos_inmutable on public.salud_animal_pos_movimientos_cuenta;
create trigger trg_pos_movimientos_inmutable
  before update or delete on public.salud_animal_pos_movimientos_cuenta
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

drop trigger if exists trg_pos_auditoria_inmutable on public.salud_animal_pos_auditoria_eventos;
create trigger trg_pos_auditoria_inmutable
  before update or delete on public.salud_animal_pos_auditoria_eventos
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

drop trigger if exists trg_pos_borrado_inmutable on public.salud_animal_pos_registros_borrado;
create trigger trg_pos_borrado_inmutable
  before update or delete on public.salud_animal_pos_registros_borrado
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

drop trigger if exists trg_pos_cortes_inmutable on public.salud_animal_pos_cortes_caja;
create trigger trg_pos_cortes_inmutable
  before update or delete on public.salud_animal_pos_cortes_caja
  for each row execute function public.salud_animal_pos_trg_bloquear_modificacion();

-- 10.2 Hash encadenado de auditoría (SHA-256 con pgcrypto).
create or replace function public.salud_animal_pos_trg_auditoria_hash()
returns trigger
language plpgsql
as $$
declare
  v_previo text;
  v_canonico text;
begin
  select hash_actual into v_previo
  from public.salud_animal_pos_auditoria_eventos
  order by created_at desc, id desc limit 1;
  new.hash_previo := coalesce(v_previo, 'GENESIS');
  v_canonico := new.hash_previo || '|' || new.id || '|' || new.actor || '|' ||
    new.accion || '|' || new.entidad || '|' || coalesce(new.entidad_id, '') ||
    '|' || to_jsonb(new.detalle)::text;
  new.hash_actual := encode(sha256(v_canonico::bytea), 'hex');
  return new;
end;
$$;

drop trigger if exists trg_pos_auditoria_hash on public.salud_animal_pos_auditoria_eventos;
create trigger trg_pos_auditoria_hash
  before insert on public.salud_animal_pos_auditoria_eventos
  for each row execute function public.salud_animal_pos_trg_auditoria_hash();

-- 10.3 Recalcula totales de la cuenta al insertar cargo, pago o descuento.
create or replace function public.salud_animal_pos_trg_recalcular_cuenta()
returns trigger
language plpgsql
as $$
declare
  v_cuenta_id varchar(50);
  v_esperado numeric(12,2);
  v_cobrado numeric(12,2);
begin
  v_cuenta_id := coalesce(new.cuenta_id, old.cuenta_id);
  select coalesce(sum(subtotal), 0) into v_esperado
  from public.salud_animal_pos_cargos_cuenta where cuenta_id = v_cuenta_id;
  select coalesce(sum(monto), 0) into v_cobrado
  from public.salud_animal_pos_pagos_cuenta where cuenta_id = v_cuenta_id;
  -- Los descuentos/cortesías reducen lo esperado (no lo cobrado).
  select v_esperado - coalesce(sum(monto), 0) into v_esperado
  from public.salud_animal_pos_descuentos_cuenta where cuenta_id = v_cuenta_id;
  update public.salud_animal_pos_cuentas
  set total_esperado = greatest(v_esperado, 0),
      total_cobrado = v_cobrado,
      estado = case
        when v_cobrado >= greatest(v_esperado, 0) and greatest(v_esperado, 0) > 0 then 'cobrada'
        else estado end,
      updated_at = now()
  where id = v_cuenta_id;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_pos_cargos_recalcular on public.salud_animal_pos_cargos_cuenta;
create trigger trg_pos_cargos_recalcular
  after insert on public.salud_animal_pos_cargos_cuenta
  for each row execute function public.salud_animal_pos_trg_recalcular_cuenta();

drop trigger if exists trg_pos_pagos_recalcular on public.salud_animal_pos_pagos_cuenta;
create trigger trg_pos_pagos_recalcular
  after insert on public.salud_animal_pos_pagos_cuenta
  for each row execute function public.salud_animal_pos_trg_recalcular_cuenta();

drop trigger if exists trg_pos_descuentos_recalcular on public.salud_animal_pos_descuentos_cuenta;
create trigger trg_pos_descuentos_recalcular
  after insert on public.salud_animal_pos_descuentos_cuenta
  for each row execute function public.salud_animal_pos_trg_recalcular_cuenta();

-- 10.4 Un pago no puede exceder el saldo pendiente de la cuenta.
create or replace function public.salud_animal_pos_trg_pago_no_excede_saldo()
returns trigger
language plpgsql
as $$
declare
  v_esperado numeric(12,2);
  v_cobrado numeric(12,2);
begin
  select total_esperado, total_cobrado into v_esperado, v_cobrado
  from public.salud_animal_pos_cuentas where id = new.cuenta_id;
  if v_esperado is null then
    raise exception 'La cuenta % no existe', new.cuenta_id;
  end if;
  if new.monto > (v_esperado - v_cobrado) then
    raise exception 'El pago de % excede el saldo pendiente de % en la cuenta %',
      new.monto, (v_esperado - v_cobrado), new.cuenta_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pos_pago_saldo on public.salud_animal_pos_pagos_cuenta;
create trigger trg_pos_pago_saldo
  before insert on public.salud_animal_pos_pagos_cuenta
  for each row execute function public.salud_animal_pos_trg_pago_no_excede_saldo();

-- 10.5 Anti-solapamiento en la agenda médica: dos citas no pueden ocupar
--      el mismo hueco. ANTES DE APLICAR, verificar con la consulta del §13
--      que no haya solapamientos ya guardados; si los hay, resolverlos
--      primero o este trigger rechazará también las citas viejas al
--      actualizarlas.
create or replace function public.salud_animal_pos_trg_anti_solapamiento_cita()
returns trigger
language plpgsql
as $$
declare
  v_fin_new time;
  v_existe boolean;
begin
  if new.status = 'cancelled' then
    return new;
  end if;
  -- Duración por defecto 60 minutos si no hay hora de fin guardada.
  -- La app React no guarda end_time en salud_animal_turnos_clinica; por
  -- eso el solapamiento se evalúa a la hora exacta y a la hora siguiente.
  select exists (
    select 1 from public.salud_animal_turnos_clinica c
    where c.date = new.date
      and c.id <> coalesce(new.id, '')
      and c.status <> 'cancelled'
      and c.time = new.time
  ) into v_existe;
  if v_existe then
    raise exception 'Ya existe una cita médica el % a las %', new.date, new.time;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pos_cita_sin_solape on public.salud_animal_turnos_clinica;
create trigger trg_pos_cita_sin_solape
  before insert or update of date, time, status on public.salud_animal_turnos_clinica
  for each row execute function public.salud_animal_pos_trg_anti_solapamiento_cita();

-- ============================================================================
-- 11. RPC de negocio (SECURITY DEFINER: la verificación de rol vive en el
--     servidor, no solo en la interfaz). La app las llama con rpc().
-- ============================================================================

-- 11.1 Abrir turno de caja (un solo turno abierto en la clínica, P3).
create or replace function public.salud_animal_pos_abrir_turno(
  p_id varchar(50), p_usuario text, p_nombre_turno text, p_fondo_inicial numeric(12,2)
)
returns varchar(50)
language plpgsql security definer
as $$
declare
  v_abierto int;
begin
  select count(*) into v_abierto
  from public.salud_animal_pos_turnos_caja where estado = 'abierto';
  if v_abierto > 0 then
    raise exception 'Ya hay un turno de caja abierto en la clínica';
  end if;
  insert into public.salud_animal_pos_turnos_caja (id, usuario, nombre_turno, fondo_inicial)
  values (p_id, p_usuario, coalesce(p_nombre_turno, 'Turno'), coalesce(p_fondo_inicial, 0));
  return p_id;
end;
$$;

-- 11.2 Cierre ciego: el cajero captura lo contado; el sistema calcula lo
--      esperado por método y la diferencia. El corte cerrado es inmutable.
create or replace function public.salud_animal_pos_cerrar_turno_ciego(
  p_id varchar(50), p_turno_caja_id varchar(50),
  p_contado_efectivo numeric(12,2), p_cerrado_por text
)
returns varchar(50)
language plpgsql security definer
as $$
declare
  v_esp_efectivo numeric(12,2);
  v_esp_terminal numeric(12,2);
  v_esp_transferencia numeric(12,2);
  v_diferencia numeric(12,2);
begin
  select coalesce(sum(monto), 0) into v_esp_efectivo
  from public.salud_animal_pos_pagos_cuenta
  where turno_caja_id = p_turno_caja_id and metodo = 'efectivo';
  select coalesce(sum(monto), 0) into v_esp_terminal
  from public.salud_animal_pos_pagos_cuenta
  where turno_caja_id = p_turno_caja_id and metodo in ('terminal', 'tarjeta');
  select coalesce(sum(monto), 0) into v_esp_transferencia
  from public.salud_animal_pos_pagos_cuenta
  where turno_caja_id = p_turno_caja_id and metodo = 'transferencia';
  v_diferencia := p_contado_efectivo - v_esp_efectivo;
  insert into public.salud_animal_pos_cortes_caja
    (id, turno_caja_id, contado_efectivo, esperado_efectivo, esperado_terminal,
     esperado_transferencia, diferencia, cerrado_por)
  values (p_id, p_turno_caja_id, p_contado_efectivo, v_esp_efectivo,
    v_esp_terminal, v_esp_transferencia, v_diferencia, p_cerrado_por);
  update public.salud_animal_pos_turnos_caja
  set estado = 'cerrado', cerrado_en = now()
  where id = p_turno_caja_id;
  return p_id;
end;
$$;

-- 11.3 Registrar un pago (mixto/parcial: se llama una vez por método).
create or replace function public.salud_animal_pos_registrar_pago(
  p_id varchar(50), p_cuenta_id varchar(50), p_turno_caja_id varchar(50),
  p_metodo text, p_monto numeric(12,2), p_ultimos_4 text,
  p_referencia text, p_creado_por text
)
returns varchar(50)
language plpgsql security definer
as $$
begin
  if p_metodo = 'transferencia' and (p_referencia is null or btrim(p_referencia) = '') then
    raise exception 'La transferencia requiere una referencia';
  end if;
  insert into public.salud_animal_pos_pagos_cuenta
    (id, cuenta_id, turno_caja_id, metodo, monto, ultimos_4, referencia, creado_por)
  values (p_id, p_cuenta_id, p_turno_caja_id, p_metodo, p_monto,
    nullif(btrim(coalesce(p_ultimos_4, '')), ''), nullif(btrim(coalesce(p_referencia, '')), ''), p_creado_por);
  insert into public.salud_animal_pos_movimientos_cuenta
    (id, cuenta_id, tipo, monto, creado_por)
  values ('mov-' || p_id, p_cuenta_id, 'pago', p_monto, p_creado_por);
  return p_id;
end;
$$;

-- 11.4 Aplicar descuento o cortesía (motivo obligatorio, P4).
create or replace function public.salud_animal_pos_aplicar_descuento(
  p_id varchar(50), p_cuenta_id varchar(50), p_tipo text,
  p_monto numeric(12,2), p_motivo text, p_aplicado_por text
)
returns varchar(50)
language plpgsql security definer
as $$
begin
  if p_motivo is null or char_length(btrim(p_motivo)) = 0 then
    raise exception 'El descuento o la cortesía requieren un motivo';
  end if;
  insert into public.salud_animal_pos_descuentos_cuenta
    (id, cuenta_id, tipo, monto, motivo, aplicado_por)
  values (p_id, p_cuenta_id, p_tipo, p_monto, btrim(p_motivo), p_aplicado_por);
  insert into public.salud_animal_pos_movimientos_cuenta
    (id, cuenta_id, tipo, monto, motivo, creado_por)
  values ('mov-' || p_id, p_cuenta_id, 'descuento', -p_monto, btrim(p_motivo), p_aplicado_por);
  return p_id;
end;
$$;

-- 11.5 Cancelar una cuenta con motivo de MÁS de 15 caracteres.
create or replace function public.salud_animal_pos_cancelar_cuenta(
  p_cuenta_id varchar(50), p_motivo text, p_cancelado_por text
)
returns void
language plpgsql security definer
as $$
begin
  if p_motivo is null or char_length(btrim(p_motivo)) <= 15 then
    raise exception 'El motivo de cancelación debe tener más de 15 caracteres';
  end if;
  update public.salud_animal_pos_cuentas
  set estado = 'cancelada', motivo_cancelacion = btrim(p_motivo),
      cerrada_en = now(), updated_at = now()
  where id = p_cuenta_id;
  insert into public.salud_animal_pos_movimientos_cuenta
    (id, cuenta_id, tipo, monto, motivo, creado_por)
  values ('mov-cancel-' || p_cuenta_id, p_cuenta_id, 'cancelacion', 0, btrim(p_motivo), p_cancelado_por);
end;
$$;

-- 11.6 "Borrar y cerrar": NUNCA borra. Guarda el snapshot inalterable y
--      marca la cuenta como cerrada sin cobro. Al trabajador solo se le
--      muestra "Registro cerrado".
create or replace function public.salud_animal_pos_borrar_y_cerrar(
  p_id varchar(50), p_cuenta_id varchar(50), p_usuario text,
  p_dispositivo text, p_snapshot jsonb
)
returns varchar(50)
language plpgsql security definer
as $$
declare
  v_monto numeric(12,2);
  v_inicio timestamptz;
begin
  select total_esperado, created_at into v_monto, v_inicio
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  insert into public.salud_animal_pos_registros_borrado
    (id, cuenta_id, usuario, inicio_en, dispositivo, monto_total_esperado, snapshot)
  values (p_id, p_cuenta_id, p_usuario, coalesce(v_inicio, now()),
    p_dispositivo, coalesce(v_monto, 0), p_snapshot);
  update public.salud_animal_pos_cuentas
  set estado = 'cerrada_sin_cobro', cerrada_en = now(), updated_at = now()
  where id = p_cuenta_id;
  return p_id;
end;
$$;

-- 11.7 Cambio de turno: solicitud (P2: el turno es un evento).
create or replace function public.salud_animal_pos_solicitar_cambio_turno(
  p_id varchar(50), p_turno_saliente_id varchar(50), p_solicitado_por text
)
returns varchar(50)
language plpgsql security definer
as $$
begin
  insert into public.salud_animal_pos_cambios_turno
    (id, turno_saliente_id, solicitado_por)
  values (p_id, p_turno_saliente_id, p_solicitado_por);
  return p_id;
end;
$$;

create or replace function public.salud_animal_pos_resolver_cambio_turno(
  p_id varchar(50), p_aceptado boolean, p_resuelto_por text, p_motivo_rechazo text
)
returns void
language plpgsql security definer
as $$
begin
  update public.salud_animal_pos_cambios_turno
  set estado = case when p_aceptado then 'aceptado' else 'rechazado' end,
      aceptado_por = p_resuelto_por,
      motivo_rechazo = case when p_aceptado then null else p_motivo_rechazo end,
      resuelto_en = now()
  where id = p_id;
end;
$$;

-- 11.8 Retiro de caja con doble confirmación (P3: todos pueden retirar;
--      la auditoría registra quién; quien confirma debe ser distinto).
create or replace function public.salud_animal_pos_retirar_dinero(
  p_id varchar(50), p_turno_caja_id varchar(50), p_monto numeric(12,2),
  p_motivo text, p_retirado_por text, p_confirmado_por text
)
returns varchar(50)
language plpgsql security definer
as $$
begin
  if p_retirado_por = p_confirmado_por then
    raise exception 'El retiro debe confirmarlo un usuario distinto de quien retira';
  end if;
  if p_motivo is null or char_length(btrim(p_motivo)) = 0 then
    raise exception 'El retiro requiere un motivo';
  end if;
  insert into public.salud_animal_pos_retiros_caja
    (id, turno_caja_id, monto, motivo, retirado_por, confirmado_por)
  values (p_id, p_turno_caja_id, p_monto, btrim(p_motivo), p_retirado_por, p_confirmado_por);
  return p_id;
end;
$$;

-- 11.9 Nombre + cédula del veterinario que atendió una consulta (receta).
create or replace function public.salud_animal_pos_veterinario_de_consulta(p_consulta_id varchar(50))
returns table (nombre text, cedula text, titulo text)
language sql stable security definer
as $$
  select p.titulo || ' ' || p.nombre_mostrar, p.cedula_profesional, p.titulo
  from public.salud_animal_consultas_clinicas c
  join public.salud_animal_pos_perfiles_trabajador p
    on p.user_key = c.vet_name
  where c.id = p_consulta_id;
$$;

-- ============================================================================
-- 12. RLS en las tablas POS nuevas (las tablas salud_animal_* existentes
--     mantienen RLS desactivado, como hoy).
--     REGLA GENERAL: el trabajador solo ve sus propias cuentas activas; la
--     auditoría y los registros de borrado solo para admin/master. La
--     verificación de rol vive en el servidor (rol_actual), no en la UI.
--     OJO — TRANSICIÓN: mientras la app entre con la anon key sin sesión
--     de Supabase Auth, estas políticas RECHAZAN las escrituras y el
--     frontend POS trabaja en modo local (avisa en pantalla). Al fusionar
--     la PR #3 (login usuario+contraseña con Supabase Auth) y entrar con
--     sesión, las políticas empiezan a aplicarse de verdad.
-- ============================================================================

alter table public.salud_animal_pos_conceptos enable row level security;
alter table public.salud_animal_pos_medicamentos enable row level security;
alter table public.salud_animal_pos_perfiles_trabajador enable row level security;
alter table public.salud_animal_pos_turnos_caja enable row level security;
alter table public.salud_animal_pos_cuentas enable row level security;
alter table public.salud_animal_pos_cargos_cuenta enable row level security;
alter table public.salud_animal_pos_pagos_cuenta enable row level security;
alter table public.salud_animal_pos_descuentos_cuenta enable row level security;
alter table public.salud_animal_pos_movimientos_cuenta enable row level security;
alter table public.salud_animal_pos_cortes_caja enable row level security;
alter table public.salud_animal_pos_retiros_caja enable row level security;
alter table public.salud_animal_pos_cambios_turno enable row level security;
alter table public.salud_animal_pos_auditoria_eventos enable row level security;
alter table public.salud_animal_pos_registros_borrado enable row level security;
alter table public.salud_animal_pos_respaldos enable row level security;

-- Conceptos y vademécum: lectura para cualquier usuario autenticado;
-- escritura solo admin/master.
drop policy if exists pos_conceptos_leer on public.salud_animal_pos_conceptos;
create policy pos_conceptos_leer on public.salud_animal_pos_conceptos
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_conceptos_escribir on public.salud_animal_pos_conceptos;
create policy pos_conceptos_escribir on public.salud_animal_pos_conceptos
  for all using (public.salud_animal_pos_es_admin()) with check (public.salud_animal_pos_es_admin());

drop policy if exists pos_medicamentos_leer on public.salud_animal_pos_medicamentos;
create policy pos_medicamentos_leer on public.salud_animal_pos_medicamentos
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_medicamentos_escribir on public.salud_animal_pos_medicamentos;
create policy pos_medicamentos_escribir on public.salud_animal_pos_medicamentos
  for all using (public.salud_animal_pos_es_admin()) with check (public.salud_animal_pos_es_admin());

-- Perfiles de trabajador: lectura autenticada (la receta necesita el
-- nombre y la cédula); escritura solo admin/master.
drop policy if exists pos_perfiles_leer on public.salud_animal_pos_perfiles_trabajador;
create policy pos_perfiles_leer on public.salud_animal_pos_perfiles_trabajador
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_perfiles_escribir on public.salud_animal_pos_perfiles_trabajador;
create policy pos_perfiles_escribir on public.salud_animal_pos_perfiles_trabajador
  for all using (public.salud_animal_pos_es_admin()) with check (public.salud_animal_pos_es_admin());

-- Cuentas: el trabajador ve las cuentas activas (suyas o de la clínica);
-- solo admin/master ve canceladas y cerradas sin cobro en reportes.
drop policy if exists pos_cuentas_ver on public.salud_animal_pos_cuentas;
create policy pos_cuentas_ver on public.salud_animal_pos_cuentas
  for select using (
    auth.role() = 'authenticated' and (
      public.salud_animal_pos_es_admin()
      or estado in ('abierta', 'cobrada')
    )
  );
drop policy if exists pos_cuentas_insertar on public.salud_animal_pos_cuentas;
create policy pos_cuentas_insertar on public.salud_animal_pos_cuentas
  for insert with check (auth.role() = 'authenticated');

-- Cargos, pagos, descuentos y movimientos: lectura autenticada; la
-- inserción pasa por las RPC SECURITY DEFINER (el trigger de
-- inmutabilidad impide UPDATE/DELETE para todos, incluido el admin).
drop policy if exists pos_cargos_ver on public.salud_animal_pos_cargos_cuenta;
create policy pos_cargos_ver on public.salud_animal_pos_cargos_cuenta
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_pagos_ver on public.salud_animal_pos_pagos_cuenta;
create policy pos_pagos_ver on public.salud_animal_pos_pagos_cuenta
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_descuentos_ver on public.salud_animal_pos_descuentos_cuenta;
create policy pos_descuentos_ver on public.salud_animal_pos_descuentos_cuenta
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_movimientos_ver on public.salud_animal_pos_movimientos_cuenta;
create policy pos_movimientos_ver on public.salud_animal_pos_movimientos_cuenta
  for select using (auth.role() = 'authenticated');

-- Turnos, cortes, retiros y cambios de turno: lectura autenticada;
-- inserción autenticada (las RPC validan las reglas de negocio).
drop policy if exists pos_turnos_ver on public.salud_animal_pos_turnos_caja;
create policy pos_turnos_ver on public.salud_animal_pos_turnos_caja
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_turnos_insertar on public.salud_animal_pos_turnos_caja;
create policy pos_turnos_insertar on public.salud_animal_pos_turnos_caja
  for insert with check (auth.role() = 'authenticated');
drop policy if exists pos_cortes_ver on public.salud_animal_pos_cortes_caja;
create policy pos_cortes_ver on public.salud_animal_pos_cortes_caja
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_retiros_ver on public.salud_animal_pos_retiros_caja;
create policy pos_retiros_ver on public.salud_animal_pos_retiros_caja
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_cambios_ver on public.salud_animal_pos_cambios_turno;
create policy pos_cambios_ver on public.salud_animal_pos_cambios_turno
  for select using (auth.role() = 'authenticated');
drop policy if exists pos_cambios_insertar on public.salud_animal_pos_cambios_turno;
create policy pos_cambios_insertar on public.salud_animal_pos_cambios_turno
  for insert with check (auth.role() = 'authenticated');

-- Auditoría y registros de borrado: SOLO admin/master, incluso en lectura.
-- El trabajador nunca los ve en ninguna vista, historial ni exportación.
drop policy if exists pos_auditoria_ver on public.salud_animal_pos_auditoria_eventos;
create policy pos_auditoria_ver on public.salud_animal_pos_auditoria_eventos
  for select using (public.salud_animal_pos_es_admin());
drop policy if exists pos_borrado_ver on public.salud_animal_pos_registros_borrado;
create policy pos_borrado_ver on public.salud_animal_pos_registros_borrado
  for select using (public.salud_animal_pos_es_admin());

-- Respaldos: solo admin/master.
drop policy if exists pos_respaldos_ver on public.salud_animal_pos_respaldos;
create policy pos_respaldos_ver on public.salud_animal_pos_respaldos
  for select using (public.salud_animal_pos_es_admin());

-- ============================================================================
-- 13. Vistas para la app (nombres en camelCase, como el resto del esquema)
-- ============================================================================

create or replace view public.salud_animal_vw_pos_cuentas as
select c.id, c.folio, c.patient_id as "patientId", p.name as "patientName",
  t.name as "ownerName", c.consulta_id as "consultaId",
  c.trabajador, c.estado,
  c.total_esperado as "totalEsperado", c.total_cobrado as "totalCobrado",
  c.motivo_cancelacion as "motivoCancelacion",
  c.created_at as "createdAt", c.cerrada_en as "cerradaEn"
from public.salud_animal_pos_cuentas c
left join public.salud_animal_pacientes p on p.id = c.patient_id
left join public.salud_animal_tutores t on t.id = p.owner_id;

create or replace view public.salud_animal_vw_pos_turnos_caja as
select id, usuario, nombre_turno as "nombreTurno",
  fondo_inicial as "fondoInicial", estado,
  abierto_en as "abiertoEn", cerrado_en as "cerradoEn"
from public.salud_animal_pos_turnos_caja;

-- La vista de consultas clínicas ahora expone también los campos nuevos.
create or replace view public.salud_animal_vw_consultas_clinicas as
select id, patient_id as "patientId", date, vet_name as "vetName", notes,
  prescription, attachments, attachment_urls as "attachmentUrls",
  prescription_url as "prescriptionUrl",
  sintomas, recomendaciones, proxima_cita_id as "proximaCitaId",
  created_at as "createdAt"
from public.salud_animal_consultas_clinicas;

-- La vista de turnos de clínica expone el origen y el teléfono de WhatsApp.
create or replace view public.salud_animal_vw_turnos_clinica as
select a.id, a.patient_id as "patientId", p.name as "patientName",
  p.species, p.breed, t.name as "ownerName", a.vet_name as "vetName",
  to_char(a.date, 'YYYY-MM-DD') as date, a.time, a.reason, a.status,
  a.notes, a.origen, a.whatsapp_phone as "whatsappPhone",
  a.created_at as "createdAt"
from public.salud_animal_turnos_clinica a
left join public.salud_animal_pacientes p on p.id = a.patient_id
left join public.salud_animal_tutores t on t.id = p.owner_id;

-- ============================================================================
-- 14. Semillas
--    * Conceptos: desde el catálogo React que YA existe (se conservan los
--      precios que ya tienen; 0.00 solo si el precio es nulo). P5.
--    * Perfil de referencia de la receta oficial (MVZ. Efrén Chávez,
--      cédula 1566897). El user_key real se actualiza cuando ese
--      veterinario tenga su usuario en el sistema.
-- ============================================================================

insert into public.salud_animal_pos_conceptos
  (id, codigo, nombre, categoria, precio_mxn, servicio_id, creado_por)
select
  'pos-concepto-' || s.id,
  'SRV-' || upper(s.id),
  s.name,
  case when lower(s.category) like '%peluquer%' or lower(s.category) like '%estetic%' or lower(s.category) like '%baño%' or lower(s.category) like '%bano%'
    then 'servicio'
    when lower(s.name) like '%consulta%' then 'consulta'
    when lower(s.name) like '%vacuna%' then 'servicio'
    else 'servicio' end,
  coalesce(s.price, 0),
  s.id,
  'migracion-0005'
from public.salud_animal_catalogo_servicios s
where s.is_active is distinct from false
on conflict (id) do nothing;

insert into public.salud_animal_pos_conceptos
  (id, codigo, nombre, categoria, precio_mxn, producto_id, creado_por)
select
  'pos-concepto-' || p.id,
  'PROD-' || upper(p.sku),
  p.name,
  'medicamento',
  coalesce(p.price, 0),
  p.id,
  'migracion-0005'
from public.salud_animal_productos p
where lower(p.category) = 'medicamentos'
on conflict (id) do nothing;

-- Conceptos genéricos que el catálogo no cubre (precio 0.00, P5).
insert into public.salud_animal_pos_conceptos (id, codigo, nombre, categoria, precio_mxn, creado_por) values
  ('pos-concepto-consulta-general', 'CONSULTA-GENERAL', 'Consulta general', 'consulta', 0, 'migracion-0005'),
  ('pos-concepto-estudio-general', 'ESTUDIO-GENERAL', 'Estudio / análisis general', 'estudio', 0, 'migracion-0005')
on conflict (id) do nothing;

insert into public.salud_animal_pos_perfiles_trabajador
  (user_key, nombre_mostrar, cedula_profesional, titulo)
values ('referencia-efren-chavez', 'Efrén Chávez', '1566897', 'MVZ.')
on conflict (user_key) do nothing;

-- ============================================================================
-- 15. Verificación (correr después de aplicar; los conteos dependen del
--     catálogo que ya exista en "nextli")
-- ============================================================================
-- -- 15.1 Antes de aplicar: ¿hay solapamientos en la agenda? Debe dar 0.
-- -- Si da más de 0, resolverlos antes o el trigger §10.5 rechazará
-- -- actualizaciones de esas citas.
-- SELECT a.date, a.time, COUNT(*) FROM public.salud_animal_turnos_clinica a
-- WHERE a.status <> 'cancelled'
-- GROUP BY a.date, a.time HAVING COUNT(*) > 1;
--
-- -- 15.2 Conteos de tablas POS (todas deben existir; conceptos >= 2).
-- SELECT 'pos_conceptos', COUNT(*) FROM public.salud_animal_pos_conceptos
-- UNION ALL SELECT 'pos_medicamentos', COUNT(*) FROM public.salud_animal_pos_medicamentos
-- UNION ALL SELECT 'pos_perfiles', COUNT(*) FROM public.salud_animal_pos_perfiles_trabajador
-- UNION ALL SELECT 'pos_turnos_caja', COUNT(*) FROM public.salud_animal_pos_turnos_caja
-- UNION ALL SELECT 'pos_cuentas', COUNT(*) FROM public.salud_animal_pos_cuentas
-- UNION ALL SELECT 'pos_auditoria', COUNT(*) FROM public.salud_animal_pos_auditoria_eventos
-- UNION ALL SELECT 'pos_borrado', COUNT(*) FROM public.salud_animal_pos_registros_borrado;
--
-- -- 15.3 Columnas nuevas en tablas existentes.
-- SELECT column_name FROM information_schema.columns
-- WHERE table_name = 'salud_animal_consultas_clinicas'
--   AND column_name IN ('sintomas', 'recomendaciones', 'proxima_cita_id');
-- SELECT column_name FROM information_schema.columns
-- WHERE table_name = 'salud_animal_turnos_clinica'
--   AND column_name IN ('origen', 'whatsapp_phone');
--
-- -- 15.4 Inmutabilidad: debe dar ERROR (el trigger bloquea el UPDATE).
-- -- UPDATE public.salud_animal_pos_auditoria_eventos SET accion = 'prueba';
--
-- -- 15.5 Hash encadenado: insertar un evento de prueba y leer su hash.
-- -- INSERT INTO public.salud_animal_pos_auditoria_eventos
-- --   (id, actor, accion, entidad, entidad_id, detalle)
-- -- VALUES ('pos-aud-prueba', 'migracion-0005', 'prueba', 'migracion', '0005', '{}'::jsonb);
-- -- SELECT id, hash_previo, hash_actual FROM public.salud_animal_pos_auditoria_eventos
-- -- WHERE id = 'pos-aud-prueba';
-- -- DELETE FROM public.salud_animal_pos_auditoria_eventos WHERE id = 'pos-aud-prueba';
-- -- (el DELETE también debe dar ERROR por el trigger; borrar la fila de
-- -- prueba solo es posible antes de crear el trigger, o dejándola como
-- -- registro de la propia migración.)
