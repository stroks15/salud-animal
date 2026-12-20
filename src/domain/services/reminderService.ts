/**
 * Motor de recordatorios y bandeja de salida de WhatsApp.
 *
 * - Recordatorios de cita 2 horas antes: detecta citas (pendientes o
 *   confirmadas) en las próximas 2 horas y genera el mensaje al tutor con
 *   las opciones CONFIRMAR / CANCELAR / REAGENDAR.
 * - Bandeja de salida: todos los mensajes de WhatsApp que genera el
 *   sistema (recordatorios, avisos de cirugía, recordatorios de vacunas)
 *   quedan guardados en localStorage con su estado (pendiente / enviado /
 *   fallido). Si Evolution API está configurado, el motor los envía; si
 *   no, quedan listos para enviarse desde la vista Recordatorios
 *   (copiar mensaje o abrir wa.me). El envío 24/7 sin abrir la app
 *   requiere el servidor Evolution + QR (pendiente, fuera de este PR).
 * - Respuestas a recordatorios: el bot entiende CONFIRMAR, CANCELAR y
 *   REAGENDAR (ver whatsappBotService).
 *
 * Funciones puras salvo el almacén de la bandeja (localStorage), que
 * nunca lanza excepciones.
 */

import type { MedicalAppointment, Patient } from '../types';
import { normalizeMxPhone } from './whatsappSyncService';
import {
  AJUSTES_POR_DEFECTO,
  VENTANA_RECORDATORIOS_MINUTOS_POR_DEFECTO,
  formatearTelefonoMx,
  type AjustesClinica
} from '../../config/ajustesClinica';

/**
 * Ventana de recordatorios por defecto (120 minutos). El valor vive en
 * la fuente única src/config/ajustesClinica.ts; aquí se re-exporta con
 * el nombre de siempre. Las funciones aceptan `ajustes` opcionales como
 * punto de extensión para cuando App conecte la vista de Ajustes
 * (obtenerAjustesClinicaVigentes de ajustesService).
 */
export const REMINDER_WINDOW_MINUTES = VENTANA_RECORDATORIOS_MINUTOS_POR_DEFECTO;
export const OUTBOX_STORAGE_KEY = 'salud_animal_whatsapp_outbox';

export type OutboxKind = 'recordatorio' | 'cirugia' | 'vacuna' | 'cita';
export type OutboxStatus = 'pendiente' | 'enviado' | 'fallido';

export interface OutboxMessage {
  id: string;
  kind: OutboxKind;
  phone: string;
  message: string;
  appointmentId?: string;
  patientId?: string;
  patientName?: string;
  status: OutboxStatus;
  createdAt: string; // ISO
  sentAt?: string; // ISO
  error?: string;
}

export type ReminderAction = 'confirmar' | 'cancelar' | 'reagendar';

/** Palabras que el bot entiende como respuesta a un recordatorio de cita. */
export function parseReminderReply(text: string): ReminderAction | null {
  const normalized = (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!normalized) return null;
  if (/\bconfirmar\b/.test(normalized) || normalized === 'confirmo' || /\bsi\b/.test(normalized)) {
    return 'confirmar';
  }
  if (/\bcancelar\b/.test(normalized) || /\bcancelo\b/.test(normalized)) {
    return 'cancelar';
  }
  if (/\breagendar\b/.test(normalized) || /\breprogramar\b/.test(normalized) || /\bcambiar\b/.test(normalized)) {
    return 'reagendar';
  }
  return null;
}

function appointmentDateTimeMs(appointment: MedicalAppointment): number | null {
  if (!appointment?.date || !appointment?.time) return null;
  const ms = new Date(`${appointment.date}T${appointment.time}:00`).getTime();
  return isNaN(ms) ? null : ms;
}

