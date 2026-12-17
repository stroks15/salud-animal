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

