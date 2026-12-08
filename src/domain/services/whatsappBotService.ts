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
import type { MedicalAppointment, Patient } from '../types';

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

export type BotStep = 'idle' | 'askPet' | 'askReason' | 'askDate' | 'askTime' | 'confirm';

export interface BotSession {
  step: BotStep;
  petName?: string;
  reason?: string;
  date?: string;
  time?: string;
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
}

export interface BotProcessResult {
  reply: string;
  session: BotSession;
  completedBooking?: { petName: string; reason: string; date: string; time: string };
  isUrgent: boolean;
  matchedKeywords: string[];
}

const BOOKING_INTENT_WORDS = ['cita', 'agendar', 'turno', 'reservar', 'consulta'];
const CANCEL_WORDS = ['cancelar', 'salir'];
const YES_WORDS = ['si', 'confirmo', 'confirmar', 'correcto', 'de acuerdo', 'ok', 'vale', 'claro'];
const NO_WORDS = ['no', 'cambiar', 'corregir'];

function containsWord(normalized: string, word: string): boolean {
  return new RegExp(`\\b${escapeRegExp(word)}\\b`).test(normalized);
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
 * del agendamiento. Función pura: no modifica la sesión recibida, devuelve
 * una nueva. La urgencia tiene prioridad sobre todo lo demás.
 */
export function processBotMessage(
  text: string,
  session: BotSession,
  context: BotContext
): BotProcessResult {
  const { config } = context;
  const normalized = normalizeIncomingText(text);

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

  // 2. Cancelar / salir: reinicia la conversación en cualquier paso.
  if (CANCEL_WORDS.some((word) => containsWord(normalized, word))) {
    return idleResult(config.messages.greeting, createBotSession());
  }

  const messages = config.messages;

  switch (session.step) {
    case 'idle': {
      const infoReply = getInfoReply(text, config);
      if (infoReply) return idleResult(infoReply, { ...session });
      if (BOOKING_INTENT_WORDS.some((word) => containsWord(normalized, word))) {
        return idleResult(messages.askPet, { step: 'askPet' });
      }
      return idleResult(messages.fallback, { ...session });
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

    default:
      return idleResult(messages.fallback, createBotSession());
  }
}
