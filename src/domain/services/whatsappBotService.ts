/**
 * Motor del bot de WhatsApp de la Clínica Veterinaria Salud Animal.
 *
 * Funciones puras y testeables: la máquina de estados del agendamiento,
 * la detección de urgencias y las respuestas de información no hacen
 * llamadas de red ni usan credenciales. La única parte con efectos es
 * loadBotConfig / saveBotConfig, que leen y escriben localStorage.
 *
 * Datos de la clínica (verificados en README.md y src/config/clinic.ts):
 * José Bernardo Couto 226, México segunda sección, 57620 Cdad.
 * Nezahualcóyotl, Méx. · Tel. 55 7958 0706 · Consultas Lun–Sáb 08:00–19:00
 * · Urgencias 24 horas, todos los días.
 */

import {
  calculateEndTime,
  formatDateToISO,
  generateTimeSlots,
  isSlotOccupiedByAppointment,
} from './agendaService';
import {
  formatAvailabilityMessage,
  getFreeSlots,
  isSlotFree,
} from './availabilityService';
import {
  getTutorPhoneForAppointment,
  parseReminderReply,
} from './reminderService';
import { getSurgeryStatusLabel } from './surgeryStatusService';
import {
  evaluatePatientVaccineSchedule,
  VACCINE_SCHEDULE_STATUS_LABELS,
} from './vaccineScheduleService';
import type { MedicalAppointment, Patient, VaccineCatalogItem, VaccineDosis } from '../types';

export const BOT_CONFIG_STORAGE_KEY = 'salud_animal_whatsapp_bot_config';

/** Palabras que marcan una urgencia veterinaria. */
export const DEFAULT_URGENCY_KEYWORDS: string[] = [
  'urgencia',
  'emergencia',
  'sangre',
  'sangrando',
  'convulsión',
  'no respira',
  'atropellado',
  'atropellaron',
  'envenenado',
  'intoxicado',
  'fractura',
  'no se mueve',
  'desmayo',
  'vomita sangre',
  'ayuda',
  'grave',
];

export interface BotMessages {
  greeting: string;
  askPet: string;
  askReason: string;
  askDate: string;
  askTime: string;
  slotBusy: string;
  confirmBooking: string;
  bookingCreated: string;
  urgency: string;
  hours: string;
  services: string;
  prices: string;
  location: string;
  contact: string;
  fallback: string;
  unknownPet: string;
  availabilityAskDate: string;
  paymentMethods: string;
  surgeryAskPet: string;
  surgeryUnknown: string;
  vaccinesAskPet: string;
  vaccinesUnknown: string;
  cancelNone: string;
  cancelList: string;
  cancelAskConfirm: string;
  cancelDone: string;
  rescheduleList: string;
  rescheduleAskDate: string;
  rescheduleAskTime: string;
  rescheduleConfirm: string;
  rescheduleDone: string;
  reminderConfirmed: string;
  reminderCancelled: string;
  reminderRescheduleAskDate: string;
}

export interface BotConfig {
  enabled: boolean;
  urgencyKeywords: string[];
  messages: BotMessages;
}

