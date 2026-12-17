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

