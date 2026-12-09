import { describe, it, expect } from 'vitest';
import {
  getSurgeryStatusLabel,
  isValidSurgeryStatus,
  buildSurgeryStatusMessage,
  SURGERY_STATUS_LABELS,
} from './surgeryStatusService';
import type { Patient } from '../types';

function makePatient(name = 'Max'): Patient {
  return {
    id: 'patient-3',
    ownerId: 'owner-3',
    ownerName: 'María Torres',
    ownerPhone: '55 0000 0003',
    name,
    species: 'Canino',
    breed: 'Labrador',
    sex: 'Macho',
    birthDate: '2020-01-20',
    status: 'active',
  };
}

describe('surgeryStatusService', () => {
  it('tiene etiquetas en español para los cuatro estados', () => {
    expect(SURGERY_STATUS_LABELS.en_espera).toBe('En espera');
    expect(SURGERY_STATUS_LABELS.en_cirugia).toBe('En cirugía');
    expect(SURGERY_STATUS_LABELS.en_recuperacion).toBe('En recuperación');
    expect(SURGERY_STATUS_LABELS.alta).toBe('Alta');
  });

  it('isValidSurgeryStatus acepta solo los cuatro estados', () => {
    expect(isValidSurgeryStatus('en_cirugia')).toBe(true);
    expect(isValidSurgeryStatus('alta')).toBe(true);
    expect(isValidSurgeryStatus('operado')).toBe(false);
    expect(isValidSurgeryStatus(undefined)).toBe(false);
  });

  it('getSurgeryStatusLabel dice "Sin cirugía en curso" cuando no hay estado', () => {
    expect(getSurgeryStatusLabel(undefined)).toBe('Sin cirugía en curso');
    expect(getSurgeryStatusLabel('en_recuperacion')).toBe('En recuperación');
  });

  it('el mensaje de "En cirugía" avisa al tutor con el nombre de la mascota', () => {
    const msg = buildSurgeryStatusMessage(makePatient(), 'en_cirugia');
    expect(msg).toContain('Max');
    expect(msg).toContain('entró a cirugía');
    expect(msg).toContain('55 7958 0706');
  });

  it('el mensaje de "Alta" invita a recoger a la mascota', () => {
    const msg = buildSurgeryStatusMessage(makePatient('Luna'), 'alta');
    expect(msg).toContain('Luna');
    expect(msg).toContain('alta');
    expect(msg).toContain('venir por');
  });

  it('el mensaje de "En recuperación" tranquiliza al tutor', () => {
    const msg = buildSurgeryStatusMessage(makePatient(), 'en_recuperacion');
    expect(msg).toContain('salió de cirugía');
    expect(msg).toContain('recuperación');
  });
});
