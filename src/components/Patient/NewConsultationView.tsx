import React, { useState, useRef } from 'react';
import { Patient, MedicalAppointment } from '../../domain/types';
import { formatAttachmentFileList, prepareConsultationPrescriptionText, shouldAutoTriggerPdfOnSave } from '../../domain/services/patientService';
import { uploadConsultationAttachmentToSupabase, uploadPrescriptionToSupabase, insertMedicalAppointmentToSupabase } from '../../domain/services/supabaseService';
import { formatDate } from '../../utils/dateUtils';
import { SearchablePatientSelect } from '../Common/SearchablePatientSelect';
import { AutoResizeTextarea } from '../Common/AutoResizeTextarea';
import { calculateEndTime } from '../../domain/services/agendaService';
import { isSlotFree } from '../../domain/services/availabilityService';
import { agregarCargoACuenta, cargoAutomaticoConsulta, crearCuentaPos } from '../../domain/services/posService';
import { esUuidValido, insertarCargoPos, insertarCuentaPos, obtenerConceptosPos } from '../../domain/services/posSupabase';
import { avisar, datosDeEjemploActivos } from '../../domain/services/avisos';
import { loadSavedUserSession } from '../../domain/services/authService';
import { ConsultaCopilotoPanel, type ProximaCitaElegida } from './ConsultaCopilotoPanel';
import { TextoPredictivo } from '../Common/TextoPredictivo';
import { DictadoVozBoton } from '../Common/DictadoYEscaner';
import {
  SUGERENCIAS_RECOMENDACIONES,
  SUGERENCIAS_SINTOMAS,
  type MedicamentoCatalogo
} from '../../domain/services/copilotoService';

import { PrescriptionModal } from './PrescriptionModal';

interface NewConsultationViewProps {
  patients: Patient[];
  selectedPatient: Patient;
  onCancel: () => void;
  onSaveConsultation: (data: {
    patientId: string;
    vetName: string;
    vetLicenseNumber?: string;
    notes: string;
    prescription?: string;
    prescriptionUrl?: string;
    attachments?: string[];
    attachmentUrls?: string[];
    /** Síntomas observados (migración 0005): los guarda
     *  guardarConsultaClinicaSecuencial sobre el uuid de ESTA consulta. */
    sintomas?: string;
    /** Recomendaciones al tutor (migración 0005). */
    recomendaciones?: string;
    /** Cita real de seguimiento creada desde la consulta (migración 0005). */
    proximaCitaId?: string;
    /** Cita atendida que originó esta consulta (migración 0006). */
    citaId?: string;
    /** user_key del veterinario en sesión, para la foto fija
     *  veterinario_* (migración 0005). App.tsx debe pasarlo a
     *  insertClinicalNoteToSupabase como { veterinarioUserKey }. */
    veterinarioUserKey?: string;
  }) => void;
  currentVetName?: string;
  appointmentId?: string;
  initialReason?: string;
  medicalAppointments?: MedicalAppointment[];
  onAppointmentCreated?: (cita: MedicalAppointment) => void;
}

