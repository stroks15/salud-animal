// ============================================================================
// Ajustes centralizados de la Clínica Veterinaria Salud Animal.
//
// FUENTE ÚNICA DE VERDAD de los valores que antes vivían duplicados o fijos
// en varios servicios:
//   - Datos de la clínica (semilla verificada en src/config/clinic.ts).
//   - Horario de consulta Lun–Sáb 08:00–19:00 y duración de cita de
//     60 minutos (antes en availabilityService / publicBookingService /
//     whatsappBotService).
//   - Ventana de recordatorios de 120 minutos (antes en reminderService).
//   - Umbrales antifraude provisionales (antes UMBRAL_MONTO_ALTO_MXN=1000
//     en posTypes y umbralCancelacionesSemana=3 en posService; la
//     diferencia de corte usaba el mismo umbral de monto alto).
//   - Plantillas rápidas de WhatsApp (antes fijas en src/pages/ChatPage.jsx,
//     con rioplatensismos corregidos aquí a español mexicano: «cita» en
//     lugar de «turno», «recoger» en lugar de «retirar»).
//
// Los valores por defecto son EXACTAMENTE los que ya usaba la app: cambiar
// la fuente no cambia el comportamiento. La edición desde la vista de
// Ajustes se guarda hoy como borrador local del dispositivo (ver
// src/domain/services/ajustesService.ts); la sincronización entre
// dispositivos espera la migración propuesta
// docs/migracion-0009-ajustes-clinica.sql (SIN APLICAR).
//
// Este archivo es puro: tipos, valores por defecto, validación en español
// y funciones de formato. No toca red ni almacenamiento.
// ============================================================================

import { CLINIC } from './clinic';

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

/** Día de la semana como lo devuelve Date.getDay(): 0 = domingo … 6 = sábado. */
export type DiaSemana = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface PlantillaWhatsApp {
  id: string;
  titulo: string;
  texto: string;
}

export interface AjustesDatosClinica {
  nombre: string;
  nombreCorto: string;
  direccion: string;
  /** Dirección corta para mensajes de WhatsApp y recordatorios. */
  direccionCorta: string;
  /** Teléfono de contacto, 10 dígitos (se acepta prefijo +52 al validar). */
  telefono: string;
  /** Número de WhatsApp, 10 dígitos (se acepta prefijo +52 al validar). */
  whatsapp: string;
  /** Urgencias las 24 horas, todos los días. */
  urgencias24h: boolean;
  textoUrgencias: string;
}

export interface AjustesHorario {
  /** Hora de apertura de consultas, formato HH:MM de 24 horas. */
  horaApertura: string;
  /** Hora de cierre de consultas, formato HH:MM de 24 horas. */
  horaCierre: string;
  /** Días con consulta (0 = domingo … 6 = sábado). Por defecto Lun–Sáb. */
  diasConsulta: DiaSemana[];
  /** Duración de una cita de consulta, en minutos. */
  duracionCitaMinutos: number;
  /** Paso entre huecos ofrecidos en la agenda, en minutos. */
  pasoHuecosMinutos: number;
}

export interface AjustesRecordatorios {
  /** Cuántos minutos antes de la cita se genera el recordatorio. */
  ventanaMinutos: number;
}

export interface AjustesAntifraude {
  /** Monto (MXN) desde el que un evento se marca como «monto alto». */
  umbralMontoAltoMxn: number;
  /** Cancelaciones por semana desde las que un trabajador se marca. */
  umbralCancelacionesSemana: number;
  /** Diferencia de corte de caja (MXN) desde la que se marca sospechosa. */
  umbralDiferenciaCorteMxn: number;
  /**
   * Los umbrales siguen PROVISIONALES (P7): pendientes de confirmar por
   * Edgar. No presentarlos como decisión cerrada.
   */
  provisional: boolean;
}

export interface AjustesClinica {
  clinica: AjustesDatosClinica;
  horario: AjustesHorario;
  recordatorios: AjustesRecordatorios;
  antifraude: AjustesAntifraude;
  whatsapp: {
    plantillas: PlantillaWhatsApp[];
  };
}

