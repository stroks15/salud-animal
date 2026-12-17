import { describe, it, expect, vi, beforeEach } from 'vitest';

// Cliente Supabase simulado: cada tabla responde según `respuestas`.
const respuestas = new Map<string, { data: unknown[] | null; error: unknown }>();

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (tabla: string) => ({
      select: async () => respuestas.get(tabla) ?? { data: [], error: null },
    }),
  },
  isSupabaseConfigured: true,
}));

import {
  fetchPatientsFromSupabase,
  fetchExpensesFromSupabase,
  fetchReceiptsFromSupabase,
  fetchSupplierPaymentsFromSupabase,
  fetchGroomingAppointmentsFromSupabase,
} from './supabaseService';

describe('lectura de colecciones: tabla vacía no es error', () => {
  beforeEach(() => respuestas.clear());

  it('tabla vacía exitosa devuelve [] (dato real), no null', async () => {
    respuestas.set('salud_animal_vw_pacientes', { data: [], error: null });
    respuestas.set('salud_animal_vw_gastos', { data: [], error: null });
    respuestas.set('salud_animal_vw_turnos_peluqueria', { data: [], error: null });
    await expect(fetchPatientsFromSupabase()).resolves.toEqual([]);
    await expect(fetchExpensesFromSupabase()).resolves.toEqual([]);
    await expect(fetchGroomingAppointmentsFromSupabase()).resolves.toEqual([]);
  });

  it('error real de lectura devuelve null', async () => {
    respuestas.set('salud_animal_vw_pacientes', {
      data: null,
      error: { message: 'permission denied' },
    });
    await expect(fetchPatientsFromSupabase()).resolves.toBeNull();
  });

  it('vista vacía de cobros devuelve [] sin caer a la tabla física', async () => {
    respuestas.set('salud_animal_vw_recibos', { data: [], error: null });
    await expect(fetchReceiptsFromSupabase()).resolves.toEqual([]);
  });

  it('pagos a proveedores: vacío es [], error en vista y tabla es null', async () => {
    respuestas.set('salud_animal_vw_pagos_proveedores', { data: [], error: null });
    await expect(fetchSupplierPaymentsFromSupabase()).resolves.toEqual([]);

    respuestas.set('salud_animal_vw_pagos_proveedores', {
      data: null,
      error: { message: 'vista no disponible' },
    });
    respuestas.set('salud_animal_pagos_proveedores', { data: [], error: null });
    await expect(fetchSupplierPaymentsFromSupabase()).resolves.toEqual([]);

    respuestas.set('salud_animal_pagos_proveedores', {
      data: null,
      error: { message: 'sin conexión' },
    });
    await expect(fetchSupplierPaymentsFromSupabase()).resolves.toBeNull();
  });
});
