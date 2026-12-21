import { describe, expect, it } from 'vitest';
import { resumirTableroDiario } from './tableroDiarioService';

describe('resumirTableroDiario', () => {
  it('agrega citas, stock y dinero del día sin contar canceladas', () => {
    const resumen = resumirTableroDiario({
      fecha: '2026-12-20',
      citas: [
        { id: '1', date: '2026-12-20', time: '10:00', status: 'pending' },
        { id: '2', date: '2026-12-20', time: '09:00', status: 'cancelled' },
      ] as never,
      pacientes: [],
      dosis: [],
      productos: [
        { id: 'a', currentStock: 2, minStock: 5 },
        { id: 'b', currentStock: 0, minStock: 5 },
      ] as never,
      recibos: [{ date: '2026-12-20T12:00:00', totalAmount: 500 }] as never,
      gastos: [{ date: '2026-12-20', amount: 125 }] as never,
    });
    expect(resumen.citasHoy).toHaveLength(1);
    expect(resumen.citasSinConfirmar).toBe(1);
    expect(resumen.stockBajo).toHaveLength(1);
    expect(resumen.sinStock).toHaveLength(1);
    expect(resumen.balanceHoy).toBe(375);
  });
});