export const DEFAULT_BOT_CONFIG: BotConfig = {
  enabled: true,
  urgencyKeywords: [...DEFAULT_URGENCY_KEYWORDS],
  messages: {
    greeting:
      '¡Hola! Soy el asistente virtual de la Clínica Veterinaria Salud Animal. ¿En qué puedo ayudarte? Puedes pedirme una cita, consultar horarios, servicios, precios o nuestra ubicación. Si es una urgencia, escríbeme qué le pasa a tu mascota.',
    askPet: '¿Para qué mascota es la cita? Dime su nombre.',
    askReason:
      '¿Cuál es el motivo de la consulta? Por ejemplo: revisión general, vacuna, vómitos, cojera…',
    askDate:
      '¿Para qué día quieres la cita? Puedes escribir "hoy", "mañana" o una fecha como 12/12/2026. Atendemos de lunes a sábado de 08:00 a 19:00.',
    askTime:
      '¿A qué hora? Atendemos de 08:00 a 19:00. Puedes escribir la hora como 10:00 o solo 10.',
    slotBusy:
      'Ese horario ya está ocupado. ¿Te sirve alguno de estos horarios libres?',
    confirmBooking:
      'Te confirmo la cita:\nMascota: {mascota}\nMotivo: {motivo}\nFecha: {fecha}\nHora: {hora}\n\n¿Confirmo la cita? Responde sí o no.',
    bookingCreated:
      '¡Listo! Tu cita quedó agendada:\nMascota: {mascota}\nMotivo: {motivo}\nFecha: {fecha}\nHora: {hora}\n\nTe esperamos en José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx. Si necesitas cambiarla o cancelarla, llámanos al 55 7958 0706.',
    urgency:
      'Esto suena a una urgencia. Por favor ven de inmediato a la clínica o llámanos ahora al 55 7958 0706. Atendemos urgencias las 24 horas, todos los días.\nDirección: José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx.\nMientras tanto, mantén a tu mascota tranquila y no le des medicamentos sin indicación veterinaria.',
    hours:
      'Nuestro horario de consulta es de lunes a sábado de 08:00 a 19:00. Las urgencias las atendemos las 24 horas, todos los días.',
    services:
      'Estos son nuestros servicios: urgencias 24 horas, consultas, vacunación, esterilización, peluquería y tienda de alimentos y accesorios.',
    prices:
      'Los precios varían según el servicio y el tamaño de tu mascota. Para darte el costo exacto, llámanos al 55 7958 0706 o escríbenos por aquí con el servicio que necesitas.',
    location:
      'Estamos en José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx. Puedes vernos en el mapa aquí: https://maps.app.goo.gl/WHg2VspmeGKHDkxG7',
    contact:
      'Puedes llamarnos o escribirnos por WhatsApp al 55 7958 0706. Estamos en José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx.',
    fallback:
      'Disculpa, no entendí tu mensaje. Puedo ayudarte a agendar una cita, o informarte sobre horarios, servicios, precios y ubicación. ¿Qué necesitas?',
    unknownPet:
      'No encontré a {mascota} en nuestros registros; la registraremos como mascota nueva al confirmar la cita.',
    availabilityAskDate:
      '¿Para qué día quieres consultar disponibilidad? Puedes escribir "hoy", "mañana" o una fecha como 12/12/2026. Atendemos de lunes a sábado de 08:00 a 19:00.',
    paymentMethods:
      'Aceptamos efectivo, tarjeta de débito y crédito, transferencia bancaria y pago con terminal de Mercado Pago en la clínica. ¿Te ayudo con algo más?',
    surgeryAskPet:
      'Claro, ¿de qué mascota quieres saber? Dime su nombre.',
    surgeryUnknown:
      'No encontré a {mascota} en nuestros registros. ¿Me confirmas el nombre de la mascota?',
    vaccinesAskPet:
      '¿De qué mascota quieres consultar las vacunas? Dime su nombre.',
    vaccinesUnknown:
      'No encontré a {mascota} en nuestros registros. ¿Me confirmas el nombre de la mascota?',
    cancelNone:
      'No encontré citas próximas a tu nombre. Si quieres agendar una, dime "quiero una cita".',
    cancelList:
      'Tienes estas citas próximas:\n{lista}\nResponde el número o el nombre de la mascota para cancelar.',
    cancelAskConfirm:
      '¿Cancelo esta cita?\nMascota: {mascota}\nFecha: {fecha}\nHora: {hora}\nResponde sí para cancelar o no para conservarla.',
    cancelDone:
      'Listo, tu cita para {mascota} del {fecha} a las {hora} quedó cancelada. Si quieres reagendar, dime "quiero una cita".',
    rescheduleList:
      'Tienes estas citas próximas:\n{lista}\nResponde el número o el nombre de la mascota para reprogramar.',
    rescheduleAskDate:
      '¿Para qué día quieres mover la cita de {mascota}? Puedes escribir "hoy", "mañana" o una fecha como 12/12/2026.',
    rescheduleAskTime:
      '¿A qué hora? Atendemos de 08:00 a 19:00.',
    rescheduleConfirm:
      'Te confirmo el cambio:\nMascota: {mascota}\nNueva fecha: {fecha}\nNueva hora: {hora}\n\n¿Confirmo el cambio? Responde sí o no.',
    rescheduleDone:
      '¡Listo! Tu cita para {mascota} quedó reprogramada para el {fecha} a las {hora}. Te esperamos en José Bernardo Couto 226, Nezahualcóyotl.',
    reminderConfirmed:
      '¡Perfecto! Tu cita quedó confirmada. Te esperamos en la clínica. Si necesitas cambiarla, escríbenos por aquí.',
    reminderCancelled:
      'Entendido, tu cita quedó cancelada. Si quieres reagendar, dime "quiero una cita".',
    reminderRescheduleAskDate:
      'Claro, ¿para qué día quieres mover tu cita? Puedes escribir "hoy", "mañana" o una fecha como 12/12/2026.',
  },
};

/**
 * Carga la configuración del bot desde localStorage. Si no hay nada
 * guardado (o el contenido está dañado), devuelve la configuración
 * por defecto. Nunca lanza excepciones.
 */
export function loadBotConfig(): BotConfig {
  try {
    if (typeof localStorage === 'undefined') return defaultBotConfigCopy();
    const raw = localStorage.getItem(BOT_CONFIG_STORAGE_KEY);
    if (!raw) return defaultBotConfigCopy();
    const parsed = JSON.parse(raw) as Partial<BotConfig>;
    if (!parsed || typeof parsed !== 'object') return defaultBotConfigCopy();
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_BOT_CONFIG.enabled,
      urgencyKeywords: Array.isArray(parsed.urgencyKeywords)
        ? parsed.urgencyKeywords
        : [...DEFAULT_BOT_CONFIG.urgencyKeywords],
      messages: {
        ...DEFAULT_BOT_CONFIG.messages,
        ...(parsed.messages ?? {}),
      },
    };
  } catch {
    return defaultBotConfigCopy();
  }
}

/** Guarda la configuración del bot en localStorage. Nunca lanza excepciones. */
export function saveBotConfig(config: BotConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(BOT_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Sin almacenamiento disponible: se ignora sin romper el flujo.
  }
}

function defaultBotConfigCopy(): BotConfig {
  return {
    enabled: DEFAULT_BOT_CONFIG.enabled,
    urgencyKeywords: [...DEFAULT_BOT_CONFIG.urgencyKeywords],
    messages: { ...DEFAULT_BOT_CONFIG.messages },
  };
}

/**
 * Normaliza un texto entrante: minúsculas, sin acentos (conserva la ñ),
 * espacios colapsados y sin espacios al inicio ni al final.
 */
