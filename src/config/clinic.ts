// Datos de la Clínica Veterinaria Salud Animal, verificados en su ficha de
// Google Maps el 8 de diciembre de 2026:
// https://maps.app.goo.gl/WHg2VspmeGKHDkxG7
// Valoración 4.7 con 32 reseñas. Urgencias 24 horas, todos los días.
export const CLINIC = {
  name: 'Clínica Veterinaria Salud Animal',
  shortName: 'Salud Animal',
  tagline: 'Urgencias veterinarias 24 horas',
  address:
    'José Bernardo Couto 226, México segunda sección, 57620 Cdad. Nezahualcóyotl, Méx., México',
  phone: '55 7958 0706',
  phoneHref: 'tel:+525579580706',
  whatsapp: '5579580706',
  whatsappUrl: 'https://wa.me/525579580706',
  hours: 'Abierto las 24 horas, todos los días',
  rating: 4.7,
  reviews: 32,
  facebook: 'https://www.facebook.com/profile.php?id=100092341173625',
  mapsUrl:
    'https://www.google.com/maps/place/Cl%C3%ADnica+Veterinaria+Salud+Animal/@19.4070656,-99.0400799,17z/data=!3m1!4b1!4m6!3m5!1s0x85d1fd5386e70f67:0x2dc5efd6881e7e5a!8m2!3d19.4070656!4d-99.0400799!16s%2Fg%2F11rjs2qprq',
  mapsShortUrl: 'https://maps.app.goo.gl/WHg2VspmeGKHDkxG7',
  lat: 19.4070656,
  lng: -99.0400799,
  services: [
    'Urgencias 24 hrs',
    'Servicio de esterilización',
    'Consultas',
    'Vacunación',
    'Peluquería',
    'Tienda de alimentos y accesorios'
  ],
  currency: 'MXN',
  locale: 'es-MX'
} as const;

/** Formatea un monto en pesos mexicanos, ej. $1,234.50 */
export function formatMXN(amount: number | undefined | null): string {
  const value = typeof amount === 'number' && !isNaN(amount) ? amount : 0;
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN'
  }).format(value);
}

/** Fecha corta en español de México, ej. 8 dic 2026 */
export function formatDateMX(isoDate: string | undefined | null): string {
  if (!isoDate) return '';
  const d = new Date(isoDate.length <= 10 ? `${isoDate}T12:00:00` : isoDate);
  if (isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(d);
}
