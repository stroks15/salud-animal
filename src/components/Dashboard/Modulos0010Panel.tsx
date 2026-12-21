import React, { useEffect, useState } from 'react';
import { supabase } from '../../domain/supabaseClient';

// Detecta si la migración 0010 ya se aplicó; si no, lo dice sin simular
// hospitalización/lotes/laboratorio/devoluciones.
const TABLAS = [
  { tabla: 'salud_animal_internamientos', nombre: 'Hospitalización y plan de medicación' },
  { tabla: 'salud_animal_lotes_inventario', nombre: 'Lotes, caducidad y FEFO' },
  { tabla: 'salud_animal_laboratorio_ordenes', nombre: 'Laboratorio estructurado' },
  { tabla: 'salud_animal_devoluciones', nombre: 'Devoluciones trazables' },
];
export const Modulos0010Panel: React.FC = () => {
  const [estado, setEstado] = useState<Record<string, 'cargando' | 'disponible' | 'no_instalado' | 'sin_permiso'>>({});
  useEffect(() => {
    let activo = true;
    void (async () => {
      for (const { tabla } of TABLAS) {
        const { error } = await supabase.from(tabla).select('id').limit(1);
        if (!activo) return;
        const valor = !error ? 'disponible' : /does not exist|schema cache|not find/i.test(error.message) ? 'no_instalado' : 'sin_permiso';
        setEstado((prev) => ({ ...prev, [tabla]: valor }));
      }
    })();
    return () => { activo = false; };
  }, []);
  return (
    <div className="mt-4 rounded-2xl border border-outline-variant bg-surface-container-lowest p-4 dark:bg-slate-900">
      <h2 className="font-bold">Módulos profesionales (migración 0010)</h2>
      <ul className="mt-2 flex flex-col gap-1 text-sm">
        {TABLAS.map(({ tabla, nombre }) => (
          <li key={tabla} className="flex justify-between gap-2">
            <span>{nombre}</span>
            <span className="font-semibold">{estado[tabla] === 'disponible' ? 'Disponible' : estado[tabla] === 'no_instalado' ? 'Pendiente de aplicar 0010' : estado[tabla] === 'sin_permiso' ? 'Sin permiso o sin conexión' : 'Verificando…'}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs opacity-60">La migración 0010 está propuesta en el repositorio y no se aplica sin aprobación de Edgar. Nada de esto se simula.</p>
    </div>
  );
};
