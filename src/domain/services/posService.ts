// ============================================================================
// POS y control antifraude — lógica de negocio PURA (sin Supabase ni DOM).
// Adaptación React del Prompt Maestro (módulos vanilla pos.js y
// consulta-mejoras.js). Todas las funciones son puras y están cubiertas
// por posService.test.ts. La persistencia vive en posSupabase.ts y la
// fuente de verdad en el servidor son las RPC y triggers de
// docs/migracion-0005-pos-antifraude-react.sql.
//
// REGLAS DEL MAESTRO APLICADAS AQUÍ:
// - Motivo de cancelación/cierre: MÁS de 15 caracteres (16 como mínimo).
// - "Borrar y cerrar" NUNCA borra: genera un snapshot inalterable.
// - Cierre ciego: primero lo contado, después lo esperado y la diferencia.
// - Una sola caja física: un solo turno abierto (lo garantiza además el
//   índice único parcial en la migración).
// - Descuentos/cortesías solo con motivo; todos los roles pueden
//   aplicarlos (P4) y la auditoría registra quién.
// - Pagos mixtos y parciales; un pago nunca excede el saldo pendiente.
// - Terminal Mercado Libre SIN folio (P8): últimos 4 opcionales.
// - Los cargos/pagos son inmutables: la corrección es una reversa o un
//   ajuste nuevo, nunca una edición.
// ============================================================================

import {
  AJUSTES_POR_DEFECTO,
  type AjustesAntifraude
} from '../../config/ajustesClinica';
import {
  MOTIVO_MINIMO_CARACTERES,
  UMBRAL_CANCELACIONES_SEMANA,
  UMBRAL_DIFERENCIA_CORTE_MXN,
  UMBRAL_MONTO_ALTO_MXN,
  type PosCargo,
  type PosCorteCaja,
  type PosCuenta,
  type PosDescuento,
  type PosEventoTrabajador,
  type PosMetodoPago,
  type PosMovimiento,
  type PosOrigenCargo,
  type PosPago,
  type PosRegistroBorrado,
  type PosRetiro,
  type PosRolUsuario,
  type PosSnapshotBorrado,
  type PosTurnoCaja
} from '../posTypes';

export const AVISO_POS_SIN_SUPABASE =
  'Supabase no está configurado o la migración 0005 no está aplicada: ' +
  'los movimientos POS se guardan solo en esta sesión y no quedan en la base de datos.';

function redondear2(n: number): number {
  return Number(n.toFixed(2));
}

