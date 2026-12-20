import React from 'react';
import { ModalAccesible } from './ModalAccesible';

export interface AppConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDanger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmación (p. ej. eliminar) sobre ModalAccesible: role="dialog",
 * Escape cancela y el foco inicial cae en "Cancelar" para que un
 * Enter accidental nunca confirme una acción peligrosa.
 */
export const AppConfirmModal: React.FC<AppConfirmModalProps> = ({
  isOpen,
  title,
  message,
  confirmText = 'Eliminar',
  cancelText = 'Cancelar',
  isDanger = true,
  onConfirm,
  onCancel
}) => (
  <ModalAccesible
    abierto={isOpen}
    alCerrar={onCancel}
    titulo={title}
    descripcion={message}
    etiquetaCerrar={cancelText}
    icono={
      <div
        aria-hidden="true"
        className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
          isDanger
            ? 'bg-red-50 text-red-600 border border-red-200'
            : 'bg-purple-50 text-[#1E40AF] border border-purple-200'
        }`}
      >
        <span className="material-symbols-outlined text-[24px]">
          {isDanger ? 'warning' : 'help_outline'}
        </span>
      </div>
    }
  >
    <div className="flex items-center justify-end gap-sm pt-md border-t border-slate-200/80">
      <button
        type="button"
        data-foco-inicial="true"
        onClick={onCancel}
        className="px-md py-2 min-h-[44px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-label-md text-sm font-bold transition-colors cursor-pointer"
      >
        {cancelText}
      </button>
      <button
        type="button"
        onClick={onConfirm}
        className={`px-md py-2 min-h-[44px] rounded-xl font-label-md text-sm font-bold text-white transition-colors shadow-xs cursor-pointer ${
          isDanger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
        }`}
      >
        {confirmText}
      </button>
    </div>
  </ModalAccesible>
);
