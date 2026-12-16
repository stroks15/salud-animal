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

create or replace function public.salud_animal_pos_reversar_cargo(
  p_id varchar(50), p_cuenta_id varchar(50), p_cargo_id varchar(50),
  p_motivo text, p_creado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_estado text;
  v_subtotal numeric(12,2);
  v_esperado numeric(12,2);
  v_cobrado numeric(12,2);
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if p_motivo is null or char_length(btrim(p_motivo)) <= 15 then
    raise exception 'La reversa requiere un motivo de más de 15 caracteres';
  end if;
  select estado, total_esperado, total_cobrado into v_estado, v_esperado, v_cobrado
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  if v_estado is null then
    raise exception 'La cuenta % no existe', p_cuenta_id;
  end if;
  if v_estado <> 'abierta' then
    raise exception 'Solo se pueden reversar cargos de una cuenta abierta';
  end if;
  select subtotal into v_subtotal
  from public.salud_animal_pos_cargos_cuenta
  where id = p_cargo_id and cuenta_id = p_cuenta_id;
  if v_subtotal is null then
    raise exception 'El cargo % no existe en esta cuenta', p_cargo_id;
  end if;
  if exists (
    select 1 from public.salud_animal_pos_movimientos_cuenta
    where tipo = 'reversa' and cargo_id = p_cargo_id
  ) then
    raise exception 'Este cargo ya fue reversado; no se puede reversar dos veces';
  end if;
  if v_subtotal > (v_esperado - v_cobrado) then
    raise exception 'No se puede reversar un cargo mayor al saldo pendiente: parte ya se cobró';
  end if;
  insert into public.salud_animal_pos_movimientos_cuenta
    (id, cuenta_id, tipo, monto, motivo, cargo_id, creado_por)
  values (p_id, p_cuenta_id, 'reversa', -v_subtotal, btrim(p_motivo), p_cargo_id, p_creado_por);
  update public.salud_animal_pos_cuentas
  set total_esperado = greatest(total_esperado - v_subtotal, 0),
      estado = case
        when total_cobrado >= greatest(total_esperado - v_subtotal, 0)
         and greatest(total_esperado - v_subtotal, 0) > 0 then 'cobrada'
        else estado end,
      updated_at = now()
  where id = p_cuenta_id;
  return p_id;
end;
$$;

-- ============================================================================
-- 4. Cierre ciego corregido: fondo + efectivo − retiros
-- ============================================================================

create or replace function public.salud_animal_pos_cerrar_turno_ciego(
  p_id varchar(50), p_turno_caja_id varchar(50),
  p_contado_efectivo numeric(12,2), p_cerrado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_fondo numeric(12,2);
  v_estado text;
  v_efectivo numeric(12,2);
  v_retiros numeric(12,2);
  v_esp_efectivo numeric(12,2);
  v_esp_terminal numeric(12,2);
  v_esp_transferencia numeric(12,2);
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if coalesce(p_contado_efectivo, -1) < 0 then
    raise exception 'Lo contado no puede ser negativo';
  end if;
  select fondo_inicial, estado into v_fondo, v_estado
  from public.salud_animal_pos_turnos_caja where id = p_turno_caja_id;
  if v_estado is null then
    raise exception 'El turno % no existe', p_turno_caja_id;
  end if;
  if v_estado <> 'abierto' then
    raise exception 'El turno ya está cerrado';
  end if;
  select coalesce(sum(monto), 0) into v_efectivo
  from public.salud_animal_pos_pagos_cuenta
  where turno_caja_id = p_turno_caja_id and metodo = 'efectivo';
  select coalesce(sum(monto), 0) into v_retiros
  from public.salud_animal_pos_retiros_caja
  where turno_caja_id = p_turno_caja_id;
  v_esp_efectivo := v_fondo + v_efectivo - v_retiros;
  select coalesce(sum(monto), 0) into v_esp_terminal
  from public.salud_animal_pos_pagos_cuenta
  where turno_caja_id = p_turno_caja_id and metodo in ('terminal', 'tarjeta');
  select coalesce(sum(monto), 0) into v_esp_transferencia
  from public.salud_animal_pos_pagos_cuenta
  where turno_caja_id = p_turno_caja_id and metodo = 'transferencia';
  insert into public.salud_animal_pos_cortes_caja
    (id, turno_caja_id, contado_efectivo, esperado_efectivo, esperado_terminal,
     esperado_transferencia, diferencia, cerrado_por)
  values (p_id, p_turno_caja_id, p_contado_efectivo, v_esp_efectivo,
    v_esp_terminal, v_esp_transferencia, p_contado_efectivo - v_esp_efectivo, p_cerrado_por);
  update public.salud_animal_pos_turnos_caja
  set estado = 'cerrado', cerrado_en = now()
  where id = p_turno_caja_id;
  return p_id;
end;
$$;

-- ============================================================================
-- 5. Cambio de turno real: otro usuario resuelve; al aceptar se cierra
--    el saliente y se abre el entrante con el efectivo esperado.
--    Las cuentas abiertas NO se cierran (P6 sigue pendiente de Edgar):
--    quedan abiertas para el turno entrante.
-- ============================================================================

create or replace function public.salud_animal_pos_solicitar_cambio_turno(
  p_id varchar(50), p_turno_saliente_id varchar(50), p_solicitado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if p_turno_saliente_id is not null and not exists (
    select 1 from public.salud_animal_pos_turnos_caja
    where id = p_turno_saliente_id and estado = 'abierto'
  ) then
    raise exception 'El turno saliente no está abierto';
  end if;
  if exists (
    select 1 from public.salud_animal_pos_cambios_turno
    where turno_saliente_id = p_turno_saliente_id and estado = 'pendiente'
  ) then
    raise exception 'Ya hay un cambio de turno pendiente para este turno';
  end if;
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
set search_path = public, extensions, pg_temp
as $$
declare
  v_cambio record;
  v_fondo numeric(12,2) := 0;
  v_entrante_id varchar(50);
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  select * into v_cambio
  from public.salud_animal_pos_cambios_turno where id = p_id;
  if not found then
    raise exception 'El cambio de turno % no existe', p_id;
  end if;
  if v_cambio.estado <> 'pendiente' then
    raise exception 'Este cambio de turno ya fue resuelto';
  end if;
  if lower(btrim(coalesce(p_resuelto_por, ''))) = lower(btrim(v_cambio.solicitado_por)) then
    raise exception 'El cambio de turno debe aceptarlo un usuario distinto de quien lo solicitó';
  end if;
  if not p_aceptado and (p_motivo_rechazo is null or btrim(p_motivo_rechazo) = '') then
    raise exception 'El rechazo del cambio de turno requiere un motivo';
  end if;

  if p_aceptado then
    if v_cambio.turno_saliente_id is not null then
      select greatest(
        t.fondo_inicial
        + coalesce((select sum(monto) from public.salud_animal_pos_pagos_cuenta
                    where turno_caja_id = t.id and metodo = 'efectivo'), 0)
        - coalesce((select sum(monto) from public.salud_animal_pos_retiros_caja
                    where turno_caja_id = t.id), 0),
        0)
      into v_fondo
      from public.salud_animal_pos_turnos_caja t
      where t.id = v_cambio.turno_saliente_id;
      update public.salud_animal_pos_turnos_caja
      set estado = 'cerrado', cerrado_en = now()
      where id = v_cambio.turno_saliente_id and estado = 'abierto';
    end if;
    v_entrante_id := 'pos-turno-' || substr(md5(random()::text || clock_timestamp()::text), 1, 20);
    insert into public.salud_animal_pos_turnos_caja
      (id, usuario, nombre_turno, fondo_inicial)
    values (v_entrante_id, p_resuelto_por, 'Turno', coalesce(v_fondo, 0));
  end if;

  update public.salud_animal_pos_cambios_turno
  set estado = case when p_aceptado then 'aceptado' else 'rechazado' end,
      aceptado_por = p_resuelto_por,
      turno_entrante_id = v_entrante_id,
      motivo_rechazo = case when p_aceptado then null else btrim(p_motivo_rechazo) end,
      resuelto_en = now()
  where id = p_id;
end;
$$;

-- ============================================================================
-- 6. RPC de la 0005 redefinidas con chequeo de rol y validaciones
-- ============================================================================

create or replace function public.salud_animal_pos_abrir_turno(
  p_id varchar(50), p_usuario text, p_nombre_turno text, p_fondo_inicial numeric(12,2)
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if coalesce(p_fondo_inicial, 0) < 0 then
    raise exception 'El fondo inicial no puede ser negativo';
  end if;
  if exists (select 1 from public.salud_animal_pos_turnos_caja where estado = 'abierto') then
    raise exception 'Ya hay un turno de caja abierto en la clínica';
  end if;
  insert into public.salud_animal_pos_turnos_caja (id, usuario, nombre_turno, fondo_inicial)
  values (p_id, p_usuario, coalesce(p_nombre_turno, 'Turno'), coalesce(p_fondo_inicial, 0));
  return p_id;
end;
$$;

create or replace function public.salud_animal_pos_registrar_pago(
  p_id varchar(50), p_cuenta_id varchar(50), p_turno_caja_id varchar(50),
  p_metodo text, p_monto numeric(12,2), p_ultimos_4 text,
  p_referencia text, p_creado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_estado text;
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  select estado into v_estado
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  if v_estado is null then
    raise exception 'La cuenta % no existe', p_cuenta_id;
  end if;
  if v_estado <> 'abierta' then
    raise exception 'No se pueden registrar pagos en una cuenta %', v_estado;
  end if;
  if p_metodo = 'transferencia' and (p_referencia is null or btrim(p_referencia) = '') then
    raise exception 'La transferencia requiere una referencia';
  end if;
  if coalesce(p_monto, 0) <= 0 then
    raise exception 'El monto del pago debe ser mayor a cero';
  end if;
  -- Un pago a un turno ya cerrado no entraría en ningún corte: se rechaza.
  -- (turno nulo se sigue permitiendo: el frontend lo manda así cuando no
  -- hay turno abierto y el pago queda fuera del corte, como en la 0005.)
  if p_turno_caja_id is not null and not exists (
    select 1 from public.salud_animal_pos_turnos_caja
    where id = p_turno_caja_id and estado = 'abierto'
  ) then
    raise exception 'No se pueden registrar pagos en un turno cerrado o inexistente';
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

create or replace function public.salud_animal_pos_aplicar_descuento(
  p_id varchar(50), p_cuenta_id varchar(50), p_tipo text,
  p_monto numeric(12,2), p_motivo text, p_aplicado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_estado text;
  v_esperado numeric(12,2);
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if p_motivo is null or char_length(btrim(p_motivo)) = 0 then
    raise exception 'El descuento o la cortesía requieren un motivo';
  end if;
  select estado, total_esperado into v_estado, v_esperado
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  if v_estado is null then
    raise exception 'La cuenta % no existe', p_cuenta_id;
  end if;
  if v_estado <> 'abierta' then
    raise exception 'No se pueden aplicar descuentos a una cuenta %', v_estado;
  end if;
  if coalesce(p_monto, 0) <= 0 or p_monto > v_esperado then
    raise exception 'El descuento debe ser mayor a cero y no mayor al total esperado';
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

create or replace function public.salud_animal_pos_cancelar_cuenta(
  p_cuenta_id varchar(50), p_motivo text, p_cancelado_por text
)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_estado text;
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if p_motivo is null or char_length(btrim(p_motivo)) <= 15 then
    raise exception 'El motivo de cancelación debe tener más de 15 caracteres';
  end if;
  select estado into v_estado
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  if v_estado is null then
    raise exception 'La cuenta % no existe', p_cuenta_id;
  end if;
  if v_estado <> 'abierta' then
    raise exception 'Solo se puede cancelar una cuenta abierta';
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

create or replace function public.salud_animal_pos_borrar_y_cerrar(
  p_id varchar(50), p_cuenta_id varchar(50), p_usuario text,
  p_dispositivo text, p_snapshot jsonb
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_monto numeric(12,2);
  v_inicio timestamptz;
  v_estado text;
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  select total_esperado, created_at, estado into v_monto, v_inicio, v_estado
  from public.salud_animal_pos_cuentas where id = p_cuenta_id;
  if v_estado is null then
    raise exception 'La cuenta % no existe', p_cuenta_id;
  end if;
  if v_estado <> 'abierta' then
    raise exception 'Solo se puede cerrar sin cobro una cuenta abierta';
  end if;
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

create or replace function public.salud_animal_pos_retirar_dinero(
  p_id varchar(50), p_turno_caja_id varchar(50), p_monto numeric(12,2),
  p_motivo text, p_retirado_por text, p_confirmado_por text
)
returns varchar(50)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_estado text;
  v_disponible numeric(12,2);
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  if lower(btrim(coalesce(p_retirado_por, ''))) = lower(btrim(coalesce(p_confirmado_por, ''))) then
    raise exception 'El retiro debe confirmarlo un usuario distinto de quien retira';
  end if;
  if p_motivo is null or char_length(btrim(p_motivo)) = 0 then
    raise exception 'El retiro requiere un motivo';
  end if;
  if coalesce(p_monto, 0) <= 0 then
    raise exception 'El monto del retiro debe ser mayor a cero';
  end if;
  select estado into v_estado
  from public.salud_animal_pos_turnos_caja where id = p_turno_caja_id;
  if v_estado is null then
    raise exception 'El turno % no existe', p_turno_caja_id;
  end if;
  if v_estado <> 'abierto' then
    raise exception 'No se puede retirar dinero de un turno cerrado';
  end if;
  select t.fondo_inicial
    + coalesce((select sum(monto) from public.salud_animal_pos_pagos_cuenta
                where turno_caja_id = t.id and metodo = 'efectivo'), 0)
    - coalesce((select sum(monto) from public.salud_animal_pos_retiros_caja
                where turno_caja_id = t.id), 0)
  into v_disponible
  from public.salud_animal_pos_turnos_caja t where t.id = p_turno_caja_id;
  if p_monto > v_disponible then
    raise exception 'El retiro de % excede el efectivo disponible de %', p_monto, v_disponible;
  end if;
  insert into public.salud_animal_pos_retiros_caja
    (id, turno_caja_id, monto, motivo, retirado_por, confirmado_por)
  values (p_id, p_turno_caja_id, p_monto, btrim(p_motivo), p_retirado_por, p_confirmado_por);
  return p_id;
end;
$$;

-- Nombre + cédula del veterinario (receta): la 0005 la dejó sin chequeo
-- de rol; cualquier authenticated (incluso sin rol de clínica) podía
-- llamarla. Se redefine exigiendo el mismo rol que el resto del POS.
create or replace function public.salud_animal_pos_veterinario_de_consulta(p_consulta_id uuid)
returns table (nombre text, cedula text, titulo text)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.salud_animal_pos_exigir_rol_pos();
  return query
  select
    case
      when coalesce(c.veterinario_nombre, p.nombre_mostrar) is null then null
      else coalesce(p.titulo, 'MVZ.') || ' ' || coalesce(c.veterinario_nombre, p.nombre_mostrar)
    end,
    coalesce(c.veterinario_cedula, p.cedula_profesional),
    coalesce(p.titulo, 'MVZ.')
  from public.salud_animal_consultas_clinicas c
  left join public.salud_animal_pos_perfiles_trabajador p
    on p.user_key = c.veterinario_user_key
  where c.id = p_consulta_id;
end;
$$;

-- ============================================================================
-- 7. Permisos de ejecución: solo authenticated (nunca anon/PUBLIC).
--    Sin esto, la anon key podría llamar las RPC SECURITY DEFINER por
--    PostgREST saltándose la RLS. También se otorga a service_role, como
--    hizo el bucle de funciones de la 0006 con las RPC ya existentes
--    (CREATE OR REPLACE conserva la ACL previa; las nuevas nacían sin él).
--    Los helpers de rol se revocan igual: las políticas que los usan son
--    TO authenticated, anon no los necesita.
-- ============================================================================

revoke execute on function public.salud_animal_pos_exigir_rol_pos() from public, anon;
grant execute on function public.salud_animal_pos_exigir_rol_pos() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_crear_cuenta(varchar, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.salud_animal_pos_crear_cuenta(varchar, uuid, uuid, uuid, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_agregar_cargo(varchar, varchar, varchar, text, numeric, numeric, text, text) from public, anon;
grant execute on function public.salud_animal_pos_agregar_cargo(varchar, varchar, varchar, text, numeric, numeric, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_reversar_cargo(varchar, varchar, varchar, text, text) from public, anon;
grant execute on function public.salud_animal_pos_reversar_cargo(varchar, varchar, varchar, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_abrir_turno(varchar, text, text, numeric) from public, anon;
grant execute on function public.salud_animal_pos_abrir_turno(varchar, text, text, numeric) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_cerrar_turno_ciego(varchar, varchar, numeric, text) from public, anon;
grant execute on function public.salud_animal_pos_cerrar_turno_ciego(varchar, varchar, numeric, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_registrar_pago(varchar, varchar, varchar, text, numeric, text, text, text) from public, anon;
grant execute on function public.salud_animal_pos_registrar_pago(varchar, varchar, varchar, text, numeric, text, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_aplicar_descuento(varchar, varchar, text, numeric, text, text) from public, anon;
grant execute on function public.salud_animal_pos_aplicar_descuento(varchar, varchar, text, numeric, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_cancelar_cuenta(varchar, text, text) from public, anon;
grant execute on function public.salud_animal_pos_cancelar_cuenta(varchar, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_borrar_y_cerrar(varchar, varchar, text, text, jsonb) from public, anon;
grant execute on function public.salud_animal_pos_borrar_y_cerrar(varchar, varchar, text, text, jsonb) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_solicitar_cambio_turno(varchar, varchar, text) from public, anon;
grant execute on function public.salud_animal_pos_solicitar_cambio_turno(varchar, varchar, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_resolver_cambio_turno(varchar, boolean, text, text) from public, anon;
grant execute on function public.salud_animal_pos_resolver_cambio_turno(varchar, boolean, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_retirar_dinero(varchar, varchar, numeric, text, text, text) from public, anon;
grant execute on function public.salud_animal_pos_retirar_dinero(varchar, varchar, numeric, text, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_veterinario_de_consulta(uuid) from public, anon;
grant execute on function public.salud_animal_pos_veterinario_de_consulta(uuid) to authenticated, service_role;

-- Helpers de rol (las políticas del §8 evalúan es_admin como el usuario
-- que consulta: authenticated necesita EXECUTE; anon/PUBLIC no).
revoke execute on function public.salud_animal_pos_rol_actual() from public, anon;
grant execute on function public.salud_animal_pos_rol_actual() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_es_master() from public, anon;
grant execute on function public.salud_animal_pos_es_master() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_es_admin() from public, anon;
grant execute on function public.salud_animal_pos_es_admin() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_es_rol(text[]) from public, anon;
grant execute on function public.salud_animal_pos_es_rol(text[]) to authenticated, service_role;

-- Resto de funciones pos_* de la 0005 (folio, hora y triggers): la 0006
-- ya les revocó anon/PUBLIC con su bucle, pero se repite aquí para que
-- la 0008 no dependa de ese bucle. Los triggers no se invocan directo;
-- authenticated conserva EXECUTE por el default de folio al insertar.
revoke execute on function public.salud_animal_pos_generar_folio_cuenta() from public, anon;
grant execute on function public.salud_animal_pos_generar_folio_cuenta() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_hora_clinica(timestamptz) from public, anon;
grant execute on function public.salud_animal_pos_hora_clinica(timestamptz) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_bloquear_modificacion() from public, anon;
grant execute on function public.salud_animal_pos_trg_bloquear_modificacion() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_auditoria_hash() from public, anon;
grant execute on function public.salud_animal_pos_trg_auditoria_hash() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_recalcular_cuenta() from public, anon;
grant execute on function public.salud_animal_pos_trg_recalcular_cuenta() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_pago_no_excede_saldo() from public, anon;
grant execute on function public.salud_animal_pos_trg_pago_no_excede_saldo() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_anti_solapamiento_cita() from public, anon;
grant execute on function public.salud_animal_pos_trg_anti_solapamiento_cita() to authenticated, service_role;

-- ============================================================================
-- 8. Cerrar la escritura directa: la única vía es la RPC.
--    OJO con la 0006 ya aplicada: su §11 borró las políticas pos_* de la
--    0005 y creó sa_personal_insert / sa_personal_update /
--    sa_admin_delete en TODAS las tablas salud_animal_*, así que borrar
--    solo pos_cuentas_insertar etc. no cerraba nada. Aquí se retiran las
--    sa_* de escritura en las tablas que se escriben por RPC (las RPC
--    SECURITY DEFINER escriben como dueño y no necesitan políticas; la
--    lectura sa_personal_select se queda). Conceptos/medicamentos/
--    perfiles se siguen escribiendo directo desde la página, pero solo
--    admin/maestro (diseño 0005). Auditoría, registros de borrado y
--    respaldos vuelven a lectura solo-admin (la 0006 los dejó legibles
--    y escribibles por todo el personal).
-- ============================================================================

-- Tablas de negocio POS: sin INSERT/UPDATE/DELETE directo.
drop policy if exists sa_personal_insert on public.salud_animal_pos_cuentas;
drop policy if exists sa_personal_update on public.salud_animal_pos_cuentas;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cuentas;
drop policy if exists pos_cuentas_insertar on public.salud_animal_pos_cuentas;

drop policy if exists sa_personal_insert on public.salud_animal_pos_cargos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_cargos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cargos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_pagos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_pagos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_pagos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_descuentos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_descuentos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_descuentos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_movimientos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_movimientos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_movimientos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_turnos_caja;
drop policy if exists sa_personal_update on public.salud_animal_pos_turnos_caja;
drop policy if exists sa_admin_delete on public.salud_animal_pos_turnos_caja;
drop policy if exists pos_turnos_insertar on public.salud_animal_pos_turnos_caja;

drop policy if exists sa_personal_insert on public.salud_animal_pos_cortes_caja;
drop policy if exists sa_personal_update on public.salud_animal_pos_cortes_caja;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cortes_caja;

drop policy if exists sa_personal_insert on public.salud_animal_pos_retiros_caja;
drop policy if exists sa_personal_update on public.salud_animal_pos_retiros_caja;
drop policy if exists sa_admin_delete on public.salud_animal_pos_retiros_caja;

drop policy if exists sa_personal_insert on public.salud_animal_pos_cambios_turno;
drop policy if exists sa_personal_update on public.salud_animal_pos_cambios_turno;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cambios_turno;
drop policy if exists pos_cambios_insertar on public.salud_animal_pos_cambios_turno;

-- Catálogos que la página sí escribe directo: solo admin/maestro.
drop policy if exists sa_personal_insert on public.salud_animal_pos_conceptos;
drop policy if exists sa_personal_update on public.salud_animal_pos_conceptos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_conceptos;
drop policy if exists pos_conceptos_escribir on public.salud_animal_pos_conceptos;
create policy pos_conceptos_escribir on public.salud_animal_pos_conceptos
  for all to authenticated
  using (public.salud_animal_pos_es_admin())
  with check (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_insert on public.salud_animal_pos_medicamentos;
drop policy if exists sa_personal_update on public.salud_animal_pos_medicamentos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_medicamentos;
drop policy if exists pos_medicamentos_escribir on public.salud_animal_pos_medicamentos;
create policy pos_medicamentos_escribir on public.salud_animal_pos_medicamentos
  for all to authenticated
  using (public.salud_animal_pos_es_admin())
  with check (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_insert on public.salud_animal_pos_perfiles_trabajador;
drop policy if exists sa_personal_update on public.salud_animal_pos_perfiles_trabajador;
drop policy if exists sa_admin_delete on public.salud_animal_pos_perfiles_trabajador;
drop policy if exists pos_perfiles_escribir on public.salud_animal_pos_perfiles_trabajador;
create policy pos_perfiles_escribir on public.salud_animal_pos_perfiles_trabajador
  for all to authenticated
  using (public.salud_animal_pos_es_admin())
  with check (public.salud_animal_pos_es_admin());

-- Auditoría / borrado / respaldos: lectura solo admin/maestro, sin
-- escritura directa (borrado se escribe por RPC; auditoría y respaldos
-- por triggers/service_role).
drop policy if exists sa_personal_select on public.salud_animal_pos_auditoria_eventos;
drop policy if exists sa_personal_insert on public.salud_animal_pos_auditoria_eventos;
drop policy if exists sa_personal_update on public.salud_animal_pos_auditoria_eventos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_auditoria_eventos;
drop policy if exists pos_auditoria_ver on public.salud_animal_pos_auditoria_eventos;
create policy pos_auditoria_ver on public.salud_animal_pos_auditoria_eventos
  for select to authenticated using (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_select on public.salud_animal_pos_registros_borrado;
drop policy if exists sa_personal_insert on public.salud_animal_pos_registros_borrado;
drop policy if exists sa_personal_update on public.salud_animal_pos_registros_borrado;
drop policy if exists sa_admin_delete on public.salud_animal_pos_registros_borrado;
drop policy if exists pos_borrado_ver on public.salud_animal_pos_registros_borrado;
create policy pos_borrado_ver on public.salud_animal_pos_registros_borrado
  for select to authenticated using (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_select on public.salud_animal_pos_respaldos;
drop policy if exists sa_personal_insert on public.salud_animal_pos_respaldos;
drop policy if exists sa_personal_update on public.salud_animal_pos_respaldos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_respaldos;
drop policy if exists pos_respaldos_ver on public.salud_animal_pos_respaldos;
create policy pos_respaldos_ver on public.salud_animal_pos_respaldos
  for select to authenticated using (public.salud_animal_pos_es_admin());

commit;

-- ============================================================================
-- 9. Verificación (correr después de aplicar, con sesión de clínica)
-- ============================================================================
-- -- Las 13 RPC de negocio existen y anon NO tiene EXECUTE:
-- SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_puede,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_puede
-- FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public' AND p.proname LIKE 'salud_animal_pos_%'
-- ORDER BY p.proname;
-- -- cargo_id existe en movimientos:
-- SELECT column_name FROM information_schema.columns
-- WHERE table_name = 'salud_animal_pos_movimientos_cuenta' AND column_name = 'cargo_id';
-- -- Sin políticas de escritura directa en tablas de negocio POS (solo
-- -- SELECT sa_personal_select; conceptos/medicamentos/perfiles con
-- -- pos_*_escribir admin; auditoría/borrado/respaldos pos_*_ver admin):
-- SELECT tablename, policyname, cmd FROM pg_policies
-- WHERE tablename LIKE 'salud_animal_pos_%' ORDER BY tablename, policyname;
-- -- Con sesión de cada rol (maestro/admin/recepcion/veterinario):
-- SELECT public.salud_animal_pos_rol_actual(),
--        public.salud_animal_pos_exigir_rol_pos();
