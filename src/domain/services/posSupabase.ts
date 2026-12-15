// ============================================================================
// POS y control antifraude — persistencia en Supabase (proyecto "nextli").
// Tablas salud_animal_pos_* de docs/migracion-0005-pos-antifraude-react.sql.
//
// Patrón heredado de supabaseService.ts: cada función devuelve
// { success, error? } y NUNCA lanza; la UI sigue en modo local si la
// base no está configurada o la migración 0005 no está aplicada (aviso
// visible en CajaView). Nada de esto toca las tablas salud_animal_*
// existentes. La consulta clínica se guarda secuencial sobre su uuid
// en supabaseService (guardarConsultaClinicaSecuencial); la antigua vía
// «la consulta más reciente del paciente» se eliminó por la carrera
// que podía sobrescribir la consulta anterior.
//
// ESQUEMA REAL de nextli (volcado 2026-12-09): las tablas
// salud_animal_* preexistentes tienen PK uuid y columnas en español
// (paciente_id, fecha, nombre, precio...). Las tablas POS nuevas tienen
// PK varchar(50) con ids generados aquí ('pos-cuenta-...'), pero toda
// FK hacia una tabla preexistente (patient_id, consulta_id, recibo_id,
// servicio_id, producto_id, proxima_cita_id) es uuid: el frontend debe
// enviar el uuid real de la fila, nunca un id local tipo 'patient-...'
// o 'app-...'. Por eso cada escritura valida los uuid y, si el id es
// local, no intenta escribir: queda el modo local con su aviso.
//
// RLS Y ESCRITURAS: las tablas de cargos, pagos, descuentos,
// movimientos, cortes, retiros y registros de borrado solo tienen
// política SELECT (migración 0005): un INSERT directo lo rechaza la
// RLS. Por eso TODA escritura POS va por RPC SECURITY DEFINER
// (salud_animal_pos_*), nunca por insert/update directo, y no se
// abren políticas de escritura. Faltaban RPC para crear la cuenta,
// agregar un cargo y reversar un cargo, y la RPC de cierre ciego no
// incluía fondo ni retiros: eso lo propone
// docs/migracion-0008-pos-rpc-faltantes.sql (SIN aplicar). Hasta que
// se aplique, esas llamadas devuelven un error claro en español y el
// movimiento queda solo en la sesión (modo local con aviso).
// Sin sesión de Supabase Auth no se intenta ninguna escritura: la RLS
// la rechazaría y la UI ya muestra el aviso de modo local. Las
// lecturas (cuentas abiertas, turno abierto, retiros, cambio
// pendiente) sí están permitidas con sesión authenticated.
// ============================================================================

import { supabase, isSupabaseConfigured } from '../supabaseClient';
import type {
  PosCambioTurno,
  PosCargo,
  PosConcepto,
  PosCuenta,
  PosCorteCaja,
  PosDescuento,
  PosMedicamento,
  PosMovimiento,
  PosPago,
  PosPerfilTrabajador,
  PosRegistroBorrado,
  PosRetiro,
  PosTurnoCaja
} from '../posTypes';

export interface PosSyncResult {
  success: boolean;
  error?: string;
  id?: string;
  /** Folio definitivo generado por la base (secuencia), si se leyó. */
  folio?: string;
  /** Corte tal como quedó guardado en la base (cierre ciego), si se leyó. */
  corte?: PosCorteCaja;
}

// Cliente inyectable para las pruebas del plan de llamadas RPC
// (posSupabase.test.ts): en la app siempre es el cliente real.
type ClientePos = typeof supabase;
let clienteParaPruebas: ClientePos | null = null;
let configuradoParaPruebas: boolean | null = null;

export function establecerClientePosParaPruebas(
  cliente: unknown | null,
  configurado = true
): void {
  clienteParaPruebas = cliente as ClientePos | null;
  configuradoParaPruebas = cliente ? configurado : null;
}

function clientePos(): ClientePos {
  return clienteParaPruebas || supabase;
}

