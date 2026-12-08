import { describe, it, expect, vi } from 'vitest';
import { authenticateUser, getDemoCredentials, saveUserSession, loadSavedUserSession, clearUserSession } from './authService';
import { supabase } from '../supabaseClient';

describe('authService', () => {
  it('authenticateUser should validate email credentials with Supabase Auth correctly', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-1',
          email: 'admin@salud-animal.mx',
          user_metadata: { full_name: 'Carlos', role: 'Administrador' }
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
          user_metadata: { full_name: 'Veterinaria', role: 'Veterinario' }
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
  });

  it('authenticateUser should reject invalid credentials or missing email', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: { user: null, session: null },
      error: new Error('Invalid login credentials') as any
    });

    const user = await authenticateUser('wrong@salud-animal.mx', 'WrongPassword');
    expect(user).toBeNull();
  });

  it('authenticateUser should prioritize user_metadata.role = "Administrador" even if email contains "veterinaria"', async () => {
    vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-carlos',
          email: 'clinica.veterinaria@gmail.com',
          user_metadata: { full_name: 'Carlos', role: 'Administrador', roleLabel: 'Administrador General' }
        } as any,
        session: {} as any
      },
      error: null
    });

    const user = await authenticateUser('clinica.veterinaria@gmail.com', 'SaludAnimal2026!');
    expect(user).not.toBeNull();
    expect(user?.role).toBe('Administrador');
    expect(user?.name).toBe('Carlos');
    expect(user?.roleLabel).toBe('Administrador General');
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
});
