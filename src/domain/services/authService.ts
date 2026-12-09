import { supabase } from '../supabaseClient';
import {
  ensureSeededUsers,
  findLocalUserByLogin,
  hasLocalUsersStore,
  verifyPassword
} from './userManagementService';

export interface UserSession {
  username: string;
  name: string;
  role: 'Administrador' | 'Veterinario' | 'Recepcion';
  roleLabel: string;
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
export const DEMO_LOGIN_ENABLED =
  (import.meta as any).env?.VITE_DEMO_LOGIN !== 'false';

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
  if (!DEMO_LOGIN_ENABLED) return null;
  const clean = (login || '').trim().toLowerCase();
  return (
    DEMO_USERS.find(
      (u) =>
        (u.username.toLowerCase() === clean || u.email.toLowerCase() === clean) &&
        u.pass === pass
    ) || null
  );
}

function roleFromMetadata(
  metadata: Record<string, unknown>,
  email: string
): 'Administrador' | 'Veterinario' | 'Recepcion' {
  const rawRole = String(metadata.role || '').toLowerCase();
  const userPrefix = email.split('@')[0].toLowerCase();

  if (rawRole.includes('admin') || rawRole === 'administrador') {
    return 'Administrador';
  } else if (rawRole.includes('vet') || rawRole === 'veterinario') {
    return 'Veterinario';
  } else if (rawRole.includes('recep') || rawRole === 'recepcion') {
    return 'Recepcion';
  } else if (userPrefix.startsWith('admin') || userPrefix === 'admin') {
    return 'Administrador';
  } else if (userPrefix.startsWith('vet') || userPrefix === 'veterinario') {
    return 'Veterinario';
  } else if (userPrefix.startsWith('recep') || userPrefix === 'recepcion') {
    return 'Recepcion';
  } else {
    return 'Administrador';
  }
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

  const isEmailLogin = cleanLogin.includes('@');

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
    if (DEMO_LOGIN_ENABLED || hasLocalUsersStore()) {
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

  // 3) Autenticación con Supabase Auth cuando está configurado (o mockeado
  // en tests). Solo tiene sentido con un correo; con un nombre de usuario
  // sin cuenta local no hay correo al que resolver. Sin Supabase, el
  // cliente placeholder rechaza y se devuelve null.
  if (!isEmailLogin) return null;
  return trySupabaseAuth(cleanLogin, cleanPass);
}

async function trySupabaseAuth(email: string, pass: string): Promise<UserSession | null> {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: pass
    });

    if (error || !data?.user) {
      return null;
    }

    const metadata = data.user.user_metadata || {};
    const role = roleFromMetadata(metadata, email);
    const roleLabel =
      (metadata.roleLabel as string) || roleLabelFor(role);
    // Si el usuario existe en el almacén local, la sesión usa su nombre
    // de usuario; si no, el correo de la cuenta.
    const localUser = findLocalUserByLogin(email);

    return {
      username: localUser?.username || data.user.email || email,
      name:
        (metadata.full_name as string) ||
        (metadata.nombre as string) ||
        (metadata.name as string) ||
        localUser?.name ||
        email,
      role,
      roleLabel
    };
  } catch (err) {
    return null;
  }
}

export function getDemoCredentials(): DemoCredential[] {
  return DEMO_USERS;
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

export function clearUserSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    supabase.auth.signOut().catch(() => {});
  } catch (err) {
    console.warn('Error borrando la sesión guardada:', err);
  }
}
