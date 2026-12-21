// ============================================================================
// Asistente Veterinario Virtual (Copiloto) y autocompletado de medicamentos.
// Adaptación React (TypeScript) del módulo vanilla consulta-mejoras.js
// del Prompt Maestro. MISMA base de conocimiento local, MISMO contrato.
//
// - Sin costo: todo se calcula en el navegador, sin API ni LLM.
// - Las dosis son ESTIMADAS y conservadoras; el veterinario ajusta.
// - AVISO SIEMPRE VISIBLE: las sugerencias requieren validación del
//   médico veterinario (el panel lo muestra en todo momento).
// - El LLM opcional por Edge Function queda pendiente de Edgar
//   (proveedor y presupuesto mensual).
// ============================================================================

export const AVISO_COPILOTO =
  'Las sugerencias del copiloto son una ayuda, no un diagnóstico. ' +
  'El médico veterinario debe validar cada sugerencia antes de aplicarla.';

export interface CopilotoTratamiento {
  principioActivo: string;
  /** Dosis en mg/kg [mín, máx]; null cuando no aplica (p. ej. fluidoterapia). */
  dosisMgKg: [number, number] | null;
  /** Dosis fija en mg totales [mín, máx]; alternativa a dosisMgKg. */
  dosisFijaMg?: [number, number];
  cadaHoras: number | null;
  via: string;
  notas: string;
}

export interface CopilotoDiferencial {
  id: string;
  nombre: string;
  especie: Array<'perro' | 'gato'>;
  base: number;
  edad?: Array<'cachorro' | 'senior'>;
  signos: string[];
  tratamiento: CopilotoTratamiento[];
}

export interface CopilotoEntrada {
  paciente: {
    especie: string;
    raza?: string;
    edadAnios?: number;
    edadTexto?: string;
    pesoKg?: number;
  };
  sintomas: string;
  motivo?: string;
  diagnosticoPrevio?: string;
  estudios?: {
    hemograma?: Record<string, number | string>;
    quimica?: Record<string, number | string>;
    rayosX?: string;
  };
}

export interface CopilotoDiferencialPuntuado {
  id: string;
  nombre: string;
  probabilidad: number;
  porQue: string[];
  apoyan: string[];
  descartan: string[];
  tratamiento: CopilotoTratamiento[];
}

export interface CopilotoInterpretacion {
  prueba: string;
  valor: string | number;
  estado: 'bajo' | 'normal' | 'alto';
  nota: string;
}

export interface CopilotoResultado {
  fuente: 'local';
  advertencia: string;
  diferenciales: CopilotoDiferencialPuntuado[];
  interpretacionEstudios: CopilotoInterpretacion[];
  terapeutica: Array<{
    principioActivo: string;
    dosisEstimada: string;
    frecuencia: string;
    via: string;
    notas: string;
    diferencial: string;
  }>;
}

