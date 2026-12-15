/**
 * Gestión de usuarios solo para la cuenta maestra.
 * Desplegar con verificación JWT activada (sin --no-verify-jwt):
 *   supabase functions deploy gestionar-usuarios
 * Secretos automáticos de Supabase: SUPABASE_URL y
 * SUPABASE_SERVICE_ROLE_KEY. Nunca exponerlos en el frontend.
 */
import {
  detalleAuditoriaSeguro,
  esMaestro,
  normalizarRol,
  resolverCorreoGestion,
  usuarioPublico,
  validarContrasena,
  validarProteccionMaestro,
  type RolGestionable,
  type UsuarioAuthCrudo,
} from '../_shared/gestionUsuarios.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
});
const error = (message: string, status = 400) => json({ ok: false, error: message }, status);

function env(name: string): string { return Deno.env.get(name) || ''; }

async function leerJson(res: Response): Promise<any> {
  const text = await res.text();
  try { return text ? JSON.parse(text) : {}; } catch { return { message: text }; }
}

class AdminApi {
  constructor(private base: string, private serviceKey: string) {}
  private headers(extra: Record<string, string> = {}) {
    return { apikey: this.serviceKey, Authorization: `Bearer ${this.serviceKey}`, 'Content-Type': 'application/json', ...extra };
  }
  async actor(token: string): Promise<UsuarioAuthCrudo | null> {
    const res = await fetch(`${this.base}/auth/v1/user`, { headers: this.headers({ Authorization: `Bearer ${token}` }) });
    if (!res.ok) return null;
    return await leerJson(res);
  }
  async listar(): Promise<UsuarioAuthCrudo[]> {
    const todos: UsuarioAuthCrudo[] = [];
    for (let page = 1; page <= 20; page++) {
      const res = await fetch(`${this.base}/auth/v1/admin/users?page=${page}&per_page=100`, { headers: this.headers() });
      const data = await leerJson(res);
      if (!res.ok) throw new Error(data?.msg || data?.message || 'No se pudieron listar los usuarios.');
      const users = Array.isArray(data?.users) ? data.users : [];
      todos.push(...users);
      if (users.length < 100) break;
    }
    return todos;
  }
  async crear(payload: Record<string, unknown>): Promise<UsuarioAuthCrudo> {
    const res = await fetch(`${this.base}/auth/v1/admin/users`, { method: 'POST', headers: this.headers(), body: JSON.stringify(payload) });
    const data = await leerJson(res);
    if (!res.ok) throw new Error(traducirErrorAuth(data));
    return data;
  }
  async actualizar(id: string, payload: Record<string, unknown>): Promise<UsuarioAuthCrudo> {
    const res = await fetch(`${this.base}/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', headers: this.headers(), body: JSON.stringify(payload) });
    const data = await leerJson(res);
    if (!res.ok) throw new Error(traducirErrorAuth(data));
    return data;
  }
  async eliminar(id: string): Promise<void> {
    const res = await fetch(`${this.base}/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE', headers: this.headers() });
    if (!res.ok) throw new Error(traducirErrorAuth(await leerJson(res)));
  }
  async auditoriaDisponible(): Promise<boolean> {
    const res = await fetch(`${this.base}/rest/v1/salud_animal_auditoria_usuarios?select=id&limit=0`, { headers: this.headers() });
    return res.ok;
  }
  async auditar(actor: UsuarioAuthCrudo, accion: string, objetivo: UsuarioAuthCrudo | null, detalle: Record<string, unknown>) {
    const res = await fetch(`${this.base}/rest/v1/salud_animal_auditoria_usuarios`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'return=minimal' }),
      body: JSON.stringify({
        actor_id: actor.id,
        actor_correo: actor.email || null,
        accion,
        objetivo_id: objetivo?.id || null,
        objetivo_correo: objetivo?.email || null,
        detalle: detalleAuditoriaSeguro(detalle),
      }),
    });
    if (!res.ok) console.error('No se pudo registrar auditoría de usuarios', res.status);
  }
}

