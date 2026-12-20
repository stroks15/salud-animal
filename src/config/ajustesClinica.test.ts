import { describe, it, expect } from 'vitest';
import {
  AJUSTES_POR_DEFECTO,
  PLANTILLAS_WHATSAPP_POR_DEFECTO,
  clonarAjustesPorDefecto,
  digitosTelefonoMx,
  formatearTelefonoMx,
  horaAMinutos,
  minutosAHora,
  normalizarAjustesClinica,
  telefonoHrefMx,
  textoDiasConsulta,
  textoHorarioConsulta,
  validarAjustesClinica,
  whatsappUrlMx
} from './ajustesClinica';

describe('ajustesClinica: valores por defecto (los que ya usaba la app)', () => {
  it('conserva clínica, horario Lun–Sáb 08:00–19:00 y cita de 60 minutos', () => {
    expect(AJUSTES_POR_DEFECTO.clinica.nombre).toBe('Clínica Veterinaria Salud Animal');
    expect(AJUSTES_POR_DEFECTO.clinica.telefono).toBe('55 7958 0706');
    expect(AJUSTES_POR_DEFECTO.clinica.whatsapp).toBe('5579580706');
    expect(AJUSTES_POR_DEFECTO.clinica.urgencias24h).toBe(true);
    expect(AJUSTES_POR_DEFECTO.horario).toEqual({
      horaApertura: '08:00',
      horaCierre: '19:00',
      diasConsulta: [1, 2, 3, 4, 5, 6],
      duracionCitaMinutos: 60,
      pasoHuecosMinutos: 30
    });
  });

  it('conserva recordatorios de 120 minutos y umbrales antifraude provisionales', () => {
    expect(AJUSTES_POR_DEFECTO.recordatorios.ventanaMinutos).toBe(120);
    expect(AJUSTES_POR_DEFECTO.antifraude).toEqual({
      umbralMontoAltoMxn: 1000,
      umbralCancelacionesSemana: 3,
      umbralDiferenciaCorteMxn: 1000,
      provisional: true
    });
  });

  it('los valores por defecto pasan la validación', () => {
    const resultado = validarAjustesClinica(clonarAjustesPorDefecto());
    expect(resultado.valido).toBe(true);
    expect(resultado.errores).toEqual({});
  });

  it('clonar no muta los valores por defecto', () => {
    const copia = clonarAjustesPorDefecto();
    copia.horario.horaApertura = '09:00';
    copia.whatsapp.plantillas[0].texto = 'otro';
    expect(AJUSTES_POR_DEFECTO.horario.horaApertura).toBe('08:00');
    expect(AJUSTES_POR_DEFECTO.whatsapp.plantillas[0].texto).not.toBe('otro');
  });
});

describe('ajustesClinica: plantillas de WhatsApp en español mexicano', () => {
  it('trae las 4 plantillas rápidas con id, título y texto', () => {
    expect(PLANTILLAS_WHATSAPP_POR_DEFECTO).toHaveLength(4);
    for (const plantilla of PLANTILLAS_WHATSAPP_POR_DEFECTO) {
      expect(plantilla.id).toBeTruthy();
      expect(plantilla.titulo.trim()).toBeTruthy();
      expect(plantilla.texto.trim()).toBeTruthy();
    }
  });

  it('sin rioplatensismos: cita y recoger, no turno ni retirar', () => {
    const todo = PLANTILLAS_WHATSAPP_POR_DEFECTO.map(
      (p) => `${p.titulo} ${p.texto}`
    )
      .join(' ')
      .toLowerCase();
    expect(todo).not.toContain('turno');
    expect(todo).not.toContain('retir');
    expect(todo).not.toContain('contáctanos');
    expect(todo).toContain('cita');
    expect(todo).toContain('recogerla');
  });
});

describe('ajustesClinica: funciones puras de formato', () => {
  it('texto de horario y días en español', () => {
    expect(textoHorarioConsulta()).toBe('de lunes a sábado de 08:00 a 19:00');
    expect(textoDiasConsulta([1, 3, 5])).toBe('lunes, miércoles y viernes');
    expect(textoDiasConsulta([0, 1, 2, 3, 4, 5, 6])).toBe('todos los días');
    expect(textoDiasConsulta([])).toBe('sin días de consulta');
  });

  it('horaAMinutos y minutosAHora', () => {
    expect(horaAMinutos('08:00')).toBe(480);
    expect(horaAMinutos('19:30')).toBe(1170);
    expect(isNaN(horaAMinutos('25:00'))).toBe(true);
    expect(isNaN(horaAMinutos('8am'))).toBe(true);
    expect(minutosAHora(480)).toBe('08:00');
    expect(minutosAHora(1170)).toBe('19:30');
  });

  it('teléfono mexicano formateado, href y WhatsApp', () => {
    expect(formatearTelefonoMx('5579580706')).toBe('55 7958 0706');
    expect(formatearTelefonoMx('+52 55 7958 0706')).toBe('55 7958 0706');
    expect(formatearTelefonoMx('123')).toBe('123');
    expect(digitosTelefonoMx('52 55 7958 0706')).toBe('5579580706');
    expect(telefonoHrefMx('55 7958 0706')).toBe('tel:+525579580706');
    expect(whatsappUrlMx('5579580706')).toBe('https://wa.me/525579580706');
  });
});

