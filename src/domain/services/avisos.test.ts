import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { toast } from 'sonner';
import { avisar } from './avisos';

describe('avisos (Sonner)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exito muestra un toast de éxito temporal', () => {
    avisar.exito('Paciente guardado');
    expect(toast.success).toHaveBeenCalledWith('Paciente guardado', { duration: 4000 });
  });

  it('error NO se autodescarta: duración infinita y botón de cerrar', () => {
    avisar.error('No se pudo guardar');
    expect(toast.error).toHaveBeenCalledWith('No se pudo guardar', {
      duration: Infinity,
      closeButton: true,
    });
  });

  it('info muestra un toast informativo temporal', () => {
    avisar.info('Recordatorio encolado');
    expect(toast.info).toHaveBeenCalledWith('Recordatorio encolado', { duration: 5000 });
  });
});