function configuradoPos(): boolean {
  return configuradoParaPruebas ?? isSupabaseConfigured;
}

function noConfigurado(): PosSyncResult {
  return {
    success: false,
    error: 'Supabase no está configurado o la migración 0005 no está aplicada.'
  };
}

function modoLocal(motivo: string): PosSyncResult {
  return { success: false, error: `Modo local: ${motivo}` };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ¿Es un uuid real de una fila de nextli (y no un id local)? */
export function esUuidValido(valor: string | undefined | null): boolean {
  return typeof valor === 'string' && UUID_RE.test(valor.trim());
}

/** uuid real o null: nunca se envía un id local a una FK uuid. */
function uuidONull(valor: string | undefined | null): string | null {
  return esUuidValido(valor) ? String(valor).trim() : null;
}

/**
 * Usuario de la sesión de Supabase Auth, o null si la app trabaja en
 * modo local (login demo/local sin sesión Auth). Sin sesión no se
 * intenta ninguna escritura POS: la RLS de la migración 0005 la
 * rechazaría y la UI ya muestra el aviso de modo local.
 */
async function usuarioConSesion(): Promise<{
  email?: string;
  userMetadata: Record<string, unknown>;
  appMetadata: Record<string, unknown>;
} | null> {
  if (!configuradoPos()) return null;
  try {
    const { data } = await clientePos().auth.getSession();
    const user = data?.session?.user;
    if (!user) return null;
    return {
      email: user.email || undefined,
      userMetadata: (user.user_metadata || {}) as Record<string, unknown>,
      appMetadata: (user.app_metadata || {}) as Record<string, unknown>
    };
  } catch {
    return null;
  }
}

/** ¿Hay sesión de Supabase Auth? Sin sesión, el POS trabaja en modo
 *  local y no se intenta ninguna escritura (ver encabezado). */
export async function haySesionAuthPos(): Promise<boolean> {
  return (await usuarioConSesion()) !== null;
}

/** ¿El error es porque la RPC todavía no existe en la base (falta la
 *  migración 0008)? PostgREST responde PGRST202 y Postgres 42883. */
function esFuncionInexistente(error: { code?: string; message?: string }): boolean {
  const mensaje = error.message || '';
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /could not find the function|function .* does not exist|schema cache/i.test(mensaje)
  );
}

/**
 * Única vía de escritura POS: RPC SECURITY DEFINER con sesión Auth.
 * Nunca lanza; sin sesión devuelve modo local y si la RPC aún no
 * existe en la base (migración 0008 sin aplicar) lo dice en español.
 */
async function llamarRpc(
  nombre: string,
  parametros: Record<string, unknown>
): Promise<{ resultado: PosSyncResult; data?: unknown }> {
  if (!configuradoPos()) return { resultado: noConfigurado() };
  if (!(await usuarioConSesion())) {
    return {
      resultado: modoLocal('sin sesión de Supabase Auth no se escribe en la base de datos.')
    };
  }
  try {
    const { data, error } = await clientePos().rpc(nombre, parametros);
    if (error) {
      if (esFuncionInexistente(error)) {
        return {
          resultado: {
            success: false,
            error:
              `La función ${nombre} todavía no existe en la base de datos: ` +
              'falta aplicar la migración 0008 propuesta (docs/migracion-0008-pos-rpc-faltantes.sql). ' +
              'El movimiento quedó solo en esta sesión.'
          }
        };
      }
      return { resultado: { success: false, error: error.message } };
    }
    return { resultado: { success: true }, data };
  } catch (err) {
    return {
      resultado: {
        success: false,
        error: err instanceof Error ? err.message : 'Error desconocido'
      }
    };
  }
}

// ---------------------------------------------------------------------------
// Catálogo de conceptos y vademécum
// ---------------------------------------------------------------------------

