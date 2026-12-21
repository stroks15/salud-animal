// ============================================================================
// Pruebas del copiloto local y del autocompletado de medicamentos.
// Misma base de conocimiento del módulo vanilla consulta-mejoras.js.
// Para correrlas: npm test (vitest).
// ============================================================================

import { describe, it, expect } from 'vitest';
import {
  agruparMedicamentos,
  AVISO_COPILOTO,
  BASE_CONOCIMIENTO_COPILOTO,
  clasificarEdad,
  estimarDosis,
  evaluarCopilotoLocal
} from './copilotoService';

describe('base de conocimiento local', () => {
  it('tiene 18 presentaciones frecuentes de perro y gato', () => {
    expect(BASE_CONOCIMIENTO_COPILOTO).toHaveLength(18);
  });

  it('el aviso de validación veterinaria está siempre presente', () => {
    expect(AVISO_COPILOTO).toContain('validar');
    expect(AVISO_COPILOTO.toLowerCase()).toContain('veterinario');
  });
});

describe('clasificación de edad', () => {
  it('menor de 1 año es cachorro', () => {
    expect(clasificarEdad({ especie: 'Canino', edadAnios: 0.5 })).toBe('cachorro');
  });

  it('perro de 8 años es senior, gato de 8 no', () => {
    expect(clasificarEdad({ especie: 'Canino', edadAnios: 8 })).toBe('senior');
    expect(clasificarEdad({ especie: 'Felino', edadAnios: 8 })).toBe('adulto');
    expect(clasificarEdad({ especie: 'Felino', edadAnios: 11 })).toBe('senior');
  });
});

describe('evaluarCopilotoLocal', () => {
  it('perro con vómito y diarrea sugiere gastroenteritis primero', () => {
    const resultado = evaluarCopilotoLocal({
      paciente: { especie: 'Canino', pesoKg: 10 },
      sintomas: 'Vómito y diarrea desde ayer, no come'
    });
    expect(resultado.fuente).toBe('local');
    expect(resultado.advertencia).toBe(AVISO_COPILOTO);
    expect(resultado.diferenciales.length).toBeGreaterThan(0);
    expect(resultado.diferenciales[0].id).toBe('gastroenteritis');
    expect(resultado.diferenciales[0].probabilidad).toBeGreaterThan(0);
  });

  it('gato con tos sugiere asma felino y no traqueobronquitis canina', () => {
    const resultado = evaluarCopilotoLocal({
      paciente: { especie: 'Felino', pesoKg: 4 },
      sintomas: 'Tos y dificultad para respirar'
    });
    const ids = resultado.diferenciales.map((d) => d.id);
    expect(ids).toContain('asma-felino');
    expect(ids).not.toContain('traqueobronquitis');
  });

  it('la leucocitosis baja apoya parvovirus en cachorro', () => {
    const resultado = evaluarCopilotoLocal({
      paciente: { especie: 'Canino', edadAnios: 0.4, pesoKg: 3 },
      sintomas: 'Vómito, diarrea con sangre, letargo',
      estudios: { hemograma: { leucocitos: 2 } }
    });
    const ids = resultado.diferenciales.map((d) => d.id);
    expect(ids).toContain('parvovirus');
    expect(resultado.interpretacionEstudios.some((i) => i.prueba === 'Leucocitos' && i.estado === 'bajo')).toBe(true);
  });

  it('la terapéutica estima la dosis según el peso', () => {
    const resultado = evaluarCopilotoLocal({
      paciente: { especie: 'Canino', pesoKg: 10 },
      sintomas: 'Vómito y diarrea'
    });
    const maropitant = resultado.terapeutica.find((t) => t.principioActivo === 'Maropitant');
    expect(maropitant).toBeDefined();
    expect(maropitant?.dosisEstimada).toContain('10 mg');
  });

  it('sin síntomas no inventa diferenciales con probabilidad', () => {
    const resultado = evaluarCopilotoLocal({
      paciente: { especie: 'Canino' },
      sintomas: ''
    });
    expect(resultado.diferenciales.length).toBeLessThanOrEqual(5);
  });
});

