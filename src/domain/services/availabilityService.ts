/**
 * Disponibilidad de la agenda de la Clínica Veterinaria Salud Animal.
 *
 * Horario de consulta: lunes a sábado de 08:00 a 19:00. Domingo cerrado
 * (solo urgencias 24 h, que no usan huecos de consulta). Duración de una
 * consulta: 60 minutos. Los huecos se ofrecen en pasos de 30 minutos.
 *
 * Funciones puras y testeables: no tocan red ni almacenamiento. La
 * anti-doble-reserva vive aquí: un hueco está libre solo si ninguna cita
 * vigente (no cancelada) del mismo día se solapa con él.
 */

import {
  calculateEndTime,
  generateTimeSlots,
  isSlotOccupiedByAppointment,
} from './agendaService';
import type { MedicalAppointment } from '../types';

export const CLINIC_OPEN_HOUR = 8; // 08:00
export const CLINIC_CLOSE_HOUR = 19; // 19:00
export const CONSULT_DURATION_MINUTES = 60;
export const SLOT_STEP_MINUTES = 30;

function timeToMinutes(time: string): number {
  const [h, m] = (time || '0:0').split(':').map(Number);
  return (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
}

function isValidIsoDate(isoDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return (
    date.getFullYear() === Number(y) &&
    date.getMonth() === Number(m) - 1 &&
    date.getDate() === Number(d)
  );
}

/** Domingo = la clínica no abre consultas (solo urgencias 24 h). */
export function isClinicClosedDay(isoDate: string): boolean {
  if (!isValidIsoDate(isoDate)) return true;
  return new Date(`${isoDate}T12:00:00`).getDay() === 0;
}

function activeAppointmentsForDay(
  date: string,
  appointments: MedicalAppointment[]
): MedicalAppointment[] {
  return (Array.isArray(appointments) ? appointments : []).filter(
    (a) => a.date === date && a.status !== 'cancelled'
  );
}

/**
 * ¿El horario pedido está libre? Comprueba solapamiento en ambos sentidos:
 * la cita pedida no puede empezar dentro de una cita existente ni una cita
 * existente puede empezar dentro del hueco pedido.
 */
export function isSlotFree(
  date: string,
  time: string,
  appointments: MedicalAppointment[],
  durationMinutes: number = CONSULT_DURATION_MINUTES
): boolean {
  if (!isValidIsoDate(date) || !time) return false;
  if (isClinicClosedDay(date)) return false;
  const start = timeToMinutes(time);
  const end = start + durationMinutes;
  if (start < CLINIC_OPEN_HOUR * 60 || end > CLINIC_CLOSE_HOUR * 60) return false;

  const requestedEnd = calculateEndTime(time, durationMinutes);
  return !activeAppointmentsForDay(date, appointments).some((appt) => {
    if (isSlotOccupiedByAppointment(time, appt.time, appt.endTime, 60).isOccupied) return true;
    if (isSlotOccupiedByAppointment(appt.time, time, requestedEnd, 60).isOccupied) return true;
    return false;
  });
}

/**
 * Huecos libres de un día, en pasos de 30 minutos, para consultas de la
 * duración indicada. Devuelve [] si el día es domingo, la fecha es inválida
 * o el día está lleno.
 */
export function getFreeSlots(
  date: string,
  appointments: MedicalAppointment[],
  durationMinutes: number = CONSULT_DURATION_MINUTES
): string[] {
  if (!isValidIsoDate(date) || isClinicClosedDay(date)) return [];
  return generateTimeSlots(CLINIC_OPEN_HOUR, CLINIC_CLOSE_HOUR, SLOT_STEP_MINUTES).filter(
    (slot) => isSlotFree(date, slot, appointments, durationMinutes)
  );
}

/** Primer hueco libre de un día (o null si no hay). */
export function getNextFreeSlot(
  date: string,
  appointments: MedicalAppointment[],
  durationMinutes: number = CONSULT_DURATION_MINUTES
): string | null {
  const free = getFreeSlots(date, appointments, durationMinutes);
  return free.length > 0 ? free[0] : null;
}

function formatDateEs(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/**
 * Mensaje en español con la disponibilidad de un día, listo para enviar
 * por WhatsApp. Si no hay huecos, lo dice y sugiere otro día.
 */
export function formatAvailabilityMessage(date: string, freeSlots: string[]): string {
  const dateText = formatDateEs(date);
  if (isClinicClosedDay(date)) {
    return (
      `El ${dateText} es domingo y no hay consultas: atendemos solo urgencias las 24 horas. ` +
      `¿Te sirve otro día de lunes a sábado de 08:00 a 19:00?`
    );
  }
  if (freeSlots.length === 0) {
    return (
      `El ${dateText} ya no tenemos horarios libres para consulta. ` +
      `¿Te sirve otro día? Atendemos de lunes a sábado de 08:00 a 19:00.`
    );
  }
  const shown = freeSlots.slice(0, 8);
  const extra =
    freeSlots.length > shown.length
      ? ` Y más horarios disponibles.`
      : '';
  return (
    `Para el ${dateText} tenemos estos horarios libres para consulta (60 min): ${shown.join(', ')}.${extra} ` +
    `¿A qué hora te agendo?`
  );
}
