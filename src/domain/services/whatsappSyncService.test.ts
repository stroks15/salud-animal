import { describe, it, expect, vi } from 'vitest';
import {
  normalizeMxPhone,
  findTutorPhoneForAppointment,
  buildAppointmentChangeMessage,
  notifyAppointmentChange,
  findNextFreeSlot,
} from './whatsappSyncService';
import type { MedicalAppointment, Patient } from '../types';

function makePatient(overrides: Partial<Patient> = {}): Patient {
  return {
    id: 'pat-1',
    ownerId: 'own-1',
    ownerName: 'Carlos Pérez',
    ownerPhone: '5512345678',
    name: 'Firulais',
    species: 'Canino',
    breed: 'Labrador',
    sex: 'Macho',
    birthDate: '2020-01-01',
    status: 'active',
    ...overrides,
  };
}

function makeAppointment(overrides: Partial<MedicalAppointment> = {}): MedicalAppointment {
  return {
    id: 'app-1',
    patientId: 'pat-1',
    patientName: 'Firulais',
    species: 'Canino',
    breed: 'Labrador',
    ownerName: 'Carlos Pérez',
    vetName: 'Dra. Ana',
    date: '2026-12-10',
    time: '10:00',
    endTime: '11:00',
    reason: 'Consulta general',
    status: 'confirmed',
    ...overrides,
  };
}

