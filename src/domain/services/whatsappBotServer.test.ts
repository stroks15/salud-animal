import { describe, expect, it, vi } from 'vitest';
// La lógica pura vive en supabase/functions/_shared para compartirla con las
// Edge Functions (Deno). No usa globales de Deno ni de navegador.
import {
  callRpc,
  createBotSession,
  detectUrgency,
  extractSession,
  isPaused,
  normalizeCitas,
  normalizeDisponibilidad,
  normalizeMxPhone,
  normalizeOutboxRows,
  parseBotDate,
  parseBotTime,
  parseEvolutionWebhookMessages,
  parseReminderReply,
  parseStaffCommand,
  phoneFromRemoteJid,
  processServerMessage,
  safeEqual,
  sendEvolutionText,
  slotConflictResult,
  todayInClinicZone,
  type BotContext,
  type BotSession,
  type CitaResumen,
} from '../../../supabase/functions/_shared/whatsappBotServer';

const TODAY = '2026-12-15'; // martes

const CITA: CitaResumen = {
  id: 'cita-1',
  mascotaNombre: 'Firulais',
  fecha: '2026-12-16',
  hora: '10:00',
  motivo: 'Vacuna',
};

function ctx(overrides: Partial<BotContext> = {}): BotContext {
  return { today: TODAY, citas: [], freeSlots: null, ...overrides };
}

