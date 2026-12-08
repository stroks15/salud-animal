import { describe, it, expect } from 'vitest';
import {
  importedOwners,
  importedPatients,
  importedClinicalNotes,
  importedVaccineCatalog,
  importedVaccineDoses
} from './importedVeterinaryData';
import { initialPatients, initialOwners, initialClinicalNotes, initialVaccineCatalog, initialVaccineDoses } from './mockData';
import { getUniqueTutores } from '../domain/services/tutorService';

// Datos demo FICTICIOS de Salud Animal (ver importedVeterinaryData.ts).
// Los datos reales de la clínica anterior no se publican.
describe('Datos demo de Salud Animal', () => {
  it('carga 6 tutores demo', () => {
    expect(importedOwners.length).toBe(6);
    expect(initialOwners.length).toBe(6);

    const firstOwner = importedOwners[0];
    expect(firstOwner.id).toBe('owner-1');
    expect(firstOwner.name).toBe('Ana García');
    expect(firstOwner.phone).toBe('55 0000 0001');
  });

  it('carga 7 pacientes demo con sus atributos', () => {
    expect(importedPatients.length).toBe(7);
    expect(initialPatients.length).toBe(7);

    const rocky = importedPatients[0];
    expect(rocky.id).toBe('patient-1');
    expect(rocky.name).toBe('Rocky');
    expect(rocky.species).toBe('Canino');
    expect(rocky.breed).toBe('Pug');
    expect(rocky.sex).toBe('Macho');
    expect(rocky.ownerName).toBe('Ana García');
    expect(rocky.alerts).toContain('Esterilizado');
    expect(rocky.weightKg).toBeGreaterThan(0);
  });

  it('maneja pacientes sin tutor asignado sin romperse', () => {
    const orphanPatients = importedPatients.filter(p => p.ownerId === 'owner-0');
    expect(orphanPatients.length).toBe(1);
    orphanPatients.forEach(p => {
      expect(p.ownerName).toBe('Sin tutor asignado');
    });
  });

  it('carga 4 notas clínicas demo', () => {
    expect(importedClinicalNotes.length).toBe(4);
    expect(initialClinicalNotes.length).toBe(4);

    const firstNote = importedClinicalNotes[0];
    expect(firstNote.id).toBe('note-1');
    expect(firstNote.patientId).toBe('patient-1');
    expect(firstNote.notes).toContain('DIAGNÓSTICO: CONTROL');
  });

  it('carga 19 vacunas del catálogo y 6 dosis', () => {
    expect(importedVaccineCatalog.length).toBe(19);
    expect(initialVaccineCatalog.length).toBe(19);

    expect(importedVaccineDoses.length).toBe(6);
    expect(initialVaccineDoses.length).toBe(6);

    const firstDose = importedVaccineDoses[0];
    expect(firstDose.id).toBe('dose-1');
    expect(firstDose.patientId).toBe('patient-1');
    expect(firstDose.vaccineName).toBe('ANTIRRÁBICA');
    expect(firstDose.batch).toBe('DEMO-001');
  });

  it('permite que tutorService agrupe pacientes por tutor', () => {
    const tutores = getUniqueTutores(importedPatients);
    expect(tutores.length).toBeGreaterThan(5);
    const anaTutor = tutores.find(t => t.ownerName === 'Ana García');
    expect(anaTutor).toBeDefined();
    expect(anaTutor?.pets.length).toBeGreaterThanOrEqual(1);
  });
});
