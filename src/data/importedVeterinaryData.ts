// Datos de demostración de Salud Animal (Nezahualcóyotl).
// Son FICTICIOS: nombres, teléfonos y domicilios inventados para probar la
// app. Los datos reales de la clínica anterior (620 tutores, 766 pacientes)
// NO se publican: contienen datos personales de terceros y quedaron fuera
// del repositorio (ver README.md).
import { Owner, Patient, ClinicalNote, VaccineCatalogItem, VaccineDosis } from '../domain/types';

export const importedVaccineCatalog: VaccineCatalogItem[] = [
  { id: 'vac-1', name: 'SÉXTUPLE CANINA', frequencyDays: 365 },
  { id: 'vac-2', name: 'ANTIRRÁBICA', frequencyDays: 365 },
  { id: 'vac-3', name: 'QUÍNTUPLE CANINA', frequencyDays: 365 },
  { id: 'vac-4', name: 'TRIPLE FELINA', frequencyDays: 365 },
  { id: 'vac-5', name: 'TOS DE LAS PERRERAS / KC', frequencyDays: 365 },
  { id: 'vac-6', name: 'LEUCEMIA FELINA', frequencyDays: 365 },
  { id: 'vac-7', name: 'PUPPY DP / PRIMOVACUNACIÓN', frequencyDays: 30 },
  { id: 'vac-8', name: 'GIARDIA CANINA', frequencyDays: 365 },
  { id: 'vac-9', name: 'ANTIPARASITARIA INTERNA', frequencyDays: 90 },
  { id: 'vac-10', name: 'ANTIPARASITARIA EXTERNA (Pipeta / Comprimido)', frequencyDays: 30 },
  { id: 'vac-11', name: 'CORONAVIRUS CANINO', frequencyDays: 365 },
  { id: 'vac-12', name: 'LEPTOSPIROSIS REFUERZO', frequencyDays: 365 },
  { id: 'vac-13', name: 'MOQUILLO-SARAMPION', frequencyDays: 365 },
  { id: 'vac-14', name: 'MOQUILLO-HEPATITIS', frequencyDays: 365 },
  { id: 'vac-15', name: 'PARVOVIRUS', frequencyDays: 365 },
  { id: 'vac-16', name: 'PANLEUCOPENIA', frequencyDays: 365 },
  { id: 'vac-17', name: 'ANTITETÁNICA', frequencyDays: 365 },
  { id: 'vac-18', name: 'ANTICONCEPTIVA', frequencyDays: 365 },
  { id: 'vac-19', name: 'COMPLEJO RESPIRATORIO', frequencyDays: 365 }
];

export const importedOwners: Owner[] = [
  { id: 'owner-1', name: 'Ana García', phone: '55 0000 0001', address: 'Calle Ejemplo 100, Col. México, Nezahualcóyotl' },
  { id: 'owner-2', name: 'Luis Hernández', phone: '55 0000 0002', address: 'Calle Ejemplo 200, Col. México, Nezahualcóyotl' },
  { id: 'owner-3', name: 'María Torres', phone: '55 0000 0003', address: 'Calle Ejemplo 300, Col. México, Nezahualcóyotl' },
  { id: 'owner-4', name: 'Jorge Ramírez', phone: '55 0000 0004', address: 'Calle Ejemplo 400, Col. México, Nezahualcóyotl' },
  { id: 'owner-5', name: 'Carmen López', phone: '55 0000 0005', address: 'Calle Ejemplo 500, Col. México, Nezahualcóyotl' },
  { id: 'owner-6', name: 'Pedro Sánchez', phone: '55 0000 0006', address: 'Calle Ejemplo 600, Col. México, Nezahualcóyotl' }
];