export async function obtenerConceptosPos(): Promise<PosConcepto[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_conceptos')
      .select('*')
      .eq('activo', true)
      .order('nombre');
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      codigo: String(r.codigo || ''),
      nombre: String(r.nombre || ''),
      categoria: (r.categoria as PosConcepto['categoria']) || 'otro',
      precioMxn: Number(r.precio_mxn || 0),
      requiereReceta: Boolean(r.requiere_receta),
      servicioId: r.servicio_id ? String(r.servicio_id) : undefined,
      productoId: r.producto_id ? String(r.producto_id) : undefined,
      activo: Boolean(r.activo)
    }));
  } catch {
    return [];
  }
}

export async function obtenerMedicamentosPos(): Promise<PosMedicamento[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_medicamentos')
      .select('*')
      .eq('activo', true)
      .order('principio_activo');
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      conceptoId: r.concepto_id ? String(r.concepto_id) : undefined,
      nombreComercial: r.nombre_comercial ? String(r.nombre_comercial) : undefined,
      principioActivo: String(r.principio_activo || ''),
      presentacion: r.presentacion ? String(r.presentacion) : undefined,
      concentracion: r.concentracion ? String(r.concentracion) : undefined,
      dosisHabitual: r.dosis_habitual ? String(r.dosis_habitual) : undefined,
      via: r.via ? String(r.via) : undefined,
      requiereReceta: Boolean(r.requiere_receta),
      activo: Boolean(r.activo)
    }));
  } catch {
    return [];
  }
}

export async function obtenerPerfilesTrabajadorPos(): Promise<PosPerfilTrabajador[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_perfiles_trabajador')
      .select('*')
      .eq('activo', true)
      .order('nombre_mostrar');
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      userKey: String(r.user_key),
      nombreMostrar: String(r.nombre_mostrar || ''),
      cedulaProfesional: r.cedula_profesional ? String(r.cedula_profesional) : undefined,
      titulo: String(r.titulo || 'MVZ.'),
      activo: Boolean(r.activo)
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Cuentas, cargos, pagos y descuentos
// ---------------------------------------------------------------------------

/**
 * Crear la cuenta por RPC (salud_animal_pos_crear_cuenta, migración
 * 0008 propuesta: la 0005 no traía RPC de cuenta y el INSERT directo
 * permitía fijar estado y totales a mano). El folio lo genera la
 * secuencia de la base y vuelve en la respuesta; el folio local de la
 * UI es provisional.
 */
export async function insertarCuentaPos(cuenta: PosCuenta): Promise<PosSyncResult> {
  // patient_id/consulta_id/recibo_id son FK uuid a tablas reales: si el
  // paciente es local (modo demo, id tipo 'patient-...') la cuenta se
  // queda en modo local y no se intenta escribir con ese id.
  if (cuenta.patientId && !esUuidValido(cuenta.patientId)) {
    return modoLocal('el paciente no tiene uuid de Supabase; la cuenta quedó solo en esta sesión.');
  }
  const { resultado, data } = await llamarRpc('salud_animal_pos_crear_cuenta', {
    p_id: cuenta.id,
    p_patient_id: uuidONull(cuenta.patientId),
    p_consulta_id: uuidONull(cuenta.consultaId),
    p_recibo_id: uuidONull(cuenta.reciboId),
    p_trabajador: cuenta.trabajador
  });
  if (!resultado.success) return resultado;
  const fila = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  return {
    success: true,
    id: fila?.id ? String(fila.id) : cuenta.id,
    folio: fila?.folio ? String(fila.folio) : undefined
  };
}

/**
 * concepto_id es FK varchar(50) a salud_animal_pos_conceptos. La semilla
 * de la migración 0005 crea los conceptos como 'pos-concepto-<uuid del
 * servicio/producto>' (49 caracteres), así que un uuid crudo de
 * servicio/producto se traduce a ese id; un id local ('srv-1',
 * 'prod-...') no existe en la base y se guarda como null (el cargo
 * conserva descripción y precio).
 */
function normalizarConceptoId(conceptoId: string | undefined): string | null {
  if (!conceptoId) return null;
  if (conceptoId.startsWith('pos-concepto-')) return conceptoId;
  if (esUuidValido(conceptoId)) return `pos-concepto-${conceptoId.trim()}`;
  return null;
}

/** Agregar un cargo por RPC (salud_animal_pos_agregar_cargo, migración
 *  0008 propuesta: cargos solo tiene política SELECT en la 0005). El
 *  subtotal lo calcula la base (cantidad × precio), no el frontend. */
export async function insertarCargoPos(cargo: PosCargo): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_agregar_cargo', {
    p_id: cargo.id,
    p_cuenta_id: cargo.cuentaId,
    p_concepto_id: normalizarConceptoId(cargo.conceptoId),
    p_descripcion: cargo.descripcion,
    p_cantidad: cargo.cantidad,
    p_precio_unitario: cargo.precioUnitario,
    p_origen: cargo.origen,
    p_creado_por: cargo.creadoPor
  });
  return resultado.success ? { success: true, id: cargo.id } : resultado;
}

