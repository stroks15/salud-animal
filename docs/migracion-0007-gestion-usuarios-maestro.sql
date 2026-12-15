-- Migración 0007: auditoría de gestión de usuarios por cuenta maestra
-- y publicación Realtime de las tablas principales de sincronización.
-- Aplicar DESPUÉS de la 0006 y ANTES de desplegar/usar gestionar-usuarios.
-- No guarda contraseñas, tokens ni hashes.

begin;

create table if not exists public.salud_animal_auditoria_usuarios (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  actor_email text,
  accion text not null check (accion in (
    'crear_usuario','invitar_usuario','actualizar_usuario','activar_usuario',
    'desactivar_usuario','eliminar_usuario','restablecer_password','reenviar_invitacion'
  )),
  objetivo_id uuid,
  objetivo_email text,
  detalle jsonb not null default '{}'::jsonb,
  ip inet,
  creado_en timestamptz not null default now()
);

create index if not exists salud_animal_auditoria_usuarios_creado_en_idx
  on public.salud_animal_auditoria_usuarios (creado_en desc);
create index if not exists salud_animal_auditoria_usuarios_objetivo_idx
  on public.salud_animal_auditoria_usuarios (objetivo_id, creado_en desc);

-- Auditoría inmutable: ni UPDATE ni DELETE, tampoco para service_role.
create or replace function public.salud_animal_auditoria_usuarios_inmutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'salud_animal_auditoria_usuarios es inmutable';
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'salud_animal_auditoria_usuarios_inmutable'
      and tgrelid = 'public.salud_animal_auditoria_usuarios'::regclass
      and not tgisinternal
  ) then
    create trigger salud_animal_auditoria_usuarios_inmutable
      before update or delete on public.salud_animal_auditoria_usuarios
      for each row execute function public.salud_animal_auditoria_usuarios_inmutable();
  end if;
end $$;

-- RLS sin políticas: nadie entra por PostgREST salvo service_role (bypassa RLS).
alter table public.salud_animal_auditoria_usuarios enable row level security;
revoke all on table public.salud_animal_auditoria_usuarios from public, anon, authenticated;
grant select, insert on table public.salud_animal_auditoria_usuarios to service_role;

-- Realtime: añadir tablas principales si existen y aún no están publicadas.
-- La app también hace polling/focus/online, así que Realtime es acelerador,
-- no único mecanismo de sincronización.
do $$
declare
  tabla text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tabla in array array[
      'salud_animal_tutores',
      'salud_animal_pacientes',
      'salud_animal_consultas_clinicas',
      'salud_animal_turnos_clinica',
      'salud_animal_turnos_peluqueria',
      'salud_animal_recibos',
      'salud_animal_detalle_recibos',
      'salud_animal_productos',
      'salud_animal_catalogo_servicios',
      'salud_animal_vacunas_catalogo',
      'salud_animal_dosis_vacunas',
      'salud_animal_facturas_proveedores',
      'salud_animal_gastos',
      'salud_animal_pagos_proveedores',
      'salud_animal_presupuestos_proveedores',
      'salud_animal_alertas_internas',
      'salud_animal_pos_conceptos',
      'salud_animal_pos_cuentas',
      'salud_animal_pos_cargos_cuenta',
      'salud_animal_pos_pagos_cuenta',
      'salud_animal_pos_turnos_caja',
      'salud_animal_pos_cortes_caja'
    ] loop
      if to_regclass('public.' || tabla) is not null
         and not exists (
           select 1 from pg_publication_tables
           where pubname = 'supabase_realtime'
             and schemaname = 'public'
             and tablename = tabla
         ) then
        execute format('alter publication supabase_realtime add table public.%I', tabla);
      end if;
    end loop;
  end if;
end $$;

commit;

-- Verificación manual esperada:
-- select relrowsecurity from pg_class
--  where oid = 'public.salud_animal_auditoria_usuarios'::regclass; -- true
-- select grantee, privilege_type from information_schema.role_table_grants
--  where table_name = 'salud_animal_auditoria_usuarios';
-- -- solo service_role SELECT/INSERT (y propietario), nunca anon/authenticated.