// ---------------------------------------------------------------------------
// Constantes por defecto (los valores que ya usaba la app, sin cambio)
// ---------------------------------------------------------------------------

export const HORA_APERTURA_POR_DEFECTO = '08:00';
export const HORA_CIERRE_POR_DEFECTO = '19:00';
export const DIAS_CONSULTA_POR_DEFECTO: DiaSemana[] = [1, 2, 3, 4, 5, 6]; // Lun–Sáb
export const DURACION_CITA_MINUTOS_POR_DEFECTO = 60;
export const PASO_HUECOS_MINUTOS_POR_DEFECTO = 30;
export const VENTANA_RECORDATORIOS_MINUTOS_POR_DEFECTO = 120;
export const UMBRAL_MONTO_ALTO_MXN_POR_DEFECTO = 1000;
export const UMBRAL_CANCELACIONES_SEMANA_POR_DEFECTO = 3;
/** Hoy la diferencia de corte se marcaba con el mismo umbral de monto alto. */
export const UMBRAL_DIFERENCIA_CORTE_MXN_POR_DEFECTO = UMBRAL_MONTO_ALTO_MXN_POR_DEFECTO;

/**
 * Plantillas rápidas de WhatsApp en español mexicano.
 * Corregidas desde las que vivían en ChatPage.jsx: «turno» → «cita»,
 * «retirada» → «recoger», «contáctanos» → «llámanos o escríbenos»,
 * «quedamos a disposición» → «estamos para ayudarte».
 */
export const PLANTILLAS_WHATSAPP_POR_DEFECTO: PlantillaWhatsApp[] = [
  {
    id: 'recordatorio-vacuna',
    titulo: '💉 Recordatorio de vacuna',
    texto:
      '¡Hola! Te escribimos de Salud Animal para recordarte que tu mascota tiene pendiente su vacunación este mes. Por favor llámanos o escríbenos para agendar su cita.'
  },
  {
    id: 'confirmacion-cita',
    titulo: '📅 Confirmación de cita',
    texto:
      '¡Hola! Confirmamos tu cita en Salud Animal para el día de hoy. Te esperamos a la hora programada.'
  },
  {
    id: 'aviso-alta',
    titulo: '🐾 Aviso de alta',
    texto:
      '¡Hola! Te avisamos que tu mascota ya terminó su atención o estética y ya puedes pasar a recogerla a la clínica.'
  },
  {
    id: 'consulta-control',
    titulo: '📋 Consulta de control',
    texto:
      '¡Hola! ¿Cómo se encuentra tu mascota después de la consulta de los últimos días? Estamos para ayudarte con cualquier duda.'
  }
];

export const AJUSTES_POR_DEFECTO: AjustesClinica = {
  clinica: {
    nombre: CLINIC.name,
    nombreCorto: CLINIC.shortName,
    direccion: CLINIC.address,
    direccionCorta: 'José Bernardo Couto 226, Nezahualcóyotl',
    telefono: CLINIC.phone,
    whatsapp: CLINIC.whatsapp,
    urgencias24h: true,
    textoUrgencias: CLINIC.hours
  },
  horario: {
    horaApertura: HORA_APERTURA_POR_DEFECTO,
    horaCierre: HORA_CIERRE_POR_DEFECTO,
    diasConsulta: [...DIAS_CONSULTA_POR_DEFECTO],
    duracionCitaMinutos: DURACION_CITA_MINUTOS_POR_DEFECTO,
    pasoHuecosMinutos: PASO_HUECOS_MINUTOS_POR_DEFECTO
  },
  recordatorios: {
    ventanaMinutos: VENTANA_RECORDATORIOS_MINUTOS_POR_DEFECTO
  },
  antifraude: {
    umbralMontoAltoMxn: UMBRAL_MONTO_ALTO_MXN_POR_DEFECTO,
    umbralCancelacionesSemana: UMBRAL_CANCELACIONES_SEMANA_POR_DEFECTO,
    umbralDiferenciaCorteMxn: UMBRAL_DIFERENCIA_CORTE_MXN_POR_DEFECTO,
    provisional: true
  },
  whatsapp: {
    plantillas: PLANTILLAS_WHATSAPP_POR_DEFECTO.map((p) => ({ ...p }))
  }
};

