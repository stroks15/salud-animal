/**
 * Lógica pura del bot de WhatsApp en servidor (Clínica Veterinaria Salud Animal).
 *
 * Sin globales de Deno, sin red y sin credenciales: este archivo se importa
 * igual desde las Edge Functions (Deno) y desde los tests del repo React
 * (Vitest, ver src/domain/services/whatsappBotServer.test.ts).
 *
 * Los efectos (RPC de Supabase, envío por Evolution API) viven en cada
 * index.ts; aquí solo se decide QUÉ responder y QUÉ acción ejecutar
 * (agendar / cancelar / reagendar / urgencia), y el handler la ejecuta.
 *
 * Datos de la clínica verificados en src/config/clinic.ts del repo:
 * José Bernardo Couto 226, México segunda sección, 57620 Cdad.
 * Nezahualcóyotl, Méx. · Tel. 55 7958 0706 · Consultas Lun–Sáb 08:00–19:00
 * · Urgencias 24 horas, todos los días.
 */

export const CLINIC_NAME = 'Clínica Veterinaria Salud Animal';
export const CLINIC_PHONE_DISPLAY = '55 7958 0706';
export const CLINIC_ADDRESS =
  'José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx.';
export const CLINIC_MAPS_URL = 'https://maps.app.goo.gl/WHg2VspmeGKHDkxG7';
export const CLINIC_TIME_ZONE = 'America/Mexico_City';
export const OPEN_TIME = '08:00';
export const CLOSE_TIME = '19:00';

// ---------------------------------------------------------------------------
// Texto y teléfonos
// ---------------------------------------------------------------------------

/** Minúsculas, sin acentos (conserva la ñ), espacios colapsados. */
export function normalizeText(text: string): string {
  if (typeof text !== 'string') return '';
  const ENYE = '\uE000';
  return text
    .toLowerCase()
    .replace(/ñ/g, ENYE)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(new RegExp(ENYE, 'g'), 'ñ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normaliza un teléfono mexicano a dígitos con código de país 52
 * (misma regla que normalizeMxPhone de whatsappSyncService en el frontend).
 * Devuelve null si no hay dígitos.
 */
export function normalizeMxPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return `52${digits}`;
  if (digits.length === 13 && digits.startsWith('521')) return `52${digits.slice(3)}`;
  if (digits.length === 12 && digits.startsWith('52')) return digits;
  return digits;
}

/** Teléfono normalizado desde un remoteJid de WhatsApp; null si es grupo o inválido. */
export function phoneFromRemoteJid(remoteJid?: string | null): string | null {
  if (!remoteJid || typeof remoteJid !== 'string') return null;
  if (remoteJid.endsWith('@g.us')) return null; // grupos: el bot no responde
  const user = remoteJid.split('@')[0];
  return normalizeMxPhone(user);
}

/** Comparación en tiempo constante para secretos compartidos. */
export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Payload de Evolution API (messages.upsert)
// ---------------------------------------------------------------------------

export interface EvolutionMessage {
  remoteJid: string;
  fromMe: boolean;
  text: string;
  timestamp: number;
  messageId: string;
}

/**
 * Normaliza un payload messages.upsert de Evolution a mensajes de texto.
 * Acepta data como objeto o como arreglo. Ignora mensajes sin texto
 * (imagen/audio sin caption, reacciones, etc.). Adaptado de
 * parseEvolutionWebhookMessage (webhookService.ts del frontend).
 */
export function parseEvolutionWebhookMessages(payload: unknown): EvolutionMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  const event = typeof root.event === 'string' ? root.event : '';
  if (event && event !== 'messages.upsert') return [];

  const data = root.data ?? root;
  const items = Array.isArray(data) ? data : [data];
  const out: EvolutionMessage[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, any>;
    const key = rec.key;
    const message = rec.message;
    if (!key || typeof key !== 'object' || !key.remoteJid) continue;
    if (!message || typeof message !== 'object') continue;

    let text: string | null = null;
    if (typeof message.conversation === 'string' && message.conversation.trim()) {
      text = message.conversation;
    } else if (
      message.extendedTextMessage &&
      typeof message.extendedTextMessage.text === 'string' &&
      message.extendedTextMessage.text.trim()
    ) {
      text = message.extendedTextMessage.text;
    }
    if (!text) continue;

    const timestamp = Number(rec.messageTimestamp ?? rec.timestamp ?? 0);
    out.push({
      remoteJid: String(key.remoteJid),
      fromMe: Boolean(key.fromMe),
      text: text.trim(),
      timestamp: Number.isFinite(timestamp) ? timestamp : 0,
      messageId: String(key.id ?? ''),
    });
  }
  return out;
}

/**
 * Comando manual del personal, escrito desde el número de la clínica
 * (fromMe) dentro del chat del cliente:
 *   "#pausar"      -> pausa el bot 60 minutos en ese chat
 *   "#pausar 120"  -> pausa 120 minutos (máximo 1440 = 24 h)
 *   "#reanudar"    -> quita la pausa
 * Un cliente no puede dispararlo: solo llega con fromMe=true.
 */
export function parseStaffCommand(
  text: string
): { type: 'pausar'; minutes: number } | { type: 'reanudar' } | null {
  const normalized = normalizeText(text);
  const pause = /^#pausar(?:\s+(\d{1,4}))?$/.exec(normalized);
  if (pause) {
    const minutes = pause[1] ? Number(pause[1]) : 60;
    return { type: 'pausar', minutes: Math.min(Math.max(minutes, 1), 1440) };
  }
  if (normalized === '#reanudar') return { type: 'reanudar' };
  return null;
}

// ---------------------------------------------------------------------------
// Urgencias
// ---------------------------------------------------------------------------

