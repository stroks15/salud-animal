import React, { useState, useEffect } from 'react';
import html2pdf from 'html2pdf.js';
import { Patient, BillReceipt, DocumentType, PaymentMethod, BillItem, Product, ServiceCatalogItem } from '../../domain/types';
import { AppNotificationModal } from '../Common/AppNotificationModal';
import { SearchablePatientSelect } from '../Common/SearchablePatientSelect';
import { formatPriceInputDisplay, parsePriceInput } from '../../domain/services/billingService';
import { formatDate } from '../../utils/dateUtils';
import { CajaView } from './CajaView';
import { ConceptosPreciosView } from './ConceptosPreciosView';
import { ReporteTrabajadoresView } from './ReporteTrabajadoresView';

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
  'cuenta-corriente': 'Cuenta corriente',
  'terminal-mercado-pago': 'Terminal Mercado Pago'
};

interface CobrosViewProps {
  patients: Patient[];
  selectedPatient: Patient;
  receipts: BillReceipt[];
  activeSubmodule?: string;
  initialItems?: BillItem[];
  products?: Product[];
  servicesCatalog?: ServiceCatalogItem[];
  onCheckout: (data: {
    documentType: DocumentType;
    paymentMethod: PaymentMethod;
    terminalFolio?: string;
    emitFactura: boolean;
    applyTax?: boolean;
    taxRate?: number;
    items: BillItem[];
    patientId: string;
    voucherName?: string;
    voucherUrl?: string;
    posNumber?: string;
    customInvoiceNumber?: string;
  }) => void;
  onNavigateToHistorial?: () => void;
  /** Conceptos y precios sincronizó un servicio del catálogo (estado de App). */
  onServicioCatalogoSincronizado?: (item: ServiceCatalogItem) => void;
  /** Conceptos y precios sincronizó un producto (estado de App). */
  onProductoSincronizado?: (producto: Product) => void;
}

