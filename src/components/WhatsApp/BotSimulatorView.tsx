/**
 * Simulador de conversaciones del bot de WhatsApp.
 *
 * Corre escenarios realistas completos (cliente ↔ bot) sin tocar WhatsApp
 * real. Si una simulación agenda una cita, el botón "Crear cita en la
 * agenda" la crea de verdad en la agenda (con el teléfono simulado del
 * cliente). Las cancelaciones, reprogramaciones y confirmaciones se
 * aplican en la agenda real solo si la cita existe; si no, quedan como
 * efecto simulado. También hay un modo libre para escribir como cliente.
 */

import React, { useMemo, useState } from 'react';
import {
  BOT_SCENARIOS,
  runBotSimulation,
  type BotScenario,
  type BotSimulationResult,
  type SimulatorTranscriptEntry,
} from '../../domain/services/botSimulatorService';
import {
  createBotSession,
  DEFAULT_BOT_CONFIG,
  processBotMessage,
  type BotSession,
} from '../../domain/services/whatsappBotService';
import { formatDateToISO } from '../../domain/services/agendaService';
import type { MedicalAppointment, Patient, VaccineDosis } from '../../domain/types';

interface BotSimulatorViewProps {
  patients: Patient[];
  medicalAppointments: MedicalAppointment[];
  vaccineDoses: VaccineDosis[];
  onBookingCreated: (
    booking: { petName: string; reason: string; date: string; time: string },
    clientPhone: string
  ) => void;
  onCancelAppointment: (appointmentId: string) => void;
  onRescheduleAppointment: (appointmentId: string, date: string, time: string) => void;
  onConfirmAppointment: (appointmentId: string) => void;
}

const FREE_CHAT_ID = 'libre';

