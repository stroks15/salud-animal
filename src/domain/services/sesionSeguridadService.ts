// Seguridad de sesión en este equipo: cierre por inactividad configurable,
// descripción del dispositivo (sin geolocalización) y registro local del
// último acceso. Nada de esto sustituye la seguridad del servidor (RLS,
// roles en app_metadata y auditoría): si alguien comparte su clave, el
// servidor no puede distinguirlo de la persona real sin la migración
// propuesta de sesiones/dispositivos (docs/migracion-0011-*.sql).

export const OPCIONES_INACTIVIDAD_MINUTOS = [0, 5, 10, 15, 30, 60] as const;
export const INACTIVIDAD_POR_DEFECTO_MINUTOS = 15;
export const CLAVE_INACTIVIDAD = 'salud_animal_cierre_inactividad_minutos_v1';
export const CLAVE_ULTIMO_ACCESO = 'salud_animal_ultimo_acceso_equipo_v1';

export function normalizarInactividad(valor: unknown): number {
  const n = typeof valor === 'number' ? valor : Number(valor);
  return (OPCIONES_INACTIVIDAD_MINUTOS as readonly number[]).includes(n)
    ? n
    : INACTIVIDAD_POR_DEFECTO_MINUTOS;
}

export function cargarInactividad(storage: Pick<Storage, 'getItem'> | null): number {
  try {
    const crudo = storage?.getItem(CLAVE_INACTIVIDAD);
    return crudo == null ? INACTIVIDAD_POR_DEFECTO_MINUTOS : normalizarInactividad(crudo);
  } catch {
    return INACTIVIDAD_POR_DEFECTO_MINUTOS;
  }
}

export function guardarInactividad(
  storage: Pick<Storage, 'setItem'> | null,
  minutos: number,
): number {
  const normalizado = normalizarInactividad(minutos);
  try {
    storage?.setItem(CLAVE_INACTIVIDAD, String(normalizado));
  } catch {
    /* almacenamiento bloqueado: vale solo para esta sesión */
  }
  return normalizado;
}

/** Milisegundos hasta cerrar; 0 = desactivado. Aviso 60 s antes. */
export function tiemposInactividad(minutos: number): { avisoMs: number; cierreMs: number } {
  const m = normalizarInactividad(minutos);
  if (m === 0) return { avisoMs: 0, cierreMs: 0 };
  const cierreMs = m * 60_000;
  return { avisoMs: Math.max(0, cierreMs - 60_000), cierreMs };
}

export interface DescripcionEquipo {
  sistema: string;
  navegador: string;
  resumen: string;
}

/** Describe el equipo desde el userAgent. Sin ubicación ni huella digital. */
export function describirEquipo(userAgent: string): DescripcionEquipo {
  const ua = userAgent || '';
  const sistema = /iPhone/i.test(ua)
    ? 'iPhone'
    : /iPad/i.test(ua)
      ? 'iPad'
      : /Android/i.test(ua)
        ? 'Android'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Macintosh|Mac OS/i.test(ua)
            ? 'Mac'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Equipo desconocido';
  const navegador = /Edg\//i.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/i.test(ua)
      ? 'Opera'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Chrome\/|Chromium\//i.test(ua)
          ? 'Chrome'
          : /Safari\//i.test(ua)
            ? 'Safari'
            : 'Navegador desconocido';
  return { sistema, navegador, resumen: `${sistema} · ${navegador}` };
}

export interface UltimoAccesoEquipo {
  usuario: string;
  equipo: string;
  fechaIso: string;
}

export function registrarAccesoEquipo(
  storage: Pick<Storage, 'setItem'> | null,
  usuario: string,
  userAgent: string,
  ahora: Date = new Date(),
): UltimoAccesoEquipo {
  const acceso: UltimoAccesoEquipo = {
    usuario,
    equipo: describirEquipo(userAgent).resumen,
    fechaIso: ahora.toISOString(),
  };
  try {
    storage?.setItem(CLAVE_ULTIMO_ACCESO, JSON.stringify(acceso));
  } catch {
    /* sin almacenamiento: no se registra */
  }
  return acceso;
}

export function leerUltimoAccesoEquipo(
  storage: Pick<Storage, 'getItem'> | null,
): UltimoAccesoEquipo | null {
  try {
    const crudo = storage?.getItem(CLAVE_ULTIMO_ACCESO);
    if (!crudo) return null;
    const parsed = JSON.parse(crudo) as Partial<UltimoAccesoEquipo>;
    if (!parsed.usuario || !parsed.equipo || !parsed.fechaIso) return null;
    return { usuario: parsed.usuario, equipo: parsed.equipo, fechaIso: parsed.fechaIso };
  } catch {
    return null;
  }
}