export const CobrosView: React.FC<CobrosViewProps> = ({
  patients,
  selectedPatient,
  receipts,
  activeSubmodule = 'nueva-facturacion',
  initialItems,
  products = [],
  servicesCatalog = [],
  onCheckout,
  onNavigateToHistorial,
  onServicioCatalogoSincronizado,
  onProductoSincronizado
}) => {
  const [targetPatientId, setTargetPatientId] = useState<string>(selectedPatient.id);
  const currentPatient = patients.find(p => p.id === targetPatientId) || selectedPatient;

  // Sync selected patient if changed externally (e.g. from calendar navigation)
  useEffect(() => {
    setTargetPatientId(selectedPatient.id);
  }, [selectedPatient.id]);

  // Bill items state: starts empty unless initialItems were passed from calendar
  const [items, setItems] = useState<BillItem[]>(initialItems || []);

  useEffect(() => {
    if (initialItems) {
      setItems(initialItems);
    }
  }, [initialItems]);

  // Settings state: Default a Factura
  const [documentType, setDocumentType] = useState<DocumentType>('factura');
  const [posNumber, setPosNumber] = useState<string>('0001');
  const [customInvoiceNumber, setCustomInvoiceNumber] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [terminalFolio, setTerminalFolio] = useState<string>('');
  const [emitFactura, setEmitFactura] = useState(false);
  const [applyTax, setApplyTax] = useState(false);
  const [taxPercent, setTaxPercent] = useState(16);
  const [voucherName, setVoucherName] = useState<string>('');
  const [voucherUrl, setVoucherUrl] = useState<string>('');

  // Modal Add Item state with Catalog Selection
  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [itemType, setItemType] = useState<'servicio' | 'producto'>('servicio');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('');
  const [selectedCatalogItemId, setSelectedCatalogItemId] = useState<string>('');
  const [newItemDesc, setNewItemDesc] = useState('');
  const [newItemCat, setNewItemCat] = useState('');
  const [newItemPrice, setNewItemPrice] = useState<number>(0);

  // Math Calculations
  const rawSubtotal = items.reduce((acc, item) => acc + (item.unitPrice * item.quantity), 0);
  const totalDiscounts = items.reduce((acc, item) => {
    const itemSub = item.unitPrice * item.quantity;
    return acc + (itemSub * (item.discountPercent / 100));
  }, 0);

  const subtotalAfterDiscount = rawSubtotal - totalDiscounts;
  const taxAmount = applyTax ? subtotalAfterDiscount * (taxPercent / 100) : 0;
  const totalAmount = subtotalAfterDiscount + taxAmount;

  const handleUpdateQuantity = (id: string, delta: number) => {
    setItems(prev => prev.map(item => {
      if (item.id === id) {
        const newQty = Math.max(1, item.quantity + delta);
        return { ...item, quantity: newQty };
      }
      return item;
    }));
  };

  const handleUpdatePrice = (id: string, priceStr: string) => {
    const price = Math.max(0, Number(priceStr) || 0);
    setItems(prev => prev.map(item => {
      if (item.id === id) {
        return { ...item, unitPrice: price };
      }
      return item;
    }));
  };

  const handleUpdateDiscount = (id: string, percentStr: string) => {
    const percent = Math.min(100, Math.max(0, Number(percentStr) || 0));
    setItems(prev => prev.map(item => {
      if (item.id === id) {
        return { ...item, discountPercent: percent };
      }
      return item;
    }));
  };

  const handleDeleteItem = (id: string) => {
    setItems(prev => prev.filter(item => item.id !== id));
  };

  // Dynamic Categories from Catalogs
  const availableServiceCategories = Array.from(new Set(servicesCatalog.map(s => s.category)));
  const availableProductCategories = Array.from(new Set(products.map(p => p.category)));

  // Available Items in selected type and category
  const availableCatalogItems = itemType === 'servicio'
    ? servicesCatalog.filter(s => s.isActive && (!selectedCategoryFilter || s.category === selectedCategoryFilter))
    : products.filter(p => !selectedCategoryFilter || p.category === selectedCategoryFilter);

  const handleSelectCatalogItem = (itemId: string) => {
    setSelectedCatalogItemId(itemId);
    if (itemType === 'servicio') {
      const s = servicesCatalog.find(item => item.id === itemId);
      if (s) {
        setNewItemDesc(s.name);
        setNewItemCat(`Servicio (${s.category})`);
        setNewItemPrice(s.price);
      }
    } else {
      const p = products.find(item => item.id === itemId);
      if (p) {
        setNewItemDesc(p.name);
        setNewItemCat(`Producto (${p.category})`);
        setNewItemPrice(p.price);
      }
    }
  };

  const handleAddItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemDesc.trim()) return;

    const newItem: BillItem = {
      id: Date.now().toString(),
      description: newItemDesc.trim(),
      category: newItemCat || (itemType === 'servicio' ? 'Servicio General' : 'Producto General'),
      quantity: 1,
      unitPrice: Number(newItemPrice),
      discountPercent: 0
    };

    setItems(prev => [...prev, newItem]);
    setNewItemDesc('');
    setSelectedCatalogItemId('');
    setShowAddItemModal(false);
  };

  const [notifModal, setNotifModal] = useState<{ isOpen: boolean; message: string }>({ isOpen: false, message: '' });

  const handleConfirmCheckout = () => {
    if (items.length === 0) {
      setNotifModal({
        isOpen: true,
        message: 'Debe agregar al menos un concepto para emitir el cobro.'
      });
      return;
    }

    onCheckout({
      documentType,
      paymentMethod,
      terminalFolio: paymentMethod === 'terminal-mercado-pago' && terminalFolio.trim() ? terminalFolio.trim() : undefined,
      emitFactura,
      applyTax,
      taxRate: taxPercent,
      items,
      patientId: currentPatient.id,
      voucherName: voucherName || undefined,
      voucherUrl: voucherUrl || undefined,
      posNumber: posNumber || '0001',
      customInvoiceNumber: customInvoiceNumber || undefined
    });

    setItems([]);
    setTerminalFolio('');
    setVoucherName('');
    setVoucherUrl('');
    setPosNumber('0001');
    setCustomInvoiceNumber('');
    if (onNavigateToHistorial) {
      onNavigateToHistorial();
    }
  };

  // POS y control antifraude (Prompt Maestro, migración 0005): caja y
  // turnos, y reporte de trabajadores (solo Administrador).
  if (activeSubmodule === 'caja-pos') {
    return (
      <CajaView
        patients={patients}
        servicesCatalog={servicesCatalog}
        products={products}
      />
    );
  }

  if (activeSubmodule === 'conceptos-precios') {
    return (
      <ConceptosPreciosView
        onServicioCatalogoSincronizado={onServicioCatalogoSincronizado}
        onProductoSincronizado={onProductoSincronizado}
      />
    );
  }

  if (activeSubmodule === 'reporte-trabajadores') {
    return <ReporteTrabajadoresView />;
  }

  if (activeSubmodule === 'historial-cobros') {
    return (
      <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
              {activeSubmodule === 'historial-cobros' ? 'Cobros — Historial de Facturación y Recibos' : 'Cobros — Punto de Venta y Facturación'}
            </h1>
            <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
              {activeSubmodule === 'historial-cobros'
                ? 'Consulta de comprobantes emitidos, facturas, recibos y tickets de cobranza'
                : 'Emisión de recibos oficiales, liquidación de turnos médicos y venta en mostrador'}
            </p>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 lg:flex-1 lg:overflow-hidden">
          <div className="w-full overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left font-body-md text-xs whitespace-nowrap border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 text-[11px]">
                  <th className="p-sm px-md">Comprobante Nº</th>
                  <th className="p-sm px-md">Fecha</th>
                  <th className="p-sm px-md">Tutor / Paciente</th>
                  <th className="p-sm px-md">Tipo doc</th>
                  <th className="p-sm px-md">Medio pago</th>
                  <th className="p-sm px-md text-right">Total</th>
                  <th className="p-sm px-md text-center">Comprobante</th>
                </tr>
              </thead>
              <tbody className="text-slate-800">
                {receipts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-xl text-center text-slate-500 text-xs font-medium">
                      <div className="flex flex-col items-center justify-center gap-2 py-6">
                        <span className="material-symbols-outlined text-slate-400 text-[32px]">receipt_long</span>
                        <span className="font-semibold text-slate-700">No hay cobros registrados en el historial.</span>
                        <span className="text-slate-500 text-[11px]">Los comprobantes emitidos desde "Nueva facturación" aparecerán listados aquí.</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  receipts.map((rec) => (
                    <tr key={rec.id} className="border-b border-slate-200 hover:bg-slate-50 transition-colors">
                      <td className="p-sm px-md font-medium text-slate-900">{rec.receiptNumber}</td>
                      <td className="p-sm px-md text-slate-700">{formatDate(rec.date)}</td>
                      <td className="p-sm px-md font-medium text-slate-900">
                        <div className="flex flex-col">
                          <span className="font-semibold text-slate-900">{rec.ownerName || 'Sin tutor'}</span>
                          {rec.patientName && (
                            <span className="text-slate-500 font-normal text-[11px]">
                              Mascota: {rec.patientName}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-sm px-md font-semibold text-[#1E40AF]">{rec.documentType}</td>
                      <td className="p-sm px-md text-slate-800">{PAYMENT_METHOD_LABELS[rec.paymentMethod] || rec.paymentMethod}</td>
                      <td className="p-sm px-md text-right font-semibold text-slate-900">$ {rec.totalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</td>
                      <td className="p-sm px-md text-center">
                        {rec.voucherUrl ? (
                          <a
                            href={rec.voucherUrl}
                            download={rec.voucherName || `Factura_${rec.receiptNumber || rec.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              if (rec.voucherUrl?.startsWith('data:')) {
                                e.preventDefault();
                                const link = document.createElement('a');
                                link.href = rec.voucherUrl;
                                link.download = rec.voucherName || `Factura_${rec.receiptNumber || rec.id}`;
                                document.body.appendChild(link);
                                link.click();
                                document.body.removeChild(link);
                              }
                            }}
                            className="bg-purple-50 hover:bg-purple-100 text-[#1E40AF] border border-purple-200 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 cursor-pointer text-decoration-none shadow-2xs"
                            title={`Descargar comprobante adjunto: ${rec.voucherName || 'Factura'}`}
                          >
                            <span className="material-symbols-outlined text-[15px]">description</span>
                            <span className="max-w-[140px] truncate">{rec.voucherName || 'Factura'}</span>
                          </a>
                        ) : (
                          <span className="text-slate-400 text-[11px] font-normal italic">Sin adjunto</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0 lg:overflow-hidden">
      {/* Top Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-sm shrink-0 mb-md">
        <div>
          <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">Cobros — Nueva facturación</h1>
          <p className="font-body-md text-xs text-slate-600 font-medium mt-0.5">
            Paciente seleccionado: <strong className="text-slate-900 font-semibold">{currentPatient.name}</strong> ({currentPatient.species}, {currentPatient.breed} • Dueño: {currentPatient.ownerName})
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-sm">
          {/* Patient Selector */}
          <SearchablePatientSelect
            patients={patients}
            selectedPatientId={targetPatientId}
            onSelectPatient={setTargetPatientId}
            labelPrefix="Cambiar paciente:"
            variant="short"
          />

          {onNavigateToHistorial && (
            <button
              onClick={onNavigateToHistorial}
              className="px-4 py-2 rounded-xl bg-purple-50 text-[#1E40AF] border border-purple-200 hover:bg-purple-100 transition-colors font-label-md text-xs flex items-center gap-1.5 font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">history</span>
              <span>Historial</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Grid: POS Left + Summary Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md lg:flex-1 lg:overflow-hidden">
        {/* Left Section: Bill Items (8 Cols) */}
        <div className="lg:col-span-8 flex flex-col gap-md lg:h-full lg:overflow-hidden">
          <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col lg:flex-1 lg:overflow-hidden">
            {/* Header row */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-sm mb-sm shrink-0">
              <h2 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs">
                <span className="material-symbols-outlined text-[#2563EB] text-[18px]">receipt_long</span>
                Conceptos a facturar
              </h2>

              <button
                type="button"
                onClick={() => setShowAddItemModal(true)}
                className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2 rounded-xl font-label-md text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                <span>Agregar ítem</span>
              </button>
            </div>

            {/* Table Container */}
            <div className="lg:flex-1 lg:overflow-y-auto relative z-10">
              <table className="w-full text-left font-body-md text-xs">
                <thead className="bg-slate-50 text-slate-700 font-semibold sticky top-0 border-b border-slate-200 text-[11px]">
                  <tr>
                    <th className="p-sm px-md">Descripción</th>
                    <th className="p-sm px-md text-center w-24">Cant.</th>
                    <th className="p-sm px-md text-right w-32">Precio unit.</th>
                    <th className="p-sm px-md text-center w-24">Desc. %</th>
                    <th className="p-sm px-md text-right w-32">Subtotal</th>
                    <th className="p-sm px-md text-center w-12"></th>
                  </tr>
                </thead>
                <tbody className="text-slate-800">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-xl text-center text-slate-500 text-xs font-medium">
                        No hay conceptos agregados a la factura. Utilice el botón "Agregar ítem" para añadir servicios o productos.
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => {
                      const itemSub = item.unitPrice * item.quantity;
                      const itemSubAfterDesc = itemSub * (1 - item.discountPercent / 100);

                      return (
                        <tr key={item.id} className="border-b border-slate-200 hover:bg-slate-50 transition-colors group">
                          <td className="p-sm px-md">
                            <div className="flex flex-col">
                              <span className="font-semibold text-slate-900 text-xs">{item.description}</span>
                              <span className="text-slate-500 text-[11px] font-medium">{item.category}</span>
                            </div>
                          </td>
                          <td className="p-sm px-md text-center">
                            <div className="flex items-center justify-center gap-xs">
                              <button
                                onClick={() => handleUpdateQuantity(item.id, -1)}
                                className="w-5 h-5 rounded bg-slate-100 text-slate-700 flex items-center justify-center hover:bg-purple-100 transition-colors cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[12px]">remove</span>
                              </button>
                              <span className="w-6 text-center font-semibold text-xs text-slate-900">{item.quantity}</span>
                              <button
                                onClick={() => handleUpdateQuantity(item.id, 1)}
                                className="w-5 h-5 rounded bg-slate-100 text-slate-700 flex items-center justify-center hover:bg-purple-100 transition-colors cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[12px]">add</span>
                              </button>
                            </div>
                          </td>
                          <td className="p-sm px-md text-right font-normal text-slate-800 text-xs">
                            <div className="flex items-center justify-end gap-1">
                              <span className="text-slate-400 font-semibold text-xs">$</span>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step={100}
                                value={item.unitPrice}
                                onChange={(e) => handleUpdatePrice(item.id, e.target.value)}
                                onFocus={(e) => e.target.select()}
                                className="w-24 text-right bg-white border border-slate-300 rounded py-1 px-2 text-slate-900 font-semibold text-base sm:text-xs focus:ring-2 focus:ring-[#2563EB] outline-none shadow-xs"
                              />
                            </div>
                          </td>
                          <td className="p-sm px-md text-center">
                            <input
                              type="number"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              min={0}
                              max={100}
                              value={item.discountPercent}
                              onChange={(e) => handleUpdateDiscount(item.id, e.target.value)}
                              onFocus={(e) => e.target.select()}
                              className="w-12 text-center bg-white border border-slate-300 rounded py-1 text-slate-900 font-semibold text-base sm:text-xs focus:ring-2 focus:ring-[#2563EB] outline-none"
                            />
                          </td>
                          <td className="p-sm px-md text-right font-semibold text-slate-900 text-xs">
                            $ {itemSubAfterDesc.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="p-sm px-md text-center">
                            <button
                              onClick={() => handleDeleteItem(item.id)}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-red-600 transition-colors p-2 rounded-xl hover:bg-red-50 cursor-pointer"
                              title="Eliminar concepto"
                              aria-label={`Eliminar ${item.description}`}
                            >
                              <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Section: Summary & Payment Settings (4 Cols) */}
        <div className="lg:col-span-4 flex flex-col gap-md lg:h-full lg:overflow-y-auto">
          {/* Summary Card */}
          <div className="bg-[#2563EB] text-white rounded-2xl p-md shadow-md relative overflow-hidden shrink-0">
            <h3 className="font-label-md text-purple-100 text-xs mb-xs font-semibold">
              Resumen de cuenta
            </h3>
            <div className="space-y-xs text-xs relative z-10">
              <div className="flex justify-between items-center">
                <span className="text-purple-100">Subtotal bruto</span>
                <span className="font-medium">$ {rawSubtotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between items-center text-purple-200">
                <span>Descuentos aplicados</span>
                <span>-$ {totalDiscounts.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between items-center pb-xs border-b border-purple-300/40">
                <span className="text-purple-100">
                  Impuestos {applyTax ? `(IVA ${taxPercent}%)` : '(Sin IVA)'}
                </span>
                <span className="font-medium">$ {taxAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between items-end pt-xs">
                <span className="font-headline-sm text-sm font-semibold">Total a cobrar</span>
                <span className="font-display-lg text-2xl font-semibold text-white">
                  $ {totalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* Configuración de Cobro Card */}
          <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex-1 flex flex-col justify-between text-xs">
            <div className="flex flex-col gap-md">
              <h3 className="font-headline-sm text-sm font-semibold text-slate-900 flex items-center gap-xs border-b border-slate-200 pb-xs">
                <span className="material-symbols-outlined text-[#2563EB] text-[18px]">settings_suggest</span>
                Configuración de cobro
              </h3>

              {/* Document Type */}
              <div className="flex flex-col gap-xs">
                <label className="font-label-md text-slate-700 text-[11px] font-medium">
                  Tipo de comprobante
                </label>
                <select
                  value={documentType}
                  onChange={(e) => {
                    const newDoc = e.target.value as DocumentType;
                    setDocumentType(newDoc);
                    if (newDoc !== 'factura') {
                      setApplyTax(false);
                    } else {
                      setApplyTax(true);
                    }
                  }}
                  className="w-full bg-white border border-slate-300 rounded-xl py-2 px-md text-slate-900 font-semibold text-base sm:text-xs outline-none focus:ring-2 focus:ring-[#2563EB] cursor-pointer"
                >
                  <option value="factura">Factura (con IVA)</option>
                  <option value="recibo">Recibo</option>
                  <option value="ticket">Ticket</option>
                  
                </select>
              </div>

              {/* Punto de venta y Número de factura */}
              <div className="grid grid-cols-2 gap-xs">
                <div className="flex flex-col gap-xs">
                  <label className="font-label-md text-slate-700 text-[11px] font-medium">
                    Punto de venta
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={posNumber}
                    onChange={(e) => setPosNumber(e.target.value)}
                    placeholder=""
                    className="w-full bg-white border border-slate-300 rounded-xl py-2 px-md text-slate-900 font-semibold text-base sm:text-xs outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>

                <div className="flex flex-col gap-xs">
                  <label className="font-label-md text-slate-700 text-[11px] font-medium">
                    Número de factura
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={customInvoiceNumber}
                    onChange={(e) => setCustomInvoiceNumber(e.target.value)}
                    placeholder=""
                    className="w-full bg-white border border-slate-300 rounded-xl py-2 px-md text-slate-900 font-semibold text-base sm:text-xs outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              </div>

              {/* Payment Method */}
              <div className="flex flex-col gap-xs">
                <label className="font-label-md text-slate-700 text-[11px] font-medium">
                  Método de pago
                </label>
                <div className="grid grid-cols-2 gap-xs">
                  <label className="cursor-pointer">
                    <input
                      type="radio"
                      name="payment_method"
                      value="efectivo"
                      checked={paymentMethod === 'efectivo'}
                      onChange={() => setPaymentMethod('efectivo')}
                      className="peer sr-only"
                    />
                    <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-50 border-2 border-slate-200 peer-checked:border-[#2563EB] peer-checked:bg-purple-50 peer-checked:text-[#1E40AF] transition-all">
                      <span className="material-symbols-outlined text-[20px] mb-0.5">payments</span>
                      <span className="font-label-md text-[10px] font-medium">Efectivo</span>
                    </div>
                  </label>

                  <label className="cursor-pointer">
                    <input
                      type="radio"
                      name="payment_method"
                      value="tarjeta"
                      checked={paymentMethod === 'tarjeta'}
                      onChange={() => setPaymentMethod('tarjeta')}
                      className="peer sr-only"
                    />
                    <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-50 border-2 border-slate-200 peer-checked:border-[#2563EB] peer-checked:bg-purple-50 peer-checked:text-[#1E40AF] transition-all">
                      <span className="material-symbols-outlined text-[20px] mb-0.5">credit_card</span>
                      <span className="font-label-md text-[10px] font-medium">Tarjeta</span>
                    </div>
                  </label>

                  <label className="cursor-pointer">
                    <input
                      type="radio"
                      name="payment_method"
                      value="transferencia"
                      checked={paymentMethod === 'transferencia'}
                      onChange={() => setPaymentMethod('transferencia')}
                      className="peer sr-only"
                    />
                    <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-50 border-2 border-slate-200 peer-checked:border-[#2563EB] peer-checked:bg-purple-50 peer-checked:text-[#1E40AF] transition-all">
                      <span className="material-symbols-outlined text-[20px] mb-0.5">account_balance</span>
                      <span className="font-label-md text-[10px] font-medium">Transferencia</span>
                    </div>
                  </label>

                  <label className="cursor-pointer">
                    <input
                      type="radio"
                      name="payment_method"
                      value="cuenta-corriente"
                      checked={paymentMethod === 'cuenta-corriente'}
                      onChange={() => setPaymentMethod('cuenta-corriente')}
                      className="peer sr-only"
                    />
                    <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-[#FAF5FF] border-2 border-purple-200 peer-checked:border-[#1E40AF] peer-checked:bg-[#1E40AF] peer-checked:text-white transition-all text-[#1E40AF]">
                      <span className="material-symbols-outlined text-[20px] mb-0.5">account_balance_wallet</span>
                      <span className="font-label-md text-[10px] font-medium text-center leading-tight">Cuenta Corriente</span>
                    </div>
                  </label>

                  <label className="cursor-pointer">
                    <input
                      type="radio"
                      name="payment_method"
                      value="terminal-mercado-pago"
                      checked={paymentMethod === 'terminal-mercado-pago'}
                      onChange={() => setPaymentMethod('terminal-mercado-pago')}
                      className="peer sr-only"
                    />
                    <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-50 border-2 border-slate-200 peer-checked:border-[#2563EB] peer-checked:bg-purple-50 peer-checked:text-[#1E40AF] transition-all">
                      <span className="material-symbols-outlined text-[20px] mb-0.5">point_of_sale</span>
                      <span className="font-label-md text-[10px] font-medium text-center leading-tight">Terminal Mercado Pago</span>
                    </div>
                  </label>
                </div>

                {paymentMethod === 'terminal-mercado-pago' && (
                  <div className="flex flex-col gap-xs">
                    <label className="font-label-md text-slate-700 text-[11px] font-medium">
                      Folio / autorización de la terminal <span className="text-slate-400 font-normal">(opcional)</span>
                    </label>
                    <input
                      type="text"
                      value={terminalFolio}
                      onChange={(e) => setTerminalFolio(e.target.value)}
                      placeholder="Ej. 123456"
                      className="w-full bg-white border border-slate-300 rounded-xl py-2 px-md text-slate-900 font-semibold text-base sm:text-xs outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>
                )}
              </div>

              {/* Insertar Comprobante (La Factura) */}
              <div className="pt-xs border-t border-slate-200 flex flex-col gap-xs">
                <label className="font-label-md text-slate-700 text-[11px] font-semibold flex items-center gap-1">
                  <span className="material-symbols-outlined text-[16px] text-[#2563EB]">attach_file</span>
                  Comprobante / Factura adjunta
                </label>

                {voucherName ? (
                  <div className="flex items-center justify-between bg-purple-50 p-2 px-3 rounded-xl border border-purple-200 text-xs">
                    <div className="flex items-center gap-2 truncate">
                      <span className="material-symbols-outlined text-[#1E40AF] text-[18px]">description</span>
                      <span className="font-semibold text-slate-900 truncate">{voucherName}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVoucherName('');
                        setVoucherUrl('');
                      }}
                      className="text-slate-400 hover:text-red-600 transition-colors p-1 cursor-pointer"
                      title="Quitar comprobante"
                    >
                      <span className="material-symbols-outlined text-[16px]">close</span>
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 hover:border-[#2563EB] rounded-xl p-3 text-xs text-slate-600 cursor-pointer transition-all">
                    <span className="material-symbols-outlined text-[18px] text-[#2563EB]">upload_file</span>
                    <span className="font-medium">Insertar comprobante (Factura)</span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setVoucherName(file.name);
                          const reader = new FileReader();
                          reader.onload = (event) => {
                            setVoucherUrl(event.target?.result as string);
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                    />
                  </label>
                )}
              </div>

              {/* Configuración de IVA */}
              <div className="pt-xs border-t border-slate-200 flex flex-col gap-xs">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-xs cursor-pointer group">
                    <input
                      type="checkbox"
                      checked={applyTax}
                      onChange={(e) => setApplyTax(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <span className="font-bold text-xs text-slate-900 group-hover:text-[#2563EB] transition-colors">
                      Aplicar IVA
                    </span>
                  </label>

                  {applyTax && (
                    <div className="flex items-center gap-1 bg-purple-50/80 px-2.5 py-1 rounded-xl border border-purple-200">
                      <span className="text-[10px] text-[#1E40AF] font-bold">% IVA:</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={100}
                        step={0.5}
                        value={taxPercent}
                        onChange={(e) => setTaxPercent(Math.max(0, Number(e.target.value) || 0))}
                        className="w-14 text-center bg-white border border-slate-300 rounded px-1 py-0.5 text-slate-900 font-bold text-base sm:text-xs focus:ring-2 focus:ring-[#2563EB] outline-none shadow-xs"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Folio fiscal */}
              <div className="pt-xs border-t border-slate-200">
                <label className="flex items-start gap-xs cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={emitFactura}
                    onChange={(e) => setEmitFactura(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB] mt-0.5"
                  />
                  <div className="flex flex-col">
                    <span className="font-bold text-xs text-slate-900 group-hover:text-[#2563EB] transition-colors">
                      Emitir factura con folio fiscal
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">
                      Se genera un folio fiscal interno para este comprobante
                    </span>
                  </div>
                </label>
              </div>
            </div>

            {/* Confirm Action Button */}
            <button
              onClick={handleConfirmCheckout}
              className="w-full mt-md py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white transition-all font-headline-md text-xs font-bold flex items-center justify-center gap-xs shadow-md cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">receipt_long</span>
              <span>Confirmar y Emitir Cobro</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modal Add Item */}
      {showAddItemModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[70] flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-lg shadow-2xl flex flex-col gap-md border border-slate-200 my-4 sm:my-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-sm">
              <h3 className="font-headline-sm text-slate-900 font-semibold text-base">Agregar concepto a factura</h3>
              <button onClick={() => setShowAddItemModal(false)} className="text-slate-400 hover:text-slate-700 transition-colors p-1 cursor-pointer">
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <form onSubmit={handleAddItemSubmit} className="flex flex-col gap-md text-xs">
              {/* Selector de Tipo: Servicio vs Producto */}
              <div className="flex flex-col gap-xs">
                <label className="font-semibold text-xs text-slate-700 block">
                  Tipo de concepto *
                </label>
                <div className="grid grid-cols-2 gap-xs p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setItemType('servicio');
                      setSelectedCategoryFilter('');
                      setSelectedCatalogItemId('');
                      setNewItemDesc('');
                      setNewItemPrice(0);
                    }}
                    className={`py-2 rounded-lg font-semibold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      itemType === 'servicio'
                        ? 'bg-[#1E40AF] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">medical_services</span>
                    <span>Servicio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setItemType('producto');
                      setSelectedCategoryFilter('');
                      setSelectedCatalogItemId('');
                      setNewItemDesc('');
                      setNewItemPrice(0);
                    }}
                    className={`py-2 rounded-lg font-semibold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      itemType === 'producto'
                        ? 'bg-[#1E40AF] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">inventory_2</span>
                    <span>Producto</span>
                  </button>
                </div>
              </div>

              {/* Selector de Categoría del Catálogo */}
              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">
                  Filtrar por categoría del catálogo
                </label>
                <select
                  value={selectedCategoryFilter}
                  onChange={(e) => {
                    setSelectedCategoryFilter(e.target.value);
                    setSelectedCatalogItemId('');
                  }}
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-semibold text-base sm:text-xs focus:border-[#2563EB] shadow-xs cursor-pointer capitalize"
                >
                  <option value="">-- Todas las categorías ({itemType === 'servicio' ? 'Servicios' : 'Productos'}) --</option>
                  {(itemType === 'servicio' ? availableServiceCategories : availableProductCategories).map((cat, idx) => (
                    <option key={idx} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {/* Selección del Ítem del Catálogo */}
              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">
                  Seleccionar {itemType === 'servicio' ? 'servicio' : 'producto'} del catálogo *
                </label>
                <select
                  value={selectedCatalogItemId}
                  onChange={(e) => handleSelectCatalogItem(e.target.value)}
                  required
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-semibold text-base sm:text-xs focus:border-[#2563EB] shadow-xs cursor-pointer"
                >
                  <option value="">-- Seleccione un {itemType} del catálogo --</option>
                  {availableCatalogItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} (${item.price.toLocaleString('es-MX')}) - {item.category}
                    </option>
                  ))}
                </select>
              </div>

              {/* Descripción del Concepto seleccionada */}
              {newItemDesc && (
                <div className="bg-purple-50/70 p-2.5 rounded-xl border border-purple-200 text-xs flex flex-col gap-0.5">
                  <span className="font-semibold text-[#1E40AF] text-[11px]">Concepto seleccionado:</span>
                  <span className="font-semibold text-slate-900">{newItemDesc}</span>
                  <span className="text-[11px] text-slate-500 font-medium">{newItemCat}</span>
                </div>
              )}

              {/* Precio Unitario Editable */}
              <div>
                <label className="font-semibold text-xs text-slate-700 block mb-1">
                  Precio unitario ($) (Editable) *
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={formatPriceInputDisplay(newItemPrice)}
                  onChange={(e) => setNewItemPrice(parsePriceInput(e.target.value))}
                  onFocus={(e) => e.target.select()}
                  placeholder="0"
                  min={0}
                  step={100}
                  className="w-full bg-white border border-slate-300 rounded-xl p-2.5 outline-none text-slate-900 font-semibold text-base sm:text-xs focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 shadow-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-sm pt-sm mt-xs border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddItemModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2.5 rounded-xl font-label-md text-xs font-semibold shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[18px]">add</span>
                  <span>Agregar concepto</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      <AppNotificationModal
        isOpen={notifModal.isOpen}
        message={notifModal.message}
        type="warning"
        onClose={() => setNotifModal({ isOpen: false, message: '' })}
      />
    </div>
  );
};
