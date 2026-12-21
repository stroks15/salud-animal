// ============================================================================
// Panel de consulta: autocompletado de medicamentos, copiloto veterinario
// y próxima cita real. Adaptación React del módulo vanilla
// consulta-mejoras.js del Prompt Maestro.
//
// - Autocompletado en dos grupos con separador "Otras coincidencias".
// - Copiloto con base local (sin costo); el aviso de validación
//   veterinaria está SIEMPRE visible.
// - Próxima cita REAL: se elige día y horario libre (sin solapamientos
//   con la agenda) y el padre crea la cita al guardar la consulta; la
//   cita queda vinculada con proxima_cita_id (migración 0005).
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { Patient, MedicalAppointment } from '../../domain/types';
import {
  agruparMedicamentos,
  AVISO_COPILOTO,
  ETIQUETA_OTRAS_COINCIDENCIAS,
  evaluarCopilotoLocal,
  type CopilotoResultado,
  type MedicamentoCatalogo
} from '../../domain/services/copilotoService';
import { calcularDosisPorPeso } from '../../domain/services/herramientasClinicas';
import { obtenerMedicamentosPos } from '../../domain/services/posSupabase';
import { fetchMedicalAppointmentsFromSupabase } from '../../domain/services/supabaseService';
import { formatDateToISO } from '../../domain/services/agendaService';

// Semilla local de principios activos frecuentes. Solo se usa cuando el
// vademécum (salud_animal_pos_medicamentos) está vacío; el catálogo real
// lo administra el admin y esta lista no lo sustituye.
const MEDICAMENTOS_SEMILLA: MedicamentoCatalogo[] = [
  { id: 'semilla-amoxicilina', nombre: 'Amoxicilina 500 mg', principioActivo: 'Amoxicilina', presentacion: 'Tabletas', concentracion: '500 mg', dosisHabitual: '12.5–25 mg/kg cada 12 h' },
  { id: 'semilla-cefalexina', nombre: 'Cefalexina 500 mg', principioActivo: 'Cefalexina', presentacion: 'Cápsulas', concentracion: '500 mg', dosisHabitual: '15–30 mg/kg cada 12 h' },
  { id: 'semilla-meloxicam', nombre: 'Meloxicam 1.5 mg/ml', principioActivo: 'Meloxicam', presentacion: 'Suspensión oral', concentracion: '1.5 mg/ml', dosisHabitual: '0.1 mg/kg cada 24 h' },
  { id: 'semilla-metronidazol', nombre: 'Metronidazol 250 mg', principioActivo: 'Metronidazol', presentacion: 'Tabletas', concentracion: '250 mg', dosisHabitual: '10–15 mg/kg cada 12 h' },
  { id: 'semilla-omeprazol', nombre: 'Omeprazol 20 mg', principioActivo: 'Omeprazol', presentacion: 'Cápsulas', concentracion: '20 mg', dosisHabitual: '0.5–1 mg/kg cada 24 h' },
  { id: 'semilla-maropitant', nombre: 'Maropitant 16 mg', principioActivo: 'Maropitant', presentacion: 'Tabletas', concentracion: '16 mg', dosisHabitual: '1 mg/kg cada 24 h' },
  { id: 'semilla-enrofloxacino', nombre: 'Enrofloxacino 50 mg', principioActivo: 'Enrofloxacino', presentacion: 'Tabletas', concentracion: '50 mg', dosisHabitual: '5–10 mg/kg cada 24 h' },
  { id: 'semilla-doxiciclina', nombre: 'Doxiciclina 100 mg', principioActivo: 'Doxiciclina', presentacion: 'Tabletas', concentracion: '100 mg', dosisHabitual: '5–10 mg/kg cada 12 h' },
  { id: 'semilla-prednisolona', nombre: 'Prednisolona 5 mg', principioActivo: 'Prednisolona', presentacion: 'Tabletas', concentracion: '5 mg', dosisHabitual: '0.5–1 mg/kg cada 12 h' },
  { id: 'semilla-paracetamol', nombre: 'Paracetamol 500 mg', principioActivo: 'Paracetamol', presentacion: 'Tabletas', concentracion: '500 mg', dosisHabitual: 'Solo bajo criterio veterinario' },
  { id: 'semilla-pamoato', nombre: 'Pamoato de pirantel', principioActivo: 'Pamoato de pirantel', presentacion: 'Suspensión oral', dosisHabitual: 'Según peso del paciente' },
  { id: 'semilla-pantoprazol', nombre: 'Pantoprazol 20 mg', principioActivo: 'Pantoprazol', presentacion: 'Tabletas', concentracion: '20 mg', dosisHabitual: '0.5–1 mg/kg cada 24 h' }
];