// Base de conocimiento local: 18 presentaciones frecuentes de perro y gato.
export const BASE_CONOCIMIENTO_COPILOTO: CopilotoDiferencial[] = [
  { id: 'gastroenteritis', nombre: 'Gastroenteritis aguda', especie: ['perro', 'gato'], base: 22,
    signos: ['vomito', 'diarrea', 'nausea', 'inapetencia', 'dolor abdominal', 'deshidratacion', 'no come'],
    tratamiento: [
      { principioActivo: 'Maropitant', dosisMgKg: [1, 1], cadaHoras: 24, via: 'oral', notas: 'Antiemético. No usar si hay obstrucción sospechada.' },
      { principioActivo: 'Omeprazol', dosisMgKg: [0.5, 1], cadaHoras: 24, via: 'oral', notas: 'Protector gástrico.' },
      { principioActivo: 'Metronidazol', dosisMgKg: [10, 15], cadaHoras: 12, via: 'oral', notas: 'Si hay diarrea con sospecha bacteriana o protozoaria.' }
    ] },
  { id: 'parvovirus', nombre: 'Parvovirus canino (sospecha)', especie: ['perro'], base: 12, edad: ['cachorro'],
    signos: ['vomito', 'diarrea con sangre', 'diarrea sanguinolenta', 'sangre en heces', 'letargo', 'fiebre', 'inapetencia'],
    tratamiento: [
      { principioActivo: 'Maropitant', dosisMgKg: [1, 1], cadaHoras: 24, via: 'oral', notas: 'Antiemético de soporte.' },
      { principioActivo: 'Amoxicilina + ácido clavulánico', dosisMgKg: [12.5, 25], cadaHoras: 12, via: 'oral', notas: 'Cobertura antibiótica de soporte. Confirmar con prueba rápida de parvovirus.' },
      { principioActivo: 'Fluidoterapia IV', dosisMgKg: null, cadaHoras: null, via: 'IV', notas: 'Pilar del tratamiento. Requiere hospitalización.' }
    ] },
  { id: 'obstruccion', nombre: 'Obstrucción intestinal / cuerpo extraño (sospecha)', especie: ['perro', 'gato'], base: 10,
    signos: ['vomito persistente', 'vomito', 'no defeca', 'dolor abdominal', 'inapetencia', 'distension abdominal'],
    tratamiento: [
      { principioActivo: 'Valoración quirúrgica / endoscopia', dosisMgKg: null, cadaHoras: null, via: '', notas: 'Urgencia: confirmar con rayos X. No dar antieméticos hasta descartar obstrucción.' }
    ] },
  { id: 'enfermedad-renal', nombre: 'Enfermedad renal crónica', especie: ['perro', 'gato'], base: 12, edad: ['senior'],
    signos: ['vomito', 'perdida de peso', 'aumento de sed', 'orina mucho', 'poliuria', 'polidipsia', 'inapetencia', 'letargo', 'mal aliento'],
    tratamiento: [
      { principioActivo: 'Benazepril', dosisMgKg: [0.25, 0.5], cadaHoras: 24, via: 'oral', notas: 'Perro. En gato valorar con el veterinario.' },
      { principioActivo: 'Fluidoterapia subcutánea', dosisMgKg: null, cadaHoras: null, via: 'SC', notas: 'Soporte habitual. Confirmar estadio con creatinina, BUN y SDMA.' }
    ] },
  { id: 'infeccion-urinaria', nombre: 'Infección de vías urinarias', especie: ['perro', 'gato'], base: 14,
    signos: ['orina con sangre', 'orina frecuente', 'esfuerzo al orinar', 'dolor al orinar', 'hematuria', 'disuria'],
    tratamiento: [
      { principioActivo: 'Amoxicilina + ácido clavulánico', dosisMgKg: [12.5, 25], cadaHoras: 12, via: 'oral', notas: 'Primera línea habitual. Idealmente con urocultivo.' },
      { principioActivo: 'Enrofloxacino', dosisMgKg: [5, 10], cadaHoras: 24, via: 'oral', notas: 'Alternativa. No usar en cachorros en crecimiento.' }
    ] },
  { id: 'pioderma', nombre: 'Pioderma (infección de piel)', especie: ['perro'], base: 16,
    signos: ['picazon', 'prurito', 'enrojecimiento', 'granos', 'costras', 'mal olor piel', 'pus en piel'],
    tratamiento: [
      { principioActivo: 'Cefalexina', dosisMgKg: [15, 30], cadaHoras: 12, via: 'oral', notas: 'Primera línea habitual en pioderma canino.' },
      { principioActivo: 'Amoxicilina + ácido clavulánico', dosisMgKg: [12.5, 25], cadaHoras: 12, via: 'oral', notas: 'Alternativa.' }
    ] },
  { id: 'otitis', nombre: 'Otitis externa', especie: ['perro', 'gato'], base: 16,
    signos: ['sacude la cabeza', 'se rasca la oreja', 'oreja roja', 'secrecion oreja', 'mal olor oreja', 'dolor oreja'],
    tratamiento: [
      { principioActivo: 'Limpieza ótica + tratamiento tópico', dosisMgKg: null, cadaHoras: null, via: 'tópico', notas: 'Según citología: antibacteriano y/o antifúngico tópico.' },
      { principioActivo: 'Amoxicilina + ácido clavulánico', dosisMgKg: [12.5, 25], cadaHoras: 12, via: 'oral', notas: 'Solo si la citología indica infección bacteriana.' }
    ] },
  { id: 'periodontal', nombre: 'Enfermedad periodontal', especie: ['perro', 'gato'], base: 14, edad: ['senior'],
    signos: ['mal aliento', 'halitosis', 'encia roja', 'sarro', 'dificultad para comer', 'babeo'],
    tratamiento: [
      { principioActivo: 'Meloxicam', dosisMgKg: [0.1, 0.1], cadaHoras: 24, via: 'oral', notas: 'Perro. Analgesia/antiinflamatorio. No usar con enfermedad renal.' },
      { principioActivo: 'Limpieza dental bajo anestesia', dosisMgKg: null, cadaHoras: null, via: '', notas: 'Tratamiento definitivo. Valorar anestesia y analítica previa.' }
    ] },
  { id: 'diabetes', nombre: 'Diabetes mellitus', especie: ['perro', 'gato'], base: 10, edad: ['senior'],
    signos: ['aumento de sed', 'orina mucho', 'perdida de peso', 'aumento de apetito', 'polidipsia', 'poliuria', 'cataratas'],
    tratamiento: [
      { principioActivo: 'Insulina', dosisMgKg: null, cadaHoras: 12, via: 'SC', notas: 'Requiere confirmación (glucosa + fructosamina) y curva de glucosa. No iniciar sin confirmar.' }
    ] },
  { id: 'hipertiroidismo', nombre: 'Hipertiroidismo felino', especie: ['gato'], base: 10, edad: ['senior'],
    signos: ['perdida de peso', 'aumento de apetito', 'hiperactividad', 'vomito', 'diarrea', 'polidipsia', 'pelaje descuidado'],
    tratamiento: [
      { principioActivo: 'Metimazol', dosisMgKg: null, dosisFijaMg: [2.5, 2.5], cadaHoras: 12, via: 'oral', notas: 'Gato. Dosis inicial habitual 2.5 mg cada 12 h. Control con T4 total.' }
    ] },
  { id: 'asma-felino', nombre: 'Asma felino', especie: ['gato'], base: 12,
    signos: ['tos', 'dificultad para respirar', 'respiracion rapida', 'jadeo', 'estornudos', 'respiracion con boca abierta'],
    tratamiento: [
      { principioActivo: 'Prednisolona', dosisMgKg: [0.5, 1], cadaHoras: 12, via: 'oral', notas: 'Antiinflamatorio. Luego reducir a la dosis mínima eficaz.' },
      { principioActivo: 'Fluticasona inhalada', dosisMgKg: null, cadaHoras: 12, via: 'inhalada', notas: 'Con cámara espaciadora felina. Mantenimiento a largo plazo.' }
    ] },
  { id: 'traqueobronquitis', nombre: 'Traqueobronquitis infecciosa (tos de las perreras)', especie: ['perro'], base: 16,
    signos: ['tos', 'tos seca', 'estornudos', 'secrecion nasal', 'fiebre', 'arcadas'],
    tratamiento: [
      { principioActivo: 'Doxiciclina', dosisMgKg: [5, 10], cadaHoras: 12, via: 'oral', notas: 'Si hay fiebre o sospecha bacteriana.' },
      { principioActivo: 'Maropitant', dosisMgKg: [1, 1], cadaHoras: 24, via: 'oral', notas: 'Antitusígeno de apoyo si la tos es intensa.' }
    ] },
  { id: 'pancreatitis', nombre: 'Pancreatitis', especie: ['perro', 'gato'], base: 12,
    signos: ['vomito', 'dolor abdominal', 'inapetencia', 'diarrea', 'letargo', 'postura de rezo'],
    tratamiento: [
      { principioActivo: 'Maropitant', dosisMgKg: [1, 1], cadaHoras: 24, via: 'oral', notas: 'Antiemético.' },
      { principioActivo: 'Omeprazol', dosisMgKg: [0.5, 1], cadaHoras: 24, via: 'oral', notas: 'Protector gástrico.' },
      { principioActivo: 'Fluidoterapia IV', dosisMgKg: null, cadaHoras: null, via: 'IV', notas: 'Pilar del tratamiento. Confirmar con lipasa pancreática.' }
    ] },
  { id: 'anemia', nombre: 'Anemia', especie: ['perro', 'gato'], base: 10,
    signos: ['palidez', 'encias palidas', 'letargo', 'debilidad', 'taquicardia', 'respiracion rapida'],
    tratamiento: [
      { principioActivo: 'Soporte según causa', dosisMgKg: null, cadaHoras: null, via: '', notas: 'La anemia es un signo, no un diagnóstico: buscar la causa (pérdida, hemólisis, médula ósea).' }
    ] },
  { id: 'dermatitis-alergica', nombre: 'Dermatitis alérgica', especie: ['perro', 'gato'], base: 16,
    signos: ['picazon', 'prurito', 'enrojecimiento', 'se lame las patas', 'lamido', 'orejas rojas', 'piel irritada'],
    tratamiento: [
      { principioActivo: 'Oclacitinib', dosisMgKg: [0.4, 0.6], cadaHoras: 12, via: 'oral', notas: 'Perro. Solo bajo prescripción veterinaria.' },
      { principioActivo: 'Prednisolona', dosisMgKg: [0.5, 1], cadaHoras: 12, via: 'oral', notas: 'Perro y gato. Luego reducir a la dosis mínima eficaz.' }
    ] },
  { id: 'epilepsia', nombre: 'Epilepsia / convulsiones', especie: ['perro', 'gato'], base: 8,
    signos: ['convulsion', 'convulsiones', 'temblores', 'desorientacion', 'espasmos', 'perdida de conciencia'],
    tratamiento: [
      { principioActivo: 'Fenobarbital', dosisMgKg: [2, 3], cadaHoras: 12, via: 'oral', notas: 'Requiere niveles séricos y control hepático. Urgencia si la crisis dura más de 5 minutos.' }
    ] },
  { id: 'golpe-calor', nombre: 'Golpe de calor', especie: ['perro'], base: 8,
    signos: ['jadeo', 'respiracion rapida', 'vomito', 'diarrea', 'colapso', 'temperatura alta', 'fiebre', 'encias rojas'],
    tratamiento: [
      { principioActivo: 'Enfriamiento activo + fluidoterapia IV', dosisMgKg: null, cadaHoras: null, via: 'IV', notas: 'URGENCIA: enfriar de forma controlada y monitorizar. No usar agua helada ni AINE.' }
    ] },
  { id: 'cistitis-felina', nombre: 'Cistitis felina', especie: ['gato'], base: 14,
    signos: ['esfuerzo al orinar', 'orina con sangre', 'orina fuera del arenero', 'disuria', 'hematuria', 'lamido genital'],
    tratamiento: [
      { principioActivo: 'Amoxicilina + ácido clavulánico', dosisMgKg: [12.5, 25], cadaHoras: 12, via: 'oral', notas: 'Si hay sospecha bacteriana. Descartar obstrucción uretral (urgencia en machos).' },
      { principioActivo: 'Meloxicam', dosisMgKg: null, dosisFijaMg: [0.1, 0.1], cadaHoras: 24, via: 'oral', notas: 'Gato: dosis única habitual de 0.1 mg/kg. Analgesia de apoyo.' }
    ] }
];

