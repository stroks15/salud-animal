/**
 * DATOS DE EJEMPLO (demo) de la Clínica Veterinaria Salud Animal.
 *
 * Solo se muestran con el modo demo explícito (VITE_DEMO_LOGIN=true),
 * siempre con el aviso permanente de App.tsx y con el guardado
 * bloqueado: nunca deben presentarse ni guardarse como datos reales.
 * Sin ese flag, App arranca con estados vacíos reales.
 */
import {
  Owner,
  Patient, 
  ClinicalNote, 
  VaccineCatalogItem, 
  VaccineDosis, 
  MedicalAppointment, 
  GroomingService, 
  GroomingAppointment, 
  Product, 
  StockMovement, 
  BillReceipt,
  SupplierBill,
  SupplierQuote,
  SupplierPayment,
  ServiceCatalogItem,
  ExpenseRecord
} from '../domain/types';

import {
  importedOwners,
  importedPatients,
  importedClinicalNotes,
  importedVaccineCatalog,
  importedVaccineDoses
} from './importedVeterinaryData';

export const initialOwners: Owner[] = importedOwners;
export const initialPatients: Patient[] = importedPatients;
export const initialClinicalNotes: ClinicalNote[] = importedClinicalNotes;
export const initialVaccineCatalog: VaccineCatalogItem[] = importedVaccineCatalog;
export const initialVaccineDoses: VaccineDosis[] = importedVaccineDoses;

import { getWednesdayOfCurrentWeek } from '../domain/services/agendaService';

const sampleWedDate = getWednesdayOfCurrentWeek();

export const initialMedicalAppointments: MedicalAppointment[] = [];
export const initialGroomingServices: GroomingService[] = [];
export const initialGroomingAppointments: GroomingAppointment[] = [];

// Catálogo demo en MXN (precios de ejemplo de Salud Animal).
export const initialProducts: Product[] = [
  { id: 'prod-1', sku: 'ALI-CROQ-15', name: 'Croquetas perro adulto 15 kg', category: 'Alimentación', currentStock: 12, minStock: 4, price: 850, priceLastUpdated: '2026-12-01' },
  { id: 'prod-2', sku: 'ALI-GATO-7', name: 'Croquetas gato 7 kg', category: 'Alimentación', currentStock: 8, minStock: 3, price: 620, priceLastUpdated: '2026-12-01' },
  { id: 'prod-3', sku: 'MED-ANTIR-10', name: 'Vacuna antirrábica (dosis)', category: 'Medicamentos', currentStock: 20, minStock: 5, price: 180, priceLastUpdated: '2026-12-01' },
  { id: 'prod-4', sku: 'MED-DESP-01', name: 'Desparasitante interno', category: 'Medicamentos', currentStock: 15, minStock: 5, price: 120, priceLastUpdated: '2026-12-01' },
  { id: 'prod-5', sku: 'INS-SHAM-01', name: 'Shampoo medicado 500 ml', category: 'Insumos Clínicos', currentStock: 6, minStock: 2, price: 150, priceLastUpdated: '2026-12-01' },
  { id: 'prod-6', sku: 'ACC-COLL-01', name: 'Collar isabelino', category: 'Accesorios', currentStock: 10, minStock: 3, price: 90, priceLastUpdated: '2026-12-01' }
];

export const initialServicesCatalog: ServiceCatalogItem[] = [
  { id: 'srv-1', category: 'clinica', name: 'Consulta médica', description: 'Consulta general veterinaria', quantity: 1, isActive: true, price: 350, priceLastUpdated: '2026-12-01' },
  { id: 'srv-2', category: 'clinica', name: 'Esterilización canina', description: 'Cirugía de esterilización para perro', quantity: 1, isActive: true, price: 1200, priceLastUpdated: '2026-12-01' },
  { id: 'srv-3', category: 'clinica', name: 'Vacunación antirrábica', description: 'Aplicación de vacuna antirrábica', quantity: 1, isActive: true, price: 250, priceLastUpdated: '2026-12-01' },
  { id: 'srv-4', category: 'peluqueria', name: 'Baño y secado completo', description: 'Baño con shampoo neutro y secado', quantity: 1, isActive: true, price: 300, priceLastUpdated: '2026-12-01' },
  { id: 'srv-5', category: 'peluqueria', name: 'Corte y peinado', description: 'Corte de raza o a máquina con tijera', quantity: 1, isActive: true, price: 450, priceLastUpdated: '2026-12-01' }
];

