import React, { useEffect, useRef, useState } from 'react';
import html2pdf from 'html2pdf.js';
import { Patient } from '../../domain/types';
import { formatDate } from '../../utils/dateUtils';
import { CLINICA_POS } from '../../domain/posTypes';

interface PrescriptionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave?: () => void;
  patient: Patient;
  vetName: string;
  vetLicenseNumber?: string;
  prescriptionText: string;
  dateStr?: string;
  autoPrint?: boolean;
  /** Síntomas observados (se auto-llenan desde la consulta). */
  sintomas?: string;
  /** Recomendaciones al tutor (se auto-llenan desde la consulta). */
  recomendaciones?: string;
  /** Próxima cita real vinculada a la consulta (migración 0005). */
  proximaCita?: { date: string; time: string; reason: string };
}

export const PrescriptionModal: React.FC<PrescriptionModalProps> = ({
  isOpen,
  onClose,
  onSave,
  patient,
  vetName,
  vetLicenseNumber = '',
  prescriptionText,
  dateStr,
  autoPrint = false,
  sintomas,
  recomendaciones,
  proximaCita
}) => {
  const autoPrintDone = useRef(false);
  const generandoPdfRef = useRef(false);
  const [generandoPdf, setGenerandoPdf] = useState(false);
  const [errorPdf, setErrorPdf] = useState(false);
  useEffect(() => {
    if (isOpen && autoPrint && !autoPrintDone.current) {
      autoPrintDone.current = true;
      const timer = setTimeout(() => handleDownloadPDF(), 350);
      return () => clearTimeout(timer);
    }
    if (!isOpen) {
      autoPrintDone.current = false;
      setErrorPdf(false);
    }
  }, [isOpen, autoPrint]);

  if (!isOpen) return null;

  const dateFormatted = dateStr ? formatDate(dateStr) : formatDate(new Date());

  // Enlace de WhatsApp: la clínica es de México, así que a un número
  // local de 10 dígitos se le antepone 52 (antes se anteponía 549, de
  // Argentina, y el enlace apuntaba a otro país). Un número que ya trae
  // 521 + 10 dígitos se normaliza a 52 + 10 dígitos.
  const rawPhone = (patient.ownerPhone || '').replace(/\D/g, '');
  const cleanPhone = rawPhone.length === 10
    ? `52${rawPhone}`
    : rawPhone.length === 13 && rawPhone.startsWith('521')
      ? `52${rawPhone.slice(3)}`
      : rawPhone;
  
  const whatsappMessage = `*Receta médica veterinaria — Clínica Veterinaria Salud Animal*\n\n` +
    `*Paciente:* ${patient.name} (${patient.species} - ${patient.breed})\n` +
    `*Tutor:* ${patient.ownerName}\n` +
    `*Fecha:* ${dateFormatted}\n` +
    `*Veterinario asignado:* ${vetName} (${vetLicenseNumber || 'Sin cédula registrada'})\n\n` +
    (sintomas ? `*Síntomas:*\n${sintomas}\n\n` : '') +
    `*RP / Indicaciones médicas:*\n` +
    `${prescriptionText}\n\n` +
    (recomendaciones ? `*Recomendaciones:*\n${recomendaciones}\n\n` : '') +
    (proximaCita ? `*Próxima cita:* ${proximaCita.date} a las ${proximaCita.time} (${proximaCita.reason})\n\n` : '') +
    `_Clínica Veterinaria Salud Animal — Consulta y tratamiento_`;

  const whatsappUrl = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(whatsappMessage)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(whatsappMessage)}`;

  const handleDownloadPDF = () => {
    // Sin duplicar: si ya se está generando, el segundo toque no hace nada.
    // Reintentar tras un error solo regenera el PDF; nunca vuelve a
    // guardar la consulta ni la receta.
    if (generandoPdfRef.current) return;
    const element = document.getElementById('prescription-printable-card');
    if (!element) {
      setErrorPdf(true);
      return;
    }
    generandoPdfRef.current = true;
    setGenerandoPdf(true);
    setErrorPdf(false);

    const actionsBar = element.querySelector('.print\\:hidden') as HTMLElement | null;
    if (actionsBar) actionsBar.style.display = 'none';

    const cleanPatientName = (patient.name || 'Paciente').replace(/\s+/g, '_');
    // Formato de la receta oficial (PDF de Edgar): media carta apaisada
    // (8,5 × 5,5 in = 215,9 × 139,7 mm).
    const opt = {
      margin: [8, 8, 8, 8] as [number, number, number, number],
      filename: `Receta_${cleanPatientName}.pdf`,
      image: { type: 'jpeg' as const, quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, logging: false },
      jsPDF: { unit: 'mm' as const, format: [215.9, 139.7] as [number, number], orientation: 'landscape' as const },
      pagebreak: { mode: ['css', 'legacy'] }
    };

    const terminar = (ok: boolean) => {
      generandoPdfRef.current = false;
      setGenerandoPdf(false);
      if (actionsBar) actionsBar.style.display = 'flex';
      if (!ok) setErrorPdf(true);
    };
    try {
      html2pdf().set(opt).from(element).save()
        .then(() => terminar(true))
        .catch(() => terminar(false));
    } catch {
      terminar(false);
    }
  };

  // El nombre y la cédula del pie son los del veterinario que atendió,
  // nunca un pie fijo. La referencia del PDF oficial (MVZ. Efrén Chávez,
  // cédula 1566897) solo se usa cuando el veterinario no tiene cédula
  // registrada en su perfil de trabajador (migración 0005).
  const vetNombrePie = vetName;
  const vetCedulaPie = vetLicenseNumber || CLINICA_POS.veterinarioReferencia.cedula;
  const vetCedulaNota = vetLicenseNumber
    ? ''
    : ' (cédula de referencia del PDF oficial; registrar la del veterinario en su perfil)';

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto print:bg-white print:p-8 print:static print:block print:inset-auto print:backdrop-blur-none">
      <div className="relative bg-white rounded-2xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl flex flex-col gap-6 border border-slate-200 my-4 sm:my-auto text-slate-900 font-body-md print:shadow-none print:border-none print:w-full print:max-w-none print:p-0 print:m-0">
        
        {/* Botón Cerrar (X) Arriba a la Derecha */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 hover:bg-slate-100 p-1.5 rounded-full transition-colors cursor-pointer print:hidden"
          title="Cerrar ventana"
        >
          <span className="material-symbols-outlined text-[20px]">close</span>
        </button>

        {/* Tarjeta imprimible de Receta Médica */}
        <div id="prescription-printable-card" className="flex flex-col gap-6 bg-white p-2 rounded-xl">
          {/* Banda azul de la receta oficial (media carta apaisada) */}
          <div className="bg-[#1E40AF] text-white rounded-t-2xl px-5 py-3 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-white text-[#1E40AF] flex items-center justify-center leading-none shrink-0">
              <span className="material-symbols-outlined text-[24px] leading-none block text-center">local_hospital</span>
            </div>
            <div className="flex flex-col justify-center">
              <h2 className="font-display-lg text-lg font-bold leading-snug">
                CLÍNICA VETERINARIA "SALUD ANIMAL" 24 HRS
              </h2>
              <p className="text-[11px] text-blue-100 font-medium leading-none mt-0.5">
                Atención clínica, cirugía y fármacos
              </p>
            </div>
            <div className="ml-auto flex items-center shrink-0">
              <span className="inline-flex items-center justify-center px-4 py-1.5 bg-white text-[#1E40AF] rounded-full text-xs font-bold leading-none">
                RECETA · {dateFormatted}
              </span>
            </div>
          </div>

          {/* Ficha Resumen Paciente & Veterinario */}
          <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 text-sm">
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-medium text-slate-500">Datos de la mascota</span>
              <span className="font-semibold text-base text-slate-900">{patient.name}</span>
              <span className="text-xs text-slate-700 font-medium">{patient.species} • {patient.breed} ({patient.sex})</span>
              <span className="text-xs text-slate-700 font-medium">Peso: <strong>{patient.weightKg || '--'} kg</strong></span>
            </div>

            <div className="flex flex-col gap-1 text-right">
              <span className="text-[10px] font-medium text-slate-500">Tutor & profesional</span>
              <span className="text-xs text-slate-900">Tutor: <strong className="font-semibold">{patient.ownerName}</strong></span>
              <span className="text-xs text-slate-700 font-medium">Tel: {patient.ownerPhone || 'Sin teléfono'}</span>
              <span className="text-xs text-[#1E40AF] font-semibold mt-1">Vet: {vetName} ({vetLicenseNumber || 'Sin cédula registrada'})</span>
            </div>
          </div>

          {/* Síntomas (auto-llenados desde la consulta) */}
          {sintomas && (
            <div className="flex flex-col gap-2 bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
                <span className="font-display-lg text-base font-bold text-[#1E40AF]">Síntomas</span>
              </div>
              <div className="text-sm text-slate-900 font-medium leading-relaxed whitespace-pre-line">
                {sintomas}
              </div>
            </div>
          )}

          {/* Indicaciones Médicas */}
          <div className="flex flex-col gap-2 min-h-[180px] bg-purple-50/30 p-6 rounded-2xl border border-purple-200/80">
            <div className="flex items-center gap-2 border-b border-purple-200 pb-2">
              <span className="font-display-lg text-2xl font-bold text-[#1E40AF]">RP /</span>
              <span className="text-xs font-semibold text-slate-600">Indicaciones médicas y posología</span>
            </div>
            <div className="text-base text-slate-900 font-medium leading-relaxed whitespace-pre-line pt-2">
              {prescriptionText}
            </div>
          </div>

          {/* Recomendaciones (auto-llenadas desde la consulta) */}
          {recomendaciones && (
            <div className="flex flex-col gap-2 bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
                <span className="font-display-lg text-base font-bold text-[#1E40AF]">Recomendaciones</span>
              </div>
              <div className="text-sm text-slate-900 font-medium leading-relaxed whitespace-pre-line">
                {recomendaciones}
              </div>
            </div>
          )}

          {/* Próxima cita real vinculada a la consulta */}
          {proximaCita && (
            <div className="flex flex-col gap-1 bg-blue-50 p-4 rounded-2xl border border-blue-200">
              <span className="font-display-lg text-base font-bold text-[#1E40AF]">Próxima cita</span>
              <span className="text-sm text-slate-900 font-medium">
                {proximaCita.date} a las {proximaCita.time} — {proximaCita.reason}
              </span>
            </div>
          )}

          {/* Pie de Receta: Sello & Firma del Veterinario */}
          <div className="flex items-end justify-between pt-4 border-t border-slate-200">
            <div className="text-xs text-slate-500 font-medium">
              <p>Documento de prescripción veterinaria generado por Clínica Veterinaria Salud Animal.</p>
              <p>Válido para dispensación en farmacia veterinaria.</p>
            </div>

            <div className="flex flex-col items-center justify-center min-w-[200px] border-t-2 border-slate-400 pt-1 text-center">
              <span className="font-semibold text-sm text-slate-900">{vetNombrePie}</span>
              <span className="text-xs text-slate-600 font-medium">{vetCedulaPie}{vetCedulaNota}</span>
              <span className="text-[10px] text-slate-400 font-medium mt-0.5">Firma y sello profesional</span>
            </div>
          </div>

          {/* Pie azul de la receta oficial */}
          <div className="bg-[#1E40AF] text-white rounded-b-2xl px-5 py-2.5 flex items-center justify-between text-[11px] font-medium">
            <span>Tel. {CLINICA_POS.telefono}</span>
            <span>{CLINICA_POS.direccion}</span>
            <span>Cédula {vetCedulaPie} · {vetNombrePie}</span>
          </div>
        </div>

        {errorPdf && (
          <div role="alert" className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-xs font-medium print:hidden">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">error</span>
            <span>
              No se pudo generar el PDF de la receta. La consulta y la receta
              no se pierden: toca «Descargar PDF» para reintentarlo, sin
              volver a guardar.
            </span>
          </div>
        )}

        {/* Acciones de Modal (Ocultas en Impresión) */}
        <div className="flex items-center justify-end gap-3 pt-2 print:hidden">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-[#25D366] hover:bg-[#1EBE5D] text-white px-5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 shadow-sm transition-all cursor-pointer text-decoration-none"
          >
            <span className="material-symbols-outlined text-[18px]">chat</span>
            <span>Enviar por WhatsApp</span>
          </a>

          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={generandoPdf}
            className="bg-[#2563EB] hover:bg-[#8666A6] text-white px-5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            <span className="material-symbols-outlined text-[18px]">download</span>
            <span>{generandoPdf ? 'Generando PDF…' : 'Descargar PDF'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onSave) {
                onSave();
              } else {
                onClose();
              }
            }}
            className="bg-[#1E40AF] hover:bg-[#4A2F66] text-white px-5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">save</span>
            <span>Guardar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
