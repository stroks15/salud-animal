/**
 * Vista de Recordatorios de WhatsApp.
 *
 * - Citas en las próximas 2 horas: el motor genera el recordatorio con
 *   las opciones CONFIRMAR / CANCELAR / REAGENDAR.
 * - Bandeja de salida: mensajes generados por el sistema (recordatorios,
 *   avisos de cirugía, recordatorios de vacunas) con su estado. Si
 *   hay envío automático, se envían desde aquí; si no, se pueden copiar
 *   o abrir en WhatsApp (wa.me) con el mensaje prellenado.
 * - Recordatorios de vacunas: pacientes con vacunas vencidas, faltantes
 *   o próximas a vencer según su esquema por especie y raza.
 */

import React, { useMemo, useState } from 'react';
import {
  findAppointmentsNeedingReminder,
  getTutorPhoneForAppointment,
  hasReminderForAppointment,
  type OutboxMessage,
} from '../../domain/services/reminderService';
import {
  evaluatePatientVaccineSchedule,
  VACCINE_SCHEDULE_STATUS_LABELS,
} from '../../domain/services/vaccineScheduleService';
import type { MedicalAppointment, Patient, VaccineDosis } from '../../domain/types';
import {
  construirEnlaceWaMe,
  obtenerEstadoWhatsApp
} from '../../domain/services/whatsappEstadoService';

interface RemindersViewProps {
  appointments: MedicalAppointment[];
  patients: Patient[];
  vaccineDoses: VaccineDosis[];
  outbox: OutboxMessage[];
  isEvolutionConfigured: boolean;
  onProcessOutbox: () => void;
  onQueueVaccineReminder: (patient: Patient) => void;
  onDeleteOutboxMessage: (id: string) => void;
  onScanReminders: () => void;
}

const KIND_LABELS: Record<OutboxMessage['kind'], string> = {
  recordatorio: 'Recordatorio de cita',
  cirugia: 'Aviso de cirugía',
  vacuna: 'Recordatorio de vacuna',
  cita: 'Aviso de cita',
};

const STATUS_BADGE: Record<OutboxMessage['status'], string> = {
  pendiente: 'bg-amber-100 text-amber-900 border-amber-300',
  enviado: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  fallido: 'bg-red-100 text-red-800 border-red-300',
};