// Cobros demo en MXN (noviembre y diciembre de 2026).
export const initialReceipts: BillReceipt[] = [
  {
    id: 'receipt-1', receiptNumber: 'FAC-0001-00000002', documentType: 'factura', emitFactura: true,
    fiscalFolio: '74000000000001', date: '2026-12-03T10:00:00Z',
    patientId: 'patient-2', patientName: 'Luna', ownerName: 'Luis Hernández',
    paymentMethod: 'tarjeta',
    items: [{ id: 'item-r2', type: 'service', description: 'Esterilización felina', category: 'Clínica', quantity: 1, unitPrice: 1200, discountPercent: 0, subtotal: 1200 }],
    subtotal: 1200, discountTotal: 0, taxAmount: 192, total: 1392, totalAmount: 1392
  },
  {
    id: 'receipt-2', receiptNumber: 'TCK-0001-00000001', documentType: 'ticket', emitFactura: false,
    date: '2026-12-02T10:00:00Z',
    patientId: 'patient-3', patientName: 'Max', ownerName: 'María Torres',
    paymentMethod: 'efectivo',
    items: [{ id: 'item-r1', type: 'service', description: 'Consulta médica', category: 'Clínica', quantity: 1, unitPrice: 350, discountPercent: 0, subtotal: 350 }],
    subtotal: 350, discountTotal: 0, taxAmount: 0, total: 350, totalAmount: 350
  },
  {
    id: 'receipt-3', receiptNumber: 'REC-0001-00000003', documentType: 'recibo', emitFactura: false,
    date: '2026-12-05T10:00:00Z',
    patientId: 'patient-1', patientName: 'Rocky', ownerName: 'Ana García',
    paymentMethod: 'transferencia',
    items: [{ id: 'item-r3', type: 'service', description: 'Vacunación antirrábica', category: 'Clínica', quantity: 1, unitPrice: 250, discountPercent: 0, subtotal: 250 }],
    subtotal: 250, discountTotal: 0, taxAmount: 0, total: 250, totalAmount: 250
  },
  {
    id: 'receipt-4', receiptNumber: 'TCK-0001-00000004', documentType: 'ticket', emitFactura: false,
    date: '2026-11-18T10:00:00Z',
    patientId: 'patient-5', patientName: 'Toby', ownerName: 'Carmen López',
    paymentMethod: 'efectivo',
    items: [
      { id: 'item-r4a', type: 'service', description: 'Consulta médica', category: 'Clínica', quantity: 1, unitPrice: 350, discountPercent: 0, subtotal: 350 },
      { id: 'item-r4b', type: 'service', description: 'Baño y secado completo', category: 'Peluquería', quantity: 1, unitPrice: 300, discountPercent: 0, subtotal: 300 }
    ],
    subtotal: 650, discountTotal: 0, taxAmount: 0, total: 650, totalAmount: 650
  },
  {
    id: 'receipt-5', receiptNumber: 'FAC-0001-00000005', documentType: 'factura', emitFactura: true,
    fiscalFolio: '74000000000002', date: '2026-11-25T10:00:00Z',
    patientId: 'patient-4', patientName: 'Mishi', ownerName: 'Jorge Ramírez',
    paymentMethod: 'tarjeta',
    items: [{ id: 'item-r5', type: 'service', description: 'Esterilización felina', category: 'Clínica', quantity: 1, unitPrice: 1200, discountPercent: 0, subtotal: 1200 }],
    subtotal: 1200, discountTotal: 0, taxAmount: 192, total: 1392, totalAmount: 1392
  },
  {
    id: 'receipt-6', receiptNumber: 'TCK-0001-00000006', documentType: 'ticket', emitFactura: false,
    date: '2026-11-28T10:00:00Z',
    patientId: 'patient-6', patientName: 'Coco', ownerName: 'Pedro Sánchez',
    paymentMethod: 'transferencia',
    items: [
      { id: 'item-r6a', type: 'product', referenceId: 'prod-1', description: 'Croquetas perro adulto 15 kg', category: 'Alimentación', quantity: 1, unitPrice: 850, discountPercent: 0, subtotal: 850 },
      { id: 'item-r6b', type: 'product', referenceId: 'prod-4', description: 'Desparasitante interno', category: 'Medicamentos', quantity: 1, unitPrice: 120, discountPercent: 0, subtotal: 120 }
    ],
    subtotal: 970, discountTotal: 0, taxAmount: 0, total: 970, totalAmount: 970
  }
];

