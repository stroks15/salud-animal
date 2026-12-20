import React, { useEffect, useId, useRef } from 'react';

/**
 * Modal accesible reutilizable de la Clínica Veterinaria Salud Animal.
 *
 * Antes los modales eran <div> sin semántica: sin role="dialog", sin
 * Escape y sin manejo de foco (el teclado seguía navegando la vista
 * de atrás). Este componente aporta la base:
 *   - role="dialog" + aria-modal + aria-labelledby/describedby
 *   - Escape cierra; tocar el fondo cierra (opcional)
 *   - foco inicial en [data-foco-inicial], o en el primer elemento
 *     enfocable, o en el panel
 *   - trampa de foco con Tab / Shift+Tab dentro del panel
 *   - al cerrar devuelve el foco al elemento que lo abrió
 *   - bloquea el scroll del fondo mientras está abierto
 *
 * Uso:
 *   <ModalAccesible abierto={abierto} alCerrar={cerrar} titulo="…">
 *     …contenido…
 *   </ModalAccesible>
 */

export interface ModalAccesibleProps {
  /** Si el modal está visible. */
  abierto: boolean;
  /** Se llama con Escape, con la X o al tocar el fondo. */
  alCerrar: () => void;
  /** Título visible y nombre accesible del diálogo. */
  titulo: string;
  /** Texto descriptivo opcional bajo el título (aria-describedby). */
  descripcion?: string;
  /** Icono decorativo opcional a la izquierda del título. */
  icono?: React.ReactNode;
  /** Permitir cerrar tocando el fondo. Por defecto sí. */
  cerrarAlTocarFondo?: boolean;
  /** Texto accesible del botón de cerrar. Por defecto "Cerrar". */
  etiquetaCerrar?: string;
  /** Clases extra para el panel (ancho, etc.). */
  clasePanel?: string;
  children: React.ReactNode;
}

const SELECTOR_ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Índice siguiente en la trampa de foco (lógica pura, probada).
 * Devuelve -1 si no hay elementos enfocables.
 */
export function siguienteIndiceFoco(
  indiceActual: number,
  total: number,
  haciaAtras: boolean
): number {
  if (total <= 0) return -1;
  if (indiceActual < 0) return haciaAtras ? total - 1 : 0;
  return haciaAtras
    ? (indiceActual - 1 + total) % total
    : (indiceActual + 1) % total;
}

export const ModalAccesible: React.FC<ModalAccesibleProps> = ({
  abierto,
  alCerrar,
  titulo,
  descripcion,
  icono,
  cerrarAlTocarFondo = true,
  etiquetaCerrar = 'Cerrar',
  clasePanel = 'max-w-md',
  children,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const idTitulo = useId();
  const idDescripcion = useId();
  // alCerrar puede cambiar en cada render del padre; se guarda en ref
  // para no re-suscribir listeners ni perder el foco inicial.
  const alCerrarRef = useRef(alCerrar);
  alCerrarRef.current = alCerrar;

  useEffect(() => {
    if (!abierto) return;
    const panel = panelRef.current;
    const elementoPrevio = document.activeElement as HTMLElement | null;
    const overflowPrevio = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const enfocables = (): HTMLElement[] =>
      panel
        ? Array.from(panel.querySelectorAll<HTMLElement>(SELECTOR_ENFOCABLES))
        : [];

    // Foco inicial: el marcado con data-foco-inicial manda (p. ej. el
    // botón "Cancelar" en una confirmación peligrosa).
    const inicial =
      panel?.querySelector<HTMLElement>('[data-foco-inicial]') ??
      enfocables().find((el) => !el.hasAttribute('data-cerrar-modal')) ??
      panel;
    inicial?.focus();

    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') {
        evento.preventDefault();
        alCerrarRef.current();
        return;
      }
      if (evento.key !== 'Tab' || !panel) return;
      const lista = enfocables();
      if (lista.length === 0) {
        evento.preventDefault();
        panel.focus();
        return;
      }
      const actual = lista.indexOf(document.activeElement as HTMLElement);
      const siguiente = siguienteIndiceFoco(actual, lista.length, evento.shiftKey);
      // Solo intervenimos en los extremos o si el foco salió del panel;
      // en el interior dejamos el Tab natural del navegador.
      const enExtremo = evento.shiftKey ? actual <= 0 : actual === lista.length - 1;
      if (enExtremo || actual === -1) {
        evento.preventDefault();
        lista[siguiente]?.focus();
      }
    };

    document.addEventListener('keydown', alTeclear, true);
    return () => {
      document.removeEventListener('keydown', alTeclear, true);
      document.body.style.overflow = overflowPrevio;
      elementoPrevio?.focus?.();
    };
  }, [abierto]);

  if (!abierto) return null;

  return (
    <div
      className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[99990] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 overflow-y-auto"
      onMouseDown={(evento) => {
        if (cerrarAlTocarFondo && evento.target === evento.currentTarget) {
          alCerrar();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        aria-describedby={descripcion ? idDescripcion : undefined}
        tabIndex={-1}
        className={`bg-white rounded-2xl w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto outline-none ${clasePanel}`}
      >
        <div className="flex items-start gap-md">
          {icono}
          <div className="flex-1 min-w-0">
            <h3
              id={idTitulo}
              className="font-headline-sm text-slate-900 font-bold text-base leading-tight"
            >
              {titulo}
            </h3>
            {descripcion && (
              <p
                id={idDescripcion}
                className="font-body-md text-slate-600 text-sm mt-1.5 leading-relaxed font-medium"
              >
                {descripcion}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={alCerrar}
            data-cerrar-modal="true"
            aria-label={etiquetaCerrar}
            title={etiquetaCerrar}
            className="text-slate-500 hover:text-slate-700 hover:bg-slate-100 min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

export default ModalAccesible;
