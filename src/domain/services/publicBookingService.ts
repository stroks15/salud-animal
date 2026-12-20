/// <reference types="vite/client" />
/**
 * Portal público de citas de la Clínica Veterinaria Salud Animal.
 *
 * Habla SOLO con las funciones RPC públicas de la migración 0006
 * (aún no aplicada al momento de escribir esto). Nunca lee tablas
 * directamente: así el navegador no puede ver datos de otros pacientes.
 *
 * Contrato RPC asumido (Supabase / PostgREST):
 *  - salud_animal_disponibilidad_publica(p_fecha date)
 *      -> filas { hora text, disponible boolean }
 *  - salud_animal_agendar_cita_publica(p_tutor_nombre, p_tutor_telefono,
 *      p_mascota_nombre, p_especie, p_raza, p_motivo, p_fecha, p_hora,
 *      p_idempotency_key)
 *      -> { cita_id, folio, fecha, hora, estado, token }
 *  - salud_animal_consultar_cita_publica(p_token, p_telefono)
 *      -> { folio, tutor_nombre, mascota_nombre, especie, raza, motivo,
 *           fecha, hora, estado, puede_modificar }
 *  - salud_animal_cancelar_cita_publica(p_token, p_telefono, p_motivo)
 *      -> { folio, estado }
 *  - salud_animal_reagendar_cita_publica(p_token, p_telefono, p_fecha, p_hora)
 *      -> { folio, fecha, hora, estado }
 *  - salud_animal_registrar_urgencia_publica(p_tutor_nombre,
 *      p_tutor_telefono, p_mascota_nombre, p_descripcion)
 *      -> { alerta_id, estado }
 *
 * Las RPC que devuelven una sola fila pueden llegar como objeto o como
 * arreglo de una fila según cómo se declaren en Postgres; este servicio
 * acepta ambas formas. Los campos opcionales (raza, motivo de
 * cancelación) se envían como null cuando van vacíos.
 *
 * Reglas de negocio (la RPC es la autoridad final; aquí se validan antes
 * para dar mensajes amables sin gastar una llamada):
 *  - Confirmación automática al agendar.
 *  - Consultas de 60 minutos, lunes a sábado de 08:00 a 19:00;
 *    último inicio 18:00. Domingo no hay consultas (solo urgencias).
 *  - Horizonte de reserva: 30 días.
 *  - Cancelar o reagendar hasta 2 horas antes de la cita.
 *  - Todas las fechas se calculan en America/Mexico_City.
 *
 * Feature flag: VITE_PUBLIC_BOOKING_ENABLED debe ser 'true' para que la
 * página pública llame a las RPC; en cualquier otro caso muestra un
 * aviso de no disponible.
 */

import { supabase } from '../supabaseClient';
import {
  AJUSTES_POR_DEFECTO,
  DURACION_CITA_MINUTOS_POR_DEFECTO,
  horaAMinutos
} from '../../config/ajustesClinica';

export const CLINIC_TIME_ZONE = 'America/Mexico_City';
// Horario y duración desde la fuente única de ajustes (valores por
// defecto). OJO: el portal público NO lee el borrador local de Ajustes:
// corre en el navegador del cliente y la autoridad final es la RPC de la
// migración 0006; cuando exista la tabla de ajustes (migración 0009
// propuesta), la RPC deberá leer de ahí.
export const BOOKING_OPEN_MINUTES = horaAMinutos(AJUSTES_POR_DEFECTO.horario.horaApertura); // 08:00
export const BOOKING_LAST_START_MINUTES =
  horaAMinutos(AJUSTES_POR_DEFECTO.horario.horaCierre) - DURACION_CITA_MINUTOS_POR_DEFECTO; // 18:00 (termina 19:00)
export const CONSULT_DURATION_MINUTES = DURACION_CITA_MINUTOS_POR_DEFECTO;
export const BOOKING_HORIZON_DAYS = 30;
export const MODIFY_CUTOFF_MINUTES = 2 * 60; // cancelar/reagendar hasta 2 h antes

