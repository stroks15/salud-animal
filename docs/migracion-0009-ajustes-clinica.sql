-- ============================================================================
-- MIGRACIÓN 0009 · Ajustes centralizados de la clínica — PROPUESTA, SIN APLICAR
-- Clínica Veterinaria Salud Animal · repo stroks15/salud-animal
-- Proyecto Supabase REACT: "nextli". Requiere las migraciones 0005, 0006,
-- 0007 y 0008 aplicadas.
--
-- ⚠️ PROPUESTA, SIN APLICAR: este archivo NO se ha ejecutado contra ninguna
-- base de datos. No aplicarlo sin el sí explícito de Edgar. Mientras no se
-- aplique, la vista de Ajustes guarda solo un borrador local versionado en
-- el dispositivo (src/domain/services/ajustesService.ts) y lo dice así en
-- pantalla: no hay sincronización entre dispositivos.
--
-- QUÉ HACE ESTA MIGRACIÓN (cuando se decida aplicar):
--   * Tabla salud_animal_ajustes_clinica: una fila por sección de ajustes
--     (clinica, horario, recordatorios, antifraude, whatsapp) con el valor
--     en jsonb, descripción, quién lo actualizó y cuándo. Se siembra con
--     los valores por defecto actuales de src/config/ajustesClinica.ts
--     (horario Lun–Sáb 08:00–19:00, cita de 60 min, recordatorios 120 min,
--     umbrales antifraude provisionales $1,000 / 3 cancelaciones /
--     diferencia de corte $1,000 y las plantillas de WhatsApp en español
--     mexicano), sin pisar filas si ya existieran.
--   * Tabla salud_animal_ajustes_auditoria: cada cambio guarda valor
--     anterior, valor nuevo, quién lo hizo y su rol. Solo la lee el
--     Administrador/maestro.
--   * RLS por rol leído SOLO de app_metadata.role (user_metadata lo puede
--     editar el propio usuario; no sirve para permisos, igual que la 0008):
--       - lectura de ajustes: todo el personal de la clínica;
--       - escritura: SOLO por la RPC salud_animal_ajustes_actualizar, que
--         exige rol admin/maestro y deja auditoría. No hay políticas ni
--         GRANT de INSERT/UPDATE/DELETE directos, para que nadie se salte
--         la auditoría escribiendo la tabla a mano.
--   * REVOKE a PUBLIC y anon en tablas y funciones; GRANT mínimo a
--     authenticated (SELECT en tablas, EXECUTE en las RPC). La RLS y el
--     chequeo de rol de la RPC son la enforcement real.
--   * Todas las funciones con set search_path fijo (patrón de la 0008).
--
-- DESPUÉS DE APLICAR (trabajo de frontend, no incluido aquí):
--   * ajustesService pasa a leer/escribir esta tabla por la RPC y el
--     borrador local queda como respaldo sin conexión.
--   * App pasa los ajustes vigentes a availabilityService,
--     reminderService y posService (ya aceptan ajustes opcionales).
--   * El portal público y el bot del servidor leen de esta tabla en sus
--     RPC, nunca del navegador del cliente.
--
-- ORDEN: aplicar en UNA transacción en el SQL Editor de "nextli" (el
-- archivo ya trae BEGIN/COMMIT), verificando antes que cada usuario de la
-- clínica tenga su rol en app_metadata (maestro/admin/veterinario/
-- recepcion). Verificación al final (§7, comentada).
-- ============================================================================

begin;

-- ============================================================================
-- 1. Rol solo desde app_metadata (mismo criterio que la migración 0008)
-- ============================================================================

