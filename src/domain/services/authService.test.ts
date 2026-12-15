import { describe, it, expect, vi, afterEach } from 'vitest';
import { authenticateUser, getDemoCredentials, saveUserSession, loadSavedUserSession, clearUserSession, restoreSavedUserSession, resolveLoginEmail, roleFromAppMetadata } from './authService';
import { supabase } from '../supabaseClient';

describe('authService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('authenticateUser should validate email credentials with Supabase Auth correctly', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-1',
          email: 'admin@salud-animal.mx',
          app_metadata: { role: 'admin' }, user_metadata: { full_name: 'Carlos' }
        } as any,
        session: {} as any
      },
      error: null
    });

    const user = await authenticateUser('admin@salud-animal.mx', 'SaludAnimal123');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Administrador');
    expect(user?.name).toBe('Carlos');
  });

  it('authenticateUser should validate Veterinario email credentials correctly', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-2',
          email: 'vet@salud-animal.mx',
          app_metadata: { role: 'veterinario' }, user_metadata: { full_name: 'Veterinaria' }
        } as any,
        session: {} as any
      },
      error: null
    });

    const user = await authenticateUser('vet@salud-animal.mx', 'SaludAnimal123');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Veterinario');
    expect(user?.name).toBe('Veterinaria');
  });

  it('authenticateUser should validate Recepcion credentials correctly (demo: Luis)', async () => {
    const user = await authenticateUser('luis@salud-animal.mx', 'SaludAnimal123');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Recepcion');
    expect(user?.name).toBe('Luis');
  });

  it('authenticateUser should accept demo login by username too', async () => {
    const user = await authenticateUser('Carlos', 'SaludAnimal123');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Administrador');
    expect(user?.name).toBe('Carlos');
    // La sesión usa el nombre de usuario, no el correo.
    expect(user?.username).toBe('Carlos');
  });

  it('authenticateUser should accept login by username without email (luis)', async () => {
    const user = await authenticateUser('luis', 'SaludAnimal123');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Recepcion');
    expect(user?.username).toBe('Luis');
  });

  it('authenticateUser should fall back to Supabase Auth with the internal email when the local password does not match', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-carlos',
          email: 'carlos@salud-animal.mx',
          app_metadata: { role: 'admin' }, user_metadata: { full_name: 'Carlos' }
        } as any,
        session: {} as any
      },
      error: null
    });

    // El usuario escribe solo "carlos" y la contraseña de Supabase Auth;
    // el correo se resuelve por dentro y nunca se pide en la pantalla.
    const user = await authenticateUser('carlos', 'ClaveDeSupabase123');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Administrador');
    expect(user?.username).toBe('Carlos');
  });

  it('authenticateUser should reject an unknown username (no email to resolve)', async () => {
    const user = await authenticateUser('desconocido', 'CualquierClave123');
    expect(user).toBeNull();
  });

  it('authenticateUser should reject invalid credentials or missing email', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: { user: null, session: null },
      error: new Error('Invalid login credentials') as any
    });

    const user = await authenticateUser('wrong@salud-animal.mx', 'WrongPassword');
    expect(user).toBeNull();
  });

  it('authenticateUser should deny Supabase user whose role is only in user_metadata', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-carlos',
          email: 'clinica.veterinaria@gmail.com',
          app_metadata: {}, user_metadata: { full_name: 'Carlos', role: 'Administrador', roleLabel: 'Administrador General' }
        } as any,
        session: {} as any
      },
      error: null
    });

    vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null } as any);
    const user = await authenticateUser('clinica.veterinaria@gmail.com', 'SaludAnimal2026!');
    expect(user).toBeNull();
  });

  it('getDemoCredentials should return the 3 specified role credentials', () => {
    const demo = getDemoCredentials();
    expect(demo.length).toBe(3);
    expect(demo[0].username).toBe('Carlos');
    expect(demo[1].username).toBe('Luis');
    expect(demo[2].username).toBe('Veterinario');
  });

  it('session persistence helpers should save, load, and clear session in localStorage', () => {
    const mockSession = {
      username: 'admin@salud-animal.mx',
      name: 'Carlos',
      role: 'Administrador' as const,
      roleLabel: 'Administrador General'
    };

    saveUserSession(mockSession);
    expect(loadSavedUserSession()).toEqual(mockSession);

    clearUserSession();
    expect(loadSavedUserSession()).toBeNull();
  });

  it('resolveLoginEmail maps short usernames and accepts full email', () => {
    expect(resolveLoginEmail('Carlos')).toBe('carlos@salud-animal.mx');
    expect(resolveLoginEmail('luis')).toBe('luis@salud-animal.mx');
    expect(resolveLoginEmail('Veterinario')).toBe('veterinario@salud-animal.mx');
    expect(resolveLoginEmail('Dexterh4ck')).toBe('dexterh4ck@gmail.com');
    expect(resolveLoginEmail('dexterh4ck@gmail.com')).toBe('dexterh4ck@gmail.com');
    expect(resolveLoginEmail('persona@ejemplo.mx')).toBe('persona@ejemplo.mx');
    expect(resolveLoginEmail('desconocido')).toBeNull();
  });

  it('roleFromAppMetadata accepts only exact valid roles', () => {
    expect(roleFromAppMetadata({ role: 'admin' })).toBe('Administrador');
    expect(roleFromAppMetadata({ role: 'Administrador' })).toBe('Administrador');
    expect(roleFromAppMetadata({ role: 'maestro' })).toBe('Administrador');
    expect(roleFromAppMetadata({ role: 'veterinario' })).toBe('Veterinario');
    expect(roleFromAppMetadata({ role: 'recepción' })).toBe('Recepcion');
    expect(roleFromAppMetadata({ role: 'superadmin' })).toBeNull();
    expect(roleFromAppMetadata({})).toBeNull();
    expect(roleFromAppMetadata(null)).toBeNull();
  });

  it('with demo disabled, local/demo credentials do not authenticate', async () => {
    vi.stubEnv('VITE_DEMO_LOGIN', 'false');
    localStorage.setItem('salud_animal_local_users', JSON.stringify([{ username: 'Carlos' }]));
    const signIn = vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValue({
      data: { user: null, session: null },
      error: new Error('Invalid login credentials') as any
    });

    const user = await authenticateUser('Carlos', 'SaludAnimal123');
    expect(user).toBeNull();
    expect(signIn).toHaveBeenCalledWith({
      email: 'carlos@salud-animal.mx',
      password: 'SaludAnimal123'
    });
    expect(getDemoCredentials()).toEqual([]);
  });

  it('with demo disabled, Dexterh4ck short username uses Supabase app_metadata role', async () => {
    vi.stubEnv('VITE_DEMO_LOGIN', 'false');
    const signIn = vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-dexter',
          email: 'dexterh4ck@gmail.com',
          app_metadata: { role: 'maestro' },
          user_metadata: { full_name: 'Dexterh4ck' }
        } as any,
        session: {} as any
      },
      error: null
    });

    const user = await authenticateUser('Dexterh4ck', 'ClaveReal123');
    expect(signIn).toHaveBeenCalledWith({ email: 'dexterh4ck@gmail.com', password: 'ClaveReal123' });
    expect(user?.username).toBe('Dexterh4ck');
    expect(user?.email).toBe('dexterh4ck@gmail.com');
    expect(user?.role).toBe('Administrador');
    expect(user?.appRole).toBe('maestro');
    expect(user?.isMaster).toBe(true);
    expect(user?.roleLabel).toBe('Maestro');
  });

  it('with demo disabled, saved local session is cleared without Supabase session', async () => {
    vi.stubEnv('VITE_DEMO_LOGIN', 'false');
    saveUserSession({
      username: 'Carlos',
      name: 'Carlos',
      role: 'Administrador',
      roleLabel: 'Administrador General'
    });
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
      data: { session: null },
      error: null
    } as any);

    await expect(restoreSavedUserSession()).resolves.toBeNull();
    expect(loadSavedUserSession()).toBeNull();
  });

  it('with demo disabled, saved session restores only with valid Supabase role', async () => {
    vi.stubEnv('VITE_DEMO_LOGIN', 'false');
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
      data: {
        session: {
          user: {
            id: 'user-luis',
            email: 'luis@salud-animal.mx',
            app_metadata: { role: 'admin' },
            user_metadata: { full_name: 'Luis' }
          }
        }
      },
      error: null
    } as any);

    const session = await restoreSavedUserSession();
    expect(session?.username).toBe('Luis');
    expect(session?.role).toBe('Administrador');
    expect(loadSavedUserSession()).toEqual(session);
  });
});
