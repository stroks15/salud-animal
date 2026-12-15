/**
 * Esquema de vacunación y desparasitación por especie (perro/gato), con
 * ajustes por raza donde aplica.
 *
 * Esquema base (referencia general de medicina veterinaria preventiva;
 * el veterinario puede ajustarlo por paciente):
 * - Perro: 6-8 sem Parvovirus + Moquillo (1.ª), 10-12 sem refuerzo +
 *   Hepatitis, 14-16 sem refuerzo + Leptospira, 16 sem Rabia; refuerzos
 *   anuales de Parvovirus/Moquillo/Hepatitis, Leptospira y Rabia.
 * - Gato: 8-9 sem Triple felina (Panleucopenia + Rinotraqueitis +
 *   Calicivirus) 1.ª, 12 sem refuerzo, 16 sem refuerzo + Rabia; refuerzos
 *   anuales. Leucemia felina: 2 dosis iniciales + anual (según riesgo).
 * - Desparasitación interna: cachorros cada 2 semanas hasta las 12
 *   semanas, mensual hasta los 6 meses y cada 3 meses en adultos
 *   (perro y gato).
 *
 * Ajustes por raza (sensibilidades conocidas):
 * - MDR1 (Collie, Pastor Australiano, Border Collie, Shetland, Whippet):
 *   sensibilidad a la ivermectina; evitar desparasitantes con ivermectina.
 * - Braquicefálicos (Bulldog, Pug, Bóxer, Shih Tzu, Boston Terrier):
 *   mayor riesgo anestésico en cirugía; avisar antes de cualquier
 *   procedimiento con anestesia.
 * - Razas gigantes (Gran Danés, San Bernardo, Mastín): vigilar displasia
 *   y torsión gástrica en las revisiones.
 *
 * Funciones puras y testeables.
 */

import type { Patient, VaccineDosis } from '../types';

export type VaccineScheduleStatus = 'al_dia' | 'proximo' | 'vencido' | 'faltante';

export interface VaccineScheduleItem {
  /** Nombre que se busca en el historial de dosis del paciente. */
  name: string;
  /** Edad de la primera dosis, en semanas de vida. */
  firstAgeWeeks: number;
  /** Intervalo de refuerzo en días (365 = anual). */
  intervalDays: number;
  required: boolean;
  notes?: string;
}

export interface VaccineScheduleRow {
  name: string;
  status: VaccineScheduleStatus;
  /** Próxima fecha en que toca (YYYY-MM-DD), si se puede calcular. */
  dueDate?: string;
  lastAppliedDate?: string;
  note?: string;
  isDeworming: boolean;
}

export interface VaccineScheduleEvaluation {
  rows: VaccineScheduleRow[];
  alDia: number;
  proximos: number;
  vencidos: number;
  faltantes: number;
  /** Nota de raza aplicable al paciente, si la hay. */
  breedNote?: string;
}

export const VACCINE_SCHEDULE_DOG: VaccineScheduleItem[] = [
  { name: 'Parvovirus', firstAgeWeeks: 6, intervalDays: 365, required: true, notes: '1.ª dosis 6-8 sem; refuerzos 10-12 y 14-16 sem; luego anual.' },
  { name: 'Moquillo', firstAgeWeeks: 6, intervalDays: 365, required: true, notes: '1.ª dosis 6-8 sem; refuerzos 10-12 y 14-16 sem; luego anual.' },
  { name: 'Hepatitis', firstAgeWeeks: 10, intervalDays: 365, required: true, notes: 'Desde las 10-12 sem; luego anual.' },
  { name: 'Leptospira', firstAgeWeeks: 14, intervalDays: 365, required: true, notes: 'Desde las 14-16 sem; luego anual.' },
  { name: 'Rabia', firstAgeWeeks: 16, intervalDays: 365, required: true, notes: 'Desde las 16 sem; luego anual.' },
  { name: 'Bordetella', firstAgeWeeks: 8, intervalDays: 365, required: false, notes: 'Opcional; recomendada si convive con otros perros.' },
];

