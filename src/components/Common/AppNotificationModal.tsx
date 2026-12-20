import React, { useEffect } from 'react';

export interface AppNotificationModalProps {
  isOpen: boolean;
  title?: string;
  message: string;
  type?: 'success' | 'info' | 'warning' | 'error';
  autoDismissMs?: number;
  onClose: () => void;
}

export const AppNotificationModal: React.FC<AppNotificationModalProps> = ({
  isOpen,
  title = 'Aviso de Salud Animal',
  message,
  type = 'success',
  autoDismissMs = 3000,
  onClose
}) => {
  // Los errores no se autodescartan (igual que avisar.error en
  // Sonner): quedan hasta que el personal los cierra con la X.
  const autoDismissEfectivoMs = type === 'error' ? 0 : autoDismissMs;

  useEffect(() => {
    if (isOpen && autoDismissEfectivoMs > 0) {
      const timer = setTimeout(() => {
        onClose();
      }, autoDismissEfectivoMs);
      return () => clearTimeout(timer);
    }
  }, [isOpen, autoDismissEfectivoMs, onClose]);

  if (!isOpen) return null;

  const iconName = type === 'success' ? 'check_circle' : type === 'error' ? 'error' : type === 'warning' ? 'warning' : 'info';
  const iconColor = type === 'success' ? 'text-emerald-400' : type === 'error' ? 'text-rose-400' : type === 'warning' ? 'text-amber-400' : 'text-[#BFDBFE]';
  const badgeBg = type === 'success' ? 'bg-emerald-500/20 border-emerald-500/40' : type === 'error' ? 'bg-rose-500/20 border-rose-500/40' : type === 'warning' ? 'bg-amber-500/20 border-amber-500/40' : 'bg-[#2563EB]/20 border-[#2563EB]/40';

  return (
    <div
      role={type === 'error' || type === 'warning' ? 'alert' : 'status'}
      aria-live={type === 'error' || type === 'warning' ? 'assertive' : 'polite'}
      className="fixed top-6 right-6 z-[99999] pointer-events-auto animate-slide-in-right"
    >
      <div className="bg-[#191122] border border-[#2563EB]/60 rounded-2xl p-3.5 px-4 shadow-2xl flex items-start gap-3 max-w-md sm:max-w-lg w-full">
        {/* Left Icon Badge */}
        <div className={`w-10 h-10 rounded-xl ${badgeBg} border ${iconColor} flex items-center justify-center shrink-0 shadow-inner mt-0.5`}>
          <span className="material-symbols-outlined text-[22px]" aria-hidden="true">{iconName}</span>
        </div>

        {/* Text Area (Title + Full Message without truncate) */}
        <div className="flex flex-col flex-1 min-w-0 pr-1">
          <h4 className="font-bold text-sm text-white leading-tight">{title}</h4>
          <p className="text-sm font-medium text-slate-200 leading-snug mt-1 break-words whitespace-pre-wrap">{message}</p>
        </div>

        {/* Dismiss X Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar aviso"
          title="Cerrar aviso"
          className="text-slate-300 hover:text-white transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
        </button>
      </div>
    </div>
  );
};
