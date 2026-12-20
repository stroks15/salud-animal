import { describe, it, expect, beforeEach } from 'vitest';
import {
  construirEnlaceWaMe,
  obtenerEstadoWhatsApp,
  TEXTO_WHATSAPP_WEB_MANUAL,
  URL_WHATSAPP_WEB
} from './whatsappEstadoService';
import {
  clearOutbox,
  listOutboxMessages,
  processOutbox,
  queueOutboxMessage
} from './reminderService';

describe('obtenerEstadoWhatsApp', () => {
  it('sin variables: modo bandeja, sin aviso de desarrollo ni jerga técnica', () => {
    const estado = obtenerEstadoWhatsApp({});
    expect(estado.modo).toBe('bandeja');
    expect(estado.envioAutomatico).toBe(false);
    expect(estado.titulo).toBe('WhatsApp automático aún no conectado');
    expect(estado.descripcion).toContain('bandeja de salida');
    expect(estado.descripcion).toContain('wa.me');
    const textoVisible = `${estado.titulo} ${estado.descripcion}`;
    expect(textoVisible).not.toMatch(/desarrollo|variables|Evolution|VITE_/i);
  });

  it('configuración parcial en navegador sigue en bandeja (no finge conexión)', () => {
    const estado = obtenerEstadoWhatsApp({
      VITE_EVOLUTION_API_URL: 'https://evolution.ejemplo.test'
    });
    expect(estado.modo).toBe('bandeja');
    expect(estado.envioAutomatico).toBe(false);
  });

  it('con configuración de servidor presente el estado cambia a servidor', () => {
    const estado = obtenerEstadoWhatsApp({
      VITE_WHATSAPP_SERVER_BOT_ENABLED: 'true'
    });
    expect(estado.modo).toBe('servidor');
    expect(estado.envioAutomatico).toBe(true);
    expect(estado.titulo).toContain('servidor');
  });

  it('servidor manda aunque queden variables legadas de navegador', () => {
    const estado = obtenerEstadoWhatsApp({
      VITE_WHATSAPP_SERVER_BOT_ENABLED: 'true',
      VITE_EVOLUTION_API_URL: 'https://evolution.ejemplo.test',
      VITE_EVOLUTION_API_KEY: 'clave-de-prueba',
      VITE_EVOLUTION_INSTANCE: 'Salud Animal'
    });
    expect(estado.modo).toBe('servidor');
  });

  it('legado completo en navegador se reporta como navegador', () => {
    const estado = obtenerEstadoWhatsApp({
      VITE_EVOLUTION_API_URL: 'https://evolution.ejemplo.test',
      VITE_EVOLUTION_API_KEY: 'clave-de-prueba',
      VITE_EVOLUTION_INSTANCE: 'Salud Animal'
    });
    expect(estado.modo).toBe('navegador');
    expect(estado.envioAutomatico).toBe(true);
    // Nunca se expone el valor de la clave en el estado visible.
    expect(JSON.stringify(estado)).not.toContain('clave-de-prueba');
  });
});

describe('construirEnlaceWaMe', () => {
  it('teléfono mexicano de 10 dígitos: antepone 52 y prellena el mensaje', () => {
    expect(construirEnlaceWaMe('55 7958 0706', 'Hola, te escribimos de Salud Animal')).toBe(
      'https://wa.me/525579580706?text=Hola%2C%20te%20escribimos%20de%20Salud%20Animal'
    );
  });

  it('teléfono ya con lada internacional se respeta', () => {
    expect(construirEnlaceWaMe('525579580706')).toBe('https://wa.me/525579580706');
  });

  it('sin teléfono válido no inventa número', () => {
    expect(construirEnlaceWaMe('', 'Hola')).toBe('https://wa.me/?text=Hola');
    expect(construirEnlaceWaMe(null)).toBe('https://wa.me/');
  });
});

describe('bandeja de salida sin WhatsApp automático', () => {
  beforeEach(() => {
    clearOutbox();
  });

  it('el mensaje queda pendiente y processOutbox sin configurar no lo marca enviado', async () => {
    queueOutboxMessage({
      kind: 'recordatorio',
      phone: '525579580706',
      message: 'Recordatorio de cita de Firulais mañana a las 10:00.',
      patientName: 'Firulais'
    });
    let envioIntentado = false;
    const resultado = await processOutbox(async () => {
      envioIntentado = true;
    }, false);
    expect(envioIntentado).toBe(false);
    expect(resultado.sent).toBe(0);
    const [mensaje] = listOutboxMessages();
    expect(mensaje.status).toBe('pendiente');
    // Y sale por wa.me con el texto prellenado.
    expect(construirEnlaceWaMe(mensaje.phone, mensaje.message)).toContain(
      'https://wa.me/525579580706?text=Recordatorio'
    );
  });
});

describe('botón Abrir WhatsApp Web', () => {
  it('apunta al WhatsApp Web oficial', () => {
    expect(URL_WHATSAPP_WEB).toBe('https://web.whatsapp.com/');
  });

  it('el texto es honesto: manual, la app no lee ni envía sola', () => {
    expect(TEXTO_WHATSAPP_WEB_MANUAL).toContain('manual');
    expect(TEXTO_WHATSAPP_WEB_MANUAL).toContain('no lee ni envía sola');
    expect(TEXTO_WHATSAPP_WEB_MANUAL).not.toMatch(/automático|Evolution|variables/i);
  });
});