describe('ajustesClinica: validación en español', () => {
  it('marca cierre antes de apertura, sin días y duración fuera de rango', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.horario.horaApertura = '19:00';
    ajustes.horario.horaCierre = '08:00';
    ajustes.horario.diasConsulta = [];
    ajustes.horario.duracionCitaMinutos = 5;
    const { valido, errores } = validarAjustesClinica(ajustes);
    expect(valido).toBe(false);
    expect(errores['horario.horaCierre']).toContain('después de la hora de apertura');
    expect(errores['horario.diasConsulta']).toContain('al menos un día');
    expect(errores['horario.duracionCitaMinutos']).toContain('10 a 240 minutos');
  });

  it('marca teléfonos que no son de 10 dígitos', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.clinica.telefono = '7958 0706';
    ajustes.clinica.whatsapp = '';
    const { errores } = validarAjustesClinica(ajustes);
    expect(errores['clinica.telefono']).toContain('10 dígitos');
    expect(errores['clinica.whatsapp']).toContain('10 dígitos');
  });

  it('marca ventana de recordatorios y umbrales inválidos', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.recordatorios.ventanaMinutos = 10;
    ajustes.antifraude.umbralMontoAltoMxn = 0;
    ajustes.antifraude.umbralCancelacionesSemana = 2.5;
    ajustes.antifraude.umbralDiferenciaCorteMxn = -100;
    const { valido, errores } = validarAjustesClinica(ajustes);
    expect(valido).toBe(false);
    expect(errores['recordatorios.ventanaMinutos']).toContain('15 minutos');
    expect(errores['antifraude.umbralMontoAltoMxn']).toContain('mayor que cero');
    expect(errores['antifraude.umbralCancelacionesSemana']).toContain('entero');
    expect(errores['antifraude.umbralDiferenciaCorteMxn']).toContain('mayor que cero');
  });

  it('marca plantillas vacías y exige al menos una', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.whatsapp.plantillas = [{ id: 'x', titulo: '', texto: '' }];
    let resultado = validarAjustesClinica(ajustes);
    expect(resultado.errores['whatsapp.plantillas.0.titulo']).toContain('título');
    expect(resultado.errores['whatsapp.plantillas.0.texto']).toContain('texto');

    ajustes.whatsapp.plantillas = [];
    resultado = validarAjustesClinica(ajustes);
    expect(resultado.errores['whatsapp.plantillas']).toContain('al menos una plantilla');
  });

  it('marca nombre y dirección vacíos', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.clinica.nombre = '  ';
    ajustes.clinica.direccion = 'Corta';
    const { errores } = validarAjustesClinica(ajustes);
    expect(errores['clinica.nombre']).toContain('nombre de la clínica');
    expect(errores['clinica.direccion']).toContain('dirección completa');
  });
});

describe('ajustesClinica: normalización', () => {
  it('completa lo que falta con los valores por defecto', () => {
    const ajustes = normalizarAjustesClinica({
      horario: { horaApertura: '09:00' },
      recordatorios: { ventanaMinutos: 60 }
    });
    expect(ajustes.horario.horaApertura).toBe('09:00');
    expect(ajustes.horario.horaCierre).toBe('19:00');
    expect(ajustes.recordatorios.ventanaMinutos).toBe(60);
    expect(ajustes.clinica.telefono).toBe('55 7958 0706');
    expect(ajustes.whatsapp.plantillas).toHaveLength(4);
  });

  it('entrada desconocida o con tipos incorrectos no rompe', () => {
    expect(normalizarAjustesClinica(null)).toEqual(AJUSTES_POR_DEFECTO);
    expect(normalizarAjustesClinica('basura')).toEqual(AJUSTES_POR_DEFECTO);
    const ajustes = normalizarAjustesClinica({
      horario: { diasConsulta: [1, 1, 9, 'lunes', 3], duracionCitaMinutos: 'sesenta' },
      whatsapp: { plantillas: [{ titulo: 'Hola', texto: 'Texto' }, 'basura'] }
    });
    expect(ajustes.horario.diasConsulta).toEqual([1, 3]);
    expect(ajustes.horario.duracionCitaMinutos).toBe(60);
    expect(ajustes.whatsapp.plantillas).toHaveLength(1);
    expect(ajustes.whatsapp.plantillas[0].id).toBeTruthy();
  });
});
