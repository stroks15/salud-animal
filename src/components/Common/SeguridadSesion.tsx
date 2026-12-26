import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  OPCIONES_INACTIVIDAD_MINUTOS,
  cargarInactividad,
  describirEquipo,
  guardarInactividad,
  leerUltimoAccesoEquipo,
  registrarAccesoEquipo,
  tiemposInactividad,
} from '../../domain/services/sesionSeguridadService';

interface SeguridadSesionProps {
  /** Usuario de la sesión actual (para el registro local de acceso). */
  usuario: string;
  /** Cierre real de sesión (Supabase + local), el mismo del botón salir. */
  onCerrarSesion: () => void;
}

const EVENTOS_ACTIVIDAD = ['pointerdown', 'keydown', 'touchstart'] as const;

/**
 * Seguridad de sesión en este equipo:
 * - Cierre automático por inactividad configurable (avisa 60 s antes).
 * - Muestra en qué equipo/navegador está abierta la sesión y el último
 *   acceso registrado en este equipo (sin geolocalización).
 * - Recuerda no compartir la clave: con la clave compartida, el servidor
 *   ve a la misma persona; detectar otro equipo requiere la migración
 *   propuesta de sesiones/dispositivos, todavía sin aplicar.
 */
export const SeguridadSesion: React.FC<SeguridadSesionProps> = ({ usuario, onCerrarSesion }) => {
  const [minutos, setMinutos] = useState<number>(() =>
    cargarInactividad(typeof localStorage !== 'undefined' ? localStorage : null),
  );
  const [avisando, setAvisando] = useState(false);
  const [segundosRestantes, setSegundosRestantes] = useState(60);
  const temporizadores = useRef<{ aviso?: number; cierre?: number; cuenta?: number }>({});
  const cerrarRef = useRef(onCerrarSesion);
  cerrarRef.current = onCerrarSesion;

  const equipo = describirEquipo(typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const ultimoAcceso = leerUltimoAccesoEquipo(
    typeof localStorage !== 'undefined' ? localStorage : null,
  );

  useEffect(() => {
    registrarAccesoEquipo(
      typeof localStorage !== 'undefined' ? localStorage : null,
      usuario,
      typeof navigator !== 'undefined' ? navigator.userAgent : '',
    );
  }, [usuario]);

  const programar = useCallback(() => {
    const t = temporizadores.current;
    if (t.aviso) window.clearTimeout(t.aviso);
    if (t.cierre) window.clearTimeout(t.cierre);
    if (t.cuenta) window.clearInterval(t.cuenta);
    setAvisando(false);
    const { avisoMs, cierreMs } = tiemposInactividad(minutos);
    if (cierreMs === 0) return;
    t.aviso = window.setTimeout(() => {
      setAvisando(true);
      setSegundosRestantes(60);
      t.cuenta = window.setInterval(
        () => setSegundosRestantes((s) => Math.max(0, s - 1)),
        1000,
      );
    }, avisoMs);
    t.cierre = window.setTimeout(() => cerrarRef.current(), cierreMs);
  }, [minutos]);

  useEffect(() => {
    programar();
    const alActividad = () => {
      if (!avisando) programar();
    };
    EVENTOS_ACTIVIDAD.forEach((e) => window.addEventListener(e, alActividad, { passive: true }));
    return () => {
      EVENTOS_ACTIVIDAD.forEach((e) => window.removeEventListener(e, alActividad));
      const t = temporizadores.current;
      if (t.aviso) window.clearTimeout(t.aviso);
      if (t.cierre) window.clearTimeout(t.cierre);
      if (t.cuenta) window.clearInterval(t.cuenta);
    };
  }, [programar, avisando]);

  const alCambiar = (valor: string) => {
    setMinutos(
      guardarInactividad(
        typeof localStorage !== 'undefined' ? localStorage : null,
        Number(valor),
      ),
    );
  };

  return (
    <div className="bg-surface-container-low dark:bg-slate-800 p-xs px-sm rounded-xl border border-outline-variant/40 dark:border-slate-700/60 flex flex-col gap-xs">
      <p className="text-[11px] font-semibold text-on-surface flex items-center gap-xs">
        <span className="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">
          shield_person
        </span>
        Seguridad de esta sesión
      </p>
      <p className="text-[11px] text-on-surface-variant dark:text-slate-300">
        Sesión abierta en este equipo: {equipo.resumen}.
        {ultimoAcceso && ultimoAcceso.usuario !== usuario
          ? ` Antes entró ${ultimoAcceso.usuario} en este equipo.`
          : ''}
      </p>
      <label className="text-[11px] text-on-surface-variant dark:text-slate-300 flex items-center justify-between gap-xs">
        Cerrar sesión si no hay actividad
        <select
          value={minutos}
          onChange={(e) => alCambiar(e.target.value)}
          aria-label="Minutos de inactividad antes de cerrar sesión"
          className="min-h-[44px] rounded-lg border border-outline-variant dark:border-slate-600 bg-surface-container-lowest dark:bg-slate-900 px-2 text-on-surface"
        >
          {OPCIONES_INACTIVIDAD_MINUTOS.map((m) => (
            <option key={m} value={m}>
              {m === 0 ? 'Nunca' : `${m} min`}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[11px] text-on-surface-variant dark:text-slate-300">
        No compartas tu clave: quien entra con ella actúa con tu nombre y tus permisos, y queda
        registrado así. Si sospechas mal uso, avisa al administrador para cambiar la clave y
        revisar la auditoría.
      </p>
      {avisando && (
        <div
          role="alertdialog"
          aria-label="La sesión se cerrará por inactividad"
          className="fixed inset-x-4 bottom-20 md:bottom-6 z-[70] mx-auto max-w-sm rounded-2xl bg-slate-900 text-white p-4 shadow-2xl flex flex-col gap-2"
        >
          <p className="text-sm font-semibold">
            Tu sesión se cerrará en {segundosRestantes} s por inactividad.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={programar}
              className="flex-1 min-h-[44px] rounded-xl bg-primary text-on-primary font-semibold cursor-pointer"
            >
              Seguir en la sesión
            </button>
            <button
              type="button"
              onClick={onCerrarSesion}
              className="flex-1 min-h-[44px] rounded-xl bg-white/10 font-semibold cursor-pointer"
            >
              Cerrar ahora
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
