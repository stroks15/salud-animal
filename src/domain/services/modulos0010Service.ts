// ============================================================================
// Módulos profesionales de la migración 0010 — Clínica Veterinaria Salud
// Animal: hospitalización (internamientos, órdenes y aplicaciones de
// medicación), lotes de inventario con descuento FEFO, laboratorio
// estructurado (órdenes y resultados con bandera) y devoluciones con
// reingreso a lote / reversa en el POS.
//
// Esquema: docs/migracion-0010-hospitalizacion-lotes-laboratorio-
// devoluciones.sql. Tablas salud_animal_* y RPC salud_animal_*:
//   · salud_animal_lotes_inventario
//   · salud_animal_internamientos
//   · salud_animal_ordenes_medicacion
//   · salud_animal_aplicaciones_medicacion
//   · salud_animal_laboratorio_ordenes / salud_animal_laboratorio_resultados
//   · salud_animal_devoluciones / salud_animal_devoluciones_detalle
//   · RPC salud_animal_fefo_descontar, salud_animal_generar_aplicaciones,
//     salud_animal_registrar_aplicacion, salud_animal_aplicar_devolucion
//
// REGLAS QUE ESTE SERVICIO RESPETA (RLS de la 0010):
//   · Sin sesión de Supabase Auth no se lee ni se escribe nada: la RLS no
//     deja ver estas tablas a anon. Sin sesión se devuelve estado
//     'permiso' sin intentar la consulta (nada se simula en local).
//   · aplicaciones_medicacion NO tiene UPDATE directo: una toma se marca
//     aplicada solo por registrarAplicacionMedicacion (descuenta FEFO y
//     genera el cargo POS si se pide). actualizarAplicacionMedicacion
//     existe para que la interfaz reciba ese aviso claro, no un intento
//     que la RLS rechace con un error críptico. Ojo: la 0010 tampoco da
//     vía para marcar una toma omitida/rechazada después de programarla;
//     eso requiere una RPC nueva (queda señalado, no se inventa aquí).
//   · devoluciones_detalle tampoco tiene UPDATE directo: el renglón se
//     corrige antes de completar la devolución recreando el borrador
//     (borrar es solo admin) o con una devolución nueva.
//   · Completar una devolución es solo aplicarDevolucion (admin/maestro):
//     actualizarDevolucion rechaza pasarla a 'completada' a mano porque
//     eso no reingresaría inventario ni reversaría el POS.
//   · Corregir un lote (cantidad/estado) es solo admin/maestro según la
//     RLS; los descuentos normales van por FEFO, nunca editando el lote.
//
// RESULTADOS: ninguna función lanza. Todo devuelve Resultado0010 con un
// estado clasificado para que la interfaz distinga sin adivinar:
//   'ok'           operación hecha (en listas: hay datos)
//   'vacio'        consulta bien hecha sin filas (lista vacía NO es
//                  error: ok=true y datos=[]; en actualizar, la fila no
//                  existe o la RLS no la deja ver: ok=false)
//   'permiso'      sin sesión, RLS o rol insuficiente
//   'conexion'     red caída, timeout o Supabase sin configurar
//   'no_instalado' la tabla o la RPC de la 0010 todavía no existe
//   'validacion'   datos inválidos o regla de negocio de una RPC
//                  (stock FEFO insuficiente, cuenta cerrada, etc.)
//   'conflicto'    duplicado (unique): lote repetido, toma ya programada,
//                  segundo internamiento activo del mismo paciente…
//   'desconocido'  cualquier otro error; el detalle original va aparte
// El mensaje es para mostrar en español; el error original de Supabase
// queda en `detalle` y su código en `codigo`, sin mezclarlos en pantalla.
//
// Los tipos de fila usan los nombres de columna reales (snake_case) para
// que lo que se lee sea exactamente lo que hay en la base, sin mapeos que
// escondan columnas. Las cantidades fraccionables (numeric) llegan como
// number; las fechas timestamptz como ISO string y caducidad como
// 'YYYY-MM-DD'.
// ============================================================================

import { supabase, isSupabaseConfigured } from '../supabaseClient';

// ---------------------------------------------------------------------------
// Cliente (el existente; inyectable solo para pruebas, como posSupabase)
// ---------------------------------------------------------------------------

type Cliente0010 = typeof supabase;
let clienteParaPruebas: Cliente0010 | null = null;
let configuradoParaPruebas: boolean | null = null;

/** Solo para pruebas: sustituye el cliente real por uno simulado. */
export function establecerClienteModulos0010ParaPruebas(
  cliente: unknown | null,
  configurado = true
): void {
  clienteParaPruebas = cliente as Cliente0010 | null;
  configuradoParaPruebas = cliente ? configurado : null;
}

// El query builder de supabase-js es genérico sobre el esquema; sin tipos
// generados de la base se trabaja con una vista mínima sin tipar y cada
// función pública devuelve su tipo de fila ya declarado.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cliente(): any {
  return clienteParaPruebas || supabase;
}

function configurado(): boolean {
  return configuradoParaPruebas ?? isSupabaseConfigured;
}

// ---------------------------------------------------------------------------
// Resultado clasificado y clasificación de errores
// ---------------------------------------------------------------------------

export type EstadoResultado0010 =
  | 'ok'
  | 'vacio'
  | 'permiso'
  | 'conexion'
  | 'no_instalado'
  | 'validacion'
  | 'conflicto'
  | 'desconocido';

export interface Resultado0010<T> {
  ok: boolean;
  estado: EstadoResultado0010;
  /** Datos de la operación; en listas siempre arreglo (vacío si no hay). */
  datos: T;
  /** Mensaje en español listo para la interfaz, cuando aplica. */
  mensaje?: string;
  /** Código original de Postgres/PostgREST, si hubo error de la base. */
  codigo?: string;
  /** Error original sin traducir, solo para diagnóstico. */
  detalle?: string;
}

export interface ErrorClasificado0010 {
  estado: Exclude<EstadoResultado0010, 'ok'>;
  mensaje: string;
  codigo?: string;
  detalle?: string;
}

interface ErrorSupabaseCrudo {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
  name?: string;
}

/**
 * Clasifica un error de Supabase/PostgREST/red en los estados del
 * servicio. Función pura: la interfaz y las pruebas la usan tal cual.
 * El orden importa: primero "no existe la tabla/función" (no_instalado)
 * y permiso, porque esos mensajes también contienen palabras genéricas.
 */
export function clasificarError0010(error: unknown): ErrorClasificado0010 {
  const crudo = (error || {}) as ErrorSupabaseCrudo;
  const codigo = typeof crudo.code === 'string' && crudo.code ? crudo.code : undefined;
  const mensajeOriginal =
    typeof crudo.message === 'string' && crudo.message
      ? crudo.message
      : error instanceof Error
        ? error.message
        : '';
  const texto = mensajeOriginal.toLowerCase();
  const status = typeof crudo.status === 'number' ? crudo.status : undefined;
  const base = { codigo, detalle: mensajeOriginal || undefined };

  // Tabla o RPC de la 0010 todavía no existe en la base.
  if (
    codigo === 'PGRST205' ||
    codigo === 'PGRST202' ||
    codigo === '42P01' ||
    codigo === '42883' ||
    /could not find the (table|function)|relation .* does not exist|function .* does not exist|schema cache/.test(
      texto
    )
  ) {
    return {
      ...base,
      estado: 'no_instalado',
      mensaje:
        'Este módulo todavía no está instalado en la base de datos (migración 0010). No se guardó nada.'
    };
  }

  // Sin sesión, RLS o rol insuficiente (incluye el raise de las RPC que
  // exigen personal/admin: llega como P0001 con ese texto).
  if (
    codigo === '42501' ||
    codigo === 'PGRST301' ||
    status === 401 ||
    status === 403 ||
    /permission denied|row-level security|row level security|jwt (expired|invalid)|invalid jwt|not authorized|unauthorized|forbidden|se requiere (sesión|rol)|sesión de personal|rol administrador/.test(
      texto
    )
  ) {
    return {
      ...base,
      estado: 'permiso',
      mensaje:
        'Tu sesión no tiene permiso para esta operación. Vuelve a iniciar sesión con una cuenta del personal e inténtalo de nuevo.'
    };
  }

  // Red: fetch caído, timeout o puerta de enlace. Un TypeError de fetch
  // no trae código de Postgres.
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /failed to fetch|fetch failed|network|timeout|timed out|connection|err_|econn|load failed/.test(
      texto
    ) ||
    (error instanceof TypeError && !codigo)
  ) {
    return {
      ...base,
      estado: 'conexion',
      mensaje:
        'No se pudo conectar con la base de datos. Revisa la conexión e inténtalo de nuevo; no se guardó nada.'
    };
  }

  // Duplicados unique (lote, toma programada, internamiento activo…).
  if (
    codigo === '23505' ||
    codigo === '23P01' ||
    /duplicate key|unique constraint|already exists/.test(texto)
  ) {
    return {
      ...base,
      estado: 'conflicto',
      mensaje:
        'Ya existe un registro igual (por ejemplo el mismo lote, la misma toma programada o un internamiento activo de este paciente). Revisa los datos antes de reintentar.'
    };
  }

  // .single() sin filas.
  if (codigo === 'PGRST116' || /no rows|0 rows|results contain 0 rows/.test(texto)) {
    return {
      ...base,
      estado: 'vacio',
      mensaje: 'No se encontró el registro (puede que ya no exista o que tu sesión no pueda verlo).'
    };
  }

  // Restricciones de la base y reglas de negocio que las RPC lanzan en
  // español (P0001): ese mensaje sí es para mostrar tal cual.
  if (
    codigo === '23514' ||
    codigo === '23502' ||
    codigo === '23503' ||
    codigo === '22P02' ||
    codigo === '22007' ||
    codigo === 'P0001' ||
    /check constraint|foreign key|not-null|invalid input syntax/.test(texto)
  ) {
    return {
      ...base,
      estado: 'validacion',
      mensaje:
        codigo === 'P0001' && mensajeOriginal
          ? mensajeOriginal
          : 'Los datos no cumplen una regla de la base de datos. Revisa los campos e inténtalo de nuevo.'
    };
  }

  return {
    ...base,
    estado: 'desconocido',
    mensaje: 'Ocurrió un error inesperado. Inténtalo de nuevo; si se repite, avisa con la hora exacta.'
  };
}

function resultadoError<T>(datos: T, error: unknown): Resultado0010<T> {
  const clasificado = clasificarError0010(error);
  return {
    ok: false,
    estado: clasificado.estado,
    datos,
    mensaje: clasificado.mensaje,
    codigo: clasificado.codigo,
    detalle: clasificado.detalle
  };
}

function resultadoValidacion<T>(datos: T, errores: string[]): Resultado0010<T> {
  return { ok: false, estado: 'validacion', datos, mensaje: errores.join(' ') };
}

/**
 * Envuelve una operación: exige Supabase configurado y sesión Auth antes
 * de tocar la base, y clasifica cualquier error que salga. Nunca lanza.
 */
