import { describe, it, expect, beforeEach } from 'vitest';
import {
  LOCAL_USERS_STORAGE_KEY,
  authenticateLocalUser,
  changeLocalUserPassword,
  clearLocalUsersStore,
  createLocalUser,
  deleteLocalUser,
  hashPassword,
  listLocalUsers,
  resetLocalUserPassword,
  setLocalUserActive,
  updateLocalUser,
  verifyPassword
} from './userManagementService';

describe('userManagementService', () => {
  beforeEach(() => {
    clearLocalUsersStore();
  });

  it('debe sembrar las 3 cuentas demo con la contraseña SaludAnimal123 hasheada, no en texto plano', async () => {
    const users = await listLocalUsers();
    expect(users.length).toBe(3);
    expect(users.map((u) => u.username)).toEqual(['Carlos', 'Luis', 'Veterinario']);
    expect(users.map((u) => u.role)).toEqual(['Administrador', 'Recepcion', 'Veterinario']);

    const raw = localStorage.getItem(LOCAL_USERS_STORAGE_KEY) || '';
    expect(raw).not.toContain('SaludAnimal123');
    for (const user of users) {
      expect(user.passwordHash).not.toBe('SaludAnimal123');
      expect(user.isActive).toBe(true);
      expect(await verifyPassword('SaludAnimal123', user.passwordHash)).toBe(true);
    }
  });

  it('hashPassword debe ser determinista y verifyPassword debe rechazar otra contraseña', async () => {
    const hash1 = await hashPassword('MiClaveSegura1');
    const hash2 = await hashPassword('MiClaveSegura1');
    expect(hash1).toBe(hash2);
    expect(await verifyPassword('MiClaveSegura1', hash1)).toBe(true);
    expect(await verifyPassword('OtraClave123', hash1)).toBe(false);
  });

  it('crear usuario debe permitir entrar con la contraseña correcta y no con una incorrecta', async () => {
    const created = await createLocalUser({
      username: 'Ana',
      name: 'Ana Martínez',
      email: 'ana@salud-animal.mx',
      role: 'Veterinario',
      password: 'AnaClave123'
    });
    expect(created.username).toBe('Ana');
    expect(created.role).toBe('Veterinario');
    expect(created.roleLabel).toBe('Médico Veterinario');
    expect(created.isActive).toBe(true);

    const ok = await authenticateLocalUser('ana@salud-animal.mx', 'AnaClave123');
    expect(ok).not.toBeNull();
    expect(ok?.name).toBe('Ana Martínez');

    const byUsername = await authenticateLocalUser('Ana', 'AnaClave123');
    expect(byUsername).not.toBeNull();

    expect(await authenticateLocalUser('ana@salud-animal.mx', 'ClaveEquivocada')).toBeNull();
    expect(await authenticateLocalUser('nadie@salud-animal.mx', 'AnaClave123')).toBeNull();
  });

  it('crear usuario debe rechazar usuario o correo duplicados y contraseñas cortas', async () => {
    await createLocalUser({
      username: 'Ana',
      name: 'Ana Martínez',
      email: 'ana@salud-animal.mx',
      role: 'Recepcion',
      password: 'AnaClave123'
    });

    await expect(
      createLocalUser({
        username: 'ana',
        name: 'Otra Ana',
        email: 'otra@salud-animal.mx',
        role: 'Recepcion',
        password: 'OtraClave123'
      })
    ).rejects.toThrow('nombre de usuario');

    await expect(
      createLocalUser({
        username: 'Otra',
        name: 'Otra Ana',
        email: 'ANA@salud-animal.mx',
        role: 'Recepcion',
        password: 'OtraClave123'
      })
    ).rejects.toThrow('correo');

    await expect(
      createLocalUser({
        username: 'Corta',
        name: 'Clave Corta',
        email: 'corta@salud-animal.mx',
        role: 'Recepcion',
        password: 'corta'
      })
    ).rejects.toThrow('al menos 8 caracteres');
  });

  it('el login demo debe seguir funcionando con las cuentas semilla (Carlos, Luis, Veterinario)', async () => {
    const carlos = await authenticateLocalUser('Carlos', 'SaludAnimal123');
    expect(carlos).not.toBeNull();
    expect(carlos?.role).toBe('Administrador');
    const luis = await authenticateLocalUser('luis@salud-animal.mx', 'SaludAnimal123');
    expect(luis).not.toBeNull();
    expect(luis?.role).toBe('Recepcion');
    const vet = await authenticateLocalUser('Veterinario', 'SaludAnimal123');
    expect(vet).not.toBeNull();
    expect(vet?.role).toBe('Veterinario');
    expect(await authenticateLocalUser('Carlos', 'SaludAnimal000')).toBeNull();
  });

  it('desactivar debe impedir entrar y activar debe permitirlo de nuevo', async () => {
    const created = await createLocalUser({
      username: 'Ana',
      name: 'Ana Martínez',
      email: 'ana@salud-animal.mx',
      role: 'Recepcion',
      password: 'AnaClave123'
    });

    setLocalUserActive(created.id, false);
    expect(await authenticateLocalUser('Ana', 'AnaClave123')).toBeNull();

    const reactivated = setLocalUserActive(created.id, true);
    expect(reactivated.isActive).toBe(true);
    expect(await authenticateLocalUser('Ana', 'AnaClave123')).not.toBeNull();
  });

  it('cambiar contraseña debe exigir la actual y la vieja debe dejar de funcionar', async () => {
    const created = await createLocalUser({
      username: 'Ana',
      name: 'Ana Martínez',
      email: 'ana@salud-animal.mx',
      role: 'Recepcion',
      password: 'AnaClave123'
    });

    await expect(
      changeLocalUserPassword(created.id, 'ClaveEquivocada', 'AnaNueva123')
    ).rejects.toThrow('contraseña actual');

    await changeLocalUserPassword(created.id, 'AnaClave123', 'AnaNueva123');
    expect(await authenticateLocalUser('Ana', 'AnaClave123')).toBeNull();
    expect(await authenticateLocalUser('Ana', 'AnaNueva123')).not.toBeNull();
  });

  it('restablecer contraseña debe permitir entrar con la nueva y no con la vieja', async () => {
    const created = await createLocalUser({
      username: 'Ana',
      name: 'Ana Martínez',
      email: 'ana@salud-animal.mx',
      role: 'Recepcion',
      password: 'AnaClave123'
    });

    const returned = await resetLocalUserPassword(created.id, 'AnaReset123');
    expect(returned).toBe('AnaReset123');
    expect(await authenticateLocalUser('Ana', 'AnaClave123')).toBeNull();
    expect(await authenticateLocalUser('Ana', 'AnaReset123')).not.toBeNull();
  });

  it('restablecer sin contraseña debe generar una temporal que sí funciona', async () => {
    const users = await listLocalUsers();
    const carlos = users.find((u) => u.username === 'Carlos');
    expect(carlos).toBeDefined();

    const temp = await resetLocalUserPassword(carlos!.id);
    expect(temp.length).toBeGreaterThanOrEqual(8);
    expect(await authenticateLocalUser('Carlos', 'SaludAnimal123')).toBeNull();
    expect(await authenticateLocalUser('Carlos', temp)).not.toBeNull();
  });

  it('editar debe actualizar nombre y rol, y eliminar debe quitar el acceso', async () => {
    const created = await createLocalUser({
      username: 'Ana',
      name: 'Ana Martínez',
      email: 'ana@salud-animal.mx',
      role: 'Recepcion',
      password: 'AnaClave123'
    });

    const updated = updateLocalUser(created.id, { name: 'Ana M. López', role: 'Veterinario' });
    expect(updated.name).toBe('Ana M. López');
    expect(updated.role).toBe('Veterinario');
    expect(updated.roleLabel).toBe('Médico Veterinario');

    const logged = await authenticateLocalUser('Ana', 'AnaClave123');
    expect(logged?.role).toBe('Veterinario');

    deleteLocalUser(created.id);
    expect(await authenticateLocalUser('Ana', 'AnaClave123')).toBeNull();
    expect((await listLocalUsers()).some((u) => u.id === created.id)).toBe(false);
  });

  it('no debe permitir eliminar ni desactivar al último administrador activo', async () => {
    const users = await listLocalUsers();
    const carlos = users.find((u) => u.username === 'Carlos');
    expect(carlos).toBeDefined();

    expect(() => deleteLocalUser(carlos!.id)).toThrow('último administrador');
    expect(() => setLocalUserActive(carlos!.id, false)).toThrow('último administrador');

    // Con un segundo administrador activo, sí se puede desactivar a Carlos.
    await createLocalUser({
      username: 'Admin2',
      name: 'Segunda Admin',
      email: 'admin2@salud-animal.mx',
      role: 'Administrador',
      password: 'Admin2Clave123'
    });
    expect(setLocalUserActive(carlos!.id, false).isActive).toBe(false);
  });
});
