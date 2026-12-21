export type PatientStatus = 'active' | 'deceased' | 'transferred';
export type Species = 'Canino' | 'Felino' | 'Ave' | 'Roedor' | 'Reptil' | 'Otro';
export type Sex = 'Macho' | 'Hembra' | 'Indeterminado';

/**
 * Estado de cirugía / operación del paciente. Lo actualiza el veterinario
 * (o el administrador) desde la ficha del paciente; cada cambio genera
 * una notificación de WhatsApp al tutor (ver surgeryStatusService y
 * reminderService). Sin valor = sin cirugía en curso.
 */
export type SurgeryStatus = 'en_espera' | 'en_cirugia' | 'en_recuperacion' | 'alta';

export interface Owner {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
}

export interface WeightRecord {
  date: string;
  weightKg: number;
}

export interface PatientRequiredVaccine {
  id: string;
  vaccineName: string;
  suggestedDate: string; // YYYY-MM-DD
  status: 'pendiente' | 'aplicada';
  appliedDate?: string;
  notes?: string;
}

export interface Patient {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerPhone?: string;
  address?: string;
  name: string;
  species: Species;
  breed: string;
  sex: Sex;
  birthDate: string; // YYYY-MM-DD
  photoUrl?: string;
  status: PatientStatus;
  weightKg?: number;
  alerts?: string[];
  weightHistory?: WeightRecord[];
  requiredVaccines?: PatientRequiredVaccine[];
  /** Estado actual de cirugía/operación (si aplica) y cuándo cambió. */
  surgeryStatus?: SurgeryStatus;
  surgeryStatusUpdatedAt?: string; // ISO string
}

export interface ClinicalNote {
  id: string;
  patientId: string;
  date: string; // ISO string
  vetName: string;
  vetLicenseNumber?: string;
  notes: string;
  attachments?: string[];
  attachmentUrls?: string[];
  prescription?: string;
  prescriptionUrl?: string;
  /**
   * Síntomas observados (migración 0005, columna `sintomas` en
   * salud_animal_consultas_clinicas). Antes no existía: los síntomas
   * vivían mezclados dentro de `notes`.
   */
  sintomas?: string;
  /**
   * Recomendaciones al tutor (migración 0005, columna `recomendaciones`).
   * Antes se mezclaban dentro de `notes` o del tratamiento.
   */
  recomendaciones?: string;
  /**
   * Cita REAL de seguimiento creada desde la consulta (migración 0005,
   * columna `proxima_cita_id` → salud_animal_turnos_clinica). Distinta
   * de una fecha suelta: esta cita sí existe en la agenda.
   */
  proximaCitaId?: string;
  /** Cita atendida que originó la consulta (migración 0006, columna `cita_id`). */
  citaId?: string;
}

export interface TutorAccountMovement {
  id: string;
  type?: 'receipt' | 'payment';
  receipt?: BillReceipt;
  payment?: any;
  tutorName: string;
  date: string; // YYYY-MM-DD
  concept: string;
  debe: number;
  haber: number;
  saldo: number;
}

export interface VaccineCatalogItem {
  id: string;
  name: string;
  frequencyDays: number;
}

export interface VaccineDosis {
  id: string;
  patientId: string;
  vaccineId: string;
  vaccineName: string;
  applicationDate: string; // YYYY-MM-DD
  expirationDate: string; // YYYY-MM-DD
  vetName: string;
  batch?: string;
  status: 'ok' | 'due_soon' | 'expired';
}

export type MedicalAppointmentStatus = 
  | 'pending' 
  | 'confirmed' 
  | 'in_progress' 
  | 'completed' 
  | 'cancelled';

export interface MedicalAppointment {
  id: string;
  patientId: string;
  patientName: string;
  species: Species;
  breed: string;
  ownerName: string;
  vetName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  endTime?: string; // HH:MM
  reason: string;
  status: MedicalAppointmentStatus;
  notes?: string;
  /** Origen de la cita en la agenda única. `pagina` se conserva por compatibilidad. */
  source?: 'whatsapp' | 'pagina' | 'portal' | 'veterinario' | 'telefono' | 'presencial';
  /** Teléfono de WhatsApp del tutor (normalizado, solo dígitos con código MX 52). */
  whatsappPhone?: string;
  durationMinutes?: number;
  /** Snapshot para clientes provisionales del portal/WhatsApp sin paciente vinculado. */
  tutorName?: string;
  tutorPhone?: string;
  petNameSnapshot?: string;
  speciesSnapshot?: string;
  breedSnapshot?: string;
  isProvisionalClient?: boolean;
  publicFolio?: string;
}

export interface GroomingService {
  id: string;
  name: string;
  durationMinutes: number;
  price: number;
  description?: string;
}

export type GroomingAppointmentStatus = 
  | 'pending' 
  | 'confirmed' 
  | 'in_progress' 
  | 'completed' 
  | 'cancelled';

export interface GroomingAppointment {
  id: string;
  patientId: string;
  patientName: string;
  species: Species;
  breed: string;
  ownerName: string;
  serviceId: string;
  serviceName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  endTime?: string; // HH:MM
  durationMinutes: number;
  price: number;
  status: GroomingAppointmentStatus;
  notes?: string;
}

export type ProductCategory = 
  | 'Medicamentos' 
  | 'Alimentación' 
  | 'Accesorios' 
  | 'Insumos Clínicos';

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: ProductCategory;
  currentStock: number;
  minStock: number;
  price: number;
  barcode?: string;
  expiryDate?: string; // fecha de caducidad si la base la trae
  priceLastUpdated?: string; // YYYY-MM-DD
  updateFrequencyDays?: number; // Frecuencia de actualización recomendada en días
}