async function ejecutar0010<T>(
  datosEnError: T,
  operacion: () => Promise<Resultado0010<T>>
): Promise<Resultado0010<T>> {
  if (!configurado()) {
    return {
      ok: false,
      estado: 'conexion',
      datos: datosEnError,
      mensaje:
        'La base de datos no está configurada en esta instalación, así que estos módulos no pueden leer ni guardar.'
    };
  }
  try {
    const auth = cliente().auth;
    if (!auth || typeof auth.getSession !== 'function') {
      return {
        ok: false,
        estado: 'permiso',
        datos: datosEnError,
        mensaje: 'No se pudo verificar tu sesión. Vuelve a iniciar sesión e inténtalo de nuevo.'
      };
    }
    const { data, error } = await auth.getSession();
    if (error) return resultadoError(datosEnError, error);
    if (!data?.session) {
      return {
        ok: false,
        estado: 'permiso',
        datos: datosEnError,
        mensaje:
          'Entra con una sesión real del personal para usar hospitalización, lotes, laboratorio y devoluciones; en modo local no se guarda nada.'
      };
    }
    return await operacion();
  } catch (error) {
    return resultadoError(datosEnError, error);
  }
}

// ---------------------------------------------------------------------------
// Tipos de fila (columnas reales de la migración 0010)
// ---------------------------------------------------------------------------

export type EstadoLoteInventario =
  | 'activo'
  | 'agotado'
  | 'vencido'
  | 'cuarentena'
  | 'devuelto_proveedor';

export interface LoteInventario {
  id: string;
  producto_id: string;
  lote: string;
  /** 'YYYY-MM-DD' o null si el producto no caduca / no se capturó. */
  caducidad: string | null;
  cantidad_inicial: number;
  cantidad_actual: number;
  unidad: string;
  costo_unitario: number | null;
  proveedor: string | null;
  recibido_en: string;
  estado: EstadoLoteInventario;
  notas: string | null;
  creado_por: string | null;
  created_at: string;
  updated_at: string;
}

export type EstadoInternamiento =
  | 'activo'
  | 'alta'
  | 'fallecido'
  | 'trasladado'
  | 'cancelado';

export interface Internamiento {
  id: string;
  paciente_id: string;
  tutor_id: string | null;
  consulta_id: string | null;
  /** Cuenta POS (varchar) donde se cargan hospitalización/medicación/lab. */
  cuenta_id: string | null;
  jaula: string | null;
  motivo: string;
  diagnostico_ingreso: string | null;
  estado: EstadoInternamiento;
  ingreso_en: string;
  alta_en: string | null;
  veterinario_responsable: string | null;
  notas: string | null;
  creado_por: string | null;
  created_at: string;
  updated_at: string;
}

export type ViaMedicacion =
  | 'oral'
  | 'iv'
  | 'im'
  | 'sc'
  | 'topica'
  | 'oftalmica'
  | 'otica'
  | 'inhalada'
  | 'otra';

export type EstadoOrdenMedicacion = 'activa' | 'suspendida' | 'completada' | 'cancelada';

export interface OrdenMedicacion {
  id: string;
  internamiento_id: string;
  medicamento: string;
  /** Si hay producto, cada aplicación descuenta lote por FEFO. */
  producto_id: string | null;
  /** Si hay concepto POS, el cargo usa su precio. */
  concepto_id: string | null;
  dosis: string | null;
  cantidad_por_aplicacion: number | null;
  via: ViaMedicacion | null;
  frecuencia_horas: number | null;
  inicio_en: string;
  fin_en: string | null;
  estado: EstadoOrdenMedicacion;
  indicaciones: string | null;
  creado_por: string | null;
  created_at: string;
  updated_at: string;
}

export type EstadoAplicacionMedicacion = 'pendiente' | 'aplicada' | 'omitida' | 'rechazada';

export interface LoteConsumido {
  lote_id: string;
  lote: string;
  caducidad: string | null;
  cantidad: number;
}

export interface AplicacionMedicacion {
  id: string;
  orden_id: string;
  programada_para: string;
  aplicada_en: string | null;
  estado: EstadoAplicacionMedicacion;
  cantidad: number | null;
  lote_id: string | null;
  lotes_consumidos: LoteConsumido[];
  cargo_id: string | null;
  aplicada_por: string | null;
  notas: string | null;
  created_at: string;
  updated_at: string;
}

export type EstadoLaboratorioOrden =
  | 'solicitada'
  | 'muestra_tomada'
  | 'en_proceso'
  | 'resultados_listos'
  | 'entregada'
  | 'cancelada';

export interface LaboratorioOrden {
  id: string;
  paciente_id: string;
  internamiento_id: string | null;
  consulta_id: string | null;
  cuenta_id: string | null;
  concepto_id: string | null;
  estudio: string;
  estado: EstadoLaboratorioOrden;
  laboratorio_externo: string | null;
  solicitada_por: string | null;
  solicitada_en: string;
  muestra_en: string | null;
  resultados_en: string | null;
  notas: string | null;
  created_at: string;
  updated_at: string;
}

export type BanderaLaboratorio = 'normal' | 'alto' | 'bajo' | 'critico' | 'sin_bandera';

export interface LaboratorioResultado {
  id: string;
  orden_id: string;
  parametro: string;
  /** Valor tal como se capturó (sirve para cualitativos: "Negativo"). */
  valor: string;
  valor_numerico: number | null;
  unidad: string | null;
  rango_referencia: string | null;
  bandera: BanderaLaboratorio;
  notas: string | null;
  registrado_por: string | null;
  created_at: string;
  updated_at: string;
}

export type EstadoDevolucion = 'registrada' | 'aprobada' | 'rechazada' | 'completada';

export type MetodoReembolso =
  | 'efectivo'
  | 'terminal'
  | 'transferencia'
  | 'credito_cuenta'
  | 'sin_reembolso';

export interface Devolucion {
  id: string;
  cuenta_id: string | null;
  paciente_id: string | null;
  tutor_id: string | null;
  motivo: string;
  estado: EstadoDevolucion;
  total: number;
  metodo_reembolso: MetodoReembolso;
  aprobada_por: string | null;
  aprobada_en: string | null;
  completada_en: string | null;
  creado_por: string | null;
  created_at: string;
  updated_at: string;
}

export type CondicionDevolucion = 'sellado' | 'abierto' | 'danado' | 'vencido' | 'no_aplica';

export interface DevolucionDetalle {
  id: string;
  devolucion_id: string;
  producto_id: string | null;
  lote_id: string | null;
  concepto_id: string | null;
  cargo_id: string | null;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  /** Solo reingresa sellado y vigente; lo demás no vuelve a venderse. */
  reingresa_inventario: boolean;
  condicion: CondicionDevolucion;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Datos de alta y cambios (sin id ni marcas de tiempo: los pone la base)
// ---------------------------------------------------------------------------

export interface NuevoLoteInventario {
  producto_id: string;
  lote: string;
  caducidad?: string | null;
  cantidad_inicial: number;
  /** Si se omite, nace igual a cantidad_inicial. */
  cantidad_actual?: number;
  unidad?: string;
  costo_unitario?: number | null;
  proveedor?: string | null;
  recibido_en?: string;
  estado?: EstadoLoteInventario;
  notas?: string | null;
  creado_por?: string | null;
}

export type CambiosLoteInventario = Partial<
  Omit<NuevoLoteInventario, 'producto_id'>
>;

export interface NuevoInternamiento {
  paciente_id: string;
  tutor_id?: string | null;
  consulta_id?: string | null;
  cuenta_id?: string | null;
  jaula?: string | null;
  motivo: string;
  diagnostico_ingreso?: string | null;
  estado?: EstadoInternamiento;
  ingreso_en?: string;
  alta_en?: string | null;
  veterinario_responsable?: string | null;
  notas?: string | null;
  creado_por?: string | null;
}

export type CambiosInternamiento = Partial<Omit<NuevoInternamiento, 'paciente_id'>>;

export interface NuevaOrdenMedicacion {
  internamiento_id: string;
  medicamento: string;
  producto_id?: string | null;
  concepto_id?: string | null;
  dosis?: string | null;
  cantidad_por_aplicacion?: number | null;
  via?: ViaMedicacion | null;
  frecuencia_horas?: number | null;
  inicio_en?: string;
  fin_en?: string | null;
  estado?: EstadoOrdenMedicacion;
  indicaciones?: string | null;
  creado_por?: string | null;
}

export type CambiosOrdenMedicacion = Partial<
  Omit<NuevaOrdenMedicacion, 'internamiento_id'>
>;

export interface NuevaAplicacionMedicacion {
  orden_id: string;
  programada_para: string;
  /** Solo programar: 'aplicada' va por registrarAplicacionMedicacion. */
  estado?: Exclude<EstadoAplicacionMedicacion, 'aplicada'>;
  cantidad?: number | null;
  notas?: string | null;
}

export interface NuevaLaboratorioOrden {
  paciente_id: string;
  internamiento_id?: string | null;
  consulta_id?: string | null;
  cuenta_id?: string | null;
  concepto_id?: string | null;
  estudio: string;
  estado?: EstadoLaboratorioOrden;
  laboratorio_externo?: string | null;
  solicitada_por?: string | null;
  solicitada_en?: string;
  muestra_en?: string | null;
  resultados_en?: string | null;
  notas?: string | null;
}

export type CambiosLaboratorioOrden = Partial<
  Omit<NuevaLaboratorioOrden, 'paciente_id'>
>;

export interface NuevoLaboratorioResultado {
  orden_id: string;
  parametro: string;
  valor: string;
  /** Si se omite, se intenta leer de `valor` ("12.5", "12,5"). */
  valor_numerico?: number | null;
  unidad?: string | null;
  rango_referencia?: string | null;
  /** Si se omite, se calcula con banderaLaboratorioPorRango. */
  bandera?: BanderaLaboratorio;
  notas?: string | null;
  registrado_por?: string | null;
}

export type CambiosLaboratorioResultado = Partial<
  Omit<NuevoLaboratorioResultado, 'orden_id'>
>;

export interface NuevaDevolucion {
  cuenta_id?: string | null;
  paciente_id?: string | null;
  tutor_id?: string | null;
  motivo: string;
  estado?: Exclude<EstadoDevolucion, 'completada'>;
  /** Con detalle, el total se calcula de los renglones y manda ese. */
  total?: number;
  metodo_reembolso?: MetodoReembolso;
  aprobada_por?: string | null;
  aprobada_en?: string | null;
  creado_por?: string | null;
}

export type CambiosDevolucion = Omit<Partial<NuevaDevolucion>, 'estado'> & {
  // Incluye 'completada' para poder rechazarla con aviso en
  // actualizarDevolucion en vez de que ni compile la llamada.
  estado?: EstadoDevolucion;
};

export interface NuevoDevolucionDetalle {
  devolucion_id: string;
  producto_id?: string | null;
  lote_id?: string | null;
  concepto_id?: string | null;
  cargo_id?: string | null;
  descripcion: string;
  cantidad: number;
  precio_unitario?: number;
  /** Si se omite: cantidad × precio_unitario, redondeado a centavos. */
  subtotal?: number;
  reingresa_inventario?: boolean;
  condicion?: CondicionDevolucion;
}

/** Renglón al crear la devolución completa (sin devolucion_id todavía). */
export type NuevoDevolucionDetalleSinDevolucion = Omit<
  NuevoDevolucionDetalle,
  'devolucion_id'
>;

// ---------------------------------------------------------------------------
// Validación previa (pura; evita mandar ids locales a FK uuid, como el POS)
// ---------------------------------------------------------------------------

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ¿Es un uuid real de una fila de la base (y no un id local de demo)? */
export function esUuidValido0010(valor: string | undefined | null): boolean {
  return typeof valor === 'string' && UUID_RE.test(valor.trim());
}

function validarUuid(
  errores: string[],
  campo: string,
  valor: string | null | undefined,
  obligatorio: boolean
): void {
  if (valor === undefined || valor === null || valor === '') {
    if (obligatorio) errores.push(`Falta ${campo}.`);
    return;
  }
  if (!esUuidValido0010(valor)) {
    errores.push(
      `${campo} no es un registro real de la base de datos (parece un id local); guarda primero ese registro con sesión real.`
    );
  }
}

function validarTexto(
  errores: string[],
  campo: string,
  valor: string | null | undefined,
  obligatorio: boolean
): void {
  if (obligatorio && !(valor || '').trim()) {
    errores.push(`Falta ${campo}.`);
  }
}

function validarNumero(
  errores: string[],
  campo: string,
  valor: number | null | undefined,
  regla: 'positivo' | 'noNegativo',
  obligatorio: boolean
): void {
  if (valor === undefined || valor === null) {
    if (obligatorio) errores.push(`Falta ${campo}.`);
    return;
  }
  const numero = Number(valor);
  if (!Number.isFinite(numero) || (regla === 'positivo' ? numero <= 0 : numero < 0)) {
    errores.push(
      regla === 'positivo'
        ? `${campo} debe ser un número mayor a cero.`
        : `${campo} no puede ser negativo.`
    );
  }
}

function validarFecha(
  errores: string[],
  campo: string,
  valor: string | null | undefined,
  obligatorio: boolean
): void {
  if (valor === undefined || valor === null || valor === '') {
    if (obligatorio) errores.push(`Falta ${campo}.`);
    return;
  }
  if (Number.isNaN(Date.parse(valor))) {
    errores.push(`${campo} no es una fecha válida.`);
  }
}

function validarEnum<T extends string>(
  errores: string[],
  campo: string,
  valor: T | null | undefined,
  permitidos: readonly T[]
): void {
  if (valor !== undefined && valor !== null && !permitidos.includes(valor)) {
    errores.push(`${campo} no es un valor válido.`);
  }
}

const ESTADOS_LOTE: readonly EstadoLoteInventario[] = [
  'activo',
  'agotado',
  'vencido',
  'cuarentena',
  'devuelto_proveedor'
];
const ESTADOS_INTERNAMIENTO: readonly EstadoInternamiento[] = [
  'activo',
  'alta',
  'fallecido',
  'trasladado',
  'cancelado'
];
const VIAS_MEDICACION: readonly ViaMedicacion[] = [
  'oral',
  'iv',
  'im',
  'sc',
  'topica',
  'oftalmica',
  'otica',
  'inhalada',
  'otra'
];
const ESTADOS_ORDEN_MEDICACION: readonly EstadoOrdenMedicacion[] = [
  'activa',
  'suspendida',
  'completada',
  'cancelada'
];
const ESTADOS_LABORATORIO_ORDEN: readonly EstadoLaboratorioOrden[] = [
  'solicitada',
  'muestra_tomada',
  'en_proceso',
  'resultados_listos',
  'entregada',
  'cancelada'
];
const BANDERAS_LABORATORIO: readonly BanderaLaboratorio[] = [
  'normal',
  'alto',
  'bajo',
  'critico',
  'sin_bandera'
];
const METODOS_REEMBOLSO: readonly MetodoReembolso[] = [
  'efectivo',
  'terminal',
  'transferencia',
  'credito_cuenta',
  'sin_reembolso'
];
const CONDICIONES_DEVOLUCION: readonly CondicionDevolucion[] = [
  'sellado',
  'abierto',
  'danado',
  'vencido',
  'no_aplica'
];

/** Quita undefined (no tocar) conservando null (borrar el valor). */
function limpiarPayload(
  datos: Record<string, unknown>
): Record<string, unknown> {
  const limpio: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(datos)) {
    if (valor !== undefined) limpio[clave] = valor;
  }
  return limpio;
}