/** Registrar un pago por RPC de la migración 0005
 *  (salud_animal_pos_registrar_pago). */
export async function insertarPagoPos(pago: PosPago): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_registrar_pago', {
    p_id: pago.id,
    p_cuenta_id: pago.cuentaId,
    p_turno_caja_id: pago.turnoCajaId || null,
    p_metodo: pago.metodo,
    p_monto: pago.monto,
    p_ultimos_4: pago.ultimos4 || null,
    p_referencia: pago.referencia || null,
    p_creado_por: pago.creadoPor
  });
  return resultado.success ? { success: true, id: pago.id } : resultado;
}

/** Aplicar descuento/cortesía por RPC de la migración 0005
 *  (salud_animal_pos_aplicar_descuento). */
export async function insertarDescuentoPos(descuento: PosDescuento): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_aplicar_descuento', {
    p_id: descuento.id,
    p_cuenta_id: descuento.cuentaId,
    p_tipo: descuento.tipo,
    p_monto: descuento.monto,
    p_motivo: descuento.motivo,
    p_aplicado_por: descuento.aplicadoPor
  });
  return resultado.success ? { success: true, id: descuento.id } : resultado;
}

/** Cancelar una cuenta con motivo por RPC de la migración 0005
 *  (salud_animal_pos_cancelar_cuenta: motivo de más de 15 caracteres,
 *  deja la cuenta cancelada y el movimiento de cancelación). Antes la
 *  cancelación no se escribía en la base: solo cambiaba en pantalla. */
export async function cancelarCuentaPos(
  cuentaId: string,
  motivo: string,
  canceladoPor: string
): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_cancelar_cuenta', {
    p_cuenta_id: cuentaId,
    p_motivo: motivo,
    p_cancelado_por: canceladoPor
  });
  return resultado.success ? { success: true, id: cuentaId } : resultado;
}

/** Reversar un cargo por RPC (salud_animal_pos_reversar_cargo,
 *  migración 0008 propuesta). Sin esa migración devuelve el error
 *  claro de función inexistente y la reversa queda solo en sesión. */
export async function reversarCargoPos(input: {
  movimientoId: string;
  cuentaId: string;
  cargoId: string;
  motivo: string;
  creadoPor: string;
}): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_reversar_cargo', {
    p_id: input.movimientoId,
    p_cuenta_id: input.cuentaId,
    p_cargo_id: input.cargoId,
    p_motivo: input.motivo,
    p_creado_por: input.creadoPor
  });
  return resultado.success ? { success: true, id: input.movimientoId } : resultado;
}

function mapearCuentaVista(r: Record<string, unknown>): PosCuenta {
  return {
    id: String(r.id),
    folio: String(r.folio || ''),
    patientId: r.patientId ? String(r.patientId) : undefined,
    patientName: r.patientName ? String(r.patientName) : undefined,
    ownerName: r.ownerName ? String(r.ownerName) : undefined,
    consultaId: r.consultaId ? String(r.consultaId) : undefined,
    trabajador: String(r.trabajador || ''),
    estado: (r.estado as PosCuenta['estado']) || 'abierta',
    totalEsperado: Number(r.totalEsperado || 0),
    totalCobrado: Number(r.totalCobrado || 0),
    motivoCancelacion: r.motivoCancelacion ? String(r.motivoCancelacion) : undefined,
    cargos: [],
    pagos: [],
    descuentos: [],
    movimientos: [],
    createdAt: String(r.createdAt || ''),
    cerradaEn: r.cerradaEn ? String(r.cerradaEn) : undefined
  };
}

