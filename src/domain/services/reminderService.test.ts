import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseReminderReply,
  buildReminderMessage,
  findAppointmentsNeedingReminder,
  findUpcomingAppointmentForPhone,
  queueOutboxMessage,
  queueDueReminders,
  listOutboxMessages,
  getPendingOutboxMessages,
  hasReminderForAppointment,
  markOutboxSent,
  markOutboxFailed,
  processOutbox,
  clearOutbox,
  getTutorPhoneForAppointment,
} from './reminderService';
import type { MedicalAppointment, Patient } from '../types';

function makeAppt(overrides: Partial<MedicalAppointment> = {}): MedicalAppointment {
  return {
    id: 'app-1',
    patientId: 'patient-1',
    patientName: 'Rocky',
    species: 'Canino',
    breed: 'Pug',
    ownerName: 'Ana',
    vetName: 'Veterinaria',
    date: '2026-12-08',
    time: '10:00',
    endTime: '11:00',
    reason: 'Consulta',
    status: 'confirmed',
    whatsappPhone: '525500000001',
    ...overrides,
  };
}

const patients: Patient[] = [
  {
    id: 'patient-1',
    ownerId: 'owner-1',
    ownerName: 'Ana',
    ownerPhone: '55 0000 0001',
    name: 'Rocky',
    species: 'Canino',
    breed: 'Pug',
    sex: 'Macho',
    birthDate: '2021-03-10',
    status: 'active',
  },
];

