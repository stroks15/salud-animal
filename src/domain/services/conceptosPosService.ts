// ============================================================================
// Conceptos y precios (solo Administrador) — administración rápida del
// catálogo que cobra Caja: agregar servicios de la clínica con precio,
// modificar conceptos/precios y desactivar/reactivar.
//
// Tabla salud_animal_pos_conceptos (migración 0005, ya aplicada en
// nextli). RLS: leer = authenticated; escribir = solo admin/master
// (salud_animal_pos_es_admin()). La interfaz además oculta la vista a
// quien no es Administrador, pero la enforcement real es la RLS.
//
// SINCRONIZACIÓN EN AMBOS SENTIDOS (el hueco que esto cierra):
// - Caja cobra con precios del catálogo React (catalogo_servicios /
//   productos) y enlaza el cargo al concepto 'pos-concepto-<uuid>'.
//   Antes, un servicio creado en Inventario no tenía su concepto y el
//   cargo fallaba por FK; y cambiar un precio en un lado no se veía en
//   el otro.
// - Desde Conceptos y precios: crear un concepto crea también su fila
//   en catalogo_servicios (o en productos si es medicamento) y enlaza
//   servicio_id/producto_id con id 'pos-concepto-<uuid>', igual que la
//   semilla de la 0005. Editar precio/nombre/activo actualiza la fila
//   enlazada del catálogo.
// - Desde Inventario: al crear/editar un servicio o un producto de
//   Medicamentos, App llama a sincronizarConceptoDesdeServicio/Producto
//   para hacer upsert de su concepto. La sincronización NO pisa la
//   categoría ni requiere_receta que el admin haya ajustado en
//   Conceptos y precios: solo actualiza nombre, precio, activo y el
//   enlace. Borrar en Inventario desactiva el concepto (nunca se borra:
//   los cargos históricos lo referencian).
// - productos no tiene columna activo en la base real: desactivar un
//   medicamento apaga su concepto (deja de ofrecerse como concepto POS)
//   pero el producto sigue visible en Inventario; su precio sí se
//   sincroniza (precio_venta).
//
// MODO LOCAL: sin sesión de Supabase Auth no se escribe NADA en
// Supabase (mismo patrón que Caja): las funciones devuelven
// modoLocal=true con un aviso claro para la interfaz.
// ============================================================================

import { supabase, isSupabaseConfigured } from '../supabaseClient';
import type { PosCategoriaConcepto, PosConcepto } from '../posTypes';
import type { Product, ServiceCatalogItem } from '../types';
import { esUuidValido, haySesionAuthPos } from './posSupabase';
import { isMasterUsername } from './rbacService';

// ---------------------------------------------------------------------------
// Lógica pura (probable sin Supabase)
// ---------------------------------------------------------------------------

export const CATEGORIAS_CONCEPTO: Array<{
  id: PosCategoriaConcepto;
  etiqueta: string;
}> = [
  { id: 'consulta', etiqueta: 'Consulta' },
  { id: 'estudio', etiqueta: 'Estudio' },
  { id: 'analisis', etiqueta: 'Análisis' },
  { id: 'servicio', etiqueta: 'Servicio' },
  { id: 'medicamento', etiqueta: 'Medicamento' },
  { id: 'otro', etiqueta: 'Otro' }
];

export function etiquetaCategoriaConcepto(categoria: PosCategoriaConcepto): string {
  return CATEGORIAS_CONCEPTO.find((c) => c.id === categoria)?.etiqueta || 'Otro';
}

export function esCategoriaConceptoValida(valor: unknown): valor is PosCategoriaConcepto {
  return CATEGORIAS_CONCEPTO.some((c) => c.id === valor);
}

export interface DatosConcepto {
  nombre: string;
  categoria: PosCategoriaConcepto;
  precioMxn: number;
  requiereReceta?: boolean;
}