export async function obtenerCuentasPos(): Promise<PosCuenta[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_vw_pos_cuentas')
      .select('*')
      .order('createdAt', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map(mapearCuentaVista);
  } catch {
    return [];
  }
}

/**
 * Cuentas ABIERTAS de sesiones anteriores, con sus cargos, pagos,
 * descuentos y movimientos, para que la caja las cargue al abrir y
 * no se pierdan al recargar la página. Lectura SELECT permitida con
 * sesión authenticated (políticas de la migración 0005).
 */
export async function obtenerCuentasAbiertasPos(): Promise<PosCuenta[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_vw_pos_cuentas')
      .select('*')
      .eq('estado', 'abierta')
      .order('createdAt', { ascending: true })
      .limit(200);
    if (error || !data || data.length === 0) return [];
    const cuentas = (data as Array<Record<string, unknown>>).map(mapearCuentaVista);
    const ids = cuentas.map((c) => c.id);
    const porCuenta = new Map(cuentas.map((c) => [c.id, c]));

    const [cargos, pagos, descuentos, movimientos] = await Promise.all([
      clientePos().from('salud_animal_pos_cargos_cuenta').select('*').in('cuenta_id', ids).order('created_at', { ascending: true }),
      clientePos().from('salud_animal_pos_pagos_cuenta').select('*').in('cuenta_id', ids).order('created_at', { ascending: true }),
      clientePos().from('salud_animal_pos_descuentos_cuenta').select('*').in('cuenta_id', ids).order('created_at', { ascending: true }),
      clientePos().from('salud_animal_pos_movimientos_cuenta').select('*').in('cuenta_id', ids).order('created_at', { ascending: true })
    ]);

    for (const r of (cargos.data || []) as Array<Record<string, unknown>>) {
      porCuenta.get(String(r.cuenta_id))?.cargos.push({
        id: String(r.id),
        cuentaId: String(r.cuenta_id),
        conceptoId: r.concepto_id ? String(r.concepto_id) : undefined,
        descripcion: String(r.descripcion || ''),
        cantidad: Number(r.cantidad || 0),
        precioUnitario: Number(r.precio_unitario || 0),
        subtotal: Number(r.subtotal || 0),
        origen: (r.origen as PosCargo['origen']) || 'manual',
        creadoPor: String(r.creado_por || ''),
        createdAt: String(r.created_at || '')
      });
    }
    for (const r of (pagos.data || []) as Array<Record<string, unknown>>) {
      porCuenta.get(String(r.cuenta_id))?.pagos.push(mapearPago(r));
    }
    for (const r of (descuentos.data || []) as Array<Record<string, unknown>>) {
      porCuenta.get(String(r.cuenta_id))?.descuentos.push({
        id: String(r.id),
        cuentaId: String(r.cuenta_id),
        tipo: (r.tipo as PosDescuento['tipo']) || 'descuento',
        monto: Number(r.monto || 0),
        motivo: String(r.motivo || ''),
        aplicadoPor: String(r.aplicado_por || ''),
        createdAt: String(r.created_at || '')
      });
    }
    for (const r of (movimientos.data || []) as Array<Record<string, unknown>>) {
      const movimiento: PosMovimiento = {
        id: String(r.id),
        cuentaId: String(r.cuenta_id),
        tipo: (r.tipo as PosMovimiento['tipo']) || 'ajuste',
        monto: Number(r.monto || 0),
        motivo: r.motivo ? String(r.motivo) : undefined,
        // cargo_id llega con la migración 0008; antes viene undefined.
        cargoId: r.cargo_id ? String(r.cargo_id) : undefined,
        creadoPor: String(r.creado_por || ''),
        createdAt: String(r.created_at || '')
      };
      porCuenta.get(movimiento.cuentaId)?.movimientos.push(movimiento);
    }
    return cuentas;
  } catch {
    return [];
  }
}

