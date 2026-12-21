-- ============================================================================
-- MIGRACIÓN 0010 · Hospitalización + lotes/FEFO + laboratorio + devoluciones
-- Clínica Veterinaria Salud Animal · repo stroks15/salud-animal (React)
-- Proyecto Supabase REACT: "nextli". Requiere 0005, 0006 y 0008 aplicadas
-- (la 0009 de ajustes es independiente; no se necesita para esta).
--
-- ⚠️  PROPUESTA, SIN APLICAR: este archivo NO se ha ejecutado contra ninguna
--     base de datos. No aplicarlo sin el sí explícito de Edgar. Tampoco hay
--     pantalla todavía: aplicar la migración sin frontend deja las tablas
--     vacías y sin uso (no rompe nada, pero tampoco da la función).
--
-- QUÉ CREA (todo con prefijo salud_animal_, nada de NEXTLI):
--   · Hospitalización: internamientos, ordenes_medicacion (qué, cuánto,
--     cada cuántas horas) y aplicaciones_medicacion (cada toma programada
--     y su registro real).
--   · Inventario por lote: lotes_inventario con caducidad y cantidad
--     fraccionable (ml/tableta), descuento FEFO por RPC.
--   · Laboratorio estructurado: laboratorio_ordenes y
--     laboratorio_resultados (parámetro, valor, unidad, rango, bandera).
--   · Devoluciones: devoluciones + devoluciones_detalle, con reingreso al
--     lote y reversa en la cuenta del POS cuando aplica.
--   · Auditoría propia: auditoria_clinica (solo la lee admin/maestro; solo
--     escriben las RPC SECURITY DEFINER de esta migración).
--
-- TIPOS DE ID (verificado contra 0005/0006, no contra el esquema viejo del
-- repo que dice VARCHAR(50) + inglés y está desactualizado):
--   · FK a tablas preexistentes (pacientes, tutores, productos,
--     consultas_clinicas): uuid, porque sus PK reales son uuid.
--   · FK a tablas POS de la 0005 (pos_cuentas, pos_cargos_cuenta,
--     pos_conceptos): varchar(50), porque el frontend genera ids legibles.
--   · PK de las tablas NUEVAS de esta migración: uuid con gen_random_uuid()
--     (son tablas nuevas sin código frontend previo que obligue a varchar).
--   · creado_por / actor: text con el usuario/correo del login, igual que
--     en el POS; el permiso real lo dan las funciones de rol, no este texto.
--
-- ROLES: se reutilizan public.salud_animal_es_personal() y
-- public.salud_animal_es_admin() de la 0006 (leen app_metadata.role:
-- maestro/admin/administrador/master/veterinario/recepcion/staff).
-- NUNCA user_metadata.
--
-- DECISIONES QUE EDGAR DEBE CONFIRMAR ANTES DE APLICAR:
--   1. Cargo POS por aplicación: la RPC registrar_aplicacion genera cargo
--      SOLO si se le pide (p_generar_cargo = true) y exige cuenta POS
--      abierta ligada al internamiento; si no hay cuenta abierta, falla con
--      mensaje claro en vez de perder el cobro en silencio. El precio sale
--      de p_precio_unitario, o del concepto POS de la orden, o de
--      productos.precio_venta, en ese orden.
--   2. Espejo de stock: productos.stock es un entero agregado. Cuando un
--      producto se maneja por lotes, las RPC dejan stock = redondeo de la
--      suma de lotes activos (para que tablero e inventario no mientan).
--      La verdad fina (fracciones) vive en lotes_inventario; el entero es
--      aproximado. Productos SIN lotes no se tocan.
--   3. Devolución con crédito a cuenta: solo procede si la cuenta sigue
--      abierta y el total no supera el saldo pendiente (misma regla que la
--      reversa de cargos de la 0008). Si ya se cobró, el reembolso va por
--      efectivo/terminal/transferencia y queda registrado en la devolución,
--      sin tocar la cuenta cerrada.
--   4. Un paciente no puede tener dos internamientos activos a la vez
--      (índice único parcial). Si la clínica necesita registrar dos jaulas
--      para el mismo paciente, quitar ese índice.
--   5. El origen de cargo gana dos valores: 'hospitalizacion' y
--      'laboratorio' (se reemplaza el CHECK de pos_cargos_cuenta).
--
-- Idempotencia: razonable. Re-ejecutar no duplica tablas/columnas/índices/
-- políticas (se recrean) ni funciones. No es un rollback.
-- ============================================================================

begin;

set local search_path = public, extensions, pg_temp;

create extension if not exists pgcrypto with schema public;

-- ----------------------------------------------------------------------------
-- 0. Prerrequisitos: fallar claro si falta una migración anterior
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.salud_animal_es_personal()') is null
     or to_regprocedure('public.salud_animal_es_admin()') is null then
    raise exception 'Falta la migración 0006: no existen salud_animal_es_personal/es_admin';
  end if;
  if to_regclass('public.salud_animal_pacientes') is null
     or to_regclass('public.salud_animal_tutores') is null
     or to_regclass('public.salud_animal_productos') is null
     or to_regclass('public.salud_animal_consultas_clinicas') is null then
    raise exception 'Faltan tablas base salud_animal_* (pacientes/tutores/productos/consultas)';
  end if;
  if to_regclass('public.salud_animal_pos_cuentas') is null
     or to_regclass('public.salud_animal_pos_cargos_cuenta') is null
     or to_regclass('public.salud_animal_pos_conceptos') is null
     or to_regclass('public.salud_animal_pos_movimientos_cuenta') is null then
    raise exception 'Falta la migración 0005: no existen las tablas del POS';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Lotes de inventario (antes que aplicaciones/devoluciones: las referencian)