function traducirErrorAuth(data: any): string {
  const msg = String(data?.msg || data?.message || data?.error_description || data?.error || '');
  if (/already.*registered|already exists|duplicate/i.test(msg)) return 'Ya existe un usuario con ese correo.';
  if (/password/i.test(msg)) return 'La contraseña no cumple los requisitos de Supabase.';
  if (/email/i.test(msg)) return 'El correo no es válido o ya está en uso.';
  return msg || 'Supabase Auth rechazó la operación.';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return error('Método no permitido.', 405);
  const base = env('SUPABASE_URL').replace(/\/$/, '');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !serviceKey) return error('La función de usuarios no está configurada en el servidor.', 503);
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return error('Inicia sesión para gestionar usuarios.', 401);

  const api = new AdminApi(base, serviceKey);
  const actor = await api.actor(token);
  if (!actor) return error('La sesión no es válida o expiró.', 401);
  if (!esMaestro(actor)) return error('Solo la cuenta maestra puede gestionar usuarios.', 403);

  let body: any;
  try { body = await req.json(); } catch { return error('Solicitud inválida.'); }
  const accion = String(body?.accion || '');

  try {
    const usuarios = await api.listar();
    if (accion === 'listar') {
      return json({ ok: true, usuarios: usuarios.map(usuarioPublico).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) });
    }
    if (!['crear', 'actualizar', 'activar', 'desactivar', 'eliminar'].includes(accion)) {
      return error('Acción de usuarios no reconocida.');
    }
    if (!(await api.auditoriaDisponible())) {
      return error('Falta aplicar la migración 0007 de auditoría antes de cambiar usuarios.', 503);
    }

    if (accion === 'crear') {
      const nombre = String(body.nombre || '').trim();
      const correo = resolverCorreoGestion(body.correo || body.usuario);
      const rol = normalizarRol(body.rol);
      const passError = validarContrasena(body.password);
      if (!nombre) return error('Escribe el nombre del usuario.');
      if (!correo) return error('Escribe un usuario corto válido o un correo completo válido.');
      if (!rol) return error('Elige un rol válido.');
      if (passError) return error(passError);
      if (usuarios.some((u) => String(u.email || '').toLowerCase() === correo)) {
        return error('Ya existe un usuario con ese correo.', 409);
      }
      const creado = await api.crear({
        email: correo,
        password: String(body.password),
        email_confirm: true,
        app_metadata: { role: rol },
        user_metadata: { full_name: nombre },
      });
      await api.auditar(actor, 'crear', creado, { nombre, correo, rol });
      return json({ ok: true, usuario: usuarioPublico(creado) }, 201);
    }

    const id = String(body.id || '');
    const objetivo = usuarios.find((u) => u.id === id);
    if (!objetivo) return error('El usuario ya no existe. Actualiza la lista.', 404);

    if (accion === 'eliminar') {
      const proteccion = validarProteccionMaestro({ actor, objetivo, usuarios, eliminar: true });
      if (proteccion) return error(proteccion, 409);
      await api.eliminar(id);
      await api.auditar(actor, 'eliminar', objetivo, { correo: objetivo.email, rol: normalizarRol(objetivo.app_metadata?.role) });
      return json({ ok: true, eliminado: id });
    }

    if (accion === 'activar' || accion === 'desactivar') {
      const desactivar = accion === 'desactivar';
      const proteccion = validarProteccionMaestro({ actor, objetivo, usuarios, desactivar });
      if (proteccion) return error(proteccion, 409);
      const actualizado = await api.actualizar(id, { ban_duration: desactivar ? '876000h' : 'none' });
      await api.auditar(actor, accion, actualizado, { correo: actualizado.email });
      return json({ ok: true, usuario: usuarioPublico(actualizado) });
    }

    // actualizar nombre/correo/rol/contraseña (contraseña opcional)
    const payload: Record<string, unknown> = {};
    const detalle: Record<string, unknown> = {};
    let nuevoRol: RolGestionable | null = null;
    if (body.nombre !== undefined) {
      const nombre = String(body.nombre || '').trim();
      if (!nombre) return error('El nombre no puede quedar vacío.');
      payload.user_metadata = { ...(objetivo.user_metadata || {}), full_name: nombre };
      detalle.nombre = nombre;
    }
    if (body.correo !== undefined || body.usuario !== undefined) {
      const correo = resolverCorreoGestion(body.correo || body.usuario);
      if (!correo) return error('Escribe un usuario corto válido o un correo completo válido.');
      if (usuarios.some((u) => u.id !== id && String(u.email || '').toLowerCase() === correo)) {
        return error('Ya existe otro usuario con ese correo.', 409);
      }
      payload.email = correo;
      payload.email_confirm = true;
      detalle.correoAnterior = objetivo.email;
      detalle.correo = correo;
    }
    if (body.rol !== undefined) {
      nuevoRol = normalizarRol(body.rol);
      if (!nuevoRol) return error('Elige un rol válido.');
      payload.app_metadata = { ...(objetivo.app_metadata || {}), role: nuevoRol };
      detalle.rolAnterior = normalizarRol(objetivo.app_metadata?.role);
      detalle.rol = nuevoRol;
    }
    if (body.password) {
      const passError = validarContrasena(body.password);
      if (passError) return error(passError);
      payload.password = String(body.password);
      detalle.contrasenaCambiada = true;
    }
    if (Object.keys(payload).length === 0) return error('No hay cambios para guardar.');
    const proteccion = validarProteccionMaestro({ actor, objetivo, usuarios, nuevoRol });
    if (proteccion) return error(proteccion, 409);
    const actualizado = await api.actualizar(id, payload);
    await api.auditar(actor, 'actualizar', actualizado, detalle);
    return json({ ok: true, usuario: usuarioPublico(actualizado) });
  } catch (err) {
    console.error('gestionar-usuarios falló', err);
    return error(err instanceof Error ? err.message : 'No se pudo completar la gestión de usuarios.', 500);
  }
});