/** En cambios nunca viajan id ni marcas de tiempo, aunque lleguen. */
function limpiarCambios(
  cambios: Record<string, unknown>
): Record<string, unknown> {
  const limpio = limpiarPayload(cambios);
  delete limpio.id;
  delete limpio.created_at;
  delete limpio.updated_at;
  return limpio;
}

function redondearCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/** Subtotal de un renglón de devolución (puro). */
export function subtotalDevolucionDetalle(
  detalle: Pick<NuevoDevolucionDetalle, 'cantidad' | 'precio_unitario' | 'subtotal'>
): number {
  if (detalle.subtotal !== undefined && detalle.subtotal !== null) {
    return redondearCentavos(Number(detalle.subtotal) || 0);
  }
  return redondearCentavos(
    (Number(detalle.cantidad) || 0) * (Number(detalle.precio_unitario) || 0)
  );
}

/** Total de una devolución desde sus renglones (puro). */
export function totalDevolucion(
  detalle: Array<
    Pick<NuevoDevolucionDetalle, 'cantidad' | 'precio_unitario' | 'subtotal'>
  >
): number {
  return redondearCentavos(
    detalle.reduce((suma, renglon) => suma + subtotalDevolucionDetalle(renglon), 0)
  );
}

// ---------------------------------------------------------------------------
// Núcleo CRUD contra las tablas 0010
// ---------------------------------------------------------------------------

const TABLAS = {
  lotes: 'salud_animal_lotes_inventario',
  internamientos: 'salud_animal_internamientos',
  ordenesMedicacion: 'salud_animal_ordenes_medicacion',
  aplicaciones: 'salud_animal_aplicaciones_medicacion',
  laboratorioOrdenes: 'salud_animal_laboratorio_ordenes',
  laboratorioResultados: 'salud_animal_laboratorio_resultados',
  devoluciones: 'salud_animal_devoluciones',
  devolucionesDetalle: 'salud_animal_devoluciones_detalle'
} as const;

async function listar0010<T>(
  tabla: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  aplicar: (consulta: any) => any
): Promise<Resultado0010<T[]>> {
  return ejecutar0010<T[]>([], async () => {
    const { data, error } = await aplicar(cliente().from(tabla).select('*'));
    if (error) return resultadoError<T[]>([], error);
    const filas = (Array.isArray(data) ? data : []) as T[];
    // Vacío es un dato real, no un error: ok=true con estado 'vacio'.
    return filas.length === 0
      ? { ok: true, estado: 'vacio', datos: [] }
      : { ok: true, estado: 'ok', datos: filas };
  });
}

async function crear0010<T>(
  tabla: string,
  payload: Record<string, unknown>
): Promise<Resultado0010<T | null>> {
  return ejecutar0010<T | null>(null, async () => {
    const { data, error } = await cliente()
      .from(tabla)
      .insert(payload)
      .select('*')
      .single();
    if (error) return resultadoError<T | null>(null, error);
    if (!data) {
      return {
        ok: false,
        estado: 'vacio',
        datos: null,
        mensaje: 'La base de datos no devolvió el registro creado; verifica antes de reintentar.'
      };
    }
    return { ok: true, estado: 'ok', datos: data as T };
  });
}

async function actualizar0010<T>(
  tabla: string,
  id: string,
  cambios: Record<string, unknown>
): Promise<Resultado0010<T | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El registro a actualizar', id, true);
  const payload = limpiarCambios(cambios);
  if (Object.keys(payload).length === 0) {
    errores.push('No hay cambios para guardar.');
  }
  if (errores.length > 0) return resultadoValidacion<T | null>(null, errores);
  return ejecutar0010<T | null>(null, async () => {
    const { data, error } = await cliente()
      .from(tabla)
      .update(payload)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) return resultadoError<T | null>(null, error);
    if (!data) {
      // Con RLS, actualizar una fila invisible y una inexistente se ven
      // igual (0 filas): se dice así, sin fingir que se guardó.
      return {
        ok: false,
        estado: 'vacio',
        datos: null,
        mensaje:
          'No se actualizó ningún registro: puede que ya no exista o que tu sesión no tenga permiso sobre él.'
      };
    }
    return { ok: true, estado: 'ok', datos: data as T };
  });
}

function aplicarLimite(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  consulta: any,
  limite?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  if (limite === undefined) return consulta;
  const tope = Math.min(1000, Math.max(1, Math.floor(limite) || 1));
  return consulta.limit(tope);
}

// ---------------------------------------------------------------------------
// Lotes de inventario
// ---------------------------------------------------------------------------

export interface FiltrosLotesInventario {
  productoId?: string;
  estado?: EstadoLoteInventario;
  /** Solo activos con cantidad_actual > 0 (los que FEFO puede tocar). */
  soloDisponibles?: boolean;
  /** Caducidad en o antes de esta fecha 'YYYY-MM-DD'. */
  caducaHasta?: string;
  limite?: number;
}

/** Lotes en orden FEFO: caducidad más cercana primero, sin caducidad al final. */
export async function listarLotesInventario(
  filtros: FiltrosLotesInventario = {}
): Promise<Resultado0010<LoteInventario[]>> {
  return listar0010<LoteInventario>(TABLAS.lotes, (consulta) => {
    let q = consulta;
    if (filtros.productoId) q = q.eq('producto_id', filtros.productoId);
    if (filtros.estado) q = q.eq('estado', filtros.estado);
    if (filtros.soloDisponibles) q = q.eq('estado', 'activo').gt('cantidad_actual', 0);
    if (filtros.caducaHasta) q = q.lte('caducidad', filtros.caducaHasta);
    q = q
      .order('caducidad', { ascending: true, nullsFirst: false })
      .order('recibido_en', { ascending: true });
    return aplicarLimite(q, filtros.limite);
  });
}

export async function crearLoteInventario(
  datos: NuevoLoteInventario
): Promise<Resultado0010<LoteInventario | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El producto del lote', datos.producto_id, true);
  validarTexto(errores, 'El número de lote', datos.lote, true);
  validarFecha(errores, 'La caducidad', datos.caducidad, false);
  validarNumero(errores, 'La cantidad inicial', datos.cantidad_inicial, 'positivo', true);
  validarNumero(errores, 'La cantidad actual', datos.cantidad_actual, 'noNegativo', false);
  validarNumero(errores, 'El costo unitario', datos.costo_unitario, 'noNegativo', false);
  validarEnum(errores, 'El estado del lote', datos.estado, ESTADOS_LOTE);
  const cantidadActual = datos.cantidad_actual ?? datos.cantidad_inicial;
  if (
    Number.isFinite(Number(datos.cantidad_inicial)) &&
    Number.isFinite(Number(cantidadActual)) &&
    Number(cantidadActual) > Number(datos.cantidad_inicial)
  ) {
    errores.push('La cantidad actual no puede ser mayor que la cantidad inicial del lote.');
  }
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return crear0010<LoteInventario>(
    TABLAS.lotes,
    limpiarPayload({
      ...datos,
      lote: datos.lote.trim(),
      cantidad_actual: cantidadActual,
      unidad: (datos.unidad || 'pieza').trim() || 'pieza',
      estado: datos.estado || 'activo'
    })
  );
}