export const VACCINE_SCHEDULE_CAT: VaccineScheduleItem[] = [
  { name: 'Triple felina', firstAgeWeeks: 8, intervalDays: 365, required: true, notes: 'Panleucopenia + Rinotraqueitis + Calicivirus. 1.ª dosis 8-9 sem; refuerzos 12 y 16 sem; luego anual.' },
  { name: 'Leucemia felina', firstAgeWeeks: 8, intervalDays: 365, required: false, notes: 'Opcional según riesgo; 2 dosis iniciales y luego anual.' },
  { name: 'Rabia', firstAgeWeeks: 16, intervalDays: 365, required: true, notes: 'Desde las 16 sem; luego anual.' },
];

export const DEWORMING_INTERVAL_ADULT_DAYS = 90;
export const DEWORMING_INTERVAL_PUPPY_DAYS = 30;
export const DEWORMING_NAME = 'Desparasitación interna';

/** Razas con sensibilidad MDR1 (ivermectina). */
const MDR1_BREEDS = ['collie', 'pastor australiano', 'border collie', 'shetland', 'whippet', 'pastor aleman', 'pastor alemán'];
/** Razas braquicefálicas (riesgo anestésico). */
const BRACHYCEPHALIC_BREEDS = ['bulldog', 'pug', 'boxer', 'bóxer', 'shih tzu', 'boston terrier', 'pequines', 'pequinés'];
/** Razas gigantes. */
const GIANT_BREEDS = ['gran danes', 'gran danés', 'san bernardo', 'mastin', 'mastín', 'terra nova', 'terranova'];

