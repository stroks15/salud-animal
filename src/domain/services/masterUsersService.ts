import { supabase } from '../supabaseClient';

export type RolGestionable = 'maestro' | 'admin' | 'veterinario' | 'recepcion';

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

export const ETIQUETAS_ROL: Record<RolGestionable, string> = {
  maestro: 'Maestro',
  admin: 'Administrador',
  veterinario: 'Veterinario',
  recepcion: 'Recepción',
};

async function invocar<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('gestionar-usuarios', { body });
  if (error) {
    const contexto = (error as any)?.context;
    let mensaje = '';
    try {
      const payload = contexto && typeof contexto.json === 'function' ? await contexto.json() : null;
      mensaje = payload?.error || '';
    } catch { /* se usa el mensaje genérico */ }
    if (!mensaje && /failed to send|fetch|not found|404/i.test(String(error.message || ''))) {
      mensaje = 'La gestión de usuarios en línea aún no está desplegada. Falta aplicar la migración 0007 y desplegar la función gestionar-usuarios.';
    }
    throw new Error(mensaje || error.message || 'No se pudo gestionar usuarios en línea.');
  }
  if (!data?.ok) throw new Error(data?.error || 'No se pudo gestionar usuarios en línea.');
  return data as T;
}

export async function listarUsuariosMaestro(): Promise<UsuarioGestionable[]> {
  const data = await invocar<{ usuarios: UsuarioGestionable[] }>({ accion: 'listar' });
  return Array.isArray(data.usuarios) ? data.usuarios : [];
}

export async function crearUsuarioMaestro(input: {
  nombre: string; usuarioOCorreo: string; password: string; rol: RolGestionable;
}): Promise<UsuarioGestionable> {
  const data = await invocar<{ usuario: UsuarioGestionable }>({
    accion: 'crear', nombre: input.nombre, correo: input.usuarioOCorreo,
    password: input.password, rol: input.rol,
  });
  return data.usuario;
}

export async function actualizarUsuarioMaestro(id: string, input: {
  nombre?: string; usuarioOCorreo?: string; password?: string; rol?: RolGestionable;
}): Promise<UsuarioGestionable> {
  const data = await invocar<{ usuario: UsuarioGestionable }>({
    accion: 'actualizar', id, nombre: input.nombre,
    correo: input.usuarioOCorreo, password: input.password || undefined, rol: input.rol,
  });
  return data.usuario;
}

export async function cambiarActivoUsuarioMaestro(id: string, activo: boolean): Promise<UsuarioGestionable> {
  const data = await invocar<{ usuario: UsuarioGestionable }>({ accion: activo ? 'activar' : 'desactivar', id });
  return data.usuario;
}

export async function eliminarUsuarioMaestro(id: string): Promise<void> {
  await invocar({ accion: 'eliminar', id });
}