export interface ServiceCatalogItem {
  id: string;
  category: 'peluqueria' | 'clinica';
  name: string;
  description: string;
  quantity: number;
  isActive: boolean;
  price: number;
  priceLastUpdated: string; // YYYY-MM-DD
  updateFrequencyDays?: number; // Frecuencia de actualización recomendada en días
  lastSoldAt?: string; // YYYY-MM-DD
}

export interface SupplierBillItem {
  id: string;
  productId?: string;
  productName: string;
  category?: ProductCategory;
  quantity: number;
  unitCost: number;
  subtotal: number;
  updateCatalogPrice?: boolean;
}

export interface SupplierBill {
  id: string;
  supplierName: string;
  cuit?: string;
  razonSocial?: string;
  lineaNegocio?: 'Línea 1' | 'Línea 2';
  documentType?: string;
  invoiceNumber: string;
  date: string; // YYYY-MM-DD
  paymentDate?: string; // YYYY-MM-DD
  subtotal?: number;
  taxAmount?: number;
  perceptions?: number;
  currency?: string;
  amount: number;
  itemsCount: number;
  status: 'paid' | 'pending';
  voucherName?: string;
  voucherUrl?: string;
  items?: SupplierBillItem[];
}

export interface SupplierQuote {
  id: string;
  supplierName: string;
  title: string;
  date: string; // YYYY-MM-DD
  amount: number;
  status: 'draft' | 'approved' | 'rejected';
}

export interface SupplierBreakdownItem {
  supplierName: string;
  totalAdeudado: number;
  totalPagado: number;
  total: number;
}

export interface ExpenseBreakdownItem {
  category: string;
  amount: number;
}

export interface MonthlyExpenditureProjection {
  monthKey: string; // YYYY-MM
  dateLabel: string; // e.g. "mayo_2025"
  totalAdeudado: number;
  totalPagado: number;
  totalGastos: number;
  total: number;
  presupuestoTotal: number;
  cumplimientoPercentage: number;
  statusLevel: 'ok' | 'warning' | 'exceeded';
  supplierBreakdown?: SupplierBreakdownItem[];
  expenseBreakdown?: ExpenseBreakdownItem[];
}

export interface YearlyExpenditureProjection {
  year: number;
  totalAdeudado: number;
  totalPagado: number;
  totalGastos: number;
  total: number;
  presupuestoTotal: number;
  cumplimientoPercentage: number;
  statusLevel: 'ok' | 'warning' | 'exceeded';
  projections: MonthlyExpenditureProjection[];
}

export interface SupplierCreditTerm {
  supplierName: string;
  cuit?: string;
  termType: 'contado' | '15_dias' | '30_dias' | '60_dias' | '90_dias' | 'cuotas_30_60' | 'cuotas_30_60_90';
  termDays: number;
  installmentsCount?: number;
  contadoPercent?: number;
  dias30Percent?: number;
  dias60Percent?: number;
  dias90Percent?: number;
  notes?: string;
  lastUpdated?: string;
}

export interface SupplierAccountMovement {
  id: string;
  type: 'bill' | 'payment';
  supplierName: string;
  voucherNumber: string;
  voucherUrl?: string;
  voucherName?: string;
  status?: string;
  lineTag?: string;
  date: string;
  debe: number;
  haber: number;
  saldo: number;
}

export interface ExpenseRecord {
  id: string;
  date: string; // YYYY-MM-DD
  responsible: string;
  category: string; // Rubro
  allocation: string; // Asignación
  paymentMethod: string;
  description: string;
  amount: number;
  note?: string;
  voucherFile?: string;
  voucherUrl?: string;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName?: string;
  type: 'entry' | 'sale' | 'adjustment';
  quantity: number;
  date: string; // ISO string
  reason?: string;
  reasonNote?: string;
  provider?: string;
}

export type DocumentType = 'factura' | 'recibo' | 'ticket';
export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'cuenta-corriente' | 'terminal-mercado-pago';

export interface BillItem {
  id: string;
  type?: 'product' | 'service';
  referenceId?: string;
  description: string;
  category?: string;
  categoryDetails?: string;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  subtotal?: number;
  appointmentId?: string;
  appointmentType?: 'medical' | 'grooming';
}

export type SupplierPaymentMethod = 'Efectivo' | 'Transferencia' | 'Cheque' | 'Tarjeta' | 'Otro';

export interface SupplierPayment {
  id: string;
  billId: string;
  billInvoiceNumber: string;
  supplierName: string;
  date: string; // YYYY-MM-DD
  amount: number;
  paymentMethod: SupplierPaymentMethod;
  note?: string;
  voucherName?: string;
  voucherUrl?: string;
}

export interface BillReceipt {
  id: string;
  receiptNumber: string; // e.g. FC-B-0001-00004521
  documentType: DocumentType;
  emitFactura: boolean;
  fiscalFolio?: string;
  fiscalFolioVigencia?: string;
  date: string; // ISO string
  patientId?: string;
  patientName?: string;
  ownerName?: string;
  clientName?: string;
  paymentMethod: PaymentMethod;
  terminalFolio?: string; // Folio / autorización de la terminal de Mercado Pago
  items: BillItem[];
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  total: number;
  totalAmount: number;
  voucherName?: string;
  voucherUrl?: string;
}
