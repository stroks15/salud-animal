/**
 * Simulador de conversaciones del bot de WhatsApp.
 *
 * Escenarios realistas completos (cliente ↔ bot) que se pueden correr
 * desde la vista "Simulador del bot" sin tocar WhatsApp real. Cada
 * escenario define los mensajes del cliente; el motor del bot
 * (whatsappBotService) genera las respuestas. Si una simulación agenda,
 * cancela o reprograma una cita, el efecto se devuelve para que la vista
 * lo aplique en la agenda real (o lo descarte).
 *
 * La fecha de referencia es fija (martes 2026-12-08) para que los
 * escenarios sean deterministas: "mañana" siempre es miércoles
 * 2026-12-09.
 */

import {
  createBotSession,
  DEFAULT_BOT_CONFIG,
  processBotMessage,
  type BotContext,
  type BotSession,
} from './whatsappBotService';
import type { MedicalAppointment, Patient, VaccineDosis } from '../types';

export const SIMULATOR_TODAY = '2026-12-08';

export interface SimulatorClientMessage {
  from: 'cliente';
  text: string;
}

export interface SimulatorBotMessage {
  from: 'bot';
  text: string;
}

export type SimulatorTranscriptEntry = SimulatorClientMessage | SimulatorBotMessage;

export interface BotSimulationEffects {
  completedBooking?: { petName: string; reason: string; date: string; time: string };
  cancelledAppointmentId?: string;
  rescheduledAppointment?: { id: string; date: string; time: string };
  confirmedAppointmentId?: string;
  reminderAction?: 'confirmar' | 'cancelar' | 'reagendar';
  isUrgent?: boolean;
}

export interface BotSimulationResult {
  scenarioId: string;
  transcript: SimulatorTranscriptEntry[];
  effects: BotSimulationEffects;
  finalSession: BotSession;
}

export interface BotScenario {
  id: string;
  title: string;
  description: string;
  clientName: string;
  /** Mensajes del cliente, en orden. */
  messages: string[];
  /** Teléfono simulado del cliente (para identificar sus citas). */
  clientPhone: string;
  /** Cita existente del cliente (para cancelar / reprogramar / recordatorio). */
  existingAppointment?: MedicalAppointment;
  /** Cita que ocupa un horario (para mostrar disponibilidad real). */
  blockingAppointment?: MedicalAppointment;
  /** Mascota con estado de cirugía (para el escenario de cirugía). */
  surgeryPatient?: Patient;
  /** Dosis registradas (para el escenario de vacunas). */
  vaccineDoses?: VaccineDosis[];
  /** Cita sobre la que llegó un recordatorio (para el escenario de recordatorio). */
  reminderAppointment?: MedicalAppointment;
}

function basePatients(): Patient[] {
  return [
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
    {
      id: 'patient-2',
      ownerId: 'owner-2',
      ownerName: 'Luis Hernández',
      ownerPhone: '55 0000 0002',
      name: 'Luna',
      species: 'Felino',
      breed: 'Siamés',
      sex: 'Hembra',
      birthDate: '2022-06-15',
      status: 'active',
    },
    {
      id: 'patient-3',
      ownerId: 'owner-3',
      ownerName: 'María Torres',
      ownerPhone: '55 0000 0003',
      name: 'Max',
      species: 'Canino',
      breed: 'Labrador',
      sex: 'Macho',
      birthDate: '2020-01-20',
      status: 'active',
    },
    {
      id: 'patient-5',
      ownerId: 'owner-5',
      ownerName: 'Carmen López',
      ownerPhone: '55 0000 0005',
      name: 'Toby',
      species: 'Canino',
      breed: 'Chihuahua',
      sex: 'Macho',
      birthDate: '2024-05-12',
      status: 'active',
    },
  ];
}

