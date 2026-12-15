import { describe, it, expect } from 'vitest';
import {
  evaluatePatientVaccineSchedule,
  getBreedNote,
  getVaccineScheduleFor,
  buildVaccineReminderMessage,
  componentesDeVacuna,
  vacunaCubreComponente,
  normalizarNombreVacuna,
} from './vaccineScheduleService';
import type { Patient, VaccineDosis } from '../types';

function makePatient(overrides: Partial<Patient> = {}): Patient {
  return {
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
    ...overrides,
  };
}

function makeDose(overrides: Partial<VaccineDosis> = {}): VaccineDosis {
  return {
    id: 'dosis-1',
    patientId: 'patient-1',
    vaccineId: 'vac-1',
    vaccineName: 'Rabia',
    applicationDate: '2026-01-10',
    expirationDate: '2027-01-10',
    vetName: 'Veterinaria',
    status: 'ok',
    ...overrides,
  };
}

describe('vaccineScheduleService', () => {
  describe('getVaccineScheduleFor', () => {
    it('perro tiene Parvovirus, Moquillo, Hepatitis, Leptospira y Rabia', () => {
      const names = getVaccineScheduleFor('Canino').map((s) => s.name);
      expect(names).toContain('Parvovirus');
      expect(names).toContain('Moquillo');
      expect(names).toContain('Rabia');
    });

    it('gato tiene Triple felina y Rabia', () => {
      const names = getVaccineScheduleFor('Felino').map((s) => s.name);
      expect(names).toContain('Triple felina');
      expect(names).toContain('Rabia');
    });

    it('especie desconocida no tiene esquema', () => {
      expect(getVaccineScheduleFor('Ave')).toEqual([]);
    });
  });

  describe('getBreedNote', () => {
    it('Pug (braquicefálico) advierte riesgo anestésico', () => {
      const note = getBreedNote('Canino', 'Pug');
      expect(note).toContain('braquicefálica');
      expect(note).toContain('anestesia');
    });

    it('Collie advierte sensibilidad MDR1 a ivermectina', () => {
      const note = getBreedNote('Canino', 'Collie');
      expect(note).toContain('MDR1');
      expect(note).toContain('ivermectina');
    });

    it('Labrador no tiene nota de raza', () => {
      expect(getBreedNote('Canino', 'Labrador')).toBeUndefined();
    });
  });

  describe('evaluatePatientVaccineSchedule', () => {
    const today = '2026-12-08';

    it('perro adulto sin dosis: todo vencido o faltante, con desparasitación', () => {
      const result = evaluatePatientVaccineSchedule(makePatient(), [], today);
      expect(result.vencidos + result.faltantes).toBe(result.rows.length);
      expect(result.rows.some((r) => r.name === 'Rabia')).toBe(true);
      expect(result.rows.some((r) => r.name === 'Desparasitación interna')).toBe(true);
      expect(result.breedNote).toContain('braquicefálica');
    });

    it('dosis reciente de Rabia la deja al día', () => {
      const doses = [makeDose({ applicationDate: '2026-11-01', expirationDate: '2027-11-01' })];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      const rabia = result.rows.find((r) => r.name === 'Rabia');
      expect(rabia?.status).toBe('al_dia');
      expect(rabia?.lastAppliedDate).toBe('2026-11-01');
    });

    it('dosis por vencer en menos de 30 días queda "próximo"', () => {
      const doses = [makeDose({ applicationDate: '2025-12-20', expirationDate: '2026-12-20' })];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      const rabia = result.rows.find((r) => r.name === 'Rabia');
      expect(rabia?.status).toBe('proximo');
    });

    it('dosis vencida hace más de un año queda "vencido"', () => {
      const doses = [makeDose({ applicationDate: '2025-01-10', expirationDate: '2026-01-10' })];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      const rabia = result.rows.find((r) => r.name === 'Rabia');
      expect(rabia?.status).toBe('vencido');
    });

    it('gato con Triple felina al día y desparasitación al día', () => {
      const cat = makePatient({
        id: 'patient-2',
        name: 'Luna',
        species: 'Felino',
        breed: 'Siamés',
        birthDate: '2022-06-15',
      });
      const doses = [
        makeDose({ patientId: 'patient-2', vaccineName: 'Triple felina', applicationDate: '2026-06-01', expirationDate: '2027-06-01' }),
        makeDose({ id: 'dosis-2', patientId: 'patient-2', vaccineName: 'Desparasitación interna', applicationDate: '2026-11-01', expirationDate: '2027-02-01' }),
      ];
      const result = evaluatePatientVaccineSchedule(cat, doses, today);
      expect(result.rows.find((r) => r.name === 'Triple felina')?.status).toBe('al_dia');
      expect(result.rows.find((r) => r.name === 'Desparasitación interna')?.status).toBe('al_dia');
    });

    it('el mensaje de recordatorio lista lo pendiente en español', () => {
      const result = evaluatePatientVaccineSchedule(makePatient(), [], today);
      const msg = buildVaccineReminderMessage(makePatient(), result);
      expect(msg).toContain('Rocky');
      expect(msg).toContain('Rabia');
      expect(msg).toContain('Vencido');
    });

    it('SÉXTUPLE CANINA + ANTIRRÁBICA recientes dejan al día Parvo/Moquillo/Hepatitis/Leptospira/Rabia', () => {
      const doses = [
        makeDose({ id: 'd1', vaccineName: 'SÉXTUPLE CANINA', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd2', vaccineName: 'ANTIRRÁBICA', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd3', vaccineName: 'Desparasitación interna', applicationDate: '2026-11-15', expirationDate: '2027-02-15' }),
      ];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      for (const nombre of ['Parvovirus', 'Moquillo', 'Hepatitis', 'Leptospira', 'Rabia']) {
        const fila = result.rows.find((r) => r.name === nombre);
        expect(fila?.status, nombre).toBe('al_dia');
        expect(fila?.lastAppliedDate, nombre).toBe('2026-11-01');
      }
      // Bordetella es opcional y la séxtuple no la cubre: sigue sin dosis.
      expect(result.rows.find((r) => r.name === 'Bordetella')?.lastAppliedDate).toBeUndefined();
    });

    it('QUÍNTUPLE CANINA cubre Parvo/Moquillo/Hepatitis pero NO Leptospira ni Rabia', () => {
      const doses = [
        makeDose({ id: 'd1', vaccineName: 'QUÍNTUPLE CANINA', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
      ];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      for (const nombre of ['Parvovirus', 'Moquillo', 'Hepatitis']) {
        expect(result.rows.find((r) => r.name === nombre)?.status, nombre).toBe('al_dia');
      }
      expect(result.rows.find((r) => r.name === 'Leptospira')?.lastAppliedDate).toBeUndefined();
      expect(result.rows.find((r) => r.name === 'Rabia')?.lastAppliedDate).toBeUndefined();
    });

    it('alias sin acentos ni mayúsculas: «sextuple» y «antirrabica» también cuentan', () => {
      const doses = [
        makeDose({ id: 'd1', vaccineName: 'sextuple canina', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd2', vaccineName: 'Antirrabica', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
      ];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      expect(result.rows.find((r) => r.name === 'Parvovirus')?.status).toBe('al_dia');
      expect(result.rows.find((r) => r.name === 'Rabia')?.status).toBe('al_dia');
    });

    it('séxtuple vencida hace más de un año deja sus componentes vencidos, no faltantes', () => {
      const doses = [
        makeDose({ id: 'd1', vaccineName: 'SÉXTUPLE CANINA', applicationDate: '2025-01-10', expirationDate: '2026-01-10' }),
      ];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      for (const nombre of ['Parvovirus', 'Moquillo', 'Hepatitis', 'Leptospira']) {
        expect(result.rows.find((r) => r.name === nombre)?.status, nombre).toBe('vencido');
      }
    });

    it('sin pendientes, el mensaje dice que está al día', () => {
      const doses = [
        makeDose({ applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd2', vaccineName: 'Parvovirus', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd3', vaccineName: 'Moquillo', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd4', vaccineName: 'Hepatitis', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd5', vaccineName: 'Leptospira', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd6', vaccineName: 'Bordetella', applicationDate: '2026-11-01', expirationDate: '2027-11-01' }),
        makeDose({ id: 'd7', vaccineName: 'Desparasitación interna', applicationDate: '2026-11-15', expirationDate: '2027-02-15' }),
      ];
      const result = evaluatePatientVaccineSchedule(makePatient(), doses, today);
      const msg = buildVaccineReminderMessage(makePatient(), result);
      expect(msg).toContain('al día');
      expect(result.vencidos).toBe(0);
      expect(result.faltantes).toBe(0);
    });
  });
});

describe('alias de vacunas del catálogo real', () => {
  it('normalizarNombreVacuna quita acentos, mayúsculas y espacios extra', () => {
    expect(normalizarNombreVacuna('  SÉXTUPLE   CANINA ')).toBe('sextuple canina');
    expect(normalizarNombreVacuna('ANTIRRÁBICA')).toBe('antirrabica');
    expect(normalizarNombreVacuna(undefined)).toBe('');
  });

  it('componentesDeVacuna mapea séxtuple/quíntuple/antirrábica', () => {
    expect(componentesDeVacuna('SÉXTUPLE CANINA')).toEqual([
      'Parvovirus',
      'Moquillo',
      'Hepatitis',
      'Leptospira',
    ]);
    expect(componentesDeVacuna('QUÍNTUPLE CANINA')).toEqual([
      'Parvovirus',
      'Moquillo',
      'Hepatitis',
    ]);
    expect(componentesDeVacuna('ANTIRRÁBICA')).toEqual(['Rabia']);
    expect(componentesDeVacuna('Triple felina')).toEqual([]);
    expect(componentesDeVacuna('')).toEqual([]);
  });

  it('vacunaCubreComponente acepta alias y coincidencia directa', () => {
    expect(vacunaCubreComponente('SÉXTUPLE CANINA', 'Leptospira')).toBe(true);
    expect(vacunaCubreComponente('QUÍNTUPLE CANINA', 'Leptospira')).toBe(false);
    expect(vacunaCubreComponente('ANTIRRÁBICA', 'Rabia')).toBe(true);
    expect(vacunaCubreComponente('Rabia', 'Rabia')).toBe(true);
    expect(vacunaCubreComponente('SÉXTUPLE CANINA', 'Bordetella')).toBe(false);
    expect(vacunaCubreComponente('Desparasitación interna', 'desparasit')).toBe(true);
    expect(vacunaCubreComponente(undefined, 'Rabia')).toBe(false);
  });
});
