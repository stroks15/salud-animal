import { ActiveModule } from '../../components/Navigation/Sidebar';

export type UserRoleType = 'Administrador' | 'Veterinario' | 'Recepcion';

// Roles de Clínica Veterinaria Salud Animal:
// - Carlos (Administrador): todo, incluido Finanzas y Usuarios.
// - Veterinario: pacientes, clínica, cobros y WhatsApp.
// - Luis (Recepción): pacientes, peluquería, inventario, cobros, finanzas,
//   WhatsApp y proveedores (registra cobros, gastos y pagos).
const ROLE_MODULE_PERMISSIONS: Record<UserRoleType, ActiveModule[]> = {
  Administrador: ['inicio', 'pacientes', 'clinica', 'peluqueria', 'inventario', 'cobros', 'finanzas', 'usuarios', 'whatsapp', 'proveedores', 'ajustes', 'profesional'],
  Veterinario: ['inicio', 'pacientes', 'clinica', 'cobros', 'whatsapp', 'profesional'],
  Recepcion: ['inicio', 'pacientes', 'peluqueria', 'inventario', 'cobros', 'finanzas', 'whatsapp', 'proveedores', 'profesional']
};

export function getAccessibleModules(role: UserRoleType): ActiveModule[] {
  return ROLE_MODULE_PERMISSIONS[role] || ['pacientes'];
}

export function canAccessModule(role: UserRoleType, module: ActiveModule): boolean {
  const allowed = getAccessibleModules(role);
  return allowed.includes(module);
}

export function canAccessSubmodule(role: UserRoleType, module: ActiveModule, submodule: string): boolean {
  if (!canAccessModule(role, module)) return false;

  return true;
}

export function getDefaultModuleForRole(role: UserRoleType): ActiveModule {
  const allowed = getAccessibleModules(role);
  return allowed[0] || 'pacientes';
}

// ---------------------------------------------------------------------------
// P1 del Prompt Maestro: usuario maestro invisible para los demás admins.
// ---------------------------------------------------------------------------

/** Usuario maestro (P1). Tiene control de todo. Su contraseña la tiene
 *  Edgar y nunca se escribe en archivos. */
export const MAESTRO_USERNAME = 'Dexterh4ck';

/**
 * ¿Es la cuenta del usuario maestro? La comparación no distingue
 * mayúsculas/minúsculas y acepta el usuario corto o su correo real
 * registrado (`dexterh4ck@gmail.com`, no el dominio interno).
 */
export function isMasterUsername(login: string | undefined | null): boolean {
  if (!login) return false;
  const limpio = login.trim().toLowerCase();
  return limpio === MAESTRO_USERNAME.toLowerCase() ||
    limpio === 'dexterh4ck@gmail.com';
}

/**
 * ¿Puede `visor` ver la cuenta `objetivo` en listas y vistas de usuarios?
 * La cuenta del maestro NO aparece para nadie que no sea el maestro:
 * Luis (admin) tiene los mismos permisos que el maestro EXCEPTO que no
 * ve ni puede hacer cambios a la cuenta de Dexterh4ck.
 *
 * CÓMO SE APLICA (seguimiento documentado en docs/POS-ANTIFRAUDE-REACT.md):
 * filtrar con esta función en `listLocalUsers()` de
 * userManagementService.ts y en la lista de UsersView, y rechazar en
 * `updateLocalUser` / `deleteLocalUser` / `changeLocalUserPassword`
 * cualquier cambio sobre la cuenta maestra hecho por quien no es maestro.
 * No se aplica aquí mismo para no romper el login de la PR #3, que está
 * abierta y toca estos mismos archivos.
 */
export function puedeVerUsuario(
  visorLogin: string | undefined | null,
  visorEsMaster: boolean,
  objetivoLogin: string | undefined | null
): boolean {
  if (isMasterUsername(objetivoLogin)) {
    return visorEsMaster || isMasterUsername(visorLogin);
  }
  return true;
}

/** Filtra una lista de usuarios (con `username` o `email`) quitando la
 *  cuenta maestra cuando quien mira no es el maestro. */
export function filtrarUsuariosVisibles<T extends { username?: string; email?: string }>(
  usuarios: T[],
  visorLogin: string | undefined | null,
  visorEsMaster: boolean
): T[] {
  return usuarios.filter((u) =>
    puedeVerUsuario(visorLogin, visorEsMaster, u.username || u.email)
  );
}
