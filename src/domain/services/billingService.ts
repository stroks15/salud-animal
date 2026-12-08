import { BillItem, BillReceipt, DocumentType, PaymentMethod, Product, StockMovement, MedicalAppointment, GroomingAppointment } from '../types';
import { recordStockSale } from './inventoryService';

export function calculateItemSubtotal(unitPrice: number, quantity: number, discountPercent: number = 0): number {
  const gross = unitPrice * quantity;
  const discountAmount = gross * (discountPercent / 100);
  return Number((gross - discountAmount).toFixed(2));
}

export interface BillSummary {
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  total: number;
}

export function calculateBillSummary(items: BillItem[], applyTax: boolean = true, taxRate: number = 16): BillSummary {
  let grossSubtotal = 0;
  let discountTotal = 0;

  for (const item of items) {
    const grossItem = item.unitPrice * item.quantity;
    const discountItem = grossItem * (item.discountPercent / 100);
    grossSubtotal += grossItem;
    discountTotal += discountItem;
  }

  const netTotal = grossSubtotal - discountTotal;
  const taxAmount = applyTax ? netTotal * (taxRate / 100) : 0;
  const total = netTotal + taxAmount;

  return {
    subtotal: Number(grossSubtotal.toFixed(2)),
    discountTotal: Number(discountTotal.toFixed(2)),
    taxAmount: Number(taxAmount.toFixed(2)),
    total: Number(total.toFixed(2))
  };
}

function generateFiscalFolio(): { folio: string; expirationDate: string } {
  // Folio fiscal interno de 14 dígitos (sin timbrado SAT; el timbrado real se hace ante el SAT)
  const folio = '74' + Math.floor(100000000000 + Math.random() * 900000000000).toString();
  const expDate = new Date();
  expDate.setDate(expDate.getDate() + 10);
  const expirationDate = expDate.toISOString().split('T')[0];
  return { folio, expirationDate };
}

export function generateReceiptNumber(docType: DocumentType, posNumber?: string, invoiceNumber?: string): string {
  const prefix = docType === 'factura' ? 'FAC' : docType === 'recibo' ? 'REC' : 'TCK';
  
  const cleanPos = posNumber ? String(posNumber).replace(/\D/g, '').padStart(4, '0') : '0001';
  
  let cleanNum = invoiceNumber ? String(invoiceNumber).replace(/\D/g, '') : '';
  if (!cleanNum) {
    cleanNum = Math.floor(1000 + Math.random() * 9000).toString();
  }
  const paddedNum = cleanNum.padStart(8, '0');

  return `${prefix}-${cleanPos || '0001'}-${paddedNum}`;
}

export interface CheckoutParams {
  patientId?: string;
  patientName?: string;
  ownerName?: string;
  documentType: DocumentType;
  emitFactura: boolean;
  paymentMethod: PaymentMethod;
  terminalFolio?: string; // Folio / autorización de la terminal de Mercado Pago
  applyTax?: boolean;
  taxRate?: number;
  items: BillItem[];
  productsCatalog: Product[];
  voucherName?: string;
  voucherUrl?: string;
  posNumber?: string;
  customInvoiceNumber?: string;
}

export interface CheckoutResult {
  receipt: BillReceipt;
  updatedProducts: Product[];
  stockMovements: StockMovement[];
}

