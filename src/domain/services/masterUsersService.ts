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

const SIN_SESION = 'Tu sesión no está activa. Cierra sesión, vuelve a entrar como Dexterh4ck y reintenta.';

async function mensajeError(error: any): Promise<string> {
  const contexto = error?.context;
  try {
    const respuesta = contexto && typeof contexto.clone === 'function' ? contexto.clone() : contexto;
    const payload = respuesta && typeof respuesta.json === 'function' ? await respuesta.json() : null;
    if (payload?.error) return String(payload.error);
  } catch { /* se usa el mensaje genérico */ }
  if (/failed to send|fetch|not found|404/i.test(String(error?.message || ''))) {
    return 'La gestión de usuarios en línea aún no está desplegada. Falta aplicar la migración 0007 y desplegar la función gestionar-usuarios.';
  }
  return error?.message || 'No se pudo gestionar usuarios en línea.';
}

function es401(error: any): boolean {
  return error?.context?.status === 401 || error?.status === 401;
}

async function invocar<T>(body: Record<string, unknown>, reintento = false): Promise<T> {
  const { data: sesionData } = await supabase.auth.getSession();
  const token = sesionData?.session?.access_token;
  if (!token) throw new Error(SIN_SESION);
  const { data, error } = await supabase.functions.invoke('gestionar-usuarios', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) {
    if (es401(error) && !reintento) {
      const { data: refrescada } = await supabase.auth.refreshSession();
      if (!refrescada?.session?.access_token) throw new Error(SIN_SESION);
      return invocar<T>(body, true);
    }
    throw new Error(await mensajeError(error));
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