function normalizeBreed(breed?: string): string {
  return (breed || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** Nota de raza aplicable al paciente, si su raza tiene una sensibilidad conocida. */
export function getBreedNote(species: string, breed?: string): string | undefined {
  const clean = normalizeBreed(breed);
  if (!clean) return undefined;
  if (MDR1_BREEDS.some((b) => clean.includes(b))) {
    return 'Raza con sensibilidad MDR1: evitar desparasitantes con ivermectina; avisar al veterinario antes de desparasitar.';
  }
  if (BRACHYCEPHALIC_BREEDS.some((b) => clean.includes(b))) {
    return 'Raza braquicefálica: mayor riesgo anestésico en cirugía; requiere monitoreo especial con anestesia.';
  }
  if (GIANT_BREEDS.some((b) => clean.includes(b))) {
    return 'Raza gigante: vigilar displasia de cadera y riesgo de torsión gástrica en las revisiones.';
  }
  return undefined;
}

export function getVaccineScheduleFor(species: string): VaccineScheduleItem[] {
  const normalized = (species || '').toLowerCase();
  if (normalized.includes('felino') || normalized.includes('gato')) {
    return [...VACCINE_SCHEDULE_CAT];
  }
  if (normalized.includes('canino') || normalized.includes('perro')) {
    return [...VACCINE_SCHEDULE_DOG];
  }
  return [];
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function ageInDays(birthDate: string, today: string): number {
  const birth = new Date(`${birthDate}T12:00:00`).getTime();
  const now = new Date(`${today}T12:00:00`).getTime();
  if (isNaN(birth) || isNaN(now)) return 0;
  return Math.max(0, Math.floor((now - birth) / (1000 * 60 * 60 * 24)));
}

/** Normaliza un nombre de vacuna: minúsculas, sin acentos, espacios simples. */
export function normalizarNombreVacuna(nombre?: string): string {
  return (nombre || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Alias del catálogo real de la clínica hacia los componentes del esquema.
 * El catálogo vende «SÉXTUPLE CANINA», «QUÍNTUPLE CANINA» y «ANTIRRÁBICA»,
 * pero el esquema busca Parvovirus/Moquillo/Hepatitis/Leptospira/Rabia:
 * sin este mapeo, un perro vacunado aparecía vencido/faltante.
 *
 * - Séxtuple (DHPP + Leptospira): cubre Parvovirus, Moquillo, Hepatitis
 *   y Leptospira del esquema (la parainfluenza no es renglón del esquema).
 * - Quíntuple (DHPP): cubre Parvovirus, Moquillo y Hepatitis; NO
 *   Leptospira, que es justo el componente que agrega la séxtuple.
 * - Antirrábica: es la vacuna contra la Rabia.
 * Ninguna de las tres cubre Bordetella (opcional, se aplica aparte).
 */
const ALIAS_VACUNAS: { patron: RegExp; componentes: string[] }[] = [
  {
    patron: /\bsextuple\b|\b6 en 1\b|\bdhpp\+?l\b/,
    componentes: ['Parvovirus', 'Moquillo', 'Hepatitis', 'Leptospira'],
  },
  {
    patron: /\bquintuple\b|\b5 en 1\b|\bdhpp\b/,
    componentes: ['Parvovirus', 'Moquillo', 'Hepatitis'],
  },
  {
    patron: /\bantirrabic[ao]\b|\banti ?rabic[ao]\b/,
    componentes: ['Rabia'],
  },
  // Sinónimos frecuentes en cartillas e historiales importados.
  { patron: /\bparvovirosis\b|\bparvo\b/, componentes: ['Parvovirus'] },
  { patron: /\bdistemper\b/, componentes: ['Moquillo'] },
  { patron: /\bleptospirosis\b/, componentes: ['Leptospira'] },
];

/**
 * Componentes del esquema que cubre una vacuna por su nombre comercial
 * (p. ej. «SÉXTUPLE CANINA» → Parvovirus, Moquillo, Hepatitis,
 * Leptospira). Devuelve [] si el nombre no es un alias conocido.
 */
export function componentesDeVacuna(nombreVacuna?: string): string[] {
  const normalizado = normalizarNombreVacuna(nombreVacuna);
  if (!normalizado) return [];
  const componentes = new Set<string>();
  for (const alias of ALIAS_VACUNAS) {
    if (alias.patron.test(normalizado)) {
      alias.componentes.forEach((c) => componentes.add(c));
    }
  }
  return [...componentes];
}

/**
 * ¿Una dosis registrada con `nombreVacuna` cubre el componente
 * `componente` del esquema? Acepta coincidencia directa (sin acentos
 * ni mayúsculas) y los alias del catálogo (séxtuple/quíntuple/
 * antirrábica).
 */
export function vacunaCubreComponente(
  nombreVacuna: string | undefined,
  componente: string
): boolean {
  const nombre = normalizarNombreVacuna(nombreVacuna);
  const buscado = normalizarNombreVacuna(componente);
  if (!nombre || !buscado) return false;
  if (nombre.includes(buscado)) return true;
  return componentesDeVacuna(nombre).some(
    (c) => normalizarNombreVacuna(c) === buscado
  );
}

function findLatestDoseByName(
  doses: VaccineDosis[],
  patientId: string,
  name: string
): VaccineDosis | undefined {
  const matches = doses.filter(
    (d) => d.patientId === patientId && vacunaCubreComponente(d.vaccineName, name)
  );
  if (matches.length === 0) return undefined;
  return [...matches].sort((a, b) =>
    (b.applicationDate || '').localeCompare(a.applicationDate || '')
  )[0];
}

function statusForDueDate(dueDate: string, today: string): VaccineScheduleStatus {
  if (!dueDate) return 'faltante';
  if (dueDate < today) return 'vencido';
  const diffDays = Math.ceil(
    (new Date(`${dueDate}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) /
      (1000 * 60 * 60 * 24)
  );
  return diffDays <= 30 ? 'proximo' : 'al_dia';
}

/**
 * Compara las dosis registradas del paciente contra su esquema por especie
 * y devuelve el semáforo por vacuna y desparasitación: qué tiene al día,
 * qué está próximo a vencer, qué está vencido y qué le falta.
 */
export function evaluatePatientVaccineSchedule(
  patient: Patient,
  doses: VaccineDosis[] = [],
  today: string = new Date().toISOString().split('T')[0]
): VaccineScheduleEvaluation {
  const schedule = getVaccineScheduleFor(patient.species || '');
  const rows: VaccineScheduleRow[] = [];
  const birthDate = patient.birthDate || today;

  for (const item of schedule) {
    const latest = findLatestDoseByName(doses, patient.id, item.name);
    if (!latest) {
      const dueDate = addDays(birthDate, item.firstAgeWeeks * 7);
      rows.push({
        name: item.name,
        status: dueDate < today ? 'vencido' : 'faltante',
        dueDate,
        note: item.notes,
        isDeworming: false,
      });
      continue;
    }
    const dueDate = addDays(latest.applicationDate, item.intervalDays);
    rows.push({
      name: item.name,
      status: statusForDueDate(dueDate, today),
      dueDate,
      lastAppliedDate: latest.applicationDate,
      note: item.notes,
      isDeworming: false,
    });
  }

  // Desparasitación interna: intervalo según edad (cachorro mensual, adulto trimestral).
  const ageDays = ageInDays(birthDate, today);
  const dewormInterval = ageDays < 180 ? DEWORMING_INTERVAL_PUPPY_DAYS : DEWORMING_INTERVAL_ADULT_DAYS;
  const latestDeworm = findLatestDoseByName(doses, patient.id, 'desparasit');
  if (!latestDeworm) {
    const dueDate = addDays(birthDate, 14); // Primera desparasitación a las 2 semanas.
    rows.push({
      name: DEWORMING_NAME,
      status: dueDate < today ? 'vencido' : 'faltante',
      dueDate,
      note:
        ageDays < 180
          ? 'Cachorro: desparasitar cada mes hasta los 6 meses.'
          : 'Adulto: desparasitar cada 3 meses.',
      isDeworming: true,
    });
  } else {
    const dueDate = addDays(latestDeworm.applicationDate, dewormInterval);
    rows.push({
      name: DEWORMING_NAME,
      status: statusForDueDate(dueDate, today),
      dueDate,
      lastAppliedDate: latestDeworm.applicationDate,
      note:
        ageDays < 180
          ? 'Cachorro: desparasitar cada mes hasta los 6 meses.'
          : 'Adulto: desparasitar cada 3 meses.',
      isDeworming: true,
    });
  }

  return {
    rows,
    alDia: rows.filter((r) => r.status === 'al_dia').length,
    proximos: rows.filter((r) => r.status === 'proximo').length,
    vencidos: rows.filter((r) => r.status === 'vencido').length,
    faltantes: rows.filter((r) => r.status === 'faltante').length,
    breedNote: getBreedNote(patient.species, patient.breed),
  };
}

export const VACCINE_SCHEDULE_STATUS_LABELS: Record<VaccineScheduleStatus, string> = {
  al_dia: 'Al día',
  proximo: 'Próximo a vencer',
  vencido: 'Vencido',
  faltante: 'Faltante',
};

/** Mensaje de WhatsApp con las vacunas/desparasitación pendientes del paciente. */
export function buildVaccineReminderMessage(
  patient: Patient,
  evaluation: VaccineScheduleEvaluation
): string {
  const pending = evaluation.rows.filter(
    (r) => r.status === 'vencido' || r.status === 'faltante' || r.status === 'proximo'
  );
  const petName = patient.name || 'tu mascota';
  if (pending.length === 0) {
    return (
      `Hola, te avisamos que ${petName} tiene su esquema de vacunación y desparasitación al día. ` +
      `¡Gracias por cuidarlo! Clínica Veterinaria Salud Animal, Tel. 55 7958 0706`
    );
  }
  const lines = pending
    .map(
      (r) =>
        `• ${r.name}: ${VACCINE_SCHEDULE_STATUS_LABELS[r.status]}` +
        (r.dueDate ? ` (toca el ${r.dueDate.split('-').reverse().join('/')})` : '')
    )
    .join('\n');
  return (
    `Hola, te recordamos las vacunas y desparasitación de ${petName}:\n${lines}\n\n` +
    `¿Quieres agendar una cita para ponerlo al día? Escríbenos por aquí o llámanos al 55 7958 0706.\n` +
    `Clínica Veterinaria Salud Animal`
  );
}