// Rangos de referencia habituales (varían según el laboratorio; el panel
// lo indica y el veterinario usa los del suyo).
const RANGOS_LAB: Record<string, Record<string, [number, number, string]>> = {
  perro: {
    hematocrito: [37, 55, '%'], hemoglobina: [12, 18, 'g/dL'], leucocitos: [6, 17, 'x10³/µL'],
    plaquetas: [200, 500, 'x10³/µL'], neutrofilos: [3, 11.5, 'x10³/µL'],
    creatinina: [0.5, 1.6, 'mg/dL'], bun: [7, 27, 'mg/dL'], alt: [10, 100, 'U/L'],
    alp: [20, 150, 'U/L'], glucosa: [65, 118, 'mg/dL'], proteinas: [6, 8, 'g/dL']
  },
  gato: {
    hematocrito: [30, 45, '%'], hemoglobina: [8, 15, 'g/dL'], leucocitos: [5.5, 19.5, 'x10³/µL'],
    plaquetas: [175, 500, 'x10³/µL'], neutrofilos: [2.5, 12.5, 'x10³/µL'],
    creatinina: [0.8, 2.0, 'mg/dL'], bun: [14, 36, 'mg/dL'], alt: [20, 100, 'U/L'],
    alp: [10, 80, 'U/L'], glucosa: [70, 150, 'mg/dL'], proteinas: [5.7, 7.8, 'g/dL']
  }
};