function formatDateEs(isoDate: string): string {
  const parts = (isoDate || '').split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/**
 * Teléfono del tutor de una cita: el whatsappPhone de la cita o el
 * teléfono del paciente. Normalizado a dígitos con código MX 52.
 */
export function getTutorPhoneForAppointment(
  appointment: MedicalAppointment,
  patients: Patient[]
): string | null {
  const patient = Array.isArray(patients)
    ? patients.find((p) => p.id === appointment.patientId)
    : undefined;
  return normalizeMxPhone(appointment.whatsappPhone || patient?.ownerPhone);
}

/**
 * Mensaje de recordatorio de cita (2 horas antes), con las tres opciones
 * que el bot entiende: CONFIRMAR, CANCELAR o REAGENDAR.
 */
export function buildReminderMessage(
  appointment: MedicalAppointment,
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): string {
  const petName = appointment.patientName || 'tu mascota';
  const date = formatDateEs(appointment.date);
  const time = appointment.time || '';
  return (
    `Hola, te recordamos que ${petName} tiene cita en la ${ajustes.clinica.nombre} ` +
    `hoy ${date} a las ${time}. Por favor confirma tu asistencia respondiendo a este mensaje:\n` +
    `✅ CONFIRMAR — confirmo que asistiremos\n` +
    `❌ CANCELAR — no podremos asistir\n` +
    `🔄 REAGENDAR — necesito cambiar la fecha u hora\n\n` +
    `Dirección: ${ajustes.clinica.direccionCorta}. Tel. ${formatearTelefonoMx(ajustes.clinica.telefono)}`
  );
}

/**
 * Citas que necesitan recordatorio ahora: pendientes o confirmadas cuya
 * fecha/hora cae dentro de las próximas `windowMinutes` (por defecto 2
 * horas) y que aún no han pasado. Las canceladas, completadas y vencidas
 * no generan recordatorio.
 */
export function findAppointmentsNeedingReminder(
  appointments: MedicalAppointment[],
  now: Date = new Date(),
  windowMinutes?: number,
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): MedicalAppointment[] {
  const ventana = windowMinutes ?? ajustes.recordatorios.ventanaMinutos;
  const nowMs = now.getTime();
  const windowEndMs = nowMs + ventana * 60 * 1000;
  return (Array.isArray(appointments) ? appointments : []).filter((appt) => {
    if (appt.status !== 'pending' && appt.status !== 'confirmed') return false;
    const ms = appointmentDateTimeMs(appt);
    if (ms === null) return false;
    return ms > nowMs && ms <= windowEndMs;
  });
}

/**
 * Próxima cita vigente de un teléfono (para atender una respuesta a un
 * recordatorio que llega por WhatsApp sin contexto de cita).
 */
export function findUpcomingAppointmentForPhone(
  appointments: MedicalAppointment[],
  patients: Patient[],
  phone: string,
  now: Date = new Date()
): MedicalAppointment | null {
  const cleanPhone = normalizeMxPhone(phone);
  if (!cleanPhone) return null;
  const upcoming = (Array.isArray(appointments) ? appointments : [])
    .filter((appt) => {
      if (appt.status !== 'pending' && appt.status !== 'confirmed') return false;
      const apptPhone = getTutorPhoneForAppointment(appt, patients);
      if (apptPhone !== cleanPhone) return false;
      const ms = appointmentDateTimeMs(appt);
      return ms !== null && ms >= now.getTime();
    })
    .sort((a, b) => {
      const aMs = appointmentDateTimeMs(a) || 0;
      const bMs = appointmentDateTimeMs(b) || 0;
      return aMs - bMs;
    });
  return upcoming.length > 0 ? upcoming[0] : null;
}

// ---------------------------------------------------------------------------
// Bandeja de salida (localStorage)
// ---------------------------------------------------------------------------

function readOutbox(): OutboxMessage[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OutboxMessage[]) : [];
  } catch {
    return [];
  }
}

function writeOutbox(messages: OutboxMessage[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(messages));
  } catch {
    // Sin almacenamiento: se ignora sin romper el flujo.
  }
}

