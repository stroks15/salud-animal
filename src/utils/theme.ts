/**
 * Utilidades del modo día/noche de la Clínica Veterinaria Salud Animal.
 *
 * La preferencia se guarda en localStorage con la clave `salud_animal_theme`
 * (`light` | `dark`). Si no hay preferencia guardada, se usa la del sistema
 * (`prefers-color-scheme`). El tema se aplica con la clase `dark` en <html>,
 * que es la que Tailwind usa con `darkMode: 'class'`.
 */

export type ThemePreference = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'salud_animal_theme';

export function getSystemTheme(): ThemePreference {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getSavedTheme(): ThemePreference | null {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
}

export function getInitialTheme(): ThemePreference {
  return getSavedTheme() ?? getSystemTheme();
}

export function applyTheme(theme: ThemePreference): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

export function saveTheme(theme: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Si el almacenamiento no está disponible, el tema solo vive en la sesión.
  }
}

/** Cambia al tema contrario, lo persiste y lo aplica. Devuelve el nuevo tema. */
export function toggleTheme(current: ThemePreference): ThemePreference {
  const next: ThemePreference = current === 'dark' ? 'light' : 'dark';
  saveTheme(next);
  applyTheme(next);
  return next;
}