function edadEnAnios(birthDate: string | undefined): number | undefined {
  if (!birthDate) return undefined;
  const nacimiento = new Date(`${birthDate}T12:00:00`);
  if (isNaN(nacimiento.getTime())) return undefined;
  const ahora = new Date();
  let anios = ahora.getFullYear() - nacimiento.getFullYear();
  const mes = ahora.getMonth() - nacimiento.getMonth();
  if (mes < 0 || (mes === 0 && ahora.getDate() < nacimiento.getDate())) anios -= 1;
  return Math.max(0, anios);
}

function aMinutos(hora: string): number {
  const [h, m] = hora.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function generarHorarios(): string[] {
  const lista: string[] = [];
  for (let minutos = 8 * 60; minutos <= 18 * 60 + 30; minutos += 30) {
    const h = String(Math.floor(minutos / 60)).padStart(2, '0');
    const m = String(minutos % 60).padStart(2, '0');
    lista.push(`${h}:${m}`);
  }
  return lista;
}

export interface ProximaCitaElegida {
  date: string;
  time: string;
  reason: string;
}

interface ConsultaCopilotoPanelProps {
  patient: Patient;
  sintomas: string;
  onMedicamentoSeleccionado: (med: MedicamentoCatalogo) => void;
  onEnviarAReceta: (texto: string) => void;
  onProximaCitaElegida: (cita: ProximaCitaElegida | null) => void;
}

export const ConsultaCopilotoPanel: React.FC<ConsultaCopilotoPanelProps> = ({
  patient,
  sintomas,
  onMedicamentoSeleccionado,
  onEnviarAReceta,
  onProximaCitaElegida
}) => {
  const [catalogo, setCatalogo] = useState<MedicamentoCatalogo[]>(MEDICAMENTOS_SEMILLA);
  const [busqueda, setBusqueda] = useState('');
  const [mostrarSugerencias, setMostrarSugerencias] = useState(false);
  const [resultado, setResultado] = useState<CopilotoResultado | null>(null);
  const [dosisMgKg, setDosisMgKg] = useState('');
  const [concentracion, setConcentracion] = useState('');
  const [dosisConfirmada, setDosisConfirmada] = useState(false);

  // Próxima cita
  const [citasExistentes, setCitasExistentes] = useState<MedicalAppointment[]>([]);
  const [fechaCita, setFechaCita] = useState('');
  const [horaCita, setHoraCita] = useState('');
  const [motivoCita, setMotivoCita] = useState('');

  useEffect(() => {
    void obtenerMedicamentosPos().then((meds) => {
      if (meds.length > 0) {
        setCatalogo(
          meds.map((m) => ({
            id: m.id,
            nombre: m.nombreComercial || m.principioActivo,
            presentacion: m.presentacion,
            concentracion: m.concentracion,
            dosisHabitual: m.dosisHabitual,
            principioActivo: m.principioActivo
          }))
        );
      }
    }).catch(() => {});
    void fetchMedicalAppointmentsFromSupabase().then((citas) => {
      if (citas) setCitasExistentes(citas);
    }).catch(() => {});
    const manana = new Date();
    manana.setDate(manana.getDate() + 1);
    setFechaCita(formatDateToISO(manana));
  }, []);

  const grupos = useMemo(
    () => agruparMedicamentos(busqueda, catalogo),
    [busqueda, catalogo]
  );

  const horarios = useMemo(() => generarHorarios(), []);
  const horariosOcupados = useMemo(() => {
    if (!fechaCita) return new Set<string>();
    const ocupados = new Set<string>();
    const delDia = citasExistentes.filter((c) => c.date === fechaCita && c.status !== 'cancelled');
    horarios.forEach((slot) => {
      const inicio = aMinutos(slot);
      const ocupado = delDia.some((c) => {
        const cInicio = aMinutos(c.time);
        const cFin = c.endTime ? aMinutos(c.endTime) : cInicio + 60;
        return inicio >= cInicio && inicio < cFin;
      });
      if (ocupado) ocupados.add(slot);
    });
    return ocupados;
  }, [fechaCita, citasExistentes, horarios]);

  const handleConsultarCopiloto = () => {
    const res = evaluarCopilotoLocal({
      paciente: {
        especie: patient.species,
        raza: patient.breed,
        edadAnios: edadEnAnios(patient.birthDate),
        pesoKg: patient.weightKg
      },
      sintomas
    });
    setResultado(res);
  };

  // Automático: sugiere diferenciales conforme se escriben/agregan
  // síntomas, con pausa breve para no recalcular en cada tecla.
  useEffect(() => {
    if (!sintomas.trim()) {
      setResultado(null);
      return;
    }
    const temporizador = window.setTimeout(handleConsultarCopiloto, 400);
    return () => window.clearTimeout(temporizador);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sintomas, patient.species, patient.breed, patient.birthDate, patient.weightKg]);

  const handleElegirHora = (hora: string) => {
    if (horariosOcupados.has(hora)) return;
    setHoraCita(hora);
    if (fechaCita && motivoCita.trim()) {
      onProximaCitaElegida({ date: fechaCita, time: hora, reason: motivoCita.trim() });
    }
  };

  const handleMotivoCita = (valor: string) => {
    setMotivoCita(valor);
    if (fechaCita && horaCita && valor.trim()) {
      onProximaCitaElegida({ date: fechaCita, time: horaCita, reason: valor.trim() });
    } else {
      onProximaCitaElegida(null);
    }
  };

  const seleccionarMedicamento = (med: MedicamentoCatalogo) => {
    onMedicamentoSeleccionado(med);
    setBusqueda('');
    setMostrarSugerencias(false);
  };

  return (
    <div className="flex flex-col gap-md">
      {/* Autocompletado de medicamentos */}
      <div className="flex flex-col gap-1 bg-surface-container-low p-md rounded-xl border border-secondary/50 shadow-xs relative">
        <label className="font-label-md text-secondary font-semibold text-[11px] flex items-center gap-xs">
          <span className="material-symbols-outlined text-[16px]">medication</span>
          Medicamento (autocompletado)
        </label>
        <input
          type="text"
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value);
            setMostrarSugerencias(true);
          }}
          onFocus={() => setMostrarSugerencias(true)}
          placeholder="Escriba el medicamento, ej. pa..."
          aria-label="Medicamento"
          autoComplete="off"
          className="w-full bg-surface text-on-surface font-body-md text-xs p-sm rounded-lg outline-none border border-outline-variant focus:ring-2 focus:ring-secondary"
        />
        {mostrarSugerencias && busqueda.trim() && (grupos.grupo1.length > 0 || grupos.grupo2.length > 0) && (
          <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-20 max-h-64 overflow-y-auto">
            {grupos.grupo1.map((med) => (
              <button
                key={med.id}
                type="button"
                onClick={() => seleccionarMedicamento(med)}
                className="w-full min-h-[44px] text-left px-3 py-2 text-xs hover:bg-purple-50 focus:bg-purple-50 cursor-pointer"
              >
                <span className="font-semibold text-slate-900">{med.nombre}</span>
                {med.concentracion && <span className="text-slate-500"> · {med.concentracion}</span>}
                {med.dosisHabitual && <span className="block text-[11px] text-slate-500">{med.dosisHabitual}</span>}
              </button>
            ))}
            {grupos.grupo1.length > 0 && grupos.grupo2.length > 0 && (
              <div className="px-3 py-1.5 text-[10px] font-bold text-slate-500 bg-slate-50 border-y border-slate-200">
                {ETIQUETA_OTRAS_COINCIDENCIAS}
              </div>
            )}
            {grupos.grupo2.map((med) => (
              <button
                key={med.id}
                type="button"
                onClick={() => seleccionarMedicamento(med)}
                className="w-full min-h-[44px] text-left px-3 py-2 text-xs hover:bg-purple-50 focus:bg-purple-50 cursor-pointer"
              >
                <span className="font-semibold text-slate-900">{med.nombre}</span>
                {med.concentracion && <span className="text-slate-500"> · {med.concentracion}</span>}
                {med.dosisHabitual && <span className="block text-[11px] text-slate-500">{med.dosisHabitual}</span>}
              </button>
            ))}
          </div>
        )}
        {mostrarSugerencias && busqueda.trim() && grupos.grupo1.length === 0 && grupos.grupo2.length === 0 && (
          <p className="text-[11px] text-slate-500">Sin coincidencias en el vademécum. Puede escribir el medicamento a mano en la receta.</p>
        )}
      </div>

      {/* Copiloto */}
      <div className="flex flex-col gap-2 bg-surface-container-low p-md rounded-xl border border-secondary/50 shadow-xs">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <label className="font-label-md text-secondary font-semibold text-[11px] flex items-center gap-xs">
            <span className="material-symbols-outlined text-[16px]">psychology</span>
            Asistente Veterinario Virtual (Copiloto)
          </label>
          <button
            type="button"
            onClick={handleConsultarCopiloto}
            className="px-3 py-2 rounded-xl bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary font-label-md text-xs font-semibold cursor-pointer"
          >
            Actualizar
          </button>
        </div>
        <p className="text-[11px] text-slate-500">
          Se actualiza solo conforme escribe los síntomas arriba.
        </p>
        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
          {AVISO_COPILOTO}
        </p>
        {resultado && (
          <div className="flex flex-col gap-2">
            {resultado.diferenciales.length === 0 && (
              <p className="text-xs text-slate-600">Sin coincidencias todavía. Agregue más síntomas arriba y las sugerencias aparecerán solas.</p>
            )}
            {resultado.diferenciales.map((dif) => (
              <div key={dif.id} className="bg-white rounded-xl border border-slate-200 p-3 flex flex-col gap-1">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-xs text-slate-900">{dif.nombre}</span>
                  <span className="text-xs font-bold text-[#1E40AF]">{dif.probabilidad}%</span>
                </div>
                {dif.porQue.map((razon, idx) => (
                  <span key={idx} className="text-[11px] text-slate-600">{razon}</span>
                ))}
              </div>
            ))}
            {resultado.terapeutica.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="font-semibold text-[11px] text-slate-700">Terapéutica sugerida (dosis estimadas, validar antes de aplicar)</span>
                {resultado.terapeutica.map((t, idx) => (
                  <div key={idx} className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2">
                    <div className="flex flex-col">
                      <span className="font-semibold text-xs text-slate-900">
                        {t.principioActivo} · {t.dosisEstimada} · {t.frecuencia} · {t.via}
                      </span>
                      <span className="text-[11px] text-slate-500">{t.notas} (Diferencial: {t.diferencial})</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onEnviarAReceta(`${t.principioActivo} — ${t.dosisEstimada}, ${t.frecuencia}, vía ${t.via}. ${t.notas}`)}
                      className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-[11px] cursor-pointer shrink-0"
                    >
                      Enviar a receta
                    </button>
                  </div>
                ))}
              </div>
            )}
            {resultado.interpretacionEstudios.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="font-semibold text-[11px] text-slate-700">Interpretación de estudios</span>
                {resultado.interpretacionEstudios.map((est, idx) => (
                  <span key={idx} className="text-[11px] text-slate-600">
                    {est.prueba}: {est.valor} ({est.estado}) — {est.nota}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Próxima cita real */}
      <div className="flex flex-col gap-2 bg-surface-container-low p-md rounded-xl border border-secondary/50 shadow-xs">
        <label className="font-label-md text-secondary font-semibold text-[11px] flex items-center gap-xs">
          <span className="material-symbols-outlined text-[16px]">calendar_month</span>
          Próxima cita (se crea una cita real en la agenda)
        </label>
        <div className="flex gap-xs flex-wrap">
          <input
            type="date"
            value={fechaCita}
            onChange={(e) => {
              setFechaCita(e.target.value);
              setHoraCita('');
              onProximaCitaElegida(null);
            }}
            className="bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold"
          />
          <input
            type="text"
            value={motivoCita}
            onChange={(e) => handleMotivoCita(e.target.value)}
            placeholder="Motivo de la próxima cita"
            className="flex-1 bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold outline-none min-w-[180px]"
          />
        </div>
        {fechaCita && (
          <div className="flex flex-wrap gap-1">
            {horarios.map((hora) => {
              const ocupado = horariosOcupados.has(hora);
              const elegido = horaCita === hora;
              return (
                <button
                  key={hora}
                  type="button"
                  disabled={ocupado}
                  onClick={() => handleElegirHora(hora)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    elegido
                      ? 'bg-[#1E40AF] text-white'
                      : ocupado
                        ? 'bg-slate-100 text-slate-400 line-through cursor-not-allowed'
                        : 'bg-white border border-slate-300 text-slate-700 hover:border-[#2563EB]'
                  }`}
                >
                  {hora}
                </button>
              );
            })}
          </div>
        )}
        {horaCita && motivoCita.trim() && (
          <p className="text-[11px] font-semibold text-green-700">
            Próxima cita elegida: {fechaCita} a las {horaCita} — {motivoCita.trim()}. Se creará al guardar la consulta.
          </p>
        )}
        <p className="text-[11px] text-slate-500">
          Horario de atención Lun–Sáb 08:00–19:00. Los horarios ocupados aparecen tachados (validados contra la agenda).
        </p>
      </div>
      {/* Dosis por peso: ayuda calculada, el veterinario confirma */}
      <div className="rounded-xl border border-outline-variant p-3 flex flex-col gap-2">
        <strong className="text-xs">Calculadora de dosis por peso</strong>
        <p className="text-[11px] opacity-70">Peso del paciente: {patient.weightKg ? `${patient.weightKg} kg` : 'sin peso capturado'}. Ayuda de cálculo: el veterinario valida antes de recetar.</p>
        <div className="flex flex-wrap gap-2">
          <input inputMode="decimal" value={dosisMgKg} onChange={(e)=>{setDosisMgKg(e.target.value);setDosisConfirmada(false);}} placeholder="Dosis mg/kg" aria-label="Dosis en miligramos por kilo" className="min-h-[44px] w-32 rounded-lg border border-outline-variant px-2 text-sm" />
          <input inputMode="decimal" value={concentracion} onChange={(e)=>{setConcentracion(e.target.value);setDosisConfirmada(false);}} placeholder="Concentración mg/ml (opcional)" aria-label="Concentración en miligramos por mililitro" className="min-h-[44px] w-52 rounded-lg border border-outline-variant px-2 text-sm" />
        </div>
        {(() => { const d = calcularDosisPorPeso(patient.weightKg || 0, parseFloat(dosisMgKg), parseFloat(concentracion) || undefined); return d ? (<div className="flex flex-col gap-1"><p className="text-sm font-semibold">{d.texto}</p><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={dosisConfirmada} onChange={(e)=>setDosisConfirmada(e.target.checked)} /> Confirmo que validé la dosis como veterinario</label><button type="button" disabled={!dosisConfirmada} onClick={()=>onEnviarAReceta(`Dosis calculada: ${d.texto}`)} className="min-h-[44px] rounded-lg bg-secondary px-3 text-xs font-bold text-white disabled:opacity-50">Enviar dosis validada a receta</button></div>) : <p className="text-[11px] opacity-60">Captura peso y dosis mg/kg para calcular.</p>; })()}
      </div>

    </div>
  );
};