function mapearPago(r: Record<string, unknown>): PosPago {
  return {
    id: String(r.id),
    cuentaId: String(r.cuenta_id),
    turnoCajaId: r.turno_caja_id ? String(r.turno_caja_id) : undefined,
    metodo: (r.metodo as PosPago['metodo']) || 'efectivo',
    monto: Number(r.monto || 0),
    ultimos4: r.ultimos_4 ? String(r.ultimos_4) : undefined,
    referencia: r.referencia ? String(r.referencia) : undefined,
    creadoPor: String(r.creado_por || ''),
    createdAt: String(r.created_at || '')
  };
}

/** Pagos ya registrados en un turno (incluye cuentas ya cobradas, que
 *  no vienen en las cuentas abiertas): necesarios para el corte. */
export async function obtenerPagosTurnoPos(turnoCajaId: string): Promise<PosPago[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_pagos_cuenta')
      .select('*')
      .eq('turno_caja_id', turnoCajaId)
      .order('created_at', { ascending: true });
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map(mapearPago);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Turnos de caja, cortes, retiros y registros de borrado
// ---------------------------------------------------------------------------

/** Abrir turno por RPC de la migración 0005
 *  (salud_animal_pos_abrir_turno: rechaza si ya hay un turno abierto). */
export async function insertarTurnoCajaPos(turno: PosTurnoCaja): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_abrir_turno', {
    p_id: turno.id,
    p_usuario: turno.usuario,
    p_nombre_turno: turno.nombreTurno,
    p_fondo_inicial: turno.fondoInicial
  });
  return resultado.success ? { success: true, id: turno.id } : resultado;
}

export async function obtenerTurnoAbiertoPos(): Promise<PosTurnoCaja | null> {
  if (!configuradoPos() || !(await usuarioConSesion())) return null;
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_turnos_caja')
      .select('*')
      .eq('estado', 'abierto')
      .order('abierto_en', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    const r = data[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      usuario: String(r.usuario || ''),
      nombreTurno: String(r.nombre_turno || 'Turno'),
      fondoInicial: Number(r.fondo_inicial || 0),
      estado: 'abierto',
      abiertoEn: String(r.abierto_en || '')
    };
  } catch {
    return null;
  }
}

function mapearCorte(r: Record<string, unknown>): PosCorteCaja {
  return {
    id: String(r.id),
    turnoCajaId: String(r.turno_caja_id || ''),
    contadoEfectivo: Number(r.contado_efectivo || 0),
    esperadoEfectivo: Number(r.esperado_efectivo || 0),
    esperadoTerminal: Number(r.esperado_terminal || 0),
    esperadoTransferencia: Number(r.esperado_transferencia || 0),
    diferencia: Number(r.diferencia || 0),
    cerradoPor: String(r.cerrado_por || ''),
    createdAt: String(r.created_at || '')
  };
}

/**
 * Cierre ciego por RPC de la migración 0005
 * (salud_animal_pos_cerrar_turno_ciego): inserta el corte y cierra el
 * turno en la base en una sola operación. Después se lee el corte
 * guardado para mostrar la diferencia REAL de la base: hasta que se
 * aplique la migración 0008, la RPC calcula lo esperado solo con los
 * pagos en efectivo (sin fondo ni retiros) y puede diferir del
 * cálculo local; la UI debe avisarlo, no esconderlo.
 */
