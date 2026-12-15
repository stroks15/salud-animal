// ============================================================================
// Modal obligatorio al cancelar o cerrar una cuenta/consulta sin cobro.
// Adaptación React del flujo §3.3 del Prompt Maestro:
// - Pide un MOTIVO escrito con contador de caracteres en vivo.
// - El botón "Aceptar" aparece solo cuando el motivo tiene MÁS de 15
//   caracteres; cancela/cierra y guarda el motivo en el historial.
// - En la misma alerta, SIEMPRE visible, hay un botón GRANDE "Borrar y
//   cerrar" que NUNCA borra nada: guarda una copia completa e inalterable
//   (snapshot) y al trabajador solo se le muestra "Registro cerrado".
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  caracteresRestantesMotivo,
  MENSAJE_BORRAR_Y_CERRAR,
  motivoValido
} from '../../domain/services/posService';
import { MOTIVO_MINIMO_CARACTERES } from '../../domain/posTypes';

interface CancelarConMotivoModalProps {
  isOpen: boolean;
  titulo: string;
  /** Descripción de lo que se va a cancelar/cerrar (cuenta, consulta...). */
  descripcion: string;
  onClose: () => void;
  /** Se llama al aceptar con el motivo válido. Puede ser asíncrono:
   *  el modal espera a que la cancelación se escriba (RPC) antes de
   *  darla por hecha. */
  onAceptar: (motivo: string) => void | Promise<void>;
  /** Se llama al pulsar "Borrar y cerrar". El padre guarda el snapshot
   *  por RPC y el modal muestra el mensaje neutro al terminar. */
  onBorrarYCerrar: () => void | Promise<void>;
  textoAceptar?: string;
}

export const CancelarConMotivoModal: React.FC<CancelarConMotivoModalProps> = ({
  isOpen,
  titulo,
  descripcion,
  onClose,
  onAceptar,
  onBorrarYCerrar,
  textoAceptar = 'Aceptar'
}) => {
  const [motivo, setMotivo] = useState('');
  const [borrado, setBorrado] = useState(false);
  const [procesando, setProcesando] = useState(false);

  // Cada apertura empieza limpia: el motivo anterior no se reutiliza.
  useEffect(() => {
    if (isOpen) {
      setMotivo('');
      setBorrado(false);
      setProcesando(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const valido = motivoValido(motivo);
  const restantes = caracteresRestantesMotivo(motivo);

  const handleBorrarYCerrar = async () => {
    if (procesando) return;
    setProcesando(true);
    try {
      await onBorrarYCerrar();
      setBorrado(true);
    } catch {
      // El padre ya avisó el error; el modal se queda abierto y no se
      // afirma que el registro se cerró en la base.
    } finally {
      setProcesando(false);
    }
  };

  const handleAceptar = async () => {
    if (procesando || !valido) return;
    setProcesando(true);
    try {
      await onAceptar(motivo.trim());
    } catch {
      // El padre ya avisó el error; el modal se queda abierto.
    } finally {
      setProcesando(false);
    }
  };

  const handleCerrarBorrado = () => {
    setBorrado(false);
    setMotivo('');
    onClose();
  };

  if (borrado) {
    return (
      <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
        <div className="bg-white rounded-2xl max-w-md w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto text-center">
          <span className="material-symbols-outlined text-slate-500 text-[40px]">check_circle</span>
          <p className="font-semibold text-slate-900 text-base">{MENSAJE_BORRAR_Y_CERRAR}</p>
          <button
            type="button"
            onClick={handleCerrarBorrado}
            className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-xs cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-md w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
        <div className="flex justify-between items-center border-b border-slate-200 pb-sm">
          <h3 className="font-headline-sm text-slate-900 font-semibold text-base">{titulo}</h3>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer"
            title="Cerrar ventana"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <p className="text-xs text-slate-600 font-medium">{descripcion}</p>

        <div className="flex flex-col gap-1">
          <label className="font-semibold text-xs text-slate-700">
            Motivo (obligatorio, más de {MOTIVO_MINIMO_CARACTERES} caracteres)
          </label>
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            placeholder="Escriba el motivo de la cancelación o el cierre sin cobro..."
            className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
          />
          <span className={`text-[11px] font-semibold ${valido ? 'text-green-700' : 'text-slate-500'}`}>
            {valido
              ? `Motivo válido (${motivo.trim().length} caracteres).`
              : `Faltan ${restantes} caracteres para poder aceptar (${motivo.trim().length}/${MOTIVO_MINIMO_CARACTERES + 1}).`}
          </span>
        </div>

        {valido && (
          <button
            type="button"
            disabled={procesando}
            onClick={() => void handleAceptar()}
            className="w-full py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-bold text-xs cursor-pointer"
          >
            {procesando ? 'Guardando…' : textoAceptar}
          </button>
        )}

        <button
          type="button"
          disabled={procesando}
          onClick={() => void handleBorrarYCerrar()}
          className="w-full py-4 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-bold text-base shadow-md cursor-pointer flex items-center justify-center gap-2"
        >
          <span className="material-symbols-outlined text-[22px]">delete_forever</span>
          {procesando ? 'Guardando…' : 'Borrar y cerrar'}
        </button>
        <p className="text-[11px] text-slate-400 text-center">
          Si elige "Borrar y cerrar", el registro se cierra sin cobro.
        </p>
      </div>
    </div>
  );
};
