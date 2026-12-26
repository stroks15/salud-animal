import React, { useCallback, useEffect, useState } from 'react';
import { accionInstalacion, estaInstalada } from '../../domain/services/pwaService';

interface EventoInstalacion extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Botón «Instalar app» adaptado al equipo:
 * - Android/Chrome/Edge: usa el aviso nativo (beforeinstallprompt).
 * - iPhone/iPad (Safari no ofrece aviso): pasos «Compartir → Añadir a
 *   pantalla de inicio».
 * - Si ya está instalada, lo dice y no ofrece instalar de nuevo.
 * Instalar no cambia el login ni los datos: es la misma página con icono
 * y pantalla completa; la sesión y la sincronización siguen igual.
 */
export const InstalarAppButton: React.FC<{ compacto?: boolean }> = ({ compacto = false }) => {
  const [evento, setEvento] = useState<EventoInstalacion | null>(null);
  const [instalada, setInstalada] = useState(false);
  const [mostrarPasos, setMostrarPasos] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  useEffect(() => {
    setInstalada(
      estaInstalada(
        typeof window !== 'undefined' ? window.matchMedia.bind(window) : undefined,
        (navigator as Navigator & { standalone?: boolean }).standalone,
      ),
    );
    const alOfrecer = (e: Event) => {
      e.preventDefault();
      setEvento(e as EventoInstalacion);
    };
    const alInstalar = () => {
      setInstalada(true);
      setEvento(null);
      setMostrarPasos(false);
      setMensaje('App instalada en este equipo.');
    };
    window.addEventListener('beforeinstallprompt', alOfrecer);
    window.addEventListener('appinstalled', alInstalar);
    return () => {
      window.removeEventListener('beforeinstallprompt', alOfrecer);
      window.removeEventListener('appinstalled', alInstalar);
    };
  }, []);

  const accion = accionInstalacion({
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    instalada,
    avisoNativoDisponible: Boolean(evento),
  });

  const alPulsar = useCallback(async () => {
    setMensaje(null);
    if (accion.tipo === 'ya-instalada') {
      setMensaje('Ya estás usando la app instalada en este equipo.');
      return;
    }
    if (accion.tipo === 'aviso-nativo' && evento) {
      try {
        await evento.prompt();
        const eleccion = await evento.userChoice;
        setEvento(null);
        if (eleccion.outcome === 'accepted') {
          setInstalada(true);
          setMensaje('App instalada en este equipo.');
        } else {
          setMostrarPasos(true);
        }
      } catch {
        setMostrarPasos(true);
      }
      return;
    }
    setMostrarPasos((v) => !v);
  }, [accion.tipo, evento]);

  if (compacto) {
    return (
      <button
        type="button"
        onClick={() => void alPulsar()}
        aria-label={instalada ? 'App instalada en este equipo' : 'Instalar app en este equipo'}
        title={instalada ? 'App instalada' : 'Instalar app'}
        className="p-2.5 text-primary hover:bg-surface-container-high dark:hover:bg-slate-800 rounded-xl transition-colors flex items-center justify-center min-h-[44px] min-w-[44px] cursor-pointer"
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
          {instalada ? 'check_circle' : 'install_mobile'}
        </span>
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-xs">
      <button
        type="button"
        onClick={() => void alPulsar()}
        className="w-full flex items-center gap-md px-md py-2.5 min-h-[44px] rounded-xl text-left text-sm font-medium text-on-surface hover:bg-surface-container-high dark:hover:bg-slate-800 transition-all cursor-pointer"
      >
        <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
          {instalada ? 'check_circle' : 'install_mobile'}
        </span>
        <span className="truncate">
          {instalada ? 'App instalada en este equipo' : 'Instalar app en este equipo'}
        </span>
      </button>
      {mensaje && (
        <p className="px-md text-[11px] text-on-surface-variant dark:text-slate-300" role="status">
          {mensaje}
        </p>
      )}
      {mostrarPasos && accion.tipo === 'instrucciones' && (
        <ol className="px-md pb-xs list-decimal list-inside text-[11px] leading-relaxed text-on-surface-variant dark:text-slate-300">
          {accion.pasos.map((paso) => (
            <li key={paso}>{paso}</li>
          ))}
        </ol>
      )}
    </div>
  );
};
