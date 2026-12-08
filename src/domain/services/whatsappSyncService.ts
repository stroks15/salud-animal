/**
 * Sincronización entre la Agenda y WhatsApp (Evolution API).
 *
 * Funciones puras + una función con `send` inyectado, para que todo sea
 * testeable sin importar evolutionService directamente. El cableado con
 * Evolution API vive en App.tsx.
 */
import { generateTimeSlots, isSlotOccupiedByAppointment } from './agendaService';
import type { MedicalAppointment, Patient } from '../types';

export type AppointmentChange = 'created' | 'confirmed' | 'cancelled' | 'rescheduled';

export const CLINIC_NAME = 'Clínica Veterinaria Salud Animal';
export const CLINIC_ADDRESS = 'José Bernardo Couto 226, Nezahualcóyotl';
export const CLINIC_PHONE = '55 7958 0706';

/**
 * Normaliza un teléfono mexicano a solo dígitos con código de país 52.
 * - 10 dígitos -> se antepone 52.
 * - 13 dígitos con prefijo 521 (móvil MX) -> se normaliza a 52 + 10 dígitos.
 * - 12 dígitos que ya empiezan con 52 -> se deja como está.
 * Devuelve null si no hay un número usable.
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

/**
 * Busca el teléfono del tutor de una cita: paciente por patientId y su
 * ownerPhone normalizado. Si no hay paciente, usa el whatsappPhone de la
 * propia cita. Devuelve null si no hay teléfono.
 */
export function findTutorPhoneForAppointment(
  appointment: MedicalAppointment,
  patients: Patient[]
): string | null {
  const patient = Array.isArray(patients)
    ? patients.find((p) => p.id === appointment.patientId)
    : undefined;
  const rawPhone = patient?.ownerPhone || appointment.whatsappPhone;
  return normalizeMxPhone(rawPhone);
}

function formatDateEs(date: string): string {
  if (!date) return date;
  const parts = date.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return date;
}

/**
 * Mensaje en español para avisar al tutor de un cambio en su cita.
 */
export function buildAppointmentChangeMessage(
  appointment: MedicalAppointment,
  change: AppointmentChange
): string {
  const petName = appointment.patientName || 'tu mascota';
  const date = formatDateEs(appointment.date);
  const time = appointment.time || '';
  const footer = `${CLINIC_NAME}\n${CLINIC_ADDRESS}\nTel. ${CLINIC_PHONE}`;

  switch (change) {
    case 'created':
      return (
        `Hola, tu cita para ${petName} quedó registrada en ${CLINIC_NAME} ` +
        `para el ${date} a las ${time}. Te esperamos en ${CLINIC_ADDRESS}. ` +
        `Cualquier duda, escríbenos por este medio o llámanos al ${CLINIC_PHONE}.`
      );
    case 'confirmed':
      return (
        `¡Tu cita está confirmada! ${petName} tiene cita en ${CLINIC_NAME} ` +
        `el ${date} a las ${time}. Te esperamos en ${CLINIC_ADDRESS}. ` +
        `Tel. ${CLINIC_PHONE}`
      );
    case 'cancelled':
      return (
        `Te avisamos que tu cita para ${petName} del ${date} a las ${time} ` +
        `en ${CLINIC_NAME} fue cancelada. Si deseas reagendar, escríbenos ` +
        `por este medio o llámanos al ${CLINIC_PHONE}. Estamos en ${CLINIC_ADDRESS}.`
      );
    case 'rescheduled':
      return (
        `Tu cita para ${petName} en ${CLINIC_NAME} se reagendó para el ${date} ` +
        `a las ${time}. Te esperamos en ${CLINIC_ADDRESS}. ` +
        `Tel. ${CLINIC_PHONE}`
      );
    default:
      return (
        `Te avisamos de un cambio en la cita de ${petName} (${date} a las ${time}).\n${footer}`
      );
  }
}

export interface NotifyAppointmentChangeArgs {
  appointment: MedicalAppointment;
  change: AppointmentChange;
  patients: Patient[];
  send: (phone: string, text: string) => Promise<unknown>;
  isConfigured: boolean;
}

/**
 * Notifica al tutor por WhatsApp un cambio de cita. Nunca lanza
 * excepciones: si Evolution no está configurado, no hay teléfono o el
 * envío falla, devuelve { notified: false, reason }.
 */
export async function notifyAppointmentChange(
  args: NotifyAppointmentChangeArgs
): Promise<{ notified: boolean; reason?: string }> {
  const { appointment, change, patients, send, isConfigured } = args;
  try {
    if (!isConfigured) {
      return { notified: false, reason: 'Evolution API no configurado' };
    }
    const phone = findTutorPhoneForAppointment(appointment, patients);
    if (!phone) {
      return { notified: false, reason: 'Sin teléfono del tutor' };
    }
    const text = buildAppointmentChangeMessage(appointment, change);
    await send(phone, text);
    return { notified: true };
  } catch (err: any) {
    return { notified: false, reason: err?.message || 'Error al enviar el mensaje' };
  }
}

/**
 * Próxima hora libre de un día entre 08:00 y 19:00 en pasos de 30 min,
 * considerando citas de 60 minutos. Las citas canceladas no bloquean.
 * Devuelve null si el día está lleno.
 */
export function findNextFreeSlot(
  date: string,
  appointments: MedicalAppointment[]
): string | null {
  if (!date) return null;
  const slots = generateTimeSlots(8, 19, 30);
  const dayAppointments = (Array.isArray(appointments) ? appointments : []).filter(
    (a) => a.date === date && a.status !== 'cancelled'
  );

  for (const slot of slots) {
    const occupied = dayAppointments.some((a) => {
      const { isOccupied } = isSlotOccupiedByAppointment(slot, a.time, a.endTime, 60);
      return isOccupied;
    });
    if (!occupied) return slot;
  }
  return null;
}