export async function cerrarTurnoCiegoPos(corte: PosCorteCaja): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_cerrar_turno_ciego', {
    p_id: corte.id,
    p_turno_caja_id: corte.turnoCajaId,
    p_contado_efectivo: corte.contadoEfectivo,
    p_cerrado_por: corte.cerradoPor
  });
  if (!resultado.success) return resultado;
  let corteBase: PosCorteCaja | undefined;
  try {
    const { data } = await clientePos()
      .from('salud_animal_pos_cortes_caja')
      .select('*')
      .eq('id', corte.id)
      .limit(1);
    if (data && data.length > 0) {
      corteBase = mapearCorte(data[0] as Record<string, unknown>);
    }
  } catch {
    corteBase = undefined;
  }
  return { success: true, id: corte.id, corte: corteBase };
}

/** Compatibilidad: el corte ya no se inserta directo (RLS solo SELECT);
 *  se guarda cerrando el turno con la RPC de cierre ciego. */
export async function insertarCorteCajaPos(corte: PosCorteCaja): Promise<PosSyncResult> {
  return cerrarTurnoCiegoPos(corte);
}

/** Ya no se cierra el turno con UPDATE directo: turnos_caja no tiene
 *  política UPDATE y el cierre debe dejar corte. Use cerrarTurnoCiegoPos. */
export async function cerrarTurnoCajaPos(_turnoId: string): Promise<PosSyncResult> {
  return {
    success: false,
    error:
      'El turno ya no se cierra con un UPDATE directo: use el cierre ciego ' +
      '(RPC salud_animal_pos_cerrar_turno_ciego), que inserta el corte y cierra el turno en la base.'
  };
}

/** Retiro por RPC de la migración 0005 (salud_animal_pos_retirar_dinero:
 *  exige motivo y confirmante distinto de quien retira). */
export async function insertarRetiroPos(retiro: PosRetiro): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_retirar_dinero', {
    p_id: retiro.id,
    p_turno_caja_id: retiro.turnoCajaId,
    p_monto: retiro.monto,
    p_motivo: retiro.motivo,
    p_retirado_por: retiro.retiradoPor,
    p_confirmado_por: retiro.confirmadoPor
  });
  return resultado.success ? { success: true, id: retiro.id } : resultado;
}

/** Retiros ya registrados en un turno (para el esperado del corte). */
export async function obtenerRetirosTurnoPos(turnoCajaId: string): Promise<PosRetiro[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_retiros_caja')
      .select('*')
      .eq('turno_caja_id', turnoCajaId)
      .order('created_at', { ascending: true });
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      turnoCajaId: String(r.turno_caja_id || ''),
      monto: Number(r.monto || 0),
      motivo: String(r.motivo || ''),
      retiradoPor: String(r.retirado_por || ''),
      confirmadoPor: String(r.confirmado_por || ''),
      confirmadoEn: String(r.confirmado_en || r.created_at || '')
    }));
  } catch {
    return [];
  }
}

/**
 * "Borrar y cerrar" por RPC de la migración 0005
 * (salud_animal_pos_borrar_y_cerrar): guarda el snapshot inalterable y
 * marca la cuenta cerrada_sin_cobro en la base. Antes solo se
 * intentaba insertar el registro (la RLS lo rechazaba) y la cuenta
 * nunca se cerraba en la base.
 */
export async function insertarRegistroBorradoPos(
  registro: PosRegistroBorrado
): Promise<PosSyncResult> {
  if (!registro.cuentaId) {
    return {
      success: false,
      error: 'El registro de "Borrar y cerrar" necesita la cuenta para guardar el snapshot en la base.'
    };
  }
  const { resultado } = await llamarRpc('salud_animal_pos_borrar_y_cerrar', {
    p_id: registro.id,
    p_cuenta_id: registro.cuentaId,
    p_usuario: registro.usuario,
    p_dispositivo: registro.dispositivo || null,
    p_snapshot: registro.snapshot
  });
  return resultado.success ? { success: true, id: registro.id } : resultado;
}

// ---------------------------------------------------------------------------
// Cambio de turno (solicitud + aceptación/rechazo por otro usuario)
// ---------------------------------------------------------------------------

