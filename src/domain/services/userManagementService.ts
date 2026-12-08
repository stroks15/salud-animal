/**
 * Gestión de usuarios locales de la Clínica Veterinaria Salud Animal.
 *
 * Almacén en localStorage (clave `salud_animal_local_users`) para crear,
 * editar, desactivar/activar, eliminar y gestionar las contraseñas de los
 * usuarios de la app SIN depender de GitHub ni de Supabase.
 *
 * Las contraseñas NUNCA se guardan en texto plano: se guarda solo su hash
 * SHA-256 (WebCrypto `crypto.subtle`). Si `crypto.subtle` no está
 * disponible (por ejemplo, en jsdom durante los tests), se usa un fallback
 * determinista (FNV-1a con varias rondas). El fallback NO es
 * criptográficamente seguro y solo existe para que el flujo funcione en
 * esos entornos; en el navegador real siempre se usa SHA-256.
 *
 * Semilla inicial: las 3 cuentas demo actuales (Carlos Administrador, Luis
 * Recepción y Veterinario, contraseña demo `SaludAnimal123`), con los
 * mismos datos de `authService.ts` (DEMO_USERS). La contraseña demo no
 * cambia: solo se guarda su hash.
 */

export type LocalUserRole = 'Administrador' | 'Veterinario' | 'Recepcion';

export interface LocalUser {
  id: string;
  /** Nombre de usuario para iniciar sesión (p. ej. "Carlos"). */
  username: string;
  /** Nombre para mostrar. */
  name: string;
  email: string;
  role: LocalUserRole;
  roleLabel: string;
  /** Hash de la contraseña (formato `sha256$<hex>` o `fnv$<hex>`). Nunca texto plano. */
  passwordHash: string;
  /** Un usuario desactivado no puede iniciar sesión. */
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateLocalUserInput {
  username: string;
  name: string;
  email: string;
  role: LocalUserRole;
  /** Contraseña inicial en texto plano (solo en este momento; se guarda su hash). */
  password: string;
}

export interface UpdateLocalUserInput {
  username?: string;
  name?: string;
  email?: string;
  role?: LocalUserRole;
}

export const LOCAL_USERS_STORAGE_KEY = 'salud_animal_local_users';

/** Contraseña demo de las cuentas semilla (la misma que en `authService.ts`). */
export const LOCAL_USERS_DEMO_PASSWORD = 'SaludAnimal123';

const MIN_PASSWORD_LENGTH = 8;

export function roleLabelForLocalUser(role: LocalUserRole): string {
  return role === 'Administrador'
    ? 'Administrador General'
    : role === 'Veterinario'
      ? 'Médico Veterinario'
      : 'Recepción';
}

interface SeedUser {
  username: string;
  name: string;
  email: string;
  role: LocalUserRole;
}

// Semilla inicial: las 3 cuentas demo actuales de authService.ts (DEMO_USERS).
const SEED_USERS: SeedUser[] = [
  {
    username: 'Carlos',
    name: 'Carlos',
    email: 'carlos@salud-animal.mx',
    role: 'Administrador'
  },
  {
    username: 'Luis',
    name: 'Luis',
    email: 'luis@salud-animal.mx',
    role: 'Recepcion'
  },
  {
    username: 'Veterinario',
    name: 'Veterinario',
    email: 'veterinario@salud-animal.mx',
    role: 'Veterinario'
  }
];

// ---------------------------------------------------------------------------
// Hash de contraseñas
// ---------------------------------------------------------------------------

function hasSubtleCrypto(): boolean {
  try {
    return (
      typeof globalThis !== 'undefined' &&
      typeof (globalThis as any).crypto?.subtle?.digest === 'function'
    );
  } catch {
    return false;
  }
}

/**
 * Fallback determinista cuando `crypto.subtle` no está disponible (jsdom).
 * FNV-1a de 64 bits con varias rondas sobre `salud-animal-local:<password>`.
 * Determinista (la misma contraseña siempre da el mismo hash) pero NO es
 * un hash criptográfico: solo existe para que los tests y entornos sin
 * WebCrypto puedan verificar contraseñas. En el navegador real no se usa.
 */
function fallbackHash(password: string): string {
  const salted = `salud-animal-local:${password}`;
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = (1n << 64n) - 1n;
  // Varias rondas para que no sea un simple hash de una pasada.
  for (let round = 0; round < 1000; round++) {
    for (let i = 0; i < salted.length; i++) {
      hash ^= BigInt(salted.charCodeAt(i) + round);
      hash = (hash * prime) & mask;
    }
  }
  return `fnv$${hash.toString(16).padStart(16, '0')}`;
}

export async function hashPassword(password: string): Promise<string> {
  if (hasSubtleCrypto()) {
    const data = new TextEncoder().encode(password);
    const digest = await (globalThis as any).crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => (b as number).toString(16).padStart(2, '0'))
      .join('');
    return `sha256$${hex}`;
  }
  return fallbackHash(password);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  if (!passwordHash) return false;
  // El prefijo indica con qué algoritmo se generó el hash guardado.
  if (passwordHash.startsWith('fnv$')) {
    return fallbackHash(password) === passwordHash;
  }
  const computed = await hashPassword(password);
  // Si el hash guardado es sha256, la comparación es directa; si el entorno
  // cambió y ahora no hay subtle, hashPassword devolvió fnv$ y no coincide.
  return computed === passwordHash;
}

