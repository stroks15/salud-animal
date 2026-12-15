/**
 * Enlaces directos a WhatsApp (wa.me) desde el número de la clínica.
 * No usa la Evolution API ni ningún servicio de mensajería: es un enlace
 * https://wa.me/<teléfono> que se abre en una pestaña nueva.
 */

/**
 * Normaliza un teléfono mexicano para wa.me.
 * - Quita todo lo que no sea dígito.
 * - Si quedan 10 dígitos (número local), antepone `52` (México), igual
 *   que el resto del sistema (PrescriptionModal, whatsappSyncService).
 * - Si ya empieza con `52` (12 dígitos), se usa tal cual.
 * - Un número con `521` + 10 dígitos (13 dígitos, formato móvil antiguo)
 *   se normaliza a `52` + 10 dígitos.
 * - Sin dígitos o con menos de 10 dígitos, devuelve '' (número no válido).
 */
export function normalizeMexicanPhone(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return '';
  if (digits.length === 10) return `52${digits}`;
  if (digits.length === 13 && digits.startsWith('521')) return `52${digits.slice(3)}`;
  return digits;
}

/** Mensaje prellenado de la clínica para el tutor. */
export function buildWhatsAppMessage(tutorName: string, petName?: string): string {
  const base = `Hola ${tutorName}, le escribe la Clínica Veterinaria Salud Animal`;
  return petName ? `${base} sobre ${petName}.` : `${base}.`;
}

/**
 * Construye el enlace `https://wa.me/<teléfono>?text=<mensaje>` con el
 * mensaje prellenado codificado. Devuelve `null` si el tutor no tiene
 * un teléfono válido (en ese caso el botón no debe mostrarse).
 */
export function buildWhatsAppUrl(
  phone: string | undefined | null,
  tutorName: string,
  petName?: string
): string | null {
  const normalized = normalizeMexicanPhone(phone);
  if (!normalized) return null;
  const message = buildWhatsAppMessage(tutorName, petName);
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