/** Mismas palabras clave que DEFAULT_URGENCY_KEYWORDS del frontend. */
export const URGENCY_KEYWORDS: string[] = [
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function detectUrgency(
  text: string,
  keywords: string[] = URGENCY_KEYWORDS
): { isUrgent: boolean; matchedKeywords: string[] } {
  const normalized = normalizeText(text);
  if (!normalized) return { isUrgent: false, matchedKeywords: [] };
  const matched: string[] = [];
  for (const keyword of keywords) {
    const nk = normalizeText(keyword);
    if (!nk) continue;
    const found = nk.includes(' ')
      ? normalized.includes(nk)
      : new RegExp(`\\b${escapeRegExp(nk)}\\b`).test(normalized);
    if (found) matched.push(keyword);
  }
  return { isUrgent: matched.length > 0, matchedKeywords: matched };
}

export const URGENCY_REPLY =
  `Esto suena a una urgencia. Por favor llámanos ahora al ${CLINIC_PHONE_DISPLAY} ` +
  `o ven de inmediato a la clínica: atendemos urgencias las 24 horas, todos los días.\n` +
  `Dirección: ${CLINIC_ADDRESS}\n` +
  'Ya avisé al personal de la clínica. Mientras tanto, mantén a tu mascota tranquila ' +
  'y no le des medicamentos sin indicación veterinaria.';

// ---------------------------------------------------------------------------
// Fechas y horas (zona de la clínica)
// ---------------------------------------------------------------------------

/** Hoy (YYYY-MM-DD) en America/Mexico_City para un instante dado. */
export function todayInClinicZone(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isValidIsoDate(isoDate: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === isoDate;
}

export function isSundayIso(isoDate: string): boolean {
  return new Date(`${isoDate}T12:00:00Z`).getUTCDay() === 0;
}

/** "2026-12-16" -> "16/12/2026" */
export function formatDateEs(isoDate: string): string {
  const parts = (isoDate || '').split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : isoDate;
}

/**
 * Interpreta una fecha escrita por el cliente: "hoy", "mañana",
 * "dd/mm", "dd-mm", "dd/mm/aaaa" o "aaaa-mm-dd". null si no se entiende.
 */
export function parseBotDate(text: string, todayIso: string): string | null {
  const normalized = normalizeText(text);
  if (!normalized) return null;
  if (normalized === 'hoy' || normalized.startsWith('hoy ')) return todayIso;
  if (
    normalized === 'mañana' ||
    normalized === 'manana' ||
    normalized.startsWith('mañana ') ||
    normalized.startsWith('manana ')
  ) {
    return addDaysIso(todayIso, 1);
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (iso) return isValidIsoDate(iso[0]) ? iso[0] : null;
  const short = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(normalized);
  if (short) {
    const day = Number(short[1]);
    const month = Number(short[2]);
    let year = Number(todayIso.slice(0, 4));
    if (short[3]) year = short[3].length === 2 ? 2000 + Number(short[3]) : Number(short[3]);
    const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return isValidIsoDate(value) ? value : null;
  }
  return null;
}

/** Extrae una fecha mencionada dentro de una frase ("¿hay lugar mañana?"). */
export function extractDateFromText(text: string, todayIso: string): string | null {
  const normalized = normalizeText(text);
  if (/\bhoy\b/.test(normalized)) return todayIso;
  if (/\bmañana\b/.test(normalized) || /\bmanana\b/.test(normalized)) {
    return addDaysIso(todayIso, 1);
  }
  const m = /(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?/.exec(normalized);
  if (m) return parseBotDate(m[0], todayIso);
  return null;
}

/** "10", "10:30", "10 am", "4 pm", "4:30 pm" -> "HH:MM". null si no se entiende. */
export function parseBotTime(text: string): string | null {
  const normalized = normalizeText(text).replace(/\./g, '');
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(normalized);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = m[2] ? Number(m[2]) : 0;
  if (minutes > 59) return null;
  if (m[3] === 'pm' && hours < 12) hours += 12;
  if (m[3] === 'am' && hours === 12) hours = 0;
  if (hours < 0 || hours > 23) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function isWithinClinicHours(time: string): boolean {
  return time >= OPEN_TIME && time <= CLOSE_TIME;
}

// ---------------------------------------------------------------------------
// Normalización de respuestas RPC (formas toleradas, ver docs)
// ---------------------------------------------------------------------------

export interface CitaResumen {
  id: string;
  mascotaNombre: string;
  fecha: string; // YYYY-MM-DD
  hora: string; // HH:MM
  motivo?: string;
}

/** Acepta: ["09:00",...] | [{hora,disponible}] | {horarios:[...]} | {slots:[...]} */
export function normalizeDisponibilidad(raw: unknown): string[] {
  let list: unknown = raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    list = rec.horarios ?? rec.slots ?? rec.disponibilidad ?? rec.horas ?? [];
  }
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      const t = parseBotTime(item.trim());
      if (t) out.push(t);
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, any>;
      if (rec.disponible === false || rec.libre === false || rec.ocupado === true) continue;
      const value = rec.hora ?? rec.time ?? rec.horario ?? rec.inicio;
      if (typeof value === 'string') {
        const t = parseBotTime(value.trim().slice(0, 5));
        if (t) out.push(t);
      }
    }
  }
  return [...new Set(out)].sort();
}

/** Acepta: [cita,...] | {citas:[...]} con nombres de campo en español o inglés. */
export function normalizeCitas(raw: unknown): CitaResumen[] {
  let list: unknown = raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    list = rec.citas ?? rec.appointments ?? rec.data ?? [];
  }
  if (!Array.isArray(list)) return [];
  const out: CitaResumen[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, any>;
    const id = rec.turno_id ?? rec.id ?? rec.cita_id ?? rec.citaId;
    const fecha = rec.fecha ?? rec.date;
    const horaRaw = rec.hora ?? rec.time;
    if (!id || typeof fecha !== 'string') continue;
    const hora =
      typeof horaRaw === 'string' ? parseBotTime(horaRaw.trim().slice(0, 5)) : null;
    out.push({
      id: String(id),
      mascotaNombre: String(
        rec.mascota_nombre ?? rec.mascotaNombre ?? rec.patientName ?? rec.mascota ?? 'tu mascota'
      ),
      fecha: fecha.slice(0, 10),
      hora: hora ?? '',
      motivo: typeof (rec.motivo ?? rec.reason) === 'string' ? rec.motivo ?? rec.reason : undefined,
    });
  }
  return out.sort((a, b) => `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`));
}