// ---------------------------------------------------------------------------
// Almacén en localStorage
// ---------------------------------------------------------------------------

function readStoredUsers(): LocalUser[] | null {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed as LocalUser[];
  } catch {
    return null;
  }
}

function writeStoredUsers(users: LocalUser[]): void {
  localStorage.setItem(LOCAL_USERS_STORAGE_KEY, JSON.stringify(users));
}

/** ¿Ya existe el almacén local de usuarios (sembrado o gestionado)? */
export function hasLocalUsersStore(): boolean {
  try {
    return localStorage.getItem(LOCAL_USERS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Siembra el almacén con las 3 cuentas demo (con su contraseña hasheada)
 * solo cuando aún no existe. Si ya existe, lo devuelve tal cual.
 */
export async function ensureSeededUsers(): Promise<LocalUser[]> {
  const existing = readStoredUsers();
  if (existing) return existing;

  const now = new Date().toISOString();
  const seeded: LocalUser[] = [];
  for (const seed of SEED_USERS) {
    seeded.push({
      id: `local-user-${seed.username.toLowerCase()}`,
      username: seed.username,
      name: seed.name,
      email: seed.email,
      role: seed.role,
      roleLabel: roleLabelForLocalUser(seed.role),
      passwordHash: await hashPassword(LOCAL_USERS_DEMO_PASSWORD),
      isActive: true,
      createdAt: now,
      updatedAt: now
    });
  }
  writeStoredUsers(seeded);
  return seeded;
}

/** Lista todos los usuarios locales (siembra las cuentas demo si hace falta). */
export async function listLocalUsers(): Promise<LocalUser[]> {
  const users = await ensureSeededUsers();
  return users.map((u) => ({ ...u }));
}

/**
 * Busca un usuario por nombre de usuario o email (sin distinguir
 * mayúsculas/minúsculas). NO siembra el almacén: devuelve null si aún no
 * existe. Pensado para `authService`, que decide cuándo sembrar.
 */
export function findLocalUserByLogin(login: string): LocalUser | null {
  const users = readStoredUsers();
  if (!users) return null;
  const clean = (login || '').trim().toLowerCase();
  if (!clean) return null;
  return (
    users.find(
      (u) => u.username.toLowerCase() === clean || u.email.toLowerCase() === clean
    ) || null
  );
}

/** Busca un usuario por id. NO siembra el almacén. */
export function getLocalUserById(id: string): LocalUser | null {
  const users = readStoredUsers();
  if (!users) return null;
  return users.find((u) => u.id === id) || null;
}

/**
 * Verifica las credenciales contra el almacén local. Siembra las cuentas
 * demo si el almacén aún no existe. Devuelve null si el usuario no existe,
 * está desactivado o la contraseña no coincide.
 */
export async function authenticateLocalUser(
  login: string,
  password: string
): Promise<LocalUser | null> {
  const cleanLogin = (login || '').trim();
  const cleanPassword = (password || '').trim();
  if (!cleanLogin || !cleanPassword) return null;

  const users = await ensureSeededUsers();
  const clean = cleanLogin.toLowerCase();
  const user =
    users.find(
      (u) => u.username.toLowerCase() === clean || u.email.toLowerCase() === clean
    ) || null;
  if (!user || !user.isActive) return null;
  const ok = await verifyPassword(cleanPassword, user.passwordHash);
  return ok ? { ...user } : null;
}

// ---------------------------------------------------------------------------
// Validaciones
// ---------------------------------------------------------------------------

function validateEmail(email: string): void {
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    throw new Error('El correo electrónico no tiene un formato válido.');
  }
}

function validateNewPassword(password: string): void {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`
    );
  }
}

function assertUniqueLogin(
  users: LocalUser[],
  username: string,
  email: string,
  excludeId?: string
): void {
  const cleanUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();
  const clash = users.find(
    (u) =>
      u.id !== excludeId &&
      (u.username.toLowerCase() === cleanUsername || u.email.toLowerCase() === cleanEmail)
  );
  if (clash) {
    if (clash.username.toLowerCase() === cleanUsername) {
      throw new Error(`Ya existe un usuario con el nombre de usuario "${username.trim()}".`);
    }
    throw new Error(`Ya existe un usuario con el correo "${email.trim()}".`);
  }
}

function assertNotLastActiveAdmin(users: LocalUser[], targetId: string): void {
  const target = users.find((u) => u.id === targetId);
  if (!target || target.role !== 'Administrador' || !target.isActive) return;
  const otherActiveAdmins = users.filter(
    (u) => u.id !== targetId && u.role === 'Administrador' && u.isActive
  );
  if (otherActiveAdmins.length === 0) {
    throw new Error(
      'No se puede quitar al último administrador activo: debe quedar al menos un administrador activo en el sistema.'
    );
  }
}

// ---------------------------------------------------------------------------
// Crear / editar / activar / eliminar
// ---------------------------------------------------------------------------

export async function createLocalUser(input: CreateLocalUserInput): Promise<LocalUser> {
  const username = (input.username || '').trim();
  const name = (input.name || '').trim();
  const email = (input.email || '').trim();
  if (!username) throw new Error('El nombre de usuario es obligatorio.');
  if (!name) throw new Error('El nombre es obligatorio.');
  if (!email) throw new Error('El correo electrónico es obligatorio.');
  validateEmail(email);
  validateNewPassword(input.password || '');
  if (input.role !== 'Administrador' && input.role !== 'Veterinario' && input.role !== 'Recepcion') {
    throw new Error('El rol no es válido.');
  }

  const users = await ensureSeededUsers();
  assertUniqueLogin(users, username, email);

  const now = new Date().toISOString();
  const created: LocalUser = {
    id: `local-user-${Date.now()}`,
    username,
    name,
    email,
    role: input.role,
    roleLabel: roleLabelForLocalUser(input.role),
    passwordHash: await hashPassword(input.password),
    isActive: true,
    createdAt: now,
    updatedAt: now
  };
  writeStoredUsers([...users, created]);
  return { ...created };
}

export function updateLocalUser(id: string, changes: UpdateLocalUserInput): LocalUser {
  const users = readStoredUsers() || [];
  const index = users.findIndex((u) => u.id === id);
  if (index === -1) throw new Error('El usuario no existe.');

  const current = users[index];
  const nextUsername = (changes.username ?? current.username).trim();
  const nextName = (changes.name ?? current.name).trim();
  const nextEmail = (changes.email ?? current.email).trim();
  const nextRole = changes.role ?? current.role;
  if (!nextUsername) throw new Error('El nombre de usuario es obligatorio.');
  if (!nextName) throw new Error('El nombre es obligatorio.');
  if (!nextEmail) throw new Error('El correo electrónico es obligatorio.');
  validateEmail(nextEmail);
  if (nextRole !== 'Administrador' && nextRole !== 'Veterinario' && nextRole !== 'Recepcion') {
    throw new Error('El rol no es válido.');
  }
  assertUniqueLogin(users, nextUsername, nextEmail, id);
  // Si se le quita el rol de administrador, que no sea el último activo.
  if (current.role === 'Administrador' && nextRole !== 'Administrador') {
    assertNotLastActiveAdmin(users, id);
  }

  const updated: LocalUser = {
    ...current,
    username: nextUsername,
    name: nextName,
    email: nextEmail,
    role: nextRole,
    roleLabel: roleLabelForLocalUser(nextRole),
    updatedAt: new Date().toISOString()
  };
  const next = [...users];
  next[index] = updated;
  writeStoredUsers(next);
  return { ...updated };
}

export function setLocalUserActive(id: string, isActive: boolean): LocalUser {
  const users = readStoredUsers() || [];
  const index = users.findIndex((u) => u.id === id);
  if (index === -1) throw new Error('El usuario no existe.');
  // Desactivar al último administrador activo dejaría el sistema sin admin.
  if (!isActive) assertNotLastActiveAdmin(users, id);

  const updated: LocalUser = {
    ...users[index],
    isActive,
    updatedAt: new Date().toISOString()
  };
  const next = [...users];
  next[index] = updated;
  writeStoredUsers(next);
  return { ...updated };
}

export function deleteLocalUser(id: string): void {
  const users = readStoredUsers() || [];
  const target = users.find((u) => u.id === id);
  if (!target) throw new Error('El usuario no existe.');
  assertNotLastActiveAdmin(users, id);
  writeStoredUsers(users.filter((u) => u.id !== id));
}

// ---------------------------------------------------------------------------
// Contraseñas
// ---------------------------------------------------------------------------

/**
 * Cambia la contraseña de un usuario verificando su contraseña actual.
 * Pensado para que el propio usuario cambie su contraseña.
 */
export async function changeLocalUserPassword(
  id: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const users = readStoredUsers() || [];
  const index = users.findIndex((u) => u.id === id);
  if (index === -1) throw new Error('El usuario no existe.');
  const ok = await verifyPassword(currentPassword || '', users[index].passwordHash);
  if (!ok) throw new Error('La contraseña actual no es correcta.');
  validateNewPassword(newPassword);
  if (newPassword === currentPassword) {
    throw new Error('La contraseña nueva debe ser diferente a la actual.');
  }

  const updated: LocalUser = {
    ...users[index],
    passwordHash: await hashPassword(newPassword),
    updatedAt: new Date().toISOString()
  };
  const next = [...users];
  next[index] = updated;
  writeStoredUsers(next);
}

function generateTemporaryPassword(): string {
  let digits = '';
  try {
    const values = new Uint32Array(4);
    (globalThis as any).crypto?.getRandomValues?.(values);
    digits = Array.from(values)
      .map((v) => String((v as number) % 10))
      .join('');
  } catch {
    digits = '';
  }
  if (digits.length < 4) {
    digits = String(Math.floor(1000 + Math.random() * 9000));
  }
  return `Temporal-${digits}`;
}

/**
 * Restablece la contraseña de un usuario. Si no se indica una contraseña
 * nueva, se genera una temporal. Devuelve la contraseña nueva en texto
 * plano SOLO en este momento (para comunicársela al usuario); en el
 * almacén solo queda su hash. No reactiva a un usuario desactivado.
 */
export async function resetLocalUserPassword(
  id: string,
  newPassword?: string
): Promise<string> {
  const users = readStoredUsers() || [];
  const index = users.findIndex((u) => u.id === id);
  if (index === -1) throw new Error('El usuario no existe.');
  const plain = (newPassword || '').trim() || generateTemporaryPassword();
  validateNewPassword(plain);

  const updated: LocalUser = {
    ...users[index],
    passwordHash: await hashPassword(plain),
    updatedAt: new Date().toISOString()
  };
  const next = [...users];
  next[index] = updated;
  writeStoredUsers(next);
  return plain;
}

/** Solo para tests: borra el almacén local de usuarios. */
export function clearLocalUsersStore(): void {
  try {
    localStorage.removeItem(LOCAL_USERS_STORAGE_KEY);
  } catch {
    // Sin almacenamiento disponible, no hay nada que borrar.
  }
}