export const importedPatients: Patient[] = [
  {
    id: 'patient-1', ownerId: 'owner-1', ownerName: 'Ana García', ownerPhone: '55 0000 0001',
    name: 'Rocky', species: 'Canino', breed: 'Pug', sex: 'Macho', birthDate: '2021-03-10',
    status: 'active', weightKg: 9.5, alerts: ['Esterilizado'],
    weightHistory: [{ date: '2021-03-10', weightKg: 9.5 }],
    requiredVaccines: [],
    address: 'Calle Ejemplo 100, Col. México, Nezahualcóyotl'
  },
  {
    id: 'patient-2', ownerId: 'owner-2', ownerName: 'Luis Hernández', ownerPhone: '55 0000 0002',
    name: 'Luna', species: 'Felino', breed: 'Siamés', sex: 'Hembra', birthDate: '2022-06-15',
    status: 'active', weightKg: 4.2, alerts: [],
    weightHistory: [{ date: '2022-06-15', weightKg: 4.2 }],
    requiredVaccines: [],
    address: 'Calle Ejemplo 200, Col. México, Nezahualcóyotl'
  },
  {
    id: 'patient-3', ownerId: 'owner-3', ownerName: 'María Torres', ownerPhone: '55 0000 0003',
    name: 'Max', species: 'Canino', breed: 'Labrador', sex: 'Macho', birthDate: '2020-01-20',
    status: 'active', weightKg: 28, alerts: ['Esterilizado'],
    weightHistory: [{ date: '2020-01-20', weightKg: 28 }],
    requiredVaccines: [],
    address: 'Calle Ejemplo 300, Col. México, Nezahualcóyotl'
  },
  {
    id: 'patient-4', ownerId: 'owner-4', ownerName: 'Jorge Ramírez', ownerPhone: '55 0000 0004',
    name: 'Mishi', species: 'Felino', breed: 'Mestizo', sex: 'Hembra', birthDate: '2023-02-05',
    status: 'active', weightKg: 3.8, alerts: [],
    weightHistory: [{ date: '2023-02-05', weightKg: 3.8 }],
    requiredVaccines: [],
    address: 'Calle Ejemplo 400, Col. México, Nezahualcóyotl'
  },
  {
    id: 'patient-5', ownerId: 'owner-5', ownerName: 'Carmen López', ownerPhone: '55 0000 0005',
    name: 'Toby', species: 'Canino', breed: 'Chihuahua', sex: 'Macho', birthDate: '2024-05-12',
    status: 'active', weightKg: 2.5, alerts: [],
    weightHistory: [{ date: '2024-05-12', weightKg: 2.5 }],
    requiredVaccines: [],
    address: 'Calle Ejemplo 500, Col. México, Nezahualcóyotl'
  },
  {
    id: 'patient-6', ownerId: 'owner-6', ownerName: 'Pedro Sánchez', ownerPhone: '55 0000 0006',
    name: 'Coco', species: 'Canino', breed: 'Schnauzer', sex: 'Hembra', birthDate: '2019-11-30',
    status: 'active', weightKg: 8, alerts: ['Esterilizada'],
    weightHistory: [{ date: '2019-11-30', weightKg: 8 }],
    requiredVaccines: [],
    address: 'Calle Ejemplo 600, Col. México, Nezahualcóyotl'
  },
  {
    id: 'patient-7', ownerId: 'owner-0', ownerName: 'Sin tutor asignado', ownerPhone: '',
    name: 'Firulais', species: 'Canino', breed: 'Mestizo', sex: 'Macho', birthDate: '2022-01-01',
    status: 'active', weightKg: 12, alerts: [],
    weightHistory: [],
    requiredVaccines: [],
    address: ''
  }
];

export const importedClinicalNotes: ClinicalNote[] = [
  {
    id: 'note-1', patientId: 'patient-1', date: '2026-11-20T00:00:00Z', vetName: 'Veterinario',
    notes: 'DIAGNÓSTICO: CONTROL\n\nRocky se encuentra bien, sin tos ni secreciones. Se revisó peso y se mantiene en 9.5 kg.\n\nTemperatura: 38.5°C'
  },
  {
    id: 'note-2', patientId: 'patient-3', date: '2026-12-02T00:00:00Z', vetName: 'Veterinario',
    notes: 'DIAGNÓSTICO: CONSULTA GENERAL\n\nMax acudió por revisión anual. Buen estado general, se recomienda continuar con ejercicio diario.\n\nTemperatura: 38.7°C'
  },
  {
    id: 'note-3', patientId: 'patient-2', date: '2026-12-03T00:00:00Z', vetName: 'Veterinario',
    notes: 'DIAGNÓSTICO: ESTERILIZACIÓN\n\nLuna fue esterilizada sin complicaciones. Se indicó reposo y revisión en 10 días.\n\nTemperatura: 38.4°C'
  },
  {
    id: 'note-4', patientId: 'patient-5', date: '2026-11-18T00:00:00Z', vetName: 'Veterinario',
    notes: 'DIAGNÓSTICO: CONTROL\n\nToby, revisión general y baño. Sin hallazgos relevantes.\n\nTemperatura: 38.6°C'
  }
];

export const importedVaccineDoses: VaccineDosis[] = [
  {
    id: 'dose-1', patientId: 'patient-1', vaccineId: 'vac-2', vaccineName: 'ANTIRRÁBICA',
    applicationDate: '2026-11-20', expirationDate: '2027-11-20', vetName: 'Veterinario', status: 'ok', batch: 'DEMO-001'
  },
  {
    id: 'dose-2', patientId: 'patient-2', vaccineId: 'vac-4', vaccineName: 'TRIPLE FELINA',
    applicationDate: '2026-10-05', expirationDate: '2027-10-05', vetName: 'Veterinario', status: 'ok', batch: 'DEMO-002'
  },
  {
    id: 'dose-3', patientId: 'patient-3', vaccineId: 'vac-1', vaccineName: 'SÉXTUPLE CANINA',
    applicationDate: '2026-12-02', expirationDate: '2027-12-02', vetName: 'Veterinario', status: 'ok', batch: 'DEMO-003'
  },
  {
    id: 'dose-4', patientId: 'patient-4', vaccineId: 'vac-4', vaccineName: 'TRIPLE FELINA',
    applicationDate: '2026-09-12', expirationDate: '2027-09-12', vetName: 'Veterinario', status: 'ok', batch: 'DEMO-004'
  },
  {
    id: 'dose-5', patientId: 'patient-5', vaccineId: 'vac-7', vaccineName: 'PUPPY DP / PRIMOVACUNACIÓN',
    applicationDate: '2026-11-18', expirationDate: '2026-12-18', vetName: 'Veterinario', status: 'due_soon', batch: 'DEMO-005'
  },
  {
    id: 'dose-6', patientId: 'patient-6', vaccineId: 'vac-2', vaccineName: 'ANTIRRÁBICA',
    applicationDate: '2026-08-30', expirationDate: '2027-08-30', vetName: 'Veterinario', status: 'ok', batch: 'DEMO-006'
  }
];
