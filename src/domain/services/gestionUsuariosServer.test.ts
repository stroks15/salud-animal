import { describe, expect, it } from 'vitest';
import {
  detalleAuditoriaSeguro, esMaestro, resolverCorreoGestion, usuarioPublico,
  validarContrasena, validarProteccionMaestro,
} from '../../../supabase/functions/_shared/gestionUsuarios';

const maestro = { id: 'm1', email: 'dexterh4ck@gmail.com', app_metadata: { role: 'maestro' } };
const admin = { id: 'a1', email: 'carlos@salud-animal.mx', app_metadata: { role: 'admin' } };

describe('gestionar-usuarios (servidor)', () => {
  it('solo maestro pasa; admin no', () => {
    expect(esMaestro(maestro)).toBe(true);
    expect(esMaestro(admin)).toBe(false);
    expect(esMaestro({ id: 'x', app_metadata: {}, user_metadata: { role: 'maestro' } } as any)).toBe(false);
  });
  it('usuario corto se mapea y correo completo se respeta', () => {
    expect(resolverCorreoGestion('Ana')).toBe('ana@salud-animal.mx');
    expect(resolverCorreoGestion('ana@ejemplo.mx')).toBe('ana@ejemplo.mx');
    expect(resolverCorreoGestion('Dexterh4ck')).toBe('dexterh4ck@gmail.com');
    expect(resolverCorreoGestion('dexterh4ck@gmail.com')).toBe('dexterh4ck@gmail.com');
    expect(resolverCorreoGestion('Carlos')).toBe('carlos@salud-animal.mx');
    expect(resolverCorreoGestion('no valido')).toBeNull();
  });
  it('contraseña mínima con letras y número', () => {
    expect(validarContrasena('corta1')).toContain('8');
    expect(validarContrasena('sololetras')).toContain('número');
    expect(validarContrasena('Clave123')).toBeNull();
  });
  it('usuario público nunca expone hash ni contraseña', () => {
    const pub = usuarioPublico({ ...admin, encrypted_password: 'hash', user_metadata: { full_name: 'Carlos' } } as any);
    expect(pub).toMatchObject({ nombre: 'Carlos', rol: 'admin', activo: true });
    expect(JSON.stringify(pub)).not.toContain('hash');
    expect(usuarioPublico({ ...maestro, user_metadata: { full_name: 'Dexterh4ck' } } as any)).toMatchObject({ usuario: 'Dexterh4ck', correo: 'dexterh4ck@gmail.com', rol: 'maestro' });
  });
  it('protege propio maestro y último maestro', () => {
    expect(validarProteccionMaestro({ actor: maestro, objetivo: maestro, usuarios: [maestro, admin], nuevoRol: 'admin' })).toContain('propia cuenta maestra');
    const otro = { id: 'm2', email: 'otro@salud-animal.mx', app_metadata: { role: 'maestro' } };
    expect(validarProteccionMaestro({ actor: otro, objetivo: maestro, usuarios: [maestro, admin], desactivar: true })).toContain('último maestro');
    expect(validarProteccionMaestro({ actor: otro, objetivo: maestro, usuarios: [maestro, otro], nuevoRol: 'admin' })).toBeNull();
  });
  it('auditoría elimina secretos', () => {
    expect(detalleAuditoriaSeguro({ rol: 'admin', password: 'x', token: 'y' })).toEqual({ rol: 'admin' });
  });
});