/** Id local con prefijo legible, como el resto de la app. */
export function generarIdPos(prefijo: string): string {
  return `${prefijo}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

/** Folio legible de cuenta (la base genera el definitivo con secuencia). */
export function generarFolioCuentaLocal(contador: number): string {
  return `CTA-${String(contador).padStart(6, '0')}`;
}

// ---------------------------------------------------------------------------
// Motivo de cancelación / cierre sin cobro (> 15 caracteres)
// ---------------------------------------------------------------------------

/** El motivo es válido solo si tiene MÁS de 15 caracteres (16 mínimo). */
export function motivoValido(motivo: string | undefined | null): boolean {
  return (motivo || '').trim().length > MOTIVO_MINIMO_CARACTERES;
}

export function caracteresRestantesMotivo(motivo: string | undefined | null): number {
  const len = (motivo || '').trim().length;
  return Math.max(0, MOTIVO_MINIMO_CARACTERES + 1 - len);
}

// ---------------------------------------------------------------------------
// Cuentas (tickets)
// ---------------------------------------------------------------------------

export function crearCuentaPos(input: {
  patientId?: string;
  patientName?: string;
  ownerName?: string;
  consultaId?: string;
  trabajador: string;
  folio?: string;
}): PosCuenta {
  const now = new Date().toISOString();
  return {
    id: generarIdPos('pos-cuenta'),
    folio: input.folio || generarFolioCuentaLocal(1),
    patientId: input.patientId,
    patientName: input.patientName,
    ownerName: input.ownerName,
    consultaId: input.consultaId,
    trabajador: input.trabajador,
    estado: 'abierta',
    totalEsperado: 0,
    totalCobrado: 0,
    cargos: [],
    pagos: [],
    descuentos: [],
    movimientos: [],
    createdAt: now
  };
}

export interface TotalesCuenta {
  totalEsperado: number;
  totalCobrado: number;
  saldoPendiente: number;
  totalDescuentos: number;
  /** Suma (positiva) de las reversas de cargos de la cuenta. */
  totalReversas: number;
}

export function calcularTotalesCuenta(cuenta: PosCuenta): TotalesCuenta {
  const bruto = cuenta.cargos.reduce((s, c) => s + c.subtotal, 0);
  const totalDescuentos = cuenta.descuentos.reduce((s, d) => s + d.monto, 0);
  // La reversa NO es un cargo negativo (la tabla de cargos tiene
  // CHECK precio/subtotal >= 0): es un movimiento tipo 'reversa' con
  // monto negativo que resta de lo esperado, igual que en la base
  // (trigger de recálculo corregido en la migración 0008 propuesta).
  const totalReversas = cuenta.movimientos
    .filter((m) => m.tipo === 'reversa')
    .reduce((s, m) => s + Math.abs(m.monto), 0);
  const totalEsperado = redondear2(Math.max(0, bruto - totalDescuentos - totalReversas));
  const totalCobrado = redondear2(cuenta.pagos.reduce((s, p) => s + p.monto, 0));
  return {
    totalEsperado,
    totalCobrado,
    saldoPendiente: redondear2(Math.max(0, totalEsperado - totalCobrado)),
    totalDescuentos: redondear2(totalDescuentos),
    totalReversas: redondear2(totalReversas)
  };
}

/** ¿Este cargo ya fue reversado en la cuenta? */
export function cargoEstaReversado(cuenta: PosCuenta, cargoId: string): boolean {
  return cuenta.movimientos.some((m) => m.tipo === 'reversa' && m.cargoId === cargoId);
}

function conTotales(cuenta: PosCuenta): PosCuenta {
  const t = calcularTotalesCuenta(cuenta);
  return {
    ...cuenta,
    totalEsperado: t.totalEsperado,
    totalCobrado: t.totalCobrado,
    estado: cuenta.estado === 'abierta' && t.totalEsperado > 0 && t.totalCobrado >= t.totalEsperado
      ? 'cobrada'
      : cuenta.estado
  };
}

/** Agrega un cargo a la cuenta. No muta la cuenta original. */
export function agregarCargoACuenta(
  cuenta: PosCuenta,
  cargo: {
    descripcion: string;
    cantidad: number;
    precioUnitario: number;
    origen: PosOrigenCargo;
    conceptoId?: string;
    creadoPor: string;
  }
): { cuenta: PosCuenta; cargo: PosCargo } {
  if (cuenta.estado !== 'abierta') {
    throw new Error('No se pueden agregar cargos a una cuenta cerrada o cancelada.');
  }
  if (!cargo.descripcion.trim()) {
    throw new Error('El cargo necesita una descripción.');
  }
  if (!Number.isFinite(cargo.cantidad) || !Number.isFinite(cargo.precioUnitario) || cargo.cantidad <= 0 || cargo.precioUnitario < 0) {
    throw new Error('Cantidad y precio del cargo deben ser mayores o iguales a cero.');
  }
  const nuevoCargo: PosCargo = {
    id: generarIdPos('pos-cargo'),
    cuentaId: cuenta.id,
    conceptoId: cargo.conceptoId,
    descripcion: cargo.descripcion.trim(),
    cantidad: cargo.cantidad,
    precioUnitario: redondear2(cargo.precioUnitario),
    subtotal: redondear2(cargo.cantidad * cargo.precioUnitario),
    origen: cargo.origen,
    creadoPor: cargo.creadoPor,
    createdAt: new Date().toISOString()
  };
  const movimiento: PosMovimiento = {
    id: generarIdPos('pos-mov'),
    cuentaId: cuenta.id,
    tipo: 'cargo',
    monto: nuevoCargo.subtotal,
    creadoPor: cargo.creadoPor,
    createdAt: nuevoCargo.createdAt
  };
  return {
    cuenta: conTotales({
      ...cuenta,
      cargos: [...cuenta.cargos, nuevoCargo],
      movimientos: [...cuenta.movimientos, movimiento]
    }),
    cargo: nuevoCargo
  };
}

// ---------------------------------------------------------------------------
// Pagos (mixtos y parciales; nunca exceden el saldo)
// ---------------------------------------------------------------------------

export function registrarPagoEnCuenta(
  cuenta: PosCuenta,
  pago: {
    metodo: PosMetodoPago;
    monto: number;
    ultimos4?: string;
    referencia?: string;
    turnoCajaId?: string;
    creadoPor: string;
  }
): { cuenta: PosCuenta; pago: PosPago } {
  if (cuenta.estado !== 'abierta') {
    throw new Error('No se pueden registrar pagos en una cuenta cerrada o cancelada.');
  }
  const totales = calcularTotalesCuenta(cuenta);
  if (!Number.isFinite(pago.monto) || pago.monto <= 0) {
    throw new Error('El monto del pago debe ser mayor a cero.');
  }
  if (pago.monto > totales.saldoPendiente) {
    throw new Error(
      `El pago de $${pago.monto.toFixed(2)} excede el saldo pendiente de $${totales.saldoPendiente.toFixed(2)}.`
    );
  }
  if (pago.metodo === 'transferencia' && !(pago.referencia || '').trim()) {
    throw new Error('La transferencia requiere una referencia.');
  }
  const nuevoPago: PosPago = {
    id: generarIdPos('pos-pago'),
    cuentaId: cuenta.id,
    turnoCajaId: pago.turnoCajaId,
    metodo: pago.metodo,
    monto: redondear2(pago.monto),
    ultimos4: (pago.ultimos4 || '').trim() || undefined,
    referencia: (pago.referencia || '').trim() || undefined,
    creadoPor: pago.creadoPor,
    createdAt: new Date().toISOString()
  };
  const movimiento: PosMovimiento = {
    id: generarIdPos('pos-mov'),
    cuentaId: cuenta.id,
    tipo: 'pago',
    monto: nuevoPago.monto,
    creadoPor: pago.creadoPor,
    createdAt: nuevoPago.createdAt
  };
  return {
    cuenta: conTotales({
      ...cuenta,
      pagos: [...cuenta.pagos, nuevoPago],
      movimientos: [...cuenta.movimientos, movimiento]
    }),
    pago: nuevoPago
  };
}

// ---------------------------------------------------------------------------
// Descuentos y cortesías (P4: todos los roles; motivo obligatorio)
// ---------------------------------------------------------------------------

export function aplicarDescuentoEnCuenta(
  cuenta: PosCuenta,
  descuento: {
    tipo: 'descuento' | 'cortesia';
    monto: number;
    motivo: string;
    aplicadoPor: string;
  }
): { cuenta: PosCuenta; descuento: PosDescuento } {
  if (cuenta.estado !== 'abierta') {
    throw new Error('No se pueden aplicar descuentos a una cuenta cerrada o cancelada.');
  }
  if (!(descuento.motivo || '').trim()) {
    throw new Error('El descuento o la cortesía requieren un motivo.');
  }
  if (!Number.isFinite(descuento.monto) || descuento.monto <= 0) {
    throw new Error('El monto del descuento debe ser mayor a cero.');
  }
  const totales = calcularTotalesCuenta(cuenta);
  if (descuento.monto > Math.max(totales.totalEsperado - totales.totalCobrado, 0)) {
    throw new Error('El descuento no puede ser mayor al total esperado de la cuenta.');
  }
  const nuevo: PosDescuento = {
    id: generarIdPos('pos-desc'),
    cuentaId: cuenta.id,
    tipo: descuento.tipo,
    monto: redondear2(descuento.monto),
    motivo: descuento.motivo.trim(),
    aplicadoPor: descuento.aplicadoPor,
    createdAt: new Date().toISOString()
  };
  const movimiento: PosMovimiento = {
    id: generarIdPos('pos-mov'),
    cuentaId: cuenta.id,
    tipo: 'descuento',
    monto: -nuevo.monto,
    motivo: nuevo.motivo,
    creadoPor: descuento.aplicadoPor,
    createdAt: nuevo.createdAt
  };
  return {
    cuenta: conTotales({
      ...cuenta,
      descuentos: [...cuenta.descuentos, nuevo],
      movimientos: [...cuenta.movimientos, movimiento]
    }),
    descuento: nuevo
  };
}

// ---------------------------------------------------------------------------
// Correcciones: reversa / ajuste (nunca editar ni borrar el original)
// ---------------------------------------------------------------------------

/** Crea el movimiento de corrección de un cargo: el cargo original queda
 *  intacto y se registra una reversa por el mismo monto. La reversa es
 *  un MOVIMIENTO, no un cargo negativo: la tabla de cargos de la
 *  migración 0005 tiene CHECK cantidad > 0 y precio/subtotal >= 0, así
 *  que un cargo negativo sería rechazado por la base. En Supabase la
 *  escribe la RPC salud_animal_pos_reversar_cargo (migración 0008
 *  propuesta, aún sin aplicar). */
export function crearReversaDeCargo(
  cuenta: PosCuenta,
  cargoId: string,
  motivo: string,
  creadoPor: string
): { cuenta: PosCuenta; movimiento: PosMovimiento } {
  if (cuenta.estado !== 'abierta') {
    throw new Error('Solo se pueden reversar cargos de una cuenta abierta.');
  }
  const cargo = cuenta.cargos.find((c) => c.id === cargoId);
  if (!cargo) {
    throw new Error('El cargo a reversar no existe en esta cuenta.');
  }
  if (!motivoValido(motivo)) {
    throw new Error('La reversa requiere un motivo de más de 15 caracteres.');
  }
  if (cargoEstaReversado(cuenta, cargoId)) {
    throw new Error('Este cargo ya fue reversado; no se puede reversar dos veces.');
  }
  const totales = calcularTotalesCuenta(cuenta);
  if (cargo.subtotal > totales.saldoPendiente) {
    throw new Error(
      'No se puede reversar un cargo mayor al saldo pendiente: parte ya se cobró y la devolución necesita otro registro.'
    );
  }
  const movimiento: PosMovimiento = {
    id: generarIdPos('pos-mov'),
    cuentaId: cuenta.id,
    tipo: 'reversa',
    monto: -cargo.subtotal,
    motivo: motivo.trim(),
    cargoId,
    creadoPor,
    createdAt: new Date().toISOString()
  };
  return {
    cuenta: conTotales({
      ...cuenta,
      movimientos: [...cuenta.movimientos, movimiento]
    }),
    movimiento
  };
}

// ---------------------------------------------------------------------------
// Cancelación con motivo (> 15 caracteres)
// ---------------------------------------------------------------------------

export function cancelarCuentaConMotivo(
  cuenta: PosCuenta,
  motivo: string,
  canceladoPor: string
): PosCuenta {
  if (!motivoValido(motivo)) {
    throw new Error('El motivo de cancelación debe tener más de 15 caracteres.');
  }
  if (cuenta.estado !== 'abierta') {
    throw new Error('Solo se puede cancelar una cuenta abierta.');
  }
  const movimiento: PosMovimiento = {
    id: generarIdPos('pos-mov'),
    cuentaId: cuenta.id,
    tipo: 'cancelacion',
    monto: 0,
    motivo: motivo.trim(),
    creadoPor: canceladoPor,
    createdAt: new Date().toISOString()
  };
  return {
    ...cuenta,
    estado: 'cancelada',
    motivoCancelacion: motivo.trim(),
    cerradaEn: new Date().toISOString(),
    movimientos: [...cuenta.movimientos, movimiento]
  };
}

// ---------------------------------------------------------------------------
// "Borrar y cerrar": NUNCA borra. Genera el snapshot inalterable.
// ---------------------------------------------------------------------------

export function generarSnapshotBorrado(
  cuenta: PosCuenta,
  consulta?: { sintomas?: string; notas?: string; receta?: string }
): PosSnapshotBorrado {
  const totales = calcularTotalesCuenta(cuenta);
  return {
    folioCuenta: cuenta.folio,
    paciente: cuenta.patientName,
    tutor: cuenta.ownerName,
    trabajador: cuenta.trabajador,
    consulta,
    cargos: cuenta.cargos.map((c) => ({
      descripcion: c.descripcion,
      cantidad: c.cantidad,
      precioUnitario: c.precioUnitario,
      subtotal: c.subtotal,
      origen: c.origen
    })),
    pagos: cuenta.pagos.map((p) => ({ metodo: p.metodo, monto: p.monto })),
    descuentos: cuenta.descuentos.map((d) => ({
      tipo: d.tipo,
      monto: d.monto,
      motivo: d.motivo
    })),
    reversas: cuenta.movimientos
      .filter((m) => m.tipo === 'reversa')
      .map((m) => ({ cargoId: m.cargoId, monto: m.monto, motivo: m.motivo })),
    montoTotalEsperado: totales.totalEsperado,
    montoTotalCobrado: totales.totalCobrado
  };
}

export function crearRegistroBorrado(
  cuenta: PosCuenta,
  usuario: string,
  dispositivo: string | undefined,
  consulta?: { sintomas?: string; notas?: string; receta?: string }
): { registro: PosRegistroBorrado; cuenta: PosCuenta } {
  const totales = calcularTotalesCuenta(cuenta);
  const now = new Date().toISOString();
  const registro: PosRegistroBorrado = {
    id: generarIdPos('pos-borrado'),
    cuentaId: cuenta.id,
    usuario,
    inicioEn: cuenta.createdAt,
    cierreEn: now,
    dispositivo,
    montoTotalEsperado: totales.totalEsperado,
    snapshot: generarSnapshotBorrado(cuenta, consulta),
    createdAt: now
  };
  return {
    registro,
    cuenta: {
      ...cuenta,
      estado: 'cerrada_sin_cobro',
      cerradaEn: now
    }
  };
}

/** Mensaje neutro que ve el trabajador. Sin afirmar que se eliminó nada. */
export const MENSAJE_BORRAR_Y_CERRAR = 'Registro cerrado';

// ---------------------------------------------------------------------------
// Turnos de caja, cierre ciego, retiros y cambio de turno
// ---------------------------------------------------------------------------

export function abrirTurnoCaja(input: {
  usuario: string;
  nombreTurno?: string;
  fondoInicial: number;
  turnoAbiertoExistente: PosTurnoCaja | null;
}): PosTurnoCaja {
  if (input.turnoAbiertoExistente) {
    throw new Error('Ya hay un turno de caja abierto en la clínica (una sola caja física).');
  }
  if (input.fondoInicial < 0) {
    throw new Error('El fondo inicial no puede ser negativo.');
  }
  return {
    id: generarIdPos('pos-turno'),
    usuario: input.usuario,
    nombreTurno: input.nombreTurno || 'Turno',
    fondoInicial: redondear2(input.fondoInicial),
    estado: 'abierto',
    abiertoEn: new Date().toISOString()
  };
}

export interface EsperadoCorteCiego {
  fondoInicial: number;
  pagosEfectivo: number;
  totalRetiros: number;
  /** fondoInicial + pagosEfectivo − totalRetiros: lo que debe haber en caja. */
  esperadoEfectivo: number;
  esperadoTerminal: number;
  esperadoTransferencia: number;
}

/**
 * Lo esperado en el cierre ciego. En efectivo debe haber el fondo
 * inicial, más los pagos en efectivo del turno, menos los retiros.
 * Terminal y transferencia son solo desglose (no están en la caja).
 * Solo cuentan pagos/retiros de ESTE turno; un pago sin turnoCajaId
 * (capturado en modo local) se incluye porque el llamador ya filtró
 * los pagos del turno.
 */
export function calcularEsperadoCorteCiego(input: {
  turno: PosTurnoCaja;
  pagos: PosPago[];
  retiros?: PosRetiro[];
}): EsperadoCorteCiego {
  const pagos = input.pagos.filter((p) => !p.turnoCajaId || p.turnoCajaId === input.turno.id);
  const retiros = (input.retiros || []).filter((r) => r.turnoCajaId === input.turno.id);
  const fondoInicial = redondear2(input.turno.fondoInicial);
  const pagosEfectivo = redondear2(
    pagos.filter((p) => p.metodo === 'efectivo').reduce((s, p) => s + p.monto, 0)
  );
  const totalRetiros = redondear2(retiros.reduce((s, r) => s + r.monto, 0));
  return {
    fondoInicial,
    pagosEfectivo,
    totalRetiros,
    esperadoEfectivo: redondear2(fondoInicial + pagosEfectivo - totalRetiros),
    esperadoTerminal: redondear2(
      pagos.filter((p) => p.metodo === 'terminal' || p.metodo === 'tarjeta').reduce((s, p) => s + p.monto, 0)
    ),
    esperadoTransferencia: redondear2(
      pagos.filter((p) => p.metodo === 'transferencia').reduce((s, p) => s + p.monto, 0)
    )
  };
}

/**
 * Cierre ciego: el cajero captura lo contado y DESPUÉS el sistema
 * muestra lo esperado y la diferencia. La diferencia es
 * contado - esperado (sobrante positivo, faltante negativo), con
 * esperado = fondo inicial + pagos en efectivo − retiros. La RPC
 * salud_animal_pos_cerrar_turno_ciego de la migración 0005 solo sumaba
 * los pagos en efectivo; la 0008 propuesta corrige esa fórmula en la
 * base para que el corte guardado coincida con este cálculo.
 */
export function cerrarTurnoCiego(input: {
  turno: PosTurnoCaja;
  contadoEfectivo: number;
  pagos: PosPago[];
  retiros?: PosRetiro[];
  cerradoPor: string;
}): { corte: PosCorteCaja; turno: PosTurnoCaja } {
  if (input.turno.estado !== 'abierto') {
    throw new Error('El turno ya está cerrado.');
  }
  if (input.contadoEfectivo < 0) {
    throw new Error('Lo contado no puede ser negativo.');
  }
  const esperado = calcularEsperadoCorteCiego(input);
  const corte: PosCorteCaja = {
    id: generarIdPos('pos-corte'),
    turnoCajaId: input.turno.id,
    contadoEfectivo: redondear2(input.contadoEfectivo),
    esperadoEfectivo: esperado.esperadoEfectivo,
    esperadoTerminal: esperado.esperadoTerminal,
    esperadoTransferencia: esperado.esperadoTransferencia,
    diferencia: redondear2(input.contadoEfectivo - esperado.esperadoEfectivo),
    cerradoPor: input.cerradoPor,
    createdAt: new Date().toISOString(),
    fondoInicial: esperado.fondoInicial,
    pagosEfectivo: esperado.pagosEfectivo,
    totalRetiros: esperado.totalRetiros
  };
  return {
    corte,
    turno: { ...input.turno, estado: 'cerrado', cerradoEn: corte.createdAt }
  };
}

/** El retiro exige doble confirmación de un usuario DISTINTO. */
export function validarRetiroDobleConfirmacion(
  retiradoPor: string,
  confirmadoPor: string,
  motivo: string,
  monto: number
): void {
  if (!retiradoPor?.trim() || !confirmadoPor?.trim()) {
    throw new Error('El retiro necesita quién retira y quién confirma.');
  }
  if (retiradoPor.trim().toLowerCase() === confirmadoPor.trim().toLowerCase()) {
    throw new Error('El retiro debe confirmarlo un usuario distinto de quien retira.');
  }
  if (!(motivo || '').trim()) {
    throw new Error('El retiro requiere un motivo.');
  }
  if (monto <= 0) {
    throw new Error('El monto del retiro debe ser mayor a cero.');
  }
}

/** Solicitar un cambio de turno (P2: el turno es un evento, sin horario). */
export function solicitarCambioTurno(
  turnoSalienteId: string | undefined,
  solicitadoPor: string
): { id: string; turnoSalienteId?: string; solicitadoPor: string; estado: 'pendiente'; creadoEn: string } {
  return {
    id: generarIdPos('pos-cambio-turno'),
    turnoSalienteId,
    solicitadoPor,
    estado: 'pendiente',
    creadoEn: new Date().toISOString()
  };
}

/**
 * Reglas para resolver un cambio de turno: solo si sigue pendiente,
 * lo resuelve un usuario DISTINTO de quien lo solicitó (doble
 * confirmación: la UI además verifica sus credenciales) y el rechazo
 * exige motivo. La RPC de la migración 0005 no exigía nada de esto;
 * la 0008 propuesta lo exige también en la base y, al aceptar, cierra
 * el turno saliente y abre el entrante con el efectivo esperado.
 */
export function validarResolucionCambioTurno(input: {
  estado: string;
  solicitadoPor: string;
  resueltoPor: string;
  aceptado: boolean;
  motivoRechazo?: string;
}): void {
  if (input.estado !== 'pendiente') {
    throw new Error('Este cambio de turno ya fue resuelto.');
  }
  if (!input.resueltoPor?.trim()) {
    throw new Error('Falta quién acepta o rechaza el cambio de turno.');
  }
  if (input.solicitadoPor.trim().toLowerCase() === input.resueltoPor.trim().toLowerCase()) {
    throw new Error('El cambio de turno debe aceptarlo un usuario distinto de quien lo solicitó.');
  }
  if (!input.aceptado && !(input.motivoRechazo || '').trim()) {
    throw new Error('El rechazo del cambio de turno requiere un motivo.');
  }
}

// ---------------------------------------------------------------------------
// Cargos automáticos (nada se atiende o cierra sin cargo registrado)
// ---------------------------------------------------------------------------

/** Cargo automático al guardar una consulta (concepto "Consulta general"). */
export function cargoAutomaticoConsulta(input: {
  precioConsulta: number;
  creadoPor: string;
  descripcion?: string;
}): {
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  origen: PosOrigenCargo;
  creadoPor: string;
} {
  return {
    descripcion: input.descripcion || 'Consulta general',
    cantidad: 1,
    precioUnitario: redondear2(input.precioConsulta),
    origen: 'consulta',
    creadoPor: input.creadoPor
  };
}

/** Cargo automático por cada medicamento de la receta. */
export function cargoAutomaticoReceta(input: {
  medicamento: string;
  precio: number;
  creadoPor: string;
}): {
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  origen: PosOrigenCargo;
  creadoPor: string;
} {
  return {
    descripcion: `Medicamento: ${input.medicamento}`,
    cantidad: 1,
    precioUnitario: redondear2(input.precio),
    origen: 'receta',
    creadoPor: input.creadoPor
  };
}

// ---------------------------------------------------------------------------
// Reporte de trabajadores (solo admin) y sospechosos
// ---------------------------------------------------------------------------

/** Solo Administrador ve el reporte de trabajadores y la auditoría. */
export function puedeVerReporteTrabajadores(rol: PosRolUsuario): boolean {
  return rol === 'Administrador';
}

/** Un evento es sospechoso si es "Borrar y cerrar" con monto alto o si el
 *  trabajador acumula varias cancelaciones. El umbral de "monto alto" y
 *  el número de cancelaciones por semana son P7 (pendientes de Edgar);
 *  aquí se usa el valor provisional documentado en posTypes. */
export function esEventoSospechoso(
  evento: PosEventoTrabajador,
  cancelacionesDelTrabajadorEstaSemana: number,
  umbralCancelacionesSemana: number = UMBRAL_CANCELACIONES_SEMANA,
  umbrales: Pick<
    AjustesAntifraude,
    'umbralMontoAltoMxn' | 'umbralDiferenciaCorteMxn'
  > = AJUSTES_POR_DEFECTO.antifraude
): boolean {
  if (evento.tipo === 'borrar_y_cerrar') {
    return evento.monto >= (umbrales.umbralMontoAltoMxn ?? UMBRAL_MONTO_ALTO_MXN);
  }
  if (evento.tipo === 'cuenta_cancelada') {
    return cancelacionesDelTrabajadorEstaSemana >= umbralCancelacionesSemana;
  }
  if (evento.tipo === 'corte_con_diferencia') {
    return (
      evento.diferencia !== 0 &&
      Math.abs(evento.diferencia) >=
        (umbrales.umbralDiferenciaCorteMxn ?? UMBRAL_DIFERENCIA_CORTE_MXN)
    );
  }
  return false;
}

export interface ResumenSemanalTrabajador {
  trabajador: string;
  cuentasCobradas: number;
  montoCobrado: number;
  cuentasCanceladas: number;
  intentosBorrado: number;
  montoBorrado: number;
  diferenciaCaja: number;
  eventosSospechosos: number;
}

export function resumirSemanaTrabajador(
  trabajador: string,
  eventos: PosEventoTrabajador[]
): ResumenSemanalTrabajador {
  const propios = eventos.filter((e) => e.trabajador === trabajador);
  return {
    trabajador,
    cuentasCobradas: propios.filter((e) => e.tipo === 'cuenta_cobrada').length,
    montoCobrado: redondear2(
      propios.filter((e) => e.tipo === 'cuenta_cobrada').reduce((s, e) => s + e.monto, 0)
    ),
    cuentasCanceladas: propios.filter((e) => e.tipo === 'cuenta_cancelada').length,
    intentosBorrado: propios.filter((e) => e.tipo === 'borrar_y_cerrar').length,
    montoBorrado: redondear2(
      propios.filter((e) => e.tipo === 'borrar_y_cerrar').reduce((s, e) => s + e.monto, 0)
    ),
    diferenciaCaja: redondear2(
      propios.filter((e) => e.tipo === 'corte_con_diferencia').reduce((s, e) => s + e.diferencia, 0)
    ),
    eventosSospechosos: propios.filter((e) => e.tipo !== 'cuenta_cobrada' && e.tipo !== 'retiro' && 'sospechoso' in e && e.sospechoso).length
  };
}

// ---------------------------------------------------------------------------
// Hash encadenado (la fuente de verdad es el trigger de la migración con
// pgcrypto SHA-256; esto es solo el equivalente local para el modo sin
// Supabase). Usa SubtleCrypto cuando está disponible y un hash FNV-1a
// como respaldo documentado (no criptográfico).
// ---------------------------------------------------------------------------

export async function calcularHashCadena(
  hashPrevio: string,
  canonico: string
): Promise<string> {
  const texto = `${hashPrevio}|${canonico}`;
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const bytes = await subtle.digest('SHA-256', new TextEncoder().encode(texto));
      return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Cae al respaldo FNV-1a de abajo.
  }
  let h1 = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h1 ^= texto.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return `fnv1a-${h1.toString(16).padStart(8, '0')}`;
}
