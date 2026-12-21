import React, { useId, useMemo, useState } from 'react';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import {
  agruparSugerenciasTexto,
  ETIQUETA_OTRAS_COINCIDENCIAS,
  insertarSugerenciaTexto
} from '../../domain/services/copilotoService';

interface Props {
  value: string;
  onChange: (valor: string) => void;
  catalogo: string[];
  placeholder?: string;
  minRows?: number;
  maxRows?: number;
  className?: string;
  ariaLabel: string;
}

/** Textarea con autopredicciones: prefijo primero, internas tras separador. */
export const TextoPredictivo: React.FC<Props> = ({
  value, onChange, catalogo, placeholder, minRows = 2, maxRows = 8, className, ariaLabel
}) => {
  const [abierto, setAbierto] = useState(false);
  const listId = useId();
  const grupos = useMemo(
    () => (abierto ? agruparSugerenciasTexto(value, catalogo) : { grupo1: [], grupo2: [] }),
    [abierto, value, catalogo]
  );
  const hay = grupos.grupo1.length > 0 || grupos.grupo2.length > 0;

  const elegir = (sugerencia: string) => {
    onChange(insertarSugerenciaTexto(value, sugerencia));
    setAbierto(false);
  };

  const opcion = (texto: string) => (
    <button
      key={texto}
      type="button"
      role="option"
      aria-selected="false"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => elegir(texto)}
      className="w-full min-h-[44px] text-left px-3 py-2 text-xs hover:bg-purple-50 focus:bg-purple-50 cursor-pointer"
    >
      {texto}
    </button>
  );

  return (
    <div className="relative">
      <AutoResizeTextarea
        value={value}
        onChange={(e) => { onChange(e.target.value); setAbierto(true); }}
        onFocus={() => setAbierto(true)}
        onBlur={() => window.setTimeout(() => setAbierto(false), 150)}
        minRows={minRows}
        maxRows={maxRows}
        placeholder={placeholder}
        className={className}
        aria-label={ariaLabel}
        aria-expanded={hay}
        aria-controls={listId}
        autoComplete="off"
      />
      {hay && (
        <div
          id={listId}
          role="listbox"
          aria-label={`Sugerencias de ${ariaLabel}`}
          className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-64 overflow-y-auto"
        >
          {grupos.grupo1.map(opcion)}
          {grupos.grupo1.length > 0 && grupos.grupo2.length > 0 && (
            <div className="px-3 py-1.5 text-[10px] font-bold text-slate-500 bg-slate-50 border-y border-slate-200">
              {ETIQUETA_OTRAS_COINCIDENCIAS}
            </div>
          )}
          {grupos.grupo2.map(opcion)}
        </div>
      )}
    </div>
  );
};