/** Corregir un lote es solo admin/maestro (RLS); descontar va por FEFO. */
export async function actualizarLoteInventario(
  id: string,
  cambios: CambiosLoteInventario
): Promise<Resultado0010<LoteInventario | null>> {
  const errores: string[] = [];
  validarTexto(errores, 'El número de lote', cambios.lote, cambios.lote !== undefined);
  validarFecha(errores, 'La caducidad', cambios.caducidad, false);
  validarNumero(errores, 'La cantidad inicial', cambios.cantidad_inicial, 'positivo', false);
  validarNumero(errores, 'La cantidad actual', cambios.cantidad_actual, 'noNegativo', false);
  validarNumero(errores, 'El costo unitario', cambios.costo_unitario, 'noNegativo', false);
  validarEnum(errores, 'El estado del lote', cambios.estado, ESTADOS_LOTE);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return actualizar0010<LoteInventario>(TABLAS.lotes, id, { ...cambios });
}

// ---------------------------------------------------------------------------
// Internamientos
// ---------------------------------------------------------------------------

export interface FiltrosInternamientos {
  pacienteId?: string;
  estado?: EstadoInternamiento;
  soloActivos?: boolean;
  limite?: number;
}

export async function listarInternamientos(
  filtros: FiltrosInternamientos = {}
): Promise<Resultado0010<Internamiento[]>> {
  return listar0010<Internamiento>(TABLAS.internamientos, (consulta) => {
    let q = consulta;
    if (filtros.pacienteId) q = q.eq('paciente_id', filtros.pacienteId);
    if (filtros.soloActivos) q = q.eq('estado', 'activo');
    else if (filtros.estado) q = q.eq('estado', filtros.estado);
    q = q.order('ingreso_en', { ascending: false });
    return aplicarLimite(q, filtros.limite);
  });
}

export async function crearInternamiento(
  datos: NuevoInternamiento
): Promise<Resultado0010<Internamiento | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El paciente', datos.paciente_id, true);
  validarUuid(errores, 'El tutor', datos.tutor_id, false);
  validarUuid(errores, 'La consulta', datos.consulta_id, false);
  validarTexto(errores, 'El motivo del internamiento', datos.motivo, true);
  validarEnum(errores, 'El estado del internamiento', datos.estado, ESTADOS_INTERNAMIENTO);
  validarFecha(errores, 'El ingreso', datos.ingreso_en, false);
  validarFecha(errores, 'El alta', datos.alta_en, false);
  const estado = datos.estado || 'activo';
  if (estado !== 'activo' && !datos.alta_en) {
    errores.push('Un internamiento que no está activo necesita fecha de alta.');
  }
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return crear0010<Internamiento>(
    TABLAS.internamientos,
    limpiarPayload({ ...datos, motivo: datos.motivo.trim(), estado })
  );
}

/**
 * Actualiza un internamiento. Al pasar a alta/fallecido/trasladado/
 * cancelado sin fecha, pone alta_en ahora; al reactivarlo la limpia.
 */
export async function actualizarInternamiento(
  id: string,
  cambios: CambiosInternamiento
): Promise<Resultado0010<Internamiento | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El tutor', cambios.tutor_id, false);
  validarUuid(errores, 'La consulta', cambios.consulta_id, false);
  validarTexto(errores, 'El motivo del internamiento', cambios.motivo, cambios.motivo !== undefined);
  validarEnum(errores, 'El estado del internamiento', cambios.estado, ESTADOS_INTERNAMIENTO);
  validarFecha(errores, 'El ingreso', cambios.ingreso_en, false);
  validarFecha(errores, 'El alta', cambios.alta_en, false);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  const payload: Record<string, unknown> = { ...cambios };
  if (cambios.estado && cambios.estado !== 'activo' && cambios.alta_en === undefined) {
    payload.alta_en = new Date().toISOString();
  }
  if (cambios.estado === 'activo' && cambios.alta_en === undefined) {
    payload.alta_en = null;
  }
  return actualizar0010<Internamiento>(TABLAS.internamientos, id, payload);
}

/** Atajo: dar de alta (o cerrar) un internamiento con fecha de ahora. */
export async function cerrarInternamiento(
  id: string,
  estado: Exclude<EstadoInternamiento, 'activo'> = 'alta',
  altaEn?: string
): Promise<Resultado0010<Internamiento | null>> {
  return actualizarInternamiento(id, {
    estado,
    alta_en: altaEn || new Date().toISOString()
  });
}

// ---------------------------------------------------------------------------
// Órdenes y aplicaciones de medicación
// ---------------------------------------------------------------------------

export interface FiltrosOrdenesMedicacion {
  internamientoId?: string;
  estado?: EstadoOrdenMedicacion;
  soloActivas?: boolean;
  limite?: number;
}

export async function listarOrdenesMedicacion(
  filtros: FiltrosOrdenesMedicacion = {}
): Promise<Resultado0010<OrdenMedicacion[]>> {
  return listar0010<OrdenMedicacion>(TABLAS.ordenesMedicacion, (consulta) => {
    let q = consulta;
    if (filtros.internamientoId) q = q.eq('internamiento_id', filtros.internamientoId);
    if (filtros.soloActivas) q = q.eq('estado', 'activa');
    else if (filtros.estado) q = q.eq('estado', filtros.estado);
    q = q.order('inicio_en', { ascending: true });
    return aplicarLimite(q, filtros.limite);
  });
}

export async function crearOrdenMedicacion(
  datos: NuevaOrdenMedicacion
): Promise<Resultado0010<OrdenMedicacion | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El internamiento', datos.internamiento_id, true);
  validarUuid(errores, 'El producto del medicamento', datos.producto_id, false);
  validarTexto(errores, 'El medicamento', datos.medicamento, true);
  validarNumero(errores, 'La cantidad por aplicación', datos.cantidad_por_aplicacion, 'positivo', false);
  validarNumero(errores, 'La frecuencia en horas', datos.frecuencia_horas, 'positivo', false);
  validarEnum(errores, 'La vía de administración', datos.via, VIAS_MEDICACION);
  validarEnum(errores, 'El estado de la orden', datos.estado, ESTADOS_ORDEN_MEDICACION);
  validarFecha(errores, 'El inicio de la orden', datos.inicio_en, false);
  validarFecha(errores, 'El fin de la orden', datos.fin_en, false);
  if (
    datos.inicio_en &&
    datos.fin_en &&
    Date.parse(datos.fin_en) < Date.parse(datos.inicio_en)
  ) {
    errores.push('El fin de la orden no puede ser antes de su inicio.');
  }
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return crear0010<OrdenMedicacion>(
    TABLAS.ordenesMedicacion,
    limpiarPayload({
      ...datos,
      medicamento: datos.medicamento.trim(),
      estado: datos.estado || 'activa'
    })
  );
}

export async function actualizarOrdenMedicacion(
  id: string,
  cambios: CambiosOrdenMedicacion
): Promise<Resultado0010<OrdenMedicacion | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El producto del medicamento', cambios.producto_id, false);
  validarTexto(errores, 'El medicamento', cambios.medicamento, cambios.medicamento !== undefined);
  validarNumero(errores, 'La cantidad por aplicación', cambios.cantidad_por_aplicacion, 'positivo', false);
  validarNumero(errores, 'La frecuencia en horas', cambios.frecuencia_horas, 'positivo', false);
  validarEnum(errores, 'La vía de administración', cambios.via, VIAS_MEDICACION);
  validarEnum(errores, 'El estado de la orden', cambios.estado, ESTADOS_ORDEN_MEDICACION);
  validarFecha(errores, 'El inicio de la orden', cambios.inicio_en, false);
  validarFecha(errores, 'El fin de la orden', cambios.fin_en, false);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return actualizar0010<OrdenMedicacion>(TABLAS.ordenesMedicacion, id, { ...cambios });
}

export interface FiltrosAplicacionesMedicacion {
  ordenId?: string;
  estado?: EstadoAplicacionMedicacion;
  soloPendientes?: boolean;
  /** programada_para >= desde (ISO). */
  desde?: string;
  /** programada_para <= hasta (ISO). */
  hasta?: string;
  limite?: number;
}

export async function listarAplicacionesMedicacion(
  filtros: FiltrosAplicacionesMedicacion = {}
): Promise<Resultado0010<AplicacionMedicacion[]>> {
  return listar0010<AplicacionMedicacion>(TABLAS.aplicaciones, (consulta) => {
    let q = consulta;
    if (filtros.ordenId) q = q.eq('orden_id', filtros.ordenId);
    if (filtros.soloPendientes) q = q.eq('estado', 'pendiente');
    else if (filtros.estado) q = q.eq('estado', filtros.estado);
    if (filtros.desde) q = q.gte('programada_para', filtros.desde);
    if (filtros.hasta) q = q.lte('programada_para', filtros.hasta);
    q = q.order('programada_para', { ascending: true });
    return aplicarLimite(q, filtros.limite);
  });
}

/**
 * Programa una toma a mano. Para generar todas las de una orden según su
 * frecuencia usa generarAplicacionesMedicacion (RPC idempotente).
 */
export async function crearAplicacionMedicacion(
  datos: NuevaAplicacionMedicacion
): Promise<Resultado0010<AplicacionMedicacion | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'La orden de medicación', datos.orden_id, true);
  validarFecha(errores, 'La hora programada de la toma', datos.programada_para, true);
  validarNumero(errores, 'La cantidad de la toma', datos.cantidad, 'positivo', false);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return crear0010<AplicacionMedicacion>(
    TABLAS.aplicaciones,
    limpiarPayload({ ...datos, estado: datos.estado || 'pendiente' })
  );
}

/**
 * No hay UPDATE directo de aplicaciones en la 0010 (a propósito): marcar
 * aplicada va por registrarAplicacionMedicacion, que descuenta FEFO y
 * genera el cargo. Esta función solo devuelve ese aviso clasificado.
 */
export async function actualizarAplicacionMedicacion(): Promise<
  Resultado0010<AplicacionMedicacion | null>
> {
  return resultadoValidacion(null, [
    'Las aplicaciones de medicación no se editan directamente: registra la toma con registrarAplicacionMedicacion para que descuente el lote FEFO y genere el cargo si aplica.'
  ]);
}

// ---------------------------------------------------------------------------
// Laboratorio estructurado
// ---------------------------------------------------------------------------

export interface FiltrosLaboratorioOrdenes {
  pacienteId?: string;
  internamientoId?: string;
  estado?: EstadoLaboratorioOrden;
  /** Todo menos entregada/cancelada. */
  soloPendientes?: boolean;
  limite?: number;
}

export async function listarLaboratorioOrdenes(
  filtros: FiltrosLaboratorioOrdenes = {}
): Promise<Resultado0010<LaboratorioOrden[]>> {
  return listar0010<LaboratorioOrden>(TABLAS.laboratorioOrdenes, (consulta) => {
    let q = consulta;
    if (filtros.pacienteId) q = q.eq('paciente_id', filtros.pacienteId);
    if (filtros.internamientoId) q = q.eq('internamiento_id', filtros.internamientoId);
    if (filtros.soloPendientes) {
      q = q.in('estado', ['solicitada', 'muestra_tomada', 'en_proceso', 'resultados_listos']);
    } else if (filtros.estado) {
      q = q.eq('estado', filtros.estado);
    }
    q = q.order('solicitada_en', { ascending: false });
    return aplicarLimite(q, filtros.limite);
  });
}

