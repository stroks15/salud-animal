import { describe, expect, it } from 'vitest';
import {
  cargarInactividad,
  describirEquipo,
  guardarInactividad,
  leerUltimoAccesoEquipo,
  normalizarInactividad,
  registrarAccesoEquipo,
  tiemposInactividad,
} from './sesionSeguridadService';

function storageFalso() {
  const datos = new Map<string, string>();
  return {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => void datos.set(k, v),
  };
}

describe('sesionSeguridadService', () => {
  it('inactividad: solo opciones válidas, por defecto 15 min', () => {
    expect(normalizarInactividad(10)).toBe(10);
    expect(normalizarInactividad(0)).toBe(0);
    expect(normalizarInactividad(7)).toBe(15);
    expect(normalizarInactividad('basura')).toBe(15);
    const s = storageFalso();
    expect(cargarInactividad(s)).toBe(15);
    expect(guardarInactividad(s, 30)).toBe(30);
    expect(cargarInactividad(s)).toBe(30);
  });

  it('tiempos: aviso 60 s antes del cierre; 0 desactiva', () => {
    expect(tiemposInactividad(15)).toEqual({ avisoMs: 14 * 60_000, cierreMs: 15 * 60_000 });
    expect(tiemposInactividad(0)).toEqual({ avisoMs: 0, cierreMs: 0 });
  });

  it('describe el equipo sin ubicación', () => {
    expect(
      describirEquipo('Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36').resumen,
    ).toBe('Android · Chrome');
    expect(
      describirEquipo('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1').resumen,
    ).toBe('iPhone · Safari');
    expect(
      describirEquipo('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120').resumen,
    ).toBe('Windows · Edge');
  });

  it('registra y lee el último acceso de este equipo', () => {
    const s = storageFalso();
    registrarAccesoEquipo(s, 'Luis', 'Mozilla/5.0 (Linux; Android 14) Chrome/120', new Date('2026-12-26T14:00:00Z'));
    const acceso = leerUltimoAccesoEquipo(s);
    expect(acceso?.usuario).toBe('Luis');
    expect(acceso?.equipo).toBe('Android · Chrome');
    expect(leerUltimoAccesoEquipo(storageFalso())).toBeNull();
  });
});