function makeAppointment(overrides: Partial<MedicalAppointment>): MedicalAppointment {
  return {
    id: 'app-sim-1',
    patientId: 'patient-1',
    patientName: 'Rocky',
    species: 'Canino',
    breed: 'Pug',
    ownerName: 'Ana',
    vetName: 'Veterinaria',
    date: '2026-12-09',
    time: '10:00',
    endTime: '11:00',
    reason: 'Revisión general',
    status: 'confirmed',
    whatsappPhone: '525500000001',
    source: 'pagina',
    ...overrides,
  };
}

export const BOT_SCENARIOS: BotScenario[] = [
  {
    id: 'saludo-precios',
    title: 'Saludo y precios',
    description:
      'Un cliente nuevo saluda, pregunta cuánto cuesta una consulta y qué servicios tiene la clínica.',
    clientName: 'Cliente nuevo',
    clientPhone: '525511111111',
    messages: [
      'Hola, buenas tardes',
      '¿Cuánto cuesta una consulta?',
      '¿Qué servicios tienen?',
    ],
  },
  {
    id: 'agendar-cita',
    title: 'Agendar cita completa',
    description:
      'La clienta agenda una cita para Luna (revisión general) mañana a las 10:00 y la confirma. Al terminar, la cita se crea en la agenda real.',
    clientName: 'Luis Hernández',
    clientPhone: '525500000002',
    messages: ['Hola, quiero agendar una cita', 'Luna', 'Revisión general', 'mañana', '10:00', 'sí'],
  },
  {
    id: 'consultar-disponibilidad',
    title: 'Consultar disponibilidad',
    description:
      'El cliente pregunta si hay lugar mañana. Hay una cita ocupando las 10:00, así que el bot muestra los demás huecos libres.',
    clientName: 'Ana',
    clientPhone: '525500000001',
    blockingAppointment: makeAppointment({ time: '10:00', endTime: '11:00' }),
    messages: ['Hola, ¿tienen lugar mañana?'],
  },
  {
    id: 'urgencia-fuera-horario',
    title: 'Urgencia fuera de horario',
    description:
      'El perro del cliente está sangrando. El bot detecta la urgencia, da indicaciones y crea una cita urgente en la agenda.',
    clientName: 'María Torres',
    clientPhone: '525500000003',
    messages: ['¡Ayuda! Mi perro está sangrando, lo atropellaron'],
  },
  {
    id: 'cancelar-cita',
    title: 'Cancelar una cita',
    description:
      'Ana cancela su cita de mañana a las 10:00. El bot la identifica por su teléfono y pide confirmación.',
    clientName: 'Ana',
    clientPhone: '525500000001',
    existingAppointment: makeAppointment({}),
    messages: ['Hola, quiero cancelar mi cita', 'sí'],
  },
  {
    id: 'reprogramar-cita',
    title: 'Reprogramar una cita',
    description:
      'Ana mueve su cita de mañana 10:00 al jueves 10 de diciembre a las 11:00. El bot verifica que el nuevo horario esté libre.',
    clientName: 'Ana',
    clientPhone: '525500000001',
    existingAppointment: makeAppointment({}),
    messages: ['Hola, quiero reprogramar mi cita', '10/12/2026', '11:00', 'sí'],
  },
  {
    id: 'mascota-en-cirugia',
    title: 'Preguntar por mascota en cirugía',
    description:
      'María pregunta cómo está Max, que hoy está en recuperación después de su cirugía. El bot responde con el estado actual.',
    clientName: 'María Torres',
    clientPhone: '525500000003',
    surgeryPatient: {
      id: 'patient-3',
      ownerId: 'owner-3',
      ownerName: 'María Torres',
      ownerPhone: '55 0000 0003',
      name: 'Max',
      species: 'Canino',
      breed: 'Labrador',
      sex: 'Macho',
      birthDate: '2020-01-20',
      status: 'active',
      surgeryStatus: 'en_recuperacion',
      surgeryStatusUpdatedAt: '2026-12-08T13:00:00',
    },
    messages: ['Hola, ¿cómo está Max? Lo operaron hoy', 'Max'],
  },
  {
    id: 'vacunas-pendientes',
    title: 'Preguntar por vacunas pendientes',
    description:
      'Ana pregunta qué vacunas le faltan a Rocky. El bot responde con el semáforo de su esquema (perro adulto sin dosis registradas).',
    clientName: 'Ana',
    clientPhone: '525500000001',
    vaccineDoses: [],
    messages: ['Hola, ¿qué vacunas le faltan a Rocky?', 'Rocky'],
  },
  {
    id: 'respuesta-recordatorio',
    title: 'Responder a un recordatorio de cita',
    description:
      'Ana recibió el recordatorio de su cita de mañana a las 10:00 y responde CONFIRMAR. El bot confirma la cita.',
    clientName: 'Ana',
    clientPhone: '525500000001',
    existingAppointment: makeAppointment({}),
    reminderAppointment: makeAppointment({}),
    messages: ['CONFIRMAR'],
  },
];