export async function crearLaboratorioOrden(
  datos: NuevaLaboratorioOrden
): Promise<Resultado0010<LaboratorioOrden | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El paciente', datos.paciente_id, true);
  validarUuid(errores, 'El internamiento', datos.internamiento_id, false);
  validarUuid(errores, 'La consulta', datos.consulta_id, false);
  validarTexto(errores, 'El estudio de laboratorio', datos.estudio, true);
  validarEnum(errores, 'El estado del estudio', datos.estado, ESTADOS_LABORATORIO_ORDEN);
  validarFecha(errores, 'La solicitud del estudio', datos.solicitada_en, false);
  validarFecha(errores, 'La toma de muestra', datos.muestra_en, false);
  validarFecha(errores, 'La fecha de resultados', datos.resultados_en, false);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return crear0010<LaboratorioOrden>(
    TABLAS.laboratorioOrdenes,
    limpiarPayload({
      ...datos,
      estudio: datos.estudio.trim(),
      estado: datos.estado || 'solicitada'
    })
  );
}

/**
 * Actualiza una orden de laboratorio. Al marcar muestra_tomada o
 * resultados_listos sin fecha, pone la marca de ahora.
 */
export async function actualizarLaboratorioOrden(
  id: string,
  cambios: CambiosLaboratorioOrden
): Promise<Resultado0010<LaboratorioOrden | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El internamiento', cambios.internamiento_id, false);
  validarUuid(errores, 'La consulta', cambios.consulta_id, false);
  validarTexto(errores, 'El estudio de laboratorio', cambios.estudio, cambios.estudio !== undefined);
  validarEnum(errores, 'El estado del estudio', cambios.estado, ESTADOS_LABORATORIO_ORDEN);
  validarFecha(errores, 'La toma de muestra', cambios.muestra_en, false);
  validarFecha(errores, 'La fecha de resultados', cambios.resultados_en, false);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  const payload: Record<string, unknown> = { ...cambios };
  if (cambios.estado === 'muestra_tomada' && cambios.muestra_en === undefined) {
    payload.muestra_en = new Date().toISOString();
  }
  if (
    (cambios.estado === 'resultados_listos' || cambios.estado === 'entregada') &&
    cambios.resultados_en === undefined
  ) {
    payload.resultados_en = new Date().toISOString();
  }
  return actualizar0010<LaboratorioOrden>(TABLAS.laboratorioOrdenes, id, payload);
}

export interface FiltrosLaboratorioResultados {
  ordenId?: string;
  bandera?: BanderaLaboratorio;
  limite?: number;
}

export async function listarLaboratorioResultados(
  filtros: FiltrosLaboratorioResultados = {}
): Promise<Resultado0010<LaboratorioResultado[]>> {
  return listar0010<LaboratorioResultado>(TABLAS.laboratorioResultados, (consulta) => {
    let q = consulta;
    if (filtros.ordenId) q = q.eq('orden_id', filtros.ordenId);
    if (filtros.bandera) q = q.eq('bandera', filtros.bandera);
    q = q.order('created_at', { ascending: true });
    return aplicarLimite(q, filtros.limite);
  });
}

/**
 * Registra un resultado. Si no vienen valor_numerico ni bandera, se
 * derivan de `valor` y `rango_referencia` con los helpers puros; una
 * bandera explícita (p. ej. 'critico' del laboratorio) se respeta.
 */
export async function crearLaboratorioResultado(
  datos: NuevoLaboratorioResultado
): Promise<Resultado0010<LaboratorioResultado | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'La orden de laboratorio', datos.orden_id, true);
  validarTexto(errores, 'El parámetro', datos.parametro, true);
  validarTexto(errores, 'El valor del resultado', datos.valor, true);
  validarEnum(errores, 'La bandera del resultado', datos.bandera, BANDERAS_LABORATORIO);
  if (
    datos.valor_numerico !== undefined &&
    datos.valor_numerico !== null &&
    !Number.isFinite(Number(datos.valor_numerico))
  ) {
    errores.push('El valor numérico del resultado no es un número válido.');
  }
  if (errores.length > 0) return resultadoValidacion(null, errores);
  const valorNumerico =
    datos.valor_numerico === undefined
      ? parsearValorNumericoLaboratorio(datos.valor)
      : datos.valor_numerico;
  return crear0010<LaboratorioResultado>(
    TABLAS.laboratorioResultados,
    limpiarPayload({
      ...datos,
      parametro: datos.parametro.trim(),
      valor: datos.valor.trim(),
      valor_numerico: valorNumerico,
      bandera:
        datos.bandera ||
        banderaLaboratorioPorRango(valorNumerico, datos.rango_referencia)
    })
  );
}

/**
 * Corrige un resultado: lee el actual, mezcla los cambios y recalcula la
 * bandera salvo que venga una explícita (para que corregir el valor no
 * deje una bandera vieja que ya no corresponde).
 */
export async function actualizarLaboratorioResultado(
  id: string,
  cambios: CambiosLaboratorioResultado
): Promise<Resultado0010<LaboratorioResultado | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El resultado de laboratorio', id, true);
  validarTexto(errores, 'El parámetro', cambios.parametro, cambios.parametro !== undefined);
  validarTexto(errores, 'El valor del resultado', cambios.valor, cambios.valor !== undefined);
  validarEnum(errores, 'La bandera del resultado', cambios.bandera, BANDERAS_LABORATORIO);
  if (Object.keys(limpiarCambios({ ...cambios })).length === 0) {
    errores.push('No hay cambios para guardar.');
  }
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return ejecutar0010<LaboratorioResultado | null>(null, async () => {
    const { data: actual, error: errorLectura } = await cliente()
      .from(TABLAS.laboratorioResultados)
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (errorLectura) return resultadoError<LaboratorioResultado | null>(null, errorLectura);
    if (!actual) {
      return {
        ok: false,
        estado: 'vacio',
        datos: null,
        mensaje:
          'No se encontró el resultado de laboratorio (puede que ya no exista o que tu sesión no pueda verlo).'
      };
    }
    const fila = actual as LaboratorioResultado;
    const valor = cambios.valor !== undefined ? cambios.valor.trim() : fila.valor;
    const valorNumerico =
      cambios.valor_numerico !== undefined
        ? cambios.valor_numerico
        : cambios.valor !== undefined
          ? parsearValorNumericoLaboratorio(valor)
          : fila.valor_numerico;
    const rango =
      cambios.rango_referencia !== undefined
        ? cambios.rango_referencia
        : fila.rango_referencia;
    const payload = limpiarCambios({
      ...cambios,
      valor,
      valor_numerico: valorNumerico,
      rango_referencia: rango,
      bandera: cambios.bandera || banderaLaboratorioPorRango(valorNumerico, rango)
    });
    const { data, error } = await cliente()
      .from(TABLAS.laboratorioResultados)
      .update(payload)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) return resultadoError<LaboratorioResultado | null>(null, error);
    if (!data) {
      return {
        ok: false,
        estado: 'vacio',
        datos: null,
        mensaje: 'No se actualizó el resultado: tu sesión no tiene permiso sobre él.'
      };
    }
    return { ok: true, estado: 'ok', datos: data as LaboratorioResultado };
  });
}

// ---------------------------------------------------------------------------
// Devoluciones y su detalle
// ---------------------------------------------------------------------------

export interface FiltrosDevoluciones {
  cuentaId?: string;
  pacienteId?: string;
  estado?: EstadoDevolucion;
  limite?: number;
}

export async function listarDevoluciones(
  filtros: FiltrosDevoluciones = {}
): Promise<Resultado0010<Devolucion[]>> {
  return listar0010<Devolucion>(TABLAS.devoluciones, (consulta) => {
    let q = consulta;
    if (filtros.cuentaId) q = q.eq('cuenta_id', filtros.cuentaId);
    if (filtros.pacienteId) q = q.eq('paciente_id', filtros.pacienteId);
    if (filtros.estado) q = q.eq('estado', filtros.estado);
    q = q.order('created_at', { ascending: false });
    return aplicarLimite(q, filtros.limite);
  });
}

export interface FiltrosDevolucionesDetalle {
  devolucionId?: string;
  limite?: number;
}

export async function listarDevolucionesDetalle(
  filtros: FiltrosDevolucionesDetalle = {}
): Promise<Resultado0010<DevolucionDetalle[]>> {
  return listar0010<DevolucionDetalle>(TABLAS.devolucionesDetalle, (consulta) => {
    let q = consulta;
    if (filtros.devolucionId) q = q.eq('devolucion_id', filtros.devolucionId);
    q = q.order('created_at', { ascending: true });
    return aplicarLimite(q, filtros.limite);
  });
}

function validarDevolucionDetalle(
  errores: string[],
  detalle: NuevoDevolucionDetalleSinDevolucion,
  indice?: number
): void {
  const donde = indice === undefined ? 'del renglón' : `del renglón ${indice + 1}`;
  validarUuid(errores, `El producto ${donde}`, detalle.producto_id, false);
  validarUuid(errores, `El lote ${donde}`, detalle.lote_id, false);
  validarTexto(errores, `La descripción ${donde}`, detalle.descripcion, true);
  validarNumero(errores, `La cantidad ${donde}`, detalle.cantidad, 'positivo', true);
  validarNumero(errores, `El precio unitario ${donde}`, detalle.precio_unitario, 'noNegativo', false);
  validarNumero(errores, `El subtotal ${donde}`, detalle.subtotal, 'noNegativo', false);
  validarEnum(errores, `La condición ${donde}`, detalle.condicion, CONDICIONES_DEVOLUCION);
  if (detalle.reingresa_inventario && (detalle.condicion || 'sellado') !== 'sellado') {
    errores.push(
      `El renglón ${indice === undefined ? '' : `${indice + 1} `}solo puede reingresar a inventario si está sellado.`
    );
  }
}

function payloadDevolucionDetalle(
  devolucionId: string,
  detalle: NuevoDevolucionDetalleSinDevolucion
): Record<string, unknown> {
  return limpiarPayload({
    ...detalle,
    devolucion_id: devolucionId,
    descripcion: detalle.descripcion.trim(),
    precio_unitario: detalle.precio_unitario ?? 0,
    subtotal: subtotalDevolucionDetalle(detalle),
    reingresa_inventario: Boolean(detalle.reingresa_inventario),
    condicion: detalle.condicion || 'sellado'
  });
}

export interface DevolucionConDetalle {
  devolucion: Devolucion;
  detalle: DevolucionDetalle[];
}

/**
 * Crea la devolución y, si se pasa detalle, sus renglones en la misma
 * llamada (el total sale de los renglones). Si el detalle falla, la
 * devolución YA quedó registrada: el resultado trae ok=false con la
 * devolución en datos para que la interfaz lo diga y no la duplique.
 * Completarla (reingreso + reembolso) es aplicarDevolucion, solo admin.
 */