-- ----------------------------------------------------------------------------
create table if not exists public.salud_animal_lotes_inventario (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.salud_animal_productos (id) on delete restrict,
  lote text not null,
  caducidad date,
  -- Fraccionable a propósito: ml de un frasco, medias tabletas, etc.
  cantidad_inicial numeric(12,3) not null check (cantidad_inicial > 0),
  cantidad_actual numeric(12,3) not null check (cantidad_actual >= 0),
  unidad text not null default 'pieza',
  costo_unitario numeric(12,2) check (costo_unitario is null or costo_unitario >= 0),
  proveedor text,
  recibido_en timestamptz not null default now(),
  estado text not null default 'activo'
    check (estado in ('activo', 'agotado', 'vencido', 'cuarentena', 'devuelto_proveedor')),
  notas text,
  creado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cantidad_actual <= cantidad_inicial),
  unique (producto_id, lote, caducidad)
);

comment on table public.salud_animal_lotes_inventario is
  'Lotes por producto con caducidad y cantidad fraccionable. El descuento es FEFO por la RPC salud_animal_fefo_descontar; productos.stock queda como espejo entero redondeado.';

-- ----------------------------------------------------------------------------
-- 2. Hospitalización: internamientos, órdenes y aplicaciones de medicación
-- ----------------------------------------------------------------------------
create table if not exists public.salud_animal_internamientos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references public.salud_animal_pacientes (id) on delete restrict,
  tutor_id uuid references public.salud_animal_tutores (id) on delete set null,
  consulta_id uuid references public.salud_animal_consultas_clinicas (id) on delete set null,
  -- Cuenta POS donde se cargan hospitalización/medicación/laboratorio.
  cuenta_id varchar(50) references public.salud_animal_pos_cuentas (id) on delete set null,
  jaula text,
  motivo text not null,
  diagnostico_ingreso text,
  estado text not null default 'activo'
    check (estado in ('activo', 'alta', 'fallecido', 'trasladado', 'cancelado')),
  ingreso_en timestamptz not null default now(),
  alta_en timestamptz,
  veterinario_responsable text,
  notas text,
  creado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (alta_en is null or alta_en >= ingreso_en),
  check (estado = 'activo' or alta_en is not null)
);

comment on table public.salud_animal_internamientos is
  'Internamiento de un paciente (jaula, motivo, ingreso/alta). Un solo internamiento activo por paciente. cuenta_id liga los cargos al POS.';

create table if not exists public.salud_animal_ordenes_medicacion (
  id uuid primary key default gen_random_uuid(),
  internamiento_id uuid not null references public.salud_animal_internamientos (id) on delete cascade,
  medicamento text not null,
  -- Si hay producto, la aplicación descuenta lote FEFO; si hay concepto,
  -- el cargo POS usa su precio. Ambos son opcionales (medicamento externo).
  producto_id uuid references public.salud_animal_productos (id) on delete set null,
  concepto_id varchar(50) references public.salud_animal_pos_conceptos (id) on delete set null,
  dosis text,
  cantidad_por_aplicacion numeric(12,3) check (cantidad_por_aplicacion is null or cantidad_por_aplicacion > 0),
  via text check (via is null or via in ('oral', 'iv', 'im', 'sc', 'topica', 'oftalmica', 'otica', 'inhalada', 'otra')),
  frecuencia_horas numeric(6,2) check (frecuencia_horas is null or frecuencia_horas > 0),
  inicio_en timestamptz not null default now(),
  fin_en timestamptz,
  estado text not null default 'activa'
    check (estado in ('activa', 'suspendida', 'completada', 'cancelada')),
  indicaciones text,
  creado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (fin_en is null or fin_en >= inicio_en)
);

comment on table public.salud_animal_ordenes_medicacion is
  'Orden de medicación de un internamiento: medicamento, dosis, vía, frecuencia. Las tomas concretas viven en aplicaciones_medicacion.';

create table if not exists public.salud_animal_aplicaciones_medicacion (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.salud_animal_ordenes_medicacion (id) on delete cascade,
  programada_para timestamptz not null,
  aplicada_en timestamptz,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'aplicada', 'omitida', 'rechazada')),
  cantidad numeric(12,3) check (cantidad is null or cantidad > 0),
  -- Lote principal consumido + detalle completo si FEFO tocó varios lotes.
  lote_id uuid references public.salud_animal_lotes_inventario (id) on delete set null,
  lotes_consumidos jsonb not null default '[]'::jsonb,
  cargo_id varchar(50) references public.salud_animal_pos_cargos_cuenta (id) on delete set null,
  aplicada_por text,
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (estado <> 'aplicada' or aplicada_en is not null),
  -- Programar dos veces la misma toma no duplica (idempotencia del generador).
  unique (orden_id, programada_para)
);

comment on table public.salud_animal_aplicaciones_medicacion is
  'Cada toma programada de una orden y su registro real. Solo la RPC registrar_aplicacion la marca aplicada (descuenta FEFO y genera cargo si se pide).';

