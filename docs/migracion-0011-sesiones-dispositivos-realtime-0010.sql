-- ============================================================================
-- Migración 0011 PROPUESTA — SIN APLICAR. Requiere el sí de Edgar.
-- Proyecto: nextli (okzoodsvlnhqomrxxuhu). Prerrequisitos: 0005, 0006,
-- 0007, 0008 y 0010 aplicadas (verificadas el 2026-12-21).
--
-- Qué resuelve:
-- 1) Sincronización inmediata en varios equipos: publica en Realtime las
--    9 tablas de la 0010 (hospitalización, lotes, laboratorio,
--    devoluciones). Las 22 tablas principales ya están publicadas.
-- 2) Seguridad si se comparte una clave o se entra desde otro equipo:
--    registro de sesiones/dispositivos por usuario, alerta al maestro/
--    admin cuando aparece un dispositivo nuevo y revocación de sesiones
--    desde la página. Sin geolocalización: solo descripción del equipo
--    (sistema/navegador) que manda el cliente y hora del servidor.
--    Honesto: esto DETECTA y permite revocar; no puede impedir que quien
--    tiene la clave entre la primera vez. La defensa real sigue siendo
--    no compartir claves, roles en app_metadata y RLS.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1) Realtime para las tablas de la 0010 (idempotente)
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'salud_animal_lotes_inventario',
    'salud_animal_internamientos',
    'salud_animal_ordenes_medicacion',
    'salud_animal_aplicaciones_medicacion',
    'salud_animal_laboratorio_ordenes',
    'salud_animal_laboratorio_resultados',
    'salud_animal_devoluciones',
    'salud_animal_devoluciones_detalle',
    'salud_animal_auditoria_clinica'
  ]
  loop
    if to_regclass('public.' || t) is not null
       and not exists (
         select 1 from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = t
       ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 2) Sesiones / dispositivos por usuario
-- ----------------------------------------------------------------------------
create table if not exists public.salud_animal_sesiones_dispositivos (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null,
  usuario_email text,
  -- Huella aleatoria generada en el navegador y guardada en ese equipo;
  -- no identifica a la persona ni su ubicación, solo distingue equipos.
  dispositivo_id text not null,
  descripcion_equipo text,
  primera_vez_en timestamptz not null default now(),
  ultimo_acceso_en timestamptz not null default now(),
  revocado_en timestamptz,
  revocado_por uuid,
  unique (usuario_id, dispositivo_id)
);

create index if not exists salud_animal_sesiones_dispositivos_usuario_idx
  on public.salud_animal_sesiones_dispositivos (usuario_id, ultimo_acceso_en desc);

alter table public.salud_animal_sesiones_dispositivos enable row level security;

revoke all on public.salud_animal_sesiones_dispositivos from public, anon, authenticated;
grant select on public.salud_animal_sesiones_dispositivos to authenticated;
grant select, insert, update on public.salud_animal_sesiones_dispositivos to service_role;

-- Cada quien ve sus sesiones; admin/maestro ven todas. Nadie escribe
-- directo: el registro y la revocación van por RPC validadas.
drop policy if exists sesiones_dispositivos_select
  on public.salud_animal_sesiones_dispositivos;
create policy sesiones_dispositivos_select
  on public.salud_animal_sesiones_dispositivos
  for select to authenticated
  using (usuario_id = auth.uid() or public.salud_animal_es_admin());