interface ReglaLab {
  campo: string;
  estado: string;
  apoya?: string[];
  descarta?: string[];
  puntos: number;
}

const REGLAS_LAB: ReglaLab[] = [
  { campo: 'leucocitos', estado: 'alto', apoya: ['gastroenteritis', 'infeccion-urinaria', 'pioderma', 'traqueobronquitis', 'pancreatitis'], puntos: 12 },
  { campo: 'leucocitos', estado: 'bajo', apoya: ['parvovirus'], puntos: 15 },
  { campo: 'hematocrito', estado: 'bajo', apoya: ['anemia'], puntos: 15 },
  { campo: 'hemoglobina', estado: 'bajo', apoya: ['anemia'], puntos: 10 },
  { campo: 'creatinina', estado: 'alto', apoya: ['enfermedad-renal'], puntos: 15 },
  { campo: 'bun', estado: 'alto', apoya: ['enfermedad-renal'], puntos: 10 },
  { campo: 'glucosa', estado: 'alto', apoya: ['diabetes'], puntos: 15 },
  { campo: 'alt', estado: 'alto', apoya: ['pancreatitis'], puntos: 8 },
  { campo: 'alp', estado: 'alto', apoya: ['pancreatitis'], puntos: 8 },
  { campo: 'plaquetas', estado: 'bajo', apoya: ['anemia'], puntos: 8 },
  { campo: 'rayosX', estado: 'cuerpo extrano', apoya: ['obstruccion'], puntos: 20 },
  { campo: 'rayosX', estado: 'infiltrado pulmonar', apoya: ['traqueobronquitis', 'asma-felino'], puntos: 15 },
  { campo: 'rayosX', estado: 'cardiomegalia', apoya: ['asma-felino'], puntos: 8 },
  { campo: 'rayosX', estado: 'efusion', apoya: ['asma-felino'], puntos: 10 },
  { campo: 'rayosX', estado: 'masa', apoya: ['anemia'], puntos: 5 },
  { campo: 'rayosX', estado: 'sin hallazgos', descarta: ['obstruccion', 'traqueobronquitis'], puntos: 10 }
];

