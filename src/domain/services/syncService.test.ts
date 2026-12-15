import { describe, expect, it } from 'vitest';
import { TABLAS_SINCRONIZACION, fusionarConPendientesLocales, hayFormularioEnEdicion } from './syncService';

describe('syncService', () => {
  it('incluye agenda, consultas, cobros e inventario', () => {
    expect(TABLAS_SINCRONIZACION).toContain('salud_animal_turnos_clinica');
    expect(TABLAS_SINCRONIZACION).toContain('salud_animal_consultas_clinicas');
    expect(TABLAS_SINCRONIZACION).toContain('salud_animal_recibos');
    expect(TABLAS_SINCRONIZACION).toContain('salud_animal_productos');
  });
  it('refresco remoto reemplaza borrados pero conserva pendientes locales', () => {
    expect(fusionarConPendientesLocales([{ id: 'uuid-1' }], [{ id: 'uuid-1' }, { id: 'app-123' }, { id: 'uuid-borrado' }]))
      .toEqual([{ id: 'uuid-1' }, { id: 'app-123' }]);
    expect(fusionarConPendientesLocales([], [{ id: 'uuid-1' }])).toEqual([]);
  });
  it('detecta formulario en edición para posponer refresco', () => {
    const input = document.createElement('input');
    document.body.appendChild(input); input.focus();
    expect(hayFormularioEnEdicion()).toBe(true);
    input.blur(); input.remove();
    expect(hayFormularioEnEdicion()).toBe(false);
  });
});
