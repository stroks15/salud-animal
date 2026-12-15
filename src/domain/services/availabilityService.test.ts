import { describe, it, expect } from 'vitest';
import {
  isSlotFree,
  getFreeSlots,
  getNextFreeSlot,
  formatAvailabilityMessage,
  isClinicClosedDay,
} from './availabilityService';
import type { MedicalAppointment } from '../types';

function makeAppt(date: string, time: string, endTime: string, status: MedicalAppointment['status'] = 'confirmed'): MedicalAppointment {
  return {
    id: `app-${date}-${time}`,
    patientId: 'patient-1',
    patientName: 'Rocky',
    species: 'Canino',
    breed: 'Pug',
    ownerName: 'Ana',
    vetName: 'Veterinaria',
    date,
    time,
    endTime,
    reason: 'Consulta',
    status,
  };
}

describe('availabilityService', () => {
  const monday = '2026-12-07'; // lunes
  const sunday = '2026-12-13'; // domingo

  it('el domingo la clínica no tiene consultas', () => {
    expect(isClinicClosedDay(sunday)).toBe(true);
    expect(isClinicClosedDay(monday)).toBe(false);
    expect(getFreeSlots(sunday, [])).toEqual([]);
  });

  it('un día vacío tiene todos los huecos de 08:00 a 18:00 (la última consulta termina a las 19:00)', () => {
    const free = getFreeSlots(monday, []);
    expect(free[0]).toBe('08:00');
    expect(free[free.length - 1]).toBe('18:00');
    expect(free).toContain('10:00');
    expect(free).not.toContain('18:30'); // una consulta de 60 min a las 18:30 terminaría 19:30
    expect(free).not.toContain('19:00'); // una consulta de 60 min no cabe a las 19:00
  });

  it('una cita bloquea su hora y los huecos que se solapan', () => {
    const appts = [makeAppt(monday, '10:00', '11:00')];
    expect(isSlotFree(monday, '10:00', appts)).toBe(false);
    expect(isSlotFree(monday, '10:30', appts)).toBe(false); // se solapa 10:30-11:30
    expect(isSlotFree(monday, '09:30', appts)).toBe(false); // se solapa 09:30-10:30
    expect(isSlotFree(monday, '09:00', appts)).toBe(true); // termina 10:00, no se solapa
    expect(isSlotFree(monday, '11:00', appts)).toBe(true);
    const free = getFreeSlots(monday, appts);
    expect(free).not.toContain('10:00');
    expect(free).not.toContain('10:30');
    expect(free).toContain('11:00');
  });

  it('una cita cancelada no bloquea el horario (anti-doble-reserva solo con citas vigentes)', () => {
    const appts = [makeAppt(monday, '10:00', '11:00', 'cancelled')];
    expect(isSlotFree(monday, '10:00', appts)).toBe(true);
    expect(getFreeSlots(monday, appts)).toContain('10:00');
  });

  it('rechaza horarios fuera del horario de consulta', () => {
    expect(isSlotFree(monday, '07:30', [])).toBe(false);
    expect(isSlotFree(monday, '19:00', [])).toBe(false);
    expect(isSlotFree(monday, '18:30', [])).toBe(false); // 18:30-19:30 se pasa del cierre
    expect(isSlotFree(monday, '18:00', [])).toBe(true); // 18:00-19:00 cabe justo
  });

  it('getNextFreeSlot devuelve el primer hueco libre', () => {
    const appts = [makeAppt(monday, '08:00', '09:00'), makeAppt(monday, '08:30', '09:30')];
    // 09:00 se solapa con la cita de 08:30-09:30; el primer hueco libre es 09:30.
    expect(getNextFreeSlot(monday, appts)).toBe('09:30');
    expect(getNextFreeSlot(sunday, [])).toBeNull();
  });

  it('formatAvailabilityMessage lista los huecos en español', () => {
    const msg = formatAvailabilityMessage(monday, ['10:00', '11:00', '12:00']);
    expect(msg).toContain('10:00');
    expect(msg).toContain('07/12/2026');
    expect(formatAvailabilityMessage(sunday, [])).toContain('domingo');
    expect(formatAvailabilityMessage(monday, [])).toContain('no tenemos horarios libres');
  });
  it('reagendar excluyendo la propia cita no choca consigo misma, pero sí con otra', () => {
    const otra = { ...makeAppt(monday, '12:00', '13:00'), id: 'app-otra' };
    expect(isSlotFree(monday, '10:00', [otra], 60)).toBe(true);
    expect(isSlotFree(monday, '12:00', [otra], 60)).toBe(false);
    expect(isSlotFree(monday, '18:00', [otra], 60)).toBe(true);
  });
});
