// ============================================================================
// POS y control antifraude — tipos de dominio (adaptación React del
// Prompt Maestro). Espejo en TypeScript de las tablas
// salud_animal_pos_* de docs/migracion-0005-pos-antifraude-react.sql.
//
// Convenciones (esquema real de nextli, migración 0005 reescrita):
// - Las PK de las tablas POS son string con prefijo legible
//   ('pos-cuenta-...', VARCHAR(50) en Supabase, no UUID).
// - Las FK hacia tablas preexistentes (patientId, consultaId,
//   reciboId, servicioId, productoId) son uuid reales de esas filas:
//   un id local tipo 'patient-...' nunca se envía a la base (modo
//   local, ver posSupabase.ts).
// - Los usuarios se identifican por su usuario/correo del login (TEXT,
//   user_key), no por UUID de Auth, hasta que se fusione la PR #3.
// - Los montos son MXN (number con 2 decimales).
// ============================================================================

import {
  AJUSTES_POR_DEFECTO,
  UMBRAL_CANCELACIONES_SEMANA_POR_DEFECTO,
  UMBRAL_DIFERENCIA_CORTE_MXN_POR_DEFECTO,
  UMBRAL_MONTO_ALTO_MXN_POR_DEFECTO,
  formatearTelefonoMx
} from '../config/ajustesClinica';

/** Motivo de cancelación: debe tener MÁS de 15 caracteres. */
export const MOTIVO_MINIMO_CARACTERES = 15;

/** Umbral de "monto alto" para marcar eventos sospechosos (P7).
 *  PENDIENTE de confirmar por Edgar: valor provisional documentado, no
 *  una decisión. El valor vive en la fuente única
 *  src/config/ajustesClinica.ts; aquí se re-exporta con el nombre de
 *  siempre para no romper imports ni pruebas. */
export const UMBRAL_MONTO_ALTO_MXN = UMBRAL_MONTO_ALTO_MXN_POR_DEFECTO;

/** Cancelaciones por semana que marcan a un trabajador (provisional, P7). */
export const UMBRAL_CANCELACIONES_SEMANA = UMBRAL_CANCELACIONES_SEMANA_POR_DEFECTO;

/** Diferencia de corte que se marca sospechosa (provisional, P7). */
export const UMBRAL_DIFERENCIA_CORTE_MXN = UMBRAL_DIFERENCIA_CORTE_MXN_POR_DEFECTO;

/** Clínica (desde la fuente única de ajustes; antes duplicaba clinic.ts). */
export const CLINICA_POS = {
  nombre: AJUSTES_POR_DEFECTO.clinica.nombre,
  direccion: AJUSTES_POR_DEFECTO.clinica.direccion,
  telefono: formatearTelefonoMx(AJUSTES_POR_DEFECTO.clinica.telefono),
  veterinarioReferencia: { nombre: 'Efrén Chávez', cedula: '1566897', titulo: 'MVZ.' }
} as const;

export type PosCategoriaConcepto =
  | 'consulta'
  | 'estudio'
  | 'analisis'
  | 'servicio'
  | 'medicamento'
  | 'otro';

export interface PosConcepto {
  id: string;
  codigo: string;
  nombre: string;
  categoria: PosCategoriaConcepto;
  /** Precio en MXN. La semilla es 0.00 cuando el catálogo no tenía precio (P5). */
  precioMxn: number;
  requiereReceta?: boolean;
  servicioId?: string;
  productoId?: string;
  activo: boolean;
}

export type PosOrigenCargo =
  | 'consulta'
  | 'receta'
  | 'estudio'
  | 'servicio'
  | 'venta'
  | 'manual';

export interface PosCargo {
  id: string;
  cuentaId: string;
  conceptoId?: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  origen: PosOrigenCargo;
  creadoPor: string;
  createdAt: string; // ISO
}

export type PosMetodoPago =
  | 'efectivo'
  | 'terminal' // Terminal Mercado Libre / Mercado Pago (P8: SIN folio)
  | 'transferencia'
  | 'tarjeta';

export const POS_METODO_PAGO_LABELS: Record<PosMetodoPago, string> = {
  efectivo: 'Efectivo',
  terminal: 'Terminal Mercado Pago',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta'
};

export interface PosPago {
  id: string;
  cuentaId: string;
  turnoCajaId?: string;
  metodo: PosMetodoPago;
  monto: number;
  /** Últimos 4 dígitos de la tarjeta/terminal. Opcional (P8). */
  ultimos4?: string;
  /** Referencia obligatoria solo para transferencia. */
  referencia?: string;
  creadoPor: string;
  createdAt: string; // ISO
}

export interface PosDescuento {
  id: string;
  cuentaId: string;
  tipo: 'descuento' | 'cortesia';
  monto: number;
  /** Motivo obligatorio (P4). */
  motivo: string;
  aplicadoPor: string;
  createdAt: string; // ISO
}

export type PosTipoMovimiento =
  | 'cargo'
  | 'pago'
  | 'descuento'
  | 'reversa'
  | 'ajuste'
  | 'cancelacion'
  | 'cierre';

export interface PosMovimiento {
  id: string;
  cuentaId: string;
  tipo: PosTipoMovimiento;
  monto: number;
  motivo?: string;
  /** Cargo al que corrige una reversa (columna cargo_id propuesta en la
   *  migración 0008; antes de aplicarla puede venir undefined). */
  cargoId?: string;
  creadoPor: string;
  createdAt: string; // ISO
}