export function processCheckout(params: CheckoutParams): CheckoutResult {
  const {
    patientId,
    patientName,
    ownerName,
    documentType,
    emitFactura,
    paymentMethod,
    terminalFolio,
    items,
    productsCatalog,
    voucherName,
    voucherUrl,
    posNumber,
    customInvoiceNumber
  } = params;

  if (items.length === 0) {
    throw new Error('No se pueden facturar comprobantes vacíos');
  }

  // 1. Validate and deduct stock for product items
  const updatedProductsMap = new Map<string, Product>();
  productsCatalog.forEach(p => updatedProductsMap.set(p.id, { ...p }));
  const stockMovements: StockMovement[] = [];

  for (const item of items) {
    if (item.type === 'product' && item.referenceId) {
      const existingProduct = updatedProductsMap.get(item.referenceId);
      if (!existingProduct) {
        throw new Error(`Producto no encontrado en inventario: ${item.description}`);
      }

      const { updatedProduct, movement } = recordStockSale(existingProduct, item.quantity);
      updatedProductsMap.set(updatedProduct.id, updatedProduct);
      stockMovements.push(movement);
    }
  }

  // 2. Calculate summary totals
  const defaultApplyTax = documentType === 'factura';
  const shouldApplyTax = params.applyTax !== undefined ? params.applyTax : defaultApplyTax;
  const taxRate = params.taxRate !== undefined ? params.taxRate : 16;
  const summary = calculateBillSummary(items, shouldApplyTax, taxRate);

  // 3. Folio fiscal si se solicitó emitir factura
  let fiscalFolio: string | undefined;
  let fiscalFolioVigencia: string | undefined;

  if (documentType === 'factura' && emitFactura) {
    const fiscalData = generateFiscalFolio();
    fiscalFolio = fiscalData.folio;
    fiscalFolioVigencia = fiscalData.expirationDate;
  }

  const receipt: BillReceipt = {
    id: 'receipt-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
    receiptNumber: generateReceiptNumber(documentType, posNumber, customInvoiceNumber),
    patientId,
    patientName: (patientName && patientName.trim()) || 'Cliente General',
    ownerName: (ownerName && ownerName.trim()) || 'Sin tutor',
    documentType,
    emitFactura: Boolean(fiscalFolio),
    fiscalFolio,
    fiscalFolioVigencia,
    paymentMethod,
    terminalFolio: terminalFolio?.trim() || undefined,
    items: [...items],
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxAmount: summary.taxAmount,
    total: summary.total,
    totalAmount: summary.total,
    voucherName,
    voucherUrl,
    date: new Date().toISOString()
  };

  return {
    receipt,
    updatedProducts: Array.from(updatedProductsMap.values()),
    stockMovements
  };
}

/**
 * Formats a numeric price for an editable input box.
 * If 0, undefined, null or NaN, returns empty string '' so the input appears blank without prefilled 0s.
 */
export function formatPriceInputDisplay(price: number | undefined | null): string {
  if (price === undefined || price === null || isNaN(price) || price === 0) {
    return '';
  }
  return String(price);
}

/**
 * Parses user typed input string into a valid non-negative numeric price.
 */
export function parsePriceInput(input: string): number {
  if (!input || input.trim() === '') return 0;
  const num = Number(input);
  return isNaN(num) ? 0 : Math.max(0, num);
}

export function determineAppointmentsToComplete(
  items: BillItem[],
  patientId: string,
  medicalAppointments: MedicalAppointment[],
  groomingAppointments: GroomingAppointment[]
): {
  medicalIdsToComplete: string[];
  groomingIdsToComplete: string[];
} {
  const medicalIdsToComplete: string[] = [];
  const groomingIdsToComplete: string[] = [];

  const patientMedical = medicalAppointments.filter(app => app.patientId === patientId && app.status !== 'cancelled' && app.status !== 'completed');
  const patientGrooming = groomingAppointments.filter(g => g.patientId === patientId && g.status !== 'cancelled' && g.status !== 'completed');

  for (const item of items) {
    if (item.appointmentId) {
      if (item.appointmentType === 'medical' || patientMedical.some(m => m.id === item.appointmentId)) {
        if (!medicalIdsToComplete.includes(item.appointmentId)) {
          medicalIdsToComplete.push(item.appointmentId);
        }
      } else if (item.appointmentType === 'grooming' || patientGrooming.some(g => g.id === item.appointmentId)) {
        if (!groomingIdsToComplete.includes(item.appointmentId)) {
          groomingIdsToComplete.push(item.appointmentId);
        }
      }
    } else {
      if (item.type === 'product') {
        continue;
      }
      const descLower = (item.description || '').toLowerCase();
      const catLower = (item.category || '').toLowerCase();

      const isMedicalItem = item.appointmentType === 'medical' ||
        catLower.includes('médica') ||
        catLower.includes('consulta') ||
        descLower.includes('consulta') ||
        descLower.includes('clínica') ||
        descLower.includes('médica') ||
        descLower.includes('ecografía') ||
        descLower.includes('radiografía');

      const isGroomingItem = item.appointmentType === 'grooming' ||
        catLower.includes('peluquería') ||
        catLower.includes('baño') ||
        descLower.includes('peluquería') ||
        descLower.includes('baño') ||
        descLower.includes('corte');

      if (isMedicalItem) {
        const nextPendingMed = patientMedical.find(m => !medicalIdsToComplete.includes(m.id));
        if (nextPendingMed) {
          medicalIdsToComplete.push(nextPendingMed.id);
        }
      }

      if (isGroomingItem) {
        const nextPendingGroom = patientGrooming.find(g => !groomingIdsToComplete.includes(g.id));
        if (nextPendingGroom) {
          groomingIdsToComplete.push(nextPendingGroom.id);
        }
      }
    }
  }

  return { medicalIdsToComplete, groomingIdsToComplete };
}

