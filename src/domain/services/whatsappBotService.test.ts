import { describe, it, expect, beforeEach } from 'vitest';
import {
  BOT_CONFIG_STORAGE_KEY,
  DEFAULT_BOT_CONFIG,
  createBotSession,
  detectUrgency,
  getInfoReply,
  loadBotConfig,
  normalizeIncomingText,
  parseBotDate,
  parseBotTime,
  processBotMessage,
  saveBotConfig,
  type BotContext,
  type BotSession,
} from './whatsappBotService';
import type { MedicalAppointment as Appointment, Patient as PatientType } from '../types';

/**
 * Fecha fija para que los tests no dependan del día real:
 * lunes 7 de diciembre de 2026. "Mañana" es martes 8, el domingo
 * siguiente es 13 de diciembre.
 */
const TODAY = '2026-12-07';

function makePatient(overrides: Partial<PatientType> = {}): PatientType {
  return {
    id: 'p-1',
    ownerId: 'o-1',
    ownerName: 'Ana López',
    name: 'Firulais',
    species: 'Canino',
    breed: 'Labrador',
    sex: 'Macho',
    birthDate: '2020-05-01',
    status: 'active',
    ...overrides,
  };
}

function makeAppointment(overrides: Partial<Appointment> = {}): Appointment {
  return {
    id: 'a-1',
    patientId: 'p-1',
    patientName: 'Firulais',
    species: 'Canino',
    breed: 'Labrador',
    ownerName: 'Ana López',
    vetName: 'Dra. Pérez',
    date: '2026-12-08',
    time: '10:00',
    endTime: '11:00',
    reason: 'Revisión general',
    status: 'confirmed',
    ...overrides,
  };
}

function makeContext(overrides: Partial<BotContext> = {}): BotContext {
  return {
    config: loadBotConfig(),
    appointments: [],
    patients: [makePatient()],
    today: TODAY,
    ...overrides,
  };
}

/** Avanza el flujo hasta el paso askTime con fecha 2026-12-08. */
function sessionAtAskTime(context: BotContext): BotSession {
  let session = createBotSession();
  session = processBotMessage('Quiero agendar una cita', session, context).session;
  session = processBotMessage('Firulais', session, context).session;
  session = processBotMessage('Revisión general', session, context).session;
  session = processBotMessage('mañana', session, context).session;
  expect(session.step).toBe('askTime');
  expect(session.date).toBe('2026-12-08');
  return session;
}