export const initialMonthlyBudgets: Record<string, number> = {
  '2026-11': 12000,
  '2026-12': 12000
};

// Facturas de proveedores demo en MXN.
export const initialSupplierBills: SupplierBill[] = [
  {
    id: 'bill-1', supplierName: 'Distribuidora VetMex', invoiceNumber: 'A-1024',
    date: '2026-11-20', amount: 3200, itemsCount: 3, status: 'paid',
    items: [
      { id: 'bi-1', productName: 'Croquetas perro adulto 15 kg', quantity: 2, unitCost: 700, subtotal: 1400 },
      { id: 'bi-2', productName: 'Vacuna antirrábica (dosis)', quantity: 10, unitCost: 150, subtotal: 1500 },
      { id: 'bi-3', productName: 'Shampoo medicado 500 ml', quantity: 2, unitCost: 150, subtotal: 300 }
    ]
  },
  {
    id: 'bill-2', supplierName: 'Proveedora Mascotas MX', invoiceNumber: 'B-558',
    date: '2026-12-04', amount: 1800, itemsCount: 2, status: 'pending',
    items: [
      { id: 'bi-4', productName: 'Croquetas gato 7 kg', quantity: 2, unitCost: 500, subtotal: 1000 },
      { id: 'bi-5', productName: 'Collar isabelino', quantity: 4, unitCost: 200, subtotal: 800 }
    ]
  }
];

export const initialSupplierPayments: SupplierPayment[] = [
  { id: 'pay-1', billId: 'bill-1', billInvoiceNumber: 'A-1024', supplierName: 'Distribuidora VetMex', date: '2026-11-22', amount: 3200, paymentMethod: 'Transferencia' },
  { id: 'pay-2', billId: 'bill-2', billInvoiceNumber: 'B-558', supplierName: 'Proveedora Mascotas MX', date: '2026-12-05', amount: 800, paymentMethod: 'Transferencia' }
];

export const initialSupplierQuotes: SupplierQuote[] = [];
export const initialExpenses: ExpenseRecord[] = [
  { id: 'exp-1', date: '2026-12-01', responsible: 'Carlos', category: 'Renta', allocation: 'Clínica', paymentMethod: 'Transferencia', description: 'Renta del local', amount: 6000 },
  { id: 'exp-2', date: '2026-12-03', responsible: 'Carlos', category: 'Servicios', allocation: 'Clínica', paymentMethod: 'Transferencia', description: 'Luz', amount: 850 },
  { id: 'exp-3', date: '2026-11-20', responsible: 'Carlos', category: 'Insumos', allocation: 'Clínica', paymentMethod: 'Efectivo', description: 'Insumos médicos', amount: 1500 },
  { id: 'exp-4', date: '2026-11-15', responsible: 'Carlos', category: 'Personal', allocation: 'Clínica', paymentMethod: 'Transferencia', description: 'Sueldos', amount: 8000 },
  { id: 'exp-5', date: '2026-12-05', responsible: 'Luis', category: 'Inventario', allocation: 'Tienda', paymentMethod: 'Transferencia', description: 'Alimento para venta', amount: 2200 }
];