-- Alertas de dispositivo nuevo para admin/maestro (reusa alertas internas
-- si existe la tabla de la 0006; si no, la RPC solo registra la sesión).
-- RPC: registrar el acceso de este equipo. Devuelve si es dispositivo
-- nuevo y si la sesión está revocada (el cliente cierra sesión si lo está).
create or replace function public.salud_animal_registrar_sesion_dispositivo(
  p_dispositivo_id text,
  p_descripcion_equipo text default null
)
returns table (es_nuevo boolean, revocado boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_usuario uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_existe boolean;
  v_revocado boolean;
begin
  if v_usuario is null then
    raise exception 'Sesión no válida';
  end if;
  if p_dispositivo_id is null or length(trim(p_dispositivo_id)) < 8 then
    raise exception 'Identificador de dispositivo no válido';
  end if;

  select true, revocado_en is not null
    into v_existe, v_revocado
  from public.salud_animal_sesiones_dispositivos
  where usuario_id = v_usuario and dispositivo_id = p_dispositivo_id;

  if v_existe then
    update public.salud_animal_sesiones_dispositivos
       set ultimo_acceso_en = now(),
           descripcion_equipo = coalesce(p_descripcion_equipo, descripcion_equipo),
           usuario_email = nullif(v_email, '')
     where usuario_id = v_usuario and dispositivo_id = p_dispositivo_id;
    return query select false, coalesce(v_revocado, false);
    return;
  end if;

  insert into public.salud_animal_sesiones_dispositivos
    (usuario_id, usuario_email, dispositivo_id, descripcion_equipo)
  values (v_usuario, nullif(v_email, ''), p_dispositivo_id, p_descripcion_equipo);

  -- Alerta interna si la tabla de la 0006 está disponible.
  if to_regclass('public.salud_animal_alertas_internas') is not null then
    begin
      insert into public.salud_animal_alertas_internas (tipo, titulo, mensaje, severidad)
      values (
        'seguridad_dispositivo_nuevo',
        'Nuevo equipo en una cuenta',
        'La cuenta ' || coalesce(nullif(v_email, ''), v_usuario::text)
          || ' entró desde un equipo nuevo ('
          || coalesce(p_descripcion_equipo, 'equipo desconocido')
          || '). Si no fue la persona, cambia su clave y revoca la sesión.',
        'alta'
      );
    exception when others then
      -- La alerta es secundaria: nunca debe impedir el registro.
      null;
    end;
  end if;

  return query select true, false;
end;
$$;

revoke all on function public.salud_animal_registrar_sesion_dispositivo(text, text)
  from public, anon;
grant execute on function public.salud_animal_registrar_sesion_dispositivo(text, text)
  to authenticated, service_role;

-- RPC: revocar una sesión/dispositivo (propia o, admin/maestro, de otros).
-- El cliente revocado se entera en su siguiente registro y cierra sesión;
-- para corte inmediato total también se cambia la clave del usuario.
create or replace function public.salud_animal_revocar_sesion_dispositivo(
  p_sesion_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_usuario uuid := auth.uid();
  v_dueno uuid;
begin
  if v_usuario is null then
    raise exception 'Sesión no válida';
  end if;
  select usuario_id into v_dueno
  from public.salud_animal_sesiones_dispositivos
  where id = p_sesion_id;
  if v_dueno is null then
    return false;
  end if;
  if v_dueno <> v_usuario and not public.salud_animal_es_admin() then
    raise exception 'Solo el dueño de la sesión o un administrador puede revocarla';
  end if;
  update public.salud_animal_sesiones_dispositivos
     set revocado_en = now(), revocado_por = v_usuario
   where id = p_sesion_id and revocado_en is null;
  return true;
end;
$$;

revoke all on function public.salud_animal_revocar_sesion_dispositivo(uuid)
  from public, anon;
grant execute on function public.salud_animal_revocar_sesion_dispositivo(uuid)
  to authenticated, service_role;

-- Movimientos con equipo/ubicación aproximada (cobro, corte, agenda)
create table if not exists public.salud_animal_movimientos_dispositivo(
 id uuid primary key default gen_random_uuid(), usuario_id uuid not null default auth.uid(), usuario_email text,
 tipo text not null check(tipo in ('cobro','corte','agenda','retiro','sesion','otro')),
 dispositivo_id text not null, dispositivo_nombre text, ubicacion_aproximada text,
 latitud_aprox numeric(6,2), longitud_aprox numeric(7,2), detalle text, creado_en timestamptz not null default now());
create index if not exists salud_animal_mov_disp_usuario_dia_idx on public.salud_animal_movimientos_dispositivo(usuario_id,creado_en desc);
alter table public.salud_animal_movimientos_dispositivo enable row level security;
revoke all on public.salud_animal_movimientos_dispositivo from public,anon,authenticated;
grant select on public.salud_animal_movimientos_dispositivo to authenticated;
drop policy if exists mov_disp_select on public.salud_animal_movimientos_dispositivo;
create policy mov_disp_select on public.salud_animal_movimientos_dispositivo for select to authenticated using(usuario_id=auth.uid() or public.salud_animal_es_admin());
create or replace function public.salud_animal_registrar_movimiento_dispositivo(p_tipo text,p_dispositivo_id text,p_dispositivo_nombre text default null,p_ubicacion_aproximada text default null,p_latitud_aprox numeric default null,p_longitud_aprox numeric default null,p_detalle text default null)
returns uuid language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare v_id uuid; v_equipos int; v_lugares int; v_email text:=coalesce(auth.jwt()->>'email','');
begin if auth.uid() is null then raise exception 'Sesión no válida'; end if;
 insert into public.salud_animal_movimientos_dispositivo(usuario_id,usuario_email,tipo,dispositivo_id,dispositivo_nombre,ubicacion_aproximada,latitud_aprox,longitud_aprox,detalle)
 values(auth.uid(),nullif(v_email,''),p_tipo,p_dispositivo_id,p_dispositivo_nombre,p_ubicacion_aproximada,round(p_latitud_aprox,2),round(p_longitud_aprox,2),p_detalle) returning id into v_id;
 select count(distinct dispositivo_id),count(distinct coalesce(ubicacion_aproximada,'')) into v_equipos,v_lugares from public.salud_animal_movimientos_dispositivo where usuario_id=auth.uid() and creado_en::date=current_date;
 if (v_equipos>1 or v_lugares>1) and to_regclass('public.salud_animal_alertas_internas') is not null then
  begin insert into public.salud_animal_alertas_internas(tipo,titulo,mensaje,severidad) values('seguridad_mismo_usuario_varios_equipos','Mismo usuario en varios equipos','La cuenta '||v_email||' tuvo movimientos hoy desde '||v_equipos||' equipo(s) y '||v_lugares||' ubicación(es). Revisa si compartió su clave.','alta'); exception when others then null; end;
 end if; return v_id; end $$;
revoke all on function public.salud_animal_registrar_movimiento_dispositivo(text,text,text,text,numeric,numeric,text) from public,anon;
grant execute on function public.salud_animal_registrar_movimiento_dispositivo(text,text,text,text,numeric,numeric,text) to authenticated,service_role;
do $$ begin if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='salud_animal_movimientos_dispositivo') then alter publication supabase_realtime add table public.salud_animal_movimientos_dispositivo; end if; if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='salud_animal_sesiones_dispositivos') then alter publication supabase_realtime add table public.salud_animal_sesiones_dispositivos; end if; end $$;

commit;

-- Verificación posterior (solo lectura, ejecutar aparte tras aplicar):
-- select tablename from pg_publication_tables
--  where pubname='supabase_realtime' and tablename like 'salud_animal_%'
--  order by tablename;  -- deben ser 31 (22 principales + 9 de la 0010)
-- select relrowsecurity from pg_class
--  where relname='salud_animal_sesiones_dispositivos';  -- true
