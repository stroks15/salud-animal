import { Patient, Species } from '../types';

export function filterPatients(
  patients: Patient[],
  searchQuery: string,
  categoryFilter: string
): Patient[] {
  const query = searchQuery.toLowerCase().trim();

  return patients.filter((patient) => {
    // 1. Text Search Filter
    const matchesSearch =
      query === '' ||
      patient.name.toLowerCase().includes(query) ||
      patient.ownerName.toLowerCase().includes(query) ||
      patient.breed.toLowerCase().includes(query);

    if (!matchesSearch) return false;

    // 2. Category Filter
    if (categoryFilter === 'Todos') return true;

    if (categoryFilter === 'Con Alertas') {
      return Boolean(patient.alerts && patient.alerts.length > 0);
    }

    return patient.species === (categoryFilter as Species);
  });
}

export interface DatosAltaPaciente {
  name: string;
  birthDate?: string;
  weightKg?: number;
  /** Tutor elegido de la lista real (modo 'existing') o capturado (modo 'new'). */
  ownerName?: string;
  ownerPhone?: string;
  /** uuid del tutor existente que se reutiliza; vacío si el tutor es nuevo. */
  ownerId?: string;
  tutorMode?: 'existing' | 'new';
}

/**
 * Valida el alta de paciente sin inventar datos: el tutor es obligatorio
 * (elegido de los tutores reales o creado explícitamente en el alta), la
 * fecha de nacimiento debe ser la real (sin fecha por defecto) y el peso
 * y el teléfono, si se capturan, deben ser valores reales. Devuelve el
 * primer error en español, o null si el alta es válida.
 */
export function validarAltaPaciente(datos: DatosAltaPaciente): string | null {
  if (!datos.name?.trim()) {
    return 'Ingresa el nombre de la mascota.';
  }
  if (datos.tutorMode === 'existing') {
    if (!datos.ownerId?.trim() && !datos.ownerName?.trim()) {
      return 'Selecciona un tutor existente o crea uno nuevo en esta alta.';
    }
  } else if (!datos.ownerName?.trim()) {
    return 'El tutor es obligatorio: elige uno existente o captura el nombre del tutor nuevo.';
  }
  const fecha = datos.birthDate?.trim() || '';
  if (!fecha) {
    return 'Ingresa la fecha de nacimiento real de la mascota.';
  }
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  const fechaValida = coincidencia
    ? (() => {
        const anio = Number(coincidencia[1]);
        const mes = Number(coincidencia[2]);
        const dia = Number(coincidencia[3]);
        const construida = new Date(anio, mes - 1, dia);
        return (
          construida.getFullYear() === anio &&
          construida.getMonth() === mes - 1 &&
          construida.getDate() === dia
        );
      })()
    : false;
  if (!fechaValida) {
    return 'La fecha de nacimiento no es válida.';
  }
  const hoy = new Date();
  const hoyTexto = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  if (fecha > hoyTexto) {
    return 'La fecha de nacimiento no puede ser futura.';
  }
  if (datos.weightKg !== undefined && datos.weightKg !== null) {
    if (!Number.isFinite(datos.weightKg) || datos.weightKg <= 0) {
      return 'El peso inicial debe ser mayor que cero, o déjalo vacío si no se pesó.';
    }
  }
  const telefono = datos.ownerPhone?.trim() || '';
  if (telefono) {
    const digitos = telefono.replace(/\D/g, '');
    if (digitos.length < 10 || digitos.length > 15 || /0{7,}/.test(digitos)) {
      return 'Ingresa un teléfono real del tutor o déjalo vacío.';
    }
  }
  return null;
}

export function createNewPatientRecord(input: {
  name: string;
  species: Species;
  breed: string;
  sex: 'Macho' | 'Hembra' | 'Indeterminado';
  birthDate: string;
  ownerName: string;
  ownerPhone?: string;
  /**
   * uuid del tutor existente elegido en el alta: se reutiliza tal cual
   * para vincular al paciente a esa misma fila, sin crear un tutor
   * duplicado. Solo si viene vacío (tutor nuevo) se genera un id local
   * temporal que la base reemplaza por su uuid al guardar.
   */
  ownerId?: string;
  weightKg?: number;
  alerts?: string[];
  photoUrl?: string;
}): Patient {
  const currentDateLabel = new Date().toLocaleDateString('es-ES', { month: 'short', year: '2-digit' });
  const initialWeight = input.weightKg && input.weightKg > 0 ? input.weightKg : 0;

  return {
    id: 'patient-' + Date.now(),
    ownerId: input.ownerId?.trim() || 'owner-' + Date.now(),
    ownerName: input.ownerName.trim(),
    // Sin teléfono inventado: si no se capturó, queda vacío.
    ownerPhone: input.ownerPhone?.trim() || '',
    name: input.name.trim(),
    species: input.species,
    breed: input.breed.trim(),
    sex: input.sex,
    birthDate: input.birthDate,
    status: 'active',
    weightKg: initialWeight,
    alerts: input.alerts || [],
    photoUrl: input.photoUrl,
    weightHistory: initialWeight > 0 ? [{ date: currentDateLabel, weightKg: initialWeight }] : []
  };
}

export function calculateWeightTrend(weightHistory?: { date: string; weightKg: number }[]): {
  diff: number;
  direction: 'up' | 'down' | 'neutral';
  formatted: string;
} {
  if (!weightHistory || weightHistory.length < 2) {
    return { diff: 0, direction: 'neutral', formatted: 'Estable' };
  }

  const firstWeight = weightHistory[0].weightKg;
  const lastWeight = weightHistory[weightHistory.length - 1].weightKg;
  const diff = Math.round((lastWeight - firstWeight) * 10) / 10;

  if (diff > 0) {
    return { diff, direction: 'up', formatted: `+${diff.toFixed(1)} kg` };
  } else if (diff < 0) {
    return { diff: Math.abs(diff), direction: 'down', formatted: `${diff.toFixed(1)} kg` };
  } else {
    return { diff: 0, direction: 'neutral', formatted: 'Estable' };
  }
}

