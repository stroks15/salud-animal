import { describe, it, expect, beforeEach } from 'vitest';
import {
  CLAVE_BORRADOR_LOCAL_AJUSTES,
  borrarBorradorLocalAjustes,
  cargarAjustesClinica,
  guardarBorradorLocalAjustes,
  obtenerAjustesClinicaVigentes,
  puedeEditarAjustes
} from './ajustesService';
import {
  AJUSTES_POR_DEFECTO,
  clonarAjustesPorDefecto
} from '../../config/ajustesClinica';
import {
  CLINIC_CLOSE_HOUR,
  CLINIC_OPEN_HOUR,
  CONSULT_DURATION_MINUTES,
  SLOT_STEP_MINUTES,
  formatAvailabilityMessage,
  getFreeSlots,
  isClinicClosedDay,
  isSlotFree
} from './availabilityService';
import {
  REMINDER_WINDOW_MINUTES,
  buildReminderMessage,
  findAppointmentsNeedingReminder
} from './reminderService';
import { esEventoSospechoso } from './posService';
import {
  CLINICA_POS,
  UMBRAL_CANCELACIONES_SEMANA,
  UMBRAL_DIFERENCIA_CORTE_MXN,
  UMBRAL_MONTO_ALTO_MXN
} from '../posTypes';
import {
  BOOKING_LAST_START_MINUTES,
  BOOKING_OPEN_MINUTES,
  CONSULT_DURATION_MINUTES as DURACION_PORTAL
} from './publicBookingService';
import type { MedicalAppointment } from '../types';

describe('ajustesService: quién puede editar', () => {
  it('solo Administrador o maestro, como Conceptos y precios', () => {
    expect(puedeEditarAjustes({ rol: 'Administrador', username: 'Carlos' })).toBe(true);
    expect(puedeEditarAjustes({ rol: 'Administrador', username: 'Dexterh4ck' })).toBe(true);
    expect(puedeEditarAjustes({ appRole: 'maestro' })).toBe(true);
    expect(puedeEditarAjustes({ appRole: 'admin' })).toBe(true);
    expect(puedeEditarAjustes({ isMaster: true })).toBe(true);
    expect(puedeEditarAjustes({ username: 'dexterh4ck@gmail.com' })).toBe(true);
    expect(puedeEditarAjustes({ rol: 'Veterinario', username: 'Veterinario' })).toBe(false);
    expect(puedeEditarAjustes({ rol: 'Recepcion', username: 'Luis' })).toBe(false);
    expect(puedeEditarAjustes({ appRole: 'recepcion' })).toBe(false);
    expect(puedeEditarAjustes(null)).toBe(false);
    expect(puedeEditarAjustes()).toBe(false);
  });
});

describe('ajustesService: borrador local honesto', () => {
  beforeEach(() => {
    localStorage.removeItem(CLAVE_BORRADOR_LOCAL_AJUSTES);
  });

  it('sin borrador devuelve los valores por defecto', () => {
    const carga = cargarAjustesClinica();
    expect(carga.origen).toBe('por-defecto');
    expect(carga.ajustes).toEqual(AJUSTES_POR_DEFECTO);
  });

  it('guarda y vuelve a cargar el borrador de este dispositivo', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.horario.horaApertura = '09:00';
    ajustes.whatsapp.plantillas[0].texto = 'Texto editado en Ajustes.';
    const resultado = guardarBorradorLocalAjustes(ajustes, 'Carlos');
    expect(resultado.ok).toBe(true);
    expect(resultado.mensaje).toContain('en este dispositivo');
    expect(resultado.mensaje).toContain('sincronización entre dispositivos');
    expect(resultado.mensaje).not.toContain('guardado en el servidor');

    const carga = cargarAjustesClinica();
    expect(carga.origen).toBe('borrador-local');
    expect(carga.guardadoPor).toBe('Carlos');
    expect(carga.ajustes.horario.horaApertura).toBe('09:00');
    expect(carga.ajustes.whatsapp.plantillas[0].texto).toBe('Texto editado en Ajustes.');
    expect(obtenerAjustesClinicaVigentes().horario.horaApertura).toBe('09:00');
  });

  it('no guarda ajustes inválidos y devuelve los errores en español', () => {
    const ajustes = clonarAjustesPorDefecto();
    ajustes.horario.horaCierre = '07:00';
    const resultado = guardarBorradorLocalAjustes(ajustes);
    expect(resultado.ok).toBe(false);
    expect(resultado.errores?.['horario.horaCierre']).toContain('después de la hora de apertura');
    expect(localStorage.getItem(CLAVE_BORRADOR_LOCAL_AJUSTES)).toBeNull();
  });

  it('borrador corrupto o de otra versión: valores por defecto con aviso', () => {
    localStorage.setItem(CLAVE_BORRADOR_LOCAL_AJUSTES, '{no es json');
    let carga = cargarAjustesClinica();
    expect(carga.origen).toBe('por-defecto');
    expect(carga.error).toContain('No se pudo leer');

    localStorage.setItem(
      CLAVE_BORRADOR_LOCAL_AJUSTES,
      JSON.stringify({ version: 99, ajustes: {} })
    );
    carga = cargarAjustesClinica();
    expect(carga.origen).toBe('por-defecto');
    expect(carga.error).toContain('versión anterior');
  });

  it('restablecer borra el borrador y vuelve a los valores por defecto', () => {
    guardarBorradorLocalAjustes(clonarAjustesPorDefecto(), 'Carlos');
    const resultado = borrarBorradorLocalAjustes();
    expect(resultado.ok).toBe(true);
    expect(resultado.ajustes).toEqual(AJUSTES_POR_DEFECTO);
    expect(cargarAjustesClinica().origen).toBe('por-defecto');
  });
});

