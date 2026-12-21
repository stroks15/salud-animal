import React from 'react';
import { TutorAccountMovement, BillReceipt, PaymentMethod } from '../../domain/types';
import { formatDate } from '../../utils/dateUtils';
import { openPrivateFile } from '../../domain/services/privateStorageService';
import html2pdf from 'html2pdf.js';
import { formatearTicket } from '../../domain/services/herramientasClinicas';

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
  'cuenta-corriente': 'Cuenta corriente',
  'terminal-mercado-pago': 'Terminal Mercado Pago'
};

interface ComprobanteDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  movement: TutorAccountMovement | null;
}

export const ComprobanteDetailModal: React.FC<ComprobanteDetailModalProps> = ({
  isOpen,
  onClose,
  movement
}) => {
  if (!isOpen || !movement) return null;

  const isReceipt = movement.type === 'receipt' || (!movement.type && movement.debe > 0);
  const receipt: BillReceipt | undefined = movement.receipt;
  const payment = movement.payment;

  const handlePrint = () => { window.print(); };
  const imprimirTicket = (anchoMm: 58 | 80) => {
    const texto = formatearTicket([
      'Clínica Veterinaria Salud Animal',
      'José Bernardo Couto 226, Nezahualcóyotl',
      'Tel. 55 7958 0706 · Urgencias 24 h',
      '--------------------------------',
      `Fecha: ${formatDate(movement.date)}`,
      `Tutor: ${movement.tutorName}`,
      `Concepto: ${movement.concept}`,
      `Total: $ ${(movement.debe || movement.haber).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`,
      'Gracias por su visita',
    ], anchoMm);
    const ventana = window.open('', '_blank', `width=${anchoMm === 58 ? 260 : 340},height=520`);
    if (!ventana) { window.print(); return; }
    ventana.document.write(`<pre style="font-family:monospace;font-size:12px;width:${anchoMm}mm;margin:0;white-space:pre-wrap">${texto.replace(/</g, '&lt;')}</pre>`);
    ventana.document.close(); ventana.focus(); ventana.print();
  };

  const handleDownloadPdf = () => {
    const element = document.getElementById('comprobante-printable');
    if (!element) { window.print(); return; }
    const opt = {
      margin: [8, 8, 8, 8] as [number, number, number, number],
      filename: `Comprobante_${receipt?.receiptNumber || movement.id}.pdf`,
      image: { type: 'jpeg' as const, quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, logging: false },
      jsPDF: { unit: 'mm' as const, format: 'a4' as const, orientation: 'portrait' as const },
    };
    try { html2pdf().set(opt).from(element).save().catch(() => window.print()); }
    catch { window.print(); }
  };

  const handleDownloadVoucher = (url: string, name?: string) => {
    void openPrivateFile(url, name || `Comprobante_${movement.id}`);
  };

  const formatDocType = (docType?: string) => {
    if (!docType) return 'Comprobante';
    return docType
      .split('-')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 bg-black/40 backdrop-blur-xs animate-fade-in overflow-y-auto">
      <div 
        className="bg-surface-container-lowest rounded-3xl shadow-2xl border border-outline-variant/40 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden text-on-surface my-4 sm:my-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#1E40AF] text-white p-5 px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-white">
              <span className="material-symbols-outlined text-[22px]">
                {isReceipt ? 'receipt_long' : 'payments'}
              </span>
            </div>
            <div>
              <h2 className="text-base font-bold leading-tight">
                {isReceipt ? 'Detalle de Comprobante' : 'Detalle de Pago / Abono'}
              </h2>
              <p className="text-xs text-purple-200 font-medium">
                {isReceipt 
                  ? `${formatDocType(receipt?.documentType)} — ${receipt?.receiptNumber || movement.concept}`
                  : `Abono de Cuenta Corriente — ${movement.concept}`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/80 hover:text-white hover:bg-white/10 rounded-full p-1.5 transition-colors cursor-pointer"
            title="Cerrar modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Modal Body */}
        <div id="comprobante-printable" className="p-6 overflow-y-auto flex flex-col gap-5 text-xs bg-white">
          {/* Metadata Cards Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-surface-container-low p-4 rounded-2xl border border-outline-variant/30">
            <div>
              <span className="text-[10px] text-slate-500 font-semibold block uppercase tracking-wider">Fecha</span>
              <span className="font-semibold text-slate-900 text-xs font-mono">{formatDate(movement.date)}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-semibold block uppercase tracking-wider">Tutor / Titular</span>
              <span className="font-semibold text-slate-900 text-xs truncate block">{movement.tutorName}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-semibold block uppercase tracking-wider">Mascota</span>
              <span className="font-semibold text-slate-900 text-xs truncate block">
                {receipt?.patientName || 'No especificada'}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-semibold block uppercase tracking-wider">Medio</span>
              <span className="font-semibold text-purple-800 bg-purple-100/80 px-2 py-0.5 rounded-md text-[11px] inline-block">
                {receipt?.paymentMethod ? (PAYMENT_METHOD_LABELS[receipt.paymentMethod] || receipt.paymentMethod) : 'Cuenta Corriente'}
              </span>
            </div>
          </div>

          {/* Folio fiscal si existe */}
          {receipt?.fiscalFolio && (
            <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-2.5 rounded-xl text-xs font-medium">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-emerald-600 text-[18px]">verified</span>
                <span>Comprobante con folio fiscal</span>
              </div>
              <div className="font-mono text-[11px] text-emerald-800">
                Folio: <strong>{receipt.fiscalFolio}</strong> {receipt.fiscalFolioVigencia ? `(Vigencia: ${receipt.fiscalFolioVigencia})` : ''}
              </div>
            </div>
          )}

          {/* Folio / autorización de la terminal de Mercado Pago si existe */}
          {receipt?.terminalFolio && (
            <div className="flex items-center justify-between bg-sky-50 border border-sky-200 text-sky-900 px-4 py-2.5 rounded-xl text-xs font-medium">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-sky-600 text-[18px]">point_of_sale</span>
                <span>Terminal Mercado Pago</span>
              </div>
              <div className="font-mono text-[11px] text-sky-800">
                Folio / autorización: <strong>{receipt.terminalFolio}</strong>
              </div>
            </div>
          )}

          {/* Table of items / services (if Receipt) */}
          {isReceipt ? (
            <div className="flex flex-col gap-2">
              <h3 className="font-semibold text-slate-900 text-xs flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[#2563EB] text-[16px]">list_alt</span>
                Ítems y conceptos facturados
              </h3>

              <div className="border border-outline-variant/30 rounded-xl overflow-hidden shadow-2xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-container text-slate-700 font-semibold text-[11px] border-b border-outline-variant/20">
                      <th className="py-2.5 px-3">Concepto / Prestación</th>
                      <th className="py-2.5 px-3 text-center">Cant.</th>
                      <th className="py-2.5 px-3 text-right">P. Unitario</th>
                      <th className="py-2.5 px-3 text-center">Desc.</th>
                      <th className="py-2.5 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/15 font-medium">
                    {receipt?.items && receipt.items.length > 0 ? (
                      receipt.items.map((item, idx) => (
                        <tr key={item.id || idx} className="hover:bg-surface-container/20">
                          <td className="py-2 px-3 text-slate-900">
                            <div className="font-medium">{item.description}</div>
                            {item.type && (
                              <span className="text-[10px] text-slate-400 font-normal capitalize">
                                {item.type === 'service' ? 'Servicio Clínico' : 'Producto'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center text-slate-700 font-mono">{item.quantity}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700">
                            $ {item.unitPrice.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-slate-500">
                            {item.discountPercent > 0 ? `${item.discountPercent}%` : '-'}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold font-mono text-slate-900">
                            $ {(item.subtotal || (item.quantity * item.unitPrice * (1 - (item.discountPercent || 0) / 100))).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td className="py-2.5 px-3 text-slate-900 font-medium">
                          {movement.concept}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono">1</td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          $ {movement.debe.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-400 font-mono">-</td>
                        <td className="py-2.5 px-3 text-right font-semibold font-mono text-slate-900">
                          $ {movement.debe.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Totals Breakdown */}
              <div className="bg-surface-container-low p-3.5 rounded-xl border border-outline-variant/30 flex flex-col gap-1 mt-1">
                {receipt && (
                  <>
                    <div className="flex justify-between items-center text-slate-600">
                      <span>Subtotal bruto</span>
                      <span className="font-mono">$ {(receipt.subtotal || movement.debe).toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
                    </div>
                    {receipt.discountTotal > 0 && (
                      <div className="flex justify-between items-center text-red-600">
                        <span>Descuentos</span>
                        <span className="font-mono">-$ {receipt.discountTotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
                      </div>
                    )}
                    {receipt.taxAmount > 0 && (
                      <div className="flex justify-between items-center text-slate-600">
                        <span>IVA / Impuestos</span>
                        <span className="font-mono">$ {receipt.taxAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex justify-between items-center pt-2 border-t border-outline-variant/30 text-slate-900 font-bold text-sm">
                  <span>Total cargado a CC (Debe)</span>
                  <span className="font-mono text-red-700 text-base">
                    $ {movement.debe.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* Payment / Abono Detail */
            <div className="bg-emerald-50 border border-emerald-200/80 rounded-2xl p-5 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                <span className="material-symbols-outlined text-emerald-600">check_circle</span>
                Abono recibido y computado a favor de la cuenta corriente
              </div>
              <div className="text-xs text-emerald-800 space-y-1">
                <div><strong>Detalle:</strong> {payment?.concept || movement.concept}</div>
                <div><strong>Fecha de acreditación:</strong> {formatDate(movement.date)}</div>
                <div><strong>Titular:</strong> {movement.tutorName}</div>
              </div>
              <div className="pt-2 border-t border-emerald-200/60 flex justify-between items-center">
                <span className="font-bold text-emerald-950 text-sm">Importe abonado (Haber)</span>
                <span className="font-bold font-mono text-emerald-700 text-lg">
                  $ {movement.haber.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          )}

          {/* Attached voucher / document */}
          {receipt?.voucherUrl && (
            <div className="flex items-center justify-between p-3 bg-purple-50 border border-purple-200 rounded-xl">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[#1E40AF]">attach_file</span>
                <span className="font-medium text-slate-800 text-xs truncate max-w-xs">
                  {receipt.voucherName || 'Comprobante adjunto'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleDownloadVoucher(receipt.voucherUrl!, receipt.voucherName)}
                className="bg-[#1E40AF] hover:bg-[#4A2F66] text-white px-3 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">download</span>
                Descargar
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-surface-container-low p-4 px-6 border-t border-outline-variant/30 flex justify-between items-center shrink-0">
          <button
            type="button"
            onClick={handlePrint}
            className="text-slate-700 hover:text-slate-900 hover:bg-surface-container font-semibold px-3 py-2 rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-outline-variant/30"
          >
            <span className="material-symbols-outlined text-[16px]">print</span>
            Imprimir
          </button>
          <button type="button" onClick={() => imprimirTicket(58)} className="text-slate-700 font-semibold px-3 py-2 rounded-xl text-xs border border-outline-variant/30">Ticket 58 mm</button>
          <button type="button" onClick={() => imprimirTicket(80)} className="text-slate-700 font-semibold px-3 py-2 rounded-xl text-xs border border-outline-variant/30">Ticket 80 mm</button>
          <button type="button" onClick={handleDownloadPdf} className="text-slate-700 hover:text-slate-900 hover:bg-surface-container font-semibold px-3 py-2 rounded-xl text-xs flex items-center gap-1.5 border border-outline-variant/30">
            <span className="material-symbols-outlined text-[16px]">picture_as_pdf</span>
            Descargar PDF
          </button>

          <button
            type="button"
            onClick={onClose}
            className="bg-[#1E40AF] hover:bg-[#4A2F66] text-white font-semibold px-5 py-2 rounded-xl text-xs transition-colors cursor-pointer shadow-sm"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