describe('whatsappBotService', () => {
  beforeEach(() => {
    localStorage.removeItem(BOT_CONFIG_STORAGE_KEY);
  });

  describe('normalizeIncomingText', () => {
    it('pasa a minúsculas, quita acentos y colapsa espacios', () => {
      expect(normalizeIncomingText('  Hola   CONVOCATORÍA  ')).toBe('hola convocatoria');
      expect(normalizeIncomingText('CONVULSIÓN')).toBe('convulsion');
    });

    it('conserva la ñ', () => {
      expect(normalizeIncomingText('MAÑANA')).toBe('mañana');
      expect(normalizeIncomingText('niño')).toBe('niño');
    });

    it('devuelve cadena vacía para texto no válido', () => {
      expect(normalizeIncomingText('')).toBe('');
    });
  });

  describe('detectUrgency', () => {
    const keywords = DEFAULT_BOT_CONFIG.urgencyKeywords;

    it('detecta una urgencia con la palabra exacta', () => {
      const res = detectUrgency('Mi perro tiene una fractura en la pata', keywords);
      expect(res.isUrgent).toBe(true);
      expect(res.matchedKeywords).toContain('fractura');
    });

    it('detecta sin importar mayúsculas ni acentos', () => {
      const res = detectUrgency('MI GATO TIENE UNA CONVULSION', keywords);
      expect(res.isUrgent).toBe(true);
      expect(res.matchedKeywords).toContain('convulsión');
    });

    it('detecta frases de varias palabras', () => {
      const res = detectUrgency('Ayuda, mi perro no respira', keywords);
      expect(res.isUrgent).toBe(true);
      expect(res.matchedKeywords).toEqual(expect.arrayContaining(['no respira', 'ayuda']));
    });

    it('detecta varias palabras clave a la vez', () => {
      const res = detectUrgency('Lo atropellaron y está sangrando', keywords);
      expect(res.isUrgent).toBe(true);
      expect(res.matchedKeywords).toEqual(
        expect.arrayContaining(['atropellaron', 'sangrando'])
      );
    });

    it('no marca urgencia en un mensaje normal de cita', () => {
      const res = detectUrgency('Quiero agendar una cita para mañana', keywords);
      expect(res).toEqual({ isUrgent: false, matchedKeywords: [] });
    });

    it('no marca urgencia con "urgente" dentro de otra frase', () => {
      // "urgente" no es una palabra clave: solo "urgencia" lo es.
      const res = detectUrgency('No es urgente, solo quiero una cita de revisión', keywords);
      expect(res.isUrgent).toBe(false);
      expect(res.matchedKeywords).toEqual([]);
    });

    it('no marca urgencia por una subcadena dentro de otra palabra', () => {
      // "grave" no debe dispararse dentro de "gravemente" ni "ayuda" en "ayudante".
      const res = detectUrgency('El ayudante llegó gravemente tarde', keywords);
      expect(res.isUrgent).toBe(false);
    });
  });

  describe('loadBotConfig / saveBotConfig', () => {
    it('devuelve la configuración por defecto cuando no hay nada guardado', () => {
      const config = loadBotConfig();
      expect(config.enabled).toBe(true);
      expect(config.urgencyKeywords).toContain('emergencia');
      expect(config.messages.hours).toContain('08:00');
      expect(config.messages.location).toContain('José Bernardo Couto 226');
      expect(config.messages.prices).toContain('55 7958 0706');
      expect(config.messages.prices).not.toMatch(/\$\d/);
    });

    it('guarda y vuelve a cargar una configuración modificada', () => {
      const config = loadBotConfig();
      const modified = {
        ...config,
        messages: { ...config.messages, greeting: 'Hola, ¿qué tal?' },
      };
      saveBotConfig(modified);
      expect(loadBotConfig().messages.greeting).toBe('Hola, ¿qué tal?');
    });

    it('devuelve el default si lo guardado está dañado', () => {
      localStorage.setItem(BOT_CONFIG_STORAGE_KEY, '{no es json');
      expect(loadBotConfig().messages.greeting).toBe(DEFAULT_BOT_CONFIG.messages.greeting);
    });

    it('completa los mensajes que falten en lo guardado con el default', () => {
      localStorage.setItem(
        BOT_CONFIG_STORAGE_KEY,
        JSON.stringify({ enabled: false, messages: { greeting: 'Hola' } })
      );
      const config = loadBotConfig();
      expect(config.enabled).toBe(false);
      expect(config.messages.greeting).toBe('Hola');
      expect(config.messages.hours).toBe(DEFAULT_BOT_CONFIG.messages.hours);
    });
  });

  describe('getInfoReply', () => {
    const config = DEFAULT_BOT_CONFIG;

    it('responde horarios', () => {
      const reply = getInfoReply('¿Qué horarios tienen?', config);
      expect(reply).toContain('lunes a sábado');
      expect(reply).toContain('08:00 a 19:00');
    });

    it('responde ubicación con la dirección real', () => {
      const reply = getInfoReply('¿Dónde están ubicados?', config);
      expect(reply).toContain('José Bernardo Couto 226');
      expect(reply).toContain('Nezahualcóyotl');
    });

    it('responde precios sin inventar montos', () => {
      const reply = getInfoReply('¿Cuánto cuesta una consulta?', config);
      expect(reply).toContain('55 7958 0706');
      expect(reply).not.toMatch(/\$\d/);
    });

    it('responde servicios', () => {
      const reply = getInfoReply('¿Qué servicios ofrecen?', config);
      expect(reply).toContain('vacunación');
      expect(reply).toContain('urgencias');
    });

    it('responde contacto con el teléfono', () => {
      const reply = getInfoReply('¿Cuál es su teléfono?', config);
      expect(reply).toContain('55 7958 0706');
    });

    it('devuelve null cuando no hay intención de información', () => {
      expect(getInfoReply('Quiero agendar una cita', config)).toBeNull();
      expect(getInfoReply('Hola', config)).toBeNull();
      expect(getInfoReply('', config)).toBeNull();
    });
  });

  describe('parseBotDate', () => {
    it('acepta "hoy" y "mañana"', () => {
      expect(parseBotDate('hoy', TODAY)).toBe('2026-12-07');
      expect(parseBotDate('mañana', TODAY)).toBe('2026-12-08');
      expect(parseBotDate('manana', TODAY)).toBe('2026-12-08');
    });

    it('acepta dd/mm, dd-mm y YYYY-MM-DD', () => {
      expect(parseBotDate('10/12', TODAY)).toBe('2026-12-10');
      expect(parseBotDate('10-12', TODAY)).toBe('2026-12-10');
      expect(parseBotDate('2026-12-10', TODAY)).toBe('2026-12-10');
    });

    it('rechaza fechas imposibles y texto libre', () => {
      expect(parseBotDate('32/12', TODAY)).toBeNull();
      expect(parseBotDate('10/13', TODAY)).toBeNull();
      expect(parseBotDate('el viernes', TODAY)).toBeNull();
      expect(parseBotDate('', TODAY)).toBeNull();
    });
  });

  describe('parseBotTime', () => {
    it('acepta HH:MM, H:MM y solo la hora', () => {
      expect(parseBotTime('10:00')).toBe('10:00');
      expect(parseBotTime('9:30')).toBe('09:30');
      expect(parseBotTime('10')).toBe('10:00');
    });

    it('rechaza horas imposibles y texto libre', () => {
      expect(parseBotTime('25:00')).toBeNull();
      expect(parseBotTime('10:70')).toBeNull();
      expect(parseBotTime('a las diez')).toBeNull();
    });
  });

  describe('processBotMessage: flujo completo de agendamiento', () => {
    it('completa el flujo feliz con mascota conocida', () => {
      const context = makeContext();
      let session = createBotSession();

      let res = processBotMessage('Hola, quiero agendar una cita', session, context);
      expect(res.session.step).toBe('askPet');
      expect(res.reply).toBe(context.config.messages.askPet);
      session = res.session;

      res = processBotMessage('Firulais', session, context);
      expect(res.session.step).toBe('askReason');
      expect(res.session.petName).toBe('Firulais');
      session = res.session;

      res = processBotMessage('Revisión general', session, context);
      expect(res.session.step).toBe('askDate');
      expect(res.session.reason).toBe('Revisión general');
      session = res.session;

      res = processBotMessage('mañana', session, context);
      expect(res.session.step).toBe('askTime');
      expect(res.session.date).toBe('2026-12-08');
      session = res.session;

      res = processBotMessage('10', session, context);
      expect(res.session.step).toBe('confirm');
      expect(res.session.time).toBe('10:00');
      expect(res.reply).toContain('Firulais');
      expect(res.reply).toContain('2026-12-08');
      expect(res.reply).toContain('10:00');
      session = res.session;

      res = processBotMessage('sí', session, context);
      expect(res.session.step).toBe('idle');
      expect(res.completedBooking).toEqual({
        petName: 'Firulais',
        reason: 'Revisión general',
        date: '2026-12-08',
        time: '10:00',
      });
      expect(res.reply).toContain('cita quedó agendada');
      expect(res.reply).toContain('Firulais');
      expect(res.isUrgent).toBe(false);
    });

    it('acepta una mascota desconocida avisando que se registrará como nueva', () => {
      const context = makeContext();
      let session = createBotSession();
      session = processBotMessage('Quiero una cita', session, context).session;

      const res = processBotMessage('Pelusa', session, context);
      expect(res.session.step).toBe('askReason');
      expect(res.session.petName).toBe('Pelusa');
      expect(res.reply).toContain('Pelusa');
      expect(res.reply).toContain('mascota nueva');
    });

    it('no modifica la sesión recibida', () => {
      const context = makeContext();
      const session = createBotSession();
      processBotMessage('Quiero agendar una cita', session, context);
      expect(session.step).toBe('idle');
    });
  });

  describe('processBotMessage: validación de fecha', () => {
    function sessionAtAskDate(context: BotContext): BotSession {
      let session = createBotSession();
      session = processBotMessage('Quiero una cita', session, context).session;
      session = processBotMessage('Firulais', session, context).session;
      session = processBotMessage('Vacuna', session, context).session;
      expect(session.step).toBe('askDate');
      return session;
    }

    it('rechaza una fecha pasada y pide otra', () => {
      const context = makeContext();
      const session = sessionAtAskDate(context);
      const res = processBotMessage('05/12', session, context);
      expect(res.session.step).toBe('askDate');
      expect(res.session.date).toBeUndefined();
      expect(res.reply).toBe(context.config.messages.askDate);
    });

    it('rechaza un domingo (la clínica atiende Lun–Sáb) y pide otra fecha', () => {
      const context = makeContext();
      const session = sessionAtAskDate(context);
      const res = processBotMessage('13/12', session, context);
      expect(res.session.step).toBe('askDate');
      expect(res.session.date).toBeUndefined();
      expect(res.reply).toBe(context.config.messages.askDate);
    });

    it('rechaza una fecha que no se entiende y se queda en askDate', () => {
      const context = makeContext();
      const session = sessionAtAskDate(context);
      const res = processBotMessage('el viernes que viene', session, context);
      expect(res.session.step).toBe('askDate');
    });

    it('acepta "hoy" (lunes) como fecha válida', () => {
      const context = makeContext();
      const session = sessionAtAskDate(context);
      const res = processBotMessage('hoy', session, context);
      expect(res.session.step).toBe('askTime');
      expect(res.session.date).toBe('2026-12-07');
    });
  });

  describe('processBotMessage: validación de hora', () => {
    it('rechaza horas fuera de 08:00–19:00 y se queda en askTime', () => {
      const context = makeContext();
      const session = sessionAtAskTime(context);
      const res = processBotMessage('7:30', session, context);
      expect(res.session.step).toBe('askTime');
      const res2 = processBotMessage('20:00', session, context);
      expect(res2.session.step).toBe('askTime');
    });

    it('acepta los límites 08:00 y 19:00', () => {
      const context = makeContext();
      const session = sessionAtAskTime(context);
      expect(processBotMessage('8', session, context).session.time).toBe('08:00');
      expect(processBotMessage('19:00', session, context).session.time).toBe('19:00');
    });
  });

  describe('processBotMessage: horario ocupado', () => {
    it('al confirmar un horario ocupado ofrece las 3 siguientes horas libres y vuelve a askTime', () => {
      const context = makeContext({
        appointments: [makeAppointment({ date: '2026-12-08', time: '10:00', endTime: '11:00' })],
      });
      const session = sessionAtAskTime(context);
      const atConfirm = processBotMessage('10:00', session, context);
      expect(atConfirm.session.step).toBe('confirm');

      const res = processBotMessage('sí', atConfirm.session, context);
      expect(res.session.step).toBe('askTime');
      expect(res.completedBooking).toBeUndefined();
      expect(res.reply).toContain('ocupado');
      expect(res.reply).toContain('11:00');
      expect(res.reply).toContain('11:30');
      expect(res.reply).toContain('12:00');
    });

    it('detecta el solape aunque la cita existente empiece dentro de la hora pedida', () => {
      const context = makeContext({
        appointments: [makeAppointment({ date: '2026-12-08', time: '10:30', endTime: '11:30' })],
      });
      const session = sessionAtAskTime(context);
      const atConfirm = processBotMessage('10:00', session, context);
      const res = processBotMessage('sí', atConfirm.session, context);
      expect(res.session.step).toBe('askTime');
      expect(res.reply).toContain('ocupado');
    });

    it('no bloquea por una cita cancelada ese día', () => {
      const context = makeContext({
        appointments: [
          makeAppointment({ date: '2026-12-08', time: '10:00', status: 'cancelled' }),
        ],
      });
      const session = sessionAtAskTime(context);
      const atConfirm = processBotMessage('10:00', session, context);
      const res = processBotMessage('sí', atConfirm.session, context);
      expect(res.completedBooking).toBeDefined();
      expect(res.completedBooking?.time).toBe('10:00');
    });

    it('al responder "no" en la confirmación vuelve a pedir la hora', () => {
      const context = makeContext();
      const session = sessionAtAskTime(context);
      const atConfirm = processBotMessage('10:00', session, context);
      const res = processBotMessage('no, mejor otra hora', atConfirm.session, context);
      expect(res.session.step).toBe('askTime');
      expect(res.completedBooking).toBeUndefined();
    });
  });

  describe('processBotMessage: cancelación', () => {
    it('"cancelar" reinicia a idle en cualquier paso', () => {
      const context = makeContext();
      const session = sessionAtAskTime(context);
      const res = processBotMessage('cancelar', session, context);
      expect(res.session).toEqual(createBotSession());
      expect(res.completedBooking).toBeUndefined();
    });

    it('"salir" también reinicia a idle', () => {
      const context = makeContext();
      let session = createBotSession();
      session = processBotMessage('Quiero una cita', session, context).session;
      const res = processBotMessage('salir', session, context);
      expect(res.session.step).toBe('idle');
    });
  });

  describe('processBotMessage: información', () => {
    it('responde horarios sin entrar al flujo de agendamiento', () => {
      const context = makeContext();
      const res = processBotMessage('¿Qué horarios tienen?', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('08:00 a 19:00');
    });

    it('responde ubicación sin entrar al flujo de agendamiento', () => {
      const context = makeContext();
      const res = processBotMessage('¿Dónde están?', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('José Bernardo Couto 226');
    });

    it('responde con el mensaje de fallback cuando no entiende', () => {
      const context = makeContext();
      const res = processBotMessage('hola buenas', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toBe(context.config.messages.fallback);
    });
  });

  describe('processBotMessage: urgencia con prioridad', () => {
    it('la urgencia responde con el mensaje de urgencia y no avanza el flujo', () => {
      const context = makeContext();
      const res = processBotMessage(
        'Ayuda, atropellaron a mi perro y está sangrando',
        createBotSession(),
        context
      );
      expect(res.isUrgent).toBe(true);
      expect(res.matchedKeywords).toEqual(
        expect.arrayContaining(['ayuda', 'atropellaron', 'sangrando'])
      );
      expect(res.reply).toContain('55 7958 0706');
      expect(res.reply).toContain('24 horas');
      expect(res.session.step).toBe('idle');
    });

    it('la urgencia interrumpe un agendamiento a medias sin perder la sesión', () => {
      const context = makeContext();
      const session = sessionAtAskTime(context);
      const res = processBotMessage('¡Mi gato tiene una convulsión!', session, context);
      expect(res.isUrgent).toBe(true);
      expect(res.reply).toBe(context.config.messages.urgency);
      expect(res.session).toEqual(session);
      expect(res.completedBooking).toBeUndefined();
    });

    it('la urgencia tiene prioridad sobre la intención de agendar', () => {
      const context = makeContext();
      const res = processBotMessage(
        'Quiero una cita urgente, mi perro no se mueve',
        createBotSession(),
        context
      );
      expect(res.isUrgent).toBe(true);
      expect(res.session.step).toBe('idle');
    });
  });

  describe('processBotMessage: saludo y formas de pago', () => {
    it('"Hola" responde el saludo sin entrar al flujo', () => {
      const context = makeContext();
      const res = processBotMessage('Hola', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toBe(context.config.messages.greeting);
    });

    it('"¿Aceptan tarjeta?" responde las formas de pago', () => {
      const context = makeContext();
      const res = processBotMessage('¿Aceptan tarjeta?', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('Mercado Pago');
      expect(res.reply).toContain('efectivo');
    });
  });

  describe('processBotMessage: disponibilidad', () => {
    it('"¿Tienen lugar mañana?" lista los huecos libres de mañana', () => {
      const context = makeContext();
      const res = processBotMessage('¿Tienen lugar mañana?', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('08/12/2026');
      expect(res.reply).toContain('08:00');
      expect(res.reply).toContain('11:30');
    });

    it('sin fecha, pregunta para qué día y luego responde la disponibilidad', () => {
      const context = makeContext({
        appointments: [makeAppointment({ date: '2026-12-08', time: '10:00', endTime: '11:00' })],
      });
      let session = createBotSession();
      let res = processBotMessage('¿Qué horarios libres tienen?', session, context);
      expect(res.session.step).toBe('askAvailabilityDate');
      res = processBotMessage('mañana', res.session, context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('08/12/2026');
      expect(res.reply).toContain('11:00');
    });

    it('el domingo responde que no hay consultas', () => {
      const context = makeContext();
      const res = processBotMessage('¿Tienen lugar el domingo?', createBotSession(), context);
      // "el domingo" no trae fecha interpretable: pregunta el día.
      expect(res.session.step).toBe('askAvailabilityDate');
      const res2 = processBotMessage('13/12', res.session, context);
      expect(res2.reply).toContain('domingo');
    });
  });

  describe('processBotMessage: cancelar y reprogramar cita', () => {
    function contextWithAppointment(): BotContext {
      return makeContext({
        senderPhone: '525500000001',
        appointments: [
          makeAppointment({
            id: 'a-1',
            date: '2026-12-08',
            time: '10:00',
            endTime: '11:00',
            whatsappPhone: '525500000001',
          }),
        ],
      });
    }

    it('cancelar una cita la cancela tras confirmar', () => {
      const context = contextWithAppointment();
      let session = createBotSession();
      let res = processBotMessage('Quiero cancelar mi cita', session, context);
      expect(res.session.step).toBe('cancelConfirm');
      expect(res.reply).toContain('¿Cancelo esta cita?');
      expect(res.reply).toContain('Firulais');
      res = processBotMessage('sí', res.session, context);
      expect(res.cancelledAppointmentId).toBe('a-1');
      expect(res.reply).toContain('quedó cancelada');
      expect(res.session.step).toBe('idle');
    });

    it('si no tiene citas próximas, lo dice sin entrar al flujo', () => {
      const context = makeContext({ senderPhone: '525599999999', appointments: [] });
      const res = processBotMessage('Quiero cancelar mi cita', createBotSession(), context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('No encontré citas próximas');
    });

    it('reprogramar mueve la cita a otro día y hora libres', () => {
      const context = contextWithAppointment();
      let session = createBotSession();
      let res = processBotMessage('Quiero reprogramar mi cita', session, context);
      expect(res.session.step).toBe('rescheduleDate');
      res = processBotMessage('09/12', res.session, context);
      expect(res.session.step).toBe('rescheduleTime');
      res = processBotMessage('11:00', res.session, context);
      expect(res.session.step).toBe('rescheduleConfirm');
      expect(res.reply).toContain('09/12/2026');
      res = processBotMessage('sí', res.session, context);
      expect(res.rescheduledAppointment).toEqual({ id: 'a-1', date: '2026-12-09', time: '11:00' });
      expect(res.reply).toContain('reprogramada');
    });

    it('reprogramar a un horario ocupado ofrece alternativas', () => {
      const context = makeContext({
        senderPhone: '525500000001',
        appointments: [
          makeAppointment({ id: 'a-1', date: '2026-12-08', time: '10:00', endTime: '11:00', whatsappPhone: '525500000001' }),
          makeAppointment({ id: 'a-2', date: '2026-12-09', time: '11:00', endTime: '12:00', patientName: 'Luna' }),
        ],
      });
      let session = createBotSession();
      let res = processBotMessage('Quiero reprogramar mi cita', session, context);
      res = processBotMessage('09/12', res.session, context);
      res = processBotMessage('11:00', res.session, context);
      expect(res.session.step).toBe('rescheduleTime');
      expect(res.reply).toContain('ocupado');
      expect(res.reply).toContain('12:00');
    });
  });

  describe('processBotMessage: estado de cirugía y vacunas', () => {
    it('pregunta por la mascota y responde su estado de cirugía', () => {
      const context = makeContext({
        patients: [makePatient({ surgeryStatus: 'en_recuperacion' })],
      });
      let session = createBotSession();
      let res = processBotMessage('¿Cómo está Firulais? Lo operaron hoy', session, context);
      expect(res.session.step).toBe('askSurgeryPet');
      res = processBotMessage('Firulais', res.session, context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('Firulais');
      expect(res.reply).toContain('En recuperación');
    });

    it('si no hay cirugía en curso, lo dice', () => {
      const context = makeContext();
      let session = createBotSession();
      let res = processBotMessage('¿Cómo está Firulais?', session, context);
      res = processBotMessage('Firulais', res.session, context);
      expect(res.reply).toContain('No tenemos registrada ninguna cirugía');
    });

    it('responde el semáforo de vacunas de la mascota', () => {
      const context = makeContext({ vaccineDoses: [] });
      let session = createBotSession();
      let res = processBotMessage('¿Qué vacunas le faltan a Firulais?', session, context);
      expect(res.session.step).toBe('askVaccinePet');
      res = processBotMessage('Firulais', res.session, context);
      expect(res.session.step).toBe('idle');
      expect(res.reply).toContain('Firulais');
      expect(res.reply).toContain('Rabia');
      expect(res.reply).toContain('Vencido');
    });
  });

  describe('processBotMessage: respuestas a recordatorios', () => {
    function reminderContext(): BotContext {
      const appt = makeAppointment({ id: 'a-1', date: '2026-12-08', time: '10:00' });
      return makeContext({
        senderPhone: '525500000001',
        appointments: [appt],
        pendingReminderAppointment: appt,
      });
    }

    it('CONFIRMAR confirma la cita recordada', () => {
      const context = reminderContext();
      const res = processBotMessage('CONFIRMAR', createBotSession(), context);
      expect(res.confirmedAppointmentId).toBe('a-1');
      expect(res.reminderAction).toBe('confirmar');
      expect(res.reply).toContain('confirmada');
    });

    it('CANCELAR cancela la cita recordada', () => {
      const context = reminderContext();
      const res = processBotMessage('CANCELAR', createBotSession(), context);
      expect(res.cancelledAppointmentId).toBe('a-1');
      expect(res.reminderAction).toBe('cancelar');
      expect(res.reply).toContain('cancelada');
    });

    it('REAGENDAR inicia el flujo de reprogramación de la cita recordada', () => {
      const context = reminderContext();
      let session = createBotSession();
      let res = processBotMessage('REAGENDAR', session, context);
      expect(res.session.step).toBe('reminderRescheduleDate');
      res = processBotMessage('09/12', res.session, context);
      expect(res.session.step).toBe('reminderRescheduleTime');
      res = processBotMessage('11:00', res.session, context);
      expect(res.session.step).toBe('reminderRescheduleConfirm');
      res = processBotMessage('sí', res.session, context);
      expect(res.rescheduledAppointment).toEqual({ id: 'a-1', date: '2026-12-09', time: '11:00' });
      expect(res.reminderAction).toBe('reagendar');
    });
  });
});