export function normalizeIncomingText(text: string): string {
  if (typeof text !== 'string') return '';
  const ENYE_PLACEHOLDER = '\uE000';
  return text
    .toLowerCase()
    .replace(/ñ/g, ENYE_PLACEHOLDER)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(new RegExp(ENYE_PLACEHOLDER, 'g'), 'ñ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Detecta si un texto describe una urgencia veterinaria.
 * Insensible a mayúsculas y acentos. Devuelve las palabras clave
 * encontradas (con la forma en que están en la lista recibida).
 */
export function detectUrgency(
  text: string,
  keywords: string[]
): { isUrgent: boolean; matchedKeywords: string[] } {
  const normalized = normalizeIncomingText(text);
  if (!normalized || !Array.isArray(keywords) || keywords.length === 0) {
    return { isUrgent: false, matchedKeywords: [] };
  }

  const matchedKeywords: string[] = [];
  for (const keyword of keywords) {
    const normalizedKeyword = normalizeIncomingText(keyword);
    if (!normalizedKeyword) continue;
    const isPhrase = normalizedKeyword.includes(' ');
    const found = isPhrase
      ? normalized.includes(normalizedKeyword)
      : new RegExp(`\\b${escapeRegExp(normalizedKeyword)}\\b`).test(normalized);
    if (found) matchedKeywords.push(keyword);
  }

  return { isUrgent: matchedKeywords.length > 0, matchedKeywords };
}

const INFO_INTENTS: Array<{
  test: (normalized: string) => boolean;
  messageKey: keyof BotMessages;
}> = [
  {
    // Precios antes que servicios: "¿cuánto cuesta la vacuna?"
    test: (t) =>
      t.includes('precio') ||
      t.includes('costo') ||
      t.includes('cuesta') ||
      t.includes('cuestan') ||
      t.includes('cuanto cobran') ||
      t.includes('tarifa'),
    messageKey: 'prices',
  },
  {
    test: (t) =>
      t.includes('ubicacion') ||
      t.includes('direccion') ||
      t.includes('donde') ||
      t.includes('como llego') ||
      t.includes('como llegar') ||
      t.includes('donde queda') ||
      t.includes('donde estan'),
    messageKey: 'location',
  },
  {
    test: (t) =>
      t.includes('telefono') ||
      t.includes('numero de contacto') ||
      t.includes('contacto') ||
      t.includes('llamar') ||
      t.includes('marcar') ||
      t.includes('whatsapp'),
    messageKey: 'contact',
  },
  {
    test: (t) =>
      t.includes('horario') ||
      t.includes('abren') ||
      t.includes('cierran') ||
      t.includes('abierto') ||
      t.includes('atienden') ||
      t.includes('a que hora abren') ||
      t.includes('hasta que hora'),
    messageKey: 'hours',
  },
  {
    test: (t) =>
      t.includes('servicio') ||
      t.includes('que ofrecen') ||
      t.includes('que hacen') ||
      t.includes('vacuna') ||
      t.includes('esteriliz') ||
      t.includes('peluqueria') ||
      t.includes('estetica') ||
      t.includes('cirugia') ||
      t.includes('baño') ||
      t.includes('bano'),
    messageKey: 'services',
  },
];

/**
 * Devuelve la respuesta de información para un texto, o null si el texto
 * no expresa ninguna intención de información (horarios, servicios,
 * precios, ubicación o contacto).
 */
export function getInfoReply(text: string, config: BotConfig): string | null {
  const normalized = normalizeIncomingText(text);
  if (!normalized) return null;
  for (const intent of INFO_INTENTS) {
    if (intent.test(normalized)) {
      return config.messages[intent.messageKey];
    }
  }
  return null;
}

export type BotStep =
  | 'idle'
  | 'askPet'
  | 'askReason'
  | 'askDate'
  | 'askTime'
  | 'confirm'
  | 'askAvailabilityDate'
  | 'cancelChoose'
  | 'cancelConfirm'
  | 'rescheduleChoose'
  | 'rescheduleDate'
  | 'rescheduleTime'
  | 'rescheduleConfirm'
  | 'askSurgeryPet'
  | 'askVaccinePet'
  | 'reminderRescheduleDate'
  | 'reminderRescheduleTime'
  | 'reminderRescheduleConfirm';

export interface BotSession {
  step: BotStep;
  petName?: string;
  reason?: string;
  date?: string;
  time?: string;
  /** Cita que se está cancelando o reprogramando. */
  appointmentId?: string;
  /** Citas próximas del remitente (para elegir por número o mascota). */
  appointmentChoices?: MedicalAppointment[];
  /** Cita del recordatorio que se está respondiendo. */
  pendingReminderAppointmentId?: string;
}

export function createBotSession(): BotSession {
  return { step: 'idle' };
}

export interface BotContext {
  config: BotConfig;
  appointments: MedicalAppointment[];
  patients: Patient[];
  /** Fecha de referencia YYYY-MM-DD (hoy). Para tests; si no se da, se usa la fecha real. */
  today?: string;
  /** Teléfono del remitente (normalizado, solo dígitos con código MX 52). */
  senderPhone?: string;
  /** Cita sobre la que llegó un recordatorio y que el tutor está respondiendo. */
  pendingReminderAppointment?: MedicalAppointment;
  /** Dosis registradas (para consultar el esquema de vacunas de una mascota). */
  vaccineDoses?: VaccineDosis[];
  /** Catálogo de vacunas (reservado para mensajes con precios por vacuna). */
  vaccineCatalog?: VaccineCatalogItem[];
}

export interface BotProcessResult {
  reply: string;
  session: BotSession;
  completedBooking?: { petName: string; reason: string; date: string; time: string };
  isUrgent: boolean;
  matchedKeywords: string[];
  /** La cita que el tutor canceló (por recordatorio o por flujo de cancelación). */
  cancelledAppointmentId?: string;
  /** La cita que el tutor confirmó como respuesta a un recordatorio. */
  confirmedAppointmentId?: string;
  /** La cita reprogramada por el tutor (cancelación de recordatorio o flujo propio). */
  rescheduledAppointment?: { id: string; date: string; time: string };
  /** Acción del tutor como respuesta a un recordatorio de cita. */
  reminderAction?: 'confirmar' | 'cancelar' | 'reagendar';
}

const BOOKING_INTENT_WORDS = ['cita', 'agendar', 'turno', 'reservar', 'consulta'];
const CANCEL_WORDS = ['cancelar', 'salir'];
const YES_WORDS = ['si', 'confirmo', 'confirmar', 'correcto', 'de acuerdo', 'ok', 'vale', 'claro'];
const NO_WORDS = ['no', 'cambiar', 'corregir'];

function containsWord(normalized: string, word: string): boolean {
  return new RegExp(`\\b${escapeRegExp(word)}\\b`).test(normalized);
}

function formatDateEsShort(isoDate: string): string {
  const parts = (isoDate || '').split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatAppointmentChoice(index: number, appt: MedicalAppointment): string {
  return `${index + 1}. ${appt.patientName} — ${formatDateEsShort(appt.date)} ${appt.time} (${appt.reason || 'Consulta'})`;
}

function formatAppointmentList(appointments: MedicalAppointment[]): string {
  return appointments.map((a, i) => formatAppointmentChoice(i, a)).join('\n');
}

/**
 * Citas próximas vigentes de un teléfono, ordenadas por fecha y hora.
 * Si no hay teléfono, devuelve [] (no se adivina de quién es la cita).
 */
function findUpcomingAppointmentsForSender(
  context: BotContext
): MedicalAppointment[] {
  if (!context.senderPhone) return [];
  const now = new Date(`${getTodayIso(context)}T00:00:00`);
  const list: MedicalAppointment[] = [];
  for (const appt of context.appointments) {
    if (appt.status !== 'pending' && appt.status !== 'confirmed') continue;
    const phone = getTutorPhoneForAppointment(appt, context.patients);
    if (!phone || phone !== context.senderPhone) continue;
    const ms = new Date(`${appt.date}T${appt.time || '00:00'}:00`).getTime();
    if (!isNaN(ms) && ms >= now.getTime()) list.push(appt);
  }
  return list.sort((a, b) =>
    `${a.date} ${a.time || ''}`.localeCompare(`${b.date} ${b.time || ''}`)
  );
}

function pickAppointmentFromChoice(
  text: string,
  choices: MedicalAppointment[]
): MedicalAppointment | null {
  if (!choices || choices.length === 0) return null;
  const normalized = normalizeIncomingText(text);
  const asNumber = /^(\d{1,2})$/.exec(normalized);
  if (asNumber) {
    const index = Number(asNumber[1]) - 1;
    if (index >= 0 && index < choices.length) return choices[index];
    return null;
  }
  const byPet = choices.find((a) =>
    normalizeIncomingText(a.patientName).includes(normalized) ||
    normalized.includes(normalizeIncomingText(a.patientName))
  );
  return byPet || null;
}

function isGreeting(normalized: string): boolean {
  return (
    normalized === 'hola' ||
    normalized.startsWith('hola,') ||
    normalized.startsWith('hola!') ||
    normalized.startsWith('buenos dias') ||
    normalized.startsWith('buenas tardes') ||
    normalized.startsWith('buenas noches') ||
    normalized.startsWith('que tal') ||
    normalized.startsWith('qué tal')
  );
}

function isAvailabilityIntent(normalized: string): boolean {
  return (
    normalized.includes('disponib') ||
    normalized.includes('hay lugar') ||
    normalized.includes('tienen lugar') ||
    normalized.includes('horarios libres') ||
    normalized.includes('hueco') ||
    normalized.includes('lugar libre') ||
    normalized.includes('hay cita') ||
    normalized.includes('tienen espacio')
  );
}

function isCancelAppointmentIntent(normalized: string): boolean {
  return (
    normalized.includes('cancelar') &&
    (normalized.includes('cita') || normalized.includes('turno') || normalized.includes('reserva'))
  );
}

function isRescheduleIntent(normalized: string): boolean {
  return (
    normalized.includes('reprogramar') ||
    normalized.includes('reagendar') ||
    normalized.includes('cambiar mi cita') ||
    normalized.includes('cambiar la cita') ||
    normalized.includes('cambiar la fecha') ||
    normalized.includes('cambiar la hora') ||
    normalized.includes('mover mi cita') ||
    normalized.includes('mover la cita')
  );
}

function isSurgeryStatusIntent(normalized: string): boolean {
  return (
    normalized.includes('como esta') ||
    normalized.includes('cómo está') ||
    normalized.includes('estado de') ||
    normalized.includes('operaron') ||
    normalized.includes('como va') ||
    normalized.includes('cómo va')
  );
}

function isVaccineStatusIntent(normalized: string): boolean {
  if (!normalized.includes('vacuna')) return false;
  return (
    normalized.includes('falta') ||
    normalized.includes('pendiente') ||
    normalized.includes('le toca') ||
    normalized.includes('al dia') ||
    normalized.includes('vencid') ||
    normalized.includes('que vacunas')
  );
}

function isPaymentIntent(normalized: string): boolean {
  return (
    normalized.includes('aceptan tarjeta') ||
    normalized.includes('aceptan efectivo') ||
    normalized.includes('formas de pago') ||
    normalized.includes('como pago') ||
    normalized.includes('cómo pago') ||
    normalized.includes('mercado pago') ||
    normalized.includes('con tarjeta') ||
    normalized.includes('con transferencia')
  );
}

/** Extrae una fecha ("hoy", "mañana" o dd/mm) de un texto libre. */
function extractDateFromText(text: string, todayIso: string): string | null {
  const normalized = normalizeIncomingText(text);
  if (!normalized) return null;
  if (/\bhoy\b/.test(normalized)) return todayIso;
  if (/\bmañana\b/.test(normalized) || /\bmanana\b/.test(normalized)) {
    return addDaysIso(todayIso, 1);
  }
  const shortMatch = /(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?/.exec(normalized);
  if (shortMatch) {
    const day = Number(shortMatch[1]);
    const month = Number(shortMatch[2]);
    let year = Number(todayIso.slice(0, 4));
    if (shortMatch[3]) {
      year = shortMatch[3].length === 2 ? 2000 + Number(shortMatch[3]) : Number(shortMatch[3]);
    }
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

/** Respuesta del bot con el estado de cirugía de una mascota. */
function buildSurgeryStatusReply(patient: Patient): string {
  const status = patient.surgeryStatus;
  if (!status) {
    return (
      `No tenemos registrada ninguna cirugía en curso para ${patient.name}. ` +
      `Si lo operaron recientemente, llámanos al 55 7958 0706 y te confirmamos su estado.`
    );
  }
  const details: Record<string, string> = {
    en_espera:
      'Está en espera para entrar a cirugía; te avisaremos en cuanto entre a quirófano.',
    en_cirugia:
      'Ya está en cirugía; el veterinario te avisará en cuanto termine.',
    en_recuperacion:
      'Salió de cirugía y está en recuperación, estable y bajo observación. Te avisaremos cuando esté listo para irse a casa.',
    alta: '¡Ya recibió el alta! Puedes venir por él/ella a la clínica.',
  };
  return `Estado de ${patient.name}: ${getSurgeryStatusLabel(status)}. ${details[status] || ''}`;
}

/** Respuesta del bot con el semáforo de vacunas de una mascota. */
function buildVaccineStatusReply(
  patient: Patient,
  context: BotContext
): string {
  const evaluation = evaluatePatientVaccineSchedule(
    patient,
    context.vaccineDoses || [],
    getTodayIso(context)
  );
  const pending = evaluation.rows.filter(
    (r) => r.status === 'vencido' || r.status === 'faltante' || r.status === 'proximo'
  );
  const lines = evaluation.rows
    .map((r) => {
      const label = VACCINE_SCHEDULE_STATUS_LABELS[r.status];
      const due = r.dueDate ? ` (toca el ${formatDateEsShort(r.dueDate)})` : '';
      return `• ${r.name}: ${label}${due}`;
    })
    .join('\n');
  const breedLine = evaluation.breedNote ? `\nNota: ${evaluation.breedNote}` : '';
  if (pending.length === 0) {
    return `Vacunas de ${patient.name}:\n${lines}\n¡Está al día!${breedLine}`;
  }
  return (
    `Vacunas de ${patient.name}:\n${lines}\n\n` +
    `¿Quieres agendar una cita para ponerlo al día? Dime "quiero una cita".${breedLine}`
  );
}

function findPatientByName(patients: Patient[], name: string): Patient | undefined {
  const clean = normalizeIncomingText(name || '');
  if (!clean) return undefined;
  return patients.find((p) => normalizeIncomingText(p.name) === clean);
}

function fillTemplate(
  template: string,
  values: { mascota?: string; motivo?: string; fecha?: string; hora?: string }
): string {
  return template
    .replace('{mascota}', values.mascota ?? '')
    .replace('{motivo}', values.motivo ?? '')
    .replace('{fecha}', values.fecha ?? '')
    .replace('{hora}', values.hora ?? '');
}

function getTodayIso(context: BotContext): string {
  return context.today ?? formatDateToISO(new Date());
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + days);
  return formatDateToISO(d);
}

function isValidIsoDate(isoDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return (
    date.getFullYear() === Number(y) &&
    date.getMonth() === Number(m) - 1 &&
    date.getDate() === Number(d)
  );
}

function isSundayIso(isoDate: string): boolean {
  return new Date(`${isoDate}T12:00:00`).getDay() === 0;
}

/**
 * Interpreta una fecha escrita por el tutor: "hoy", "mañana", "dd/mm",
 * "dd-mm" o "YYYY-MM-DD". Devuelve la fecha en YYYY-MM-DD o null si no
 * se pudo interpretar o no es una fecha real.
 */
export function parseBotDate(text: string, todayIso: string): string | null {
  const normalized = normalizeIncomingText(text);
  if (!normalized) return null;

  if (normalized === 'hoy' || normalized.startsWith('hoy ')) return todayIso;
  if (normalized === 'mañana' || normalized === 'manana' || normalized.startsWith('mañana ') || normalized.startsWith('manana ')) {
    return addDaysIso(todayIso, 1);
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (isoMatch) {
    const iso = isoMatch[0];
    return isValidIsoDate(iso) ? iso : null;
  }

  const shortMatch = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(normalized);
  if (shortMatch) {
    const day = Number(shortMatch[1]);
    const month = Number(shortMatch[2]);
    let year = Number(todayIso.slice(0, 4));
    if (shortMatch[3]) {
      year = shortMatch[3].length === 2 ? 2000 + Number(shortMatch[3]) : Number(shortMatch[3]);
    }
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }

  return null;
}

/**
 * Interpreta una hora escrita por el tutor: "HH:MM", "H:MM" o solo la
 * hora ("10" = 10:00). Devuelve "HH:MM" o null si no se pudo interpretar.
 */
export function parseBotTime(text: string): string | null {
  const normalized = normalizeIncomingText(text);
  if (!normalized) return null;
  const match = /^(\d{1,2})(?::(\d{2}))?$/.exec(normalized);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

const OPEN_MINUTES = 8 * 60; // 08:00
const CLOSE_MINUTES = 19 * 60; // 19:00

function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** ¿El horario pedido choca con alguna cita médica vigente ese día? (60 min por defecto). */
function isTimeBusy(
  date: string,
  time: string,
  appointments: MedicalAppointment[]
): boolean {
  const requestedEnd = calculateEndTime(time, 60);
  return appointments.some((appt) => {
    if (appt.date !== date || appt.status === 'cancelled') return false;
    // La cita existente cubre la hora pedida…
    if (isSlotOccupiedByAppointment(time, appt.time, appt.endTime, 60).isOccupied) return true;
    // …o empieza dentro de la hora pedida (60 min).
    if (isSlotOccupiedByAppointment(appt.time, time, requestedEnd, 60).isOccupied) return true;
    return false;
  });
}

/** Las siguientes horas libres ese día, después de la hora pedida. */
function nextFreeSlots(
  date: string,
  afterTime: string,
  appointments: MedicalAppointment[],
  count = 3
): string[] {
  return generateTimeSlots(8, 19, 30)
    .filter((slot) => slot > afterTime && !isTimeBusy(date, slot, appointments))
    .slice(0, count);
}

function idleResult(reply: string, session: BotSession): BotProcessResult {
  return { reply, session, isUrgent: false, matchedKeywords: [] };
}

/**
 * Procesa un mensaje entrante de WhatsApp y avanza la máquina de estados
 * del bot. Función pura: no modifica la sesión recibida, devuelve una
 * nueva. La urgencia tiene prioridad sobre todo lo demás; las respuestas
 * a recordatorios (CONFIRMAR / CANCELAR / REAGENDAR) tienen prioridad
 * sobre el resto de intenciones cuando hay una cita recordada.
 */
export function processBotMessage(
  text: string,
  session: BotSession,
  context: BotContext
): BotProcessResult {
  const { config } = context;
  const normalized = normalizeIncomingText(text);
  const messages = config.messages;

  // 1. Urgencia: prioridad sobre todo, sin avanzar el flujo.
  const urgency = detectUrgency(text, config.urgencyKeywords);
  if (urgency.isUrgent) {
    return {
      reply: config.messages.urgency,
      session: { ...session },
      isUrgent: true,
      matchedKeywords: urgency.matchedKeywords,
    };
  }

  // 2. Respuesta a un recordatorio de cita (CONFIRMAR / CANCELAR / REAGENDAR).
  const pendingReminder = context.pendingReminderAppointment;
  if (pendingReminder && session.step === 'idle') {
    const action = parseReminderReply(text);
    if (action === 'confirmar') {
      return {
        reply: messages.reminderConfirmed,
        session: createBotSession(),
        isUrgent: false,
        matchedKeywords: [],
        confirmedAppointmentId: pendingReminder.id,
        reminderAction: 'confirmar',
      };
    }
    if (action === 'cancelar') {
      return {
        reply: messages.reminderCancelled,
        session: createBotSession(),
        isUrgent: false,
        matchedKeywords: [],
        cancelledAppointmentId: pendingReminder.id,
        reminderAction: 'cancelar',
      };
    }
    if (action === 'reagendar') {
      return idleResult(messages.reminderRescheduleAskDate, {
        step: 'reminderRescheduleDate',
        appointmentId: pendingReminder.id,
        petName: pendingReminder.patientName,
        pendingReminderAppointmentId: pendingReminder.id,
      });
    }
  }

  // 3. Cancelar / salir: reinicia la conversación en cualquier paso.
  // No se aplica cuando el mensaje es cancelar o reprogramar UNA CITA
  // (eso tiene su propio flujo más abajo).
  const isAppointmentCancelOrReschedule =
    isCancelAppointmentIntent(normalized) || isRescheduleIntent(normalized);
  if (
    !isAppointmentCancelOrReschedule &&
    CANCEL_WORDS.some((word) => containsWord(normalized, word))
  ) {
    return idleResult(config.messages.greeting, createBotSession());
  }

  switch (session.step) {
    case 'idle': {
      // Disponibilidad de horarios.
      if (isAvailabilityIntent(normalized)) {
        const todayIso = getTodayIso(context);
        const date = extractDateFromText(text, todayIso);
        if (date) {
          return idleResult(
            formatAvailabilityMessage(date, getFreeSlots(date, context.appointments)),
            { ...session }
          );
        }
        return idleResult(messages.availabilityAskDate, { step: 'askAvailabilityDate' });
      }

      // Cancelar una cita existente.
      if (isCancelAppointmentIntent(normalized)) {
        const upcoming = findUpcomingAppointmentsForSender(context);
        if (upcoming.length === 0) {
          return idleResult(messages.cancelNone, { ...session });
        }
        if (upcoming.length === 1) {
          const appt = upcoming[0];
          return idleResult(
            fillTemplate(messages.cancelAskConfirm, {
              mascota: appt.patientName,
              fecha: formatDateEsShort(appt.date),
              hora: appt.time,
            }),
            { step: 'cancelConfirm', appointmentId: appt.id, petName: appt.patientName }
          );
        }
        return idleResult(
          fillTemplate(messages.cancelList, { mascota: '', motivo: '', fecha: '', hora: '' }).replace(
            '{lista}',
            formatAppointmentList(upcoming)
          ),
          { step: 'cancelChoose', appointmentChoices: upcoming }
        );
      }

      // Reprogramar una cita existente.
      if (isRescheduleIntent(normalized)) {
        const upcoming = findUpcomingAppointmentsForSender(context);
        if (upcoming.length === 0) {
          return idleResult(messages.cancelNone, { ...session });
        }
        if (upcoming.length === 1) {
          const appt = upcoming[0];
          return idleResult(
            fillTemplate(messages.rescheduleAskDate, { mascota: appt.patientName }),
            { step: 'rescheduleDate', appointmentId: appt.id, petName: appt.patientName }
          );
        }
        return idleResult(
          fillTemplate(messages.rescheduleList, { mascota: '', motivo: '', fecha: '', hora: '' }).replace(
            '{lista}',
            formatAppointmentList(upcoming)
          ),
          { step: 'rescheduleChoose', appointmentChoices: upcoming }
        );
      }

      // Estado de una mascota en cirugía.
      if (isSurgeryStatusIntent(normalized)) {
        return idleResult(messages.surgeryAskPet, { step: 'askSurgeryPet' });
      }

      // Vacunas pendientes de una mascota.
      if (isVaccineStatusIntent(normalized)) {
        return idleResult(messages.vaccinesAskPet, { step: 'askVaccinePet' });
      }

      // Formas de pago.
      if (isPaymentIntent(normalized)) {
        return idleResult(messages.paymentMethods, { ...session });
      }

      // Información general (horarios, servicios, precios, ubicación).
      const infoReply = getInfoReply(text, config);
      if (infoReply) return idleResult(infoReply, { ...session });

      // Agendar cita.
      if (BOOKING_INTENT_WORDS.some((word) => containsWord(normalized, word))) {
        return idleResult(messages.askPet, { step: 'askPet' });
      }

      // Saludo.
      if (isGreeting(normalized)) {
        return idleResult(messages.greeting, { ...session });
      }

      return idleResult(messages.fallback, { ...session });
    }

    case 'askAvailabilityDate': {
      const todayIso = getTodayIso(context);
      const parsed = parseBotDate(text, todayIso) || extractDateFromText(text, todayIso);
      if (!parsed || parsed < todayIso) {
        return idleResult(messages.availabilityAskDate, { ...session });
      }
      return idleResult(
        formatAvailabilityMessage(parsed, getFreeSlots(parsed, context.appointments)),
        createBotSession()
      );
    }

    case 'askPet': {
      const petName = text.trim();
      if (!petName) return idleResult(messages.askPet, { ...session });
      const known = context.patients.some(
        (p) => normalizeIncomingText(p.name) === normalizeIncomingText(petName)
      );
      const next: BotSession = { ...session, step: 'askReason', petName };
      if (known) return idleResult(messages.askReason, next);
      return idleResult(
        `${fillTemplate(messages.unknownPet, { mascota: petName })} ${messages.askReason}`,
        next
      );
    }

    case 'askReason': {
      const reason = text.trim();
      if (!reason) return idleResult(messages.askReason, { ...session });
      return idleResult(messages.askDate, { ...session, step: 'askDate', reason });
    }

    case 'askDate': {
      const todayIso = getTodayIso(context);
      const parsed = parseBotDate(text, todayIso);
      if (!parsed || parsed < todayIso || isSundayIso(parsed)) {
        return idleResult(messages.askDate, { ...session });
      }
      return idleResult(messages.askTime, { ...session, step: 'askTime', date: parsed });
    }

    case 'askTime': {
      const parsed = parseBotTime(text);
      if (!parsed) return idleResult(messages.askTime, { ...session });
      const minutes = timeToMinutes(parsed);
      if (minutes < OPEN_MINUTES || minutes > CLOSE_MINUTES) {
        return idleResult(messages.askTime, { ...session });
      }
      const next: BotSession = { ...session, step: 'confirm', time: parsed };
      return idleResult(
        fillTemplate(messages.confirmBooking, {
          mascota: session.petName,
          motivo: session.reason,
          fecha: session.date,
          hora: parsed,
        }),
        next
      );
    }

    case 'confirm': {
      if (YES_WORDS.some((word) => containsWord(normalized, word))) {
        const { petName = '', reason = '', date = '', time = '' } = session;
        if (isTimeBusy(date, time, context.appointments)) {
          const alternatives = nextFreeSlots(date, time, context.appointments, 3);
          const alternativesText =
            alternatives.length > 0
              ? ` Horarios libres: ${alternatives.join(', ')}.`
              : ' No quedan horarios libres ese día; dime otro día.';
          return idleResult(`${messages.slotBusy}${alternativesText}`, {
            ...session,
            step: 'askTime',
            time: undefined,
          });
        }
        return {
          reply: fillTemplate(messages.bookingCreated, {
            mascota: petName,
            motivo: reason,
            fecha: date,
            hora: time,
          }),
          session: createBotSession(),
          completedBooking: { petName, reason, date, time },
          isUrgent: false,
          matchedKeywords: [],
        };
      }
      if (NO_WORDS.some((word) => containsWord(normalized, word))) {
        return idleResult(messages.askTime, { ...session, step: 'askTime', time: undefined });
      }
      return idleResult(
        fillTemplate(messages.confirmBooking, {
          mascota: session.petName,
          motivo: session.reason,
          fecha: session.date,
          hora: session.time,
        }),
        { ...session }
      );
    }

    case 'cancelChoose': {
      const picked = pickAppointmentFromChoice(text, session.appointmentChoices || []);
      if (!picked) {
        return idleResult(
          fillTemplate(messages.cancelList, { mascota: '', motivo: '', fecha: '', hora: '' }).replace(
            '{lista}',
            formatAppointmentList(session.appointmentChoices || [])
          ),
          { ...session }
        );
      }
      return idleResult(
        fillTemplate(messages.cancelAskConfirm, {
          mascota: picked.patientName,
          fecha: formatDateEsShort(picked.date),
          hora: picked.time,
        }),
        { step: 'cancelConfirm', appointmentId: picked.id, petName: picked.patientName }
      );
    }

    case 'cancelConfirm': {
      const appt = context.appointments.find((a) => a.id === session.appointmentId);
      if (YES_WORDS.some((word) => containsWord(normalized, word))) {
        return {
          reply: fillTemplate(messages.cancelDone, {
            mascota: appt?.patientName || session.petName || '',
            fecha: formatDateEsShort(appt?.date || ''),
            hora: appt?.time || '',
          }),
          session: createBotSession(),
          isUrgent: false,
          matchedKeywords: [],
          cancelledAppointmentId: session.appointmentId,
        };
      }
      if (NO_WORDS.some((word) => containsWord(normalized, word))) {
        return idleResult(messages.greeting, createBotSession());
      }
      return idleResult(
        fillTemplate(messages.cancelAskConfirm, {
          mascota: appt?.patientName || session.petName || '',
          fecha: formatDateEsShort(appt?.date || ''),
          hora: appt?.time || '',
        }),
        { ...session }
      );
    }

    case 'rescheduleChoose': {
      const picked = pickAppointmentFromChoice(text, session.appointmentChoices || []);
      if (!picked) {
        return idleResult(
          fillTemplate(messages.rescheduleList, { mascota: '', motivo: '', fecha: '', hora: '' }).replace(
            '{lista}',
            formatAppointmentList(session.appointmentChoices || [])
          ),
          { ...session }
        );
      }
      return idleResult(
        fillTemplate(messages.rescheduleAskDate, { mascota: picked.patientName }),
        { step: 'rescheduleDate', appointmentId: picked.id, petName: picked.patientName }
      );
    }

    case 'rescheduleDate': {
      const todayIso = getTodayIso(context);
      const parsed = parseBotDate(text, todayIso);
      if (!parsed || parsed < todayIso || isSundayIso(parsed)) {
        return idleResult(
          fillTemplate(messages.rescheduleAskDate, { mascota: session.petName || '' }),
          { ...session }
        );
      }
      return idleResult(messages.rescheduleAskTime, { ...session, step: 'rescheduleTime', date: parsed });
    }

    case 'rescheduleTime': {
      const parsed = parseBotTime(text);
      if (!parsed) return idleResult(messages.rescheduleAskTime, { ...session });
      const minutes = timeToMinutes(parsed);
      if (minutes < OPEN_MINUTES || minutes > CLOSE_MINUTES) {
        return idleResult(messages.rescheduleAskTime, { ...session });
      }
      const others = context.appointments.filter((a) => a.id !== session.appointmentId);
      if (!isSlotFree(session.date || '', parsed, others, 60)) {
        const alternatives = getFreeSlots(session.date || '', others, 60)
          .filter((slot) => slot > parsed)
          .slice(0, 3);
        const alternativesText =
          alternatives.length > 0
            ? ` Horarios libres: ${alternatives.join(', ')}.`
            : ' No quedan horarios libres ese día; dime otro día.';
        return idleResult(`${messages.slotBusy}${alternativesText}`, { ...session });
      }
      const next: BotSession = { ...session, step: 'rescheduleConfirm', time: parsed };
      return idleResult(
        fillTemplate(messages.rescheduleConfirm, {
          mascota: session.petName,
          fecha: formatDateEsShort(session.date || ''),
          hora: parsed,
        }),
        next
      );
    }

    case 'rescheduleConfirm': {
      if (YES_WORDS.some((word) => containsWord(normalized, word))) {
        const appt = context.appointments.find((a) => a.id === session.appointmentId);
        return {
          reply: fillTemplate(messages.rescheduleDone, {
            mascota: appt?.patientName || session.petName || '',
            fecha: formatDateEsShort(session.date || ''),
            hora: session.time || '',
          }),
          session: createBotSession(),
          isUrgent: false,
          matchedKeywords: [],
          rescheduledAppointment: {
            id: session.appointmentId || '',
            date: session.date || '',
            time: session.time || '',
          },
        };
      }
      if (NO_WORDS.some((word) => containsWord(normalized, word))) {
        return idleResult(messages.rescheduleAskTime, {
          ...session,
          step: 'rescheduleTime',
          time: undefined,
        });
      }
      return idleResult(
        fillTemplate(messages.rescheduleConfirm, {
          mascota: session.petName,
          fecha: formatDateEsShort(session.date || ''),
          hora: session.time || '',
        }),
        { ...session }
      );
    }

    case 'askSurgeryPet': {
      const petName = text.trim();
      const patient = findPatientByName(context.patients, petName);
      if (!patient) {
        return idleResult(fillTemplate(messages.surgeryUnknown, { mascota: petName }), { ...session });
      }
      return idleResult(buildSurgeryStatusReply(patient), createBotSession());
    }

    case 'askVaccinePet': {
      const petName = text.trim();
      const patient = findPatientByName(context.patients, petName);
      if (!patient) {
        return idleResult(fillTemplate(messages.vaccinesUnknown, { mascota: petName }), { ...session });
      }
      return idleResult(buildVaccineStatusReply(patient, context), createBotSession());
    }

    case 'reminderRescheduleDate': {
      const todayIso = getTodayIso(context);
      const parsed = parseBotDate(text, todayIso);
      if (!parsed || parsed < todayIso || isSundayIso(parsed)) {
        return idleResult(messages.reminderRescheduleAskDate, { ...session });
      }
      return idleResult(messages.rescheduleAskTime, {
        ...session,
        step: 'reminderRescheduleTime',
        date: parsed,
      });
    }

    case 'reminderRescheduleTime': {
      const parsed = parseBotTime(text);
      if (!parsed) return idleResult(messages.rescheduleAskTime, { ...session });
      const minutes = timeToMinutes(parsed);
      if (minutes < OPEN_MINUTES || minutes > CLOSE_MINUTES) {
        return idleResult(messages.rescheduleAskTime, { ...session });
      }
      const others = context.appointments.filter((a) => a.id !== session.appointmentId);
      if (!isSlotFree(session.date || '', parsed, others, 60)) {
        const alternatives = getFreeSlots(session.date || '', others, 60)
          .filter((slot) => slot > parsed)
          .slice(0, 3);
        const alternativesText =
          alternatives.length > 0
            ? ` Horarios libres: ${alternatives.join(', ')}.`
            : ' No quedan horarios libres ese día; dime otro día.';
        return idleResult(`${messages.slotBusy}${alternativesText}`, { ...session });
      }
      const next: BotSession = { ...session, step: 'reminderRescheduleConfirm', time: parsed };
      return idleResult(
        fillTemplate(messages.rescheduleConfirm, {
          mascota: session.petName,
          fecha: formatDateEsShort(session.date || ''),
          hora: parsed,
        }),
        next
      );
    }

    case 'reminderRescheduleConfirm': {
      if (YES_WORDS.some((word) => containsWord(normalized, word))) {
        return {
          reply: fillTemplate(messages.rescheduleDone, {
            mascota: session.petName || '',
            fecha: formatDateEsShort(session.date || ''),
            hora: session.time || '',
          }),
          session: createBotSession(),
          isUrgent: false,
          matchedKeywords: [],
          rescheduledAppointment: {
            id: session.appointmentId || '',
            date: session.date || '',
            time: session.time || '',
          },
          reminderAction: 'reagendar',
        };
      }
      if (NO_WORDS.some((word) => containsWord(normalized, word))) {
        return idleResult(messages.rescheduleAskTime, {
          ...session,
          step: 'reminderRescheduleTime',
          time: undefined,
        });
      }
      return idleResult(
        fillTemplate(messages.rescheduleConfirm, {
          mascota: session.petName,
          fecha: formatDateEsShort(session.date || ''),
          hora: session.time || '',
        }),
        { ...session }
      );
    }

    default:
      return idleResult(messages.fallback, createBotSession());
  }
}