describe('whatsappSyncService', () => {
  describe('normalizeMxPhone', () => {
    it('antepone 52 a un número de 10 dígitos', () => {
      expect(normalizeMxPhone('5512345678')).toBe('525512345678');
    });

    it('deja como está un número que ya trae 52', () => {
      expect(normalizeMxPhone('525512345678')).toBe('525512345678');
    });

    it('limpia formato con +52, espacios y guiones', () => {
      expect(normalizeMxPhone('+52 55 1234-5678')).toBe('525512345678');
    });

    it('normaliza el prefijo móvil 521 a 52', () => {
      expect(normalizeMxPhone('5215512345678')).toBe('525512345678');
    });

    it('devuelve null sin teléfono', () => {
      expect(normalizeMxPhone('')).toBeNull();
      expect(normalizeMxPhone(null)).toBeNull();
      expect(normalizeMxPhone(undefined)).toBeNull();
    });
  });

  describe('findTutorPhoneForAppointment', () => {
    it('devuelve el ownerPhone del paciente normalizado a MX', () => {
      expect(findTutorPhoneForAppointment(makeAppointment(), [makePatient()])).toBe('525512345678');
    });

    it('devuelve null si el paciente no tiene teléfono', () => {
      const patient = makePatient({ ownerPhone: undefined });
      expect(findTutorPhoneForAppointment(makeAppointment(), [patient])).toBeNull();
    });

    it('devuelve null si no existe el paciente y la cita no trae whatsappPhone', () => {
      expect(findTutorPhoneForAppointment(makeAppointment(), [])).toBeNull();
    });

    it('usa el whatsappPhone de la cita si no hay paciente', () => {
      const app = makeAppointment({ patientId: 'whatsapp-5512345678', whatsappPhone: '5512345678' });
      expect(findTutorPhoneForAppointment(app, [])).toBe('525512345678');
    });
  });

  describe('buildAppointmentChangeMessage', () => {
    const changes = ['created', 'confirmed', 'cancelled', 'rescheduled'] as const;

    it.each(changes)('el mensaje de %s contiene mascota, fecha, hora y teléfono', (change) => {
      const text = buildAppointmentChangeMessage(makeAppointment(), change);
      expect(text).toContain('Firulais');
      expect(text).toContain('10/12/2026');
      expect(text).toContain('10:00');
      expect(text).toContain('55 7958 0706');
      expect(text).toContain('Salud Animal');
      expect(text).toContain('José Bernardo Couto 226');
    });

    it('el mensaje de cancelación ofrece reagendar', () => {
      const text = buildAppointmentChangeMessage(makeAppointment(), 'cancelled');
      expect(text.toLowerCase()).toContain('reagendar');
    });

    it('el mensaje de reagendado indica la nueva fecha y hora', () => {
      const text = buildAppointmentChangeMessage(
        makeAppointment({ date: '2026-12-15', time: '16:30' }),
        'rescheduled'
      );
      expect(text).toContain('15/12/2026');
      expect(text).toContain('16:30');
    });
  });

  describe('notifyAppointmentChange', () => {
    it('sin configurar no notifica ni llama a send', async () => {
      const send = vi.fn().mockResolvedValue({});
      const result = await notifyAppointmentChange({
        appointment: makeAppointment(),
        change: 'confirmed',
        patients: [makePatient()],
        send,
        isConfigured: false,
      });
      expect(result).toEqual({ notified: false, reason: 'Evolution API no configurado' });
      expect(send).not.toHaveBeenCalled();
    });

    it('sin teléfono no notifica ni llama a send', async () => {
      const send = vi.fn().mockResolvedValue({});
      const result = await notifyAppointmentChange({
        appointment: makeAppointment(),
        change: 'confirmed',
        patients: [makePatient({ ownerPhone: undefined })],
        send,
        isConfigured: true,
      });
      expect(result.notified).toBe(false);
      expect(result.reason).toBe('Sin teléfono del tutor');
      expect(send).not.toHaveBeenCalled();
    });

    it('con send mock llama con el teléfono normalizado y el texto', async () => {
      const send = vi.fn().mockResolvedValue({ ok: true });
      const result = await notifyAppointmentChange({
        appointment: makeAppointment(),
        change: 'confirmed',
        patients: [makePatient()],
        send,
        isConfigured: true,
      });
      expect(result).toEqual({ notified: true });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toBe('525512345678');
      expect(send.mock.calls[0][1]).toContain('Firulais');
      expect(send.mock.calls[0][1]).toContain('10:00');
    });

    it('si send falla no lanza y devuelve notified false', async () => {
      const send = vi.fn().mockRejectedValue(new Error('Evolution caído'));
      const result = await notifyAppointmentChange({
        appointment: makeAppointment(),
        change: 'cancelled',
        patients: [makePatient()],
        send,
        isConfigured: true,
      });
      expect(result.notified).toBe(false);
      expect(result.reason).toBe('Evolution caído');
    });
  });

  describe('findNextFreeSlot', () => {
    const date = '2026-12-10';

    it('día libre devuelve 08:00', () => {
      expect(findNextFreeSlot(date, [])).toBe('08:00');
    });

    it('con citas ocupando la mañana devuelve el siguiente hueco', () => {
      const appointments = [
        makeAppointment({ id: 'a1', time: '08:00', endTime: '09:00' }),
        makeAppointment({ id: 'a2', time: '09:00', endTime: '10:00' }),
        makeAppointment({ id: 'a3', time: '10:00', endTime: '11:00' }),
      ];
      expect(findNextFreeSlot(date, appointments)).toBe('11:00');
    });

    it('una cita de 60 min bloquea sus dos medios huecos de 30 min', () => {
      const appointments = [makeAppointment({ id: 'a1', time: '08:00', endTime: '09:00' })];
      expect(findNextFreeSlot(date, appointments)).toBe('09:00');
    });

    it('las citas canceladas no bloquean', () => {
      const appointments = [
        makeAppointment({ id: 'a1', time: '08:00', endTime: '09:00', status: 'cancelled' }),
      ];
      expect(findNextFreeSlot(date, appointments)).toBe('08:00');
    });

    it('las citas de otro día no bloquean', () => {
      const appointments = [makeAppointment({ id: 'a1', date: '2026-12-11', time: '08:00', endTime: '09:00' })];
      expect(findNextFreeSlot(date, appointments)).toBe('08:00');
    });

    it('día lleno devuelve null', () => {
      const appointments: MedicalAppointment[] = [];
      for (let h = 8; h < 19; h++) {
        appointments.push(
          makeAppointment({
            id: `a-${h}`,
            time: `${String(h).padStart(2, '0')}:00`,
            endTime: `${String(h + 1).padStart(2, '0')}:00`,
          })
        );
      }
      // Último hueco 19:00: cita de 19:00 a 20:00
      appointments.push(
        makeAppointment({ id: 'a-19', time: '19:00', endTime: '20:00' })
      );
      expect(findNextFreeSlot(date, appointments)).toBeNull();
    });
  });
});
