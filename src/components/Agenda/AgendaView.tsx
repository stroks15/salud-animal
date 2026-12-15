import React, { useState, useEffect, useMemo } from 'react';
import { 
  MedicalAppointment, 
  GroomingAppointment, 
  GroomingService, 
  Patient 
} from '../../domain/types';
import { 
  calculateEndTime, 
  calculateDurationMinutes,
  formatTimeRange, 
  isSlotOccupiedByAppointment,
  getWeekDays,
  formatWeekRangeHeader,
  shiftWeek,
  formatDateToISO,
  filterAppointmentsWithNotes,
  filterAppointmentsByQuery,
  filterAppointmentsByCriteria,
  formatAppointmentDurationBadge,
  generateTimeSlots,
  ensureTimeInSlots,
  getEffectiveAppointmentStatus
} from '../../domain/services/agendaService';
import { formatDate } from '../../utils/dateUtils';
import { exportToCsv, type CsvColumn } from '../../utils/csvExport';
import { SearchablePatientSelect } from '../Common/SearchablePatientSelect';
import { AutoResizeTextarea } from '../Common/AutoResizeTextarea';

interface AgendaViewProps {
  patients: Patient[];
  medicalAppointments: MedicalAppointment[];
  onAddMedicalAppointment: (appointment: Omit<MedicalAppointment, 'id'>) => boolean;
  onUpdateMedicalAppointment?: (id: string, updates: Partial<MedicalAppointment>) => void;
  onDeleteMedicalAppointment?: (id: string) => void;
  groomingAppointments: GroomingAppointment[];
  groomingServices: GroomingService[];
  onAddGroomingAppointment: (appointment: Omit<GroomingAppointment, 'id'>) => void;
  onUpdateGroomingAppointment?: (id: string, updates: Partial<GroomingAppointment>) => void;
  onDeleteGroomingAppointment?: (id: string) => void;
  onNavigateToBilling?: (patientId: string, serviceName: string, amount: number) => void;
  onStartConsultation?: (appointment: MedicalAppointment) => void;
  fixedMode?: 'medica' | 'peluqueria';
  initialPatientId?: string;
  initialReason?: string;
  autoOpenNewModal?: boolean;
  currentVetName?: string;
}

const extendedTimeSlots = generateTimeSlots(7, 21, 15);

const DURATION_PRESETS = [15, 30, 45, 60, 90, 120];