export async function crearDevolucion(
  datos: NuevaDevolucion,
  detalle: NuevoDevolucionDetalleSinDevolucion[] = []
): Promise<Resultado0010<DevolucionConDetalle | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El paciente', datos.paciente_id, false);
  validarUuid(errores, 'El tutor', datos.tutor_id, false);
  validarTexto(errores, 'El motivo de la devolución', datos.motivo, true);
  validarNumero(errores, 'El total de la devolución', datos.total, 'noNegativo', false);
  validarEnum(errores, 'El método de reembolso', datos.metodo_reembolso, METODOS_REEMBOLSO);
  detalle.forEach((renglon, indice) => validarDevolucionDetalle(errores, renglon, indice));
  if (errores.length > 0) return resultadoValidacion(null, errores);

  const total = detalle.length > 0 ? totalDevolucion(detalle) : datos.total ?? 0;
  return ejecutar0010<DevolucionConDetalle | null>(null, async () => {
    const { data: creada, error } = await cliente()
      .from(TABLAS.devoluciones)
      .insert(
        limpiarPayload({
          ...datos,
          motivo: datos.motivo.trim(),
          estado: datos.estado || 'registrada',
          total,
          metodo_reembolso: datos.metodo_reembolso || 'sin_reembolso'
        })
      )
      .select('*')
      .single();
    if (error) return resultadoError<DevolucionConDetalle | null>(null, error);
    const devolucion = creada as Devolucion;
    if (detalle.length === 0) {
      return { ok: true, estado: 'ok', datos: { devolucion, detalle: [] } };
    }
    const { data: renglones, error: errorDetalle } = await cliente()
      .from(TABLAS.devolucionesDetalle)
      .insert(detalle.map((renglon) => payloadDevolucionDetalle(devolucion.id, renglon)))
      .select('*');
    if (errorDetalle) {
      const clasificado = clasificarError0010(errorDetalle);
      return {
        ok: false,
        estado: clasificado.estado,
        datos: { devolucion, detalle: [] },
        mensaje: `La devolución quedó registrada pero no se pudieron guardar sus renglones: ${clasificado.mensaje}`,
        codigo: clasificado.codigo,
        detalle: clasificado.detalle
      };
    }
    return {
      ok: true,
      estado: 'ok',
      datos: {
        devolucion,
        detalle: (Array.isArray(renglones) ? renglones : []) as DevolucionDetalle[]
      }
    };
  });
}

export async function crearDevolucionDetalle(
  datos: NuevoDevolucionDetalle
): Promise<Resultado0010<DevolucionDetalle | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'La devolución', datos.devolucion_id, true);
  validarDevolucionDetalle(errores, datos);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return crear0010<DevolucionDetalle>(
    TABLAS.devolucionesDetalle,
    payloadDevolucionDetalle(datos.devolucion_id, datos)
  );
}

/**
 * Edita el borrador de una devolución. Pasar a 'completada' aquí se
 * rechaza: eso no reingresaría inventario ni reversaría el POS; para
 * completarla usa aplicarDevolucion (admin/maestro).
 */
export async function actualizarDevolucion(
  id: string,
  cambios: CambiosDevolucion
): Promise<Resultado0010<Devolucion | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El paciente', cambios.paciente_id, false);
  validarUuid(errores, 'El tutor', cambios.tutor_id, false);
  validarTexto(errores, 'El motivo de la devolución', cambios.motivo, cambios.motivo !== undefined);
  validarNumero(errores, 'El total de la devolución', cambios.total, 'noNegativo', false);
  validarEnum(errores, 'El método de reembolso', cambios.metodo_reembolso, METODOS_REEMBOLSO);
  if (cambios.estado === 'completada') {
    errores.push(
      'Una devolución no se completa editándola: usa aplicarDevolucion para que reingrese el inventario y se registre el reembolso.'
    );
  }
  if (errores.length > 0) return resultadoValidacion(null, errores);
  const payload: Record<string, unknown> = { ...cambios };
  if (cambios.estado === 'aprobada' && cambios.aprobada_en === undefined) {
    payload.aprobada_en = new Date().toISOString();
  }
  return actualizar0010<Devolucion>(TABLAS.devoluciones, id, payload);
}

/**
 * No hay UPDATE directo del detalle en la 0010: el renglón se corrige
 * antes de completar la devolución (borrar es solo admin) o con una
 * devolución nueva. Esta función solo devuelve ese aviso clasificado.
 */
export async function actualizarDevolucionDetalle(): Promise<
  Resultado0010<DevolucionDetalle | null>
> {
  return resultadoValidacion(null, [
    'Los renglones de una devolución no se editan directamente. Si la devolución aún no se completa, un administrador puede borrar el renglón y volver a capturarlo; si ya se completó, registra una devolución nueva.'
  ]);
}

// ---------------------------------------------------------------------------
// RPC de la 0010 (escrituras sensibles, SECURITY DEFINER con auditoría)
// ---------------------------------------------------------------------------

async function llamarRpc0010<T>(
  nombre: string,
  parametros: Record<string, unknown>,
  interpretar: (data: unknown) => T
): Promise<Resultado0010<T | null>> {
  return ejecutar0010<T | null>(null, async () => {
    const { data, error } = await cliente().rpc(nombre, parametros);
    if (error) return resultadoError<T | null>(null, error);
    return { ok: true, estado: 'ok', datos: interpretar(data) };
  });
}

function numeroDeRpc(valor: unknown): number {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : 0;
}

function lotesConsumidosDeRpc(valor: unknown): LoteConsumido[] {
  if (!Array.isArray(valor)) return [];
  return valor.map((lote) => {
    const fila = (lote || {}) as Record<string, unknown>;
    return {
      lote_id: String(fila.lote_id || ''),
      lote: String(fila.lote || ''),
      caducidad: fila.caducidad ? String(fila.caducidad) : null,
      cantidad: numeroDeRpc(fila.cantidad)
    };
  });
}

export interface ResultadoFefo {
  producto_id: string;
  cantidad: number;
  lotes: LoteConsumido[];
}

export interface DatosDescuentoFefo {
  productoId: string;
  cantidad: number;
  motivo?: string;
  /** Usuario que hace el descuento (queda en auditoría). */
  actor: string;
}

/**
 * Descuenta inventario por FEFO (primero en caducar, primero en salir).
 * La RPC no toca lotes vencidos/cuarentena y falla sin descontar nada si
 * el stock vigente no alcanza.
 */
export async function descontarFefo(
  datos: DatosDescuentoFefo
): Promise<Resultado0010<ResultadoFefo | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'El producto a descontar', datos.productoId, true);
  validarNumero(errores, 'La cantidad a descontar', datos.cantidad, 'positivo', true);
  validarTexto(errores, 'Quién hace el descuento', datos.actor, true);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return llamarRpc0010<ResultadoFefo>(
    'salud_animal_fefo_descontar',
    {
      p_producto_id: datos.productoId,
      p_cantidad: datos.cantidad,
      p_motivo: datos.motivo?.trim() || null,
      p_actor: datos.actor.trim()
    },
    (data) => {
      const fila = (data || {}) as Record<string, unknown>;
      return {
        producto_id: String(fila.producto_id || datos.productoId),
        cantidad: numeroDeRpc(fila.cantidad ?? datos.cantidad),
        lotes: lotesConsumidosDeRpc(fila.lotes)
      };
    }
  );
}

export interface DatosGenerarAplicaciones {
  ordenId: string;
  /** Hasta cuándo programar tomas (ISO o Date); la RPC respeta fin_en. */
  hasta: string | Date;
  actor: string;
}

/**
 * Genera las tomas pendientes de una orden según su frecuencia (máx. 500
 * por llamada). Idempotente: re-ejecutar no duplica tomas ya programadas.
 */
export async function generarAplicacionesMedicacion(
  datos: DatosGenerarAplicaciones
): Promise<Resultado0010<{ creadas: number } | null>> {
  const hasta =
    datos.hasta instanceof Date ? datos.hasta.toISOString() : datos.hasta;
  const errores: string[] = [];
  validarUuid(errores, 'La orden de medicación', datos.ordenId, true);
  validarFecha(errores, 'La fecha hasta la que programar tomas', hasta, true);
  validarTexto(errores, 'Quién programa las tomas', datos.actor, true);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return llamarRpc0010<{ creadas: number }>(
    'salud_animal_generar_aplicaciones',
    { p_orden_id: datos.ordenId, p_hasta: hasta, p_actor: datos.actor.trim() },
    (data) => ({ creadas: numeroDeRpc(data) })
  );
}

export interface DatosRegistrarAplicacion {
  aplicacionId: string;
  /** Quién aplicó la toma (queda en la aplicación y en auditoría). */
  actor: string;
  /** Si se omite, la cantidad programada o la de la orden. */
  cantidad?: number | null;
  /**
   * Generar cargo POS origen 'hospitalizacion'. Exige cuenta abierta
   * ligada al internamiento; si no hay, la RPC no aplica nada.
   */
  generarCargo?: boolean;
  /** Si se omite: precio del concepto POS o precio_venta del producto. */
  precioUnitario?: number | null;
  notas?: string | null;
}

export interface ResultadoRegistrarAplicacion {
  aplicacion_id: string;
  /** true si ya estaba aplicada: no se descontó ni cobró otra vez. */
  ya_aplicada: boolean;
  cargo_id: string | null;
  lotes: LoteConsumido[];
}

/** Marca una toma como aplicada: FEFO + cargo POS opcional, idempotente. */
export async function registrarAplicacionMedicacion(
  datos: DatosRegistrarAplicacion
): Promise<Resultado0010<ResultadoRegistrarAplicacion | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'La aplicación de medicación', datos.aplicacionId, true);
  validarTexto(errores, 'Quién aplicó la toma', datos.actor, true);
  validarNumero(errores, 'La cantidad aplicada', datos.cantidad, 'positivo', false);
  validarNumero(errores, 'El precio unitario del cargo', datos.precioUnitario, 'noNegativo', false);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return llamarRpc0010<ResultadoRegistrarAplicacion>(
    'salud_animal_registrar_aplicacion',
    {
      p_aplicacion_id: datos.aplicacionId,
      p_actor: datos.actor.trim(),
      p_cantidad: datos.cantidad ?? null,
      p_generar_cargo: Boolean(datos.generarCargo),
      p_precio_unitario: datos.precioUnitario ?? null,
      p_notas: datos.notas ?? null
    },
    (data) => {
      const fila = (data || {}) as Record<string, unknown>;
      return {
        aplicacion_id: String(fila.aplicacion_id || datos.aplicacionId),
        ya_aplicada: Boolean(fila.ya_aplicada),
        cargo_id: fila.cargo_id ? String(fila.cargo_id) : null,
        lotes: lotesConsumidosDeRpc(fila.lotes)
      };
    }
  );
}

export interface DatosAplicarDevolucion {
  devolucionId: string;
  /** Admin/maestro que completa la devolución (queda en auditoría). */
  actor: string;
}

export interface ReingresoDevolucion {
  detalle_id: string;
  descripcion: string;
  cantidad: number;
  lote_id: string | null;
}

export interface ResultadoAplicarDevolucion {
  devolucion_id: string;
  /** true si ya estaba completada: no se movió nada otra vez. */
  ya_completada: boolean;
  total: number;
  reingresos: ReingresoDevolucion[];
}

/**
 * Completa una devolución (solo admin/maestro): reingresa renglones
 * sellados a su lote y, si el reembolso es crédito a cuenta abierta,
 * deja la reversa en el POS. Idempotente.
 */