export interface ValidacionConcepto {
  ok: boolean;
  errores: string[];
}

/** Validación de alta/edición: nombre no vacío, categoría válida, precio >= 0. */
export function validarDatosConcepto(datos: Partial<DatosConcepto>): ValidacionConcepto {
  const errores: string[] = [];
  if (!datos.nombre || !datos.nombre.trim()) {
    errores.push('El nombre del concepto no puede estar vacío.');
  }
  if (!esCategoriaConceptoValida(datos.categoria)) {
    errores.push('La categoría no es válida.');
  }
  if (
    datos.precioMxn === undefined ||
    datos.precioMxn === null ||
    Number.isNaN(Number(datos.precioMxn)) ||
    Number(datos.precioMxn) < 0
  ) {
    errores.push('El precio debe ser un número mayor o igual a $0.');
  }
  return { ok: errores.length === 0, errores };
}

/**
 * Categoría inferida del nombre, con las MISMAS reglas de la semilla de
 * la migración 0005 (catalogo_servicios no tiene categoría).
 */
export function inferirCategoriaConceptoDesdeNombre(
  nombre: string
): PosCategoriaConcepto {
  const n = (nombre || '').toLowerCase();
  if (n.includes('consulta')) return 'consulta';
  if (
    n.includes('análisis') ||
    n.includes('analisis') ||
    n.includes('laboratorio') ||
    n.includes('hemograma')
  ) {
    return 'analisis';
  }
  if (
    n.includes('radiograf') ||
    n.includes('ultrasonido') ||
    n.includes('ecograf') ||
    n.includes('estudio')
  ) {
    return 'estudio';
  }
  return 'servicio';
}

/** ¿La categoría del producto es de medicamentos? (regla de la semilla 0005) */
export function esCategoriaDeMedicamento(categoriaProducto: string | undefined | null): boolean {
  return ['medicamentos', 'medicamento', 'farmacia'].includes(
    (categoriaProducto || '').trim().toLowerCase()
  );
}

/** Id del concepto enlazado a una fila del catálogo: 'pos-concepto-<uuid>'
 *  (49 caracteres, cabe en varchar(50); igual que la semilla de la 0005). */
export function idConceptoDeCatalogo(uuid: string): string {
  return `pos-concepto-${uuid.trim()}`;
}

/** Código del concepto de un servicio del catálogo (igual que la semilla). */
export function codigoConceptoDeServicio(uuid: string): string {
  return `SRV-${uuid.trim().toUpperCase()}`;
}

/** Código del concepto de un producto del catálogo (igual que la semilla). */
export function codigoConceptoDeProducto(uuid: string): string {
  return `PROD-${uuid.trim().toUpperCase()}`;
}