/** Filas de outbox reclamadas por el worker: [{id, telefono, mensaje, ...}] */
export interface OutboxRow {
  id: string;
  telefono: string;
  mensaje: string;
  tipo?: string;
  citaId?: string;
  claimToken?: string;
}

export function normalizeOutboxRows(raw: unknown): OutboxRow[] {
  let list: unknown = raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    list = rec.mensajes ?? rec.outbox ?? rec.data ?? [];
  }
  if (!Array.isArray(list)) return [];
  const out: OutboxRow[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, any>;
    const telefono = normalizeMxPhone(rec.telefono ?? rec.phone);
    const payload = rec.payload && typeof rec.payload === 'object' ? rec.payload : {};
    const mensaje = rec.mensaje ?? rec.message ?? rec.texto ?? payload.texto ?? payload.mensaje;
    if (!rec.id || !telefono || typeof mensaje !== 'string' || !mensaje.trim()) continue;
    out.push({
      id: String(rec.id),
      telefono,
      mensaje,
      tipo: typeof rec.tipo === 'string' ? rec.tipo : undefined,
      citaId: rec.turno_id || rec.cita_id ? String(rec.turno_id ?? rec.cita_id) : undefined,
      claimToken: rec.claim_token ? String(rec.claim_token) : undefined,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sesión del bot (se guarda como jsonb en salud_animal_bot_sesiones.contexto)
// ---------------------------------------------------------------------------

export type BotStep =
  | 'idle'
  | 'askTutorName'
  | 'askPet'
  | 'askSpecies'
  | 'askReason'
  | 'askDate'
  | 'askTime'
  | 'confirmBooking'
  | 'cancelChoose'
  | 'cancelConfirm'
  | 'rescheduleChoose'
  | 'rescheduleDate'
  | 'rescheduleTime'
  | 'rescheduleConfirm';

export interface BotSession {
  step: BotStep;
  tutorNombre?: string;
  mascotaNombre?: string;
  especie?: string;
  raza?: string;
  motivo?: string;
  fecha?: string;
  hora?: string;
  citaId?: string;
  /** Citas ofrecidas para elegir (cancelar/reagendar). */
  citas?: CitaResumen[];
  /** Clave de idempotencia del agendamiento en curso (la fija el handler). */
  idempotencyKey?: string;
}

export function createBotSession(): BotSession {
  return { step: 'idle' };
}

/**
 * Interpreta lo que devuelve salud_animal_bot_claim_sesion.
 * Forma de la 0006: {claimed, pausada, sesion_id, claim_token, paso,
 * contexto, pausa_hasta}. También tolera formas viejas de prueba.
 */
export function extractSession(raw: unknown): {
  session: BotSession;
  pausadoHasta: string | null;
  pausadoPor: string | null;
  claimed: boolean;
  pausada: boolean;
  sesionId: string | null;
  claimToken: string | null;
} {
  const empty = {
    session: createBotSession(),
    pausadoHasta: null,
    pausadoPor: null,
    claimed: false,
    pausada: false,
    sesionId: null,
    claimToken: null,
  };
  if (!raw || typeof raw !== 'object') return empty;
  const rec = raw as Record<string, any>;
  const contexto =
    rec.contexto && typeof rec.contexto === 'object'
      ? rec.contexto
      : rec.estado && typeof rec.estado === 'object'
        ? rec.estado
        : rec.step
          ? rec
          : {};
  const session: BotSession =
    contexto && typeof contexto.step === 'string'
      ? (contexto as BotSession)
      : typeof rec.paso === 'string' && rec.paso
        ? { step: rec.paso as BotStep }
        : createBotSession();
  const pausadoHasta =
    typeof rec.pausa_hasta === 'string'
      ? rec.pausa_hasta
      : typeof rec.pausado_hasta === 'string'
        ? rec.pausado_hasta
        : null;
  return {
    session,
    pausadoHasta,
    pausadoPor:
      typeof rec.pausada_por === 'string'
        ? rec.pausada_por
        : typeof rec.pausado_por === 'string'
          ? rec.pausado_por
          : null,
    // Sin campo claimed (formas viejas de prueba) se asume reclamada.
    claimed: rec.claimed === undefined ? true : rec.claimed === true,
    pausada: rec.pausada === true || isPaused(pausadoHasta),
    sesionId: rec.sesion_id ? String(rec.sesion_id) : null,
    claimToken: rec.claim_token ? String(rec.claim_token) : null,
  };
}

export function isPaused(pausadoHasta: string | null, now: Date = new Date()): boolean {
  if (!pausadoHasta) return false;
  const ms = new Date(pausadoHasta).getTime();
  return Number.isFinite(ms) && ms > now.getTime();
}

// ---------------------------------------------------------------------------
// Máquina de estados
// ---------------------------------------------------------------------------

export type BotAction =
  | { type: 'ninguna' }
  | {
      type: 'agendar';
      tutorNombre: string;
      mascotaNombre: string;
      especie: string;
      raza: string | null;
      motivo: string;
      fecha: string;
      hora: string;
    }
  | { type: 'cancelar'; citaId: string }
  | { type: 'reagendar'; citaId: string; fecha: string; hora: string }
  | { type: 'confirmar_recordatorio'; citaId: string };

export interface BotContext {
  /** Hoy YYYY-MM-DD en la zona de la clínica. */
  today: string;
  /** Citas próximas del teléfono (RPC salud_animal_bot_consultar_por_telefono). */
  citas: CitaResumen[];
  /**
   * Horarios libres de la fecha en curso (RPC salud_animal_disponibilidad_publica),
   * o null si el handler no pudo consultarlos (se valida al agendar).
   */
  freeSlots: string[] | null;
  /** Fecha a la que corresponden freeSlots. */
  freeSlotsDate?: string;
}

export interface BotResult {
  reply: string;
  session: BotSession;
  action: BotAction;
  isUrgent: boolean;
  matchedKeywords: string[];
}

const YES_WORDS = ['si', 'confirmo', 'confirmar', 'correcto', 'de acuerdo', 'ok', 'vale', 'claro'];
const NO_WORDS = ['no', 'cambiar', 'corregir'];

function containsWord(normalized: string, word: string): boolean {
  return new RegExp(`\\b${escapeRegExp(word)}\\b`).test(normalized);
}

function isYes(normalized: string): boolean {
  return YES_WORDS.some((w) => containsWord(normalized, w));
}
function isNo(normalized: string): boolean {
  return NO_WORDS.some((w) => containsWord(normalized, w));
}

/**
 * Respuesta exacta a un recordatorio: CONFIRMAR / CANCELAR / REAGENDAR
 * (también confirmo/cancelo/reprogramar). A propósito NO trata "sí" como
 * confirmar: en servidor no sabemos si el "sí" responde al recordatorio
 * o a otra cosa, salvo dentro de un flujo de confirmación.
 */
export function parseReminderReply(
  text: string
): 'confirmar' | 'cancelar' | 'reagendar' | null {
  const normalized = normalizeText(text);
  if (normalized === 'confirmar' || normalized === 'confirmo') return 'confirmar';
  if (normalized === 'cancelar' || normalized === 'cancelo') return 'cancelar';
  if (normalized === 'reagendar' || normalized === 'reprogramar') return 'reagendar';
  return null;
}

const INFO_REPLIES: Array<{ test: (t: string) => boolean; reply: string }> = [
  {
    test: (t) =>
      t.includes('precio') || t.includes('costo') || t.includes('cuesta') ||
      t.includes('cuestan') || t.includes('cuanto cobran') || t.includes('tarifa'),
    reply:
      `Los precios varían según el servicio y el tamaño de tu mascota. Para darte el costo exacto, ` +
      `llámanos al ${CLINIC_PHONE_DISPLAY} o dime qué servicio necesitas.`,
  },
  {
    test: (t) =>
      t.includes('ubicacion') || t.includes('direccion') || t.includes('donde') ||
      t.includes('como llego') || t.includes('como llegar'),
    reply: `Estamos en ${CLINIC_ADDRESS}\nPuedes vernos en el mapa aquí: ${CLINIC_MAPS_URL}`,
  },
  {
    test: (t) =>
      t.includes('horario') || t.includes('abren') || t.includes('cierran') ||
      t.includes('abierto') || t.includes('atienden') || t.includes('a que hora abren') ||
      t.includes('hasta que hora'),
    reply:
      `Nuestro horario de consulta es de lunes a sábado de ${OPEN_TIME} a ${CLOSE_TIME}. ` +
      'Las urgencias las atendemos las 24 horas, todos los días.',
  },
  {
    test: (t) =>
      t.includes('telefono') || t.includes('contacto') || t.includes('llamar') ||
      t.includes('marcar'),
    reply: `Puedes llamarnos al ${CLINIC_PHONE_DISPLAY}. Estamos en ${CLINIC_ADDRESS}`,
  },
  {
    test: (t) =>
      t.includes('servicio') || t.includes('que ofrecen') || t.includes('que hacen') ||
      t.includes('vacuna') || t.includes('esteriliz') || t.includes('peluqueria') ||
      t.includes('estetica') || t.includes('cirugia') || t.includes('baño') || t.includes('bano'),
    reply:
      'Estos son nuestros servicios: urgencias 24 horas, consultas, vacunación, ' +
      'esterilización, peluquería y tienda de alimentos y accesorios. ' +
      '¿Quieres agendar una cita? Dime "quiero una cita".',
  },
  {
    test: (t) =>
      t.includes('aceptan tarjeta') || t.includes('aceptan efectivo') ||
      t.includes('formas de pago') || t.includes('como pago') ||
      t.includes('con tarjeta') || t.includes('con transferencia'),
    reply:
      'Aceptamos efectivo, tarjeta de débito y crédito, transferencia bancaria y pago ' +
      'con terminal de Mercado Pago en la clínica. ¿Te ayudo con algo más?',
  },
];

export const GREETING_REPLY =
  `¡Hola! Soy el asistente virtual de la ${CLINIC_NAME}. ¿En qué puedo ayudarte? ` +
  'Puedes pedirme una cita, consultar horarios, servicios, precios o nuestra ubicación. ' +
  'Si es una urgencia, escríbeme qué le pasa a tu mascota.';

const FALLBACK_REPLY =
  'Disculpa, no entendí tu mensaje. Puedo ayudarte a agendar una cita, o informarte ' +
  'sobre horarios, servicios, precios y ubicación. ¿Qué necesitas?';

function formatCitaList(citas: CitaResumen[]): string {
  return citas
    .map(
      (c, i) =>
        `${i + 1}. ${c.mascotaNombre} — ${formatDateEs(c.fecha)} ${c.hora}` +
        (c.motivo ? ` (${c.motivo})` : '')
    )
    .join('\n');
}

function pickCita(text: string, citas: CitaResumen[]): CitaResumen | null {
  if (!citas.length) return null;
  const normalized = normalizeText(text);
  const asNumber = /^(\d{1,2})$/.exec(normalized);
  if (asNumber) {
    const idx = Number(asNumber[1]) - 1;
    return idx >= 0 && idx < citas.length ? citas[idx] : null;
  }
  return (
    citas.find((c) => {
      const pet = normalizeText(c.mascotaNombre);
      return pet && (pet.includes(normalized) || normalized.includes(pet));
    }) ?? null
  );
}

function askDateReply(): string {
  return (
    '¿Para qué día quieres la cita? Puedes escribir "hoy", "mañana" o una fecha como ' +
    `16/12/2026. Atendemos de lunes a sábado de ${OPEN_TIME} a ${CLOSE_TIME}.`
  );
}

function askTimeReply(session: BotSession, ctx: BotContext): string {
  const base = `¿A qué hora? Atendemos de ${OPEN_TIME} a ${CLOSE_TIME}. Puedes escribir la hora como 10:00 o solo 10.`;
  if (ctx.freeSlots && ctx.freeSlotsDate === session.fecha && ctx.freeSlots.length) {
    return `${base}\nHorarios libres ese día: ${ctx.freeSlots.join(', ')}.`;
  }
  return base;
}

function slotBusyReply(ctx: BotContext, fecha: string): string {
  const alternatives = (ctx.freeSlots ?? []).slice(0, 6);
  return alternatives.length
    ? `Ese horario ya está ocupado. Horarios libres el ${formatDateEs(fecha)}: ${alternatives.join(', ')}. ¿Cuál te sirve?`
    : `Ese horario ya está ocupado y no quedan horarios libres el ${formatDateEs(fecha)}. ¿Quieres otro día? Escríbeme la fecha.`;
}

function result(
  reply: string,
  session: BotSession,
  action: BotAction = { type: 'ninguna' }
): BotResult {
  return { reply, session, action, isUrgent: false, matchedKeywords: [] };
}

/** ¿La hora elegida está libre según la disponibilidad consultada? */
function slotLooksFree(session: BotSession, ctx: BotContext, hora: string): boolean {
  if (!ctx.freeSlots || ctx.freeSlotsDate !== session.fecha) return true; // sin dato: valida la RPC al agendar
  return ctx.freeSlots.includes(hora);
}

/**
 * Procesa un mensaje del cliente. Función pura: no modifica la sesión
 * recibida. La urgencia tiene prioridad sobre todo (el handler registra
 * la alerta); después, la respuesta exacta a un recordatorio cuando el
 * teléfono tiene una cita próxima y no hay un flujo en curso.
 *
 * Cuando el resultado trae action != 'ninguna', el handler debe ejecutar
 * la RPC correspondiente ANTES de enviar reply; si la RPC rechaza (p. ej.
 * horario ocupado al agendar), el handler sustituye reply y sesión con
 * bookingConflictResult()/actionFailedReply().
 */
export function processServerMessage(
  text: string,
  session: BotSession,
  ctx: BotContext
): BotResult {
  const normalized = normalizeText(text);
  const current: BotSession = session && session.step ? session : createBotSession();

  // 1. Urgencia: prioridad sobre todo, sin avanzar el flujo.
  const urgency = detectUrgency(text);
  if (urgency.isUrgent) {
    return {
      reply: URGENCY_REPLY,
      session: { ...current },
      action: { type: 'ninguna' },
      isUrgent: true,
      matchedKeywords: urgency.matchedKeywords,
    };
  }

  // 2. Salir del flujo en curso.
  if (
    current.step !== 'idle' &&
    (normalized === 'salir' || normalized === 'menu' || normalized === 'menú')
  ) {
    return result(GREETING_REPLY, createBotSession());
  }

  switch (current.step) {
    case 'idle': {
      // Respuesta a un recordatorio (solo si hay cita próxima).
      const reminder = parseReminderReply(text);
      if (reminder && ctx.citas.length > 0) {
        const cita = ctx.citas[0];
        if (reminder === 'confirmar') {
          return result(
            '¡Perfecto! Tu cita quedó confirmada. Te esperamos en la clínica. ' +
              'Si necesitas cambiarla, escríbenos por aquí.',
            createBotSession(),
            { type: 'confirmar_recordatorio', citaId: cita.id }
          );
        }
        if (reminder === 'cancelar') {
          return result(
            `Entendido, tu cita para ${cita.mascotaNombre} del ${formatDateEs(cita.fecha)} ` +
              `a las ${cita.hora} quedó cancelada. Si quieres reagendar, dime "quiero una cita".`,
            createBotSession(),
            { type: 'cancelar', citaId: cita.id }
          );
        }
        return result(
          `Claro, ¿para qué día quieres mover la cita de ${cita.mascotaNombre}? ` +
            'Puedes escribir "hoy", "mañana" o una fecha como 16/12/2026.',
          { step: 'rescheduleDate', citaId: cita.id, mascotaNombre: cita.mascotaNombre }
        );
      }

      // Cancelar una cita existente.
      if (
        normalized.includes('cancelar') &&
        (normalized.includes('cita') || normalized.includes('turno') || normalized.includes('reserva'))
      ) {
        if (!ctx.citas.length) {
          return result(
            'No encontré citas próximas a tu nombre. Si quieres agendar una, dime "quiero una cita".',
            { ...current }
          );
        }
        if (ctx.citas.length === 1) {
          const cita = ctx.citas[0];
          return result(
            `¿Cancelo esta cita?\nMascota: ${cita.mascotaNombre}\nFecha: ${formatDateEs(cita.fecha)}\nHora: ${cita.hora}\nResponde sí para cancelar o no para conservarla.`,
            { step: 'cancelConfirm', citaId: cita.id, mascotaNombre: cita.mascotaNombre, citas: ctx.citas }
          );
        }
        return result(
          `Tienes estas citas próximas:\n${formatCitaList(ctx.citas)}\nResponde el número o el nombre de la mascota para cancelar.`,
          { step: 'cancelChoose', citas: ctx.citas }
        );
      }

      // Reagendar una cita existente.
      if (
        normalized.includes('reagendar') ||
        normalized.includes('reprogramar') ||
        normalized.includes('cambiar mi cita') ||
        normalized.includes('cambiar la cita') ||
        normalized.includes('mover mi cita') ||
        normalized.includes('mover la cita')
      ) {
        if (!ctx.citas.length) {
          return result(
            'No encontré citas próximas a tu nombre. Si quieres agendar una, dime "quiero una cita".',
            { ...current }
          );
        }
        if (ctx.citas.length === 1) {
          const cita = ctx.citas[0];
          return result(
            `¿Para qué día quieres mover la cita de ${cita.mascotaNombre}? Puedes escribir "hoy", "mañana" o una fecha como 16/12/2026.`,
            { step: 'rescheduleDate', citaId: cita.id, mascotaNombre: cita.mascotaNombre }
          );
        }
        return result(
          `Tienes estas citas próximas:\n${formatCitaList(ctx.citas)}\nResponde el número o el nombre de la mascota para reagendar.`,
          { step: 'rescheduleChoose', citas: ctx.citas }
        );
      }

      // Disponibilidad.
      if (
        normalized.includes('disponib') ||
        normalized.includes('hay lugar') ||
        normalized.includes('tienen lugar') ||
        normalized.includes('horarios libres') ||
        normalized.includes('hay cita') ||
        normalized.includes('tienen espacio')
      ) {
        const fecha = extractDateFromText(text, ctx.today);
        if (fecha && ctx.freeSlots && ctx.freeSlotsDate === fecha) {
          return result(
            ctx.freeSlots.length
              ? `Horarios libres el ${formatDateEs(fecha)}: ${ctx.freeSlots.join(', ')}.\nSi quieres agendar, dime "quiero una cita".`
              : `El ${formatDateEs(fecha)} ya no quedan horarios libres. ¿Quieres que revise otro día?`,
            { ...current }
          );
        }
        return result(
          '¿Para qué día quieres consultar disponibilidad? Puedes escribir "hoy", "mañana" o una fecha como 16/12/2026.',
          { step: 'askDate', motivo: '__disponibilidad__' }
        );
      }

      // Información general.
      for (const intent of INFO_REPLIES) {
        if (intent.test(normalized)) return result(intent.reply, { ...current });
      }

      // Agendar.
      if (
        ['cita', 'agendar', 'turno', 'reservar', 'consulta'].some((w) =>
          containsWord(normalized, w)
        )
      ) {
        return result('Claro, te ayudo a agendar. ¿Cuál es tu nombre?', {
          step: 'askTutorName',
        });
      }

      if (
        normalized === 'hola' ||
        normalized.startsWith('hola') ||
        normalized.startsWith('buenos dias') ||
        normalized.startsWith('buenas tardes') ||
        normalized.startsWith('buenas noches') ||
        normalized.startsWith('que tal')
      ) {
        return result(GREETING_REPLY, { ...current });
      }

      return result(FALLBACK_REPLY, { ...current });
    }

    case 'askTutorName': {
      const nombre = text.trim();
      if (nombre.length < 2) return result('¿Cuál es tu nombre?', { ...current });
      return result(`Gracias, ${nombre}. ¿Para qué mascota es la cita? Dime su nombre.`, {
        ...current,
        step: 'askPet',
        tutorNombre: nombre,
      });
    }

    case 'askPet': {
      const mascota = text.trim();
      if (!mascota) return result('¿Para qué mascota es la cita? Dime su nombre.', { ...current });
      return result(
        `¿${mascota} es perro, gato u otra especie? Si sabes la raza, escríbela después de una coma (ejemplo: perro, chihuahua).`,
        { ...current, step: 'askSpecies', mascotaNombre: mascota }
      );
    }

    case 'askSpecies': {
      const raw = text.trim();
      if (!raw) return result('¿Es perro, gato u otra especie?', { ...current });
      const [especiePart, razaPart] = raw.split(',').map((s) => s.trim());
      return result(
        '¿Cuál es el motivo de la consulta? Por ejemplo: revisión general, vacuna, vómitos, cojera…',
        {
          ...current,
          step: 'askReason',
          especie: especiePart || raw,
          raza: razaPart || undefined,
        }
      );
    }

    case 'askReason': {
      const motivo = text.trim();
      if (!motivo) {
        return result('¿Cuál es el motivo de la consulta?', { ...current });
      }
      return result(askDateReply(), { ...current, step: 'askDate', motivo });
    }

    case 'askDate': {
      const fecha = parseBotDate(text, ctx.today) ?? extractDateFromText(text, ctx.today);
      if (!fecha || fecha < ctx.today) {
        return result(
          `No pude entender la fecha o ya pasó. ${askDateReply()}`,
          { ...current }
        );
      }
      if (isSundayIso(fecha)) {
        return result(
          `Los domingos no tenemos consultas (solo urgencias 24 horas). ${askDateReply()}`,
          { ...current }
        );
      }
      // Consulta de disponibilidad suelta (sin agendar).
      if (current.motivo === '__disponibilidad__') {
        if (ctx.freeSlots && ctx.freeSlotsDate === fecha) {
          return result(
            ctx.freeSlots.length
              ? `Horarios libres el ${formatDateEs(fecha)}: ${ctx.freeSlots.join(', ')}.\nSi quieres agendar, dime "quiero una cita".`
              : `El ${formatDateEs(fecha)} ya no quedan horarios libres. ¿Quieres que revise otro día?`,
            createBotSession()
          );
        }
        return result(
          `Para revisar el ${formatDateEs(fecha)} necesito un momento; escríbeme de nuevo esa fecha, por favor.`,
          { ...current, fecha }
        );
      }
      const next: BotSession = { ...current, step: 'askTime', fecha };
      return result(askTimeReply(next, ctx), next);
    }

    case 'askTime': {
      const hora = parseBotTime(text);
      if (!hora || !isWithinClinicHours(hora)) {
        return result(
          `Esa hora no está dentro de nuestro horario de consulta (${OPEN_TIME} a ${CLOSE_TIME}). ${askTimeReply(current, ctx)}`,
          { ...current }
        );
      }
      if (!slotLooksFree(current, ctx, hora)) {
        return result(slotBusyReply(ctx, current.fecha ?? ''), { ...current });
      }
      const next: BotSession = { ...current, step: 'confirmBooking', hora };
      return result(
        `Te confirmo la cita:\nNombre: ${next.tutorNombre ?? ''}\nMascota: ${next.mascotaNombre ?? ''}` +
          `${next.especie ? ` (${next.especie}${next.raza ? `, ${next.raza}` : ''})` : ''}\n` +
          `Motivo: ${next.motivo ?? ''}\nFecha: ${formatDateEs(next.fecha ?? '')}\nHora: ${hora}\n\n` +
          '¿Confirmo la cita? Responde sí o no.',
        next
      );
    }

    case 'confirmBooking': {
      if (isYes(normalized)) {
        const { tutorNombre = '', mascotaNombre = '', especie = '', raza, motivo = '', fecha = '', hora = '' } = current;
        return result(
          `¡Listo! Tu cita quedó agendada:\nMascota: ${mascotaNombre}\nMotivo: ${motivo}\n` +
            `Fecha: ${formatDateEs(fecha)}\nHora: ${hora}\n\nTe esperamos en ${CLINIC_ADDRESS} ` +
            `Si necesitas cambiarla o cancelarla, escríbenos por aquí o llámanos al ${CLINIC_PHONE_DISPLAY}.`,
          createBotSession(),
          {
            type: 'agendar',
            tutorNombre,
            mascotaNombre,
            especie,
            raza: raza ?? null,
            motivo,
            fecha,
            hora,
          }
        );
      }
      if (isNo(normalized)) {
        return result(askTimeReply(current, ctx), {
          ...current,
          step: 'askTime',
          hora: undefined,
        });
      }
      return result('¿Confirmo la cita? Responde sí o no.', { ...current });
    }

    case 'cancelChoose': {
      const picked = pickCita(text, current.citas ?? []);
      if (!picked) {
        return result(
          `No encontré esa cita. Tienes estas citas próximas:\n${formatCitaList(current.citas ?? [])}\nResponde el número o el nombre de la mascota para cancelar.`,
          { ...current }
        );
      }
      return result(
        `¿Cancelo esta cita?\nMascota: ${picked.mascotaNombre}\nFecha: ${formatDateEs(picked.fecha)}\nHora: ${picked.hora}\nResponde sí para cancelar o no para conservarla.`,
        { step: 'cancelConfirm', citaId: picked.id, mascotaNombre: picked.mascotaNombre, citas: current.citas }
      );
    }

    case 'cancelConfirm': {
      const cita = (current.citas ?? []).find((c) => c.id === current.citaId);
      if (isYes(normalized)) {
        return result(
          `Listo, tu cita para ${cita?.mascotaNombre ?? current.mascotaNombre ?? 'tu mascota'} ` +
            `del ${formatDateEs(cita?.fecha ?? '')} a las ${cita?.hora ?? ''} quedó cancelada. ` +
            'Si quieres reagendar, dime "quiero una cita".',
          createBotSession(),
          { type: 'cancelar', citaId: current.citaId ?? '' }
        );
      }
      if (isNo(normalized)) {
        return result('De acuerdo, tu cita sigue en pie. ¿Te ayudo con algo más?', createBotSession());
      }
      return result('Responde sí para cancelar la cita o no para conservarla.', { ...current });
    }

    case 'rescheduleChoose': {
      const picked = pickCita(text, current.citas ?? []);
      if (!picked) {
        return result(
          `No encontré esa cita. Tienes estas citas próximas:\n${formatCitaList(current.citas ?? [])}\nResponde el número o el nombre de la mascota para reagendar.`,
          { ...current }
        );
      }
      return result(
        `¿Para qué día quieres mover la cita de ${picked.mascotaNombre}? Puedes escribir "hoy", "mañana" o una fecha como 16/12/2026.`,
        { step: 'rescheduleDate', citaId: picked.id, mascotaNombre: picked.mascotaNombre }
      );
    }

    case 'rescheduleDate': {
      const fecha = parseBotDate(text, ctx.today) ?? extractDateFromText(text, ctx.today);
      if (!fecha || fecha < ctx.today || isSundayIso(fecha)) {
        return result(
          `Esa fecha no me sirve (atendemos de lunes a sábado). ¿Para qué día quieres mover la cita de ${current.mascotaNombre ?? 'tu mascota'}?`,
          { ...current }
        );
      }
      const next: BotSession = { ...current, step: 'rescheduleTime', fecha };
      return result(askTimeReply(next, ctx), next);
    }

    case 'rescheduleTime': {
      const hora = parseBotTime(text);
      if (!hora || !isWithinClinicHours(hora)) {
        return result(
          `Esa hora no está dentro de nuestro horario de consulta (${OPEN_TIME} a ${CLOSE_TIME}). ${askTimeReply(current, ctx)}`,
          { ...current }
        );
      }
      if (!slotLooksFree(current, ctx, hora)) {
        return result(slotBusyReply(ctx, current.fecha ?? ''), { ...current });
      }
      const next: BotSession = { ...current, step: 'rescheduleConfirm', hora };
      return result(
        `Te confirmo el cambio:\nMascota: ${next.mascotaNombre ?? ''}\nNueva fecha: ${formatDateEs(next.fecha ?? '')}\nNueva hora: ${hora}\n\n¿Confirmo el cambio? Responde sí o no.`,
        next
      );
    }

    case 'rescheduleConfirm': {
      if (isYes(normalized)) {
        return result(
          `¡Listo! Tu cita para ${current.mascotaNombre ?? 'tu mascota'} quedó reagendada ` +
            `para el ${formatDateEs(current.fecha ?? '')} a las ${current.hora ?? ''}. ` +
            `Te esperamos en ${CLINIC_ADDRESS}`,
          createBotSession(),
          {
            type: 'reagendar',
            citaId: current.citaId ?? '',
            fecha: current.fecha ?? '',
            hora: current.hora ?? '',
          }
        );
      }
      if (isNo(normalized)) {
        return result(askTimeReply(current, ctx), {
          ...current,
          step: 'rescheduleTime',
          hora: undefined,
        });
      }
      return result('¿Confirmo el cambio? Responde sí o no.', { ...current });
    }

    default:
      return result(FALLBACK_REPLY, createBotSession());
  }
}

/**
 * La RPC de agendar/reagendar rechazó por horario ocupado: se vuelve a
 * pedir hora con los horarios libres recién consultados.
 */
export function slotConflictResult(session: BotSession, ctx: BotContext): BotResult {
  const backStep: BotStep = session.citaId ? 'rescheduleTime' : 'askTime';
  return result(slotBusyReply(ctx, session.fecha ?? ''), {
    ...session,
    step: backStep,
    hora: undefined,
  });
}

/** La RPC de una acción falló por otra causa: mensaje honesto, sin prometer. */
export function actionFailedReply(): string {
  return (
    'Disculpa, tuve un problema para completar eso en este momento. ' +
    `Por favor llámanos al ${CLINIC_PHONE_DISPLAY} y te atendemos de inmediato.`
  );
}

/** ¿El error de la RPC parece un choque de horario? (texto libre de Postgres/PostgREST) */
export function looksLikeSlotConflict(errorMessage: string): boolean {
  const t = normalizeText(errorMessage || '');
  return (
    t.includes('ocupad') ||
    t.includes('conflict') ||
    t.includes('conflicto') ||
    t.includes('no disponible') ||
    t.includes('solap') ||
    t.includes('duplicate') ||
    t.includes('unique')
  );
}

// ---------------------------------------------------------------------------
// Cliente RPC / Evolution con fetch inyectable (sin globales de Deno)
// ---------------------------------------------------------------------------

export interface RpcClientConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export class RpcError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Llama una función RPC de Postgres vía PostgREST con la service_role key. */
export async function callRpc<T = unknown>(
  config: RpcClientConfig,
  fn: string,
  params: Record<string, unknown>
): Promise<T> {
  const fetchFn = config.fetchFn ?? fetch;
  const base = config.supabaseUrl.replace(/\/+$/, '');
  const res = await fetchWithTimeout(
    fetchFn,
    `${base}/rest/v1/rpc/${fn}`,
    {
      method: 'POST',
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    },
    config.timeoutMs ?? 15000
  );
  const text = await res.text();
  if (!res.ok) {
    throw new RpcError(`RPC ${fn} falló (${res.status}): ${text.slice(0, 500)}`, res.status);
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

/** Encola en la outbox de la 0006 vía RPC (dedupe por dedupe_key). */
export async function enqueueOutbox(
  config: RpcClientConfig,
  row: {
    tipo: string;
    telefono: string;
    mensaje: string;
    citaId?: string | null;
    dedupeKey: string;
  }
): Promise<void> {
  const tiposValidos = new Set([
    'confirmacion',
    'recordatorio',
    'cancelacion',
    'reagendada',
    'urgencia_acuse',
    'mensaje',
  ]);
  await callRpc(config, 'salud_animal_encolar_whatsapp', {
    p_tipo: tiposValidos.has(row.tipo) ? row.tipo : 'mensaje',
    p_telefono: row.telefono,
    p_plantilla: row.tipo,
    p_payload: { texto: row.mensaje },
    p_dedupe_key: row.dedupeKey,
    p_turno_id: row.citaId ?? null,
    p_alerta_id: null,
    p_programado_para: new Date().toISOString(),
  });
}

export interface EvolutionConfig {
  apiUrl: string;
  apiKey: string;
  instance: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Envía un texto por Evolution API: POST /message/sendText/{instance} */
export async function sendEvolutionText(
  config: EvolutionConfig,
  phone: string,
  text: string
): Promise<void> {
  const fetchFn = config.fetchFn ?? fetch;
  const base = config.apiUrl.replace(/\/+$/, '');
  const number = String(phone).replace(/\D/g, '');
  const res = await fetchWithTimeout(
    fetchFn,
    `${base}/message/sendText/${encodeURIComponent(config.instance)}`,
    {
      method: 'POST',
      headers: { apikey: config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number, text }),
    },
    config.timeoutMs ?? 15000
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Evolution sendText falló (${res.status}): ${body.slice(0, 500)}`);
  }
}