create or replace function public.salud_animal_ajustes_rol_actual()
returns text
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$
  select lower(btrim(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')));
$$;

comment on function public.salud_animal_ajustes_rol_actual() is
  'Rol del usuario autenticado según app_metadata.role (migración 0009 propuesta). Sin sesión o sin rol devuelve ''''. Nunca se lee user_metadata: el propio usuario lo puede editar.';

create or replace function public.salud_animal_ajustes_es_personal()
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$
  select public.salud_animal_ajustes_rol_actual()
         in ('maestro', 'master', 'admin', 'administrador',
             'veterinario', 'recepcion', 'staff');
$$;

comment on function public.salud_animal_ajustes_es_personal() is
  'true si la sesión es de personal de la clínica (lectura de ajustes). Migración 0009 propuesta.';

create or replace function public.salud_animal_ajustes_es_admin()
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_temp
as $$
  select public.salud_animal_ajustes_rol_actual()
         in ('maestro', 'master', 'admin', 'administrador');
$$;

comment on function public.salud_animal_ajustes_es_admin() is
  'true si la sesión es Administrador o maestro (escritura de ajustes y lectura de auditoría). Migración 0009 propuesta.';

-- ============================================================================
-- 2. Tabla de ajustes: una fila por sección, valor en jsonb
-- ============================================================================

create table if not exists public.salud_animal_ajustes_clinica (
  clave text primary key
    check (clave in ('clinica', 'horario', 'recordatorios', 'antifraude', 'whatsapp')),
  valor jsonb not null check (jsonb_typeof(valor) = 'object'),
  descripcion text not null default '',
  actualizado_por text,
  actualizado_en timestamptz not null default now()
);

comment on table public.salud_animal_ajustes_clinica is
  'Ajustes centralizados de la Clínica Veterinaria Salud Animal (migración 0009 propuesta, sin aplicar). Una fila por sección; el valor jsonb espeja src/config/ajustesClinica.ts. Lectura: personal. Escritura: solo la RPC salud_animal_ajustes_actualizar (admin/maestro, con auditoría).';
comment on column public.salud_animal_ajustes_clinica.clave is
  'Sección de ajustes: clinica | horario | recordatorios | antifraude | whatsapp.';
comment on column public.salud_animal_ajustes_clinica.valor is
  'Valor de la sección en jsonb, con la misma forma que AjustesClinica en el frontend.';
comment on column public.salud_animal_ajustes_clinica.descripcion is
  'Para qué sirve la sección, en español, para quien lea la tabla.';
comment on column public.salud_animal_ajustes_clinica.actualizado_por is
  'Correo o id de Auth de quien hizo el último cambio (lo pone la RPC, no el cliente).';
comment on column public.salud_animal_ajustes_clinica.actualizado_en is
  'Cuándo se hizo el último cambio.';

-- Semilla con los valores por defecto actuales. ON CONFLICT DO NOTHING:
-- si la tabla ya tuviera valores, la migración no los pisa.
insert into public.salud_animal_ajustes_clinica (clave, valor, descripcion)
values
  (
    'clinica',
    '{
      "nombre": "Clínica Veterinaria Salud Animal",
      "nombreCorto": "Salud Animal",
      "direccion": "José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx., México",
      "direccionCorta": "José Bernardo Couto 226, Nezahualcóyotl",
      "telefono": "55 7958 0706",
      "whatsapp": "5579580706",
      "urgencias24h": true,
      "textoUrgencias": "Abierto las 24 horas, todos los días"
    }'::jsonb,
    'Datos de la clínica: nombre, dirección, teléfono, WhatsApp y urgencias 24 h.'
  ),
  (
    'horario',
    '{
      "horaApertura": "08:00",
      "horaCierre": "19:00",
      "diasConsulta": [1, 2, 3, 4, 5, 6],
      "duracionCitaMinutos": 60,
      "pasoHuecosMinutos": 30
    }'::jsonb,
    'Horario de consulta (diasConsulta: 0=domingo … 6=sábado), duración de la cita y paso entre horarios.'
  ),
  (
    'recordatorios',
    '{ "ventanaMinutos": 120 }'::jsonb,
    'Minutos antes de la cita en que se prepara el recordatorio por WhatsApp.'
  ),
  (
    'antifraude',
    '{
      "umbralMontoAltoMxn": 1000,
      "umbralCancelacionesSemana": 3,
      "umbralDiferenciaCorteMxn": 1000,
      "provisional": true
    }'::jsonb,
    'Umbrales PROVISIONALES (P7, pendientes de confirmar por Edgar) para marcar eventos sospechosos.'
  ),
  (
    'whatsapp',
    '{
      "plantillas": [
        {
          "id": "recordatorio-vacuna",
          "titulo": "💉 Recordatorio de vacuna",
          "texto": "¡Hola! Te escribimos de Salud Animal para recordarte que tu mascota tiene pendiente su vacunación este mes. Por favor llámanos o escríbenos para agendar su cita."
        },
        {
          "id": "confirmacion-cita",
          "titulo": "📅 Confirmación de cita",
          "texto": "¡Hola! Confirmamos tu cita en Salud Animal para el día de hoy. Te esperamos a la hora programada."
        },
        {
          "id": "aviso-alta",
          "titulo": "🐾 Aviso de alta",
          "texto": "¡Hola! Te avisamos que tu mascota ya terminó su atención o estética y ya puedes pasar a recogerla a la clínica."
        },
        {
          "id": "consulta-control",
          "titulo": "📋 Consulta de control",
          "texto": "¡Hola! ¿Cómo se encuentra tu mascota después de la consulta de los últimos días? Estamos para ayudarte con cualquier duda."
        }
      ]
    }'::jsonb,
    'Plantillas rápidas de WhatsApp en español mexicano.'
  )
on conflict (clave) do nothing;

-- ============================================================================
-- 3. Auditoría de cambios (solo la lee el Administrador/maestro)
-- ============================================================================

create table if not exists public.salud_animal_ajustes_auditoria (
  id bigint generated always as identity primary key,
  clave text not null,
  valor_anterior jsonb,
  valor_nuevo jsonb not null,
  cambiado_por text,
  rol text,
  creado_en timestamptz not null default now()
);

comment on table public.salud_animal_ajustes_auditoria is
  'Auditoría de cambios de ajustes (migración 0009 propuesta, sin aplicar). La escribe solo la RPC de actualización; la lee solo el Administrador/maestro.';
comment on column public.salud_animal_ajustes_auditoria.valor_anterior is
  'Valor antes del cambio (null si la sección no existía).';
comment on column public.salud_animal_ajustes_auditoria.valor_nuevo is
  'Valor después del cambio.';
comment on column public.salud_animal_ajustes_auditoria.cambiado_por is
  'Correo o id de Auth de quien hizo el cambio.';
comment on column public.salud_animal_ajustes_auditoria.rol is
  'Rol de app_metadata con el que se hizo el cambio.';

create index if not exists salud_animal_ajustes_auditoria_clave_creado_idx
  on public.salud_animal_ajustes_auditoria (clave, creado_en desc);

-- actualizado_en siempre al día, aunque algún día se escriba fuera de la RPC.
create or replace function public.salud_animal_ajustes_tocar_actualizado_en()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  new.actualizado_en := now();
  return new;
end;
$$;

drop trigger if exists salud_animal_ajustes_clinica_actualizado_en
  on public.salud_animal_ajustes_clinica;
create trigger salud_animal_ajustes_clinica_actualizado_en
  before update on public.salud_animal_ajustes_clinica
  for each row
  execute function public.salud_animal_ajustes_tocar_actualizado_en();

-- ============================================================================
-- 4. RLS: lectura personal, escritura solo por RPC, auditoría solo admin
-- ============================================================================

alter table public.salud_animal_ajustes_clinica enable row level security;
alter table public.salud_animal_ajustes_auditoria enable row level security;

-- Si la 0006 dejó políticas genéricas sobre tablas salud_animal_* nuevas
-- (su bucle corría sobre las tablas existentes entonces), estas políticas
-- son las únicas que deben quedar en estas dos tablas: se borran primero
-- los nombres conocidos y se crean los de esta migración.
drop policy if exists sa_personal_insert on public.salud_animal_ajustes_clinica;
drop policy if exists sa_personal_update on public.salud_animal_ajustes_clinica;
drop policy if exists sa_admin_delete on public.salud_animal_ajustes_clinica;
drop policy if exists sa_personal_insert on public.salud_animal_ajustes_auditoria;
drop policy if exists sa_personal_update on public.salud_animal_ajustes_auditoria;
drop policy if exists sa_admin_delete on public.salud_animal_ajustes_auditoria;
drop policy if exists ajustes_clinica_leer_personal on public.salud_animal_ajustes_clinica;
drop policy if exists ajustes_auditoria_leer_admin on public.salud_animal_ajustes_auditoria;

-- Lectura de ajustes: todo el personal con rol de clínica.
create policy ajustes_clinica_leer_personal
  on public.salud_animal_ajustes_clinica
  for select
  to authenticated
  using (public.salud_animal_ajustes_es_personal());

-- Sin políticas de INSERT/UPDATE/DELETE a propósito: la única vía de
-- escritura es la RPC SECURITY DEFINER de §5, que exige admin/maestro y
-- deja auditoría. Un UPDATE directo del cliente lo rechaza la RLS.

-- Auditoría: solo Administrador/maestro la lee; nadie la escribe directo.
create policy ajustes_auditoria_leer_admin
  on public.salud_animal_ajustes_auditoria
  for select
  to authenticated
  using (public.salud_animal_ajustes_es_admin());

-- ============================================================================
-- 5. RPC de lectura y actualización con chequeo de rol
-- ============================================================================

create or replace function public.salud_animal_ajustes_obtener()
returns table (
  clave text,
  valor jsonb,
  descripcion text,
  actualizado_por text,
  actualizado_en timestamptz
)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if not public.salud_animal_ajustes_es_personal() then
    raise exception 'Se requiere sesión de Supabase Auth con rol de clínica para leer los ajustes'
      using errcode = '42501';
  end if;
  return query
    select a.clave, a.valor, a.descripcion, a.actualizado_por, a.actualizado_en
    from public.salud_animal_ajustes_clinica a
    order by a.clave;
end;
$$;

comment on function public.salud_animal_ajustes_obtener() is
  'Lee todos los ajustes de la clínica. Exige rol de personal en app_metadata. Migración 0009 propuesta, sin aplicar.';

create or replace function public.salud_animal_ajustes_actualizar(
  p_clave text,
  p_valor jsonb,
  p_descripcion text default null
)
returns table (
  clave text,
  valor jsonb,
  descripcion text,
  actualizado_por text,
  actualizado_en timestamptz
)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_rol text := public.salud_animal_ajustes_rol_actual();
  v_actor text := coalesce(
    nullif(btrim(coalesce(auth.jwt() ->> 'email', '')), ''),
    auth.uid()::text
  );
  v_anterior jsonb;
begin
  if not public.salud_animal_ajustes_es_admin() then
    raise exception 'Solo el Administrador puede cambiar los ajustes de la clínica'
      using errcode = '42501';
  end if;
  if p_clave not in ('clinica', 'horario', 'recordatorios', 'antifraude', 'whatsapp') then
    raise exception 'Sección de ajustes no válida: %', coalesce(p_clave, '(vacía)')
      using errcode = '22023';
  end if;
  if p_valor is null or jsonb_typeof(p_valor) <> 'object' then
    raise exception 'El valor de los ajustes debe ser un objeto JSON'
      using errcode = '22023';
  end if;

  select a.valor into v_anterior
  from public.salud_animal_ajustes_clinica a
  where a.clave = p_clave
  for update;

  insert into public.salud_animal_ajustes_clinica as a
    (clave, valor, descripcion, actualizado_por, actualizado_en)
  values (
    p_clave,
    p_valor,
    coalesce(p_descripcion, ''),
    v_actor,
    now()
  )
  on conflict (clave) do update
    set valor = excluded.valor,
        descripcion = coalesce(p_descripcion, a.descripcion),
        actualizado_por = excluded.actualizado_por,
        actualizado_en = now();

  insert into public.salud_animal_ajustes_auditoria
    (clave, valor_anterior, valor_nuevo, cambiado_por, rol)
  values (p_clave, v_anterior, p_valor, v_actor, v_rol);

  return query
    select a.clave, a.valor, a.descripcion, a.actualizado_por, a.actualizado_en
    from public.salud_animal_ajustes_clinica a
    where a.clave = p_clave;
end;
$$;

comment on function public.salud_animal_ajustes_actualizar(text, jsonb, text) is
  'Actualiza una sección de ajustes y deja auditoría. Exige rol admin/maestro en app_metadata; actualizado_por lo pone el servidor, no el cliente. Migración 0009 propuesta, sin aplicar.';

-- ============================================================================
-- 6. Permisos mínimos: nada para PUBLIC/anon
-- ============================================================================

revoke all on table public.salud_animal_ajustes_clinica from public, anon;
revoke all on table public.salud_animal_ajustes_auditoria from public, anon;
-- Solo SELECT: la RLS filtra por rol y la escritura va por la RPC.
grant select on table public.salud_animal_ajustes_clinica to authenticated;
grant select on table public.salud_animal_ajustes_auditoria to authenticated;

revoke execute on function public.salud_animal_ajustes_rol_actual() from public, anon;
revoke execute on function public.salud_animal_ajustes_es_personal() from public, anon;
revoke execute on function public.salud_animal_ajustes_es_admin() from public, anon;
revoke execute on function public.salud_animal_ajustes_obtener() from public, anon;
revoke execute on function public.salud_animal_ajustes_actualizar(text, jsonb, text) from public, anon;
-- Las funciones de rol se usan en las políticas RLS: authenticated las
-- necesita para que la política se pueda evaluar.
grant execute on function public.salud_animal_ajustes_rol_actual() to authenticated;
grant execute on function public.salud_animal_ajustes_es_personal() to authenticated;
grant execute on function public.salud_animal_ajustes_es_admin() to authenticated;
grant execute on function public.salud_animal_ajustes_obtener() to authenticated;
grant execute on function public.salud_animal_ajustes_actualizar(text, jsonb, text) to authenticated;

commit;

-- ============================================================================
-- 7. Verificación posterior (COMENTADA: correr a mano tras aplicar, con el
--    sí de Edgar; nada de esto se ejecutó al escribir la propuesta)
-- ============================================================================
-- -- 7.1 Las 5 secciones sembradas con los valores por defecto:
-- select clave, valor, actualizado_por, actualizado_en
-- from public.salud_animal_ajustes_clinica order by clave;
--
-- -- 7.2 RLS encendida y solo las políticas esperadas:
-- select tablename, rowsecurity from pg_tables
-- where tablename in ('salud_animal_ajustes_clinica', 'salud_animal_ajustes_auditoria');
-- select tablename, policyname, cmd, roles from pg_policies
-- where tablename in ('salud_animal_ajustes_clinica', 'salud_animal_ajustes_auditoria')
-- order by tablename, policyname;
-- -- Esperado: ajustes_clinica_leer_personal (SELECT) y
-- -- ajustes_auditoria_leer_admin (SELECT). Ninguna de INSERT/UPDATE/DELETE.
--
-- -- 7.3 anon sin ningún permiso; authenticated solo SELECT/EXECUTE:
-- select grantee, table_name, privilege_type
-- from information_schema.role_table_grants
-- where table_name in ('salud_animal_ajustes_clinica', 'salud_animal_ajustes_auditoria')
-- order by table_name, grantee, privilege_type;
--
-- -- 7.4 Con sesión de Administrador: actualizar deja auditoría.
-- select * from public.salud_animal_ajustes_actualizar(
--   'recordatorios', '{"ventanaMinutos": 120}'::jsonb);
-- select clave, valor_anterior, valor_nuevo, cambiado_por, rol, creado_en
-- from public.salud_animal_ajustes_auditoria order by id desc limit 5;
--
-- -- 7.5 Con sesión de Veterinario o Recepción: leer sí, actualizar NO
-- --     (debe fallar con «Solo el Administrador puede cambiar los ajustes»).
-- select * from public.salud_animal_ajustes_obtener();
-- select * from public.salud_animal_ajustes_actualizar(
--   'recordatorios', '{"ventanaMinutos": 60}'::jsonb);
--
-- -- 7.6 Sin sesión (anon key): ni leer ni ejecutar debe funcionar.
