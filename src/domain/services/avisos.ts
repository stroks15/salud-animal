/**
 * Avisos emergentes (toasts) de la Clínica Veterinaria Salud Animal,
 * con Sonner (https://github.com/emilkowalski/sonner, licencia MIT).
 *
 * API única para toda la app:
 *   avisar.exito('Paciente guardado')
 *   avisar.error('No se pudo guardar: revisa tu conexión')
 *   avisar.info('Recordatorio encolado')
 *
 * El único <Toaster> vive en App.tsx. Los errores NO se descartan
 * solos: quedan visibles hasta que el personal los cierra con la X,
 * para que un fallo de guardado nunca pase desapercibido.
 */
import { toast } from 'sonner';

/**
 * Datos de ejemplo SOLO con demo explícito (VITE_DEMO_LOGIN === 'true').
 * Es el criterio estricto de App.tsx para mockData: sin ese flag no hay
 * datos inventados y las vistas no deben anunciar guardados en demo.
 */
export function datosDeEjemploActivos(): boolean {
  return (import.meta as any).env?.VITE_DEMO_LOGIN === 'true';
}

export const avisar = {
  /** Confirmación breve de que algo sí se guardó/hizo. */
  exito: (mensaje: string): void => {
    toast.success(mensaje, { duration: 4000 });
  },
  /**
   * Error que exige atención: no se autodescarta (duration Infinity)
   * y trae botón de cerrar para descartarlo a mano.
   */
  error: (mensaje: string): void => {
    toast.error(mensaje, { duration: Infinity, closeButton: true });
  },
  /** Información neutra, sin urgencia. */
  info: (mensaje: string): void => {
    toast.info(mensaje, { duration: 5000 });
  },
};

export default avisar;
