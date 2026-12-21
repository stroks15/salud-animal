import { describe, expect, it, vi, beforeEach } from 'vitest';

const invoke = vi.fn();
const getSession = vi.fn();
const refreshSession = vi.fn();
vi.mock('../supabaseClient', () => ({
  supabase: {
    functions: { invoke: (...args: any[]) => invoke(...args) },
    auth: {
      getSession: (...args: any[]) => getSession(...args),
      refreshSession: (...args: any[]) => refreshSession(...args),
    },
  },
  isSupabaseConfigured: true,
}));

import { crearUsuarioMaestro, listarUsuariosMaestro } from './masterUsersService';

const conSesion = (token = 'token-1') => ({ data: { session: { access_token: token } }, error: null });

describe('masterUsersService', () => {
  beforeEach(() => {
    invoke.mockReset(); getSession.mockReset(); refreshSession.mockReset();
    getSession.mockResolvedValue(conSesion());
  });
  it('lista invocando la Edge Function con el token de la sesión', async () => {
    invoke.mockResolvedValue({ data: { ok: true, usuarios: [{ id: '1' }] }, error: null });
    await expect(listarUsuariosMaestro()).resolves.toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith('gestionar-usuarios', {
      body: { accion: 'listar' },
      headers: { Authorization: 'Bearer token-1' },
    });
  });
  it('crea con rol y contraseña solo hacia la función', async () => {
    invoke.mockResolvedValue({ data: { ok: true, usuario: { id: '2' } }, error: null });
    await crearUsuarioMaestro({ nombre: 'Ana', usuarioOCorreo: 'Ana', password: 'Clave123', rol: 'recepcion' });
    expect(invoke.mock.calls[0][1]).toMatchObject({ body: { accion: 'crear', correo: 'Ana', rol: 'recepcion' } });
  });
  it('sin sesión pide volver a entrar y no invoca como anon', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(listarUsuariosMaestro()).rejects.toThrow('vuelve a entrar como Dexterh4ck');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('ante 401 refresca la sesión y reintenta una vez con el token nuevo', async () => {
    const error401: any = new Error('Sesión no válida');
    error401.context = { status: 401 };
    invoke
      .mockResolvedValueOnce({ data: null, error: error401 })
      .mockResolvedValueOnce({ data: { ok: true, usuarios: [] }, error: null });
    refreshSession.mockResolvedValue(conSesion('token-2'));
    getSession.mockResolvedValueOnce(conSesion('token-1')).mockResolvedValueOnce(conSesion('token-2'));
    await expect(listarUsuariosMaestro()).resolves.toEqual([]);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1][1].headers).toEqual({ Authorization: 'Bearer token-2' });
  });
  it('muestra el error real del servidor clonando la respuesta', async () => {
    const contexto = {
      status: 403,
      clone: vi.fn(() => ({ json: async () => ({ error: 'Solo la cuenta maestra puede gestionar usuarios.' }) })),
      json: vi.fn(async () => { throw new Error('body ya consumido'); }),
    };
    const error: any = new Error('Edge Function returned a non-2xx status code');
    error.context = contexto;
    invoke.mockResolvedValue({ data: null, error });
    await expect(listarUsuariosMaestro()).rejects.toThrow('Solo la cuenta maestra');
    expect(contexto.clone).toHaveBeenCalled();
    expect(contexto.json).not.toHaveBeenCalled();
  });
  it('función no desplegada da mensaje claro', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('Failed to send a request') });
    await expect(listarUsuariosMaestro()).rejects.toThrow('migración 0007');
  });
});
