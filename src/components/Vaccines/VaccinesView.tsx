import { PrevencionSugerida } from '../Common/PrevencionSugerida';
import React, { useState, useMemo } from 'react';
import { Patient, VaccineCatalogItem, VaccineDosis } from '../../domain/types';
import {
  formatVaccineReminderMessage,
  getEffectiveVaccineNextDueDate,
  getPendingOrDueVaccine,
  calculatePatientVaccineCoverage,
  getPatientVaccineGlobalStatus
} from '../../domain/services/vaccineService';
import {
  evaluatePatientVaccineSchedule,
  VACCINE_SCHEDULE_STATUS_LABELS,
} from '../../domain/services/vaccineScheduleService';
import { getRecentOrFilteredPatients } from '../../domain/services/patientService';
import { normalizeMxPhone } from '../../domain/services/whatsappSyncService';
import { AppConfirmModal } from '../Common/AppConfirmModal';
import { formatDate } from '../../utils/dateUtils';
import html2pdf from 'html2pdf.js';

interface VaccinesViewProps {
  patients?: Patient[];
  selectedPatient: Patient;
  onSelectPatient?: (patient: Patient) => void;
  onNavigateToPatient?: (patient: Patient) => void;
  vaccineCatalog: VaccineCatalogItem[];
  onAddVaccineToCatalog: (name: string, frequencyDays: number) => void;
  onUpdateVaccineInCatalog?: (id: string, name: string, frequencyDays: number) => void;
  onDeleteVaccineFromCatalog?: (id: string) => void;
  vaccineDoses: VaccineDosis[];
  onRegisterDosis: (dosis: { patientId?: string; vaccineId: string; applicationDate: string; vetName: string; batch?: string }) => void;
  onScheduleAppointment: (patientId: string, vaccineName?: string) => void;
  onDeleteDosis?: (dosisId: string) => void;
  onRemoveDosisByVaccine?: (patientId: string, vaccineName: string) => void;
  currentVetName?: string;
  isGeneralCatalog?: boolean;
  onUpdatePatients?: (updatedPatients: Patient[]) => void;
  /** Encola un recordatorio de vacunas por WhatsApp para el paciente (vista Recordatorios). */
  onQueueVaccineReminder?: (patient: Patient) => void;
}

