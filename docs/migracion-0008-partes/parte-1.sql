-- ============================================================================
-- MIGRACIÓN 0008 · POS: RPC faltantes y endurecimiento — PROPUESTA, SIN APLICAR
-- Clínica Veterinaria Salud Animal · repo stroks15/salud-animal
-- Proyecto Supabase REACT: "nextli". Requiere las migraciones 0005, 0006
-- y 0007 aplicadas (0006/0007 ya están en producción; validado contra la
-- rama del PR #7 en el commit 6b6a615).
--
-- POR QUÉ EXISTE (auditoría 2026-12-15):
--   La migración 0005 dejó cargos/pagos/descuentos/movimientos/cortes/
--   retiros/registros de borrado con RLS solo SELECT y escrituras por RPC
--   SECURITY DEFINER, pero NO traía RPC para:
--     1. crear la cuenta (el frontend insertaba directo apoyado en la
--        política pos_cuentas_insertar, pudiendo fijar estado y totales);
--     2. agregar un cargo (el INSERT directo lo rechaza la RLS: la caja
--        no podía persistir ningún cargo);
--     3. reversar un cargo (el frontend creaba un cargo negativo, que
--        los CHECK cantidad > 0 y precio/subtotal >= 0 rechazan).
--   Además, la RPC de cierre ciego de la 0005 calculaba lo esperado en
--   efectivo SOLO con los pagos en efectivo, sin el fondo inicial y sin
--   restar los retiros, así que el corte guardado no coincidía con el
--   efectivo que debe haber en caja. Y ninguna RPC de la 0005 verificaba
--   el rol ni tenía REVOKE/GRANT: por defecto Postgres concede EXECUTE
--   a PUBLIC, así que la anon key podría llamarlas por PostgREST
--   saltándose la RLS (SECURITY DEFINER).
--
-- QUÉ HACE ESTA MIGRACIÓN:
--   * rol_actual() lee SOLO app_metadata.role (user_metadata lo puede
--     editar el propio usuario; no sirve para permisos). Antes de
--     aplicar, verificar que cada usuario de la clínica tenga su rol en
--     app_metadata (maestro/admin/administrador/master/veterinario/
--     recepcion/staff, los mismos que acepta salud_animal_es_personal()
--     de la 0006; sin 'maestro' la cuenta maestra quedaba fuera de caja).
--   * La 0006 (§11) borró TODAS las políticas previas de las tablas
--     salud_animal_* y creó sa_personal_insert/update + sa_admin_delete
--     en todas, incluidas las del POS: sin el §8 de esta migración el
--     INSERT/UPDATE directo seguiría abierto y la RPC no sería la única
--     vía. El §8 retira esas políticas en las tablas que se escriben por
--     RPC y restaura la escritura solo-admin de conceptos/medicamentos/
--     perfiles y la lectura solo-admin de auditoría/borrado/respaldos
--     (diseño de la 0005 que el bucle genérico de la 0006 aflojó).
--   * Helper salud_animal_pos_exigir_rol_pos(): todas las RPC de negocio
--     exigen sesión Auth con rol de clínica.
--   * RPC nuevas: crear_cuenta, agregar_cargo, reversar_cargo.
--   * movimientos_cuenta gana cargo_id (qué cargo corrige una reversa)
--     con índice único parcial: un cargo no se reversa dos veces.
--   * El trigger de recálculo de totales resta también las reversas.
--   * cerrar_turno_ciego: esperado = fondo inicial + pagos en efectivo
--     − retiros (terminal/transferencia como desglose).
--   * resolver_cambio_turno: exige otro usuario, motivo al rechazar y,
--     al aceptar, cierra el turno saliente y abre el entrante con fondo
--     igual al efectivo esperado (fondo + efectivo − retiros).
--   * El resto de RPC de la 0005 se redefinen con chequeo de rol y
--     validaciones de estado (cuenta/turno abierto, montos, motivo).
--   * REVOKE EXECUTE ... FROM PUBLIC, anon y GRANT a authenticated en
--     todas las RPC de negocio; se retiran las políticas de INSERT
--     directo de cuentas/turnos/cambios para que la única vía de
--     escritura sea la RPC (el frontend ya llama RPC).
--
-- ORDEN: aplicar en UNA transacción en el SQL Editor de "nextli"
-- (el archivo ya trae BEGIN/COMMIT), DESPUÉS de desplegar el frontend
-- que llama estas RPC y de verificar los roles en app_metadata.
-- Verificación al final (§9, comentada).
-- ============================================================================

begin;

-- ============================================================================
-- 1. Rol solo desde app_metadata + helper de exigencia de rol
-- ============================================================================

create or replace function public.salud_animal_pos_rol_actual()
returns text
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$
  select lower(btrim(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')));
$$;

-- La 0005 no incluía 'maestro' (el rol real de la cuenta maestra según
-- la 0006/0007 y el frontend del PR #7): sin esto, es_admin/es_master
-- dejaban fuera al maestro de conceptos, auditoría y reportes.
create or replace function public.salud_animal_pos_es_master()
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$ select public.salud_animal_pos_rol_actual() in ('maestro', 'master'); $$;

create or replace function public.salud_animal_pos_es_admin()
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$ select public.salud_animal_pos_rol_actual()
       in ('maestro', 'admin', 'administrador', 'master'); $$;

comment on function public.salud_animal_pos_rol_actual() is
  'Rol del usuario autenticado según app_metadata.role (migración 0008: ya no se acepta user_metadata, que el propio usuario puede editar). Sin sesión o sin rol devuelve ''''.';

create or replace function public.salud_animal_pos_exigir_rol_pos()
returns text
language plpgsql stable security definer
as $$
declare
  v_rol text := public.salud_animal_pos_rol_actual();
begin
  if v_rol not in ('maestro', 'admin', 'administrador', 'master',
                   'veterinario', 'recepcion', 'staff') then
    raise exception 'Se requiere sesión de Supabase Auth con rol de clínica para operar la caja'
      using errcode = '42501';
  end if;
  return v_rol;
end;
$$;

-- ============================================================================
-- 2. Reversa: qué cargo corrige cada movimiento de reversa
-- ============================================================================

alter table public.salud_animal_pos_movimientos_cuenta
  add column if not exists cargo_id varchar(50)
    references public.salud_animal_pos_cargos_cuenta (id) on delete set null;

create unique index if not exists idx_pos_reversa_unica_por_cargo
  on public.salud_animal_pos_movimientos_cuenta (cargo_id)
  where tipo = 'reversa' and cargo_id is not null;

-- Recálculo de totales incluyendo reversas (la 0005 solo sumaba
-- cargos − descuentos; una reversa se habría perdido al siguiente
-- cargo/pago/descuento).
create or replace function public.salud_animal_pos_trg_recalcular_cuenta()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
declare
  v_cuenta_id varchar(50);
  v_esperado numeric(12,2);
  v_cobrado numeric(12,2);
begin
  v_cuenta_id := coalesce(new.cuenta_id, old.cuenta_id);
  select coalesce(sum(subtotal), 0) into v_esperado
  from public.salud_animal_pos_cargos_cuenta where cuenta_id = v_cuenta_id;
  select v_esperado - coalesce(sum(monto), 0) into v_esperado
  from public.salud_animal_pos_descuentos_cuenta where cuenta_id = v_cuenta_id;
  select v_esperado - coalesce(sum(abs(monto)), 0) into v_esperado
  from public.salud_animal_pos_movimientos_cuenta
  where cuenta_id = v_cuenta_id and tipo = 'reversa';
  select coalesce(sum(monto), 0) into v_cobrado
  from public.salud_animal_pos_pagos_cuenta where cuenta_id = v_cuenta_id;
  update public.salud_animal_pos_cuentas
  set total_esperado = greatest(v_esperado, 0),
      total_cobrado = v_cobrado,
      estado = case
        when estado = 'abierta'
         and v_cobrado >= greatest(v_esperado, 0)
         and greatest(v_esperado, 0) > 0 then 'cobrada'
        else estado end,
      updated_at = now()
  where id = v_cuenta_id;
  return coalesce(new, old);
end;
$$;

-- ============================================================================
-- 3. RPC nuevas: crear cuenta, agregar cargo, reversar cargo
-- ============================================================================

create or replace function public.salud_animal_pos_crear_cuenta(
  p_id varchar(50), p_patient_id uuid, p_consulta_id uuid,
  p_recibo_id uuid, p_trabajador text
)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_folio text;
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if p_trabajador is null or btrim(p_trabajador) = '' then
    raise exception 'La cuenta necesita el trabajador que la abre';
  end if;
  -- Estado y totales nacen en la base; el frontend ya no los fija.
  insert into public.salud_animal_pos_cuentas
    (id, patient_id, consulta_id, recibo_id, trabajador, estado, total_esperado, total_cobrado)
  values (p_id, p_patient_id, p_consulta_id, p_recibo_id, btrim(p_trabajador), 'abierta', 0, 0)
  returning folio into v_folio;
  return jsonb_build_object('id', p_id, 'folio', v_folio);
end;
$$;

create or replace function public.salud_animal_pos_agregar_cargo(
  p_id varchar(50), p_cuenta_id varchar(50), p_concepto_id varchar(50),
  p_descripcion text, p_cantidad numeric(10,2), p_precio_unitario numeric(12,2),
  p_origen text, p_creado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_estado text;
  v_subtotal numeric(12,2);
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  select estado into v_estado
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  if v_estado is null then
    raise exception 'La cuenta % no existe', p_cuenta_id;
  end if;
  if v_estado <> 'abierta' then
    raise exception 'No se pueden agregar cargos a una cuenta %', v_estado;
  end if;
  if p_descripcion is null or btrim(p_descripcion) = '' then
    raise exception 'El cargo necesita una descripción';
  end if;
  if coalesce(p_cantidad, 0) <= 0 or coalesce(p_precio_unitario, -1) < 0 then
    raise exception 'Cantidad y precio del cargo deben ser mayores o iguales a cero';
  end if;
  if p_concepto_id is not null and not exists (
    select 1 from public.salud_animal_pos_conceptos where id = p_concepto_id
  ) then
    raise exception 'El concepto % no existe en el catálogo POS', p_concepto_id;
  end if;
  -- El subtotal lo calcula la base, no el frontend.
  v_subtotal := round(p_cantidad * p_precio_unitario, 2);
  insert into public.salud_animal_pos_cargos_cuenta
    (id, cuenta_id, concepto_id, descripcion, cantidad, precio_unitario, subtotal, origen, creado_por)
  values (p_id, p_cuenta_id, p_concepto_id, btrim(p_descripcion), p_cantidad,
    p_precio_unitario, v_subtotal, coalesce(p_origen, 'manual'), p_creado_por);
  insert into public.salud_animal_pos_movimientos_cuenta
    (id, cuenta_id, tipo, monto, creado_por)
  values ('mov-' || p_id, p_cuenta_id, 'cargo', v_subtotal, p_creado_por);
  return p_id;
end;
$$;

