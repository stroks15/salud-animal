export type RolGestionable = 'maestro' | 'admin' | 'veterinario' | 'recepcion';
export const ROLES_GESTIONABLES: RolGestionable[] = ['maestro', 'admin', 'veterinario', 'recepcion'];

export interface UsuarioAuthCrudo {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  banned_until?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  last_sign_in_at?: string | null;
}

export interface UsuarioGestionable {
  id: string;
  nombre: string;
  usuario: string;
  correo: string;
  rol: RolGestionable | null;
  confirmado: boolean;
  activo: boolean;
  creadoEn: string | null;
  actualizadoEn: string | null;
  ultimoAccesoEn: string | null;
}

export function normalizarRol(valor: unknown): RolGestionable | null {
  const rol = String(valor || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (rol === 'administrador') return 'admin';
  return (ROLES_GESTIONABLES as string[]).includes(rol) ? rol as RolGestionable : null;
}

export function esMaestro(user: UsuarioAuthCrudo | null | undefined): boolean {
  return normalizarRol(user?.app_metadata?.role) === 'maestro';
}

const CORREOS_USUARIOS_CONOCIDOS: Record<string, string> = {
  carlos: 'carlos@salud-animal.mx',
  luis: 'luis@salud-animal.mx',
  veterinario: 'veterinario@salud-animal.mx',
  // Cuenta maestra real creada por Edgar; no usa el dominio interno.
  dexterh4ck: 'dexterh4ck@gmail.com',
};

export function resolverCorreoGestion(valor: unknown): string | null {
  const limpio = String(valor || '').trim().toLowerCase();
  if (!limpio) return null;
  const correo = limpio.includes('@')
    ? limpio
    : CORREOS_USUARIOS_CONOCIDOS[limpio] || `${limpio}@salud-animal.mx`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return null;
  const local = correo.split('@')[0];
  if (!/^[a-z0-9._%+-]+$/.test(local)) return null;
  return correo;
}

export function validarContrasena(valor: unknown): string | null {
  const pass = String(valor || '');
  if (pass.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(pass) || !/\d/.test(pass)) {
    return 'La contraseña debe incluir letras y al menos un número.';
  }
  return null;
}

export function usuarioPublico(user: UsuarioAuthCrudo): UsuarioGestionable {
  const correo = String(user.email || '').toLowerCase();
  const meta = user.user_metadata || {};
  const nombre = String(meta.full_name || meta.nombre || meta.name || correo.split('@')[0] || 'Usuario');
  const usuario = correo === CORREOS_USUARIOS_CONOCIDOS.dexterh4ck
    ? 'Dexterh4ck'
    : correo.endsWith('@salud-animal.mx')
      ? correo.split('@')[0].replace(/^./, (c) => c.toUpperCase())
      : correo;
  const ban = user.banned_until ? Date.parse(user.banned_until) : 0;
  return {
    id: user.id,
    nombre,
    usuario,
    correo,
    rol: normalizarRol(user.app_metadata?.role),
    confirmado: Boolean(user.email_confirmed_at || user.confirmed_at),
    activo: !(ban > Date.now()),
    creadoEn: user.created_at || null,
    actualizadoEn: user.updated_at || null,
    ultimoAccesoEn: user.last_sign_in_at || null,
  };
}

export function contarMaestrosActivos(users: UsuarioAuthCrudo[]): number {
  return users.filter((u) => esMaestro(u) && usuarioPublico(u).activo).length;
}

export function validarProteccionMaestro(args: {
  actor: UsuarioAuthCrudo;
  objetivo: UsuarioAuthCrudo;
  usuarios: UsuarioAuthCrudo[];
  nuevoRol?: RolGestionable | null;
  desactivar?: boolean;
  eliminar?: boolean;
}): string | null {
  const { actor, objetivo, usuarios, nuevoRol, desactivar, eliminar } = args;
  const pierdeMaestro = esMaestro(objetivo) && (desactivar || eliminar || (nuevoRol && nuevoRol !== 'maestro'));
  if (!pierdeMaestro) return null;
  if (actor.id === objetivo.id) {
    return 'No puedes degradar, desactivar ni eliminar tu propia cuenta maestra.';
  }
  if (contarMaestrosActivos(usuarios) <= 1) {
    return 'No se puede quitar el último maestro activo. Crea otro maestro primero.';
  }
  return null;
}

export function detalleAuditoriaSeguro(input: Record<string, unknown>): Record<string, unknown> {
  const prohibidas = new Set(['password', 'contrasena', 'contraseña', 'token', 'secret', 'service_role_key']);
  return Object.fromEntries(Object.entries(input).filter(([k]) => !prohibidas.has(k.toLowerCase())));
}

const ACCIONES_AUDITORIA: Record<string, string> = {
  crear: 'crear_usuario',
  actualizar: 'actualizar_usuario',
  activar: 'activar_usuario',
  desactivar: 'desactivar_usuario',
  eliminar: 'eliminar_usuario',
};

export function registroAuditoriaUsuarios(
  actor: UsuarioAuthCrudo,
  accion: string,
  objetivo: UsuarioAuthCrudo | null,
  detalle: Record<string, unknown>,
): Record<string, unknown> {
  return {
    actor_id: actor.id,
    actor_email: actor.email || null,
    accion: ACCIONES_AUDITORIA[accion] || accion,
    objetivo_id: objetivo?.id || null,
    objetivo_email: objetivo?.email || null,
    detalle: detalleAuditoriaSeguro(detalle),
  };
}