export const NewConsultationView: React.FC<NewConsultationViewProps> = ({
  patients,
  selectedPatient,
  onCancel,
  onSaveConsultation,
  currentVetName = 'Veterinaria',
  appointmentId,
  initialReason,
  medicalAppointments = [],
  onAppointmentCreated
}) => {
  const [targetPatientId, setTargetPatientId] = useState<string>(selectedPatient.id);
  const [vetName, setVetName] = useState(currentVetName || 'Veterinaria');
  // Sin cédula de ejemplo: si el perfil del veterinario no tiene
  // cédula registrada, la receta usa la de referencia del PDF oficial
  // (migración 0005) y veterinario_cedula queda null en la base.
  const [vetLicenseNumber, setVetLicenseNumber] = useState('');
  const [notes, setNotes] = useState(initialReason ? `Motivo de la cita: ${initialReason}\n` : '');
  const [notesError, setNotesError] = useState(false);
  const [showPrescription, setShowPrescription] = useState(false);
  const [prescriptionText, setPrescriptionText] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [rawAttachedFiles, setRawAttachedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [showPrescriptionModal, setShowPrescriptionModal] = useState(false);
  const [pendingConsultationData, setPendingConsultationData] = useState<any>(null);

  // Campos estructurados nuevos (migración 0005): antes no existían.
  const [sintomas, setSintomas] = useState('');
  const [recomendaciones, setRecomendaciones] = useState('');
  const [proximaCita, setProximaCita] = useState<ProximaCitaElegida | null>(null);

  React.useEffect(() => {
    if (currentVetName && currentVetName !== 'Carlos') {
      setVetName(currentVetName);
    }
  }, [currentVetName]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentPatient = patients.find(p => p.id === targetPatientId) || selectedPatient;
  const currentDateFormatted = formatDate(new Date());

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const newFiles = Array.from(e.target.files);
      const fileNames = formatAttachmentFileList(newFiles);
      setRawAttachedFiles(prev => [...prev, ...newFiles]);
      setAttachedFiles(prev => [...prev, ...fileNames]);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const newFiles = Array.from(e.dataTransfer.files);
      const fileNames = formatAttachmentFileList(newFiles);
      setRawAttachedFiles(prev => [...prev, ...newFiles]);
      setAttachedFiles(prev => [...prev, ...fileNames]);
    }
  };

  const handleFileBoxClick = () => {
    fileInputRef.current?.click();
  };


  // --- Cargo POS automático (migración 0005) ---
  // Al guardar la consulta se genera el cargo en una cuenta POS ligada
  // al paciente. Los campos estructurados (síntomas, recomendaciones,
  // próxima cita) y la foto fija veterinario_* ya NO se escriben desde
  // aquí en paralelo sobre «la consulta más reciente» (esa era la
  // carrera que podía sobrescribir la consulta anterior): los guarda
  // guardarConsultaClinicaSecuencial (supabaseService) de forma
  // secuencial sobre el uuid que devuelve el insert de esta consulta.
  const persistirCargoPos = (data: { patientId: string }) => {
    void (async () => {
      // Modo local: paciente sin uuid de Supabase (datos demo) no
      // intenta escribir la cuenta POS.
      if (!esUuidValido(data.patientId)) return;
      // trabajador/creado_por guardan el usuario/correo del login
      // (user_key), no el nombre visible, como pide la migración 0005.
      const usuarioClave = loadSavedUserSession()?.username || vetName;
      try {
        const conceptos = await obtenerConceptosPos();
        const conceptoConsulta = conceptos.find((c) =>
          c.nombre.toLowerCase().includes('consulta')
        );
        const precioConsulta = conceptoConsulta?.precioMxn ?? 0;
        const base = crearCuentaPos({
          patientId: data.patientId,
          patientName: currentPatient.name,
          ownerName: currentPatient.ownerName,
          trabajador: usuarioClave,
          folio: `CTA-${Date.now().toString().slice(-6)}`
        });
        const { cuenta, cargo } = agregarCargoACuenta(base, {
          ...cargoAutomaticoConsulta({ precioConsulta, creadoPor: usuarioClave }),
          conceptoId: conceptoConsulta?.id
        });
        const resCuenta = await insertarCuentaPos(cuenta);
        // El cargo solo se inserta si la cuenta quedó en la base; si la
        // cuenta quedó en modo local, el cargo también (sin FK rota).
        if (resCuenta.success) {
          const resCargo = await insertarCargoPos(cargo);
          if (!resCargo.success) {
            avisar.error(
              resCargo.error ||
                'La consulta se guardó, pero el cargo en caja no se pudo registrar.'
            );
          }
        } else if (resCuenta.error) {
          // Sin sesión el cargo queda en modo local (info); un rechazo
          // real de la base se avisa como error, nunca en silencio.
          if (resCuenta.error.startsWith('Modo local:')) {
            avisar.info('Cargo de la consulta en modo local: entra con tu sesión para registrarlo en caja.');
          } else {
            avisar.error(resCuenta.error);
          }
        }
      } catch {
        avisar.error('La consulta se guardó, pero el cargo en caja no se pudo registrar.');
      }
    })();
  };

  const resetForm = () => {
    setNotes('');
    setPrescriptionText('');
    setShowPrescription(false);
    setAttachedFiles([]);
    setRawAttachedFiles([]);
    setSintomas('');
    setRecomendaciones('');
    setProximaCita(null);
  };

  const handleSave = async () => {
    if (!notes.trim()) {
      setNotesError(true);
      avisar.error('Ingresa las notas clínicas de la consulta antes de guardar.');
      return;
    }
    setNotesError(false);

    setIsUploading(true);
    const uploadedAttachments: string[] = [];
    const uploadedAttachmentUrls: string[] = [];

    for (const rawFile of rawAttachedFiles) {
      const res = await uploadConsultationAttachmentToSupabase(rawFile);
      if (res) {
        uploadedAttachments.push(res.fileName);
        uploadedAttachmentUrls.push(res.fileUrl);
      } else {
        uploadedAttachments.push(rawFile.name);
      }
    }

    const hasGeneratedPrescription = shouldAutoTriggerPdfOnSave(showPrescription, prescriptionText);
    let finalPrescription = hasGeneratedPrescription ? prescriptionText : undefined;
    let finalPrescriptionUrl: string | undefined = undefined;

    if (finalPrescription) {
      const prescriptionBlob = new Blob([`RECETA SALUD ANIMAL\n\nPaciente: ${currentPatient.name}\nVeterinario: ${vetName}\nFecha: ${formatDate(new Date())}\n\nIndicaciones:\n${finalPrescription}`], { type: 'text/plain;charset=utf-8' });
      const resPresc = await uploadPrescriptionToSupabase(prescriptionBlob, `receta_${currentPatient.name.toLowerCase().replace(/\s+/g, '_')}_${Date.now()}.txt`);
      if (resPresc) {
        finalPrescriptionUrl = resPresc.fileUrl;
      }
    }

    // Próxima cita REAL: se crea la cita en la agenda antes de guardar,
    // para vincularla con proxima_cita_id (migración 0005). Si no se
    // puede crear, la consulta se guarda igual, sin vínculo.
    let proximaCitaId: string | undefined;
    if (proximaCita && !isSlotFree(proximaCita.date, proximaCita.time, medicalAppointments, 60)) {
      setIsUploading(false);
      avisar.error(
        'La próxima cita choca con otra cita o está fuera del horario Lun–Sáb 08:00–19:00 (último inicio 18:00). Elige otro horario; la consulta aún no se guardó.'
      );
      return;
    }
    if (proximaCita) {
      const citaId = `app-${Date.now()}`;
      const nuevaCita: MedicalAppointment = {
        id: citaId,
        patientId: currentPatient.id,
        patientName: currentPatient.name,
        species: currentPatient.species,
        breed: currentPatient.breed,
        ownerName: currentPatient.ownerName,
        vetName,
        date: proximaCita.date,
        time: proximaCita.time,
        endTime: calculateEndTime(proximaCita.time, 60),
        reason: proximaCita.reason,
        status: 'pending',
        source: 'pagina'
      };
      const resCita = await insertMedicalAppointmentToSupabase(nuevaCita);
      if (resCita.success && resCita.id) {
        // proxima_cita_id es FK uuid a turnos_clinica: se guarda el
        // uuid real que generó la base, nunca el id local 'app-...'.
        proximaCitaId = resCita.id;
        onAppointmentCreated?.({ ...nuevaCita, id: resCita.id });
      } else {
        avisar.error('La próxima cita no se pudo crear en la agenda. La consulta se guardará sin vínculo de seguimiento.');
      }
    }

    setIsUploading(false);

    const dataToSave = {
      patientId: currentPatient.id,
      vetName,
      vetLicenseNumber,
      notes,
      prescription: finalPrescription,
      prescriptionUrl: finalPrescriptionUrl,
      attachments: uploadedAttachments.length > 0 ? uploadedAttachments : undefined,
      attachmentUrls: uploadedAttachmentUrls.length > 0 ? uploadedAttachmentUrls : undefined,
      sintomas: sintomas.trim() || undefined,
      recomendaciones: recomendaciones.trim() || undefined,
      proximaCitaId,
      citaId: appointmentId,
      veterinarioUserKey: loadSavedUserSession()?.username
    };

    if (hasGeneratedPrescription) {
      setPendingConsultationData(dataToSave);
      setShowPrescriptionModal(true);
    } else {
      guardarConsulta(dataToSave);
    }
  };

  const guardarConsulta = (data: typeof pendingConsultationData) => {
    if (!data) return;
    onSaveConsultation(data);
    persistirCargoPos(data);
    if (!datosDeEjemploActivos()) {
      avisar.exito(`Consulta de ${currentPatient.name} guardada correctamente.`);
    }
    resetForm();
  };

  const handleConfirmSave = () => {
    guardarConsulta(pendingConsultationData);
    setShowPrescriptionModal(false);
    setPendingConsultationData(null);
  };

  // Autocompletado: al elegir un medicamento se autocompleta su
  // presentación, concentración y dosis habitual en la receta.
  const handleMedicamentoSeleccionado = (med: MedicamentoCatalogo) => {
    const linea = [
      med.nombre,
      med.presentacion,
      med.concentracion,
      med.dosisHabitual ? `Dosis habitual: ${med.dosisHabitual}` : ''
    ].filter(Boolean).join(' — ');
    setShowPrescription(true);
    setPrescriptionText((prev) => (prev.trim() ? `${prev.trim()}\n${linea}` : linea));
  };

  const handleEnviarAReceta = (texto: string) => {
    setShowPrescription(true);
    setPrescriptionText((prev) => (prev.trim() ? `${prev.trim()}\n${texto}` : texto));
  };

  return (
    <div className="flex flex-col w-full flex-1 gap-md h-full overflow-y-auto p-md lg:p-0 lg:overflow-hidden">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-md mb-md">
        <div>
          <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 leading-tight font-semibold">
            Clínica — Nueva consulta ({currentPatient.name})
          </h1>
          <p className="font-body-md text-xs text-slate-600 font-medium flex flex-wrap items-center gap-2 mt-0.5">
            <span>{currentPatient.species} • {currentPatient.breed}</span>
            <span className="w-1 h-1 bg-slate-300 rounded-full"></span>
            <span>Propietario: <strong className="text-slate-900 font-semibold">{currentPatient.ownerName}</strong></span>
            <span className="w-1 h-1 bg-slate-300 rounded-full"></span>
            <span className="text-[#1E40AF] font-semibold">{currentDateFormatted}</span>
          </p>
        </div>

        <SearchablePatientSelect
          patients={patients}
          selectedPatientId={targetPatientId}
          onSelectPatient={setTargetPatientId}
          labelPrefix="Cambiar paciente:"
          variant="short"
          className="w-auto"
        />
      </div>

      {/* Main Form Body */}
      <div className="flex flex-col justify-between lg:flex-1 lg:overflow-hidden bg-surface-container-lowest rounded-2xl p-lg shadow-md gap-md border border-outline-variant/30">
        <div className="shrink-0 flex flex-col md:flex-row justify-between items-start md:items-center gap-sm border-b border-surface-variant pb-xs">
          <div className="flex items-center gap-sm">
            <span className="material-symbols-outlined text-primary text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>
              description
            </span>
            <h2 className="font-headline-sm text-base text-primary font-semibold">Registro de ficha médica</h2>
          </div>

          <div className="flex items-center gap-md flex-wrap">
            <div className="flex items-center gap-xs">
              <label className="font-label-md text-on-surface-variant text-[10px] font-medium">Veterinario asignado:</label>
              <input
                type="text"
                value={vetName}
                onChange={(e) => setVetName(e.target.value)}
                className="bg-surface-container border border-outline-variant/80 rounded-lg py-1 px-3 text-on-surface font-semibold text-xs outline-none focus:ring-2 focus:ring-secondary shadow-xs"
              />
            </div>
            <div className="flex items-center gap-xs">
              <label className="font-label-md text-on-surface-variant text-[10px] font-medium">Cédula profesional:</label>
              <input
                type="text"
                value={vetLicenseNumber}
                onChange={(e) => setVetLicenseNumber(e.target.value)}
                placeholder="Del perfil; si no, referencia"
                className="bg-surface-container border border-outline-variant/80 rounded-lg py-1 px-2.5 text-on-surface font-semibold text-xs outline-none focus:ring-2 focus:ring-secondary shadow-xs w-32"
              />
            </div>
          </div>
        </div>

        {/* Clinical Notes Textarea (Auto-expanding) */}
        <div className="shrink-0 flex flex-col gap-1">
          <label className="font-label-md text-xs text-primary font-semibold">
            Notas clínicas, anamnesis y diagnóstico
          </label>
          <AutoResizeTextarea
            value={notes}
            onChange={(e) => {
              setNotes(e.target.value);
              if (notesError && e.target.value.trim()) {
                setNotesError(false);
              }
            }}
            minRows={4}
            maxRows={18}
            placeholder="Ingrese motivo de consulta, auscultación, constantes vitales, examen físico, diagnóstico presuntivo e indicaciones médicas..."
            className={`w-full bg-surface-container border ${notesError ? 'border-red-500 ring-2 ring-red-400' : 'border-outline-variant/80'} text-on-surface font-body-md text-sm p-md rounded-xl outline-none transition-all focus:bg-surface focus:ring-2 focus:ring-secondary placeholder:text-on-surface-variant/70 font-normal leading-relaxed shadow-xs`}
          />
          {notesError && (
            <p className="text-red-600 text-xs font-semibold flex items-center gap-1 mt-0.5">
              <span className="material-symbols-outlined text-[14px]">error</span>
              Debe completar las notas clínicas antes de guardar la consulta.
            </p>
          )}
        </div>

        {/* Síntomas y recomendaciones (recuadros nuevos, migración 0005) */}
        <div className="shrink-0 grid grid-cols-1 md:grid-cols-2 gap-md">
          <div className="flex flex-col gap-1">
            <label className="font-label-md text-xs text-primary font-semibold">
              Síntomas observados
            </label>
            <TextoPredictivo
              value={sintomas}
              onChange={setSintomas}
              catalogo={SUGERENCIAS_SINTOMAS}
              ariaLabel="Síntomas observados"
              minRows={2}
              maxRows={8}
              placeholder="Escriba y elija sugerencias: vómito, diarrea, tos, letargo..."
              className="w-full bg-surface-container border border-outline-variant/80 text-on-surface font-body-md text-sm p-md rounded-xl outline-none transition-all focus:bg-surface focus:ring-2 focus:ring-secondary placeholder:text-on-surface-variant/70 font-normal leading-relaxed shadow-xs"
            />
            <DictadoVozBoton etiqueta="síntomas" onTexto={(txt) => setSintomas((v) => v ? `${v}, ${txt}` : txt)} />
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-label-md text-xs text-primary font-semibold">
              Recomendaciones al tutor
            </label>
            <TextoPredictivo
              value={recomendaciones}
              onChange={setRecomendaciones}
              catalogo={SUGERENCIAS_RECOMENDACIONES}
              ariaLabel="Recomendaciones al tutor"
              minRows={2}
              maxRows={8}
              placeholder="Escriba y elija sugerencias: reposo, dieta, signos de alarma..."
              className="w-full bg-surface-container border border-outline-variant/80 text-on-surface font-body-md text-sm p-md rounded-xl outline-none transition-all focus:bg-surface focus:ring-2 focus:ring-secondary placeholder:text-on-surface-variant/70 font-normal leading-relaxed shadow-xs"
            />
            <DictadoVozBoton etiqueta="recomendaciones" onTexto={(txt) => setRecomendaciones((v) => v ? `${v}. ${txt}` : txt)} />
          </div>
        </div>

        {/* Prescription section (Optional toggle) */}
        {showPrescription && (
          <div className="shrink-0 flex flex-col gap-1 bg-surface-container-low p-md rounded-xl border border-secondary/50 shadow-xs">
            <label className="font-label-md text-secondary font-semibold text-[11px] flex items-center gap-xs">
              <span className="material-symbols-outlined text-[16px]">prescriptions</span>
              Indicaciones de receta médica
            </label>
            <AutoResizeTextarea
              value={prescriptionText}
              onChange={(e) => setPrescriptionText(e.target.value)}
              minRows={2}
              maxRows={10}
              placeholder="Detalle de fármacos, concentración, posología y duración del tratamiento..."
              className="w-full bg-surface text-on-surface font-body-md text-xs p-sm rounded-lg outline-none border border-outline-variant focus:ring-2 focus:ring-secondary font-normal leading-relaxed"
            />
          </div>
        )}

        {/* Copiloto, autocompletado de medicamentos y próxima cita */}
        <div className="shrink-0">
          <ConsultaCopilotoPanel
            patient={currentPatient}
            sintomas={sintomas}
            onMedicamentoSeleccionado={handleMedicamentoSeleccionado}
            onEnviarAReceta={handleEnviarAReceta}
            onProximaCitaElegida={setProximaCita}
          />
        </div>

        {/* Drag & Drop File Upload Zone */}
        <div className="flex-1 flex flex-col min-h-0 gap-xs">
          <label className="shrink-0 font-label-md text-on-surface-variant text-[11px] font-medium">
            Archivos adjuntos (Estudios, radiografías, análisis de laboratorio)
          </label>
          
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileSelect}
            className="hidden"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
          />

          <div
            onClick={handleFileBoxClick}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`flex-1 min-h-0 w-full p-md rounded-2xl flex flex-col items-center justify-center gap-xs cursor-pointer transition-all border-2 border-dashed shadow-xs ${
              isDragging
                ? 'bg-primary-container/20 border-primary scale-[0.99]'
                : 'bg-surface-container-low hover:bg-surface-container border-secondary/50'
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shadow-sm">
              <span className="material-symbols-outlined text-[28px]">cloud_upload</span>
            </div>
            <span className="font-headline-sm text-sm font-semibold text-on-surface text-center">
              Subir o arrastrar archivos o imágenes
            </span>
            <span className="font-body-md text-xs text-on-surface-variant text-center max-w-sm">
              Arrastra tus estudios aquí o haz clic para seleccionar del equipo (.JPG, .PNG, .PDF, .DOC).
            </span>

            {attachedFiles.length > 0 && (
              <div className="flex flex-wrap justify-center gap-xs mt-sm" onClick={(e) => e.stopPropagation()}>
                {attachedFiles.map((file, idx) => (
                  <span key={idx} className="bg-surface-container-high text-primary px-3 py-1 rounded-full text-xs flex items-center gap-1 font-medium shadow-sm border border-outline-variant/40">
                    <span className="material-symbols-outlined text-[14px]">description</span> {file}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAttachedFiles(prev => prev.filter((_, i) => i !== idx));
                      }}
                      className="ml-1 text-on-surface-variant hover:text-error transition-colors"
                      title="Eliminar archivo"
                    >
                      <span className="material-symbols-outlined text-[14px]">close</span>
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Form Actions Footer Bar (Shrink-0) */}
        <div className="shrink-0 flex flex-col sm:flex-row justify-end gap-sm pt-sm border-t border-surface-variant">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl bg-surface-container-high text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest transition-colors font-label-md text-xs font-semibold shadow-sm cursor-pointer"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={() => setShowPrescription(!showPrescription)}
            className="px-4 py-2.5 rounded-xl bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary transition-colors font-label-md text-xs font-semibold shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">prescriptions</span>
            {showPrescription ? 'Quitar receta' : 'Generar receta'}
          </button>

          <button
            type="button"
            onClick={() => handleSave()}
            disabled={isUploading}
            className="px-5 py-2.5 rounded-xl bg-primary text-on-primary hover:bg-primary-container transition-all font-label-md text-xs font-semibold shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[16px]" style={{ fontVariationSettings: "'FILL' 1" }}>
              save
            </span>
            {isUploading ? 'Guardando...' : 'Guardar consulta'}
          </button>
        </div>
      </div>

      <PrescriptionModal
        isOpen={showPrescriptionModal}
        autoPrint={false}
        onClose={handleConfirmSave}
        onSave={handleConfirmSave}
        patient={currentPatient}
        vetName={vetName}
        vetLicenseNumber={vetLicenseNumber}
        prescriptionText={prepareConsultationPrescriptionText(notes, prescriptionText)}
        sintomas={sintomas.trim() || undefined}
        recomendaciones={recomendaciones.trim() || undefined}
        proximaCita={proximaCita || undefined}
      />
    </div>
  );
};