export function normalizarTexto(texto: string | undefined | null): string {
  return (texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizarEspecie(especie: string | undefined | null): 'perro' | 'gato' | 'otro' {
  const n = normalizarTexto(especie);
  if (n === 'canino' || n === 'perro') return 'perro';
  if (n === 'felino' || n === 'gato') return 'gato';
  return 'otro';
}

export type ClaseEdad = 'cachorro' | 'adulto' | 'senior' | 'desconocida';

export function clasificarEdad(paciente: CopilotoEntrada['paciente']): ClaseEdad {
  const texto = normalizarTexto(
    paciente.edadTexto || (paciente.edadAnios !== undefined ? String(paciente.edadAnios) : '')
  );
  const anios = parseFloat(texto);
  if (!isNaN(anios)) {
    if (anios < 1) return 'cachorro';
    if (normalizarEspecie(paciente.especie) === 'gato' ? anios >= 10 : anios >= 7) return 'senior';
    return 'adulto';
  }
  if (/cachorro|gatito|meses/.test(texto)) return 'cachorro';
  if (/senior|anciano|viejo/.test(texto)) return 'senior';
  return 'desconocida';
}

function estadoValor(
  especieClave: 'perro' | 'gato',
  campo: string,
  valor: number | string | undefined | null
): 'bajo' | 'normal' | 'alto' | null {
  const rangos = (RANGOS_LAB[especieClave] || RANGOS_LAB.perro)[campo];
  if (!rangos || valor === null || valor === undefined || valor === '') return null;
  const num = Number(valor);
  if (isNaN(num)) return null;
  if (num < rangos[0]) return 'bajo';
  if (num > rangos[1]) return 'alto';
  return 'normal';
}

function interpretarEstudios(entrada: CopilotoEntrada): {
  interpretacion: CopilotoInterpretacion[];
  ajustes: Record<string, number>;
} {
  const especieClave: 'perro' | 'gato' =
    normalizarEspecie(entrada.paciente.especie) === 'gato' ? 'gato' : 'perro';
  const estudios = entrada.estudios || {};
  const interpretacion: CopilotoInterpretacion[] = [];
  const ajustes: Record<string, number> = {};

  const registrar = (campo: string, valor: number | string | undefined, etiqueta: string) => {
    const estado = estadoValor(especieClave, campo, valor);
    if (estado === null || valor === undefined) return;
    const rangos = (RANGOS_LAB[especieClave] || RANGOS_LAB.perro)[campo];
    interpretacion.push({
      prueba: etiqueta,
      valor,
      estado,
      nota:
        estado === 'normal'
          ? `Dentro del rango de referencia (${rangos[0]}–${rangos[1]} ${rangos[2]}).`
          : `Fuera de rango (${rangos[0]}–${rangos[1]} ${rangos[2]}): valorar en conjunto con los síntomas.`
    });
  };

  const hemo = estudios.hemograma || {};
  registrar('hematocrito', hemo.hematocrito, 'Hematocrito');
  registrar('hemoglobina', hemo.hemoglobina, 'Hemoglobina');
  registrar('leucocitos', hemo.leucocitos, 'Leucocitos');
  registrar('plaquetas', hemo.plaquetas, 'Plaquetas');
  registrar('neutrofilos', hemo.neutrofilos, 'Neutrófilos');
  const quim = estudios.quimica || {};
  registrar('creatinina', quim.creatinina, 'Creatinina');
  registrar('bun', quim.bun, 'BUN / urea');
  registrar('alt', quim.alt, 'ALT');
  registrar('alp', quim.alp, 'ALP');
  registrar('glucosa', quim.glucosa, 'Glucosa');
  registrar('proteinas', quim.proteinas, 'Proteínas totales');

  const rx = normalizarTexto(estudios.rayosX);
  if (rx && rx !== 'sin estudios') {
    interpretacion.push({
      prueba: 'Rayos X',
      valor: estudios.rayosX || '',
      estado: rx === 'sin hallazgos' ? 'normal' : 'alto',
      nota:
        rx === 'sin hallazgos'
          ? 'Sin hallazgos visibles: reduce la probabilidad de obstrucción o neumonía.'
          : `Hallazgo visible (${estudios.rayosX}): apoya los diferenciales relacionados.`
    });
  }

  REGLAS_LAB.forEach((regla) => {
    let aplica = false;
    if (regla.campo === 'rayosX') {
      aplica = rx === normalizarTexto(regla.estado);
    } else {
      const hallado = interpretacion.find((i) =>
        normalizarTexto(i.prueba).includes(regla.campo) ||
        (regla.campo === 'bun' && /bun/i.test(i.prueba))
      );
      aplica = !!hallado && hallado.estado === regla.estado;
    }
    if (!aplica) return;
    (regla.apoya || []).forEach((id) => {
      ajustes[id] = (ajustes[id] || 0) + regla.puntos;
    });
    (regla.descarta || []).forEach((id) => {
      ajustes[id] = (ajustes[id] || 0) - regla.puntos;
    });
  });

  return { interpretacion, ajustes };
}

/** Dosis estimada en texto para el panel ("12.5–25 mg/kg cada 12 h"). */
export function estimarDosis(
  tratamiento: CopilotoTratamiento,
  pesoKg?: number
): string {
  if (tratamiento.dosisFijaMg) {
    return `${tratamiento.dosisFijaMg[0]}–${tratamiento.dosisFijaMg[1]} mg totales`;
  }
  if (!tratamiento.dosisMgKg) {
    return 'Según protocolo del veterinario';
  }
  const [min, max] = tratamiento.dosisMgKg;
  if (pesoKg && pesoKg > 0) {
    const totalMin = Math.round(min * pesoKg * 10) / 10;
    const totalMax = Math.round(max * pesoKg * 10) / 10;
    return `${min}–${max} mg/kg (≈ ${totalMin}–${totalMax} mg para ${pesoKg} kg)`;
  }
  return `${min}–${max} mg/kg`;
}

/** Puntúa los diferenciales por síntomas + especie + edad + estudios. */
export function evaluarCopilotoLocal(entrada: CopilotoEntrada): CopilotoResultado {
  const especie = normalizarEspecie(entrada.paciente.especie);
  const textoSintomas = normalizarTexto(
    [entrada.sintomas, entrada.motivo, entrada.diagnosticoPrevio].filter(Boolean).join(' ')
  );
  const edadClase = clasificarEdad(entrada.paciente);
  const labs = interpretarEstudios(entrada);

  const puntuados = BASE_CONOCIMIENTO_COPILOTO
    .filter((d) => especie === 'otro' || d.especie.includes(especie))
    .map((d) => {
      let puntos = d.base;
      const apoyan: string[] = [];
      const descartan: string[] = [];
      const porQue: string[] = [];
      d.signos.forEach((signo) => {
        if (textoSintomas.includes(normalizarTexto(signo))) {
          puntos += 10;
          apoyan.push(signo);
        }
      });
      if (d.edad && d.edad.includes(edadClase as 'cachorro' | 'senior')) {
        puntos += 8;
        porQue.push(`Edad compatible (${edadClase}).`);
      }
      if (labs.ajustes[d.id]) {
        puntos += labs.ajustes[d.id];
        porQue.push('Estudios que apoyan o descartan este diferencial.');
      }
      if (apoyan.length > 0) {
        porQue.push(`Signos coincidentes: ${apoyan.join(', ')}.`);
      }
      return {
        d,
        puntos,
        apoyan,
        descartan,
        porQue
      };
    })
    // Solo sugiere cuando hay coincidencia real con síntomas o estudios;
    // la puntuación base por sí sola no debe inventar diferenciales.
    .filter((r) => r.apoyan.length > 0 || (labs.ajustes[r.d.id] || 0) > 0)
    .sort((a, b) => b.puntos - a.puntos);

  const maxPuntos = puntuados.length > 0 ? Math.max(...puntuados.map((p) => p.puntos), 1) : 1;
  const pesoKg = entrada.paciente.pesoKg;

  const diferenciales: CopilotoDiferencialPuntuado[] = puntuados.slice(0, 5).map((r) => ({
    id: r.d.id,
    nombre: r.d.nombre,
    probabilidad: Math.min(95, Math.round((r.puntos / maxPuntos) * 70 + 10)),
    porQue: r.porQue,
    apoyan: r.apoyan,
    descartan: r.descartan,
    tratamiento: r.d.tratamiento
  }));

  const terapeutica = diferenciales.slice(0, 3).flatMap((dif) =>
    dif.tratamiento.map((t) => ({
      principioActivo: t.principioActivo,
      dosisEstimada: estimarDosis(t, pesoKg),
      frecuencia: t.cadaHoras ? `Cada ${t.cadaHoras} h` : 'Según indicación',
      via: t.via || '—',
      notas: t.notas,
      diferencial: dif.nombre
    }))
  );

  return {
    fuente: 'local',
    advertencia: AVISO_COPILOTO,
    diferenciales,
    interpretacionEstudios: labs.interpretacion,
    terapeutica
  };
}

// ---------------------------------------------------------------------------
// Autocompletado predictivo de medicamentos (typeahead en dos grupos)
// ---------------------------------------------------------------------------

export interface MedicamentoCatalogo {
  id: string;
  nombre: string;
  presentacion?: string;
  concentracion?: string;
  dosisHabitual?: string;
  principioActivo?: string;
}

export interface GruposAutocompletado {
  grupo1: MedicamentoCatalogo[];
  grupo2: MedicamentoCatalogo[];
}

/**
 * Grupo 1 (arriba): medicamentos cuya palabra inicial comience
 * exactamente con lo escrito (ej. "pa" → Paracetamol, Pamoato de
 * pirantel, Pantoprazol). Separador con etiqueta "Otras coincidencias".
 * Grupo 2 (debajo): los que contienen la cadena en otra parte del
 * nombre (ej. Cepalexina, Carpafeno, Ampacilina).
 */
export function agruparMedicamentos(
  consulta: string,
  catalogo: MedicamentoCatalogo[],
  limite = 8
): GruposAutocompletado {
  const q = normalizarTexto(consulta);
  if (!q) return { grupo1: [], grupo2: [] };
  const grupo1: MedicamentoCatalogo[] = [];
  const grupo2: MedicamentoCatalogo[] = [];
  catalogo.forEach((med) => {
    const nombre = normalizarTexto(med.nombre);
    const primeraPalabra = nombre.split(' ')[0] || '';
    if (primeraPalabra.startsWith(q)) {
      grupo1.push(med);
    } else if (nombre.includes(q)) {
      grupo2.push(med);
    }
  });
  return {
    grupo1: grupo1.slice(0, limite),
    grupo2: grupo2.slice(0, limite)
  };
}

export const ETIQUETA_OTRAS_COINCIDENCIAS = 'Otras coincidencias';

// ---------------------------------------------------------------------------
// Autopredicciones de texto: síntomas y recomendaciones
// Prefijo primero, coincidencias internas después (con separador en UI).
// ---------------------------------------------------------------------------

export const SUGERENCIAS_SINTOMAS: string[] = Array.from(new Set([
  'Vómito', 'Vómito persistente', 'Diarrea', 'Diarrea con sangre', 'Náusea',
  'Inapetencia', 'No come', 'Dolor abdominal', 'Deshidratación', 'Letargo',
  'Fiebre', 'Tos', 'Tos seca', 'Estornudos', 'Secreción nasal',
  'Dificultad para respirar', 'Respiración rápida', 'Jadeo', 'Picazón',
  'Prurito', 'Enrojecimiento', 'Granos', 'Costras', 'Mal olor en piel',
  'Se rasca la oreja', 'Sacude la cabeza', 'Secreción en oreja', 'Mal aliento',
  'Encía roja', 'Sarro', 'Babeo', 'Pérdida de peso', 'Aumento de sed',
  'Orina mucho', 'Orina con sangre', 'Orina frecuente', 'Esfuerzo al orinar',
  'Dolor al orinar', 'Aumento de apetito', 'Palidez', 'Encías pálidas',
  'Debilidad', 'Convulsiones', 'Temblores', 'Desorientación', 'Colapso',
  'Temperatura alta', 'No defeca', 'Distensión abdominal', 'Postura de rezo',
  'Se lame las patas', 'Piel irritada', 'Orina fuera del arenero'
]));

export const SUGERENCIAS_RECOMENDACIONES: string[] = [
  'Reposo en casa y evitar ejercicio intenso',
  'Dieta blanda por 3 días, en porciones pequeñas',
  'Agua limpia siempre disponible',
  'No dar medicamentos de humanos sin indicación veterinaria',
  'Vigilar apetito, vómito y diarrea',
  'Regresar de inmediato si hay dificultad para respirar',
  'Regresar de inmediato si no orina o hace esfuerzo sin lograrlo',
  'Regresar si el vómito o la diarrea continúan más de 24 horas',
  'Mantener limpio y seco el sitio afectado',
  'Evitar que se lama o se rasque la zona afectada',
  'Usar collar isabelino hasta la revisión',
  'Completar el tratamiento aunque se vea mejor',
  'Traer a revisión en la fecha indicada',
  'Control de peso y registro de consumo de agua',
  'Baños medicados según indicación',
  'Limpieza de oídos según indicación',
  'Cepillado dental y dieta dental',
  'Aislar de otros animales hasta la revisión',
  'Mantener en un lugar fresco y ventilado',
  'Ofrecer alimento húmedo tibio para estimular el apetito'
];

export interface GruposTexto { grupo1: string[]; grupo2: string[] }

/** Fragmento que se está escribiendo: tras la última coma, punto y coma o salto. */
export function fragmentoActual(texto: string): string {
  const partes = texto.split(/[,;\n]/);
  return (partes[partes.length - 1] || '').trim();
}

export function agruparSugerenciasTexto(
  textoCompleto: string,
  catalogo: string[],
  limite = 6
): GruposTexto {
  const fragmento = normalizarTexto(fragmentoActual(textoCompleto));
  if (fragmento.length < 2) return { grupo1: [], grupo2: [] };
  const yaEscrito = normalizarTexto(textoCompleto);
  const grupo1: string[] = [];
  const grupo2: string[] = [];
  catalogo.forEach((item) => {
    const n = normalizarTexto(item);
    if (yaEscrito.includes(n) && n !== fragmento) return;
    if (n.startsWith(fragmento)) grupo1.push(item);
    else if (n.includes(fragmento)) grupo2.push(item);
  });
  return { grupo1: grupo1.slice(0, limite), grupo2: grupo2.slice(0, limite) };
}

/** Inserta la sugerencia reemplazando solo el fragmento actual; conserva el resto. */
export function insertarSugerenciaTexto(textoCompleto: string, sugerencia: string): string {
  const corte = Math.max(
    textoCompleto.lastIndexOf(','),
    textoCompleto.lastIndexOf(';'),
    textoCompleto.lastIndexOf('\n')
  );
  if (corte < 0) return sugerencia;
  const antes = textoCompleto.slice(0, corte + 1);
  const separador = antes.endsWith('\n') ? '' : ' ';
  return `${antes}${separador}${sugerencia}`;
}