describe('teléfonos y secretos', () => {
  it('normaliza teléfonos MX', () => {
    expect(normalizeMxPhone('55 1234 5678')).toBe('525512345678');
    expect(normalizeMxPhone('5215512345678')).toBe('525512345678');
    expect(normalizeMxPhone('525512345678')).toBe('525512345678');
    expect(normalizeMxPhone('')).toBeNull();
  });

  it('extrae teléfono del remoteJid e ignora grupos', () => {
    expect(phoneFromRemoteJid('525512345678@s.whatsapp.net')).toBe('525512345678');
    expect(phoneFromRemoteJid('5215512345678@s.whatsapp.net')).toBe('525512345678');
    expect(phoneFromRemoteJid('123456@g.us')).toBeNull();
    expect(phoneFromRemoteJid(null)).toBeNull();
  });

  it('safeEqual compara secretos', () => {
    expect(safeEqual('secreto', 'secreto')).toBe(true);
    expect(safeEqual('secreto', 'otro')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
  });
});

describe('parseEvolutionWebhookMessages', () => {
  const payload = {
    event: 'messages.upsert',
    data: {
      key: { remoteJid: '525512345678@s.whatsapp.net', fromMe: false, id: 'ABC123' },
      message: { conversation: 'Hola, quiero una cita' },
      messageTimestamp: 1765800000,
    },
  };

  it('parsea conversation', () => {
    expect(parseEvolutionWebhookMessages(payload)).toEqual([
      {
        remoteJid: '525512345678@s.whatsapp.net',
        fromMe: false,
        text: 'Hola, quiero una cita',
        timestamp: 1765800000,
        messageId: 'ABC123',
      },
    ]);
  });

  it('parsea extendedTextMessage y data como arreglo', () => {
    const msgs = parseEvolutionWebhookMessages({
      event: 'messages.upsert',
      data: [
        {
          key: { remoteJid: '525512345678@s.whatsapp.net', fromMe: true, id: 'X1' },
          message: { extendedTextMessage: { text: '#pausar 30' } },
          messageTimestamp: 1,
        },
      ],
    });
    expect(msgs[0].text).toBe('#pausar 30');
    expect(msgs[0].fromMe).toBe(true);
  });

  it('ignora eventos que no son messages.upsert y mensajes sin texto', () => {
    expect(parseEvolutionWebhookMessages({ event: 'connection.update', data: {} })).toEqual([]);
    expect(
      parseEvolutionWebhookMessages({
        event: 'messages.upsert',
        data: {
          key: { remoteJid: '525512345678@s.whatsapp.net', fromMe: false, id: 'IMG' },
          message: { imageMessage: {} },
        },
      })
    ).toEqual([]);
    expect(parseEvolutionWebhookMessages(null)).toEqual([]);
  });
});

describe('comandos del personal (fromMe)', () => {
  it('parsea #pausar, #pausar N y #reanudar', () => {
    expect(parseStaffCommand('#pausar')).toEqual({ type: 'pausar', minutes: 60 });
    expect(parseStaffCommand('#pausar 120')).toEqual({ type: 'pausar', minutes: 120 });
    expect(parseStaffCommand('#pausar 9999')).toEqual({ type: 'pausar', minutes: 1440 });
    expect(parseStaffCommand('#reanudar')).toEqual({ type: 'reanudar' });
    expect(parseStaffCommand('pausar')).toBeNull();
    expect(parseStaffCommand('hola')).toBeNull();
  });
});

describe('urgencias', () => {
  it('detecta palabras clave sin importar acentos', () => {
    expect(detectUrgency('Mi perro está sangrando mucho').isUrgent).toBe(true);
    expect(detectUrgency('tuvo una convulsion').isUrgent).toBe(true);
    expect(detectUrgency('quiero una cita para vacuna').isUrgent).toBe(false);
  });

  it('la urgencia tiene prioridad y dice llamar al 55 7958 0706', () => {
    const r = processServerMessage('ayuda, mi gato no respira', { step: 'askPet' }, ctx());
    expect(r.isUrgent).toBe(true);
    expect(r.reply).toContain('55 7958 0706');
    expect(r.session.step).toBe('askPet'); // no avanza el flujo
  });
});

describe('fechas y horas', () => {
  it('parseBotDate entiende hoy/mañana/dd-mm-aaaa', () => {
    expect(parseBotDate('hoy', TODAY)).toBe('2026-12-15');
    expect(parseBotDate('mañana', TODAY)).toBe('2026-12-16');
    expect(parseBotDate('20/12/2026', TODAY)).toBe('2026-12-20');
    expect(parseBotDate('31/02/2026', TODAY)).toBeNull();
    expect(parseBotDate('cuando sea', TODAY)).toBeNull();
  });

  it('parseBotTime entiende 10, 10:30, 4 pm', () => {
    expect(parseBotTime('10')).toBe('10:00');
    expect(parseBotTime('10:30')).toBe('10:30');
    expect(parseBotTime('4 pm')).toBe('16:00');
    expect(parseBotTime('25:00')).toBeNull();
  });

  it('todayInClinicZone usa America/Mexico_City', () => {
    // 2026-12-15T03:00Z aún es 2026-12-14 en Ciudad de México (UTC-6).
    expect(todayInClinicZone(new Date('2026-12-15T03:00:00Z'))).toBe('2026-12-14');
    expect(todayInClinicZone(new Date('2026-12-15T18:00:00Z'))).toBe('2026-12-15');
  });
});

describe('normalización de respuestas RPC', () => {
  it('disponibilidad en varias formas', () => {
    expect(normalizeDisponibilidad(['10:00', '09:00'])).toEqual(['09:00', '10:00']);
    expect(
      normalizeDisponibilidad({
        horarios: [
          { hora: '09:00', disponible: true },
          { hora: '10:00', disponible: false },
        ],
      })
    ).toEqual(['09:00']);
    expect(normalizeDisponibilidad(null)).toEqual([]);
  });

  it('citas en varias formas', () => {
    expect(normalizeCitas([CITA])).toHaveLength(1);
    const citas = normalizeCitas({
      citas: [
        {
          cita_id: 'c2',
          mascota_nombre: 'Michi',
          fecha: '2026-12-17',
          hora: '11:30:00',
          motivo: 'Revisión',
        },
      ],
    });
    expect(citas[0]).toMatchObject({ id: 'c2', mascotaNombre: 'Michi', hora: '11:30' });
  });

  it('outbox descarta filas incompletas', () => {
    const rows = normalizeOutboxRows([
      {
        id: '1',
        telefono: '5512345678',
        payload: { texto: 'Hola' },
        tipo: 'recordatorio',
        turno_id: 'cita-1',
        claim_token: 'claim-1',
      },
      { id: '2', telefono: '', mensaje: 'Sin teléfono' },
    ]);
    expect(rows).toEqual([
      {
        id: '1',
        telefono: '525512345678',
        mensaje: 'Hola',
        tipo: 'recordatorio',
        citaId: 'cita-1',
        claimToken: 'claim-1',
      },
    ]);
  });

  it('extractSession e isPaused', () => {
    const { session, pausadoHasta, claimed, pausada } = extractSession({
      claimed: false,
      pausada: true,
      sesion_id: 'sesion-1',
      contexto: { step: 'askPet', tutorNombre: 'Ana' },
      paso: 'askPet',
      pausa_hasta: '2999-01-01T00:00:00Z',
      pausada_por: 'personal_whatsapp',
    });
    expect(session.step).toBe('askPet');
    expect(claimed).toBe(false);
    expect(pausada).toBe(true);
    expect(isPaused(pausadoHasta)).toBe(true);
    expect(isPaused('2000-01-01T00:00:00Z')).toBe(false);
    expect(extractSession(null).session).toEqual(createBotSession());
  });
});

describe('flujo de agendar', () => {
  it('nombre -> mascota -> especie/raza -> motivo -> fecha -> hora -> confirmación', () => {
    let session: BotSession = createBotSession();
    const context = ctx({ freeSlots: ['09:00', '10:00'], freeSlotsDate: '2026-12-16' });
    const paso = (texto: string) => {
      const r = processServerMessage(texto, session, context);
      session = r.session;
      return r;
    };

    expect(paso('Quiero una cita').reply).toContain('¿Cuál es tu nombre?');
    expect(paso('Ana López').reply).toContain('¿Para qué mascota');
    expect(paso('Firulais').reply).toContain('perro, gato');
    expect(paso('perro, chihuahua').reply).toContain('motivo');
    expect(paso('vacuna anual').reply).toContain('¿Para qué día');
    const hora = paso('mañana');
    expect(hora.reply).toContain('Horarios libres');
    const confirmacion = paso('10');
    expect(confirmacion.reply).toContain('¿Confirmo la cita?');
    expect(confirmacion.reply).toContain('Firulais');
    const listo = paso('sí');
    expect(listo.action).toEqual({
      type: 'agendar',
      tutorNombre: 'Ana López',
      mascotaNombre: 'Firulais',
      especie: 'perro',
      raza: 'chihuahua',
      motivo: 'vacuna anual',
      fecha: '2026-12-16',
      hora: '10:00',
    });
    expect(listo.reply).toContain('quedó agendada');
    expect(listo.session.step).toBe('idle');
  });

  it('rechaza domingos y horarios ocupados o fuera de horario', () => {
    const base: BotSession = {
      step: 'askDate',
      tutorNombre: 'Ana',
      mascotaNombre: 'Firulais',
      especie: 'perro',
      motivo: 'revisión',
    };
    const domingo = processServerMessage('20/12/2026', base, ctx());
    expect(domingo.reply).toContain('domingos no tenemos consultas');
    expect(domingo.session.step).toBe('askDate');

    const enHora: BotSession = { ...base, step: 'askTime', fecha: '2026-12-16' };
    const ocupado = processServerMessage(
      '11',
      enHora,
      ctx({ freeSlots: ['09:00'], freeSlotsDate: '2026-12-16' })
    );
    expect(ocupado.reply).toContain('ya está ocupado');
    expect(ocupado.reply).toContain('09:00');

    const fuera = processServerMessage('20:00', enHora, ctx());
    expect(fuera.reply).toContain('no está dentro de nuestro horario');
  });

  it('slotConflictResult vuelve a pedir hora', () => {
    const session: BotSession = {
      step: 'confirmBooking',
      mascotaNombre: 'Firulais',
      fecha: '2026-12-16',
      hora: '10:00',
    };
    const r = slotConflictResult(
      session,
      ctx({ freeSlots: ['12:00'], freeSlotsDate: '2026-12-16' })
    );
    expect(r.session.step).toBe('askTime');
    expect(r.reply).toContain('12:00');
  });
});

describe('cancelar y reagendar eligiendo cita', () => {
  const dosCitas = [
    CITA,
    { ...CITA, id: 'cita-2', mascotaNombre: 'Michi', fecha: '2026-12-17', hora: '11:00' },
  ];

  it('cancelar: lista, elige por número y confirma', () => {
    const context = ctx({ citas: dosCitas });
    let r = processServerMessage('quiero cancelar mi cita', createBotSession(), context);
    expect(r.reply).toContain('1. Firulais');
    expect(r.reply).toContain('2. Michi');
    r = processServerMessage('2', r.session, context);
    expect(r.reply).toContain('¿Cancelo esta cita?');
    r = processServerMessage('sí', r.session, context);
    expect(r.action).toEqual({ type: 'cancelar', citaId: 'cita-2' });
    expect(r.reply).toContain('quedó cancelada');
  });

  it('reagendar: elige por mascota, fecha, hora y confirma', () => {
    const context = ctx({
      citas: dosCitas,
      freeSlots: ['09:00', '12:00'],
      freeSlotsDate: '2026-12-18',
    });
    let r = processServerMessage('necesito reagendar mi cita', createBotSession(), context);
    r = processServerMessage('Firulais', r.session, context);
    expect(r.reply).toContain('mover la cita de Firulais');
    r = processServerMessage('18/12/2026', r.session, context);
    r = processServerMessage('12', r.session, context);
    expect(r.reply).toContain('¿Confirmo el cambio?');
    r = processServerMessage('sí', r.session, context);
    expect(r.action).toEqual({
      type: 'reagendar',
      citaId: 'cita-1',
      fecha: '2026-12-18',
      hora: '12:00',
    });
  });

  it('sin citas próximas lo dice', () => {
    const r = processServerMessage('cancelar mi cita', createBotSession(), ctx());
    expect(r.reply).toContain('No encontré citas próximas');
  });
});

describe('respuestas a recordatorio e información', () => {
  it('CONFIRMAR / CANCELAR / REAGENDAR exactos', () => {
    expect(parseReminderReply('CONFIRMAR')).toBe('confirmar');
    expect(parseReminderReply('cancelar')).toBe('cancelar');
    expect(parseReminderReply('REAGENDAR')).toBe('reagendar');
    expect(parseReminderReply('sí')).toBeNull();

    const context = ctx({ citas: [CITA] });
    const confirma = processServerMessage('CONFIRMAR', createBotSession(), context);
    expect(confirma.action).toEqual({ type: 'confirmar_recordatorio', citaId: 'cita-1' });

    const cancela = processServerMessage('CANCELAR', createBotSession(), context);
    expect(cancela.action).toEqual({ type: 'cancelar', citaId: 'cita-1' });

    const reagenda = processServerMessage('REAGENDAR', createBotSession(), context);
    expect(reagenda.session.step).toBe('rescheduleDate');
    expect(reagenda.session.citaId).toBe('cita-1');
  });

  it('sin cita próxima, CONFIRMAR no inventa una confirmación', () => {
    const r = processServerMessage('CONFIRMAR', createBotSession(), ctx());
    expect(r.action).toEqual({ type: 'ninguna' });
  });

  it('horarios y ubicación', () => {
    const horarios = processServerMessage('¿cuál es su horario?', createBotSession(), ctx());
    expect(horarios.reply).toContain('lunes a sábado de 08:00 a 19:00');
    const ubicacion = processServerMessage('¿dónde están ubicados?', createBotSession(), ctx());
    expect(ubicacion.reply).toContain('José Bernardo Couto 226');
  });
});

describe('clientes con fetch inyectable', () => {
  it('callRpc manda service_role y parsea JSON', async () => {
    const fetchFn = vi.fn(async () =>
      new Response(JSON.stringify(true), { status: 200 })
    ) as unknown as typeof fetch;
    const ok = await callRpc<boolean>(
      { supabaseUrl: 'https://ejemplo.supabase.co/', serviceRoleKey: 'clave-servidor', fetchFn },
      'salud_animal_bot_claim_mensaje',
      { p_proveedor: 'whatsapp', p_mensaje_externo_id: 'ABC', p_telefono: '525512345678' }
    );
    expect(ok).toBe(true);
    const [url, init] = (fetchFn as any).mock.calls[0];
    expect(url).toBe(
      'https://ejemplo.supabase.co/rest/v1/rpc/salud_animal_bot_claim_mensaje'
    );
    expect(init.headers.apikey).toBe('clave-servidor');
  });

  it('sendEvolutionText usa /message/sendText/{instance} con apikey', async () => {
    const fetchFn = vi.fn(async () =>
      new Response('{}', { status: 201 })
    ) as unknown as typeof fetch;
    await sendEvolutionText(
      {
        apiUrl: 'https://evolution.ejemplo.test',
        apiKey: 'clave-evolution',
        instance: 'Salud Animal',
        fetchFn,
      },
      '525512345678',
      'Hola'
    );
    const [url, init] = (fetchFn as any).mock.calls[0];
    expect(url).toBe('https://evolution.ejemplo.test/message/sendText/Salud%20Animal');
    expect(init.headers.apikey).toBe('clave-evolution');
    expect(JSON.parse(init.body)).toEqual({ number: '525512345678', text: 'Hola' });
  });
});
