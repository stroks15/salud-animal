import React from 'react';
import { ActiveModule } from './Sidebar';

/**
 * Barra inferior de navegación para móvil.
 *
 * Solo visible en pantallas chicas (`md:hidden`), fija abajo, con las
 * secciones de operación diaria y un botón "Más" que abre el drawer
 * existente (Sidebar en modo móvil) vía callback. Respeta el área
 * segura inferior (safe-area) de teléfonos con indicador de inicio.
 *
 * Integración en App.tsx (la hace el coordinador, sin reescribirla):
 *   <BarraInferiorMovil
 *     moduloActivo={activeModule}
 *     submoduloActivo={activeSubmodule}
 *     alNavegar={(modulo, submodulo) => {
 *       setActiveModuleState(modulo);
 *       setActiveSubmodule(submodulo);
 *     }}
 *     alAbrirMas={() => setIsMobileNavOpen(true)}
 *     modulosPermitidos={…} // opcional, según rol
 *   />
 * Y para que la barra no tape el contenido, el contenedor principal
 * debe reservar en móvil un padding inferior de 64px + safe-area:
 *   className="… pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-0"
 * (en el <main> o en su contenedor; la barra mide 64px + safe-area).
 */

export type SeccionBarraId = 'pacientes' | 'clinica' | 'caja' | 'agenda' | 'mas';

export interface DestinoBarra {
  modulo: ActiveModule;
  submodulo: string;
}

/** Destino de cada sección (módulo + submódulo de entrada). */
export const DESTINOS_BARRA: Record<Exclude<SeccionBarraId, 'mas'>, DestinoBarra> = {
  pacientes: { modulo: 'pacientes', submodulo: 'ficha-pacientes' },
  clinica: { modulo: 'clinica', submodulo: 'fichas-medicas' },
  // "Caja" entra por Cobros a su pantalla de entrada (nueva
  // facturación), igual que el módulo Cobros del drawer. Si se
  // prefiere entrar directo a "Caja y turnos", cambiar aquí el
  // submódulo a 'caja-pos'.
  caja: { modulo: 'cobros', submodulo: 'nueva-facturacion' },
  agenda: { modulo: 'clinica', submodulo: 'calendario-clinica' },
};

const SECCIONES: { id: SeccionBarraId; etiqueta: string; icono: string }[] = [
  { id: 'pacientes', etiqueta: 'Pacientes', icono: 'pets' },
  { id: 'clinica', etiqueta: 'Clínica', icono: 'stethoscope' },
  { id: 'caja', etiqueta: 'Caja', icono: 'point_of_sale' },
  { id: 'agenda', etiqueta: 'Agenda', icono: 'calendar_month' },
  { id: 'mas', etiqueta: 'Más', icono: 'menu' },
];

/**
 * Sección activa según módulo/submódulo actuales (lógica pura).
 * Agenda comparte módulo con Clínica: se distingue por submódulo.
 * Cualquier módulo fuera de la barra marca "Más" como activa.
 */
export function seccionActivaBarra(
  moduloActivo: ActiveModule,
  submoduloActivo: string
): SeccionBarraId {
  if (moduloActivo === 'pacientes') return 'pacientes';
  if (moduloActivo === 'cobros') return 'caja';
  if (moduloActivo === 'clinica') {
    return submoduloActivo === DESTINOS_BARRA.agenda.submodulo ? 'agenda' : 'clinica';
  }
  return 'mas';
}

/**
 * Secciones visibles según los módulos permitidos para el rol
 * (lógica pura). Sin lista, se muestran todas. "Más" siempre se
 * muestra: es la puerta al resto de módulos del drawer.
 */
export function seccionesVisiblesBarra(
  modulosPermitidos?: ActiveModule[]
): SeccionBarraId[] {
  if (!modulosPermitidos) return SECCIONES.map((s) => s.id);
  return SECCIONES.filter(
    (s) =>
      s.id === 'mas' ||
      modulosPermitidos.includes(DESTINOS_BARRA[s.id].modulo)
  ).map((s) => s.id);
}

export interface BarraInferiorMovilProps {
  /** Módulo activo actual (estado de App). */
  moduloActivo: ActiveModule;
  /** Submódulo activo actual (estado de App). */
  submoduloActivo: string;
  /** Navegar a una sección: App fija módulo y submódulo. */
  alNavegar: (modulo: ActiveModule, submodulo: string) => void;
  /** Abrir el drawer existente (Sidebar móvil) desde "Más". */
  alAbrirMas: () => void;
  /**
   * Módulos que el rol puede ver; las secciones cuyo módulo no esté
   * en la lista se ocultan. Sin lista, se muestran todas.
   */
  modulosPermitidos?: ActiveModule[];
}

export const BarraInferiorMovil: React.FC<BarraInferiorMovilProps> = ({
  moduloActivo,
  submoduloActivo,
  alNavegar,
  alAbrirMas,
  modulosPermitidos,
}) => {
  const activa = seccionActivaBarra(moduloActivo, submoduloActivo);
  const visibles = new Set(seccionesVisiblesBarra(modulosPermitidos));

  return (
    <nav
      aria-label="Navegación principal"
      className="md:hidden print:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_12px_rgba(15,23,42,0.12)] pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="flex items-stretch h-16 list-none m-0 p-0">
        {SECCIONES.filter((s) => visibles.has(s.id)).map((seccion) => {
          const esActiva = seccion.id === activa;
          return (
            <li key={seccion.id} className="flex-1 flex">
              <button
                type="button"
                aria-label={
                  seccion.id === 'mas'
                    ? 'Más módulos'
                    : `Ir a ${seccion.etiqueta}`
                }
                aria-current={esActiva ? 'page' : undefined}
                onClick={() => {
                  if (seccion.id === 'mas') {
                    alAbrirMas();
                  } else {
                    const destino = DESTINOS_BARRA[seccion.id];
                    alNavegar(destino.modulo, destino.submodulo);
                  }
                }}
                className={`flex-1 min-h-[56px] flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 cursor-pointer transition-colors ${
                  esActiva
                    ? 'text-primary font-bold'
                    : 'text-slate-600 font-medium hover:text-slate-900'
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[24px] leading-none rounded-full px-3 py-0.5 ${
                    esActiva ? 'bg-primary-fixed' : ''
                  }`}
                  aria-hidden="true"
                >
                  {seccion.icono}
                </span>
                <span className="text-sm leading-tight">{seccion.etiqueta}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

export default BarraInferiorMovil;