/** Solicitar cambio de turno por RPC de la migración 0005. */
export async function solicitarCambioTurnoPos(cambio: {
  id: string;
  turnoSalienteId?: string;
  solicitadoPor: string;
}): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_solicitar_cambio_turno', {
    p_id: cambio.id,
    p_turno_saliente_id: cambio.turnoSalienteId || null,
    p_solicitado_por: cambio.solicitadoPor
  });
  return resultado.success ? { success: true, id: cambio.id } : resultado;
}

/** Aceptar/rechazar un cambio de turno por RPC de la migración 0005.
 *  Hasta aplicar la 0008, aceptar solo marca el cambio como aceptado:
 *  no cierra el turno saliente ni abre el entrante (la UI lo verifica
 *  releyendo el turno abierto y lo avisa tal cual). */
export async function resolverCambioTurnoPos(input: {
  id: string;
  aceptado: boolean;
  resueltoPor: string;
  motivoRechazo?: string;
}): Promise<PosSyncResult> {
  const { resultado } = await llamarRpc('salud_animal_pos_resolver_cambio_turno', {
    p_id: input.id,
    p_aceptado: input.aceptado,
    p_resuelto_por: input.resueltoPor,
    p_motivo_rechazo: input.aceptado ? null : input.motivoRechazo || null
  });
  return resultado.success ? { success: true, id: input.id } : resultado;
}

/** Cambio de turno pendiente más reciente, para cargarlo al abrir la caja. */
export async function obtenerCambioTurnoPendientePos(): Promise<PosCambioTurno | null> {
  if (!configuradoPos() || !(await usuarioConSesion())) return null;
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_cambios_turno')
      .select('*')
      .eq('estado', 'pendiente')
      .order('creado_en', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    const r = data[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      turnoSalienteId: r.turno_saliente_id ? String(r.turno_saliente_id) : undefined,
      turnoEntranteId: r.turno_entrante_id ? String(r.turno_entrante_id) : undefined,
      solicitadoPor: String(r.solicitado_por || ''),
      aceptadoPor: r.aceptado_por ? String(r.aceptado_por) : undefined,
      estado: 'pendiente',
      motivoRechazo: r.motivo_rechazo ? String(r.motivo_rechazo) : undefined,
      creadoEn: String(r.creado_en || ''),
      resueltoEn: r.resuelto_en ? String(r.resuelto_en) : undefined
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reporte de trabajadores (solo admin): registros de borrado y cortes
// ---------------------------------------------------------------------------

export async function obtenerRegistrosBorradoPos(): Promise<PosRegistroBorrado[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_registros_borrado')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      cuentaId: r.cuenta_id ? String(r.cuenta_id) : undefined,
      usuario: String(r.usuario || ''),
      inicioEn: String(r.inicio_en || ''),
      cierreEn: String(r.cierre_en || ''),
      dispositivo: r.dispositivo ? String(r.dispositivo) : undefined,
      montoTotalEsperado: Number(r.monto_total_esperado || 0),
      snapshot: (r.snapshot as PosRegistroBorrado['snapshot']) || {
        trabajador: String(r.usuario || ''),
        cargos: [],
        pagos: [],
        descuentos: [],
        montoTotalEsperado: Number(r.monto_total_esperado || 0),
        montoTotalCobrado: 0
      },
      createdAt: String(r.created_at || '')
    }));
  } catch {
    return [];
  }
}

export async function obtenerCortesPos(): Promise<PosCorteCaja[]> {
  if (!configuradoPos() || !(await usuarioConSesion())) return [];
  try {
    const { data, error } = await clientePos()
      .from('salud_animal_pos_cortes_caja')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      turnoCajaId: String(r.turno_caja_id || ''),
      contadoEfectivo: Number(r.contado_efectivo || 0),
      esperadoEfectivo: Number(r.esperado_efectivo || 0),
      esperadoTerminal: Number(r.esperado_terminal || 0),
      esperadoTransferencia: Number(r.esperado_transferencia || 0),
      diferencia: Number(r.diferencia || 0),
      cerradoPor: String(r.cerrado_por || ''),
      createdAt: String(r.created_at || '')
    }));
  } catch {
    return [];
  }
}