export type PosEstadoCuenta =
  | 'abierta'
  | 'cobrada'
  | 'cancelada'
  | 'cerrada_sin_cobro';

export interface PosCuenta {
  id: string;
  folio: string;
  patientId?: string;
  patientName?: string;
  ownerName?: string;
  consultaId?: string;
  reciboId?: string;
  trabajador: string;
  estado: PosEstadoCuenta;
  totalEsperado: number;
  totalCobrado: number;
  motivoCancelacion?: string;
  cargos: PosCargo[];
  pagos: PosPago[];
  descuentos: PosDescuento[];
  movimientos: PosMovimiento[];
  createdAt: string; // ISO
  cerradaEn?: string; // ISO
}

export interface PosTurnoCaja {
  id: string;
  usuario: string;
  nombreTurno: string;
  fondoInicial: number;
  estado: 'abierto' | 'cerrado';
  abiertoEn: string; // ISO
  cerradoEn?: string; // ISO
}

export interface PosCorteCaja {
  id: string;
  turnoCajaId: string;
  /** Lo que el cajero contó (se captura ANTES de ver lo esperado). */
  contadoEfectivo: number;
  /** Fondo inicial + pagos en efectivo − retiros del turno. */
  esperadoEfectivo: number;
  esperadoTerminal: number;
  esperadoTransferencia: number;
  /** contadoEfectivo - esperadoEfectivo (sobrante positivo, faltante negativo). */
  diferencia: number;
  cerradoPor: string;
  createdAt: string; // ISO
  /** Desglose del esperado en efectivo (solo en el cálculo local; la
   *  tabla de cortes guarda los totales, no este desglose). */
  fondoInicial?: number;
  pagosEfectivo?: number;
  totalRetiros?: number;
}

export interface PosRetiro {
  id: string;
  turnoCajaId: string;
  monto: number;
  motivo: string;
  retiradoPor: string;
  /** Doble confirmación: quien confirma debe ser distinto de quien retira. */
  confirmadoPor: string;
  confirmadoEn: string; // ISO
}

export type PosEstadoCambioTurno = 'pendiente' | 'aceptado' | 'rechazado';

export interface PosCambioTurno {
  id: string;
  turnoSalienteId?: string;
  turnoEntranteId?: string;
  solicitadoPor: string;
  aceptadoPor?: string;
  estado: PosEstadoCambioTurno;
  motivoRechazo?: string;
  creadoEn: string; // ISO
  resueltoEn?: string; // ISO
}

export interface PosAuditoriaEvento {
  id: string;
  actor: string;
  accion: string;
  entidad: string;
  entidadId?: string;
  detalle: Record<string, unknown>;
  hashPrevio?: string;
  hashActual?: string;
  createdAt: string; // ISO
}

/** Snapshot inalterable de un "Borrar y cerrar". Solo lo ve el admin. */
export interface PosRegistroBorrado {
  id: string;
  cuentaId?: string;
  usuario: string;
  inicioEn: string; // ISO
  cierreEn: string; // ISO
  dispositivo?: string;
  montoTotalEsperado: number;
  /** Copia completa: consulta, receta, estudios, venta, servicios,
   *  conceptos y monto total esperado. */
  snapshot: PosSnapshotBorrado;
  createdAt: string; // ISO
}

export interface PosSnapshotBorrado {
  folioCuenta?: string;
  paciente?: string;
  tutor?: string;
  trabajador: string;
  consulta?: { sintomas?: string; notas?: string; receta?: string };
  cargos: Array<{ descripcion: string; cantidad: number; precioUnitario: number; subtotal: number; origen: string }>;
  pagos: Array<{ metodo: string; monto: number }>;
  descuentos: Array<{ tipo: string; monto: number; motivo: string }>;
  /** Reversas de cargos (movimientos tipo reversa), si hubo. */
  reversas?: Array<{ cargoId?: string; monto: number; motivo?: string }>;
  montoTotalEsperado: number;
  montoTotalCobrado: number;
}

export interface PosPerfilTrabajador {
  userKey: string;
  nombreMostrar: string;
  cedulaProfesional?: string;
  titulo: string;
  activo: boolean;
}

export interface PosMedicamento {
  id: string;
  conceptoId?: string;
  nombreComercial?: string;
  principioActivo: string;
  presentacion?: string;
  concentracion?: string;
  dosisHabitual?: string;
  via?: string;
  requiereReceta: boolean;
  activo: boolean;
}

/** Evento unificado para el reporte de trabajadores (solo admin). */
export type PosEventoTrabajador =
  | { tipo: 'cuenta_cobrada'; fecha: string; trabajador: string; folio: string; paciente?: string; monto: number; metodoPago?: string }
  | { tipo: 'cuenta_cancelada'; fecha: string; trabajador: string; folio: string; paciente?: string; monto: number; motivo: string; sospechoso?: boolean }
  | { tipo: 'borrar_y_cerrar'; fecha: string; trabajador: string; folio: string; paciente?: string; monto: number; inicioEn: string; cierreEn: string; sospechoso: boolean }
  | { tipo: 'corte_con_diferencia'; fecha: string; trabajador: string; folio: string; monto: number; diferencia: number; sospechoso: boolean }
  | { tipo: 'retiro'; fecha: string; trabajador: string; folio: string; monto: number; motivo: string };

/** Roles del sistema React (los de authService/rbacService). */
export type PosRolUsuario = 'Administrador' | 'Veterinario' | 'Recepcion';