describe('estimarDosis', () => {
  it('calcula el rango total según el peso', () => {
    expect(
      estimarDosis({ principioActivo: 'X', dosisMgKg: [10, 15], cadaHoras: 12, via: 'oral', notas: '' }, 10)
    ).toContain('100–150 mg');
  });

  it('respeta la dosis fija cuando existe', () => {
    expect(
      estimarDosis(
        { principioActivo: 'Metimazol', dosisMgKg: null, dosisFijaMg: [2.5, 2.5], cadaHoras: 12, via: 'oral', notas: '' },
        4
      )
    ).toBe('2.5–2.5 mg totales');
  });
});

describe('autocompletado de medicamentos en dos grupos', () => {
  const catalogo = [
    { id: 'm1', nombre: 'Paracetamol 500 mg' },
    { id: 'm2', nombre: 'Pamoato de pirantel' },
    { id: 'm3', nombre: 'Pantoprazol 20 mg' },
    { id: 'm4', nombre: 'Cepalexina 500 mg' },
    { id: 'm5', nombre: 'Carpafeno 100 mg' },
    { id: 'm6', nombre: 'Ampacilina 250 mg' },
    { id: 'm7', nombre: 'Amoxicilina 500 mg' }
  ];

  it('"pa" pone en el grupo 1 solo los que empiezan con "pa"', () => {
    const { grupo1, grupo2 } = agruparMedicamentos('pa', catalogo);
    expect(grupo1.map((m) => m.nombre)).toEqual([
      'Paracetamol 500 mg',
      'Pamoato de pirantel',
      'Pantoprazol 20 mg'
    ]);
    expect(grupo2.map((m) => m.nombre)).toContain('Ampacilina 250 mg');
    expect(grupo2.map((m) => m.nombre)).not.toContain('Paracetamol 500 mg');
  });

  it('sin consulta no devuelve grupos', () => {
    expect(agruparMedicamentos('', catalogo)).toEqual({ grupo1: [], grupo2: [] });
  });

  it('la búsqueda no distingue mayúsculas ni acentos', () => {
    const { grupo1 } = agruparMedicamentos('PÁ', catalogo);
    expect(grupo1.length).toBe(3);
  });
});

import {
  agruparSugerenciasTexto,
  fragmentoActual,
  insertarSugerenciaTexto,
  SUGERENCIAS_RECOMENDACIONES,
  SUGERENCIAS_SINTOMAS
} from './copilotoService';

describe('autopredicciones de síntomas y recomendaciones', () => {
  it('prefijo primero e internas después', () => {
    const g = agruparSugerenciasTexto('vo', SUGERENCIAS_SINTOMAS);
    expect(g.grupo1).toContain('Vómito');
    const r = agruparSugerenciasTexto('dieta', SUGERENCIAS_RECOMENDACIONES);
    expect(r.grupo1).toContain('Dieta blanda por 3 días, en porciones pequeñas');
    expect(r.grupo2.some((x) => x.toLowerCase().includes('dieta'))).toBe(true);
  });

  it('usa solo el fragmento tras la última coma', () => {
    expect(fragmentoActual('Vómito, dia')).toBe('dia');
    const g = agruparSugerenciasTexto('Vómito, dia', SUGERENCIAS_SINTOMAS);
    expect(g.grupo1).toContain('Diarrea');
    expect(g.grupo1).not.toContain('Vómito');
  });

  it('insertar conserva lo ya escrito', () => {
    expect(insertarSugerenciaTexto('Vómito, dia', 'Diarrea')).toBe('Vómito, Diarrea');
    expect(insertarSugerenciaTexto('vo', 'Vómito')).toBe('Vómito');
  });

  it('sin síntomas o sin coincidencia no sugiere diferenciales', () => {
    expect(evaluarCopilotoLocal({ paciente: { especie: 'Canino' }, sintomas: '' }).diferenciales).toEqual([]);
    expect(evaluarCopilotoLocal({ paciente: { especie: 'Canino' }, sintomas: 'xyz sin coincidencia' }).diferenciales).toEqual([]);
  });
});

describe('auditoría 2026-12-21', () => {
  it('meloxicam felino es mg/kg, no mg totales', () => {
    const tratamientos = BASE_CONOCIMIENTO_COPILOTO.flatMap(d => d.tratamiento);
    const meloxicam = tratamientos.find(t => t.principioActivo === 'Meloxicam' && t.notas.includes('Gato'));
    expect(meloxicam?.dosisMgKg).toEqual([0.1, 0.1]);
    expect(meloxicam?.dosisFijaMg).toBeUndefined();
  });
});
