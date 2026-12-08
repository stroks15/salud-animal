import { ActiveModule } from '../../components/Navigation/Sidebar';

export type UserRoleType = 'Administrador' | 'Veterinario' | 'Recepcion';

// Roles de Clínica Veterinaria Salud Animal:
// - Carlos (Administrador): todo, incluido Finanzas y Usuarios.
// - Veterinario: pacientes, clínica, cobros y WhatsApp.
// - Luis (Recepción): pacientes, peluquería, inventario, cobros, finanzas,
//   WhatsApp y proveedores (registra cobros, gastos y pagos).
const ROLE_MODULE_PERMISSIONS: Record<UserRoleType, ActiveModule[]> = {
  Administrador: ['pacientes', 'clinica', 'peluqueria', 'inventario', 'cobros', 'finanzas', 'usuarios', 'whatsapp', 'proveedores'],
  Veterinario: ['pacientes', 'clinica', 'cobros', 'whatsapp'],
  Recepcion: ['pacientes', 'peluqueria', 'inventario', 'cobros', 'finanzas', 'whatsapp', 'proveedores']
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