export function getBotScenario(id: string): BotScenario | undefined {
  return BOT_SCENARIOS.find((s) => s.id === id);
}

/**
 * Corre un escenario completo: alimenta cada mensaje del cliente al motor
 * del bot y registra la conversación. Devuelve la transcripción y los
 * efectos (cita creada, cancelada, reprogramada o confirmada).
 */
export function runBotSimulation(
  scenario: BotScenario,
  overrides?: Partial<BotContext>
): BotSimulationResult {
  const patients = [...basePatients()];
  if (scenario.surgeryPatient) {
    const index = patients.findIndex((p) => p.id === scenario.surgeryPatient!.id);
    if (index >= 0) patients[index] = scenario.surgeryPatient;
    else patients.push(scenario.surgeryPatient);
  }

  const appointments: MedicalAppointment[] = [];
  if (scenario.existingAppointment) appointments.push(scenario.existingAppointment);
  if (scenario.blockingAppointment) appointments.push(scenario.blockingAppointment);

  const context: BotContext = {
    config: DEFAULT_BOT_CONFIG,
    appointments,
    patients,
    today: SIMULATOR_TODAY,
    senderPhone: scenario.clientPhone,
    vaccineDoses: scenario.vaccineDoses || [],
    pendingReminderAppointment: scenario.reminderAppointment,
    ...overrides,
  };

  let session = createBotSession();
  const transcript: SimulatorTranscriptEntry[] = [];
  const effects: BotSimulationEffects = {};

  for (const text of scenario.messages) {
    transcript.push({ from: 'cliente', text });
    const result = processBotMessage(text, session, context);
    session = result.session;
    transcript.push({ from: 'bot', text: result.reply });
    if (result.completedBooking) effects.completedBooking = result.completedBooking;
    if (result.cancelledAppointmentId) effects.cancelledAppointmentId = result.cancelledAppointmentId;
    if (result.rescheduledAppointment) effects.rescheduledAppointment = result.rescheduledAppointment;
    if (result.confirmedAppointmentId) effects.confirmedAppointmentId = result.confirmedAppointmentId;
    if (result.reminderAction) effects.reminderAction = result.reminderAction;
    if (result.isUrgent) effects.isUrgent = true;
    // La cita creada o reprogramada afecta la disponibilidad de los
    // siguientes mensajes del mismo escenario.
    if (result.completedBooking) {
      context.appointments = [
        ...context.appointments,
        {
          id: `app-sim-${Date.now()}`,
          patientId: 'sim-patient',
          patientName: result.completedBooking.petName,
          species: 'Otro',
          breed: '',
          ownerName: scenario.clientName,
          vetName: 'Bot WhatsApp',
          date: result.completedBooking.date,
          time: result.completedBooking.time,
          endTime: result.completedBooking.time,
          reason: result.completedBooking.reason,
          status: 'confirmed',
          source: 'whatsapp',
          whatsappPhone: scenario.clientPhone,
        },
      ];
    }
  }

  return { scenarioId: scenario.id, transcript, effects, finalSession: session };
}