export function formatAttachmentFileList(files: (File | string)[]): string[] {
  if (!Array.isArray(files)) return [];
  return files.map(f => typeof f === 'string' ? f : f.name).filter(Boolean);
}

export function updatePatientRecord(
  patients: Patient[],
  patientId: string,
  updates: Partial<Patient>
): Patient[] {
  const currentDateLabel = new Date().toLocaleDateString('es-ES', { month: 'short', year: '2-digit' });

  return patients.map(p => {
    if (p.id !== patientId) return p;

    const newWeight = updates.weightKg !== undefined ? Number(updates.weightKg) : p.weightKg;
    let updatedHistory = p.weightHistory ? [...p.weightHistory] : [];

    if (newWeight !== undefined && newWeight > 0 && newWeight !== p.weightKg) {
      updatedHistory.push({ date: currentDateLabel, weightKg: newWeight });
    }

    return {
      ...p,
      ...updates,
      weightKg: newWeight,
      weightHistory: updatedHistory
    };
  });
}

export function shouldAutoTriggerPdfOnSave(
  generatePdfFlag?: boolean, 
  prescriptionText?: string
): boolean {
  if (!generatePdfFlag) return false;
  return Boolean(prescriptionText && prescriptionText.trim().length > 0);
}

export interface RecetaAtencionRapida {
  /** True solo si se pidió receta y hay indicaciones capturadas. */
  generarPdf: boolean;
  /** Observaciones/síntomas/diagnóstico preliminar tal como se capturaron. */
  sintomas?: string;
  /** Indicaciones de la receta; undefined si no se pidió o quedó vacía. */
  prescriptionText?: string;
}

/**
 * Prepara la receta de «Registrar atención rápida»: al guardar con
 * «Generar receta» activo e indicaciones capturadas, el PDF oficial se
 * genera solo. Lo no capturado queda undefined (en blanco en el PDF),
 * nunca se inventa un dato.
 */
export function prepararRecetaAtencionRapida(datos: {
  mostrarReceta: boolean;
  observaciones: string;
  indicaciones: string;
}): RecetaAtencionRapida {
  const sintomas = datos.observaciones.trim() || undefined;
  const prescriptionText = datos.mostrarReceta
    ? datos.indicaciones.trim() || undefined
    : undefined;
  return {
    generarPdf: shouldAutoTriggerPdfOnSave(datos.mostrarReceta, datos.indicaciones),
    sintomas,
    prescriptionText,
  };
}

export function formatConsultationPdfTitle(
  patientName: string, 
  documentType: string = 'Receta'
): string {
  const sanitizedName = (patientName || 'Paciente').replace(/\s+/g, '_');
  const sanitizedType = (documentType || 'Documento').replace(/\s+/g, '_');
  return `Receta_${sanitizedType}_${sanitizedName}.pdf`;
}

import { ClinicalNote } from '../types';

export function updateClinicalNoteRecord(
  notes: ClinicalNote[],
  noteId: string,
  updates: { notes?: string; vetName?: string; prescription?: string }
): ClinicalNote[] {
  return notes.map(n => {
    if (n.id !== noteId) return n;
    return {
      ...n,
      notes: updates.notes !== undefined ? updates.notes : n.notes,
      vetName: updates.vetName !== undefined ? updates.vetName : n.vetName,
      prescription: updates.prescription !== undefined ? updates.prescription : n.prescription
    };
  });
}

export function deleteClinicalNoteRecord(
  notes: ClinicalNote[],
  noteId: string
): ClinicalNote[] {
  return notes.filter(n => n.id !== noteId);
}

export function prepareConsultationPrescriptionText(
  notes: string,
  prescriptionText?: string
): string {
  if (prescriptionText && prescriptionText.trim().length > 0) {
    return prescriptionText.trim();
  }
  return notes.trim() || 'Consulta médica registrada.';
}

export function toggleAlertItem(alerts: string[], item: string): string[] {
  const trimmed = item.trim();
  if (!trimmed) return alerts;
  if (alerts.includes(trimmed)) {
    return alerts.filter(a => a !== trimmed);
  }
  return [...alerts, trimmed];
}

export function formatPatientOptionLabel(patient: Patient, variant: 'full' | 'short' | 'agenda' = 'full'): string {
  if (!patient) return '';
  if (variant === 'short') {
    return `${patient.name} (${patient.species} - ${patient.ownerName})`;
  }
  if (variant === 'agenda') {
    return `${patient.name} (${patient.species} - Dueño: ${patient.ownerName})`;
  }
  return `${patient.name} (${patient.species}${patient.breed ? ` - ${patient.breed}` : ''} | Tutor: ${patient.ownerName})`;
}

export function getRecentOrFilteredPatients(
  patients: Patient[],
  searchQuery: string,
  activePatientId?: string,
  limit: number = 15
): Patient[] {
  const query = (searchQuery || '').toLowerCase().trim();

  if (!query) {
    const top = patients.slice(0, limit);
    if (activePatientId && !top.some(p => p.id === activePatientId)) {
      const activeP = patients.find(p => p.id === activePatientId);
      if (activeP) {
        return [activeP, ...top.slice(0, limit - 1)];
      }
    }
    return top;
  }

  return patients.filter((patient) => {
    return (
      patient.name.toLowerCase().includes(query) ||
      patient.ownerName.toLowerCase().includes(query) ||
      patient.breed.toLowerCase().includes(query) ||
      patient.species.toLowerCase().includes(query)
    );
  });
}



