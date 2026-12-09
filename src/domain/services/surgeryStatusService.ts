/**
 * Estado de cirugía / operación del paciente.
 *
 * El veterinario (o el administrador) actualiza el estado desde la ficha
 * del paciente. Cada cambio genera automáticamente una notificación de
 * WhatsApp al tutor con el nuevo estado (el envío real lo hace el motor
 * de recordatorios: si Evolution API está configurado se envía, si no el
 * mensaje queda en la bandeja de salida listo para enviar).
 */

import type { Patient, SurgeryStatus } from '../types';

export const SURGERY_STATUS_LABELS: Record<SurgeryStatus, string> = {
  en_espera: 'En espera',
  en_cirugia: 'En cirugía',
  en_recuperacion: 'En recuperación',
  alta: 'Alta',
};

export const SURGERY_STATUS_ORDER: SurgeryStatus[] = [
  'en_espera',
  'en_cirugia',
  'en_recuperacion',
  'alta',
];

export function isValidSurgeryStatus(value: unknown): value is SurgeryStatus {
  return (
    typeof value === 'string' &&
    (SURGERY_STATUS_ORDER as string[]).includes(value)
  );
}

export function getSurgeryStatusLabel(status?: SurgeryStatus | null): string {
  if (!status) return 'Sin cirugía en curso';
  return SURGERY_STATUS_LABELS[status] || 'Sin cirugía en curso';
}

export function formatSurgeryStatusUpdatedAt(isoDate?: string | null): string {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-MX', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/**
 * Mensaje de WhatsApp para avisar al tutor del cambio de estado de su
 * mascota en cirugía/operación. No incluye datos sensibles.
 */
export function buildSurgeryStatusMessage(
  patient: Patient,
  status: SurgeryStatus
): string {
  const petName = patient.name || 'tu mascota';
  const label = SURGERY_STATUS_LABELS[status];
  const clinicLine =
    'Clínica Veterinaria Salud Animal\nJosé Bernardo Couto 226, Nezahualcóyotl\nTel. 55 7958 0706';

  switch (status) {
    case 'en_espera':
      return (
        `Hola, te avisamos que ${petName} está en espera para su cirugía en ${clinicLine.split('\n')[0]}. ` +
        `Te avisaremos en cuanto entre a quirófano.\n${clinicLine}`
      );
    case 'en_cirugia':
      return (
        `Hola, te avisamos que ${petName} ya entró a cirugía. El veterinario te avisará en cuanto termine. ` +
        `Si tienes alguna duda, llámanos al 55 7958 0706.\n${clinicLine}`
      );
    case 'en_recuperacion':
      return (
        `¡Buenas noticias! ${petName} salió de cirugía y ya está en recuperación. ` +
        `Está estable y bajo observación. Te avisaremos cuando esté listo para irse a casa.\n${clinicLine}`
      );
    case 'alta':
      return (
        `¡${petName} ya recibió el alta! Ya puedes venir por él/ella a la clínica. ` +
        `Te daremos las indicaciones de cuidados en casa al entregártelo.\n${clinicLine}`
      );
    default:
      return (
        `Hola, te avisamos que el estado de ${petName} cambió a: ${label}.\n${clinicLine}`
      );
  }
}