/** Slug legible para ids/códigos manuales: minúsculas, sin acentos. */
export function slugConcepto(nombre: string): string {
  return (nombre || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Identidad de un concepto manual (sin fila de catálogo): id legible
 * único 'pos-concepto-<slug>-<sufijo>' de máximo 50 caracteres y código
 * en mayúsculas. El sufijo lo aporta quien llama (p. ej. Date.now() en
 * base 36) para que la función sea pura y probable.
 */
export function generarIdentidadConceptoManual(
  nombre: string,
  sufijo: string
): { id: string; codigo: string } {
  const slug = slugConcepto(nombre) || 'concepto';
  const sufijoLimpio = slugConcepto(sufijo) || 'manual';
  const prefijo = 'pos-concepto-';
  const maxSlug = 50 - prefijo.length - sufijoLimpio.length - 1;
  const slugCorto = slug.slice(0, Math.max(1, maxSlug)).replace(/-+$/g, '') || 'concepto';
  return {
    id: `${prefijo}${slugCorto}-${sufijoLimpio}`,
    codigo: `${slugCorto.toUpperCase()}-${sufijoLimpio.toUpperCase()}`
  };
}

/**
 * Precio escrito a mano en la edición rápida: acepta "350", "350.50",
 * "$350", "1,200" y "1,200.50". Devuelve null si no es un precio válido
 * (>= 0). Redondea a centavos.
 */
export function parsearPrecioRapido(texto: string): number | null {
  const limpio = (texto || '').trim().replace(/^\$/, '').replace(/,/g, '').trim();
  if (!limpio || !/^\d+(\.\d{1,2})?$/.test(limpio)) return null;
  const valor = Number(limpio);
  if (Number.isNaN(valor) || valor < 0) return null;
  return Math.round(valor * 100) / 100;
}

/** Buscador + filtro por categoría de la vista (activos e inactivos). */
export function filtrarConceptosPos(
  conceptos: PosConcepto[],
  busqueda: string,
  categoria: PosCategoriaConcepto | 'todas'
): PosConcepto[] {
  const q = slugConcepto(busqueda || '');
  return conceptos.filter((c) => {
    if (categoria !== 'todas' && c.categoria !== categoria) return false;
    if (!q) return true;
    return (
      slugConcepto(c.nombre).includes(q) ||
      slugConcepto(c.codigo).includes(q) ||
      slugConcepto(etiquetaCategoriaConcepto(c.categoria)).includes(q)
    );
  });
}

/**
 * ¿Puede administrar conceptos y precios? Solo Administrador (incluida
 * la cuenta maestra Dexterh4ck, P1). La RLS de la base es la
 * enforcement real; esto solo decide si la vista se muestra.
 */
export function puedeAdministrarConceptos(
  rol: string | undefined | null,
  username?: string | null
): boolean {
  return rol === 'Administrador' || isMasterUsername(username);
}

// --- Filas para salud_animal_pos_conceptos --------------------------------

export interface FilaConceptoPos {
  id: string;
  codigo: string;
  nombre: string;
  categoria: PosCategoriaConcepto;
  precio_mxn: number;
  requiere_receta: boolean;
  servicio_id: string | null;
  producto_id: string | null;
  activo: boolean;
  creado_por: string | null;
}

export interface ServicioCatalogoSincronizable {
  /** uuid real de salud_animal_catalogo_servicios. */
  id: string;
  nombre: string;
  precio: number;
  activo: boolean;
}

export interface ProductoCatalogoSincronizable {
  /** uuid real de salud_animal_productos. */
  id: string;
  nombre: string;
  categoria: string;
  precio: number;
}

/** Fila de concepto NUEVO enlazado a un servicio (igual que la semilla). */
export function construirFilaConceptoDesdeServicio(
  servicio: ServicioCatalogoSincronizable,
  creadoPor?: string
): FilaConceptoPos {
  return {
    id: idConceptoDeCatalogo(servicio.id),
    codigo: codigoConceptoDeServicio(servicio.id),
    nombre: servicio.nombre.trim(),
    categoria: inferirCategoriaConceptoDesdeNombre(servicio.nombre),
    precio_mxn: Math.max(0, Number(servicio.precio) || 0),
    requiere_receta: false,
    servicio_id: servicio.id.trim(),
    producto_id: null,
    activo: servicio.activo !== false,
    creado_por: creadoPor || null
  };
}

/** Fila de concepto NUEVO enlazado a un producto de Medicamentos, o null
 *  si el producto no es medicamento (no lleva concepto POS). */
export function construirFilaConceptoDesdeProducto(
  producto: ProductoCatalogoSincronizable,
  creadoPor?: string
): FilaConceptoPos | null {
  if (!esCategoriaDeMedicamento(producto.categoria)) return null;
  return {
    id: idConceptoDeCatalogo(producto.id),
    codigo: codigoConceptoDeProducto(producto.id),
    nombre: producto.nombre.trim(),
    categoria: 'medicamento',
    precio_mxn: Math.max(0, Number(producto.precio) || 0),
    requiere_receta: true,
    servicio_id: null,
    producto_id: producto.id.trim(),
    activo: true,
    creado_por: creadoPor || null
  };
}

export interface ActualizacionConceptoDesdeCatalogo {
  nombre: string;
  precio_mxn: number;
  activo: boolean;
  servicio_id?: string;
  producto_id?: string;
}

/**
 * Plan de sincronización catálogo → concepto: si el concepto no existe
 * se inserta la fila completa; si ya existe se actualizan SOLO nombre,
 * precio, activo y el enlace, conservando la categoría, requiere_receta
 * y el código que el administrador haya ajustado en Conceptos y precios.
 */
export function planSincronizacionConcepto(
  existente: PosConcepto | null,
  filaNueva: FilaConceptoPos
): { accion: 'insertar'; fila: FilaConceptoPos } | {
  accion: 'actualizar';
  id: string;
  cambios: ActualizacionConceptoDesdeCatalogo;
} {
  if (!existente) return { accion: 'insertar', fila: filaNueva };
  const cambios: ActualizacionConceptoDesdeCatalogo = {
    nombre: filaNueva.nombre,
    precio_mxn: filaNueva.precio_mxn,
    activo: filaNueva.activo
  };
  if (filaNueva.servicio_id) cambios.servicio_id = filaNueva.servicio_id;
  if (filaNueva.producto_id) cambios.producto_id = filaNueva.producto_id;
  return { accion: 'actualizar', id: existente.id, cambios };
}

// ---------------------------------------------------------------------------
// Persistencia en Supabase (nunca lanza; modo local sin sesión Auth)
// ---------------------------------------------------------------------------

export interface ResultadoConcepto {
  success: boolean;
  error?: string;
  /** true = no se escribió en Supabase por falta de sesión/configuración. */
  modoLocal?: boolean;
  concepto?: PosConcepto;
  /** Fila creada/actualizada en catalogo_servicios, para el estado de App. */
  servicioCatalogo?: ServiceCatalogItem;
  /** Fila creada/actualizada en productos, para el estado de App. */
  producto?: Product;
}

const AVISO_MODO_LOCAL =
  'Modo local: entra con una sesión real de administrador para guardar conceptos y precios en la base de datos.';

function resultadoModoLocal(): ResultadoConcepto {
  return { success: false, modoLocal: true, error: AVISO_MODO_LOCAL };
}

function filaAConcepto(r: Record<string, unknown>): PosConcepto {
  return {
    id: String(r.id),
    codigo: String(r.codigo || ''),
    nombre: String(r.nombre || ''),
    categoria: esCategoriaConceptoValida(r.categoria) ? r.categoria : 'otro',
    precioMxn: Number(r.precio_mxn || 0),
    requiereReceta: Boolean(r.requiere_receta),
    servicioId: r.servicio_id ? String(r.servicio_id) : undefined,
    productoId: r.producto_id ? String(r.producto_id) : undefined,
    activo: Boolean(r.activo)
  };
}

async function sesionLista(): Promise<boolean> {
  return isSupabaseConfigured && (await haySesionAuthPos());
}

/** TODOS los conceptos (activos e inactivos) para la vista del admin. */
export async function listarConceptosPosAdmin(): Promise<{
  conceptos: PosConcepto[];
  modoLocal: boolean;
  error?: string;
}> {
  if (!(await sesionLista())) {
    return { conceptos: [], modoLocal: true, error: AVISO_MODO_LOCAL };
  }
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_conceptos')
      .select('*')
      .order('categoria')
      .order('nombre');
    if (error) return { conceptos: [], modoLocal: false, error: error.message };
    return {
      conceptos: (data as Array<Record<string, unknown>>).map(filaAConcepto),
      modoLocal: false
    };
  } catch (err) {
    return {
      conceptos: [],
      modoLocal: false,
      error: err instanceof Error ? err.message : 'Error desconocido'
    };
  }
}

/**
 * Crea un concepto/servicio nuevo desde la página. Si no es
 * medicamento, crea primero la fila en catalogo_servicios y enlaza
 * servicio_id (así aparece en Inventario y Caja cobra ese precio); si
 * es medicamento, crea la fila en productos (categoría Medicamentos,
 * stock 0) y enlaza producto_id. El concepto nace como
 * 'pos-concepto-<uuid>', igual que la semilla de la 0005. Si el
 * concepto falla después de crear la fila de catálogo, se intenta
 * revertir esa fila para no dejarla huérfana.
 */
export async function crearConceptoPos(
  datos: DatosConcepto,
  creadoPor?: string
): Promise<ResultadoConcepto> {
  const validacion = validarDatosConcepto(datos);
  if (!validacion.ok) {
    return { success: false, error: validacion.errores.join(' ') };
  }
  if (!(await sesionLista())) return resultadoModoLocal();

  const nombre = datos.nombre.trim();
  const precio = Math.round(Number(datos.precioMxn) * 100) / 100;
  const esMedicamento = datos.categoria === 'medicamento';

  try {
    let servicioCatalogo: ServiceCatalogItem | undefined;
    let producto: Product | undefined;
    let fila: FilaConceptoPos;

    if (esMedicamento) {
      const { data, error } = await supabase
        .from('salud_animal_productos')
        .insert({
          nombre,
          categoria: 'Medicamentos',
          precio_venta: precio,
          stock: 0,
          stock_minimo: 0
        })
        .select('id')
        .single();
      if (error || !data?.id) {
        return { success: false, error: error?.message || 'No se pudo crear el producto.' };
      }
      const uuid = String(data.id);
      producto = {
        id: uuid,
        sku: '',
        name: nombre,
        category: 'Medicamentos',
        currentStock: 0,
        minStock: 0,
        price: precio
      };
      fila = {
        ...construirFilaConceptoDesdeProducto(
          { id: uuid, nombre, categoria: 'Medicamentos', precio },
          creadoPor
        )!,
        categoria: 'medicamento',
        requiere_receta: datos.requiereReceta !== false
      };
    } else {
      const { data, error } = await supabase
        .from('salud_animal_catalogo_servicios')
        .insert({ nombre, descripcion: null, precio, activo: true })
        .select('id')
        .single();
      if (error || !data?.id) {
        return { success: false, error: error?.message || 'No se pudo crear el servicio.' };
      }
      const uuid = String(data.id);
      servicioCatalogo = {
        id: uuid,
        category: 'clinica',
        name: nombre,
        description: '',
        quantity: 1,
        isActive: true,
        price: precio,
        priceLastUpdated: new Date().toISOString().substring(0, 10)
      };
      fila = {
        ...construirFilaConceptoDesdeServicio(
          { id: uuid, nombre, precio, activo: true },
          creadoPor
        ),
        // La categoría que eligió el admin manda sobre la inferida.
        categoria: datos.categoria,
        requiere_receta: Boolean(datos.requiereReceta)
      };
    }

    const { data: creado, error: errorConcepto } = await supabase
      .from('salud_animal_pos_conceptos')
      .insert(fila)
      .select('*')
      .single();
    if (errorConcepto || !creado) {
      // Revertir la fila de catálogo recién creada para no dejarla huérfana.
      if (servicioCatalogo) {
        await supabase
          .from('salud_animal_catalogo_servicios')
          .delete()
          .eq('id', servicioCatalogo.id);
      }
      if (producto) {
        await supabase.from('salud_animal_productos').delete().eq('id', producto.id);
      }
      return {
        success: false,
        error: errorConcepto?.message || 'No se pudo crear el concepto.'
      };
    }

    return {
      success: true,
      concepto: filaAConcepto(creado as Record<string, unknown>),
      servicioCatalogo,
      producto
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error desconocido'
    };
  }
}

export interface CambiosConcepto {
  nombre?: string;
  categoria?: PosCategoriaConcepto;
  precioMxn?: number;
  requiereReceta?: boolean;
  activo?: boolean;
}

/**
 * Edita un concepto (precio rápido, activar/desactivar, nombre,
 * categoría, requiere_receta) y sincroniza la fila enlazada del
 * catálogo: catalogo_servicios (nombre/precio/activo) o productos
 * (nombre/precio_venta; productos no tiene activo en la base real).
 * Devuelve también la fila de catálogo actualizada para el estado de
 * App, de modo que Caja e Inventario vean el cambio sin recargar.
 */
export async function actualizarConceptoPos(
  concepto: PosConcepto,
  cambios: CambiosConcepto
): Promise<ResultadoConcepto> {
  const fusionado: DatosConcepto = {
    nombre: cambios.nombre ?? concepto.nombre,
    categoria: cambios.categoria ?? concepto.categoria,
    precioMxn: cambios.precioMxn ?? concepto.precioMxn,
    requiereReceta: cambios.requiereReceta ?? concepto.requiereReceta
  };
  const validacion = validarDatosConcepto(fusionado);
  if (!validacion.ok) {
    return { success: false, error: validacion.errores.join(' ') };
  }
  if (!(await sesionLista())) return resultadoModoLocal();

  const precio = Math.round(Number(fusionado.precioMxn) * 100) / 100;
  const activo = cambios.activo ?? concepto.activo;
  const payload: Record<string, unknown> = {
    nombre: fusionado.nombre.trim(),
    categoria: fusionado.categoria,
    precio_mxn: precio,
    requiere_receta: Boolean(fusionado.requiereReceta),
    activo,
    updated_at: new Date().toISOString()
  };

  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_conceptos')
      .update(payload)
      .eq('id', concepto.id)
      .select('*')
      .single();
    if (error || !data) {
      return { success: false, error: error?.message || 'No se pudo guardar el concepto.' };
    }
    const actualizado = filaAConcepto(data as Record<string, unknown>);

    // Sincronizar la fila enlazada del catálogo (lo que cobra Caja).
    let servicioCatalogo: ServiceCatalogItem | undefined;
    let producto: Product | undefined;
    if (actualizado.servicioId && esUuidValido(actualizado.servicioId)) {
      const { error: errorServicio } = await supabase
        .from('salud_animal_catalogo_servicios')
        .update({ nombre: actualizado.nombre, precio, activo })
        .eq('id', actualizado.servicioId);
      if (errorServicio) {
        return {
          success: false,
          concepto: actualizado,
          error: `El concepto se guardó, pero no se pudo sincronizar el servicio del catálogo: ${errorServicio.message}`
        };
      }
      servicioCatalogo = {
        id: actualizado.servicioId,
        category: 'clinica',
        name: actualizado.nombre,
        description: '',
        quantity: 1,
        isActive: activo,
        price: precio,
        priceLastUpdated: new Date().toISOString().substring(0, 10)
      };
    }
    if (actualizado.productoId && esUuidValido(actualizado.productoId)) {
      const { error: errorProducto } = await supabase
        .from('salud_animal_productos')
        .update({ nombre: actualizado.nombre, precio_venta: precio })
        .eq('id', actualizado.productoId);
      if (errorProducto) {
        return {
          success: false,
          concepto: actualizado,
          error: `El concepto se guardó, pero no se pudo sincronizar el producto: ${errorProducto.message}`
        };
      }
      producto = {
        id: actualizado.productoId,
        sku: '',
        name: actualizado.nombre,
        category: 'Medicamentos',
        currentStock: 0,
        minStock: 0,
        price: precio
      };
    }

    return { success: true, concepto: actualizado, servicioCatalogo, producto };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error desconocido'
    };
  }
}