export const AgendaView: React.FC<AgendaViewProps> = ({
  patients,
  medicalAppointments,
  onAddMedicalAppointment,
  onUpdateMedicalAppointment,
  onDeleteMedicalAppointment,
  groomingAppointments,
  groomingServices,
  onAddGroomingAppointment,
  onUpdateGroomingAppointment,
  onDeleteGroomingAppointment,
  onNavigateToBilling,
  onStartConsultation,
  fixedMode,
  initialPatientId,
  initialReason,
  autoOpenNewModal,
  currentVetName = 'Veterinaria'
}) => {
  const [agendaMode, setAgendaMode] = useState<'medica' | 'peluqueria'>(fixedMode || 'medica');
  const [patientFilter, setPatientFilter] = useState('');
  const [tutorFilter, setTutorFilter] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [refDate, setRefDate] = useState<Date>(() => new Date());

  // Appointment Detail / Action Modal state
  const [detailModal, setDetailModal] = useState<{
    isOpen: boolean;
    appointment: MedicalAppointment | GroomingAppointment;
    mode: 'medica' | 'peluqueria';
  } | null>(null);

  const [modalTab, setModalTab] = useState<'anotaciones' | 'cambiar-turno' | 'cancelar'>('anotaciones');
  const [editNotes, setEditNotes] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('10:00');
  const [editDuration, setEditDuration] = useState(45);

  const activeMode = fixedMode || agendaMode;
  const todayISO = useMemo(() => formatDateToISO(new Date()), []);
  const weekDays = useMemo(() => getWeekDays(refDate), [refDate]);
  const weekHeaderLabel = useMemo(() => formatWeekRangeHeader(refDate), [refDate]);

  // Filter appointments for calendar grid
  const filteredMedicalAppointments = useMemo(() => {
    return filterAppointmentsByCriteria(medicalAppointments, {
      patientQuery: patientFilter,
      tutorQuery: tutorFilter
    });
  }, [medicalAppointments, patientFilter, tutorFilter]);

  const filteredGroomingAppointments = useMemo(() => {
    return filterAppointmentsByCriteria(groomingAppointments, {
      patientQuery: patientFilter,
      tutorQuery: tutorFilter
    });
  }, [groomingAppointments, patientFilter, tutorFilter]);

  const notesHistoryList = useMemo(() => {
    if (activeMode === 'medica') {
      return filterAppointmentsWithNotes(medicalAppointments, historySearchQuery);
    } else {
      return filterAppointmentsWithNotes(groomingAppointments, historySearchQuery);
    }
  }, [activeMode, medicalAppointments, groomingAppointments, historySearchQuery]);

  const [selectedDayISO, setSelectedDayISO] = useState<string>('');

  const activeDayISO = useMemo(() => {
    if (selectedDayISO && weekDays.some(d => d.dateStr === selectedDayISO)) {
      return selectedDayISO;
    }
    const todayInWeek = weekDays.find(d => d.dateStr === todayISO);
    return todayInWeek ? todayInWeek.dateStr : weekDays[0]?.dateStr || todayISO;
  }, [selectedDayISO, weekDays, todayISO]);

  const mobileDayAppointments = useMemo(() => {
    if (activeMode === 'medica') {
      return filteredMedicalAppointments
        .filter(app => app.date === activeDayISO)
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    } else {
      return filteredGroomingAppointments
        .filter(g => g.date === activeDayISO)
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    }
  }, [activeMode, activeDayISO, filteredMedicalAppointments, filteredGroomingAppointments]);

  // New Medical / Grooming Appointment form state
  const [selectedPatientId, setSelectedPatientId] = useState(initialPatientId || patients[0]?.id || '');
  const [vetName, setVetName] = useState(currentVetName || 'Veterinaria');
  const [appDate, setAppDate] = useState(() => formatDateToISO(new Date()));
  const [appTime, setAppTime] = useState('10:00');
  const [appDuration, setAppDuration] = useState(45);
  const [appEndTime, setAppEndTime] = useState('10:45');
  const [reason, setReason] = useState(initialReason || 'Consulta General');

  // Sync initial prefilled props when passed dynamically
  useEffect(() => {
    if (initialPatientId) {
      setSelectedPatientId(initialPatientId);
    }
    if (initialReason) {
      setReason(initialReason);
    }
    if (autoOpenNewModal) {
      setShowNewModal(true);
    }
  }, [initialPatientId, initialReason, autoOpenNewModal]);

  // New Grooming Appointment state
  const [selectedGroomServiceId, setSelectedGroomServiceId] = useState(groomingServices[0]?.id || '');

  useEffect(() => {
    if (groomingServices.length > 0) {
      if (!selectedGroomServiceId || !groomingServices.some(s => s.id === selectedGroomServiceId)) {
        setSelectedGroomServiceId(groomingServices[0].id);
      }
    }
  }, [groomingServices, selectedGroomServiceId]);

  const handleSlotClick = (dateStr: string, slotTime: string) => {
    setAppDate(dateStr);
    setAppTime(slotTime);
    let duration = appDuration;
    if (activeMode === 'peluqueria') {
      const srv = groomingServices.find(s => s.id === selectedGroomServiceId);
      if (srv) duration = srv.durationMinutes;
    }
    setAppDuration(duration);
    setAppEndTime(calculateEndTime(slotTime, duration));
    setShowNewModal(true);
  };

  const handleAddAppointment = (e: React.FormEvent) => {
    e.preventDefault();
    const patient = patients.find(p => p.id === selectedPatientId);
    if (!patient) return;

    if (activeMode === 'medica') {
      const created = onAddMedicalAppointment({
        patientId: patient.id,
        patientName: patient.name,
        species: patient.species,
        breed: patient.breed,
        ownerName: patient.ownerName,
        vetName,
        date: appDate,
        time: appTime,
        endTime: appEndTime,
        reason,
        status: 'confirmed'
      });
      // Si el horario está ocupado, App muestra el aviso y el modal se
      // queda abierto para elegir otro horario.
      if (!created) return;
    } else {
      const srv = groomingServices.find(s => s.id === selectedGroomServiceId);
      if (!srv) return;
      onAddGroomingAppointment({
        patientId: patient.id,
        patientName: patient.name,
        species: patient.species,
        breed: patient.breed,
        ownerName: patient.ownerName,
        serviceId: srv.id,
        serviceName: srv.name,
        date: appDate,
        time: appTime,
        endTime: appEndTime,
        durationMinutes: appDuration || srv.durationMinutes,
        price: srv.price,
        status: 'confirmed'
      });
    }

    setReason('Consulta General');
    setShowNewModal(false);
  };

  const handleOpenDetailModal = (appt: MedicalAppointment | GroomingAppointment, mode: 'medica' | 'peluqueria') => {
    const duration = appt.endTime 
      ? calculateDurationMinutes(appt.time, appt.endTime) 
      : (('durationMinutes' in appt && (appt as GroomingAppointment).durationMinutes) || 45);

    setDetailModal({
      isOpen: true,
      appointment: appt,
      mode
    });
    setModalTab('anotaciones');
    setEditNotes(appt.notes || '');
    setEditDate(appt.date);
    setEditTime(appt.time);
    setEditDuration(duration > 0 ? duration : 45);
  };

  const handleSaveNotes = (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailModal) return;
    const { appointment, mode } = detailModal;
    const notesStr = editNotes.trim();

    if (mode === 'medica' && onUpdateMedicalAppointment) {
      onUpdateMedicalAppointment(appointment.id, { notes: notesStr });
    } else if (mode === 'peluqueria' && onUpdateGroomingAppointment) {
      onUpdateGroomingAppointment(appointment.id, { notes: notesStr });
    }
    setDetailModal(null);
  };

  const handleSaveReschedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailModal) return;
    const { appointment, mode } = detailModal;
    const resolvedEndTime = calculateEndTime(editTime, editDuration);

    if (mode === 'medica' && onUpdateMedicalAppointment) {
      onUpdateMedicalAppointment(appointment.id, {
        date: editDate,
        time: editTime,
        endTime: resolvedEndTime
      });
    } else if (mode === 'peluqueria' && onUpdateGroomingAppointment) {
      onUpdateGroomingAppointment(appointment.id, {
        date: editDate,
        time: editTime,
        endTime: resolvedEndTime,
        durationMinutes: editDuration
      });
    }
    setDetailModal(null);
  };

  const handleConfirmCancel = () => {
    if (!detailModal) return;
    const { appointment, mode } = detailModal;

    if (mode === 'medica') {
      if (onDeleteMedicalAppointment) {
        onDeleteMedicalAppointment(appointment.id);
      } else if (onUpdateMedicalAppointment) {
        onUpdateMedicalAppointment(appointment.id, { status: 'cancelled' });
      }
    } else if (mode === 'peluqueria') {
      if (onDeleteGroomingAppointment) {
        onDeleteGroomingAppointment(appointment.id);
      } else if (onUpdateGroomingAppointment) {
        onUpdateGroomingAppointment(appointment.id, { status: 'cancelled' });
      }
    }
    setDetailModal(null);
  };

  // Exportación a Excel (CSV) de las citas del modo activo (médica o
  // peluquería), respetando los filtros de paciente y tutor ya aplicados.
  const handleExportAgendaCsv = () => {
    const estado = (app: MedicalAppointment | GroomingAppointment) =>
      getEffectiveAppointmentStatus(app.date, app.time, app.status).label;
    if (activeMode === 'medica') {
      const columnas: CsvColumn<MedicalAppointment>[] = [
        { header: 'Fecha', value: (a) => formatDate(a.date) },
        { header: 'Hora', value: (a) => a.time },
        { header: 'Hora fin', value: (a) => a.endTime || '' },
        { header: 'Paciente', value: (a) => a.patientName },
        { header: 'Especie', value: (a) => a.species },
        { header: 'Raza', value: (a) => a.breed },
        { header: 'Tutor', value: (a) => a.ownerName },
        { header: 'Veterinaria/o', value: (a) => a.vetName },
        { header: 'Motivo', value: (a) => a.reason },
        { header: 'Estado', value: (a) => estado(a) },
        { header: 'Notas', value: (a) => a.notes || '' },
      ];
      exportToCsv('agenda-medica', columnas, filteredMedicalAppointments);
    } else {
      const columnas: CsvColumn<GroomingAppointment>[] = [
        { header: 'Fecha', value: (a) => formatDate(a.date) },
        { header: 'Hora', value: (a) => a.time },
        { header: 'Hora fin', value: (a) => a.endTime || '' },
        { header: 'Paciente', value: (a) => a.patientName },
        { header: 'Especie', value: (a) => a.species },
        { header: 'Raza', value: (a) => a.breed },
        { header: 'Tutor', value: (a) => a.ownerName },
        { header: 'Servicio', value: (a) => a.serviceName },
        { header: 'Duración (min)', value: (a) => a.durationMinutes },
        { header: 'Precio (MXN)', value: (a) => a.price },
        { header: 'Estado', value: (a) => estado(a) },
        { header: 'Notas', value: (a) => a.notes || '' },
      ];
      exportToCsv('agenda-peluqueria', columnas, filteredGroomingAppointments);
    }
  };

  const timeSlots = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'];

  return (
    <div className="flex flex-col w-full h-full gap-md font-body-md text-slate-800">
      {/* Module Title Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-md mb-md">
        <div>
          <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 leading-tight font-semibold">
            {activeMode === 'medica' ? 'Clínica — Agenda Médica' : 'Peluquería — Agenda de Estética'}
          </h1>
          <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
            {activeMode === 'medica'
              ? 'Gestión de turnos médicos en consultorio, cobranza directa e historia clínica'
              : 'Gestión de turnos de peluquería, baño y estética canina/felina'}
          </p>
        </div>

        {/* Historial Button at the top header */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleExportAgendaCsv}
            className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 rounded-full font-label-md text-xs transition-all shadow-xs font-semibold cursor-pointer shrink-0"
            title="Descargar las citas visibles en CSV para abrir en Excel"
          >
            <span className="material-symbols-outlined text-[18px]">download</span>
            Exportar a Excel (CSV)
          </button>
          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="flex items-center gap-1.5 bg-purple-100 hover:bg-purple-200 text-[#1E40AF] px-4 py-2 rounded-full font-label-md text-xs transition-all shadow-xs font-semibold cursor-pointer border border-purple-200 shrink-0"
            title="Ver historial de anotaciones del paciente"
          >
            <span className="material-symbols-outlined text-[18px]">history_edu</span>
            Historial
          </button>
        </div>
      </div>

      {/* Top Controls Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white p-3 sm:px-md rounded-2xl shadow-sm border border-slate-200">
        <div className="flex items-center justify-between sm:justify-start gap-2 flex-wrap">
          <div className="flex items-center gap-xs bg-purple-50/80 p-1 rounded-xl border border-purple-100">
            <button 
              onClick={() => setRefDate(prev => shiftWeek(prev, -1))}
              title="Semana anterior"
              className="p-1.5 text-slate-600 hover:bg-purple-100 rounded-lg transition-colors flex items-center justify-center cursor-pointer min-h-[36px] min-w-[36px]"
              aria-label="Semana anterior"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">chevron_left</span>
            </button>
            <button 
              onClick={() => setRefDate(new Date())}
              title="Ir a la semana actual"
              className="px-3 py-1 text-slate-800 hover:bg-purple-100 rounded-lg transition-colors font-label-md text-xs font-semibold cursor-pointer min-h-[36px]"
            >
              Hoy
            </button>
            <button 
              onClick={() => setRefDate(prev => shiftWeek(prev, 1))}
              title="Semana siguiente"
              className="p-1.5 text-slate-600 hover:bg-purple-100 rounded-lg transition-colors flex items-center justify-center cursor-pointer min-h-[36px] min-w-[36px]"
              aria-label="Semana siguiente"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">chevron_right</span>
            </button>
          </div>

          <span className="font-headline-sm text-xs sm:text-sm text-slate-900 font-semibold">{weekHeaderLabel}</span>
        </div>

        {/* Distinct Filters for Patient and Tutor */}
        <div className="flex flex-col sm:flex-row items-center gap-2 flex-1 max-w-lg w-full">
          {/* Patient Filter */}
          <div className="relative flex items-center w-full sm:flex-1">
            <span className="material-symbols-outlined absolute left-2.5 text-slate-400 text-[16px] pointer-events-none" aria-hidden="true">pets</span>
            <input
              type="text"
              value={patientFilter}
              onChange={(e) => setPatientFilter(e.target.value)}
              placeholder="Buscar paciente..."
              className="w-full bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-[#2563EB] rounded-full pl-8 pr-7 py-2 sm:py-1.5 text-xs text-slate-800 placeholder:text-slate-400 outline-none transition-all shadow-2xs"
            />
            {patientFilter && (
              <button
                type="button"
                onClick={() => setPatientFilter('')}
                className="absolute right-2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer rounded-full"
                title="Limpiar filtro de paciente"
              >
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">close</span>
              </button>
            )}
          </div>

          {/* Tutor Filter */}
          <div className="relative flex items-center w-full sm:flex-1">
            <span className="material-symbols-outlined absolute left-2.5 text-slate-400 text-[16px] pointer-events-none" aria-hidden="true">person</span>
            <input
              type="text"
              value={tutorFilter}
              onChange={(e) => setTutorFilter(e.target.value)}
              placeholder="Buscar tutor..."
              className="w-full bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-[#2563EB] rounded-full pl-8 pr-7 py-2 sm:py-1.5 text-xs text-slate-800 placeholder:text-slate-400 outline-none transition-all shadow-2xs"
            />
            {tutorFilter && (
              <button
                type="button"
                onClick={() => setTutorFilter('')}
                className="absolute right-2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer rounded-full"
                title="Limpiar filtro de tutor"
              >
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">close</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap">
          {/* Mode Title or Switcher */}
          {!fixedMode ? (
            <div className="flex bg-purple-50/80 p-1 rounded-full border border-purple-100">
              <button
                onClick={() => setAgendaMode('medica')}
                className={`px-3 py-1.5 rounded-full font-label-md text-xs transition-all flex items-center gap-1 cursor-pointer ${
                  agendaMode === 'medica'
                    ? 'bg-[#2563EB] text-white shadow-sm font-semibold'
                    : 'text-slate-600 hover:text-slate-900 font-medium'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">stethoscope</span>
                Médica
              </button>
              <button
                onClick={() => setAgendaMode('peluqueria')}
                className={`px-3 py-1.5 rounded-full font-label-md text-xs transition-all flex items-center gap-1 cursor-pointer ${
                  agendaMode === 'peluqueria'
                    ? 'bg-[#1D4ED8] text-white shadow-sm font-semibold'
                    : 'text-slate-600 hover:text-slate-900 font-medium'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">content_cut</span>
                Peluquería
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-3 py-1 bg-purple-50 border border-purple-200 rounded-full text-xs font-medium text-[#1E40AF]">
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                {fixedMode === 'medica' ? 'stethoscope' : 'content_cut'}
              </span>
              <span>{fixedMode === 'medica' ? 'Clínica Médica' : 'Peluquería'}</span>
            </div>
          )}

          <button
            onClick={() => {
              let duration = appDuration;
              if (activeMode === 'peluqueria') {
                const srv = groomingServices.find(s => s.id === selectedGroomServiceId);
                if (srv) duration = srv.durationMinutes;
              }
              setAppDuration(duration);
              setAppEndTime(calculateEndTime(appTime, duration));
              setShowNewModal(true);
            }}
            className="flex items-center gap-1.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2 min-h-[40px] rounded-full font-label-md text-xs transition-all shadow-sm font-semibold cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">add</span>
            <span>Nuevo turno</span>
          </button>
        </div>
      </div>

      {/* MOBILE ONLY VIEW: Day Pill Selector + Full Width Appointment Cards */}
      <div className="md:hidden flex flex-col gap-3">
        {/* Day Pill Bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide py-1 px-0.5 bg-white rounded-2xl border border-slate-200 p-2 shadow-xs">
          {weekDays.map((dayObj) => {
            const isSelected = dayObj.dateStr === activeDayISO;
            const isToday = dayObj.dateStr === todayISO;
            const count = activeMode === 'medica'
              ? filteredMedicalAppointments.filter(a => a.date === dayObj.dateStr).length
              : filteredGroomingAppointments.filter(g => g.date === dayObj.dateStr).length;

            return (
              <button
                key={dayObj.dateStr}
                type="button"
                onClick={() => setSelectedDayISO(dayObj.dateStr)}
                className={`flex-1 min-w-[52px] py-2 px-1 rounded-xl flex flex-col items-center justify-center transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[#1D4ED8] text-white shadow-md font-bold'
                    : isToday
                    ? 'bg-purple-100 text-[#1E40AF] font-semibold border border-purple-300'
                    : 'bg-slate-50 text-slate-700 hover:bg-purple-50 font-medium'
                }`}
              >
                <span className="text-[10px] uppercase font-bold">{dayObj.dayName.slice(0, 3)}</span>
                <span className="text-sm font-bold">{dayObj.dayNumber}</span>
                {count > 0 && (
                  <span className={`text-[9px] px-1.5 py-0.2 rounded-full mt-0.5 font-bold ${
                    isSelected ? 'bg-white text-[#1D4ED8]' : 'bg-purple-200 text-purple-900'
                  }`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Selected Day Appointments Card List */}
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold text-slate-800">
              Turnos del {weekDays.find(d => d.dateStr === activeDayISO)?.fullLabel || activeDayISO} ({mobileDayAppointments.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setAppDate(activeDayISO);
                setShowNewModal(true);
              }}
              className="text-xs text-[#1E40AF] font-semibold flex items-center gap-1 hover:underline p-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add_circle</span>
              Agendar en este día
            </button>
          </div>

          {mobileDayAppointments.length === 0 ? (
            <div className="py-8 text-center flex flex-col items-center justify-center bg-white rounded-2xl border border-dashed border-slate-300 p-4 gap-2">
              <span className="material-symbols-outlined text-4xl text-slate-300" aria-hidden="true">event_available</span>
              <p className="text-xs text-slate-600 font-medium">No hay turnos agendados para este día.</p>
              <button
                type="button"
                onClick={() => {
                  setAppDate(activeDayISO);
                  setShowNewModal(true);
                }}
                className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold px-4 py-2 min-h-[40px] rounded-xl mt-1 shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
                + Agendar turno
              </button>
            </div>
          ) : (
            mobileDayAppointments.map((item) => {
              const isMed = activeMode === 'medica';
              const med = item as MedicalAppointment;
              const groom = item as GroomingAppointment;
              const effStatus = getEffectiveAppointmentStatus(item.date, item.time, item.status);
              const duration = isMed 
                ? formatAppointmentDurationBadge(med.time, med.endTime, 45) || '45 min'
                : formatAppointmentDurationBadge(groom.time, groom.endTime, groom.durationMinutes || 45) || `${groom.durationMinutes || 45} min`;

              return (
                <div
                  key={item.id}
                  onClick={() => handleOpenDetailModal(item, activeMode)}
                  className={`${
                    item.status === 'completed'
                      ? 'bg-[#F0FDF4] border-emerald-300'
                      : effStatus.isExpired
                      ? 'bg-amber-50/60 border-amber-300'
                      : 'bg-white border-slate-200'
                  } border rounded-2xl p-3.5 shadow-sm flex flex-col gap-2 cursor-pointer hover:shadow-md transition-all`}
                >
                  {/* Header: Time, Patient Name & Badges */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">{item.patientName}</span>
                        {effStatus.isExpired && (
                          <span className="text-[10px] font-bold px-2 py-0.5 bg-amber-100 text-amber-800 rounded border border-amber-300">
                            Vencido
                          </span>
                        )}
                        {item.status === 'completed' && (
                          <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded">
                            Completado
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 font-medium mt-0.5">
                        {item.species} {item.breed ? `(${item.breed})` : ''} &bull; <strong className="text-slate-800">Tutor:</strong> {item.ownerName}
                      </p>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="font-mono text-xs font-bold text-purple-900 bg-purple-100 px-2.5 py-1 rounded-lg">
                        {item.time} hs
                      </span>
                      <span className="text-[10px] text-slate-600 font-medium font-mono">
                        {duration}
                      </span>
                    </div>
                  </div>

                  {/* Service or Medical Reason */}
                  <div className="text-xs text-slate-800 bg-slate-50 p-2 rounded-xl border border-slate-100 font-medium">
                    {isMed ? (
                      <span><strong>Consulta:</strong> {med.reason || 'Atención clínica'} &bull; <strong>Dr:</strong> {med.vetName}</span>
                    ) : (
                      <span><strong>Servicio:</strong> {groom.serviceName}</span>
                    )}
                  </div>

                  {/* Action buttons (Grandes para el dedo, min-h 42px) */}
                  {item.status !== 'completed' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isMed) {
                            onUpdateMedicalAppointment?.(item.id, { status: 'completed' });
                          } else {
                            onUpdateGroomingAppointment?.(item.id, { status: 'completed' });
                          }
                        }}
                        className="flex-1 bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-400 min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">check_circle</span>
                        Completar
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isMed) {
                            onNavigateToBilling?.(med.patientId, 'Consulta Médica', 350);
                          } else {
                            onNavigateToBilling?.(groom.patientId, groom.serviceName, groom.price || 300);
                          }
                        }}
                        className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">payments</span>
                        Cobrar
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Main Weekly Calendar Grid (Desktop / Tablet) */}
      <div className="hidden md:flex flex-col bg-white rounded-2xl shadow-sm border border-slate-300 flex-1 overflow-hidden">
        {/* Days Header Row */}
        <div className="grid grid-cols-7 border-b-2 border-purple-200/90 text-center bg-[#F9F6FC] font-label-md text-xs py-2 font-semibold">
          <div className="text-slate-700 font-semibold border-r border-purple-200 flex items-center justify-center">Hora</div>
          {weekDays.map((dayObj) => {
            const isToday = dayObj.dateStr === todayISO;
            return (
              <div 
                key={dayObj.dateStr} 
                className={`font-semibold border-r border-purple-200 flex items-center justify-center gap-1.5 ${
                  isToday ? 'text-[#1E40AF] font-semibold bg-purple-100/60 py-0.5 rounded-md' : 'text-slate-800'
                }`}
              >
                <span>{dayObj.fullLabel}</span>
                {isToday && <span className="w-2 h-2 rounded-full bg-[#1D4ED8] inline-block" title="Hoy"></span>}
              </div>
            );
          })}
        </div>

        {/* Calendar Time Slots Grid */}
        <div className="flex-1 overflow-y-auto">
          {timeSlots.map((slot) => (
            <div key={slot} className="grid grid-cols-7 border-b border-dashed border-purple-300/60 min-h-[72px]">
              {/* Time Label Column */}
              <div className="p-xs text-center font-mono text-xs font-semibold text-slate-700 border-r border-purple-200 bg-[#FAF8FC]/50 flex items-center justify-center">
                {slot}
              </div>

              {/* Days Columns */}
              {weekDays.map((dayObj) => {
                if (activeMode === 'medica') {
                  const dayApps = filteredMedicalAppointments.filter(app => app.date === dayObj.dateStr);
                  
                  // Check if any app occupies this slot
                  const matchingOccupations = dayApps.map(app => ({
                    app,
                    ...isSlotOccupiedByAppointment(slot, app.time, app.endTime, 45)
                  })).filter(res => res.isOccupied);

                  return (
                    <div 
                      key={dayObj.dateStr} 
                      onClick={(e) => {
                        if (e.target === e.currentTarget) {
                          handleSlotClick(dayObj.dateStr, slot);
                        }
                      }}
                      className="p-xs border-r border-purple-200 hover:bg-purple-50/40 transition-colors relative flex flex-col gap-1 cursor-pointer"
                    >
                      {matchingOccupations.map(({ app, isStart }) => {
                        const timeRangeText = formatTimeRange(app.time, app.endTime, 45);
                        const durationBadge = formatAppointmentDurationBadge(app.time, app.endTime, 45);

                        if (isStart) {
                          const effectiveStatus = getEffectiveAppointmentStatus(app.date, app.time, app.status);
                          const durationBadge = formatAppointmentDurationBadge(app.time, app.endTime, 45) || '45 min';
                          return (
                            <div 
                              key={app.id} 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenDetailModal(app, 'medica');
                              }}
                              className={`${
                                app.status === 'completed'
                                  ? 'bg-[#F0FDF4] border-emerald-300 hover:border-emerald-500'
                                  : effectiveStatus.isExpired
                                  ? 'bg-amber-50/50 border-amber-300 hover:border-amber-500'
                                  : 'bg-[#F0FDF4] border-emerald-300 hover:border-emerald-500'
                              } border rounded-xl p-2 flex flex-col gap-0.5 shadow-sm text-xs cursor-pointer hover:shadow-md transition-all`}
                            >
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <span className="font-bold text-slate-900 text-xs truncate" title={app.patientName}>
                                  {app.patientName}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  {effectiveStatus.isExpired && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded border border-amber-300">
                                      Vencido
                                    </span>
                                  )}
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 bg-emerald-100 text-emerald-900 rounded font-mono">
                                    {durationBadge}
                                  </span>
                                </div>
                              </div>
                              <span className="text-[11px] text-slate-700 truncate font-semibold">{app.reason || 'Consulta Médica'}</span>
                              <span className="text-[10px] text-emerald-800 truncate font-medium">Dr. {app.vetName} &bull; {app.species}</span>
                              {app.status === 'completed' ? (
                                <div className="mt-1 bg-emerald-700 text-white px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center justify-center shadow-xs">
                                  Completado
                                </div>
                              ) : (
                                <div className="mt-1 flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onUpdateMedicalAppointment?.(app.id, { status: 'completed' });
                                    }}
                                    className="flex-1 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 px-1 py-1 rounded-lg text-[10px] font-semibold flex items-center justify-center transition-all cursor-pointer"
                                    title="Marcar como completado sin cobrar"
                                  >
                                    <span className="material-symbols-outlined text-[12px] mr-0.5">check_circle</span>
                                    Completar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigateToBilling?.(app.patientId, 'Consulta Médica', 350);
                                    }}
                                    className="flex-1 bg-emerald-600 text-white hover:bg-emerald-700 px-1 py-1 rounded-lg text-[10px] font-semibold flex items-center justify-center shadow-xs transition-all cursor-pointer"
                                  >
                                    Cobrar
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        } else {
                          // Continuation slot
                          return (
                            <div 
                              key={app.id} 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenDetailModal(app, 'medica');
                              }}
                              className="bg-[#F0FDF4]/70 border border-dashed border-emerald-300 rounded-xl p-1.5 flex items-center justify-between text-xs cursor-pointer hover:border-emerald-400"
                            >
                              <div className="flex items-center gap-1 text-emerald-950 font-medium truncate text-[11px]">
                                <span className="material-symbols-outlined text-[12px]">schedule</span>
                                <span className="font-semibold truncate">↳ {app.patientName}</span>
                              </div>
                              <span className="text-[9px] font-mono text-emerald-800 bg-emerald-100/70 px-1 py-0.5 rounded">
                                hasta {app.endTime || 'fin'}
                              </span>
                            </div>
                          );
                        }
                      })}
                    </div>
                  );
                } else {
                  const dayGrooms = filteredGroomingAppointments.filter(g => g.date === dayObj.dateStr);

                  const matchingOccupations = dayGrooms.map(g => ({
                    g,
                    ...isSlotOccupiedByAppointment(slot, g.time, g.endTime, g.durationMinutes || 45)
                  })).filter(res => res.isOccupied);

                  return (
                    <div 
                      key={dayObj.dateStr} 
                      onClick={(e) => {
                        if (e.target === e.currentTarget) {
                          handleSlotClick(dayObj.dateStr, slot);
                        }
                      }}
                      className="p-xs border-r border-purple-200 hover:bg-purple-50/40 transition-colors relative flex flex-col gap-1 cursor-pointer"
                    >
                      {matchingOccupations.map(({ g, isStart }) => {
                        const durationBadge = formatAppointmentDurationBadge(g.time, g.endTime, g.durationMinutes || 45) || `${g.durationMinutes || 45} min`;

                        if (isStart) {
                          const effectiveStatus = getEffectiveAppointmentStatus(g.date, g.time, g.status);
                          return (
                            <div 
                              key={g.id} 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenDetailModal(g, 'peluqueria');
                              }}
                              className={`${
                                g.status === 'completed'
                                  ? 'bg-[#F0FDF4] border-emerald-300 hover:border-emerald-500'
                                  : effectiveStatus.isExpired
                                  ? 'bg-amber-50/50 border-amber-300 hover:border-amber-500'
                                  : 'bg-[#F0FDF4] border-emerald-300 hover:border-emerald-500'
                              } border rounded-xl p-2 flex flex-col gap-0.5 shadow-sm text-xs cursor-pointer hover:shadow-md transition-all`}
                            >
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <span className="font-bold text-slate-900 text-xs truncate" title={g.patientName}>
                                  {g.patientName}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  {effectiveStatus.isExpired && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded border border-amber-300">
                                      Vencido
                                    </span>
                                  )}
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 bg-emerald-100 text-emerald-900 rounded font-mono">
                                    {durationBadge}
                                  </span>
                                </div>
                              </div>
                              <span className="text-[11px] text-slate-700 truncate font-semibold">{g.serviceName}</span>
                              <span className="text-[10px] text-emerald-800 truncate font-medium">Propietario: {g.ownerName}</span>
                              {g.status === 'completed' ? (
                                <div className="mt-1 bg-emerald-700 text-white px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center justify-center shadow-xs">
                                  Completado
                                </div>
                              ) : (
                                <div className="mt-1 flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onUpdateGroomingAppointment?.(g.id, { status: 'completed' });
                                    }}
                                    className="flex-1 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 px-1 py-1 rounded-lg text-[10px] font-semibold flex items-center justify-center transition-all cursor-pointer"
                                    title="Marcar como completado sin cobrar"
                                  >
                                    <span className="material-symbols-outlined text-[12px] mr-0.5">check_circle</span>
                                    Completar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigateToBilling?.(g.patientId, g.serviceName, g.price || 12000);
                                    }}
                                    className="flex-1 bg-emerald-600 text-white hover:bg-emerald-700 px-1 py-1 rounded-lg text-[10px] font-semibold flex items-center justify-center shadow-xs transition-all cursor-pointer"
                                  >
                                    Cobrar
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        } else {
                          // Continuation slot
                          return (
                            <div 
                              key={g.id} 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenDetailModal(g, 'peluqueria');
                              }}
                              className="bg-[#F0FDF4]/70 border border-dashed border-emerald-300 rounded-xl p-1.5 flex items-center justify-between text-xs cursor-pointer hover:border-emerald-400"
                            >
                              <div className="flex items-center gap-1 text-emerald-950 font-medium truncate text-[11px]">
                                <span className="material-symbols-outlined text-[12px]">schedule</span>
                                <span className="font-semibold truncate">↳ {g.patientName}</span>
                              </div>
                              <span className="text-[9px] font-mono text-emerald-800 bg-emerald-100/70 px-1 py-0.5 rounded">
                                hasta {g.endTime || 'fin'}
                              </span>
                            </div>
                          );
                        }
                      })}
                    </div>
                  );
                }
              })}
            </div>
          ))}
        </div>
      </div>

      {/* New Appointment Modal */}
      {showNewModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-sm">
              <h3 className="font-headline-sm text-slate-900 text-base font-semibold">
                Agendar turno ({activeMode === 'medica' ? 'Consulta médica' : 'Peluquería'})
              </h3>
              <button onClick={() => setShowNewModal(false)} className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer">
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <form onSubmit={handleAddAppointment} className="flex flex-col gap-md text-xs">
              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">Paciente *</label>
                <SearchablePatientSelect
                  patients={patients}
                  selectedPatientId={selectedPatientId}
                  onSelectPatient={setSelectedPatientId}
                  variant="agenda"
                />
              </div>

              {activeMode === 'medica' ? (
                <>
                  <div>
                    <label className="font-semibold text-xs text-slate-700 block mb-1">Motivo de consulta *</label>
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder=""
                      required
                      className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 placeholder:text-slate-400 shadow-xs"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-xs text-slate-700 block mb-1">Veterinario asignado *</label>
                    <input
                      type="text"
                      value={vetName}
                      onChange={(e) => setVetName(e.target.value)}
                      required
                      className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="font-semibold text-xs text-slate-700 block mb-1">Servicio de estética *</label>
                    <select
                      value={selectedGroomServiceId}
                      onChange={(e) => {
                        const newId = e.target.value;
                        setSelectedGroomServiceId(newId);
                        const srv = groomingServices.find(s => s.id === newId);
                        if (srv) {
                          setAppDuration(srv.durationMinutes);
                          setAppEndTime(calculateEndTime(appTime, srv.durationMinutes));
                        }
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                    >
                      {groomingServices.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.durationMinutes} min - ${s.price})
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">Fecha *</label>
                <input
                  type="date"
                  value={appDate}
                  onChange={(e) => setAppDate(e.target.value)}
                  required
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                />
              </div>

              {/* Duración rápida del turno */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold text-xs text-slate-700">Duración del turno</label>
                  <span className="text-[11px] font-bold text-[#1E40AF] bg-purple-50 px-2 py-0.5 rounded-md border border-purple-200">
                    {appDuration} min ({appTime} a {appEndTime})
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {DURATION_PRESETS.map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setAppDuration(d);
                        setAppEndTime(calculateEndTime(appTime, d));
                      }}
                      className={`py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        appDuration === d
                          ? 'bg-[#2563EB] text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {d} min
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-md">
                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">Hora inicio *</label>
                  <select
                    value={appTime}
                    onChange={(e) => {
                      const newStart = e.target.value;
                      setAppTime(newStart);
                      setAppEndTime(calculateEndTime(newStart, appDuration));
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                  >
                    {ensureTimeInSlots(extendedTimeSlots, appTime).map(slot => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">Hora fin *</label>
                  <select
                    value={appEndTime}
                    onChange={(e) => {
                      const newEnd = e.target.value;
                      setAppEndTime(newEnd);
                      const d = calculateDurationMinutes(appTime, newEnd);
                      if (d > 0) setAppDuration(d);
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                  >
                    {ensureTimeInSlots(extendedTimeSlots, appEndTime).map(slot => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-sm pt-sm mt-xs border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2.5 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[18px]">calendar_add_on</span>
                  <span>Confirmar turno ({appDuration} min)</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Appointment Action / Detail Modal */}
      {detailModal?.isOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
            {/* Header with info */}
            {(() => {
              const effectiveModalStatus = getEffectiveAppointmentStatus(
                detailModal.appointment.date,
                detailModal.appointment.time,
                detailModal.appointment.status
              );
              return (
                <div className="flex justify-between items-start border-b border-slate-200 pb-md">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-display-lg text-lg text-slate-900 font-semibold">
                        Turno: {detailModal.appointment.patientName}
                      </h3>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${effectiveModalStatus.badgeClass}`}>
                        {effectiveModalStatus.label}
                      </span>
                    </div>
                    <p className="font-body-md text-xs text-slate-600">
                      <span className="font-medium text-slate-800">Tutor:</span> {detailModal.appointment.ownerName} &bull;{' '}
                      <span className="font-medium text-slate-800">Especie/Raza:</span> {detailModal.appointment.species} ({detailModal.appointment.breed})
                    </p>
                    <p className="font-body-md text-xs text-purple-900 font-medium mt-0.5 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[14px]">event</span>
                      <span>{formatDate(detailModal.appointment.date)} de {detailModal.appointment.time} a {detailModal.appointment.endTime}</span>
                      <span className="px-1.5 py-0.2 bg-purple-100 text-purple-900 font-bold rounded text-[10px]">
                        {formatAppointmentDurationBadge(detailModal.appointment.time, detailModal.appointment.endTime) || `${editDuration} min`}
                      </span>
                    </p>
                  </div>
                  <button 
                    onClick={() => setDetailModal(null)} 
                    className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">close</span>
                  </button>
                </div>
              );
            })()}

            {detailModal.mode === 'medica' && (detailModal.appointment as MedicalAppointment).isProvisionalClient && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
                Cliente provisional del portal/WhatsApp: verifica tutor y mascota y vincúlalos a una ficha antes de iniciar la consulta. No se vinculó automáticamente para evitar duplicados.
              </div>
            )}

            {/* Quick Actions: consulta, completar sin cobrar o cobrar */}
            {detailModal.appointment.status !== 'completed' && (
              <div className="flex flex-wrap items-center gap-2 bg-emerald-50 p-2.5 rounded-xl border border-emerald-200">
                {detailModal.mode === 'medica' && onStartConsultation && (
                  <button
                    type="button"
                    disabled={!(detailModal.appointment as MedicalAppointment).patientId}
                    onClick={() => {
                      onStartConsultation(detailModal.appointment as MedicalAppointment);
                      setDetailModal(null);
                    }}
                    className="flex-1 min-w-[150px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-slate-300 disabled:cursor-not-allowed text-white px-3 py-1.5 rounded-lg font-label-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                  >
                    <span className="material-symbols-outlined text-[16px]">stethoscope</span>
                    Iniciar consulta
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (detailModal.mode === 'medica') {
                      onUpdateMedicalAppointment?.(detailModal.appointment.id, { status: 'completed' });
                    } else {
                      onUpdateGroomingAppointment?.(detailModal.appointment.id, { status: 'completed' });
                    }
                    setDetailModal(null);
                  }}
                  className="flex-1 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 px-3 py-1.5 rounded-lg font-label-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">check_circle</span>
                  Marcar completado (sin cobrar)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const price = detailModal.mode === 'medica' ? 350 : (detailModal.appointment as GroomingAppointment).price || 300;
                    const name = detailModal.mode === 'medica' ? 'Consulta Médica' : (detailModal.appointment as GroomingAppointment).serviceName;
                    onNavigateToBilling?.(detailModal.appointment.patientId, name, price);
                    setDetailModal(null);
                  }}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-label-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">payments</span>
                  Cobrar turno
                </button>
              </div>
            )}

            {/* Action Tabs Header */}
            <div className="flex bg-slate-100 p-1 rounded-xl gap-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setModalTab('anotaciones')}
                className={`flex-1 py-2 px-3 rounded-lg font-label-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  modalTab === 'anotaciones'
                    ? 'bg-white text-[#1E40AF] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">edit_note</span>
                Registrar anotaciones
              </button>

              <button
                type="button"
                onClick={() => setModalTab('cambiar-turno')}
                className={`flex-1 py-2 px-3 rounded-lg font-label-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  modalTab === 'cambiar-turno'
                    ? 'bg-white text-[#1E40AF] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">edit_calendar</span>
                Cambiar turno
              </button>

              <button
                type="button"
                onClick={() => setModalTab('cancelar')}
                className={`flex-1 py-2 px-3 rounded-lg font-label-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  modalTab === 'cancelar'
                    ? 'bg-white text-rose-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">cancel</span>
                Cancelar turno
              </button>
            </div>

            {/* Tab 1 Content: Registrar anotaciones */}
            {modalTab === 'anotaciones' && (
              <form onSubmit={handleSaveNotes} className="flex flex-col gap-md text-xs">
                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">
                    Anotaciones u observaciones del turno
                  </label>
                  <AutoResizeTextarea
                    minRows={3}
                    maxRows={12}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Escriba aquí las notas, indicaciones o registro médico del turno..."
                    className="w-full bg-white border border-slate-300 rounded-xl p-3 outline-none text-slate-900 font-normal text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 placeholder:text-slate-400 shadow-xs leading-relaxed"
                  />
                </div>
                <div className="flex items-center justify-end gap-sm border-t border-slate-200 pt-sm">
                  <button
                    type="button"
                    onClick={() => setDetailModal(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                  >
                    Cerrar
                  </button>
                  <button
                    type="submit"
                    className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]">save</span>
                    Guardar anotaciones
                  </button>
                </div>
              </form>
            )}

            {/* Tab 2 Content: Cambiar turno */}
            {modalTab === 'cambiar-turno' && (
              <form onSubmit={handleSaveReschedule} className="flex flex-col gap-md text-xs">
                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">Nueva Fecha *</label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    required
                    className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                  />
                </div>

                {/* Duración rápida del nuevo turno */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-semibold text-xs text-slate-700">Duración del turno</label>
                    <span className="text-[11px] font-bold text-[#1E40AF] bg-purple-50 px-2 py-0.5 rounded-md border border-purple-200">
                      {editDuration} min ({editTime} a {calculateEndTime(editTime, editDuration)})
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {DURATION_PRESETS.map(d => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setEditDuration(d)}
                        className={`py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          editDuration === d
                            ? 'bg-[#2563EB] text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {d} min
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-xs text-slate-700 block mb-1">Nueva Hora de Inicio *</label>
                  <select
                    value={editTime}
                    onChange={(e) => setEditTime(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-medium text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs cursor-pointer"
                  >
                    {ensureTimeInSlots(extendedTimeSlots, editTime).map(slot => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-end gap-sm border-t border-slate-200 pt-sm">
                  <button
                    type="button"
                    onClick={() => setDetailModal(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]">edit_calendar</span>
                    Guardar nuevo horario ({editDuration} min)
                  </button>
                </div>
              </form>
            )}

            {/* Tab 3 Content: Cancelar turno */}
            {modalTab === 'cancelar' && (
              <div className="flex flex-col gap-md text-xs">
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-md flex items-start gap-3">
                  <span className="material-symbols-outlined text-rose-600 text-[24px]">warning</span>
                  <div>
                    <h4 className="font-bold text-rose-900 text-xs mb-1">¿Desea cancelar este turno?</h4>
                    <p className="text-rose-700 text-[11px] leading-relaxed">
                      Esta acción marcará el turno de {detailModal.appointment.patientName} como cancelado en la agenda.
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-sm border-t border-slate-200 pt-sm">
                  <button
                    type="button"
                    onClick={() => setDetailModal(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmCancel}
                    className="bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]">cancel</span>
                    Confirmar cancelación de turno
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* History Modal Overlay */}
      {showHistoryModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
            {/* Header */}
            <div className="flex justify-between items-start border-b border-slate-200 pb-md">
              <div>
                <h3 className="font-display-lg text-lg text-slate-900 font-semibold flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#1E40AF] text-[22px]">auto_stories</span>
                  Historial de Anotaciones — {activeMode === 'medica' ? 'Clínica Médica' : 'Peluquería'}
                </h3>
                <p className="font-body-md text-xs text-slate-600 mt-0.5">
                  Registro cronológico de observaciones de pacientes con sus respectivas fechas.
                </p>
              </div>
              <button 
                onClick={() => {
                  setShowHistoryModal(false);
                  setHistorySearchQuery('');
                }} 
                className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Search filter bar */}
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-2.5 text-slate-400 text-[18px]">search</span>
              <input
                type="text"
                value={historySearchQuery}
                onChange={(e) => setHistorySearchQuery(e.target.value)}
                placeholder="Buscar por paciente, tutor o contenido de la anotación..."
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-slate-800 outline-none focus:bg-white focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 transition-all placeholder:text-slate-400"
              />
            </div>

            {/* Notes List Container */}
            <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-sm max-h-[50vh]">
              {notesHistoryList.length === 0 ? (
                <div className="py-xl text-center flex flex-col items-center justify-center text-slate-500 gap-2">
                  <span className="material-symbols-outlined text-4xl text-slate-300">event_note</span>
                  <p className="text-xs font-medium">No se encontraron anotaciones registradas para este módulo.</p>
                </div>
              ) : (
                notesHistoryList.map((item) => {
                  const isMedical = 'vetName' in item;
                  return (
                    <div 
                      key={item.id} 
                      className="bg-purple-50/40 border border-purple-100 rounded-xl p-md flex flex-col gap-xs transition-all hover:border-purple-200 hover:bg-purple-50/70"
                    >
                      <div className="flex items-center justify-between border-b border-purple-100/60 pb-1.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900 text-xs">{item.patientName}</span>
                          <span className="text-[10px] text-slate-500 font-medium">
                            ({item.species} {item.breed ? `- ${item.breed}` : ''})
                          </span>
                          <span className="text-[10px] text-purple-800 bg-purple-100 px-2 py-0.5 rounded-full font-medium">
                            Tutor: {item.ownerName}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-600 font-medium flex items-center gap-1">
                          <span className="material-symbols-outlined text-[13px] text-purple-700">calendar_today</span>
                          {formatDate(item.date)} {item.time ? `(${item.time} hs)` : ''}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-600 font-medium">
                        {isMedical ? (
                          <span><strong className="text-slate-800">Veterinario:</strong> Dr. {(item as MedicalAppointment).vetName} &bull; Motivo: {(item as MedicalAppointment).reason}</span>
                        ) : (
                          <span><strong className="text-slate-800">Servicio:</strong> {(item as GroomingAppointment).serviceName}</span>
                        )}
                      </div>

                      <div className="mt-1 bg-white border border-purple-200/80 rounded-lg p-2.5 text-xs text-slate-800 shadow-2xs leading-relaxed flex items-start gap-2">
                        <span className="material-symbols-outlined text-purple-400 text-[18px] shrink-0 mt-0.5">format_quote</span>
                        <p className="whitespace-pre-wrap">{item.notes}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-slate-200 pt-sm">
              <span className="text-[11px] text-slate-500 font-medium">
                Total de anotaciones: <strong>{notesHistoryList.length}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowHistoryModal(false);
                  setHistorySearchQuery('');
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