/** Copia profunda de los valores por defecto (para editar sin mutarlos). */
export function clonarAjustesPorDefecto(): AjustesClinica {
  return JSON.parse(JSON.stringify(AJUSTES_POR_DEFECTO)) as AjustesClinica;
}

/** Copia profunda de unos ajustes cualesquiera. */
export function clonarAjustes(ajustes: AjustesClinica): AjustesClinica {
  return JSON.parse(JSON.stringify(ajustes)) as AjustesClinica;
}

// ---------------------------------------------------------------------------
// Funciones puras de formato y horario
// ---------------------------------------------------------------------------

export const NOMBRES_DIAS: Record<DiaSemana, string> = {
  0: 'domingo',
  1: 'lunes',
  2: 'martes',
  3: 'miércoles',
  4: 'jueves',
  5: 'viernes',
  6: 'sábado'
};

const NOMBRES_DIAS_CORTOS: Record<DiaSemana, string> = {
  0: 'dom',
  1: 'lun',
  2: 'mar',
  3: 'mié',
  4: 'jue',
  5: 'vie',
  6: 'sáb'
};

/** '08:30' → 510. Devuelve NaN si el formato no es HH:MM válido. */
export function horaAMinutos(hora: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((hora || '').trim());
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 510 → '08:30'. */
export function minutosAHora(minutos: number): string {
  const total = ((Math.round(minutos) % 1440) + 1440) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function esHoraValida(hora: string): boolean {
  return !isNaN(horaAMinutos(hora));
}

/**
 * Texto de los días de consulta en español, p. ej. «de lunes a sábado»
 * cuando son días consecutivos, o «lunes, miércoles y viernes» si no.
 */
export function textoDiasConsulta(dias: DiaSemana[]): string {
  const ordenados = [...new Set(dias)].sort((a, b) => {
    // Semana empezando en lunes para que «lunes a sábado» se lea natural.
    const orden = (d: DiaSemana) => (d === 0 ? 7 : d);
    return orden(a) - orden(b);
  });
  if (ordenados.length === 0) return 'sin días de consulta';
  if (ordenados.length === 7) return 'todos los días';
  const orden = (d: DiaSemana) => (d === 0 ? 7 : d);
  const consecutivos = ordenados.every(
    (d, i) => i === 0 || orden(d) === orden(ordenados[i - 1]) + 1
  );
  if (consecutivos && ordenados.length >= 3) {
    return `de ${NOMBRES_DIAS[ordenados[0]]} a ${NOMBRES_DIAS[ordenados[ordenados.length - 1]]}`;
  }
  const nombres = ordenados.map((d) => NOMBRES_DIAS[d]);
  if (nombres.length === 1) return `los ${nombres[0]}`;
  return `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;
}

/** Etiqueta corta de un día, p. ej. «lun». */
export function etiquetaDiaCorta(dia: DiaSemana): string {
  return NOMBRES_DIAS_CORTOS[dia];
}

/**
 * Texto del horario de consulta, p. ej.
 * «de lunes a sábado de 08:00 a 19:00».
 */
export function textoHorarioConsulta(
  ajustes: Pick<AjustesClinica, 'horario'> = AJUSTES_POR_DEFECTO
): string {
  const { horaApertura, horaCierre, diasConsulta } = ajustes.horario;
  return `${textoDiasConsulta(diasConsulta)} de ${horaApertura} a ${horaCierre}`;
}

/** ¿Ese día de la semana tiene consultas según los ajustes? */
export function esDiaDeConsulta(
  dia: DiaSemana,
  ajustes: Pick<AjustesClinica, 'horario'> = AJUSTES_POR_DEFECTO
): boolean {
  return ajustes.horario.diasConsulta.includes(dia);
}

/** Solo dígitos de un teléfono, quitando el prefijo 52 si viene con él. */
export function digitosTelefonoMx(telefono: string): string {
  const digitos = (telefono || '').replace(/\D/g, '');
  if (digitos.length === 12 && digitos.startsWith('52')) return digitos.slice(2);
  if (digitos.length === 13 && digitos.startsWith('521')) return digitos.slice(3);
  return digitos;
}

/**
 * Teléfono mexicano formateado en grupos de 2-4-4, p. ej. «55 7958 0706».
 * Si no son 10 dígitos devuelve el texto tal cual, sin inventar formato.
 */
export function formatearTelefonoMx(telefono: string): string {
  const digitos = digitosTelefonoMx(telefono);
  if (digitos.length !== 10) return (telefono || '').trim();
  return `${digitos.slice(0, 2)} ${digitos.slice(2, 6)} ${digitos.slice(6)}`;
}

/** Enlace tel: con código de país, p. ej. «tel:+525579580706». */
export function telefonoHrefMx(telefono: string): string {
  const digitos = digitosTelefonoMx(telefono);
  return digitos.length === 10 ? `tel:+52${digitos}` : `tel:${(telefono || '').trim()}`;
}

/** Enlace de WhatsApp, p. ej. «https://wa.me/525579580706». */
export function whatsappUrlMx(whatsapp: string): string {
  const digitos = digitosTelefonoMx(whatsapp);
  return digitos.length === 10 ? `https://wa.me/52${digitos}` : 'https://wa.me/';
}

// ---------------------------------------------------------------------------
// Normalización: completa lo que falte con los valores por defecto
// ---------------------------------------------------------------------------

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function textoSiValido(valor: unknown, porDefecto: string): string {
  return typeof valor === 'string' && valor.trim() !== '' ? valor : porDefecto;
}

function numeroSiValido(valor: unknown, porDefecto: number): number {
  return typeof valor === 'number' && isFinite(valor) ? valor : porDefecto;
}

/**
 * Toma un objeto parcial o desconocido (borrador local, o mañana el jsonb
 * de la base) y devuelve unos ajustes completos: lo que falte o venga con
 * tipo incorrecto se completa con el valor por defecto. Nunca lanza.
 * Ojo: normalizar no es validar; para guardar se usa validarAjustesClinica.
 */
export function normalizarAjustesClinica(entrada: unknown): AjustesClinica {
  const base = clonarAjustesPorDefecto();
  if (!esObjeto(entrada)) return base;

  const clinica = esObjeto(entrada.clinica) ? entrada.clinica : {};
  base.clinica = {
    nombre: textoSiValido(clinica.nombre, base.clinica.nombre),
    nombreCorto: textoSiValido(clinica.nombreCorto, base.clinica.nombreCorto),
    direccion: textoSiValido(clinica.direccion, base.clinica.direccion),
    direccionCorta: textoSiValido(clinica.direccionCorta, base.clinica.direccionCorta),
    telefono: textoSiValido(clinica.telefono, base.clinica.telefono),
    whatsapp: textoSiValido(clinica.whatsapp, base.clinica.whatsapp),
    urgencias24h:
      typeof clinica.urgencias24h === 'boolean'
        ? clinica.urgencias24h
        : base.clinica.urgencias24h,
    textoUrgencias: textoSiValido(clinica.textoUrgencias, base.clinica.textoUrgencias)
  };

  const horario = esObjeto(entrada.horario) ? entrada.horario : {};
  const diasCrudos = Array.isArray(horario.diasConsulta) ? horario.diasConsulta : null;
  const dias = diasCrudos
    ? [...new Set(diasCrudos.filter(
        (d): d is DiaSemana =>
          typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6
      ))].sort((a, b) => a - b)
    : null;
  base.horario = {
    horaApertura: textoSiValido(horario.horaApertura, base.horario.horaApertura),
    horaCierre: textoSiValido(horario.horaCierre, base.horario.horaCierre),
    diasConsulta: dias && dias.length > 0 ? dias : base.horario.diasConsulta,
    duracionCitaMinutos: numeroSiValido(
      horario.duracionCitaMinutos,
      base.horario.duracionCitaMinutos
    ),
    pasoHuecosMinutos: numeroSiValido(
      horario.pasoHuecosMinutos,
      base.horario.pasoHuecosMinutos
    )
  };

  const recordatorios = esObjeto(entrada.recordatorios) ? entrada.recordatorios : {};
  base.recordatorios = {
    ventanaMinutos: numeroSiValido(
      recordatorios.ventanaMinutos,
      base.recordatorios.ventanaMinutos
    )
  };

  const antifraude = esObjeto(entrada.antifraude) ? entrada.antifraude : {};
  base.antifraude = {
    umbralMontoAltoMxn: numeroSiValido(
      antifraude.umbralMontoAltoMxn,
      base.antifraude.umbralMontoAltoMxn
    ),
    umbralCancelacionesSemana: numeroSiValido(
      antifraude.umbralCancelacionesSemana,
      base.antifraude.umbralCancelacionesSemana
    ),
    umbralDiferenciaCorteMxn: numeroSiValido(
      antifraude.umbralDiferenciaCorteMxn,
      base.antifraude.umbralDiferenciaCorteMxn
    ),
    provisional:
      typeof antifraude.provisional === 'boolean'
        ? antifraude.provisional
        : base.antifraude.provisional
  };

  const whatsapp = esObjeto(entrada.whatsapp) ? entrada.whatsapp : {};
  if (Array.isArray(whatsapp.plantillas)) {
    const plantillas = whatsapp.plantillas
      .filter(esObjeto)
      .map((p, i) => ({
        id: textoSiValido(p.id, `plantilla-${i + 1}`),
        titulo: typeof p.titulo === 'string' ? p.titulo : '',
        texto: typeof p.texto === 'string' ? p.texto : ''
      }))
      .filter((p) => p.titulo.trim() !== '' || p.texto.trim() !== '');
    if (plantillas.length > 0) base.whatsapp.plantillas = plantillas;
  }

  return base;
}

// ---------------------------------------------------------------------------
// Validación en español
// ---------------------------------------------------------------------------

export interface ResultadoValidacionAjustes {
  valido: boolean;
  /** Errores por campo, con clave de ruta: p. ej. «horario.horaCierre». */
  errores: Record<string, string>;
}

function esEnteroEnRango(valor: number, minimo: number, maximo: number): boolean {
  return Number.isInteger(valor) && valor >= minimo && valor <= maximo;
}

/**
 * Valida unos ajustes completos antes de guardarlos. Devuelve todos los
 * errores juntos, en español, para mostrarlos campo por campo.
 */
export function validarAjustesClinica(ajustes: AjustesClinica): ResultadoValidacionAjustes {
  const errores: Record<string, string> = {};
  const { clinica, horario, recordatorios, antifraude, whatsapp } = ajustes;

  if (!clinica.nombre.trim() || clinica.nombre.trim().length < 3) {
    errores['clinica.nombre'] = 'Escribe el nombre de la clínica.';
  }
  if (!clinica.nombreCorto.trim()) {
    errores['clinica.nombreCorto'] = 'Escribe el nombre corto de la clínica.';
  }
  if (!clinica.direccion.trim() || clinica.direccion.trim().length < 10) {
    errores['clinica.direccion'] = 'Escribe la dirección completa de la clínica.';
  }
  if (!clinica.direccionCorta.trim()) {
    errores['clinica.direccionCorta'] =
      'Escribe la dirección corta que va en los mensajes, por ejemplo «José Bernardo Couto 226, Nezahualcóyotl».';
  }
  if (digitosTelefonoMx(clinica.telefono).length !== 10) {
    errores['clinica.telefono'] =
      'Escribe un teléfono de 10 dígitos, por ejemplo 55 7958 0706.';
  }
  if (digitosTelefonoMx(clinica.whatsapp).length !== 10) {
    errores['clinica.whatsapp'] =
      'Escribe el número de WhatsApp de 10 dígitos, por ejemplo 55 7958 0706.';
  }
  if (clinica.urgencias24h && !clinica.textoUrgencias.trim()) {
    errores['clinica.textoUrgencias'] =
      'Escribe el texto de urgencias, por ejemplo «Urgencias 24 horas, todos los días».';
  }

  const apertura = horaAMinutos(horario.horaApertura);
  const cierre = horaAMinutos(horario.horaCierre);
  if (isNaN(apertura)) {
    errores['horario.horaApertura'] = 'Escribe la hora de apertura en formato HH:MM.';
  }
  if (isNaN(cierre)) {
    errores['horario.horaCierre'] = 'Escribe la hora de cierre en formato HH:MM.';
  }
  if (!isNaN(apertura) && !isNaN(cierre) && cierre <= apertura) {
    errores['horario.horaCierre'] =
      'La hora de cierre debe ser después de la hora de apertura.';
  }
  if (
    !Array.isArray(horario.diasConsulta) ||
    horario.diasConsulta.length === 0 ||
    horario.diasConsulta.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
  ) {
    errores['horario.diasConsulta'] = 'Elige al menos un día de consulta.';
  }
  if (!esEnteroEnRango(horario.duracionCitaMinutos, 10, 240)) {
    errores['horario.duracionCitaMinutos'] =
      'La duración de la cita debe ser de 10 a 240 minutos.';
  }
  if (!esEnteroEnRango(horario.pasoHuecosMinutos, 5, 120)) {
    errores['horario.pasoHuecosMinutos'] =
      'El paso entre horarios debe ser de 5 a 120 minutos.';
  }
  if (
    !isNaN(apertura) &&
    !isNaN(cierre) &&
    cierre > apertura &&
    esEnteroEnRango(horario.duracionCitaMinutos, 10, 240) &&
    horario.duracionCitaMinutos > cierre - apertura
  ) {
    errores['horario.duracionCitaMinutos'] =
      'La duración de la cita no cabe dentro del horario de consulta.';
  }

  if (!esEnteroEnRango(recordatorios.ventanaMinutos, 15, 7 * 24 * 60)) {
    errores['recordatorios.ventanaMinutos'] =
      'La ventana de recordatorios debe ser de 15 minutos a 7 días (10080 minutos).';
  }

  if (!(antifraude.umbralMontoAltoMxn > 0) || !isFinite(antifraude.umbralMontoAltoMxn)) {
    errores['antifraude.umbralMontoAltoMxn'] =
      'Escribe un monto alto mayor que cero, en pesos.';
  }
  if (!esEnteroEnRango(antifraude.umbralCancelacionesSemana, 1, 50)) {
    errores['antifraude.umbralCancelacionesSemana'] =
      'Escribe un número entero de cancelaciones por semana, de 1 a 50.';
  }
  if (
    !(antifraude.umbralDiferenciaCorteMxn > 0) ||
    !isFinite(antifraude.umbralDiferenciaCorteMxn)
  ) {
    errores['antifraude.umbralDiferenciaCorteMxn'] =
      'Escribe una diferencia de corte mayor que cero, en pesos.';
  }

  const plantillas = whatsapp?.plantillas;
  if (!Array.isArray(plantillas) || plantillas.length === 0) {
    errores['whatsapp.plantillas'] = 'Deja al menos una plantilla de WhatsApp.';
  } else {
    const ids = new Set<string>();
    plantillas.forEach((plantilla, i) => {
      if (!plantilla.titulo.trim()) {
        errores[`whatsapp.plantillas.${i}.titulo`] =
          `Escribe el título de la plantilla ${i + 1}.`;
      }
      if (!plantilla.texto.trim()) {
        errores[`whatsapp.plantillas.${i}.texto`] =
          `Escribe el texto de la plantilla ${i + 1}.`;
      } else if (plantilla.texto.length > 1000) {
        errores[`whatsapp.plantillas.${i}.texto`] =
          `El texto de la plantilla ${i + 1} es muy largo: máximo 1000 caracteres.`;
      }
      if (ids.has(plantilla.id)) {
        errores[`whatsapp.plantillas.${i}.titulo`] =
          'Hay dos plantillas con el mismo identificador; cambia una de las dos.';
      }
      ids.add(plantilla.id);
    });
  }

  return { valido: Object.keys(errores).length === 0, errores };
}