describe('consumidores cableados a la fuente única (sin cambiar el defecto)', () => {
  it('las constantes de siempre conservan su valor', () => {
    expect(CLINIC_OPEN_HOUR).toBe(8);
    expect(CLINIC_CLOSE_HOUR).toBe(19);
    expect(CONSULT_DURATION_MINUTES).toBe(60);
    expect(SLOT_STEP_MINUTES).toBe(30);
    expect(REMINDER_WINDOW_MINUTES).toBe(120);
    expect(UMBRAL_MONTO_ALTO_MXN).toBe(1000);
    expect(UMBRAL_CANCELACIONES_SEMANA).toBe(3);
    expect(UMBRAL_DIFERENCIA_CORTE_MXN).toBe(1000);
    expect(BOOKING_OPEN_MINUTES).toBe(480);
    expect(BOOKING_LAST_START_MINUTES).toBe(1080);
    expect(DURACION_PORTAL).toBe(60);
    expect(CLINICA_POS.nombre).toBe('Clínica Veterinaria Salud Animal');
    expect(CLINICA_POS.telefono).toBe('55 7958 0706');
  });

  it('availabilityService acepta ajustes opcionales (punto de extensión)', () => {
    const lunes = '2026-12-07';
    const domingo = '2026-12-13';
    expect(isClinicClosedDay(domingo)).toBe(true);
    expect(isSlotFree(lunes, '08:00', [])).toBe(true);

    const ajustes = clonarAjustesPorDefecto();
    ajustes.horario.horaApertura = '09:00';
    ajustes.horario.diasConsulta = [0, 1, 2, 3, 4, 5, 6];
    ajustes.horario.duracionCitaMinutos = 30;
    expect(isClinicClosedDay(domingo, ajustes)).toBe(false);
    expect(isSlotFree(lunes, '08:00', [], undefined, ajustes)).toBe(false);
    expect(isSlotFree(lunes, '09:00', [], undefined, ajustes)).toBe(true);
    expect(getFreeSlots(lunes, [], undefined, ajustes)[0]).toBe('09:00');
    expect(formatAvailabilityMessage(domingo, [], ajustes)).toContain('todos los días');
  });

  it('reminderService acepta ventana y datos desde ajustes', () => {
    const cita: MedicalAppointment = {
      id: 'app-1',
      patientId: 'patient-1',
      patientName: 'Rocky',
      species: 'Canino',
      breed: 'Pug',
      ownerName: 'Ana',
      vetName: 'Veterinaria',
      date: '2026-12-08',
      time: '10:00',
      endTime: '11:00',
      reason: 'Consulta',
      status: 'confirmed'
    };
    const ahora = new Date('2026-12-08T07:00:00');
    // A 3 horas: fuera de la ventana por defecto (120 min).
    expect(findAppointmentsNeedingReminder([cita], ahora)).toEqual([]);

    const ajustes = clonarAjustesPorDefecto();
    ajustes.recordatorios.ventanaMinutos = 240;
    ajustes.clinica.telefono = '55 0000 1111';
    expect(findAppointmentsNeedingReminder([cita], ahora, undefined, ajustes)).toEqual([
      cita
    ]);
    const mensaje = buildReminderMessage(cita, ajustes);
    expect(mensaje).toContain('Tel. 55 0000 1111');
    expect(mensaje).toContain('José Bernardo Couto 226, Nezahualcóyotl');
    // Sin ajustes, el mensaje es el de siempre.
    expect(buildReminderMessage(cita)).toContain('Tel. 55 7958 0706');
  });

  it('posService marca sospechosos con los umbrales de ajustes', () => {
    const borrado = {
      tipo: 'borrar_y_cerrar' as const,
      fecha: '2026-12-09',
      trabajador: 'Luis',
      folio: 'CTA-1',
      monto: 800,
      inicioEn: '',
      cierreEn: '',
      sospechoso: false
    };
    expect(esEventoSospechoso(borrado, 0)).toBe(false); // 800 < 1000 por defecto
    expect(
      esEventoSospechoso(borrado, 0, 3, {
        umbralMontoAltoMxn: 500,
        umbralDiferenciaCorteMxn: 1000
      })
    ).toBe(true);

    const corte = {
      tipo: 'corte_con_diferencia' as const,
      fecha: '2026-12-09',
      trabajador: 'Luis',
      folio: 'CTA-2',
      monto: 0,
      diferencia: -300,
      sospechoso: false
    };
    expect(esEventoSospechoso(corte, 0)).toBe(false);
    expect(
      esEventoSospechoso(corte, 0, 3, {
        umbralMontoAltoMxn: 1000,
        umbralDiferenciaCorteMxn: 200
      })
    ).toBe(true);
  });
});