-- ----------------------------------------------------------------------------
-- 3. Laboratorio estructurado
-- ----------------------------------------------------------------------------
create table if not exists public.salud_animal_laboratorio_ordenes (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references public.salud_animal_pacientes (id) on delete restrict,
  internamiento_id uuid references public.salud_animal_internamientos (id) on delete set null,
  consulta_id uuid references public.salud_animal_consultas_clinicas (id) on delete set null,
  cuenta_id varchar(50) references public.salud_animal_pos_cuentas (id) on delete set null,
  concepto_id varchar(50) references public.salud_animal_pos_conceptos (id) on delete set null,
  estudio text not null,
  estado text not null default 'solicitada'
    check (estado in ('solicitada', 'muestra_tomada', 'en_proceso', 'resultados_listos', 'entregada', 'cancelada')),
  laboratorio_externo text,
  solicitada_por text,
  solicitada_en timestamptz not null default now(),
  muestra_en timestamptz,
  resultados_en timestamptz,
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.salud_animal_laboratorio_ordenes is
  'Orden de estudio de laboratorio por paciente (ligable a consulta, internamiento y cuenta POS). Los valores van en laboratorio_resultados, no en texto libre.';

create table if not exists public.salud_animal_laboratorio_resultados (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.salud_animal_laboratorio_ordenes (id) on delete cascade,
  parametro text not null,
  valor text not null,
  valor_numerico numeric(14,4),
  unidad text,
  rango_referencia text,
  bandera text not null default 'sin_bandera'
    check (bandera in ('normal', 'alto', 'bajo', 'critico', 'sin_bandera')),
  notas text,
  registrado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (orden_id, parametro)
);

comment on table public.salud_animal_laboratorio_resultados is
  'Resultado por parámetro con unidad, rango de referencia y bandera. valor es texto para resultados cualitativos; valor_numerico cuando aplica.';

-- ----------------------------------------------------------------------------
-- 4. Devoluciones
-- ----------------------------------------------------------------------------
create table if not exists public.salud_animal_devoluciones (
  id uuid primary key default gen_random_uuid(),
  cuenta_id varchar(50) references public.salud_animal_pos_cuentas (id) on delete set null,
  paciente_id uuid references public.salud_animal_pacientes (id) on delete set null,
  tutor_id uuid references public.salud_animal_tutores (id) on delete set null,
  motivo text not null,
  estado text not null default 'registrada'
    check (estado in ('registrada', 'aprobada', 'rechazada', 'completada')),
  total numeric(12,2) not null default 0 check (total >= 0),
  metodo_reembolso text not null default 'sin_reembolso'
    check (metodo_reembolso in ('efectivo', 'terminal', 'transferencia', 'credito_cuenta', 'sin_reembolso')),
  aprobada_por text,
  aprobada_en timestamptz,
  completada_en timestamptz,
  creado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.salud_animal_devoluciones is
  'Devolución de producto/servicio con motivo y método de reembolso. Solo un admin/maestro la completa (RPC aplicar_devolucion): reingresa lote y, si es crédito a cuenta abierta, reversa en el POS.';

create table if not exists public.salud_animal_devoluciones_detalle (
  id uuid primary key default gen_random_uuid(),
  devolucion_id uuid not null references public.salud_animal_devoluciones (id) on delete cascade,
  producto_id uuid references public.salud_animal_productos (id) on delete set null,
  lote_id uuid references public.salud_animal_lotes_inventario (id) on delete set null,
  concepto_id varchar(50) references public.salud_animal_pos_conceptos (id) on delete set null,
  cargo_id varchar(50) references public.salud_animal_pos_cargos_cuenta (id) on delete set null,
  descripcion text not null,
  cantidad numeric(12,3) not null check (cantidad > 0),
  precio_unitario numeric(12,2) not null default 0 check (precio_unitario >= 0),
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  -- Solo reingresa si el producto está sellado y vigente; lo demás se
  -- registra para el reembolso pero NO vuelve al inventario vendible.
  reingresa_inventario boolean not null default false,
  condicion text not null default 'sellado'
    check (condicion in ('sellado', 'abierto', 'danado', 'vencido', 'no_aplica')),
  created_at timestamptz not null default now(),
  check (not reingresa_inventario or condicion = 'sellado')
);

comment on table public.salud_animal_devoluciones_detalle is
  'Renglones de una devolución. reingresa_inventario solo con condición sellado; el reingreso real al lote lo hace la RPC al completar.';

-- ----------------------------------------------------------------------------
-- 5. Auditoría de estos módulos
-- ----------------------------------------------------------------------------
create table if not exists public.salud_animal_auditoria_clinica (
  id uuid primary key default gen_random_uuid(),
  actor text,
  accion text not null,
  entidad text not null,
  entidad_id text,
  detalle jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

comment on table public.salud_animal_auditoria_clinica is
  'Auditoría de hospitalización/lotes/laboratorio/devoluciones. Solo la lee admin/maestro; solo escriben las RPC de la migración 0010.';

-- ----------------------------------------------------------------------------
-- 6. Índices
-- ----------------------------------------------------------------------------
create index if not exists idx_sa_lotes_producto_fefo
  on public.salud_animal_lotes_inventario (producto_id, caducidad, recibido_en)
  where estado = 'activo';
create index if not exists idx_sa_lotes_caducidad
  on public.salud_animal_lotes_inventario (caducidad) where estado = 'activo';
create unique index if not exists uq_sa_internamiento_activo_paciente
  on public.salud_animal_internamientos (paciente_id) where estado = 'activo';
create index if not exists idx_sa_internamientos_estado
  on public.salud_animal_internamientos (estado, ingreso_en desc);
create index if not exists idx_sa_ordenes_med_internamiento
  on public.salud_animal_ordenes_medicacion (internamiento_id, estado);
create index if not exists idx_sa_aplicaciones_pendientes
  on public.salud_animal_aplicaciones_medicacion (programada_para)
  where estado = 'pendiente';
create index if not exists idx_sa_aplicaciones_orden
  on public.salud_animal_aplicaciones_medicacion (orden_id, programada_para);
create index if not exists idx_sa_lab_ordenes_paciente
  on public.salud_animal_laboratorio_ordenes (paciente_id, solicitada_en desc);
create index if not exists idx_sa_lab_ordenes_estado
  on public.salud_animal_laboratorio_ordenes (estado, solicitada_en desc);
create index if not exists idx_sa_lab_resultados_orden
  on public.salud_animal_laboratorio_resultados (orden_id);
create index if not exists idx_sa_devoluciones_cuenta
  on public.salud_animal_devoluciones (cuenta_id);
create index if not exists idx_sa_devoluciones_estado
  on public.salud_animal_devoluciones (estado, created_at desc);
create index if not exists idx_sa_devoluciones_detalle_dev
  on public.salud_animal_devoluciones_detalle (devolucion_id);
create index if not exists idx_sa_auditoria_clinica_entidad
  on public.salud_animal_auditoria_clinica (entidad, entidad_id, created_at desc);

-- updated_at automático en las tablas que lo tienen
create or replace function public.salud_animal_tocar_updated_at()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'salud_animal_lotes_inventario', 'salud_animal_internamientos',
    'salud_animal_ordenes_medicacion', 'salud_animal_aplicaciones_medicacion',
    'salud_animal_laboratorio_ordenes', 'salud_animal_laboratorio_resultados',
    'salud_animal_devoluciones'
  ] loop
    execute format('drop trigger if exists trg_sa_tocar_updated_at on public.%I', t);
    execute format(
      'create trigger trg_sa_tocar_updated_at before update on public.%I '
      'for each row execute function public.salud_animal_tocar_updated_at()', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 7. Orígenes nuevos de cargo POS: hospitalizacion / laboratorio
--    Se localiza el CHECK actual por su definición (no por nombre asumido).
-- ----------------------------------------------------------------------------
do $$
declare
  v_nombre text;
begin
  select conname into v_nombre
  from pg_constraint
  where conrelid = 'public.salud_animal_pos_cargos_cuenta'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%origen%';
  if v_nombre is not null then
    execute format('alter table public.salud_animal_pos_cargos_cuenta drop constraint %I', v_nombre);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.salud_animal_pos_cargos_cuenta'::regclass
      and conname = 'salud_animal_pos_cargos_cuenta_origen_check'
  ) then
    alter table public.salud_animal_pos_cargos_cuenta
      add constraint salud_animal_pos_cargos_cuenta_origen_check
      check (origen in ('consulta', 'receta', 'estudio', 'servicio', 'venta',
                        'manual', 'hospitalizacion', 'laboratorio'));
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 8. Helpers internos (no son API: sin EXECUTE para authenticated)
-- ----------------------------------------------------------------------------
create or replace function public.salud_animal_exigir_personal()
returns void
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if not public.salud_animal_es_personal() then
    raise exception 'Se requiere sesión de personal de la clínica (app_metadata.role)';
  end if;
end $$;

create or replace function public.salud_animal_exigir_admin()
returns void
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if not public.salud_animal_es_admin() then
    raise exception 'Se requiere rol administrador o maestro (app_metadata.role)';
  end if;
end $$;

create or replace function public.salud_animal_auditar_clinica(
  p_actor text, p_accion text, p_entidad text, p_entidad_id text, p_detalle jsonb
)
returns void
language sql security definer
set search_path = public, extensions, pg_temp
as $$
  insert into public.salud_animal_auditoria_clinica (actor, accion, entidad, entidad_id, detalle)
  values (p_actor, p_accion, p_entidad, p_entidad_id, coalesce(p_detalle, '{}'::jsonb));
$$;

-- Espejo entero de stock desde lotes (decisión 2 del encabezado).
-- Solo toca productos que ya se manejan por lotes.
create or replace function public.salud_animal_lotes_reflejar_stock(p_producto_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if exists (select 1 from public.salud_animal_lotes_inventario where producto_id = p_producto_id) then
    update public.salud_animal_productos p
    set stock = greatest(0, round(coalesce((
          select sum(l.cantidad_actual)
          from public.salud_animal_lotes_inventario l
          where l.producto_id = p_producto_id and l.estado = 'activo'
        ), 0)))::integer
    where p.id = p_producto_id;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 9. RPC: descuento FEFO (primero en caducar, primero en salir)
--    Devuelve jsonb con los lotes consumidos. Falla si no alcanza el stock
--    vigente: nunca descuenta de lotes vencidos/cuarentena ni deja negativos.
-- ----------------------------------------------------------------------------
create or replace function public.salud_animal_fefo_descontar(
  p_producto_id uuid,
  p_cantidad numeric,
  p_motivo text,
  p_actor text
)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_restante numeric(12,3) := p_cantidad;
  v_disponible numeric(12,3);
  v_lote record;
  v_tomar numeric(12,3);
  v_detalle jsonb := '[]'::jsonb;
begin
  perform public.salud_animal_exigir_personal();
  if p_producto_id is null or coalesce(p_cantidad, 0) <= 0 then
    raise exception 'FEFO: falta producto o la cantidad no es mayor a cero';
  end if;

  -- Bloquea los lotes candidatos para que dos descuentos simultáneos
  -- no consuman el mismo saldo. (FOR UPDATE no admite agregados: primero
  -- se bloquean las filas y luego se suma.)
  perform id
  from public.salud_animal_lotes_inventario
  where producto_id = p_producto_id and estado = 'activo'
    and (caducidad is null or caducidad >= current_date)
  for update;

  select coalesce(sum(cantidad_actual), 0) into v_disponible
  from public.salud_animal_lotes_inventario
  where producto_id = p_producto_id and estado = 'activo'
    and (caducidad is null or caducidad >= current_date);

  if v_disponible < p_cantidad then
    raise exception 'FEFO: stock vigente insuficiente (disponible %, solicitado %)',
      v_disponible, p_cantidad;
  end if;

  for v_lote in
    select id, lote, caducidad, cantidad_actual
    from public.salud_animal_lotes_inventario
    where producto_id = p_producto_id and estado = 'activo'
      and cantidad_actual > 0
      and (caducidad is null or caducidad >= current_date)
    order by caducidad asc nulls last, recibido_en asc, created_at asc
  loop
    exit when v_restante <= 0;
    v_tomar := least(v_lote.cantidad_actual, v_restante);
    update public.salud_animal_lotes_inventario
    set cantidad_actual = cantidad_actual - v_tomar,
        estado = case when cantidad_actual - v_tomar <= 0 then 'agotado' else estado end
    where id = v_lote.id;
    v_detalle := v_detalle || jsonb_build_object(
      'lote_id', v_lote.id, 'lote', v_lote.lote,
      'caducidad', v_lote.caducidad, 'cantidad', v_tomar);
    v_restante := v_restante - v_tomar;
  end loop;

  perform public.salud_animal_lotes_reflejar_stock(p_producto_id);
  perform public.salud_animal_auditar_clinica(
    p_actor, 'fefo_descuento', 'producto', p_producto_id::text,
    jsonb_build_object('cantidad', p_cantidad, 'motivo', p_motivo, 'lotes', v_detalle));

  return jsonb_build_object('producto_id', p_producto_id, 'cantidad', p_cantidad, 'lotes', v_detalle);
end $$;

comment on function public.salud_animal_fefo_descontar(uuid, numeric, text, text) is
  'Descuenta inventario por FEFO (caducidad más cercana primero), sin tocar lotes vencidos/cuarentena. Deja auditoría y espejo de stock.';

-- ----------------------------------------------------------------------------
-- 10. RPC: generar aplicaciones programadas de una orden (idempotente)
-- ----------------------------------------------------------------------------
create or replace function public.salud_animal_generar_aplicaciones(
  p_orden_id uuid,
  p_hasta timestamptz,
  p_actor text
)
returns integer
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_orden record;
  v_momento timestamptz;
  v_limite timestamptz;
  v_creadas integer := 0;
  v_guardia integer := 0;
begin
  perform public.salud_animal_exigir_personal();
  select * into v_orden
  from public.salud_animal_ordenes_medicacion where id = p_orden_id;
  if not found then
    raise exception 'La orden de medicación % no existe', p_orden_id;
  end if;
  if v_orden.estado <> 'activa' then
    raise exception 'Solo se programan aplicaciones de una orden activa (estado: %)', v_orden.estado;
  end if;
  if coalesce(v_orden.frecuencia_horas, 0) <= 0 then
    raise exception 'La orden no tiene frecuencia en horas; programa las tomas a mano';
  end if;

  v_limite := least(coalesce(v_orden.fin_en, p_hasta), p_hasta);
  v_momento := v_orden.inicio_en;
  while v_momento <= v_limite and v_guardia < 500 loop
    insert into public.salud_animal_aplicaciones_medicacion (orden_id, programada_para, cantidad)
    values (p_orden_id, v_momento, v_orden.cantidad_por_aplicacion)
    on conflict (orden_id, programada_para) do nothing;
    if found then v_creadas := v_creadas + 1; end if;
    v_momento := v_momento + make_interval(secs => (v_orden.frecuencia_horas * 3600)::double precision);
    v_guardia := v_guardia + 1;
  end loop;

  perform public.salud_animal_auditar_clinica(
    p_actor, 'aplicaciones_programadas', 'orden_medicacion', p_orden_id::text,
    jsonb_build_object('creadas', v_creadas, 'hasta', v_limite));
  return v_creadas;
end $$;

comment on function public.salud_animal_generar_aplicaciones(uuid, timestamptz, text) is
  'Crea las tomas pendientes de una orden según su frecuencia (máx. 500 por llamada). Re-ejecutar no duplica: unique (orden_id, programada_para).';

-- ----------------------------------------------------------------------------
-- 11. RPC: registrar una aplicación (descuenta FEFO + cargo POS opcional)
--     Idempotente: si ya estaba aplicada, devuelve lo existente sin
--     volver a descontar ni a cobrar.
-- ----------------------------------------------------------------------------
create or replace function public.salud_animal_registrar_aplicacion(
  p_aplicacion_id uuid,
  p_actor text,
  p_cantidad numeric default null,
  p_generar_cargo boolean default false,
  p_precio_unitario numeric default null,
  p_notas text default null
)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_app record;
  v_orden record;
  v_internamiento record;
  v_cantidad numeric(12,3);
  v_fefo jsonb := null;
  v_cargo_id varchar(50) := null;
  v_precio numeric(12,2);
  v_estado_cuenta text;
begin
  perform public.salud_animal_exigir_personal();

  select * into v_app
  from public.salud_animal_aplicaciones_medicacion
  where id = p_aplicacion_id for update;
  if not found then
    raise exception 'La aplicación % no existe', p_aplicacion_id;
  end if;
  if v_app.estado = 'aplicada' then
    return jsonb_build_object('aplicacion_id', v_app.id, 'ya_aplicada', true,
                              'cargo_id', v_app.cargo_id, 'lotes', v_app.lotes_consumidos);
  end if;
  if v_app.estado <> 'pendiente' then
    raise exception 'La aplicación está %; no se puede registrar como aplicada', v_app.estado;
  end if;

  select * into v_orden
  from public.salud_animal_ordenes_medicacion where id = v_app.orden_id;
  select * into v_internamiento
  from public.salud_animal_internamientos where id = v_orden.internamiento_id;
  if v_internamiento.estado <> 'activo' then
    raise exception 'El internamiento está %; no se registran aplicaciones', v_internamiento.estado;
  end if;

  v_cantidad := coalesce(p_cantidad, v_app.cantidad, v_orden.cantidad_por_aplicacion);

  -- Validar el cargo ANTES de descontar: si se pidió cobrar y no se puede,
  -- no se aplica nada (decisión 1 del encabezado).
  if p_generar_cargo then
    if v_internamiento.cuenta_id is null then
      raise exception 'Se pidió generar cargo pero el internamiento no tiene cuenta POS ligada';
    end if;
    select estado into v_estado_cuenta
    from public.salud_animal_pos_cuentas where id = v_internamiento.cuenta_id;
    if v_estado_cuenta is distinct from 'abierta' then
      raise exception 'Se pidió generar cargo pero la cuenta POS está % (debe estar abierta)',
        coalesce(v_estado_cuenta, 'inexistente');
    end if;
    v_precio := coalesce(
      p_precio_unitario,
      (select precio_mxn from public.salud_animal_pos_conceptos where id = v_orden.concepto_id),
      (select precio_venta from public.salud_animal_productos where id = v_orden.producto_id),
      0);
  end if;

  if v_orden.producto_id is not null and coalesce(v_cantidad, 0) > 0 then
    v_fefo := public.salud_animal_fefo_descontar(
      v_orden.producto_id, v_cantidad,
      'Aplicación de medicación (orden ' || v_orden.id::text || ')', p_actor);
  end if;

  if p_generar_cargo then
    v_cargo_id := 'pos-cargo-hosp-' || substr(md5(random()::text || clock_timestamp()::text), 1, 20);
    -- El trigger de recálculo de la 0005/0008 actualiza total_esperado al
    -- insertar el cargo (igual que salud_animal_pos_agregar_cargo, que
    -- tampoco lo toca a mano); aquí solo se deja cargo + movimiento.
    insert into public.salud_animal_pos_cargos_cuenta
      (id, cuenta_id, concepto_id, descripcion, cantidad, precio_unitario, subtotal, origen, creado_por)
    values (
      v_cargo_id, v_internamiento.cuenta_id, v_orden.concepto_id,
      'Hospitalización: ' || v_orden.medicamento,
      coalesce(v_cantidad, 1), v_precio,
      round(coalesce(v_cantidad, 1) * v_precio, 2),
      'hospitalizacion', coalesce(p_actor, 'personal'));
    insert into public.salud_animal_pos_movimientos_cuenta
      (id, cuenta_id, tipo, monto, motivo, creado_por)
    values ('mov-' || v_cargo_id, v_internamiento.cuenta_id, 'cargo',
            round(coalesce(v_cantidad, 1) * v_precio, 2),
            'Aplicación de medicación ' || v_app.id::text, coalesce(p_actor, 'personal'));
  end if;

  update public.salud_animal_aplicaciones_medicacion
  set estado = 'aplicada',
      aplicada_en = now(),
      aplicada_por = p_actor,
      cantidad = v_cantidad,
      lote_id = nullif(v_fefo -> 'lotes' -> 0 ->> 'lote_id', '')::uuid,
      lotes_consumidos = coalesce(v_fefo -> 'lotes', '[]'::jsonb),
      cargo_id = v_cargo_id,
      notas = coalesce(p_notas, notas)
  where id = p_aplicacion_id;

  perform public.salud_animal_auditar_clinica(
    p_actor, 'aplicacion_registrada', 'aplicacion_medicacion', p_aplicacion_id::text,
    jsonb_build_object('orden_id', v_orden.id, 'cantidad', v_cantidad,
                       'cargo_id', v_cargo_id, 'lotes', coalesce(v_fefo -> 'lotes', '[]'::jsonb)));

  return jsonb_build_object('aplicacion_id', p_aplicacion_id, 'ya_aplicada', false,
                            'cargo_id', v_cargo_id,
                            'lotes', coalesce(v_fefo -> 'lotes', '[]'::jsonb));
end $$;

comment on function public.salud_animal_registrar_aplicacion(uuid, text, numeric, boolean, numeric, text) is
  'Marca una toma como aplicada: descuenta FEFO si la orden tiene producto y genera cargo POS origen hospitalizacion solo si p_generar_cargo y hay cuenta abierta. Idempotente.';

-- ----------------------------------------------------------------------------
-- 12. RPC: completar devolución (reingreso a lote + reversa POS si aplica)
--     Solo admin/maestro. Idempotente si ya estaba completada.
-- ----------------------------------------------------------------------------
create or replace function public.salud_animal_aplicar_devolucion(
  p_devolucion_id uuid,
  p_actor text
)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_dev record;
  v_det record;
  v_total numeric(12,2);
  v_estado_cuenta text;
  v_esperado numeric(12,2);
  v_cobrado numeric(12,2);
  v_reingresos jsonb := '[]'::jsonb;
begin
  perform public.salud_animal_exigir_admin();

  select * into v_dev
  from public.salud_animal_devoluciones where id = p_devolucion_id for update;
  if not found then
    raise exception 'La devolución % no existe', p_devolucion_id;
  end if;
  if v_dev.estado = 'completada' then
    return jsonb_build_object('devolucion_id', v_dev.id, 'ya_completada', true, 'total', v_dev.total);
  end if;
  if v_dev.estado = 'rechazada' then
    raise exception 'La devolución está rechazada; no se puede completar';
  end if;

  select coalesce(sum(subtotal), 0) into v_total
  from public.salud_animal_devoluciones_detalle where devolucion_id = p_devolucion_id;

  -- Crédito a cuenta: validar antes de mover inventario (decisión 3).
  if v_dev.metodo_reembolso = 'credito_cuenta' and v_total > 0 then
    if v_dev.cuenta_id is null then
      raise exception 'Reembolso como crédito pero la devolución no tiene cuenta POS ligada';
    end if;
    select estado, total_esperado, total_cobrado
      into v_estado_cuenta, v_esperado, v_cobrado
    from public.salud_animal_pos_cuentas where id = v_dev.cuenta_id for update;
    if v_estado_cuenta is distinct from 'abierta' then
      raise exception 'La cuenta POS está %; el crédito solo procede en cuenta abierta. '
                      'Usa efectivo/terminal/transferencia para reembolsar lo ya cobrado',
        coalesce(v_estado_cuenta, 'inexistente');
    end if;
    if v_total > (v_esperado - v_cobrado) then
      raise exception 'La devolución (%) supera el saldo pendiente de la cuenta (%)',
        v_total, (v_esperado - v_cobrado);
    end if;
  end if;

  -- Reingreso al inventario: solo renglones sellados marcados para reingresar.
  for v_det in
    select * from public.salud_animal_devoluciones_detalle
    where devolucion_id = p_devolucion_id and reingresa_inventario
  loop
    if v_det.lote_id is not null then
      update public.salud_animal_lotes_inventario
      set cantidad_actual = least(cantidad_inicial, cantidad_actual + v_det.cantidad),
          estado = case when estado = 'agotado' then 'activo' else estado end
      where id = v_det.lote_id
        and estado in ('activo', 'agotado')
        and (caducidad is null or caducidad >= current_date);
      if not found then
        raise exception 'El lote del renglón "%" está vencido o en cuarentena; no reingresa a inventario vendible',
          v_det.descripcion;
      end if;
      perform public.salud_animal_lotes_reflejar_stock(v_det.producto_id);
    elsif v_det.producto_id is not null then
      -- Sin lote: vuelve al entero agregado (solo unidades completas).
      update public.salud_animal_productos
      set stock = coalesce(stock, 0) + round(v_det.cantidad)::integer
      where id = v_det.producto_id;
    end if;
    v_reingresos := v_reingresos || jsonb_build_object(
      'detalle_id', v_det.id, 'descripcion', v_det.descripcion,
      'cantidad', v_det.cantidad, 'lote_id', v_det.lote_id);
  end loop;

  if v_dev.metodo_reembolso = 'credito_cuenta' and v_total > 0 then
    insert into public.salud_animal_pos_movimientos_cuenta
      (id, cuenta_id, tipo, monto, motivo, creado_por)
    values ('mov-dev-' || substr(md5(p_devolucion_id::text), 1, 24),
            v_dev.cuenta_id, 'reversa', -v_total,
            'Devolución ' || p_devolucion_id::text || ': ' || v_dev.motivo,
            coalesce(p_actor, 'admin'))
    on conflict (id) do nothing;
    update public.salud_animal_pos_cuentas
    set total_esperado = greatest(total_esperado - v_total, 0),
        estado = case
          when total_cobrado >= greatest(total_esperado - v_total, 0)
           and greatest(total_esperado - v_total, 0) > 0 then 'cobrada'
          else estado end,
        updated_at = now()
    where id = v_dev.cuenta_id;
  end if;

  update public.salud_animal_devoluciones
  set estado = 'completada', total = v_total,
      aprobada_por = coalesce(aprobada_por, p_actor),
      aprobada_en = coalesce(aprobada_en, now()),
      completada_en = now()
  where id = p_devolucion_id;

  perform public.salud_animal_auditar_clinica(
    p_actor, 'devolucion_completada', 'devolucion', p_devolucion_id::text,
    jsonb_build_object('total', v_total, 'metodo_reembolso', v_dev.metodo_reembolso,
                       'cuenta_id', v_dev.cuenta_id, 'reingresos', v_reingresos));

  return jsonb_build_object('devolucion_id', p_devolucion_id, 'ya_completada', false,
                            'total', v_total, 'reingresos', v_reingresos);
end $$;

comment on function public.salud_animal_aplicar_devolucion(uuid, text) is
  'Completa una devolución (solo admin/maestro): reingresa renglones sellados a su lote y, si el reembolso es crédito a cuenta abierta, deja reversa en el POS. Idempotente.';

-- ----------------------------------------------------------------------------
-- 13. RLS: personal lee/opera, admin borra; anon no ve nada.
--     Escrituras sensibles (aplicaciones, completar devolución, auditoría)
--     solo por RPC: no hay política de UPDATE para aplicaciones ni de
--     INSERT/UPDATE/DELETE para auditoría.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
  tablas text[] := array[
    'salud_animal_lotes_inventario', 'salud_animal_internamientos',
    'salud_animal_ordenes_medicacion', 'salud_animal_aplicaciones_medicacion',
    'salud_animal_laboratorio_ordenes', 'salud_animal_laboratorio_resultados',
    'salud_animal_devoluciones', 'salud_animal_devoluciones_detalle',
    'salud_animal_auditoria_clinica'
  ];
begin
  foreach t in array tablas loop
    execute format('alter table public.%I enable row level security', t);
    -- Por si una corrida anterior (o el bucle genérico de la 0006) dejó
    -- políticas con estos nombres: se recrean limpias.
    execute format('drop policy if exists sa_personal_insert on public.%I', t);
    execute format('drop policy if exists sa_personal_update on public.%I', t);
    execute format('drop policy if exists sa_admin_delete on public.%I', t);
    execute format('drop policy if exists sa0010_leer_personal on public.%I', t);
    execute format('drop policy if exists sa0010_leer_admin on public.%I', t);
    execute format('drop policy if exists sa0010_insertar_personal on public.%I', t);
    execute format('drop policy if exists sa0010_actualizar_personal on public.%I', t);
    execute format('drop policy if exists sa0010_actualizar_admin on public.%I', t);
    execute format('drop policy if exists sa0010_borrar_admin on public.%I', t);
  end loop;
end $$;

-- Lectura: personal en todo menos auditoría (solo admin/maestro).
create policy sa0010_leer_personal on public.salud_animal_lotes_inventario
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_internamientos
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_ordenes_medicacion
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_aplicaciones_medicacion
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_laboratorio_ordenes
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_laboratorio_resultados
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_devoluciones
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_personal on public.salud_animal_devoluciones_detalle
  for select to authenticated using (public.salud_animal_es_personal());
create policy sa0010_leer_admin on public.salud_animal_auditoria_clinica
  for select to authenticated using (public.salud_animal_es_admin());

-- Alta operativa por personal (la pantalla crea internamientos, órdenes,
-- estudios, devoluciones y programa tomas). Lotes: el personal registra la
-- entrada; corregir cantidades/estado de un lote es solo admin (los
-- descuentos normales van por FEFO, que es SECURITY DEFINER).
create policy sa0010_insertar_personal on public.salud_animal_lotes_inventario
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_internamientos
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_ordenes_medicacion
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_aplicaciones_medicacion
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_laboratorio_ordenes
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_laboratorio_resultados
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_devoluciones
  for insert to authenticated with check (public.salud_animal_es_personal());
create policy sa0010_insertar_personal on public.salud_animal_devoluciones_detalle
  for insert to authenticated with check (public.salud_animal_es_personal());

create policy sa0010_actualizar_personal on public.salud_animal_internamientos
  for update to authenticated
  using (public.salud_animal_es_personal()) with check (public.salud_animal_es_personal());
create policy sa0010_actualizar_personal on public.salud_animal_ordenes_medicacion
  for update to authenticated
  using (public.salud_animal_es_personal()) with check (public.salud_animal_es_personal());
create policy sa0010_actualizar_personal on public.salud_animal_laboratorio_ordenes
  for update to authenticated
  using (public.salud_animal_es_personal()) with check (public.salud_animal_es_personal());
create policy sa0010_actualizar_personal on public.salud_animal_laboratorio_resultados
  for update to authenticated
  using (public.salud_animal_es_personal()) with check (public.salud_animal_es_personal());
-- Devoluciones: el personal registra/edita el borrador; completarla es RPC
-- de admin. (Un UPDATE directo a estado='completada' no mueve inventario
-- ni dinero: sin la RPC no hay reingreso ni reversa, y queda visible.)
create policy sa0010_actualizar_personal on public.salud_animal_devoluciones
  for update to authenticated
  using (public.salud_animal_es_personal()) with check (public.salud_animal_es_personal());
create policy sa0010_actualizar_admin on public.salud_animal_lotes_inventario
  for update to authenticated
  using (public.salud_animal_es_admin()) with check (public.salud_animal_es_admin());
-- Sin UPDATE directo en aplicaciones_medicacion ni devoluciones_detalle:
-- las tomas se registran por RPC y el detalle se corrige borrando/recreando
-- el borrador (borrar es admin) o con una devolución nueva.

-- Borrado: solo admin/maestro en todo.
create policy sa0010_borrar_admin on public.salud_animal_lotes_inventario
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_internamientos
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_ordenes_medicacion
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_aplicaciones_medicacion
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_laboratorio_ordenes
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_laboratorio_resultados
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_devoluciones
  for delete to authenticated using (public.salud_animal_es_admin());
create policy sa0010_borrar_admin on public.salud_animal_devoluciones_detalle
  for delete to authenticated using (public.salud_animal_es_admin());

-- ----------------------------------------------------------------------------
-- 14. Grants mínimos: anon/PUBLIC fuera de todo; authenticated solo lo que
--     la RLS ya filtra. Helpers internos sin EXECUTE para authenticated.
-- ----------------------------------------------------------------------------
revoke all on table public.salud_animal_lotes_inventario from public, anon;
revoke all on table public.salud_animal_internamientos from public, anon;
revoke all on table public.salud_animal_ordenes_medicacion from public, anon;
revoke all on table public.salud_animal_aplicaciones_medicacion from public, anon;
revoke all on table public.salud_animal_laboratorio_ordenes from public, anon;
revoke all on table public.salud_animal_laboratorio_resultados from public, anon;
revoke all on table public.salud_animal_devoluciones from public, anon;
revoke all on table public.salud_animal_devoluciones_detalle from public, anon;
revoke all on table public.salud_animal_auditoria_clinica from public, anon;

grant select, insert, update, delete on table public.salud_animal_lotes_inventario to authenticated;
grant select, insert, update, delete on table public.salud_animal_internamientos to authenticated;
grant select, insert, update, delete on table public.salud_animal_ordenes_medicacion to authenticated;
grant select, insert, update, delete on table public.salud_animal_aplicaciones_medicacion to authenticated;
grant select, insert, update, delete on table public.salud_animal_laboratorio_ordenes to authenticated;
grant select, insert, update, delete on table public.salud_animal_laboratorio_resultados to authenticated;
grant select, insert, update, delete on table public.salud_animal_devoluciones to authenticated;
grant select, insert, update, delete on table public.salud_animal_devoluciones_detalle to authenticated;
grant select on table public.salud_animal_auditoria_clinica to authenticated;

revoke execute on function public.salud_animal_tocar_updated_at() from public, anon, authenticated;
revoke execute on function public.salud_animal_exigir_personal() from public, anon, authenticated;
revoke execute on function public.salud_animal_exigir_admin() from public, anon, authenticated;
revoke execute on function public.salud_animal_auditar_clinica(text, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.salud_animal_lotes_reflejar_stock(uuid) from public, anon, authenticated;

revoke execute on function public.salud_animal_fefo_descontar(uuid, numeric, text, text) from public, anon;
revoke execute on function public.salud_animal_generar_aplicaciones(uuid, timestamptz, text) from public, anon;
revoke execute on function public.salud_animal_registrar_aplicacion(uuid, text, numeric, boolean, numeric, text) from public, anon;
revoke execute on function public.salud_animal_aplicar_devolucion(uuid, text) from public, anon;

grant execute on function public.salud_animal_fefo_descontar(uuid, numeric, text, text) to authenticated, service_role;
grant execute on function public.salud_animal_generar_aplicaciones(uuid, timestamptz, text) to authenticated, service_role;
grant execute on function public.salud_animal_registrar_aplicacion(uuid, text, numeric, boolean, numeric, text) to authenticated, service_role;
grant execute on function public.salud_animal_aplicar_devolucion(uuid, text) to authenticated, service_role;

commit;

-- ============================================================================
-- 15. Verificación posterior (COMENTADA: correr a mano tras aplicar, con el
--     sí de Edgar; nada de esto se ejecutó al escribir la propuesta)
-- ============================================================================
-- -- 15.1 Tablas y RLS encendida:
-- select tablename, rowsecurity from pg_tables
-- where schemaname = 'public' and tablename like 'salud_animal_%'
--   and tablename in ('salud_animal_lotes_inventario','salud_animal_internamientos',
--     'salud_animal_ordenes_medicacion','salud_animal_aplicaciones_medicacion',
--     'salud_animal_laboratorio_ordenes','salud_animal_laboratorio_resultados',
--     'salud_animal_devoluciones','salud_animal_devoluciones_detalle',
--     'salud_animal_auditoria_clinica')
-- order by tablename;
--
-- -- 15.2 anon no debe tener ningún privilegio:
-- select grantee, table_name, privilege_type
-- from information_schema.role_table_grants
-- where table_name like 'salud_animal_%' and grantee in ('anon', 'PUBLIC')
-- order by table_name, privilege_type;  -- esperado: 0 filas de estas tablas
--
-- -- 15.3 Orígenes de cargo aceptados:
-- select pg_get_constraintdef(oid) from pg_constraint
-- where conrelid = 'public.salud_animal_pos_cargos_cuenta'::regclass
--   and conname = 'salud_animal_pos_cargos_cuenta_origen_check';
--
-- -- 15.4 Prueba FEFO con sesión de personal (producto y cantidades reales
-- --      de prueba; luego revertir con una devolución o ajuste de admin):
-- -- select public.salud_animal_fefo_descontar('<uuid-producto>', 1, 'prueba 0010', 'prueba');
--
-- -- 15.5 Lotes por vencer en 30 días:
-- select p.nombre, l.lote, l.caducidad, l.cantidad_actual, l.unidad
-- from public.salud_animal_lotes_inventario l
-- join public.salud_animal_productos p on p.id = l.producto_id
-- where l.estado = 'activo' and l.caducidad <= current_date + 30
-- order by l.caducidad;