// --- Sincronización Inventario → concepto ----------------------------------

async function buscarConceptoPorId(id: string): Promise<PosConcepto | null> {
  const { data, error } = await supabase
    .from('salud_animal_pos_conceptos')
    .select('*')
    .eq('id', id)
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return filaAConcepto(data[0] as Record<string, unknown>);
}

async function aplicarPlanSincronizacion(
  filaNueva: FilaConceptoPos
): Promise<ResultadoConcepto> {
  const existente = await buscarConceptoPorId(filaNueva.id);
  const plan = planSincronizacionConcepto(existente, filaNueva);
  if (plan.accion === 'insertar') {
    const { data, error } = await supabase
      .from('salud_animal_pos_conceptos')
      .insert(plan.fila)
      .select('*')
      .single();
    if (error || !data) {
      return { success: false, error: error?.message || 'No se pudo crear el concepto.' };
    }
    return { success: true, concepto: filaAConcepto(data as Record<string, unknown>) };
  }
  const { data, error } = await supabase
    .from('salud_animal_pos_conceptos')
    .update({ ...plan.cambios, updated_at: new Date().toISOString() })
    .eq('id', plan.id)
    .select('*')
    .single();
  if (error || !data) {
    return { success: false, error: error?.message || 'No se pudo actualizar el concepto.' };
  }
  return { success: true, concepto: filaAConcepto(data as Record<string, unknown>) };
}