export const VaccinesView: React.FC<VaccinesViewProps> = ({
  patients,
  selectedPatient,
  onSelectPatient,
  onNavigateToPatient,
  vaccineCatalog,
  onAddVaccineToCatalog,
  onUpdateVaccineInCatalog,
  onDeleteVaccineFromCatalog,
  vaccineDoses = [],
  onRegisterDosis,
  onScheduleAppointment,
  onDeleteDosis,
  onRemoveDosisByVaccine,
  currentVetName = 'Veterinaria',
  isGeneralCatalog = false,
  onUpdatePatients,
  onQueueVaccineReminder
}) => {
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [editingItem, setEditingItem] = useState<VaccineCatalogItem | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'detail'>('list');

  const handleToggleVaccineAppliedInVaccinesView = (vacId: string) => {
    if (!patients || !onUpdatePatients) return;
    const currentReqs = selectedPatient.requiredVaccines || [];
    let toggledVacName = '';
    let isNowApplied = false;

    const updatedReqs = currentReqs.map(v => {
      if (v.id === vacId) {
        toggledVacName = v.vaccineName;
        isNowApplied = v.status === 'pendiente';
        return {
          ...v,
          status: (isNowApplied ? 'aplicada' : 'pendiente') as 'pendiente' | 'aplicada',
          appliedDate: isNowApplied ? new Date().toISOString().split('T')[0] : undefined
        };
      }
      return v;
    });

    const updatedPatient: Patient = {
      ...selectedPatient,
      requiredVaccines: updatedReqs
    };

    const updatedList = patients.map(p => p.id === selectedPatient.id ? updatedPatient : p);
    onUpdatePatients(updatedList);
    if (onSelectPatient) onSelectPatient(updatedPatient);

    // Agregar o Remover del Historial de Vacunación
    if (isNowApplied && onRegisterDosis) {
      const matchedCat = vaccineCatalog.find(c => c.name.toLowerCase() === toggledVacName.toLowerCase());
      onRegisterDosis({
        patientId: selectedPatient.id,
        vaccineId: matchedCat ? matchedCat.id : toggledVacName,
        applicationDate: new Date().toISOString().split('T')[0],
        vetName: currentVetName || 'Veterinaria'
      });
    } else if (!isNowApplied && onRemoveDosisByVaccine) {
      onRemoveDosisByVaccine(selectedPatient.id, toggledVacName);
    }
  };
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; vaccineId: string; vaccineName: string }>({
    isOpen: false,
    vaccineId: '',
    vaccineName: ''
  });
  const [patientSearch, setPatientSearch] = useState('');

  // New / edit catalog item state
  const [newVacName, setNewVacName] = useState('');
  const [newVacDays, setNewVacDays] = useState(365);

  // Register dosis state
  const [selectedVacId, setSelectedVacId] = useState(vaccineCatalog[0]?.id || '');
  const [appDate, setAppDate] = useState(new Date().toISOString().split('T')[0]);
  const [vetName, setVetName] = useState(currentVetName || 'Veterinaria');
  const [batchNum, setBatchNum] = useState('');

  const activePatient = selectedPatient;
  const patientDoses = vaccineDoses.filter(d => d.patientId === activePatient.id);
  const dueOrExpiredDosis = patientDoses.find(d => d.status === 'expired' || d.status === 'due_soon');
  const todayStr = new Date().toISOString().split('T')[0];

  const filteredPatients = useMemo(() => {
    return getRecentOrFilteredPatients(patients || [], patientSearch, activePatient?.id, 15);
  }, [patients, patientSearch, activePatient?.id]);

  const handleCatalogAddOrEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVacName.trim()) return;

    if (editingItem) {
      if (onUpdateVaccineInCatalog) {
        onUpdateVaccineInCatalog(editingItem.id, newVacName.trim(), Number(newVacDays));
      } else {
        editingItem.name = newVacName.trim();
        editingItem.frequencyDays = Number(newVacDays);
      }
      setEditingItem(null);
    } else {
      onAddVaccineToCatalog(newVacName.trim(), Number(newVacDays));
    }

    setNewVacName('');
    setNewVacDays(365);
    setShowCatalogModal(false);
  };

  const handleOpenEditModal = (item: VaccineCatalogItem) => {
    setEditingItem(item);
    setNewVacName(item.name);
    setNewVacDays(item.frequencyDays);
    setShowCatalogModal(true);
  };

  const handleRegisterDosis = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVacId) return;
    onRegisterDosis({
      patientId: selectedPatient.id,
      vaccineId: selectedVacId,
      applicationDate: appDate,
      vetName,
      batch: batchNum || undefined
    });
    setBatchNum('');
    setShowRegisterModal(false);
  };

  // General Clinic Vaccine Catalog View (NO Patient Selector)
  if (isGeneralCatalog) {
    return (
      <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
        <PrevencionSugerida />
        {/* Header */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-md mb-md">
          <div>
            <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
              Vacunas — Catálogo general (Clínica)
            </h1>
            <p className="font-body-md text-xs text-slate-600 font-medium mt-0.5">
              Configuración general de biológicos, definición de plazos de inmunización y parámetros institucionales
            </p>
          </div>

          <button
            onClick={() => {
              setEditingItem(null);
              setNewVacName('');
              setNewVacDays(365);
              setShowCatalogModal(true);
            }}
            className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2.5 rounded-xl font-label-md text-xs flex items-center gap-1.5 transition-colors shadow-sm font-semibold cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">add</span>
            <span>Agregar vacuna al catálogo</span>
          </button>
        </div>

        {/* Catalog Table */}
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 lg:flex-1 lg:overflow-hidden">
          <div className="flex items-center justify-between mb-md">
            <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs">
              <span className="material-symbols-outlined text-[#2563EB] text-[18px]">list_alt</span>
              Vacunas registradas en la clínica ({vaccineCatalog.length})
            </h2>
          </div>

          <div className="w-full overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left font-body-md text-xs whitespace-nowrap">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-semibold text-[11px] border-b border-slate-200">
                  <th className="p-sm px-md">Nombre de la vacuna</th>
                  <th className="p-sm px-md">Frecuencia / vigencia</th>
                  <th className="p-sm px-md">Equivalente meses</th>
                  <th className="p-sm px-md text-center">Estado</th>
                  <th className="p-sm px-md text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="text-slate-800">
                {vaccineCatalog.map((item) => {
                  const months = Math.round(item.frequencyDays / 30);
                  return (
                    <tr key={item.id} className="border-b border-slate-200 hover:bg-slate-50 transition-colors">
                      <td className="p-sm px-md font-medium text-slate-900 text-xs">{item.name}</td>
                      <td className="p-sm px-md font-medium text-slate-800">{item.frequencyDays} días</td>
                      <td className="p-sm px-md text-slate-600 font-medium">~ {months} {months === 1 ? 'mes' : 'meses'}</td>
                      <td className="p-sm px-md text-center">
                        <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold px-2.5 py-0.5 rounded-full">
                          Activa
                        </span>
                      </td>
                      <td className="p-sm px-md text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleOpenEditModal(item)}
                            className="bg-purple-50 hover:bg-purple-100 text-[#1E40AF] border border-purple-200 px-3.5 py-2 min-h-[44px] rounded-lg font-label-md text-xs inline-flex items-center gap-1.5 transition-colors font-semibold cursor-pointer shadow-2xs"
                          >
                            <span className="material-symbols-outlined text-[16px]">edit</span>
                            <span>Modificar</span>
                          </button>
                          {onDeleteVaccineFromCatalog && (
                            <button
                              onClick={() => setDeleteConfirm({ isOpen: true, vaccineId: item.id, vaccineName: item.name })}
                              className="bg-red-50 hover:bg-red-100 text-error border border-red-200 min-h-[44px] min-w-[44px] p-2 rounded-lg text-xs inline-flex items-center justify-center transition-colors cursor-pointer shadow-2xs"
                              title="Eliminar vacuna del catálogo"
                            >
                              <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal Catalog Add/Edit */}
        {showCatalogModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-lg w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
              <div className="flex justify-between items-center border-b border-slate-200 pb-sm">
                <h3 className="font-headline-sm text-slate-900 font-semibold text-base">
                  {editingItem ? 'Modificar vacuna del catálogo' : 'Agregar vacuna al catálogo'}
                </h3>
                <button onClick={() => setShowCatalogModal(false)} className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer">
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>

              <form onSubmit={handleCatalogAddOrEdit} className="flex flex-col gap-md text-xs">
                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">Nombre de la vacuna *</label>
                  <input
                    type="text"
                    value={newVacName}
                    onChange={(e) => setNewVacName(e.target.value)}
                    placeholder=""
                    required
                    className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 placeholder:text-slate-400 shadow-xs"
                  />
                </div>

                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">Frecuencia / plazo de vigencia (días) *</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={newVacDays}
                    onChange={(e) => setNewVacDays(Number(e.target.value))}
                    required
                    min={1}
                    className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs"
                  />
                </div>

                <div className="flex items-center justify-end gap-sm pt-sm mt-xs border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowCatalogModal(false)}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2.5 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[18px]">save</span>
                    <span>{editingItem ? 'Guardar cambios' : 'Agregar al catálogo'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        <AppConfirmModal
          isOpen={deleteConfirm.isOpen}
          title="Confirmar eliminación de vacuna"
          message={`¿Está seguro de que desea eliminar la vacuna "${deleteConfirm.vaccineName}" del catálogo general de la clínica?`}
          confirmText="Sí, eliminar"
          cancelText="Cancelar"
          isDanger={true}
          onConfirm={() => {
            if (onDeleteVaccineFromCatalog && deleteConfirm.vaccineId) {
              onDeleteVaccineFromCatalog(deleteConfirm.vaccineId);
            }
            setDeleteConfirm({ isOpen: false, vaccineId: '', vaccineName: '' });
          }}
          onCancel={() => setDeleteConfirm({ isOpen: false, vaccineId: '', vaccineName: '' })}
        />
      </div>
    );
  }

  // Patients Module: Control de Vacunas (With Master Patient Selection)
  return (
    <div className="flex flex-col md:flex-row gap-md w-full flex-1 font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0 lg:overflow-hidden">
      {/* Left Column: All Patients Master List */}
      {patients && patients.length > 0 && (
        <aside className={`${mobileView === 'list' ? 'flex' : 'hidden'} md:flex flex-col w-full md:w-64 xl:w-72 gap-xs shrink-0 overflow-hidden h-full min-h-0`}>
          <div className="flex items-center justify-between px-xs shrink-0">
            <h2 className="font-label-md text-xs text-slate-700 font-semibold truncate">
              {!patientSearch.trim()
                ? `Últimos gestionados (${filteredPatients.length})`
                : `Resultados (${filteredPatients.length})`}
            </h2>
            <span className="text-[10px] text-slate-500 font-medium shrink-0">
              Total: {patients.length}
            </span>
          </div>

          {/* Quick Search */}
          <div className="bg-white rounded-xl shadow-sm p-xs flex items-center relative border border-slate-300 shrink-0">
            <span className="material-symbols-outlined text-slate-400 ml-sm mr-xs text-[18px] shrink-0" aria-hidden="true">
              search
            </span>
            <input
              type="text"
              value={patientSearch}
              onChange={(e) => setPatientSearch(e.target.value)}
              placeholder="Buscar entre todos los pacientes..."
              className="w-full bg-transparent outline-none p-xs font-body-md text-xs text-slate-800 placeholder:text-slate-400 font-medium"
            />
            {patientSearch && (
              <button
                type="button"
                onClick={() => setPatientSearch('')}
                className="text-slate-400 hover:text-slate-600 mr-1 p-0.5 cursor-pointer shrink-0"
                title="Limpiar búsqueda"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
              </button>
            )}
          </div>

          {!patientSearch.trim() && patients.length > 15 && (
            <div className="text-[10px] text-slate-500 font-medium px-1 flex items-center justify-between shrink-0">
              <span>Mostrando los 15 más recientes</span>
              <span className="text-purple-700 font-semibold">Buscá para ver los {patients.length}</span>
            </div>
          )}

          {/* Patient List */}
          <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto pr-1 mt-xs">
            {filteredPatients.length === 0 ? (
              <div className="p-4 text-center text-slate-500 text-xs font-medium bg-white rounded-xl border border-slate-200 shrink-0">
                No se encontraron pacientes para "{patientSearch}"
              </div>
            ) : (
              filteredPatients.map((p) => {
              const isSelected = p.id === activePatient.id;
              const patStatus = getPatientVaccineGlobalStatus(p, vaccineDoses, vaccineCatalog, todayStr);

              return (
                <button
                  key={p.id}
                  onClick={() => {
                    if (onSelectPatient) onSelectPatient(p);
                    setMobileView('detail');
                  }}
                  className={`p-2.5 px-3 rounded-xl shadow-xs flex items-center gap-3 text-left transition-all relative overflow-hidden group cursor-pointer border shrink-0 min-h-[62px] bg-white text-slate-800 hover:bg-purple-50/60 hover:border-purple-300 border-slate-200 ${
                    isSelected
                      ? 'md:border-l-4 md:border-l-[#2563EB] md:border-purple-300 md:shadow-md md:ring-1 md:ring-[#2563EB]/30'
                      : ''
                  }`}
                >
                  <div className={`relative w-10 h-10 rounded-full overflow-hidden shadow-xs shrink-0 flex items-center justify-center bg-slate-100 group-hover:bg-purple-50 transition-colors ${
                    isSelected ? 'md:bg-purple-50 md:border md:border-[#2563EB]/40' : ''
                  }`}>
                    {p.photoUrl ? (
                      <img src={p.photoUrl} alt={p.name} className="w-full h-full object-cover relative z-10" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    ) : (
                      <span className={`material-symbols-outlined text-[22px] absolute text-slate-400 group-hover:text-[#2563EB] transition-colors ${isSelected ? 'md:text-[#2563EB]' : ''}`} style={{ fontVariationSettings: "'FILL' 1" }}>
                        pets
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col flex-1 min-w-0 z-10">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-headline-sm text-xs font-bold truncate text-slate-800 group-hover:text-[#1E40AF] transition-colors">
                        {p.name}
                      </span>
                      <span className={`text-[9px] font-semibold px-2 py-0.5 rounded-full shrink-0 border ${patStatus.badgeClass}`}>
                        {patStatus.label}
                      </span>
                    </div>
                    <span className="font-body-md text-[11px] truncate mt-0.5 text-slate-500">
                      {p.species} • {p.breed}
                    </span>
                    <span className="font-label-sm text-[10px] truncate mt-0.5 text-slate-500">
                      Dueño: <strong className="font-medium text-slate-700">{p.ownerName}</strong>
                    </span>
                  </div>
                </button>
              );
            }))}
          </div>
        </aside>
      )}

      {/* Right Main Column: Active Patient Vaccine Detail */}
      <main className={`${mobileView === 'detail' ? 'flex' : 'hidden'} md:flex flex-col gap-md min-w-0 lg:flex-1 lg:overflow-y-auto`}>
        {/* Mobile Back Button to return to patient list */}
        <div className="md:hidden flex items-center justify-between pb-1">
          <button
            type="button"
            onClick={() => setMobileView('list')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-100/80 hover:bg-purple-200 text-[#1E40AF] font-semibold text-xs transition-colors cursor-pointer border border-purple-200 shadow-2xs"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
            <span>Volver a la lista de pacientes</span>
          </button>
        </div>

        {/* Header Hero */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-md bg-white p-md rounded-2xl shadow-sm border border-slate-200 shrink-0">
          <div className="flex items-center gap-md">
            <div className="w-12 h-12 rounded-full bg-purple-50 border border-purple-200 overflow-hidden shadow-sm flex items-center justify-center shrink-0">
              {activePatient.photoUrl ? (
                <img src={activePatient.photoUrl} alt={activePatient.name} className="w-full h-full object-cover" />
              ) : (
                <span className="material-symbols-outlined text-[24px] text-[#2563EB]" style={{ fontVariationSettings: "'FILL' 1" }}>pets</span>
              )}
            </div>
            <div>
              <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 leading-tight font-semibold">{activePatient.name}</h1>
              <p className="font-body-md text-xs text-slate-600 font-medium flex items-center gap-xs mt-0.5">
                <span>{activePatient.species}, {activePatient.breed} • {activePatient.sex} • Dueño: <strong className="text-slate-900 font-semibold">{activePatient.ownerName}</strong></span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-sm flex-wrap">
            {onNavigateToPatient && (
              <button
                type="button"
                onClick={() => onNavigateToPatient(activePatient)}
                className="bg-purple-50 hover:bg-purple-100 text-[#1E40AF] border border-purple-200 px-3.5 py-2 rounded-xl font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                title={`Ver ficha médica completa de ${activePatient.name}`}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">description</span>
                <span>Ficha médica</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const dosis = vaccineDoses.filter((d) => d.patientId === activePatient.id);
                const el = document.createElement('div');
                el.innerHTML = `<div style="font-family:sans-serif;padding:24px;color:#111"><h1>Carnet de vacunación</h1><p><strong>Clínica Veterinaria Salud Animal</strong> · José Bernardo Couto 226, Nezahualcóyotl · Tel. 55 7958 0706</p><p>Paciente: <strong>${activePatient.name}</strong> · ${activePatient.species} · ${activePatient.breed} · Tutor: ${activePatient.ownerName}</p><table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;width:100%"><tr><th>Vacuna</th><th>Aplicación</th><th>Próxima / vence</th><th>Lote</th><th>Veterinario</th></tr>${dosis.map((d) => `<tr><td>${d.vaccineName}</td><td>${d.applicationDate}</td><td>${d.expirationDate}</td><td>${d.batch || ''}</td><td>${d.vetName}</td></tr>`).join('') || '<tr><td colspan="5">Sin dosis registradas</td></tr>'}</table></div>`;
                void html2pdf().set({ margin: 10, filename: `Carnet-vacunas-${activePatient.name}.pdf`, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(el).save();
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-label-md text-xs flex items-center gap-1.5 shadow-sm font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">picture_as_pdf</span>
              <span>Carnet PDF</span>
            </button>
            <button
              onClick={() => setShowRegisterModal(true)}
              className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2.5 rounded-xl font-label-md text-xs flex items-center gap-1.5 transition-colors shadow-sm font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
              <span>Registrar aplicación</span>
            </button>
          </div>
        </div>

        {/* Main Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-md flex-1">
          <div className="xl:col-span-2 flex flex-col gap-md">
            {/* Tarjeta Vacunas Necesarias del Paciente (Cargadas en Ficha) */}
            {activePatient.requiredVaccines && activePatient.requiredVaccines.length > 0 && (
              <div className="bg-emerald-50/50 rounded-2xl p-md shadow-sm border border-emerald-300 flex flex-col gap-xs w-full col-span-full">
                <div className="flex items-center justify-between">
                  <h2 className="font-headline-sm text-xs font-semibold text-emerald-950 flex items-center gap-xs">
                    <span className="material-symbols-outlined text-emerald-700 text-[18px]">vaccines</span>
                    Vacunas necesarias / requeridas ({activePatient.name})
                  </h2>
                  <span className="text-[11px] text-emerald-800 font-medium">Cargadas desde la ficha del paciente</span>
                </div>

                <div className="flex flex-col gap-xs mt-1 w-full">
                  {activePatient.requiredVaccines.map(vac => {
                    const isExpired = vac.status !== 'aplicada' && vac.suggestedDate < todayStr;
                    return (
                      <div
                        key={vac.id}
                        className={`p-3 rounded-xl border flex items-center justify-between gap-sm text-xs w-full shadow-2xs ${
                          vac.status === 'aplicada'
                            ? 'border-emerald-200 bg-emerald-100/60 text-emerald-950'
                            : isExpired
                            ? 'border-red-200 bg-red-100/60 text-red-950'
                            : 'border-amber-200 bg-amber-100/60 text-amber-950'
                        }`}
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="flex items-center gap-xs flex-wrap">
                            <span className="font-semibold text-xs truncate">{vac.vaccineName}</span>
                            {vac.status === 'aplicada' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-semibold">Aplicada</span>
                            ) : isExpired ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-semibold">Vencida</span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-600 text-white text-[9px] font-semibold">Pendiente</span>
                            )}
                          </div>
                          <span className={`text-[11px] font-medium ${
                            vac.status === 'aplicada' ? 'text-emerald-800' : isExpired ? 'text-red-800' : 'text-amber-800'
                          }`}>
                            {vac.status === 'aplicada' ? (
                              <>
                                {vac.appliedDate && <>Aplicada: <strong>{formatDate(vac.appliedDate)}</strong> • </>}
                                Próximo refuerzo: <strong>{formatDate(getEffectiveVaccineNextDueDate(activePatient.id, vac, vaccineDoses, vaccineCatalog))}</strong>
                              </>
                            ) : (
                              <>
                                Sugerida: <strong>{formatDate(vac.suggestedDate)}</strong>
                              </>
                            )}
                          </span>
                          {vac.notes && (
                            <span className={`text-[11px] italic truncate ${
                              vac.status === 'aplicada' ? 'text-emerald-700' : isExpired ? 'text-red-700' : 'text-amber-700'
                            }`}>{vac.notes}</span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleToggleVaccineAppliedInVaccinesView(vac.id)}
                          className={`px-3.5 py-2 rounded-xl text-xs font-medium shadow-2xs cursor-pointer whitespace-nowrap transition-all ${
                            vac.status === 'aplicada'
                              ? 'bg-emerald-800 text-white hover:bg-emerald-900'
                              : isExpired
                              ? 'bg-red-600 text-white hover:bg-red-700'
                              : 'bg-amber-600 text-white hover:bg-amber-700'
                          }`}
                        >
                          {vac.status === 'aplicada' ? '✓ Aplicada' : 'Marcar aplicada'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Historial Table */}
            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
              <h2 className="font-headline-sm text-sm font-semibold text-slate-900 mb-md flex items-center gap-xs">
                <span className="material-symbols-outlined text-[#2563EB] text-[18px]">vaccines</span>
                Historial de vacunación — {activePatient.name}
              </h2>

              <div className="w-full overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left font-body-md text-xs whitespace-nowrap">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 text-[11px]">
                      <th className="py-2 px-md">Vacuna</th>
                      <th className="py-2 px-md">Fecha aplicación</th>
                      <th className="py-2 px-md">Profesional</th>
                      <th className="py-2 px-md">Fecha límite</th>
                      <th className="py-2 px-md">Vencimiento</th>
                      <th className="py-2 px-md">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-800">
                    {(() => {
                      const pendingReqs = (activePatient.requiredVaccines || []).filter(
                        v => v.status === 'pendiente' && !patientDoses.some(d => d.vaccineName.toLowerCase() === v.vaccineName.toLowerCase())
                      );

                      if (patientDoses.length === 0 && pendingReqs.length === 0) {
                        return (
                          <tr>
                            <td colSpan={6} className="py-md text-center text-slate-500 text-xs font-medium">
                              No hay vacunas registradas para {activePatient.name}.
                            </td>
                          </tr>
                        );
                      }

                      return (
                        <>
                          {/* Dosis Aplicadas */}
                          {patientDoses.map((dose) => {
                            const isExpired = dose.status === 'expired' || dose.expirationDate < todayStr;
                            return (
                              <tr key={dose.id} className="border-b border-slate-200 hover:bg-slate-50 transition-colors">
                                <td className="py-sm px-md font-medium text-slate-900 text-xs">{dose.vaccineName}</td>
                                <td className="py-sm px-md font-medium text-slate-800">{formatDate(dose.applicationDate)}</td>
                                <td className="py-sm px-md flex items-center gap-xs font-medium text-slate-800">
                                  <div className="w-5 h-5 rounded-full bg-purple-100 text-[#1E40AF] flex items-center justify-center font-semibold text-[10px]">
                                    {dose.vetName.slice(0, 2).toUpperCase()}
                                  </div>
                                  {dose.vetName}
                                </td>
                                <td className={`py-sm px-md font-semibold ${
                                  isExpired ? 'text-red-700' : 'text-slate-800'
                                }`}>
                                  {formatDate(dose.expirationDate)}
                                </td>
                                <td className="py-sm px-md">
                                  {isExpired ? (
                                    <span className="inline-flex items-center gap-xs px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-semibold text-[10px]">
                                      <span className="w-1.5 h-1.5 rounded-full bg-red-600"></span>
                                      Vencida
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[10px]">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                                      Al día
                                    </span>
                                  )}
                                </td>
                                <td className="py-sm px-md">
                                  <span className="inline-flex items-center gap-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[10px]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                                    Aplicada
                                  </span>
                                </td>
                              </tr>
                            );
                          })}

                          {/* Vacunas Requeridas Pendientes */}
                          {pendingReqs.map((req) => {
                            const isExpired = req.suggestedDate < todayStr;
                            return (
                              <tr key={req.id} className="border-b border-slate-200 hover:bg-slate-50 transition-colors">
                                <td className="py-sm px-md font-medium text-slate-900 text-xs">{req.vaccineName}</td>
                                <td className="py-sm px-md font-medium text-slate-400">-</td>
                                <td className="py-sm px-md font-medium text-slate-400">-</td>
                                <td className={`py-sm px-md font-semibold ${
                                  isExpired ? 'text-red-700' : 'text-slate-800'
                                }`}>
                                  {formatDate(req.suggestedDate)}
                                </td>
                                <td className="py-sm px-md">
                                  {isExpired ? (
                                    <span className="inline-flex items-center gap-xs px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-semibold text-[10px]">
                                      <span className="w-1.5 h-1.5 rounded-full bg-red-600"></span>
                                      Vencida
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-xs px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold text-[10px]">
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-600"></span>
                                      Pendiente
                                    </span>
                                  )}
                                </td>
                                <td className="py-sm px-md">
                                  <span className="inline-flex items-center gap-xs px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold text-[10px]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-600"></span>
                                    Pendiente
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
              {/* Próxima Aplicación Card */}
              {(() => {
                const pendingVaccine = getPendingOrDueVaccine(activePatient, vaccineDoses, todayStr);
                const hasAnyVaccines = (activePatient.requiredVaccines && activePatient.requiredVaccines.length > 0) || patientDoses.length > 0;
                
                return (
                  <div className="bg-[#2563EB] text-white rounded-2xl p-md shadow-sm relative overflow-hidden flex flex-col justify-between">
                    <div>
                      <h3 className="font-label-md text-purple-100 text-[10px] mb-xs font-semibold">Próxima aplicación</h3>
                      <p className="font-display-lg text-lg mb-xs font-semibold">
                        {!hasAnyVaccines 
                          ? 'Sin vacunas registradas'
                          : pendingVaccine 
                          ? pendingVaccine.vaccineName 
                          : 'Todas las vacunas al día'}
                      </p>
                      <p className="font-body-md text-purple-100 text-xs flex items-center gap-xs mb-md font-medium">
                        <span className="material-symbols-outlined text-[14px]">
                          {!hasAnyVaccines ? 'info' : pendingVaccine ? 'warning' : 'check_circle'}
                        </span>
                        {!hasAnyVaccines
                          ? 'Paciente sin esquema de vacunación cargado'
                          : pendingVaccine 
                          ? `${pendingVaccine.isExpired ? 'Vencida desde el' : 'Próxima a vencer el'} ${formatDate(pendingVaccine.expirationDate)}`
                          : 'Inmunizaciones vigentes según el esquema actual'}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        const vacName = pendingVaccine ? pendingVaccine.vaccineName : undefined;
                        onScheduleAppointment(activePatient.id, vacName);
                      }}
                      className="w-full bg-white text-[#1E40AF] hover:bg-purple-50 py-2.5 rounded-xl font-label-md text-xs transition-colors font-semibold shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[16px]">calendar_month</span>
                      <span>{!hasAnyVaccines ? 'Agendar primera dosis' : pendingVaccine ? 'Agendar turno' : 'Agendar control'}</span>
                    </button>
                  </div>
                );
              })()}

              {/* Cobertura Actual Card */}
              {(() => {
                const coverage = calculatePatientVaccineCoverage(activePatient, vaccineDoses, vaccineCatalog, todayStr);
                return (
                  <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col justify-between">
                    <div>
                      <h3 className="font-label-md text-slate-600 text-[10px] mb-xs font-semibold">Cobertura actual</h3>
                      <div className="flex items-end gap-sm mb-sm">
                        <span className={`font-display-lg text-2xl font-semibold ${
                          coverage.percentage === 100 ? 'text-emerald-700' : coverage.percentage === 0 ? 'text-red-700' : 'text-amber-700'
                        }`}>
                          {coverage.percentage}%
                        </span>
                        <span className="font-body-md text-xs text-slate-600 pb-0.5 font-medium">
                          {coverage.label}
                        </span>
                      </div>
                    </div>
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden border border-slate-200">
                      <div 
                        className={`h-full rounded-full transition-all duration-500 ${
                          coverage.percentage === 100 ? 'bg-emerald-500' : coverage.percentage === 0 ? 'bg-red-500' : 'bg-[#2563EB]'
                        }`}
                        style={{ width: `${coverage.percentage}%` }}
                      ></div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Esquema de vacunación y desparasitación por especie y raza */}
          {(() => {
            const schedule = evaluatePatientVaccineSchedule(activePatient, vaccineDoses, todayStr);
            const badgeClass = (status: string): string => {
              switch (status) {
                case 'al_dia':
                  return 'bg-emerald-100 text-emerald-800 border-emerald-300';
                case 'proximo':
                  return 'bg-amber-100 text-amber-900 border-amber-300';
                case 'vencido':
                  return 'bg-red-100 text-red-800 border-red-300';
                default:
                  return 'bg-slate-100 text-slate-600 border-slate-300';
              }
            };
            const hasPending = schedule.vencidos + schedule.faltantes + schedule.proximos > 0;
            return (
              <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
                <div className="flex items-center justify-between flex-wrap gap-2 mb-sm">
                  <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs">
                    <span className="material-symbols-outlined text-[#2563EB] text-[18px]">vaccines</span>
                    Esquema por especie y raza — {activePatient.species}
                    {activePatient.breed ? ` · ${activePatient.breed}` : ''}
                  </h2>
                  <span className="text-[11px] text-slate-500 font-medium">
                    {schedule.alDia} al día · {schedule.proximos} próximos · {schedule.vencidos} vencidos · {schedule.faltantes} faltantes
                  </span>
                </div>
                {schedule.breedNote && (
                  <p className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2 mb-sm">
                    {schedule.breedNote}
                  </p>
                )}
                <div className="flex flex-col gap-1.5">
                  {schedule.rows.map((row) => (
                    <div key={row.name} className="flex items-center justify-between gap-2 border border-slate-100 rounded-xl px-3 py-2 text-xs">
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-slate-900">
                          {row.name}
                          {row.isDeworming && <span className="ml-1 text-[10px] font-medium text-slate-500">(desparasitación)</span>}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {row.lastAppliedDate
                            ? `Última aplicación: ${formatDate(row.lastAppliedDate)}`
                            : row.dueDate
                              ? `Toca el ${formatDate(row.dueDate)}`
                              : ''}
                          {row.note ? ` · ${row.note}` : ''}
                        </span>
                      </div>
                      <span className={`shrink-0 px-2 py-0.5 rounded-md font-semibold text-[11px] border ${badgeClass(row.status)}`}>
                        {VACCINE_SCHEDULE_STATUS_LABELS[row.status]}
                      </span>
                    </div>
                  ))}
                </div>
                {hasPending && (
                  <div className="flex flex-wrap gap-2 mt-sm">
                    {onQueueVaccineReminder && (
                      <button
                        onClick={() => onQueueVaccineReminder(activePatient)}
                        className="bg-[#25D366] text-white hover:brightness-105 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm"
                      >
                        <span className="material-symbols-outlined text-[16px]">send</span>
                        Enviar recordatorio por WhatsApp
                      </button>
                    )}
                    <button
                      onClick={() => onScheduleAppointment(activePatient.id)}
                      className="bg-white hover:bg-slate-50 text-[#1E40AF] border border-slate-300 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">calendar_month</span>
                      Agendar cita para ponerlo al día
                    </button>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Recordatorios Panel */}
          <div className="flex flex-col gap-md">
            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 h-full flex flex-col">
              <div className="flex items-center justify-between mb-md">
                <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs">
                  <span className="material-symbols-outlined text-[#2563EB] text-[18px]">campaign</span>
                  Recordatorios de vacunas
                </h2>
              </div>

              {(() => {
                const pendingVaccine = getPendingOrDueVaccine(activePatient, vaccineDoses, todayStr);
                
                if (!pendingVaccine) {
                  return (
                    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                      <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-2 shadow-xs">
                        <span className="material-symbols-outlined text-[22px]">verified</span>
                      </div>
                      <p className="text-xs font-semibold text-slate-800">Sin recordatorios pendientes</p>
                      <p className="text-[11px] text-slate-500 mt-1 max-w-[220px]">
                        {activePatient.name} no tiene vacunas pendientes ni vencidas para notificar.
                      </p>
                    </div>
                  );
                }

                // Teléfono mexicano para wa.me: a un número local de 10
                // dígitos se le antepone 52 (antes el enlace salía sin
                // código de país y WhatsApp no lo resolvía).
                const telefonoWhatsApp = normalizeMxPhone(activePatient.ownerPhone) || '';
                const reminderText = formatVaccineReminderMessage(
                  activePatient.ownerName,
                  pendingVaccine.vaccineName,
                  activePatient.name,
                  pendingVaccine.expirationDate
                );

                return (
                  <div className="flex flex-col gap-sm relative">
                    <div className="relative z-10 flex gap-sm">
                      <div className="w-7 h-7 rounded-full bg-purple-50 shadow-xs flex items-center justify-center border border-purple-200 shrink-0 mt-0.5">
                        <span className="material-symbols-outlined text-[14px] text-[#2563EB]">sms</span>
                      </div>
                      <div className="flex-1 bg-purple-50/60 border border-purple-100 rounded-xl p-sm">
                        <div className="flex justify-between items-start mb-0.5">
                          <span className="font-label-md text-xs text-slate-900 font-semibold">{pendingVaccine.vaccineName}</span>
                          <span className="font-label-sm text-[10px] text-slate-500 font-medium">Hoy, 09:00</span>
                        </div>
                        <p className="font-body-md text-slate-700 text-[11px] mb-1 font-normal leading-relaxed">
                          "{reminderText}"
                        </p>
                        <div className="flex items-center justify-between mt-1 pt-1 border-t border-purple-100/60">
                          <div className="flex items-center gap-xs">
                            <span className="material-symbols-outlined text-[13px] text-[#2563EB]">done_all</span>
                            <span className="font-label-sm text-[10px] text-[#1E40AF] font-semibold">Entregado</span>
                          </div>
                          {telefonoWhatsApp && (
                            <a
                              href={`https://wa.me/${telefonoWhatsApp}?text=${encodeURIComponent(reminderText)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[10px] font-bold text-[#25D366] hover:underline flex items-center gap-0.5"
                            >
                              <span className="material-symbols-outlined text-[12px]">chat</span>
                              Enviar por WhatsApp
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      </main>

      {/* Register Dosis Modal */}
      {showRegisterModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-sm">
              <h3 className="font-headline-sm text-slate-900 text-base font-semibold">
                Registrar aplicación de vacuna ({activePatient.name})
              </h3>
              <button onClick={() => setShowRegisterModal(false)} className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer">
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <form onSubmit={handleRegisterDosis} className="flex flex-col gap-md text-xs">
              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">Seleccionar vacuna *</label>
                <select
                  value={selectedVacId}
                  onChange={(e) => setSelectedVacId(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                >
                  {vaccineCatalog.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.frequencyDays} días)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">Fecha de aplicación *</label>
                <input
                  type="date"
                  value={appDate}
                  onChange={(e) => setAppDate(e.target.value)}
                  required
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                />
              </div>

              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">Veterinario actuante *</label>
                <input
                  type="text"
                  value={vetName}
                  onChange={(e) => setVetName(e.target.value)}
                  required
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-sm pt-sm mt-xs border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowRegisterModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2.5 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  <span>Guardar dosis</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <AppConfirmModal
        isOpen={deleteConfirm.isOpen}
        title="Confirmar eliminación de vacuna"
        message={`¿Está seguro de que desea eliminar la vacuna "${deleteConfirm.vaccineName}" del catálogo general de la clínica?`}
        confirmText="Sí, eliminar"
        cancelText="Cancelar"
        isDanger={true}
        onConfirm={() => {
          if (onDeleteVaccineFromCatalog && deleteConfirm.vaccineId) {
            onDeleteVaccineFromCatalog(deleteConfirm.vaccineId);
          }
          setDeleteConfirm({ isOpen: false, vaccineId: '', vaccineName: '' });
        }}
        onCancel={() => setDeleteConfirm({ isOpen: false, vaccineId: '', vaccineName: '' })}
      />
    </div>
  );
};
