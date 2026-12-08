/**
 * Enlaces directos a WhatsApp (wa.me) desde el número de la clínica.
 * No usa la Evolution API ni ningún servicio de mensajería: es un enlace
 * https://wa.me/<teléfono> que se abre en una pestaña nueva.
 */

/**
 * Normaliza un teléfono mexicano para wa.me.
 * - Quita todo lo que no sea dígito.
 * - Si quedan 10 dígitos (número local), antepone `521` (México + móvil).
 * - Si ya empieza con `52` (12 dígitos) o `521` (13 dígitos), se usa tal cual.
 * - Sin dígitos o con menos de 10 dígitos, devuelve '' (número no válido).
 */
export function normalizeMexicanPhone(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return '';
  if (digits.length === 10) return `521${digits}`;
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