describe('reminderService', () => {
  beforeEach(() => {
    clearOutbox();
  });

  describe('parseReminderReply', () => {
    it('entiende CONFIRMAR, CANCELAR y REAGENDAR (con o sin acentos)', () => {
      expect(parseReminderReply('CONFIRMAR')).toBe('confirmar');
      expect(parseReminderReply('Confirmo que sí voy')).toBe('confirmar');
      expect(parseReminderReply('cancelar')).toBe('cancelar');
      expect(parseReminderReply('Quiero cancelar mi cita')).toBe('cancelar');
      expect(parseReminderReply('reagendar')).toBe('reagendar');
      expect(parseReminderReply('Necesito reprogramar')).toBe('reagendar');
    });

    it('devuelve null para respuestas que no son acciones de recordatorio', () => {
      expect(parseReminderReply('Hola, ¿cuánto cuesta?')).toBeNull();
      expect(parseReminderReply('')).toBeNull();
    });
  });

  describe('findAppointmentsNeedingReminder (ventana de 2 horas)', () => {
    const now = new Date('2026-12-08T08:00:00');

    it('incluye citas en las próximas 2 horas', () => {
      const appts = [makeAppt({ time: '09:30' }), makeAppt({ id: 'app-2', time: '10:00' })];
      expect(findAppointmentsNeedingReminder(appts, now)).toHaveLength(2);
    });

    it('excluye citas a más de 2 horas y citas ya pasadas', () => {
      const appts = [
        makeAppt({ id: 'app-2', time: '10:01' }),
        makeAppt({ id: 'app-3', time: '07:59' }),
        makeAppt({ id: 'app-4', date: '2026-12-09', time: '09:00' }),
      ];
      expect(findAppointmentsNeedingReminder(appts, now)).toHaveLength(0);
    });

    it('excluye canceladas y completadas', () => {
      const appts = [
        makeAppt({ id: 'app-2', time: '09:00', status: 'cancelled' }),
        makeAppt({ id: 'app-3', time: '09:00', status: 'completed' }),
        makeAppt({ id: 'app-4', time: '09:00', status: 'pending' }),
      ];
      const found = findAppointmentsNeedingReminder(appts, now);
      expect(found).toHaveLength(1);
      expect(found[0].id).toBe('app-4');
    });
  });

  describe('buildReminderMessage', () => {
    it('incluye mascota, fecha, hora y las tres opciones', () => {
      const msg = buildReminderMessage(makeAppt());
      expect(msg).toContain('Rocky');
      expect(msg).toContain('08/12/2026');
      expect(msg).toContain('10:00');
      expect(msg).toContain('CONFIRMAR');
      expect(msg).toContain('CANCELAR');
      expect(msg).toContain('REAGENDAR');
    });
  });

  describe('bandeja de salida', () => {
    it('encola y lista mensajes pendientes', () => {
      const entry = queueOutboxMessage({
        kind: 'recordatorio',
        phone: '55 0000 0001',
        message: 'Hola',
        appointmentId: 'app-1',
      });
      expect(entry).not.toBeNull();
      expect(entry?.phone).toBe('525500000001');
      expect(listOutboxMessages()).toHaveLength(1);
      expect(getPendingOutboxMessages()).toHaveLength(1);
      expect(hasReminderForAppointment('app-1')).toBe(true);
    });

    it('no encola sin teléfono usable', () => {
      expect(queueOutboxMessage({ kind: 'vacuna', phone: '', message: 'Hola' })).toBeNull();
    });

    it('queueDueReminders no duplica el recordatorio de la misma cita', () => {
      const now = new Date('2026-12-08T08:00:00');
      const appts = [makeAppt({ time: '09:30' })];
      expect(queueDueReminders(appts, patients, now)).toHaveLength(1);
      expect(queueDueReminders(appts, patients, now)).toHaveLength(0);
      expect(listOutboxMessages()).toHaveLength(1);
    });

    it('processOutbox envía los pendientes y marca enviados', async () => {
      queueOutboxMessage({ kind: 'cirugia', phone: '5500000001', message: 'Aviso' });
      const sent: Array<{ phone: string; text: string }> = [];
      const result = await processOutbox(async (phone, text) => {
        sent.push({ phone, text });
      }, true);
      expect(result).toEqual({ sent: 1, failed: 0, skipped: 0 });
      expect(sent).toHaveLength(1);
      expect(getPendingOutboxMessages()).toHaveLength(0);
      expect(listOutboxMessages()[0].status).toBe('enviado');
    });

    it('processOutbox no envía nada si Evolution no está configurado', async () => {
      queueOutboxMessage({ kind: 'cirugia', phone: '5500000001', message: 'Aviso' });
      const result = await processOutbox(async () => {}, false);
      expect(result.skipped).toBe(1);
      expect(getPendingOutboxMessages()).toHaveLength(1);
    });

    it('processOutbox marca fallidos los que no se pudieron enviar', async () => {
      queueOutboxMessage({ kind: 'cirugia', phone: '5500000001', message: 'Aviso' });
      const result = await processOutbox(async () => {
        throw new Error('sin conexión');
      }, true);
      expect(result.failed).toBe(1);
      expect(listOutboxMessages()[0].status).toBe('fallido');
      expect(markOutboxFailed).toBeDefined();
      markOutboxSent(listOutboxMessages()[0].id);
      expect(listOutboxMessages()[0].status).toBe('enviado');
    });
  });

  describe('findUpcomingAppointmentForPhone', () => {
    it('encuentra la próxima cita vigente de ese teléfono', () => {
      const now = new Date('2026-12-08T08:00:00');
      const appts = [
        makeAppt({ id: 'app-2', time: '12:00' }),
        makeAppt({ id: 'app-1', time: '10:00' }),
      ];
      const found = findUpcomingAppointmentForPhone(appts, patients, '55 0000 0001', now);
      expect(found?.id).toBe('app-1');
    });

    it('devuelve null si no hay citas vigentes para ese teléfono', () => {
      const now = new Date('2026-12-08T08:00:00');
      const found = findUpcomingAppointmentForPhone([makeAppt()], patients, '5599999999', now);
      expect(found).toBeNull();
    });

    it('getTutorPhoneForAppointment usa el teléfono del paciente cuando la cita no trae whatsappPhone', () => {
      const appt = makeAppt({ whatsappPhone: undefined });
      expect(getTutorPhoneForAppointment(appt, patients)).toBe('525500000001');
    });
  });
});
