import { supabase } from '../supabaseClient';
import {
  ensureSeededUsers,
  findLocalUserByLogin,
  hasLocalUsersStore,
  verifyPassword
} from './userManagementService';

export type AppRole = 'maestro' | 'admin' | 'veterinario' | 'recepcion';

export interface UserSession {
  username: string;
  name: string;
  role: 'Administrador' | 'Veterinario' | 'Recepcion';
  roleLabel: string;
  /** Rol real de app_metadata; distingue maestro de admin. */
  appRole?: AppRole;
  isMaster?: boolean;
  userId?: string;
  email?: string;
}

export interface DemoCredential {
  role: 'Administrador' | 'Veterinario' | 'Recepcion';
  username: string;
  email: string;
  pass: string;
  name: string;
  roleLabel: string;
}

// Acceso demo de Salud Animal (Carlos = admin, Luis = recepción).
// Es solo para probar la app sin backend. Para uso real, conecta Supabase
// Auth y desactiva el demo con VITE_DEMO_LOGIN=false (ver README.md).
export function isDemoLoginEnabled(): boolean {
  return import.meta.env.VITE_DEMO_LOGIN !== 'false';
}

export const DEMO_LOGIN_ENABLED = isDemoLoginEnabled();

const SHORT_USERNAME_EMAILS: Record<string, string> = {
  carlos: 'carlos@salud-animal.mx',
  luis: 'luis@salud-animal.mx',
  veterinario: 'veterinario@salud-animal.mx',
  dexterh4ck: 'dexterh4ck@salud-animal.mx'
};

const EMAIL_SHORT_USERNAMES: Record<string, string> = {
  'carlos@salud-animal.mx': 'Carlos',
  'luis@salud-animal.mx': 'Luis',
  'veterinario@salud-animal.mx': 'Veterinario',
  'dexterh4ck@salud-animal.mx': 'Dexterh4ck'
};

export function resolveLoginEmail(login: string): string | null {
  const clean = (login || '').trim().toLowerCase();
  if (!clean) return null;
  if (clean.includes('@')) return clean;
  return SHORT_USERNAME_EMAILS[clean] || null;
}

const DEMO_USERS: DemoCredential[] = [
  {
    role: 'Administrador',
    username: 'Carlos',
    email: 'carlos@salud-animal.mx',
    pass: 'SaludAnimal123',
    name: 'Carlos',
    roleLabel: 'Administrador General'
  },
  {
    role: 'Recepcion',
    username: 'Luis',
    email: 'luis@salud-animal.mx',
    pass: 'SaludAnimal123',
    name: 'Luis',
    roleLabel: 'Recepción'
  },
  {
    role: 'Veterinario',
    username: 'Veterinario',
    email: 'veterinario@salud-animal.mx',
    pass: 'SaludAnimal123',
    name: 'Veterinario',
    roleLabel: 'Médico Veterinario'
  }
];

function findDemoUser(login: string, pass: string): DemoCredential | null {
  if (!isDemoLoginEnabled()) return null;
  const clean = (login || '').trim().toLowerCase();
  return (
    DEMO_USERS.find(
      (u) =>
        (u.username.toLowerCase() === clean || u.email.toLowerCase() === clean) &&
        u.pass === pass
    ) || null
  );
}