/** ¿El portal público está encendido? Solo 'true' lo enciende. */
export function isPublicBookingEnabled(
  value: string | undefined = import.meta.env.VITE_PUBLIC_BOOKING_ENABLED
): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface PublicSlot {
  /** Hora de inicio en formato HH:MM (24 h). */
  hora: string;
  disponible: boolean;
}

export interface PublicBookingInput {
  tutorNombre: string;
  tutorTelefono: string;
  mascotaNombre: string;
  especie: string;
  raza?: string;
  motivo: string;
  /** Fecha ISO YYYY-MM-DD. */
  fecha: string;
  /** Hora de inicio HH:MM. */
  hora: string;
  /** Campo trampa anti-bots: debe llegar vacío. */
  honeypot?: string;
  /** Aceptación del aviso de privacidad. */
  aceptaPrivacidad: boolean;
}

export interface PublicBookingConfirmation {
  citaId: string;
  folio: string;
  fecha: string;
  hora: string;
  estado: string;
  token: string;
  /** Ruta relativa para gestionar la cita: /cita/<token>. */
  managePath: string;
}

export interface PublicAppointment {
  folio: string;
  tutorNombre: string;
  mascotaNombre: string;
  especie: string;
  raza: string;
  motivo: string;
  fecha: string;
  hora: string;
  estado: string;
  puedeModificar: boolean;
}

export interface PublicEmergencyInput {
  tutorNombre: string;
  tutorTelefono: string;
  mascotaNombre: string;
  descripcion: string;
  honeypot?: string;
  aceptaPrivacidad: boolean;
}

export interface PublicEmergencyConfirmation {
  alertaId: string;
  estado: string;
}

export type PublicBookingFieldErrors = Partial<
  Record<
    | 'tutorNombre'
    | 'tutorTelefono'
    | 'mascotaNombre'
    | 'especie'
    | 'motivo'
    | 'fecha'
    | 'hora'
    | 'aceptaPrivacidad'
    | 'descripcion'
    | 'formulario',
    string
  >
>;

/** Cliente mínimo necesario: permite inyectar un mock en los tests. */
export interface PublicBookingRpcClient {
  rpc: (
    fn: string,
    params: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
}

const defaultClient = supabase as unknown as PublicBookingRpcClient;

// ---------------------------------------------------------------------------
// Teléfono (México, 10 dígitos)
// ---------------------------------------------------------------------------

/**
 * Normaliza un teléfono mexicano a 10 dígitos.
 * Acepta espacios, guiones, paréntesis y prefijos +52 / 52 / 521.
 * Devuelve '' si no se puede normalizar.
 */
export function normalizePhoneMX(raw: string | null | undefined): string {
  let digits = (raw || '').replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('521')) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('52')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits.length === 10 ? digits : '';
}

export function isValidPhoneMX(raw: string | null | undefined): boolean {
  const digits = normalizePhoneMX(raw);
  // 10 dígitos y el primero no puede ser 0 ni 1 (no es lada válida).
  return digits.length === 10 && digits[0] >= '2';
}

/** Formato de lectura: 55 7958 0706. Si no es válido devuelve el original. */
export function formatPhoneMX(raw: string | null | undefined): string {
  const digits = normalizePhoneMX(raw);
  if (!digits) return (raw || '').trim();
  return `${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`;
}

// ---------------------------------------------------------------------------
// Fechas en America/Mexico_City
// ---------------------------------------------------------------------------

interface MexicoCityParts {
  fecha: string; // YYYY-MM-DD
  minutosDelDia: number;
}

function mexicoCityParts(now: Date): MexicoCityParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return {
    fecha: `${get('year')}-${get('month')}-${get('day')}`,
    minutosDelDia: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** Fecha de hoy (YYYY-MM-DD) en la zona horaria de la clínica. */
export function todayInMexicoCity(now: Date = new Date()): string {
  return mexicoCityParts(now).fecha;
}

export function isValidIsoDate(isoDate: string | null | undefined): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return (
    date.getUTCFullYear() === Number(y) &&
    date.getUTCMonth() === Number(m) - 1 &&
    date.getUTCDate() === Number(d)
  );
}