/**
 * Upsert del concepto de un servicio del catálogo (alta/edición desde
 * Inventario). Sin sesión Auth o sin uuid real no escribe nada: el
 * servicio queda solo en la sesión, como hasta ahora.
 */
export async function sincronizarConceptoDesdeServicio(
  servicio: ServicioCatalogoSincronizable,
  creadoPor?: string
): Promise<ResultadoConcepto> {
  if (!esUuidValido(servicio.id)) return resultadoModoLocal();
  if (!(await sesionLista())) return resultadoModoLocal();
  try {
    return await aplicarPlanSincronizacion(
      construirFilaConceptoDesdeServicio(servicio, creadoPor)
    );
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error desconocido'
    };
  }
}

/**
 * Upsert del concepto de un producto de Medicamentos (alta/edición
 * desde Inventario). Si el producto dejó de ser medicamento, su
 * concepto se desactiva para que deje de ofrecerse en Caja.
 */
export async function sincronizarConceptoDesdeProducto(
  producto: ProductoCatalogoSincronizable,
  creadoPor?: string
): Promise<ResultadoConcepto> {
  if (!esUuidValido(producto.id)) return resultadoModoLocal();
  if (!(await sesionLista())) return resultadoModoLocal();
  try {
    const fila = construirFilaConceptoDesdeProducto(producto, creadoPor);
    if (!fila) return await desactivarConceptoDeCatalogo(producto.id);
    return await aplicarPlanSincronizacion(fila);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error desconocido'
    };
  }
}

/**
 * Desactiva el concepto enlazado a una fila del catálogo (al borrar el
 * servicio/producto en Inventario). El concepto nunca se borra: los
 * cargos históricos lo referencian.
 */
export async function desactivarConceptoDeCatalogo(
  uuidCatalogo: string
): Promise<ResultadoConcepto> {
  if (!esUuidValido(uuidCatalogo)) return resultadoModoLocal();
  if (!(await sesionLista())) return resultadoModoLocal();
  try {
    const id = idConceptoDeCatalogo(uuidCatalogo);
    const existente = await buscarConceptoPorId(id);
    if (!existente) return { success: true };
    if (!existente.activo) return { success: true, concepto: existente };
    const { data, error } = await supabase
      .from('salud_animal_pos_conceptos')
      .update({ activo: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) {
      return { success: false, error: error?.message || 'No se pudo desactivar el concepto.' };
    }
    return { success: true, concepto: filaAConcepto(data as Record<string, unknown>) };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error desconocido'
    };
  }
}