export function appRoleFromAppMetadata(
  appMetadata: Record<string, unknown> | null | undefined
): AppRole | null {
  const rawRole = String(appMetadata?.role || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (rawRole === 'maestro') return 'maestro';
  if (rawRole === 'admin' || rawRole === 'administrador') return 'admin';
  if (rawRole === 'veterinario') return 'veterinario';
  if (rawRole === 'recepcion') return 'recepcion';
  return null;
}

export function roleFromAppMetadata(
  appMetadata: Record<string, unknown> | null | undefined
): UserSession['role'] | null {
  const appRole = appRoleFromAppMetadata(appMetadata);
  if (appRole === 'maestro' || appRole === 'admin') return 'Administrador';
  if (appRole === 'veterinario') return 'Veterinario';
  if (appRole === 'recepcion') return 'Recepcion';
  return null;
}

export function sessionFromSupabaseUser(user: any, fallbackEmail = ''): UserSession | null {
  if (!user) return null;
  const appRole = appRoleFromAppMetadata(user.app_metadata || {});
  const role = roleFromAppMetadata(user.app_metadata || {});
  if (!role || !appRole) return null;
  const email = String(user.email || fallbackEmail || '').trim().toLowerCase();
  const metadata = user.user_metadata || {};
  return {
    username: EMAIL_SHORT_USERNAMES[email] || email,
    name:
      metadata.full_name ||
      metadata.nombre ||
      metadata.name ||
      EMAIL_SHORT_USERNAMES[email] ||
      email,
    role,
    roleLabel: appRole === 'maestro' ? 'Maestro' : roleLabelFor(role),
    appRole,
    isMaster: appRole === 'maestro',
    userId: user.id ? String(user.id) : undefined,
    email
  };
}

function roleLabelFor(role: 'Administrador' | 'Veterinario' | 'Recepcion'): string {
  return role === 'Administrador'
    ? 'Administrador General'
    : role === 'Veterinario'
      ? 'Médico Veterinario'
      : 'Recepción';
}

export async function authenticateUser(login: string, pass: string): Promise<UserSession | null> {
  const cleanLogin = (login || '').trim();
  const cleanPass = (pass || '').trim();

  if (!cleanLogin || !cleanPass) return null;

  if (!isDemoLoginEnabled()) {
    const email = resolveLoginEmail(cleanLogin);
    if (!email) return null;
    return trySupabaseAuth(email, cleanPass);
  }


  // 1) Usuarios locales gestionados en la app (incluye las 3 cuentas
  // sembradas). Se busca por nombre de usuario o por correo: el login de
  // la pantalla solo pide el USUARIO, y el correo solo se usa por dentro
  // para resolver la cuenta de Supabase Auth cuando hace falta.
  // Si el usuario existe en el almacén local, primero vale su contraseña
  // guardada (con hash): así cambiar o restablecer la contraseña en la
  // sección Usuarios sí tiene efecto y el fallback demo no lo anula.
  // Si el demo está desactivado (VITE_DEMO_LOGIN=false) y aún no hay
  // almacén local, se salta este paso y se va directo a Supabase Auth.
  let localUser: ReturnType<typeof findLocalUserByLogin> = null;
  try {
    if (isDemoLoginEnabled()) {
      if (!hasLocalUsersStore()) {
        await ensureSeededUsers();
      }
      localUser = findLocalUserByLogin(cleanLogin);
    }
  } catch {
    // Si el almacén local falla, se sigue con el fallback demo y Supabase.
  }

  if (localUser) {
    if (localUser.isActive) {
      const ok = await verifyPassword(cleanPass, localUser.passwordHash);
      if (ok) {
        return {
          username: localUser.username,
          name: localUser.name,
          role: localUser.role,
          roleLabel: localUser.roleLabel
        };
      }
      // La contraseña local no coincide: la cuenta de Supabase Auth del
      // mismo usuario puede tener otra contraseña; se intenta con su
      // correo interno (nunca se muestra en la pantalla de acceso).
      const viaSupabase = await trySupabaseAuth(localUser.email, cleanPass);
      if (viaSupabase) return viaSupabase;
    }
    return null;
  }

  // 2) Cuentas demo locales (funcionan sin Supabase). Se acepta el
  // nombre de usuario o el correo, pero la pantalla solo pide el usuario.
  const demo = findDemoUser(cleanLogin, cleanPass);
  if (demo) {
    return {
      username: demo.username,
      name: demo.name,
      role: demo.role,
      roleLabel: demo.roleLabel
    };
  }

  // 3) Autenticación con Supabase Auth. El usuario corto conocido se
  // resuelve a su correo interno; también se acepta el correo completo.
  const email = resolveLoginEmail(cleanLogin);
  if (!email) return null;
  return trySupabaseAuth(email, cleanPass);
}

async function trySupabaseAuth(email: string, pass: string): Promise<UserSession | null> {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: pass
    });

    if (error || !data?.user) return null;

    const session = sessionFromSupabaseUser(data.user, email);
    if (!session) {
      // Sin rol válido en app_metadata no hay acceso, aunque la
      // contraseña sea correcta. Se cierra la sesión recién creada.
      await supabase.auth.signOut().catch(() => {});
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function getDemoCredentials(): DemoCredential[] {
  return isDemoLoginEnabled() ? DEMO_USERS : [];
}

const STORAGE_KEY = 'salud_animal_user_session';

export function saveUserSession(session: UserSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch (err) {
    console.warn('No se pudo guardar la sesión de usuario:', err);
  }
}

export function loadSavedUserSession(): UserSession | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch (err) {
    console.warn('Error leyendo la sesión guardada:', err);
    return null;
  }
}

export async function restoreSavedUserSession(): Promise<UserSession | null> {
  if (isDemoLoginEnabled()) return loadSavedUserSession();

  try {
    const { data, error } = await supabase.auth.getSession();
    const user = data?.session?.user;
    const session = !error && user ? sessionFromSupabaseUser(user) : null;
    if (!session) {
      try { localStorage.removeItem(STORAGE_KEY); } catch {}
      if (user) await supabase.auth.signOut().catch(() => {});
      return null;
    }
    saveUserSession(session);
    return session;
  } catch {
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    return null;
  }
}

export function clearUserSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    supabase.auth.signOut().catch(() => {});
  } catch (err) {
    console.warn('Error borrando la sesión guardada:', err);
  }
}