/** Suma días a una fecha ISO sin depender de la zona horaria local. */
export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Día de semana de una fecha ISO: 0 = domingo … 6 = sábado. */
export function dayOfWeekIso(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isSundayIso(isoDate: string): boolean {
  return isValidIsoDate(isoDate) && dayOfWeekIso(isoDate) === 0;
}

/** Fecha mínima reservable: hoy en America/Mexico_City. */
export function minBookingDate(now: Date = new Date()): string {
  return todayInMexicoCity(now);
}

/** Fecha máxima reservable: hoy + 30 días. */
export function maxBookingDate(now: Date = new Date()): string {
  return addDaysIso(todayInMexicoCity(now), BOOKING_HORIZON_DAYS);
}

/**
 * Valida una fecha de reserva. Devuelve el mensaje de error en español
 * o null si la fecha es reservable.
 */
export function validateBookingDate(fecha: string, now: Date = new Date()): string | null {
  if (!fecha) return 'Elige el día de la cita.';
  if (!isValidIsoDate(fecha)) return 'Esa fecha no es válida. Revisa el día elegido.';
  if (fecha < minBookingDate(now)) return 'Esa fecha ya pasó. Elige un día a partir de hoy.';
  if (fecha > maxBookingDate(now)) {
    return `Solo puedes agendar con hasta ${BOOKING_HORIZON_DAYS} días de anticipación.`;
  }
  if (isSundayIso(fecha)) {
    return 'Los domingos no hay consultas, solo urgencias las 24 horas. Elige de lunes a sábado.';
  }
  return null;
}

/** Normaliza '8:00', '08:00:00' a '08:00'. Devuelve '' si no es hora válida. */
export function normalizeHora(raw: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((raw || '').trim());
  if (!match) return '';
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function horaToMinutes(hora: string): number {
  const normalized = normalizeHora(hora);
  if (!normalized) return NaN;
  const [h, m] = normalized.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Valida la hora de inicio: lunes a sábado 08:00–19:00, consulta de
 * 60 minutos, último inicio 18:00, inicios en punto o y media.
 */
export function validateBookingTime(hora: string): string | null {
  if (!hora) return 'Elige un horario disponible.';
  const minutes = horaToMinutes(hora);
  if (Number.isNaN(minutes)) return 'Ese horario no es válido.';
  if (minutes % 30 !== 0) return 'Las citas inician en punto o y media (por ejemplo 10:00 o 10:30).';
  if (minutes < BOOKING_OPEN_MINUTES || minutes > BOOKING_LAST_START_MINUTES) {
    return 'Las consultas son de lunes a sábado de 08:00 a 19:00; la última cita inicia a las 18:00.';
  }
  return null;
}

/** ¿Ese horario de hoy ya pasó (en hora de la clínica)? */
export function isSlotInPast(fecha: string, hora: string, now: Date = new Date()): boolean {
  const parts = mexicoCityParts(now);
  if (fecha < parts.fecha) return true;
  if (fecha > parts.fecha) return false;
  const minutes = horaToMinutes(hora);
  return !Number.isNaN(minutes) && minutes <= parts.minutosDelDia;
}

/**
 * ¿Todavía se puede cancelar o reagendar? Hasta 2 horas antes.
 * La RPC vuelve a validarlo; esto solo decide qué mostrar en pantalla.
 */
export function canModifyAppointment(fecha: string, hora: string, now: Date = new Date()): boolean {
  if (!isValidIsoDate(fecha)) return false;
  const minutes = horaToMinutes(hora);
  if (Number.isNaN(minutes)) return false;
  const parts = mexicoCityParts(now);
  // Diferencia en "minutos de reloj de pared" de la clínica: exacta para
  // comparar contra el límite de 2 horas sin pelear con zonas horarias.
  const dayDiff =
    (Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${parts.fecha}T00:00:00Z`)) / 86400000;
  const minutesUntil = dayDiff * 1440 + minutes - parts.minutosDelDia;
  return minutesUntil >= MODIFY_CUTOFF_MINUTES;
}

/** Fecha larga en español para mostrar, ej. "martes 16 de diciembre de 2026". */
export function formatFechaLarga(fecha: string): string {
  if (!isValidIsoDate(fecha)) return fecha || '';
  return new Intl.DateTimeFormat('es-MX', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${fecha}T12:00:00Z`));
}

/** Hora de lectura, ej. "10:30 a. m." */
export function formatHora(hora: string): string {
  const minutes = horaToMinutes(hora);
  if (Number.isNaN(minutes)) return hora || '';
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h24 < 12 ? 'a. m.' : 'p. m.';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

const ESTADO_LABELS: Record<string, string> = {
  confirmed: 'Confirmada',
  confirmada: 'Confirmada',
  pending: 'Pendiente de confirmación',
  pendiente: 'Pendiente de confirmación',
  reagendada: 'Reagendada',
  cancelled: 'Cancelada',
  cancelada: 'Cancelada',
  completed: 'Completada',
  completada: 'Completada',
  in_progress: 'En consulta',
  en_consulta: 'En consulta',
  no_show: 'No asistió',
  atendida: 'Atendida',
  no_asistio: 'No asistió',
  nueva: 'Nueva',
  vista: 'Vista',
  descartada: 'Descartada',
};

export function estadoCitaLabel(estado: string | null | undefined): string {
  const key = (estado || '').trim().toLowerCase();
  return ESTADO_LABELS[key] || (estado ? estado : 'Sin estado');
}

export function isCancelledEstado(estado: string | null | undefined): boolean {
  const key = (estado || '').trim().toLowerCase();
  return key === 'cancelada' || key === 'cancelled';
}

// ---------------------------------------------------------------------------
// Validación de formularios
// ---------------------------------------------------------------------------

const MAX_NOMBRE = 80;
const MAX_TEXTO = 500;

function validatePersonAndPet(
  input: { tutorNombre: string; tutorTelefono: string; mascotaNombre: string },
  errors: PublicBookingFieldErrors
): void {
  if (!input.tutorNombre.trim()) errors.tutorNombre = 'Escribe tu nombre.';
  else if (input.tutorNombre.trim().length < 3) errors.tutorNombre = 'Escribe tu nombre completo.';
  else if (input.tutorNombre.trim().length > MAX_NOMBRE) errors.tutorNombre = 'Ese nombre es demasiado largo.';

  if (!input.tutorTelefono.trim()) errors.tutorTelefono = 'Escribe tu teléfono de 10 dígitos.';
  else if (!isValidPhoneMX(input.tutorTelefono)) {
    errors.tutorTelefono = 'Revisa tu teléfono: debe tener 10 dígitos, por ejemplo 55 1234 5678.';
  }

  if (!input.mascotaNombre.trim()) errors.mascotaNombre = 'Escribe el nombre de tu mascota.';
  else if (input.mascotaNombre.trim().length > MAX_NOMBRE) {
    errors.mascotaNombre = 'Ese nombre es demasiado largo.';
  }
}

export function validatePublicBookingInput(
  input: PublicBookingInput,
  now: Date = new Date()
): PublicBookingFieldErrors {
  const errors: PublicBookingFieldErrors = {};
  // Honeypot lleno = casi seguro un bot; mensaje genérico a propósito.
  if (input.honeypot && input.honeypot.trim()) {
    errors.formulario = 'No pudimos procesar tu solicitud. Inténtalo de nuevo o llámanos.';
    return errors;
  }
  validatePersonAndPet(input, errors);
  if (!input.especie.trim()) errors.especie = 'Elige la especie de tu mascota.';
  if (!input.motivo.trim()) errors.motivo = 'Cuéntanos brevemente el motivo de la consulta.';
  else if (input.motivo.trim().length > MAX_TEXTO) {
    errors.motivo = 'El motivo es demasiado largo; resúmelo en pocas palabras.';
  }
  const fechaError = validateBookingDate(input.fecha, now);
  if (fechaError) errors.fecha = fechaError;
  const horaError = validateBookingTime(input.hora);
  if (horaError) errors.hora = horaError;
  else if (!errors.fecha && isSlotInPast(input.fecha, input.hora, now)) {
    errors.hora = 'Ese horario de hoy ya pasó. Elige un horario más tarde u otro día.';
  }
  if (!input.aceptaPrivacidad) {
    errors.aceptaPrivacidad = 'Acepta el aviso de privacidad para poder agendar.';
  }
  return errors;
}

export function validatePublicEmergencyInput(
  input: PublicEmergencyInput
): PublicBookingFieldErrors {
  const errors: PublicBookingFieldErrors = {};
  if (input.honeypot && input.honeypot.trim()) {
    errors.formulario = 'No pudimos procesar tu solicitud. Llámanos de inmediato, por favor.';
    return errors;
  }
  validatePersonAndPet(input, errors);
  if (!input.descripcion.trim()) {
    errors.descripcion = 'Describe brevemente qué le pasa a tu mascota.';
  } else if (input.descripcion.trim().length > MAX_TEXTO) {
    errors.descripcion = 'La descripción es demasiado larga; resúmela en pocas palabras.';
  }
  if (!input.aceptaPrivacidad) {
    errors.aceptaPrivacidad = 'Acepta el aviso de privacidad para poder avisarnos.';
  }
  return errors;
}

export function hasFieldErrors(errors: PublicBookingFieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

// ---------------------------------------------------------------------------
// Idempotencia y enlace de gestión
// ---------------------------------------------------------------------------

/**
 * Llave de idempotencia para que un doble toque o un reintento de red no
 * cree dos citas. Usa crypto.randomUUID y cae a un UUID v4 manual.
 */
export function createIdempotencyKey(
  cryptoLike: Pick<Crypto, 'randomUUID' | 'getRandomValues'> | undefined =
    typeof crypto !== 'undefined' ? crypto : undefined
): string {
  if (cryptoLike && typeof cryptoLike.randomUUID === 'function') {
    try {
      return cryptoLike.randomUUID();
    } catch {
      // Sigue al respaldo manual.
    }
  }
  const bytes = new Uint8Array(16);
  if (cryptoLike && typeof cryptoLike.getRandomValues === 'function') {
    cryptoLike.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // versión 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variante RFC 4122
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function buildAppointmentManagePath(token: string): string {
  return `/cita/${encodeURIComponent((token || '').trim())}`;
}

export function buildAppointmentManageUrl(token: string, origin: string): string {
  return `${origin.replace(/\/$/, '')}${buildAppointmentManagePath(token)}`;
}

/** Extrae el token de una ruta /cita/<token>. Devuelve '' si no aplica. */
export function parseAppointmentTokenFromPath(pathname: string): string {
  const match = /^\/cita\/([^/?#]+)\/?$/.exec(pathname || '');
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

// ---------------------------------------------------------------------------
// Errores RPC en español amable
// ---------------------------------------------------------------------------

export class PublicBookingError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'PublicBookingError';
    this.code = code;
  }
}

const GENERIC_ERROR =
  'Algo salió mal de nuestro lado. Inténtalo de nuevo en unos minutos o llámanos y te ayudamos.';

/**
 * Traduce errores de la RPC a mensajes claros. Nunca expone el mensaje
 * crudo de Postgres ni confirma si un token existe (para no dar pistas
 * sobre citas de otras personas).
 */
export function mapPublicBookingError(error: unknown): PublicBookingError {
  if (error instanceof PublicBookingError) return error;
  const raw =
    error && typeof error === 'object'
      ? `${(error as { message?: string }).message || ''} ${(error as { details?: string }).details || ''}`
      : String(error || '');
  const msg = raw.toLowerCase();
  const code =
    error && typeof error === 'object' ? (error as { code?: string }).code : undefined;

  if (/ocupad|no disponible|ya (fue|está) reservad|slot|conflict|duplicate|unique/.test(msg)) {
    return new PublicBookingError(
      'Ese horario acaba de ocuparse. Elige otro horario disponible, por favor.',
      code
    );
  }
  if (/domingo|cerrad|fuera de horario|horario de consulta/.test(msg)) {
    return new PublicBookingError(
      'Ese día u horario no tiene consultas. Atendemos de lunes a sábado de 08:00 a 19:00; las urgencias son las 24 horas por teléfono.',
      code
    );
  }
  if (/2 horas|dos horas|anticipaci|demasiado tarde|ya no se puede (cancelar|reagendar|modificar)/.test(msg)) {
    return new PublicBookingError(
      'Ya no es posible cancelar o reagendar en línea porque faltan menos de 2 horas para la cita. Llámanos y te ayudamos.',
      code
    );
  }
  if (/fecha.*(pasad|anterior)|horizonte|30 días|demasiada anticipaci/.test(msg)) {
    return new PublicBookingError(
      `Elige una fecha entre hoy y los próximos ${BOOKING_HORIZON_DAYS} días, por favor.`,
      code
    );
  }
  if (/token|teléfono no coincide|telefono no coincide|no encontrada|not found|no existe/.test(msg)) {
    return new PublicBookingError(
      'No encontramos una cita con esos datos. Revisa que el enlace y tu teléfono sean los mismos que usaste al agendar.',
      code
    );
  }
  if (/teléfono|telefono|phone/.test(msg)) {
    return new PublicBookingError('Revisa tu teléfono: debe tener 10 dígitos.', code);
  }
  if (/rate|limit|demasiadas|too many|429/.test(msg)) {
    return new PublicBookingError(
      'Recibimos muchas solicitudes seguidas. Espera un minuto e inténtalo de nuevo, o llámanos.',
      code
    );
  }
  if (/fetch|network|conexión|conexion|timeout|failed to/.test(msg)) {
    return new PublicBookingError(
      'Parece que no hay conexión. Revisa tu internet e inténtalo de nuevo; si es urgente, llámanos.',
      code
    );
  }
  if (/cancelada|ya fue cancelada/.test(msg)) {
    return new PublicBookingError('Esta cita ya está cancelada.', code);
  }
  return new PublicBookingError(GENERIC_ERROR, code);
}

// ---------------------------------------------------------------------------
// Mapeo de filas RPC
// ---------------------------------------------------------------------------

type RpcRow = Record<string, unknown>;

function firstRow(data: unknown): RpcRow {
  if (Array.isArray(data)) return (data[0] as RpcRow) || {};
  if (data && typeof data === 'object') return data as RpcRow;
  return {};
}

function asText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function asFecha(value: unknown): string {
  return asText(value).slice(0, 10);
}

export function mapPublicSlotRow(row: RpcRow): PublicSlot {
  return {
    hora: normalizeHora(asText(row.hora)),
    disponible: row.disponible === true,
  };
}

export function mapBookingConfirmationRow(row: RpcRow): PublicBookingConfirmation {
  const token = asText(row.token ?? row.token_publico);
  return {
    citaId: asText(row.cita_id ?? row.turno_id),
    folio: asText(row.folio),
    fecha: asFecha(row.fecha),
    hora: normalizeHora(asText(row.hora)),
    estado: asText(row.estado),
    token,
    managePath: token ? buildAppointmentManagePath(token) : '',
  };
}

export function mapPublicAppointmentRow(row: RpcRow): PublicAppointment {
  return {
    folio: asText(row.folio),
    tutorNombre: asText(row.tutor_nombre),
    mascotaNombre: asText(row.mascota_nombre),
    especie: asText(row.especie),
    raza: asText(row.raza),
    motivo: asText(row.motivo),
    fecha: asFecha(row.fecha),
    hora: normalizeHora(asText(row.hora)),
    estado: asText(row.estado),
    puedeModificar: row.puede_modificar === true,
  };
}

// ---------------------------------------------------------------------------
// Llamadas RPC
// ---------------------------------------------------------------------------

async function callRpc(
  client: PublicBookingRpcClient,
  fn: string,
  params: Record<string, unknown>
): Promise<unknown> {
  let result: { data: unknown; error: { message?: string; code?: string } | null };
  try {
    result = await client.rpc(fn, params);
  } catch (err) {
    throw mapPublicBookingError(err);
  }
  if (result.error) throw mapPublicBookingError(result.error);
  return result.data;
}

/** Horarios de un día con su disponibilidad. No expone quién reservó. */
export async function fetchPublicAvailability(
  fecha: string,
  client: PublicBookingRpcClient = defaultClient
): Promise<PublicSlot[]> {
  const data = await callRpc(client, 'salud_animal_disponibilidad_publica', {
    p_fecha: fecha,
  });
  const rows = Array.isArray(data) ? (data as RpcRow[]) : [];
  return rows
    .map(mapPublicSlotRow)
    .filter((slot) => slot.hora)
    .sort((a, b) => horaToMinutes(a.hora) - horaToMinutes(b.hora));
}

/** Agenda con confirmación automática. Reutiliza la misma llave al reintentar. */
export async function createPublicAppointment(
  input: PublicBookingInput,
  idempotencyKey: string,
  client: PublicBookingRpcClient = defaultClient
): Promise<PublicBookingConfirmation> {
  const data = await callRpc(client, 'salud_animal_agendar_cita_publica', {
    p_tutor_nombre: input.tutorNombre.trim(),
    p_tutor_telefono: normalizePhoneMX(input.tutorTelefono),
    p_mascota_nombre: input.mascotaNombre.trim(),
    p_especie: input.especie.trim(),
    p_raza: input.raza?.trim() ? input.raza.trim() : null,
    p_motivo: input.motivo.trim(),
    p_fecha: input.fecha,
    p_hora: normalizeHora(input.hora),
    p_idempotency_key: idempotencyKey,
  });
  return mapBookingConfirmationRow(firstRow(data));
}

export async function fetchPublicAppointment(
  token: string,
  telefono: string,
  client: PublicBookingRpcClient = defaultClient
): Promise<PublicAppointment> {
  const data = await callRpc(client, 'salud_animal_consultar_cita_publica', {
    p_token: token.trim(),
    p_telefono: normalizePhoneMX(telefono),
  });
  const row = firstRow(data);
  if (!row || Object.keys(row).length === 0) {
    throw mapPublicBookingError(new Error('cita no encontrada'));
  }
  return mapPublicAppointmentRow(row);
}

export async function cancelPublicAppointment(
  token: string,
  telefono: string,
  motivo?: string,
  client: PublicBookingRpcClient = defaultClient
): Promise<{ folio: string; estado: string }> {
  const data = await callRpc(client, 'salud_animal_cancelar_cita_publica', {
    p_token: token.trim(),
    p_telefono: normalizePhoneMX(telefono),
    p_motivo: motivo?.trim() ? motivo.trim() : null,
  });
  const row = firstRow(data);
  return { folio: asText(row.folio), estado: asText(row.estado) || 'cancelada' };
}

export async function reschedulePublicAppointment(
  token: string,
  telefono: string,
  fecha: string,
  hora: string,
  client: PublicBookingRpcClient = defaultClient
): Promise<{ folio: string; fecha: string; hora: string; estado: string }> {
  const data = await callRpc(client, 'salud_animal_reagendar_cita_publica', {
    p_token: token.trim(),
    p_telefono: normalizePhoneMX(telefono),
    p_fecha: fecha,
    p_hora: normalizeHora(hora),
  });
  const row = firstRow(data);
  return {
    folio: asText(row.folio),
    fecha: asFecha(row.fecha) || fecha,
    hora: normalizeHora(asText(row.hora)) || normalizeHora(hora),
    estado: asText(row.estado),
  };
}

/**
 * Registra una urgencia para que la clínica la vea como alerta interna.
 * Esto NO sustituye la llamada: la pantalla siempre ofrece llamar ya.
 */
export async function registerPublicEmergency(
  input: PublicEmergencyInput,
  client: PublicBookingRpcClient = defaultClient
): Promise<PublicEmergencyConfirmation> {
  const data = await callRpc(client, 'salud_animal_registrar_urgencia_publica', {
    p_tutor_nombre: input.tutorNombre.trim(),
    p_tutor_telefono: normalizePhoneMX(input.tutorTelefono),
    p_mascota_nombre: input.mascotaNombre.trim(),
    p_descripcion: input.descripcion.trim(),
  });
  const row = firstRow(data);
  return { alertaId: asText(row.alerta_id), estado: asText(row.estado) || 'pendiente' };
}