export function listOutboxMessages(): OutboxMessage[] {
  return readOutbox().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getPendingOutboxMessages(): OutboxMessage[] {
  return listOutboxMessages().filter((m) => m.status === 'pendiente');
}

/** ¿Ya hay un recordatorio pendiente (o enviado) para esta cita? */
export function hasReminderForAppointment(appointmentId: string): boolean {
  if (!appointmentId) return false;
  return readOutbox().some(
    (m) => m.kind === 'recordatorio' && m.appointmentId === appointmentId
  );
}

export function queueOutboxMessage(input: {
  kind: OutboxKind;
  phone: string;
  message: string;
  appointmentId?: string;
  patientId?: string;
  patientName?: string;
}): OutboxMessage | null {
  const phone = normalizeMxPhone(input.phone);
  if (!phone || !input.message) return null;
  const entry: OutboxMessage = {
    id: `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind,
    phone,
    message: input.message,
    appointmentId: input.appointmentId,
    patientId: input.patientId,
    patientName: input.patientName,
    status: 'pendiente',
    createdAt: new Date().toISOString(),
  };
  writeOutbox([...readOutbox(), entry]);
  return entry;
}

/**
 * Encola los recordatorios de las citas en ventana de 2 horas que aún no
 * tienen recordatorio. Devuelve los mensajes nuevos encolados.
 */
export function queueDueReminders(
  appointments: MedicalAppointment[],
  patients: Patient[],
  now: Date = new Date(),
  ajustes: AjustesClinica = AJUSTES_POR_DEFECTO
): OutboxMessage[] {
  const created: OutboxMessage[] = [];
  for (const appt of findAppointmentsNeedingReminder(appointments, now, undefined, ajustes)) {
    if (hasReminderForAppointment(appt.id)) continue;
    const phone = getTutorPhoneForAppointment(appt, patients);
    if (!phone) continue;
    const entry = queueOutboxMessage({
      kind: 'recordatorio',
      phone,
      message: buildReminderMessage(appt, ajustes),
      appointmentId: appt.id,
      patientId: appt.patientId,
      patientName: appt.patientName,
    });
    if (entry) created.push(entry);
  }
  return created;
}

export function markOutboxSent(id: string): void {
  const next = readOutbox().map((m) =>
    m.id === id ? { ...m, status: 'enviado' as OutboxStatus, sentAt: new Date().toISOString() } : m
  );
  writeOutbox(next);
}

export function markOutboxFailed(id: string, error?: string): void {
  const next = readOutbox().map((m) =>
    m.id === id ? { ...m, status: 'fallido' as OutboxStatus, error: error || 'Error al enviar' } : m
  );
  writeOutbox(next);
}

export function deleteOutboxMessage(id: string): void {
  writeOutbox(readOutbox().filter((m) => m.id !== id));
}

/**
 * Envía los mensajes pendientes con la función `send` inyectada (Evolution
 * API en la app). Nunca lanza excepciones. Devuelve cuántos se enviaron y
 * cuántos fallaron.
 */
export async function processOutbox(
  send: (phone: string, text: string) => Promise<unknown>,
  isConfigured: boolean
): Promise<{ sent: number; failed: number; skipped: number }> {
  const pending = getPendingOutboxMessages();
  if (!isConfigured) return { sent: 0, failed: 0, skipped: pending.length };
  let sent = 0;
  let failed = 0;
  for (const msg of pending) {
    try {
      await send(msg.phone, msg.message);
      markOutboxSent(msg.id);
      sent++;
    } catch (err: any) {
      markOutboxFailed(msg.id, err?.message || 'Error al enviar');
      failed++;
    }
  }
  return { sent, failed, skipped: 0 };
}

/** Solo para tests: vacía la bandeja de salida. */
export function clearOutbox(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(OUTBOX_STORAGE_KEY);
  } catch {
    // Sin almacenamiento: nada que borrar.
  }
}
