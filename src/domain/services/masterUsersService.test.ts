import { describe, expect, it, vi, beforeEach } from 'vitest';

const invoke = vi.fn();
vi.mock('../supabaseClient', () => ({
  supabase: { functions: { invoke: (...args: any[]) => invoke(...args) } },
  isSupabaseConfigured: true,
}));

import { crearUsuarioMaestro, listarUsuariosMaestro } from './masterUsersService';

describe('masterUsersService', () => {
  beforeEach(() => invoke.mockReset());
  it('lista invocando la Edge Function', async () => {
    invoke.mockResolvedValue({ data: { ok: true, usuarios: [{ id: '1' }] }, error: null });
    await expect(listarUsuariosMaestro()).resolves.toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith('gestionar-usuarios', { body: { accion: 'listar' } });
  });
  it('crea con rol y contraseña solo hacia la función', async () => {
    invoke.mockResolvedValue({ data: { ok: true, usuario: { id: '2' } }, error: null });
    await crearUsuarioMaestro({ nombre: 'Ana', usuarioOCorreo: 'Ana', password: 'Clave123', rol: 'recepcion' });
    expect(invoke.mock.calls[0][1]).toMatchObject({ body: { accion: 'crear', correo: 'Ana', rol: 'recepcion' } });
  });
  it('función no desplegada da mensaje claro', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('Failed to send a request') });
    await expect(listarUsuariosMaestro()).rejects.toThrow('migración 0007');
  });
});