export async function aplicarDevolucion(
  datos: DatosAplicarDevolucion
): Promise<Resultado0010<ResultadoAplicarDevolucion | null>> {
  const errores: string[] = [];
  validarUuid(errores, 'La devolución', datos.devolucionId, true);
  validarTexto(errores, 'Quién completa la devolución', datos.actor, true);
  if (errores.length > 0) return resultadoValidacion(null, errores);
  return llamarRpc0010<ResultadoAplicarDevolucion>(
    'salud_animal_aplicar_devolucion',
    { p_devolucion_id: datos.devolucionId, p_actor: datos.actor.trim() },
    (data) => {
      const fila = (data || {}) as Record<string, unknown>;
      const reingresos = Array.isArray(fila.reingresos)
        ? fila.reingresos.map((reingreso) => {
            const renglon = (reingreso || {}) as Record<string, unknown>;
            return {
              detalle_id: String(renglon.detalle_id || ''),
              descripcion: String(renglon.descripcion || ''),
              cantidad: numeroDeRpc(renglon.cantidad),
              lote_id: renglon.lote_id ? String(renglon.lote_id) : null
            };
          })
        : [];
      return {
        devolucion_id: String(fila.devolucion_id || datos.devolucionId),
        ya_completada: Boolean(fila.ya_completada),
        total: numeroDeRpc(fila.total),
        reingresos
      };
    }
  );
}

/**
 * ¿La 0010 está instalada y visible para esta sesión? Sonda una tabla:
 * 'ok'/'vacio' = instalada; 'no_instalado' = falta aplicar la migración;
 * 'permiso'/'conexion' = no se pudo saber por sesión o red.
 */
export async function verificarModulos0010(): Promise<
  Resultado0010<{ instalado: boolean }>
> {
  const resultado = await listarInternamientos({ limite: 1 });
  return {
    ok: resultado.ok,
    estado: resultado.estado,
    datos: { instalado: resultado.estado === 'ok' || resultado.estado === 'vacio' },
    mensaje: resultado.mensaje,
    codigo: resultado.codigo,
    detalle: resultado.detalle
  };
}

// ---------------------------------------------------------------------------
// Helpers puros: alertas de caducidad de lotes
// ---------------------------------------------------------------------------

export type NivelCaducidadLote =
  | 'vencido'
  | 'por_vencer'
  | 'vigente'
  | 'sin_caducidad'
  | 'sin_stock'
  | 'inactivo';

export interface AlertaCaducidad {
  lote: LoteInventario;
  nivel: 'vencido' | 'por_vencer';
  /** Días para caducar: negativo si ya venció, 0 si caduca hoy. */
  diasParaCaducar: number;
}

export interface OpcionesCaducidad {
  /** Día de referencia (Date o ISO); por defecto hoy en hora local. */
  hoy?: Date | string;
  /** Avisar cuando falten estos días o menos (defecto 30). */
  diasAviso?: number;
}

const MS_POR_DIA = 24 * 60 * 60 * 1000;

/** Día calendario como timestamp UTC, sin que la zona horaria lo mueva. */
function diaCalendarioUtc(fecha: Date | string): number | null {
  if (fecha instanceof Date) {
    if (Number.isNaN(fecha.getTime())) return null;
    return Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  }
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})/.exec((fecha || '').trim());
  if (coincidencia) {
    return Date.UTC(
      Number(coincidencia[1]),
      Number(coincidencia[2]) - 1,
      Number(coincidencia[3])
    );
  }
  const parsed = Date.parse(fecha);
  if (Number.isNaN(parsed)) return null;
  const comoFecha = new Date(parsed);
  return Date.UTC(
    comoFecha.getFullYear(),
    comoFecha.getMonth(),
    comoFecha.getDate()
  );
}

/**
 * Días enteros para que caduque una fecha 'YYYY-MM-DD': 0 = caduca hoy
 * (todavía vigente para FEFO), negativo = ya venció, null = sin fecha
 * válida. Puro si se pasa `hoy`.
 */
export function diasParaCaducar(
  caducidad: string | null | undefined,
  hoy: Date | string = new Date()
): number | null {
  if (!caducidad) return null;
  const diaCaducidad = diaCalendarioUtc(caducidad);
  const diaHoy = diaCalendarioUtc(hoy);
  if (diaCaducidad === null || diaHoy === null) return null;
  return Math.round((diaCaducidad - diaHoy) / MS_POR_DIA);
}

/**
 * Nivel de caducidad de un lote. Solo alertan los activos con stock:
 * un lote agotado o en cuarentena no es alerta de caducidad aunque su
 * fecha ya haya pasado.
 */
export function clasificarCaducidadLote(
  lote: Pick<LoteInventario, 'caducidad' | 'cantidad_actual' | 'estado'>,
  opciones: OpcionesCaducidad = {}
): NivelCaducidadLote {
  if (lote.estado !== 'activo') return 'inactivo';
  if (!(Number(lote.cantidad_actual) > 0)) return 'sin_stock';
  const dias = diasParaCaducar(lote.caducidad, opciones.hoy);
  if (dias === null) return 'sin_caducidad';
  if (dias < 0) return 'vencido';
  if (dias <= (opciones.diasAviso ?? 30)) return 'por_vencer';
  return 'vigente';
}

/**
 * Alertas de caducidad ordenadas para atender: primero los vencidos
 * (el que venció hace más, primero) y luego los por vencer más cercanos.
 */
export function alertasCaducidad(
  lotes: LoteInventario[],
  opciones: OpcionesCaducidad = {}
): AlertaCaducidad[] {
  const alertas: AlertaCaducidad[] = [];
  for (const lote of lotes || []) {
    const nivel = clasificarCaducidadLote(lote, opciones);
    if (nivel !== 'vencido' && nivel !== 'por_vencer') continue;
    const dias = diasParaCaducar(lote.caducidad, opciones.hoy);
    if (dias === null) continue;
    alertas.push({ lote, nivel, diasParaCaducar: dias });
  }
  return alertas.sort((a, b) => a.diasParaCaducar - b.diasParaCaducar);
}

export interface ResumenCaducidad {
  vencidos: number;
  porVencer: number;
  vigentes: number;
  sinCaducidad: number;
  /** Activos con stock: la base sobre la que cuentan los demás números. */
  totalActivosConStock: number;
}

/** Conteos de caducidad sobre lotes activos con stock (puro). */
export function resumenCaducidad(
  lotes: LoteInventario[],
  opciones: OpcionesCaducidad = {}
): ResumenCaducidad {
  const resumen: ResumenCaducidad = {
    vencidos: 0,
    porVencer: 0,
    vigentes: 0,
    sinCaducidad: 0,
    totalActivosConStock: 0
  };
  for (const lote of lotes || []) {
    const nivel = clasificarCaducidadLote(lote, opciones);
    if (nivel === 'inactivo' || nivel === 'sin_stock') continue;
    resumen.totalActivosConStock += 1;
    if (nivel === 'vencido') resumen.vencidos += 1;
    else if (nivel === 'por_vencer') resumen.porVencer += 1;
    else if (nivel === 'vigente') resumen.vigentes += 1;
    else resumen.sinCaducidad += 1;
  }
  return resumen;
}

// ---------------------------------------------------------------------------
// Helpers puros: bandera de laboratorio por rango de referencia
// ---------------------------------------------------------------------------

export interface RangoReferenciaLaboratorio {
  /** Límite inferior inclusive, si el rango lo trae. */
  minimo: number | null;
  /** Límite superior inclusive, si el rango lo trae. */
  maximo: number | null;
}

const NUMERO_LAB = '-?\\d+(?:[.,]\\d+)?';

function numeroLaboratorio(texto: string): number {
  return Number(texto.replace(',', '.'));
}

/**
 * Lee un rango de referencia escrito a mano: "10 - 20", "10 a 20",
 * "10–20", "10 hasta 20", "< 5", "<= 5", "> 10", ">= 10" (con unidad
 * detrás no estorba). Devuelve null si no se entiende: sin rango no se
 * inventa bandera. Puro.
 */
export function parsearRangoReferenciaLaboratorio(
  rango: string | null | undefined
): RangoReferenciaLaboratorio | null {
  const texto = (rango || '').trim();
  if (!texto) return null;

  const unLado = new RegExp(`^(<=|<|>=|>|≤|≥)\\s*(${NUMERO_LAB})`).exec(texto);
  if (unLado) {
    const limite = numeroLaboratorio(unLado[2]);
    if (!Number.isFinite(limite)) return null;
    return unLado[1].startsWith('<') || unLado[1] === '≤'
      ? { minimo: null, maximo: limite }
      : { minimo: limite, maximo: null };
  }

  const dosLados = new RegExp(
    `^(${NUMERO_LAB})\\s*(?:-|–|—|a|hasta)\\s*(${NUMERO_LAB})`,
    'i'
  ).exec(texto);
  if (dosLados) {
    const minimo = numeroLaboratorio(dosLados[1]);
    const maximo = numeroLaboratorio(dosLados[2]);
    if (!Number.isFinite(minimo) || !Number.isFinite(maximo) || minimo > maximo) {
      return null;
    }
    return { minimo, maximo };
  }
  return null;
}

/**
 * Valor numérico de un resultado capturado como texto: "12.5", "12,5",
 * " 12.5 mg/dL " → 12.5. Cualitativos ("Negativo", "Positivo +") y
 * comparaciones ("<0.5") devuelven null: no son un número exacto y no
 * deben generar bandera automática. Puro.
 */
export function parsearValorNumericoLaboratorio(
  valor: string | number | null | undefined
): number | null {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  const texto = (valor || '').trim();
  const coincidencia = new RegExp(`^(${NUMERO_LAB})(?:\\s|/|$)`).exec(texto);
  if (!coincidencia) return null;
  const numero = numeroLaboratorio(coincidencia[1]);
  return Number.isFinite(numero) ? numero : null;
}

export interface OpcionesBanderaLaboratorio {
  /**
   * Límites críticos explícitos del estudio/laboratorio. Sin ellos nunca
   * se marca 'critico' por cálculo: un umbral crítico inventado por
   * porcentaje sería una decisión clínica que no toca a este código.
   */
  criticoBajo?: number | null;
  criticoAlto?: number | null;
}

/**
 * Bandera por rango: dentro del rango (inclusive) 'normal', debajo
 * 'bajo', encima 'alto'. Sin valor numérico o sin rango entendible,
 * 'sin_bandera'. 'critico' solo con límites críticos explícitos. Puro.
 */
export function banderaLaboratorioPorRango(
  valor: string | number | null | undefined,
  rango: string | RangoReferenciaLaboratorio | null | undefined,
  opciones: OpcionesBanderaLaboratorio = {}
): BanderaLaboratorio {
  const numero = parsearValorNumericoLaboratorio(valor);
  if (numero === null) return 'sin_bandera';
  if (
    opciones.criticoBajo !== undefined &&
    opciones.criticoBajo !== null &&
    numero <= opciones.criticoBajo
  ) {
    return 'critico';
  }
  if (
    opciones.criticoAlto !== undefined &&
    opciones.criticoAlto !== null &&
    numero >= opciones.criticoAlto
  ) {
    return 'critico';
  }
  const limites =
    typeof rango === 'string' || rango === null || rango === undefined
      ? parsearRangoReferenciaLaboratorio(rango)
      : rango;
  if (!limites || (limites.minimo === null && limites.maximo === null)) {
    return 'sin_bandera';
  }
  if (limites.minimo !== null && numero < limites.minimo) return 'bajo';
  if (limites.maximo !== null && numero > limites.maximo) return 'alto';
  return 'normal';
}