export const RemindersView: React.FC<RemindersViewProps> = ({
  appointments,
  patients,
  vaccineDoses,
  outbox,
  isEvolutionConfigured,
  onProcessOutbox,
  onQueueVaccineReminder,
  onDeleteOutboxMessage,
  onScanReminders,
}) => {
  const [copiedId, setCopiedId] = useState('');
  const now = useMemo(() => new Date(), []);
  const upcoming = useMemo(
    () => findAppointmentsNeedingReminder(appointments, now),
    [appointments, now]
  );
  const pendingCount = outbox.filter((m) => m.status === 'pendiente').length;

  const vaccinePending = useMemo(() => {
    return patients
      .map((patient) => ({
        patient,
        evaluation: evaluatePatientVaccineSchedule(
          patient,
          vaccineDoses,
          now.toISOString().split('T')[0]
        ),
      }))
      .filter(
        (entry) =>
          entry.evaluation.vencidos + entry.evaluation.faltantes + entry.evaluation.proximos > 0
      );
  }, [patients, vaccineDoses, now]);

  const handleCopy = async (message: OutboxMessage) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(message.message);
      } else {
        const area = document.createElement('textarea');
        area.value = message.message;
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopiedId(message.id);
      setTimeout(() => setCopiedId(''), 2000);
    } catch {
      // Sin portapapeles disponible: el usuario puede usar "Abrir en WhatsApp".
    }
  };

  return (
    <div className="flex flex-col gap-md w-full flex-1 font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
      <div>
        <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
          Recordatorios
        </h1>
        <p className="font-body-md text-xs text-slate-600 font-medium mt-0.5">
          Recordatorios de citas 2 horas antes, avisos de cirugía y recordatorios de vacunas por WhatsApp.
        </p>
      </div>

      {!isEvolutionConfigured && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs text-amber-900">
          <p className="font-semibold mb-1">{obtenerEstadoWhatsApp().titulo}</p>
          <p>
            {obtenerEstadoWhatsApp().descripcion} Para el envío 24/7 sin abrir la app falta conectar el
            servidor de WhatsApp con el número de la clínica por QR.
          </p>
        </div>
      )}

      {/* Citas en las próximas 2 horas */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-md">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-sm">
          <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs">
            <span className="material-symbols-outlined text-[#2563EB] text-[18px]">alarm</span>
            Citas en las próximas 2 horas ({upcoming.length})
          </h2>
          <button
            type="button"
            onClick={onScanReminders}
            className="bg-[#1E40AF] text-white hover:bg-[#1E3A8A] px-3 py-2 min-h-[36px] rounded-xl text-xs font-semibold cursor-pointer"
          >
            Generar recordatorios ahora
          </button>
        </div>
        {upcoming.length === 0 ? (
          <p className="text-xs text-slate-500">
            No hay citas en las próximas 2 horas. El motor revisa al abrir la app y cada 5 minutos.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {upcoming.map((appt) => {
              const phone = getTutorPhoneForAppointment(appt, patients);
              const reminded = hasReminderForAppointment(appt.id);
              return (
                <div
                  key={appt.id}
                  className="flex items-center justify-between gap-2 border border-slate-100 rounded-xl px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {appt.patientName} — {appt.date.split('-').reverse().join('/')} {appt.time}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {appt.ownerName} · {appt.reason}
                      {phone ? ` · ${phone}` : ' · sin teléfono del tutor'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-md font-semibold text-[11px] border ${
                      reminded
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : 'bg-amber-100 text-amber-900 border-amber-300'
                    }`}
                  >
                    {reminded ? 'Recordatorio listo' : 'Sin recordatorio'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bandeja de salida */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-md">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-sm">
          <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs">
            <span className="material-symbols-outlined text-[#2563EB] text-[18px]">outbox</span>
            Bandeja de salida de WhatsApp ({pendingCount} pendientes)
          </h2>
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={onProcessOutbox}
              disabled={!isEvolutionConfigured}
              title={
                isEvolutionConfigured
                  ? 'Enviar los mensajes pendientes por WhatsApp'
                  : 'WhatsApp automático aún no conectado: envíalos por wa.me o cópialos'
              }
              className="bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-2 min-h-[36px] rounded-xl text-xs font-semibold cursor-pointer"
            >
              Enviar pendientes ahora
            </button>
          )}
        </div>
        {outbox.length === 0 ? (
          <p className="text-xs text-slate-500">
            Aún no hay mensajes generados. Los recordatorios de citas, avisos de cirugía y recordatorios de
            vacunas aparecerán aquí.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {outbox.slice(0, 20).map((message) => (
              <div key={message.id} className="border border-slate-200 rounded-xl p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-slate-900">{KIND_LABELS[message.kind]}</span>
                    <span className="text-[11px] text-slate-500">
                      {message.patientName || ''} · {message.phone}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md font-semibold text-[11px] border ${STATUS_BADGE[message.status]}`}
                  >
                    {message.status === 'pendiente'
                      ? 'Pendiente'
                      : message.status === 'enviado'
                        ? `Enviado${message.sentAt ? ` · ${message.sentAt.slice(0, 16).replace('T', ' ')}` : ''}`
                        : `Fallido${message.error ? ` · ${message.error}` : ''}`}
                  </span>
                </div>
                <p className="text-xs text-slate-700 whitespace-pre-wrap bg-slate-50 rounded-lg p-2">
                  {message.message}
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={construirEnlaceWaMe(message.phone, message.message)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bg-[#25D366] text-white hover:brightness-105 px-3 py-1.5 rounded-lg text-[11px] font-semibold"
                  >
                    Abrir en WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopy(message)}
                    className="bg-white border border-slate-300 hover:bg-slate-50 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-slate-700 cursor-pointer"
                  >
                    {copiedId === message.id ? 'Copiado' : 'Copiar mensaje'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteOutboxMessage(message.id)}
                    className="bg-white border border-slate-300 hover:bg-slate-50 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-red-700 cursor-pointer"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recordatorios de vacunas */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-md">
        <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs mb-sm">
          <span className="material-symbols-outlined text-[#2563EB] text-[18px]">vaccines</span>
          Recordatorios de vacunas y desparasitación ({vaccinePending.length} pacientes)
        </h2>
        {vaccinePending.length === 0 ? (
          <p className="text-xs text-slate-500">
            Todos los pacientes tienen su esquema al día. Cuando haya vacunas vencidas, faltantes o próximas a
            vencer, aparecerán aquí para avisar al tutor.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {vaccinePending.map(({ patient, evaluation }) => {
              const pending = evaluation.rows.filter(
                (r) => r.status === 'vencido' || r.status === 'faltante' || r.status === 'proximo'
              );
              return (
                <div
                  key={patient.id}
                  className="flex items-center justify-between gap-2 border border-slate-100 rounded-xl px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {patient.name} ({patient.species} · {patient.breed})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {pending
                        .map(
                          (r) => `${r.name}: ${VACCINE_SCHEDULE_STATUS_LABELS[r.status]}`
                        )
                        .join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onQueueVaccineReminder(patient)}
                    className="shrink-0 bg-[#25D366] text-white hover:brightness-105 px-3 py-2 min-h-[36px] rounded-xl text-[11px] font-semibold cursor-pointer"
                  >
                    Enviar recordatorio
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
