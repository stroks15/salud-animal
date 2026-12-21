import { describe, expect, it } from 'vitest';
import { aCsv, calcularDosisPorPeso, estadoCaducidad, formatearTicket } from './herramientasClinicas';
describe('herramientasClinicas', () => {
  it('dosis por peso con ml y validación', () => { expect(calcularDosisPorPeso(10, 5, 50)?.ml).toBe(1); expect(calcularDosisPorPeso(0, 5)).toBeNull(); });
  it('caducidad', () => { expect(estadoCaducidad('2026-12-01', '2026-12-21')).toBe('vencido'); expect(estadoCaducidad('2027-01-10', '2026-12-21')).toBe('por_vencer'); expect(estadoCaducidad(undefined, '2026-12-21')).toBe('sin_dato'); });
  it('ticket 58 respeta ancho', () => { expect(formatearTicket(['Clínica Veterinaria Salud Animal urgencias 24 horas'], 58).split('\n').every((l) => l.length <= 32)).toBe(true); });
  it('csv escapa comillas', () => { expect(aCsv([{ a: 'x"y' }])).toContain('"x""y"'); });
});