export interface ResumenBanderasLaboratorio {
  normal: number;
  alto: number;
  bajo: number;
  critico: number;
  sinBandera: number;
  /** alto + bajo + critico. */
  anormales: number;
  hayCriticos: boolean;
}

/** Conteos de banderas de un conjunto de resultados (puro). */
export function resumenBanderasLaboratorio(
  resultados: Array<Pick<LaboratorioResultado, 'bandera'>>
): ResumenBanderasLaboratorio {
  const resumen: ResumenBanderasLaboratorio = {
    normal: 0,
    alto: 0,
    bajo: 0,
    critico: 0,
    sinBandera: 0,
    anormales: 0,
    hayCriticos: false
  };
  for (const resultado of resultados || []) {
    if (resultado.bandera === 'normal') resumen.normal += 1;
    else if (resultado.bandera === 'alto') resumen.alto += 1;
    else if (resultado.bandera === 'bajo') resumen.bajo += 1;
    else if (resultado.bandera === 'critico') resumen.critico += 1;
    else resumen.sinBandera += 1;
  }
  resumen.anormales = resumen.alto + resumen.bajo + resumen.critico;
  resumen.hayCriticos = resumen.critico > 0;
  return resumen;
}

// ---------------------------------------------------------------------------
// Helpers puros: evolución del internamiento
// ---------------------------------------------------------------------------

export type TipoHitoEvolucion =
  | 'ingreso'
  | 'orden_medicacion'
  | 'aplicacion_programada'
  | 'aplicacion_aplicada'
  | 'aplicacion_omitida'
  | 'aplicacion_rechazada'
  | 'laboratorio_solicitado'
  | 'laboratorio_resultados'
  | 'alta';

export interface HitoEvolucion {
  /** ISO del momento del hito. */
  fecha: string;
  tipo: TipoHitoEvolucion;
  descripcion: string;
  referenciaId: string;
}

export interface DatosEvolucionInternamiento {
  internamiento: Internamiento;
  ordenes?: OrdenMedicacion[];
  aplicaciones?: AplicacionMedicacion[];
  laboratorioOrdenes?: LaboratorioOrden[];
}

function hitosDeEvolucion(datos: DatosEvolucionInternamiento): HitoEvolucion[] {
  const { internamiento } = datos;
  const hitos: HitoEvolucion[] = [
    {
      fecha: internamiento.ingreso_en,
      tipo: 'ingreso',
      descripcion: `Ingreso${internamiento.jaula ? ` en jaula ${internamiento.jaula}` : ''}: ${internamiento.motivo}`,
      referenciaId: internamiento.id
    }
  ];
  const medicamentoPorOrden = new Map<string, string>();
  for (const orden of datos.ordenes || []) {
    medicamentoPorOrden.set(orden.id, orden.medicamento);
    hitos.push({
      fecha: orden.inicio_en,
      tipo: 'orden_medicacion',
      descripcion: `Orden de medicación: ${orden.medicamento}${orden.dosis ? ` (${orden.dosis})` : ''}${orden.frecuencia_horas ? ` cada ${orden.frecuencia_horas} h` : ''}`,
      referenciaId: orden.id
    });
  }
  for (const aplicacion of datos.aplicaciones || []) {
    const medicamento = medicamentoPorOrden.get(aplicacion.orden_id) || 'medicación';
    if (aplicacion.estado === 'aplicada') {
      hitos.push({
        fecha: aplicacion.aplicada_en || aplicacion.programada_para,
        tipo: 'aplicacion_aplicada',
        descripcion: `Aplicada: ${medicamento}${aplicacion.aplicada_por ? ` por ${aplicacion.aplicada_por}` : ''}`,
        referenciaId: aplicacion.id
      });
    } else if (aplicacion.estado === 'omitida' || aplicacion.estado === 'rechazada') {
      hitos.push({
        fecha: aplicacion.programada_para,
        tipo:
          aplicacion.estado === 'omitida'
            ? 'aplicacion_omitida'
            : 'aplicacion_rechazada',
        descripcion: `${aplicacion.estado === 'omitida' ? 'Omitida' : 'Rechazada'}: ${medicamento}`,
        referenciaId: aplicacion.id
      });
    } else {
      hitos.push({
        fecha: aplicacion.programada_para,
        tipo: 'aplicacion_programada',
        descripcion: `Programada: ${medicamento}`,
        referenciaId: aplicacion.id
      });
    }
  }
  for (const ordenLab of datos.laboratorioOrdenes || []) {
    hitos.push({
      fecha: ordenLab.solicitada_en,
      tipo: 'laboratorio_solicitado',
      descripcion: `Laboratorio solicitado: ${ordenLab.estudio}`,
      referenciaId: ordenLab.id
    });
    if (ordenLab.resultados_en) {
      hitos.push({
        fecha: ordenLab.resultados_en,
        tipo: 'laboratorio_resultados',
        descripcion: `Resultados de laboratorio: ${ordenLab.estudio}`,
        referenciaId: ordenLab.id
      });
    }
  }
  if (internamiento.alta_en) {
    const etiqueta =
      internamiento.estado === 'alta'
        ? 'Alta'
        : internamiento.estado === 'fallecido'
          ? 'Fallecimiento'
          : internamiento.estado === 'trasladado'
            ? 'Traslado'
            : internamiento.estado === 'cancelado'
              ? 'Internamiento cancelado'
              : 'Cierre del internamiento';
    hitos.push({
      fecha: internamiento.alta_en,
      tipo: 'alta',
      descripcion: etiqueta,
      referenciaId: internamiento.id
    });
  }
  return hitos
    .filter((hito) => !Number.isNaN(Date.parse(hito.fecha)))
    .sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
}

/**
 * Línea de tiempo de la evolución: ingreso, órdenes, tomas, laboratorio
 * y alta, ordenados por fecha. Solo usa lo que se le pasa; no inventa
 * hitos de datos que no vengan. Puro.
 */
export function lineaDeTiempoEvolucion(
  datos: DatosEvolucionInternamiento
): HitoEvolucion[] {
  return hitosDeEvolucion(datos);
}

/** Tomas pendientes cuya hora ya pasó (puro si se pasa `ahora`). */
export function aplicacionesVencidas(
  aplicaciones: AplicacionMedicacion[],
  ahora: Date | string = new Date()
): AplicacionMedicacion[] {
  const momento = ahora instanceof Date ? ahora.getTime() : Date.parse(ahora);
  return (aplicaciones || [])
    .filter(
      (aplicacion) =>
        aplicacion.estado === 'pendiente' &&
        Date.parse(aplicacion.programada_para) < momento
    )
    .sort(
      (a, b) => Date.parse(a.programada_para) - Date.parse(b.programada_para)
    );
}

/** Próxima toma pendiente (la vencida más antigua cuenta primero). Puro. */
export function proximaAplicacion(
  aplicaciones: AplicacionMedicacion[]
): AplicacionMedicacion | null {
  const pendientes = (aplicaciones || [])
    .filter((aplicacion) => aplicacion.estado === 'pendiente')
    .sort(
      (a, b) => Date.parse(a.programada_para) - Date.parse(b.programada_para)
    );
  return pendientes[0] || null;
}

export interface AdherenciaMedicacion {
  aplicadas: number;
  omitidas: number;
  rechazadas: number;
  pendientes: number;
  /** aplicadas / (aplicadas+omitidas+rechazadas); null si nada se resolvió. */
  porcentajeAplicadas: number | null;
}

/** Cumplimiento del plan de medicación sobre tomas ya resueltas. Puro. */
export function adherenciaMedicacion(
  aplicaciones: AplicacionMedicacion[]
): AdherenciaMedicacion {
  const conteo = { aplicadas: 0, omitidas: 0, rechazadas: 0, pendientes: 0 };
  for (const aplicacion of aplicaciones || []) {
    if (aplicacion.estado === 'aplicada') conteo.aplicadas += 1;
    else if (aplicacion.estado === 'omitida') conteo.omitidas += 1;
    else if (aplicacion.estado === 'rechazada') conteo.rechazadas += 1;
    else conteo.pendientes += 1;
  }
  const resueltas = conteo.aplicadas + conteo.omitidas + conteo.rechazadas;
  return {
    ...conteo,
    porcentajeAplicadas:
      resueltas === 0
        ? null
        : Math.round((conteo.aplicadas / resueltas) * 1000) / 10
  };
}

export interface EvolucionInternamiento {
  estado: EstadoInternamiento;
  /** Horas desde el ingreso hasta el alta o hasta `ahora` (1 decimal). */
  horasInternado: number;
  /** Días calendario tocados por el internamiento (ingreso = día 1). */
  diasInternado: number;
  ordenesActivas: number;
  aplicaciones: AdherenciaMedicacion & {
    total: number;
    vencidas: number;
    proxima: AplicacionMedicacion | null;
  };
  laboratorio: {
    total: number;
    pendientes: number;
    resultadosListos: number;
  };
  hitos: HitoEvolucion[];
}

/**
 * Resumen de evolución de un internamiento: tiempo internado, plan de
 * medicación (cumplimiento, vencidas, próxima toma), laboratorio y la
 * línea de tiempo completa. Puro si se pasa `ahora`.
 */
export function evolucionInternamiento(
  datos: DatosEvolucionInternamiento,
  ahora: Date | string = new Date()
): EvolucionInternamiento {
  const { internamiento } = datos;
  const aplicaciones = datos.aplicaciones || [];
  const laboratorioOrdenes = datos.laboratorioOrdenes || [];
  const ingreso = Date.parse(internamiento.ingreso_en);
  const cierre = internamiento.alta_en
    ? Date.parse(internamiento.alta_en)
    : ahora instanceof Date
      ? ahora.getTime()
      : Date.parse(ahora);
  const horas =
    Number.isNaN(ingreso) || Number.isNaN(cierre)
      ? 0
      : Math.max(0, Math.round(((cierre - ingreso) / 3600000) * 10) / 10);
  const diaIngreso = diaCalendarioUtc(internamiento.ingreso_en);
  const diaCierre = diaCalendarioUtc(
    internamiento.alta_en || (ahora instanceof Date ? ahora : ahora)
  );
  const dias =
    diaIngreso === null || diaCierre === null
      ? 1
      : Math.max(1, Math.round((diaCierre - diaIngreso) / MS_POR_DIA) + 1);
  return {
    estado: internamiento.estado,
    horasInternado: horas,
    diasInternado: dias,
    ordenesActivas: (datos.ordenes || []).filter(
      (orden) => orden.estado === 'activa'
    ).length,
    aplicaciones: {
      ...adherenciaMedicacion(aplicaciones),
      total: aplicaciones.length,
      vencidas: aplicacionesVencidas(aplicaciones, ahora).length,
      proxima: proximaAplicacion(aplicaciones)
    },
    laboratorio: {
      total: laboratorioOrdenes.length,
      pendientes: laboratorioOrdenes.filter((orden) =>
        ['solicitada', 'muestra_tomada', 'en_proceso'].includes(orden.estado)
      ).length,
      resultadosListos: laboratorioOrdenes.filter((orden) =>
        ['resultados_listos', 'entregada'].includes(orden.estado)
      ).length
    },
    hitos: hitosDeEvolucion(datos)
  };
}
