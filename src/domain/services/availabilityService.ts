/**
 * Disponibilidad de la agenda de la Clínica Veterinaria Salud Animal.
 *
 * Horario de consulta por defecto: lunes a sábado de 08:00 a 19:00.
 * Domingo cerrado (solo urgencias 24 h, que no usan huecos de consulta).
 * Duración de una consulta: 60 minutos. Los huecos se ofrecen en pasos
 * de 30 minutos.
 *
 * Esos valores viven en la fuente única src/config/ajustesClinica.ts y
 * aquí solo se re-exportan con los nombres de siempre para no romper
 * imports ni pruebas. Cada función acepta además unos `ajustes`
 * opcionales (punto de extensión): cuando el coordinador conecte la
 * vista de Ajustes en App, puede pasar
 * obtenerAjustesClinicaVigentes() de ajustesService y el horario
 * editado aplicará sin tocar estas funciones. Sin ese parámetro, el
 * comportamiento es exactamente el de antes.
 *
 * Funciones puras y testeables: no tocan red ni almacenamiento. La
 * anti-doble-reserva vive aquí: un hueco está libre solo si ninguna cita
 * vigente (no cancelada) del mismo día se solapa con él.
 */

import {
  calculateEndTime,
  isSlotOccupiedByAppointment,
} from './agendaService';
import type { MedicalAppointment } from '../types';
import {
  AJUSTES_POR_DEFECTO,
  DURACION_CITA_MINUTOS_POR_DEFECTO,
  PASO_HUECOS_MINUTOS_POR_DEFECTO,
  NOMBRES_DIAS,
  esDiaDeConsulta,
  horaAMinutos,
  minutosAHora,
  textoHorarioConsulta,
  type AjustesClinica,
  type DiaSemana,
} from '../../config/ajustesClinica';

export const CLINIC_OPEN_HOUR = horaAMinutos(AJUSTES_POR_DEFECTO.horario.horaApertura) / 60; // 08:00
export const CLINIC_CLOSE_HOUR = horaAMinutos(AJUSTES_POR_DEFECTO.horario.horaCierre) / 60; // 19:00
export const CONSULT_DURATION_MINUTES = DURACION_CITA_MINUTOS_POR_DEFECTO;
export const SLOT_STEP_MINUTES = PASO_HUECOS_MINUTOS_POR_DEFECTO;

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

/**
 * Día sin consultas según los ajustes (por defecto, el domingo: solo
 * urgencias 24 h).
 */
export function isClinicClosedDay(
  isoDate: string,
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): boolean {
  if (!isValidIsoDate(isoDate)) return true;
  const dia = new Date(`${isoDate}T12:00:00`).getDay() as DiaSemana;
  return !esDiaDeConsulta(dia, ajustes);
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
  durationMinutes?: number,
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): boolean {
  if (!isValidIsoDate(date) || !time) return false;
  if (isClinicClosedDay(date, ajustes)) return false;
  const duracion = durationMinutes ?? ajustes.horario.duracionCitaMinutos;
  const apertura = horaAMinutos(ajustes.horario.horaApertura);
  const cierre = horaAMinutos(ajustes.horario.horaCierre);
  const start = timeToMinutes(time);
  const end = start + duracion;
  if (start < apertura || end > cierre) return false;

  const requestedEnd = calculateEndTime(time, duracion);
  return !activeAppointmentsForDay(date, appointments).some((appt) => {
    if (isSlotOccupiedByAppointment(time, appt.time, appt.endTime, duracion).isOccupied) return true;
    if (isSlotOccupiedByAppointment(appt.time, time, requestedEnd, duracion).isOccupied) return true;
    return false;
  });
}

/**
 * Huecos libres de un día, en pasos de 30 minutos por defecto, para consultas de la
 * duración indicada. Devuelve [] si el día es domingo, la fecha es inválida
 * o el día está lleno.
 */
export function getFreeSlots(
  date: string,
  appointments: MedicalAppointment[],
  durationMinutes?: number,
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): string[] {
  if (!isValidIsoDate(date) || isClinicClosedDay(date, ajustes)) return [];
  const apertura = horaAMinutos(ajustes.horario.horaApertura);
  const cierre = horaAMinutos(ajustes.horario.horaCierre);
  const paso = ajustes.horario.pasoHuecosMinutos;
  const huecos: string[] = [];
  for (let minutos = apertura; minutos <= cierre; minutos += paso) {
    huecos.push(minutosAHora(minutos));
  }
  return huecos.filter((slot) => isSlotFree(date, slot, appointments, durationMinutes, ajustes));
}

/** Primer hueco libre de un día (o null si no hay). */
export function getNextFreeSlot(
  date: string,
  appointments: MedicalAppointment[],
  durationMinutes?: number,
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): string | null {
  const free = getFreeSlots(date, appointments, durationMinutes, ajustes);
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
export function formatAvailabilityMessage(
  date: string,
  freeSlots: string[],
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): string {
  const dateText = formatDateEs(date);
  const horarioTexto = textoHorarioConsulta(ajustes);
  if (isClinicClosedDay(date, ajustes)) {
    const nombreDia = isValidIsoDate(date)
      ? NOMBRES_DIAS[new Date(`${date}T12:00:00`).getDay() as DiaSemana]
      : 'ese día';
    return (
      `El ${dateText} es ${nombreDia} y no hay consultas: atendemos solo urgencias las 24 horas. ` +
      `¿Te sirve otro día? Atendemos ${horarioTexto}.`
    );
  }
  if (freeSlots.length === 0) {
    return (
      `El ${dateText} ya no tenemos horarios libres para consulta. ` +
      `¿Te sirve otro día? Atendemos ${horarioTexto}.`
    );
  }
  const shown = freeSlots.slice(0, 8);
  const extra =
    freeSlots.length > shown.length
      ? ` Y más horarios disponibles.`
      : '';
  return (
    `Para el ${dateText} tenemos estos horarios libres para consulta (${ajustes.horario.duracionCitaMinutos} min): ${shown.join(', ')}.${extra} ` +
    `¿A qué hora te agendo?`
  );
}
