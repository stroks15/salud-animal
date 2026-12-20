import React from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';

/**
 * Menú desplegable accesible (Radix UI, licencia MIT) vestido con el
 * Tailwind 3.4 actual de la clínica. Radix aporta lo que un menú
 * hecho a mano no tenía: navegación con flechas, Escape, foco que
 * regresa al botón, aria-haspopup/expanded y cierre al tocar fuera.
 *
 * Uso (ver el menú de tema en Header.tsx):
 *   <MenuDesplegable
 *     etiquetaBoton="Cambiar tema"
 *     iconoBoton="dark_mode"
 *     claseBoton="…"
 *     opciones={[
 *       { id: 'light', etiqueta: 'Modo claro', icono: 'light_mode', seleccionado: tema === 'light' },
 *       { id: 'dark', etiqueta: 'Modo oscuro', icono: 'dark_mode', seleccionado: tema === 'dark' },
 *     ]}
 *     alSeleccionar={(id) => …}
 *   />
 *
 * Si una opción trae `seleccionado`, se renderiza como
 * menuitemcheckbox con palomita; si no, como menuitem normal.
 */

export interface OpcionMenu {
  id: string;
  etiqueta: string;
  /** Nombre de icono material-symbols-outlined. */
  icono?: string;
  /** Si se define, la opción es marcable (palomita cuando es true). */
  seleccionado?: boolean;
  /** Acción destructiva: texto rojo. */
  peligro?: boolean;
  deshabilitada?: boolean;
}

export interface MenuDesplegableProps {
  /** Nombre accesible del botón que abre el menú. */
  etiquetaBoton: string;
  /** Icono material-symbols-outlined del botón. */
  iconoBoton: string;
  /** Clases del botón disparador (tamaño, color…). */
  claseBoton?: string;
  /** Tooltip del botón. Por defecto, la etiqueta. */
  tituloBoton?: string;
  opciones: OpcionMenu[];
  alSeleccionar: (id: string) => void;
  /** Alineación del menú respecto al botón. Por defecto 'end'. */
  alineacion?: 'start' | 'center' | 'end';
}

const CLASE_OPCION =
  'flex items-center gap-2.5 min-h-[44px] px-3 py-2 rounded-xl text-sm font-medium ' +
  'text-slate-800 cursor-pointer select-none outline-none ' +
  'data-[highlighted]:bg-slate-100 dark:data-[highlighted]:bg-slate-800 ' +
  'data-[disabled]:opacity-50 data-[disabled]:cursor-not-allowed';

export const MenuDesplegable: React.FC<MenuDesplegableProps> = ({
  etiquetaBoton,
  iconoBoton,
  claseBoton = '',
  tituloBoton,
  opciones,
  alSeleccionar,
  alineacion = 'end',
}) => (
  <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <button
        type="button"
        aria-label={etiquetaBoton}
        title={tituloBoton ?? etiquetaBoton}
        className={claseBoton}
      >
        <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
          {iconoBoton}
        </span>
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        align={alineacion}
        sideOffset={8}
        collisionPadding={12}
        className="z-[99995] min-w-[220px] rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl"
      >
        {opciones.map((opcion) => {
          const contenido = (
            <>
              {opcion.icono && (
                <span
                  className="material-symbols-outlined text-[20px] shrink-0"
                  aria-hidden="true"
                >
                  {opcion.icono}
                </span>
              )}
              <span className="flex-1">{opcion.etiqueta}</span>
              {opcion.seleccionado && (
                <span
                  className="material-symbols-outlined text-[20px] shrink-0 text-primary"
                  aria-hidden="true"
                >
                  check
                </span>
              )}
            </>
          );
          const clase = `${CLASE_OPCION} ${opcion.peligro ? 'text-red-700' : ''}`;
          return opcion.seleccionado !== undefined ? (
            <DropdownMenu.CheckboxItem
              key={opcion.id}
              checked={opcion.seleccionado}
              disabled={opcion.deshabilitada}
              onSelect={() => alSeleccionar(opcion.id)}
              className={clase}
            >
              {contenido}
            </DropdownMenu.CheckboxItem>
          ) : (
            <DropdownMenu.Item
              key={opcion.id}
              disabled={opcion.deshabilitada}
              onSelect={() => alSeleccionar(opcion.id)}
              className={clase}
            >
              {contenido}
            </DropdownMenu.Item>
          );
        })}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>
);

export default MenuDesplegable;
