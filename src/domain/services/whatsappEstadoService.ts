/**
 * Estado de conexión de WhatsApp, en lenguaje para el personal.
 *
 * Tres modos, sin jerga de desarrollo en pantalla:
 * - `servidor`: el bot/envío automático vive en servidor (Edge Functions
 *   `evolution-webhook` y `whatsapp-outbox-worker` con secretos de
 *   Supabase). El navegador no necesita ni debe tener la clave de
 *   Evolution. Se anuncia con VITE_WHATSAPP_SERVER_BOT_ENABLED=true,
 *   que NO es un secreto: solo dice «ya está en servidor».
 * - `navegador`: legado. Las variables VITE_EVOLUTION_* están presentes
 *   y esta pantalla habla directo con Evolution. La clave queda visible
 *   en el navegador, por eso la ruta vigente es migrar a servidor y
 *   retirar esas variables (ver docs/WHATSAPP-ESTADO-Y-CONEXION.md).
 * - `bandeja`: sin envío automático. Nada se pierde ni se finge enviado:
 *   recordatorios y avisos quedan en la bandeja de salida para enviarlos
 *   por wa.me con el mensaje prellenado o copiarlos.
 *
 * Este módulo solo lee PRESENCIA de variables, nunca expone valores.
 */

export type ModoWhatsApp = 'servidor' | 'navegador' | 'bandeja';

/**
 * WhatsApp Web oficial, para trabajar manual lado a lado con la app:
 * copiar el mensaje de la bandeja de salida y pegarlo ahí. La app NO
 * lee ni envía sola desde WhatsApp Web (no hay conexión oficial para
 * eso); el envío automático requiere el servidor con QR.
 */
export const URL_WHATSAPP_WEB = 'https://web.whatsapp.com/';

export const TEXTO_WHATSAPP_WEB_MANUAL =
  'Trabajo manual lado a lado: copia el mensaje de la bandeja de salida y pégalo en WhatsApp Web. La app no lee ni envía sola desde ahí.';

export interface EstadoWhatsApp {
  modo: ModoWhatsApp;
  /** true solo si los mensajes salen solos, sin que el personal los mande. */
  envioAutomatico: boolean;
  titulo: string;
  descripcion: string;
}

type EntornoWhatsApp = Record<string, string | undefined>;

const presente = (valor: string | undefined): boolean =>
  typeof valor === 'string' && valor.trim() !== '';

export function obtenerEstadoWhatsApp(
  env: EntornoWhatsApp = import.meta.env as EntornoWhatsApp
): EstadoWhatsApp {
  if (env.VITE_WHATSAPP_SERVER_BOT_ENABLED === 'true') {
    return {
      modo: 'servidor',
      envioAutomatico: true,
      titulo: 'WhatsApp automático en servidor',
      descripcion:
        'El bot y los envíos automáticos trabajan en el servidor, sin depender de que esta pantalla esté abierta.'
    };
  }

  const navegadorConfigurado =
    presente(env.VITE_EVOLUTION_API_URL) &&
    presente(env.VITE_EVOLUTION_API_KEY) &&
    presente(env.VITE_EVOLUTION_INSTANCE);

  if (navegadorConfigurado) {
    return {
      modo: 'navegador',
      envioAutomatico: true,
      titulo: 'WhatsApp conectado en este navegador',
      descripcion:
        'Los mensajes se envían desde esta pantalla mientras esté abierta. La conexión definitiva es en servidor, para que funcione 24/7.'
    };
  }

  return {
    modo: 'bandeja',
    envioAutomatico: false,
    titulo: 'WhatsApp automático aún no conectado',
    descripcion:
      'Los mensajes quedan en la bandeja de salida para enviarlos por wa.me o copiarlos. Nada se marca como enviado hasta que salga de verdad.'
  };
}

/**
 * Enlace wa.me con mensaje prellenado. Acepta teléfono mexicano de 10
 * dígitos (antepone 52) o ya con lada internacional. Sin teléfono válido
 * devuelve el enlace genérico de WhatsApp con el texto, nunca un número
 * inventado.
 */
export function construirEnlaceWaMe(
  telefono: string | null | undefined,
  mensaje?: string
): string {
  const digitos = String(telefono ?? '').replace(/\D/g, '');
  const numero =
    digitos.length === 10 ? `52${digitos}` : digitos.length >= 11 ? digitos : '';
  const base = numero ? `https://wa.me/${numero}` : 'https://wa.me/';
  return mensaje ? `${base}?text=${encodeURIComponent(mensaje)}` : base;
}