export const BotSimulatorView: React.FC<BotSimulatorViewProps> = ({
  patients,
  medicalAppointments,
  vaccineDoses,
  onBookingCreated,
  onCancelAppointment,
  onRescheduleAppointment,
  onConfirmAppointment,
}) => {
  const [selectedId, setSelectedId] = useState<string>(BOT_SCENARIOS[0].id);
  const [result, setResult] = useState<BotSimulationResult | null>(null);
  const [applied, setApplied] = useState<string>('');
  const [freeTranscript, setFreeTranscript] = useState<SimulatorTranscriptEntry[]>([]);
  const [freeSession, setFreeSession] = useState<BotSession>(() => createBotSession());
  const [freeInput, setFreeInput] = useState('');
  const [freeBooking, setFreeBooking] = useState<{
    petName: string;
    reason: string;
    date: string;
    time: string;
  } | null>(null);
  const [freeApplied, setFreeApplied] = useState('');

  const selectedScenario: BotScenario | undefined = useMemo(
    () => BOT_SCENARIOS.find((s) => s.id === selectedId),
    [selectedId]
  );

  const isFreeChat = selectedId === FREE_CHAT_ID;
  const transcript: SimulatorTranscriptEntry[] = isFreeChat
    ? freeTranscript
    : result?.transcript || [];

  const runScenario = (scenario: BotScenario) => {
    // El escenario corre sobre los datos reales de la app (pacientes,
    // citas y dosis), con la fecha de hoy como referencia.
    const patientsForRun = [...patients];
    if (scenario.surgeryPatient) {
      const index = patientsForRun.findIndex((p) => p.id === scenario.surgeryPatient!.id);
      if (index >= 0) patientsForRun[index] = scenario.surgeryPatient;
      else patientsForRun.push(scenario.surgeryPatient);
    }
    const appointmentsForRun = [...medicalAppointments];
    for (const fixture of [scenario.existingAppointment, scenario.blockingAppointment]) {
      if (fixture && !appointmentsForRun.some((a) => a.id === fixture.id)) {
        appointmentsForRun.push(fixture);
      }
    }
    const reminderAppointment = scenario.reminderAppointment
      ? appointmentsForRun.find((a) => a.id === scenario.reminderAppointment!.id) ||
        scenario.reminderAppointment
      : undefined;

    const simulation = runBotSimulation(scenario, {
      patients: patientsForRun,
      appointments: appointmentsForRun,
      vaccineDoses,
      today: formatDateToISO(new Date()),
      pendingReminderAppointment: reminderAppointment,
    });
    setResult(simulation);
    setApplied('');
  };

  const handleSelectScenario = (id: string) => {
    setSelectedId(id);
    setResult(null);
    setApplied('');
  };

  const handleSendFreeMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const text = freeInput.trim();
    if (!text) return;
    const res = processBotMessage(text, freeSession, {
      config: DEFAULT_BOT_CONFIG,
      appointments: medicalAppointments,
      patients,
      today: formatDateToISO(new Date()),
      senderPhone: '525500000000',
      vaccineDoses,
    });
    setFreeSession(res.session);
    setFreeTranscript((prev) => [
      ...prev,
      { from: 'cliente', text },
      { from: 'bot', text: res.reply },
    ]);
    if (res.completedBooking) {
      setFreeBooking(res.completedBooking);
      setFreeApplied('');
    }
    setFreeInput('');
  };

  const applyFreeBooking = () => {
    if (!freeBooking) return;
    onBookingCreated(freeBooking, '525500000000');
    setFreeApplied(
      `Cita creada en la agenda real: ${freeBooking.petName} — ${freeBooking.date} ${freeBooking.time}.`
    );
    setFreeBooking(null);
  };

  const applyEffects = () => {
    if (!result) return;
    const { effects } = result;
    const appliedParts: string[] = [];
    if (effects.completedBooking && selectedScenario) {
      onBookingCreated(effects.completedBooking, selectedScenario.clientPhone);
      appliedParts.push('cita creada en la agenda');
    }
    if (effects.cancelledAppointmentId) {
      const exists = medicalAppointments.some((a) => a.id === effects.cancelledAppointmentId);
      if (exists) {
        onCancelAppointment(effects.cancelledAppointmentId);
        appliedParts.push('cita cancelada en la agenda');
      }
    }
    if (effects.rescheduledAppointment) {
      const exists = medicalAppointments.some((a) => a.id === effects.rescheduledAppointment!.id);
      if (exists) {
        onRescheduleAppointment(
          effects.rescheduledAppointment.id,
          effects.rescheduledAppointment.date,
          effects.rescheduledAppointment.time
        );
        appliedParts.push('cita reprogramada en la agenda');
      }
    }
    if (effects.confirmedAppointmentId) {
      const exists = medicalAppointments.some((a) => a.id === effects.confirmedAppointmentId);
      if (exists) {
        onConfirmAppointment(effects.confirmedAppointmentId);
        appliedParts.push('cita confirmada en la agenda');
      }
    }
    setApplied(
      appliedParts.length > 0
        ? `Aplicado en la agenda real: ${appliedParts.join(', ')}.`
        : 'Efectos solo simulados: la cita del escenario no existe en la agenda real.'
    );
  };

  const hasEffects = Boolean(
    result?.effects.completedBooking ||
      result?.effects.cancelledAppointmentId ||
      result?.effects.rescheduledAppointment ||
      result?.effects.confirmedAppointmentId
  );

  return (
    <div className="flex flex-col gap-md w-full flex-1 font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
      <div>
        <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
          Simulador del bot de WhatsApp
        </h1>
        <p className="font-body-md text-xs text-slate-600 font-medium mt-0.5">
          Corre conversaciones realistas con el bot sin tocar WhatsApp real. Si una simulación agenda una cita, puedes crearla de verdad en la agenda.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-md items-start">
        {/* Lista de escenarios */}
        <div className="flex flex-col gap-2">
          {BOT_SCENARIOS.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              onClick={() => handleSelectScenario(scenario.id)}
              className={`text-left rounded-2xl border p-3 cursor-pointer transition-all ${
                selectedId === scenario.id
                  ? 'bg-[#EFF6FF] border-[#2563EB] shadow-sm'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <p className="text-xs font-semibold text-slate-900">{scenario.title}</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{scenario.description}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={() => handleSelectScenario(FREE_CHAT_ID)}
            className={`text-left rounded-2xl border p-3 cursor-pointer transition-all ${
              selectedId === FREE_CHAT_ID
                ? 'bg-[#EFF6FF] border-[#2563EB] shadow-sm'
                : 'bg-white border-slate-200 hover:bg-slate-50'
            }`}
          >
            <p className="text-xs font-semibold text-slate-900">Chat libre</p>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Escribe como si fueras el cliente y el bot te responde con los datos reales de la app.
            </p>
          </button>
        </div>

        {/* Conversación */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 p-3 border-b border-slate-200">
            <h2 className="font-headline-sm text-sm font-semibold text-slate-900">
              {isFreeChat ? 'Chat libre' : selectedScenario?.title || 'Escenario'}
            </h2>
            {!isFreeChat && selectedScenario && (
              <button
                type="button"
                onClick={() => runScenario(selectedScenario)}
                className="bg-[#1E40AF] text-white hover:bg-[#1E3A8A] px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer"
              >
                Correr simulación
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2 p-3 min-h-[320px] max-h-[480px] overflow-y-auto bg-slate-50">
            {transcript.length === 0 && (
              <p className="text-xs text-slate-500 text-center py-8">
                {isFreeChat
                  ? 'Escribe un mensaje abajo para empezar la conversación.'
                  : 'Pulsa "Correr simulación" para ver la conversación completa del escenario.'}
              </p>
            )}
            {transcript.map((entry, index) => (
              <div
                key={index}
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                  entry.from === 'cliente'
                    ? 'self-end bg-[#DCF8C6] text-slate-900 rounded-br-sm'
                    : 'self-start bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-xs'
                }`}
              >
                <span className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                  {entry.from === 'cliente' ? 'Cliente' : 'Bot Salud Animal'}
                </span>
                {entry.text}
              </div>
            ))}
          </div>

          {isFreeChat ? (
            <div className="flex flex-col gap-2 p-3 border-t border-slate-200">
              {freeBooking && (
                <div className="flex flex-wrap items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  <p className="text-xs text-emerald-900 flex-1">
                    Cita lista: {freeBooking.petName} — {freeBooking.date} {freeBooking.time} ({freeBooking.reason}).
                  </p>
                  <button
                    type="button"
                    onClick={applyFreeBooking}
                    className="bg-emerald-600 text-white hover:bg-emerald-700 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    Crear cita en la agenda
                  </button>
                </div>
              )}
              {freeApplied && <p className="text-[11px] text-slate-600">{freeApplied}</p>}
              <form onSubmit={handleSendFreeMessage} className="flex gap-2">
                <input
                  type="text"
                  value={freeInput}
                  onChange={(e) => setFreeInput(e.target.value)}
                  placeholder="Escribe como el cliente… (ej. Quiero una cita)"
                  className="flex-1 border border-slate-300 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
                <button
                  type="submit"
                  className="bg-[#1E40AF] text-white px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Enviar
                </button>
              </form>
            </div>
          ) : (
            result && (
              <div className="p-3 border-t border-slate-200 flex flex-col gap-2">
                {hasEffects ? (
                  <>
                    <p className="text-xs text-slate-700">
                      <strong>Efectos de la simulación:</strong>{' '}
                      {result.effects.completedBooking &&
                        `Cita para ${result.effects.completedBooking.petName} el ${result.effects.completedBooking.date} a las ${result.effects.completedBooking.time}. `}
                      {result.effects.cancelledAppointmentId && 'Cita cancelada. '}
                      {result.effects.rescheduledAppointment &&
                        `Cita reprogramada al ${result.effects.rescheduledAppointment.date} a las ${result.effects.rescheduledAppointment.time}. `}
                      {result.effects.confirmedAppointmentId && 'Cita confirmada. '}
                      {result.effects.isUrgent && 'Urgencia detectada. '}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={applyEffects}
                        className="bg-emerald-600 text-white hover:bg-emerald-700 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer"
                      >
                        Aplicar en la agenda real
                      </button>
                    </div>
                    {applied && <p className="text-[11px] text-slate-600">{applied}</p>}
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    Esta simulación no genera cambios en la agenda (solo respuestas de información).
                  </p>
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
