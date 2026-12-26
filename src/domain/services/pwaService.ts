// Instalación PWA adaptada al equipo. Lógica pura y comprobable:
// el componente InstalarAppButton solo presenta lo que aquí se decide.

export type PlataformaInstalacion = 'android' | 'ios' | 'escritorio' | 'desconocida';

export interface EntornoInstalacion {
  userAgent: string;
  /** true si ya corre como app instalada (display-mode standalone o iOS). */
  instalada: boolean;
  /** true si el navegador ofreció el aviso nativo (beforeinstallprompt). */
  avisoNativoDisponible: boolean;
}

export function detectarPlataforma(userAgent: string): PlataformaInstalacion {
  const ua = userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'escritorio';
  return 'desconocida';
}

/** iPad moderno se anuncia como Mac; se detecta por pantalla táctil. */
export function esIosConPantallaTactil(userAgent: string, maxTouchPoints: number): boolean {
  return detectarPlataforma(userAgent) === 'ios' || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

export type AccionInstalacion =
  | { tipo: 'ya-instalada' }
  | { tipo: 'aviso-nativo' }
  | { tipo: 'instrucciones'; plataforma: PlataformaInstalacion; pasos: string[] };

export function accionInstalacion(entorno: EntornoInstalacion): AccionInstalacion {
  if (entorno.instalada) return { tipo: 'ya-instalada' };
  if (entorno.avisoNativoDisponible) return { tipo: 'aviso-nativo' };
  const plataforma = detectarPlataforma(entorno.userAgent);
  return { tipo: 'instrucciones', plataforma, pasos: pasosInstalacion(plataforma) };
}

export function pasosInstalacion(plataforma: PlataformaInstalacion): string[] {
  switch (plataforma) {
    case 'ios':
      return [
        'Abre esta página en Safari (en iPhone/iPad la instalación solo funciona desde Safari).',
        'Toca el botón Compartir (el cuadrado con la flecha hacia arriba).',
        'Desliza y toca «Añadir a pantalla de inicio».',
        'Confirma con «Añadir». La app queda con su icono, a pantalla completa.',
      ];
    case 'android':
      return [
        'Abre el menú del navegador (los tres puntos).',
        'Toca «Instalar aplicación» o «Añadir a pantalla de inicio».',
        'Confirma la instalación. La app queda con su icono, a pantalla completa.',
      ];
    case 'escritorio':
      return [
        'En Chrome o Edge, busca el icono de instalación en la barra de direcciones (una pantalla con flecha).',
        'También puedes abrir el menú del navegador y elegir «Instalar Salud Animal».',
        'Confirma: se crea acceso directo y la app abre en su propia ventana.',
      ];
    default:
      return [
        'Abre el menú de tu navegador.',
        'Busca «Instalar aplicación» o «Añadir a pantalla de inicio».',
        'Confirma la instalación.',
      ];
  }
}

/** ¿La app ya corre instalada? Standalone estándar + navigator.standalone de iOS. */
export function estaInstalada(
  matchMedia: ((q: string) => { matches: boolean }) | undefined,
  navigatorStandalone: boolean | undefined,
): boolean {
  if (navigatorStandalone) return true;
  try {
    return Boolean(matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}
