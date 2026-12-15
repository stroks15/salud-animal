import { supabase } from '../supabaseClient';
import { 
  Patient, 
  ClinicalNote, 
  VaccineCatalogItem, 
  VaccineDosis, 
  MedicalAppointment, 
  GroomingAppointment, 
  Product, 
  ServiceCatalogItem, 
  BillReceipt, 
  SupplierBill, 
  SupplierQuote, 
  ExpenseRecord,
  SupplierPayment
} from '../types';

// =============================================================================
// HELPER: Format YYYY-MM-DD Date for PostgreSQL DATE Columns
// =============================================================================

function sanitizeDateString(dateStr?: string | null): string | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;
  return trimmed.length >= 10 ? trimmed.substring(0, 10) : trimmed;
}

export function formatUserFriendlyErrorMessage(error: any): string {
  if (!error) return 'Error de conexión o datos inválidos.';
  
  let rawStr = '';
  if (typeof error === 'string') {
    rawStr = error;
  } else if (error && typeof error === 'object') {
    rawStr = error.message || error.details || error.hint || error.error_description || JSON.stringify(error);
  } else {
    rawStr = String(error);
  }

  const lower = rawStr.toLowerCase();

  if (lower.includes('duplicate key') || lower.includes('unique constraint') || lower.includes('ya existe')) {
    return 'Ya existe un registro con estos datos en el sistema.';
  }
  if (lower.includes('row-level security') || lower.includes('policy') || lower.includes('rls') || lower.includes('permission denied')) {
    return 'No se pudo completar la operación por permisos del sistema.';
  }
  if (lower.includes('401') || lower.includes('unauthorized') || lower.includes('jwt') || lower.includes('invalid claim')) {
    return 'La sesión no es válida o ha expirado. Por favor recargue la página o inicie sesión nuevamente.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('timeout') || lower.includes('econnrefused')) {
    return 'Error de conexión con el servidor. Por favor verifique su acceso a internet.';
  }

  return rawStr;
}

export function extractErrorMessage(error: any): string | undefined {
  if (!error) return undefined;
  return formatUserFriendlyErrorMessage(error);
}

function esErrorColumnaFaltante(error: any): boolean {
  const text = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`.toLowerCase();
  return text.includes('42703') || text.includes('pgrst204') || text.includes('could not find') || text.includes('column') && text.includes('does not exist');
}
function sinColumnas(payload: any, columnas: string[]): any {
  const copia = { ...payload };
  columnas.forEach((c) => delete copia[c]);
  return copia;
}

// =============================================================================
// MAPPERS: Transform DB View Rows to Domain Models
// =============================================================================

export function mapRowToPatient(row: any): Patient {
  // Vista vw_pacientes (alias en inglés) o tabla real
  // salud_animal_pacientes (tutor_id, nombre, especie, raza, sexo,
  // fecha_nacimiento, peso_kg). La tabla real no tiene foto, estado,
  // alertas, historial de peso ni vacunas requeridas: la vista los
  // devuelve como valores fijos (photoUrl NULL, status 'active', etc.).
  return {
    id: String(row.id || ''),
    ownerId: String(row.ownerId || row.tutor_id || row.owner_id || ''),
    ownerName: String(row.ownerName || row.owner_name || 'Tutor no especificado'),
    ownerPhone: row.ownerPhone || row.owner_phone || '',
    address: row.address || row.direccion || undefined,
    name: String(row.name || row.nombre || ''),
    species: row.species || row.especie || 'Canino',
    breed: String(row.breed || row.raza || ''),
    sex: row.sex || row.sexo || 'Macho',
    birthDate: String(row.birthDate || row.fecha_nacimiento || row.birth_date || ''),
    photoUrl: row.photoUrl || row.photo_url || undefined,
    status: row.status || 'active',
    weightKg: Number(row.weightKg ?? row.peso_kg ?? row.weight_kg ?? 0),
    alerts: Array.isArray(row.alerts) ? row.alerts : [],
    weightHistory: Array.isArray(row.weightHistory) ? row.weightHistory : (Array.isArray(row.weight_history) ? row.weight_history : []),
    requiredVaccines: Array.isArray(row.requiredVaccines || row.required_vaccines) ? (row.requiredVaccines || row.required_vaccines) : []
  };
}

export function mapRowToClinicalNote(row: any): ClinicalNote {
  return {
    id: String(row.id || ''),
    // La vista real expone patientId (paciente_id) y date (fecha).
    patientId: String(row.patientId || row.paciente_id || ''),
    date: String(row.date || row.fecha || new Date().toISOString()),
    // vetName = veterinario_nombre (migración 0005); antes era NULL fijo.
    vetName: String(row.vetName || row.veterinario_nombre || ''),
    vetLicenseNumber: row.veterinarioCedula || row.veterinario_cedula || undefined,
    notes: String(row.notes || row.diagnostico || ''),
    prescription: row.prescription || row.tratamiento || undefined,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    attachmentUrls: Array.isArray(row.attachmentUrls || row.attachment_urls) ? (row.attachmentUrls || row.attachment_urls) : undefined,
    prescriptionUrl: row.prescriptionUrl || row.prescription_url || undefined,
    // Columnas nuevas de la migración 0005 (la vista las trae al final).
    sintomas: row.sintomas || undefined,
    recomendaciones: row.recomendaciones || undefined,
    proximaCitaId: row.proximaCitaId || row.proxima_cita_id || undefined,
    citaId: row.citaId || row.cita_id || undefined
  };
}

export function mapRowToVaccineCatalogItem(row: any): VaccineCatalogItem {
  // Tabla real salud_animal_vacunas_catalogo: nombre, descripcion,
  // especie, dosis_recomendadas, intervalo_dias, precio. No existen
  // name ni frequency_days (esquema del repo); fetchVaccineCatalog lee
  // la tabla directa, así que este respaldo es el camino normal.
  return {
    id: String(row.id || ''),
    name: String(row.name || row.nombre || ''),
    frequencyDays: Number(row.frequencyDays ?? row.intervalo_dias ?? row.frequency_days ?? 365)
  };
}

export function mapRowToVaccineDosis(row: any): VaccineDosis {
  // Vista vw_dosis_vacunas (alias) o tabla real salud_animal_dosis_vacunas
  // (paciente_id, vacuna_id, fecha_aplicacion, fecha_proxima, lote,
  // veterinario). vaccineName solo viene de la vista (join al catálogo).
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.paciente_id || row.patient_id || ''),
    vaccineId: String(row.vaccineId || row.vacuna_id || row.vaccine_id || ''),
    vaccineName: String(row.vaccineName || row.vaccine_name || ''),
    applicationDate: String(row.applicationDate || row.fecha_aplicacion || row.application_date || ''),
    expirationDate: String(row.expirationDate || row.fecha_proxima || row.expiration_date || ''),
    vetName: String(row.vetName || row.veterinario || row.vet_name || ''),
    batch: row.batch || row.lote || undefined,
    status: row.status || 'ok'
  };
}

export function mapRowToMedicalAppointment(row: any): MedicalAppointment {
  const durationMinutes = Number(row.durationMinutes ?? row.duracion_min ?? 60) || 60;
  const time = String(row.time || row.hora || '').slice(0, 5);
  const [hh, mm] = time.split(':').map(Number);
  const endMinutes = (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0) + durationMinutes;
  const endTime = row.endTime || `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
  const sources = ['whatsapp', 'pagina', 'portal', 'veterinario', 'telefono', 'presencial'];
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.paciente_id || ''),
    patientName: String(row.patientName || row.mascota_nombre || row.patient_name || 'Paciente'),
    species: row.species || row.especie || 'Canino',
    breed: String(row.breed || row.raza || ''),
    ownerName: String(row.ownerName || row.tutor_nombre || row.owner_name || 'Tutor'),
    vetName: String(row.vetName || row.veterinario || ''),
    date: String(row.date || row.fecha || ''),
    time,
    endTime,
    reason: String(row.reason || row.motivo || ''),
    status: row.status || row.estado || 'pending',
    notes: row.notes || row.notas || undefined,
    source: sources.includes(row.source) ? row.source : undefined,
    whatsappPhone: row.whatsappPhone || row.whatsapp_phone || row.tutor_telefono || undefined,
    durationMinutes,
    tutorName: row.tutor_nombre || undefined,
    tutorPhone: row.tutor_telefono || undefined,
    petNameSnapshot: row.mascota_nombre || undefined,
    speciesSnapshot: row.especie || undefined,
    breedSnapshot: row.raza || undefined,
    isProvisionalClient: Boolean(row.cliente_provisional),
    publicFolio: row.folio_publico || undefined
  };
}

export function mapRowToGroomingAppointment(row: any): GroomingAppointment {
  // Vista vw_turnos_peluqueria (alias) o tabla real
  // salud_animal_turnos_peluqueria (paciente_id, servicio, fecha, hora,
  // duracion_min, precio, estado, notas). No hay service_id en la tabla:
  // serviceId queda como valor de dominio.
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.paciente_id || row.patient_id || ''),
    patientName: String(row.patientName || row.patient_name || 'Paciente'),
    species: row.species || row.especie || 'Canino',
    breed: String(row.breed || row.raza || ''),
    ownerName: String(row.ownerName || row.owner_name || 'Tutor'),
    serviceId: String(row.serviceId || row.service_id || 'serv-1'),
    serviceName: String(row.serviceName || row.servicio || row.service_name || 'Peluquería'),
    date: String(row.date || row.fecha || ''),
    time: String(row.time || row.hora || ''),
    durationMinutes: Number(row.durationMinutes ?? row.duracion_min ?? row.duration_minutes ?? 45),
    price: Number(row.price ?? row.precio ?? 0),
    status: row.status || row.estado || 'pending',
    notes: row.notes || row.notas || undefined
  };
}

export function mapRowToProduct(row: any): Product {
  return {
    id: String(row.id || ''),
    sku: String(row.sku || ''),
    name: String(row.name || ''),
    category: row.category || 'Medicamentos',
    currentStock: Number(row.currentStock ?? row.current_stock ?? 0),
    minStock: Number(row.minStock ?? row.min_stock ?? 0),
    price: Number(row.price ?? 0),
    barcode: row.barcode || undefined,
    priceLastUpdated: row.priceLastUpdated || row.price_last_updated ? String(row.priceLastUpdated || row.price_last_updated) : undefined,
    updateFrequencyDays: Number(row.updateFrequencyDays ?? row.update_frequency_days ?? 30)
  };
}

export function mapRowToServiceCatalogItem(row: any): ServiceCatalogItem {
  // Tabla real salud_animal_catalogo_servicios: nombre, descripcion,
  // precio, duracion_min, activo. NO tiene category/name/price: esos
  // nombres son del esquema del repo. category se queda como valor de
  // dominio ('clinica') porque la tabla real no clasifica servicios.
  return {
    id: String(row.id || ''),
    category: row.category || 'clinica',
    name: String(row.name || row.nombre || ''),
    description: String(row.description || row.descripcion || ''),
    quantity: Number(row.quantity ?? 1),
    isActive: Boolean(row.isActive ?? row.is_active ?? row.activo ?? true),
    price: Number(row.price ?? row.precio ?? 0),
    priceLastUpdated: String(row.priceLastUpdated || row.price_last_updated || new Date().toISOString().substring(0, 10)),
    lastSoldAt: row.lastSoldAt || row.last_sold_at || undefined
  };
}

export function mapRowToBillReceipt(row: any): BillReceipt {
  // Vista vw_recibos (alias) o tabla real salud_animal_recibos (folio,
  // tutor_id, paciente_id, concepto, monto, metodo_pago, fecha,
  // terminal_folio). La tabla real no guarda tipo de documento, IVA,
  // descuento ni renglones: la vista los devuelve fijos (subtotal =
  // total = monto, taxAmount 0, items no viene).
  return {
    id: String(row.id || ''),
    receiptNumber: String(row.receiptNumber || row.invoiceNumber || row.folio || row.receipt_number || row.invoice_number || row.id || ''),
    documentType: row.documentType || row.document_type || 'factura',
    emitFactura: Boolean(row.emitFactura ?? row.emit_factura ?? row.emitAfip ?? row.emit_afip ?? false),
    fiscalFolio: row.fiscalFolio || row.fiscal_folio || row.afipCae || row.afip_cae || undefined,
    fiscalFolioVigencia: row.fiscalFolioVigencia || row.fiscal_folio_vigencia || row.afipCaeExpiration || row.afip_cae_expiration || undefined,
    date: String(row.date || row.fecha || new Date().toISOString()),
    patientId: row.patientId || row.paciente_id || row.patient_id || undefined,
    patientName: row.patientName || row.patient_name || undefined,
    ownerName: row.ownerName || row.owner_name || undefined,
    paymentMethod: row.paymentMethod || row.metodo_pago || row.payment_method || 'efectivo',
    terminalFolio: row.terminalFolio || row.terminal_folio || undefined,
    items: Array.isArray(row.items) ? row.items : [],
    subtotal: Number(row.subtotal ?? row.monto ?? 0),
    discountTotal: Number(row.discountTotal ?? row.discount_total ?? 0),
    taxAmount: Number(row.taxAmount ?? row.tax_amount ?? 0),
    total: Number(row.total ?? row.totalAmount ?? row.monto ?? row.total_amount ?? 0),
    totalAmount: Number(row.totalAmount ?? row.total ?? row.monto ?? row.total_amount ?? 0)
  };
}

export function mapRowToSupplierBill(row: any): SupplierBill {
  // Vista vw_facturas_proveedores (alias) o tabla real
  // salud_animal_facturas_proveedores (proveedor, folio, monto, fecha,
  // fecha_vencimiento, pagada). La tabla real no guarda CUIT/RFC, razón
  // social, línea de negocio, tipo de documento, subtotal/IVA/
  // percepciones, moneda, comprobante ni renglones: la vista los
  // devuelve fijos (subtotal = amount = monto, status según pagada).
  return {
    id: String(row.id || ''),
    supplierName: String(row.supplierName || row.proveedor || row.supplier_name || ''),
    cuit: row.cuit || undefined,
    razonSocial: row.razonSocial || row.razon_social || undefined,
    lineaNegocio: row.lineaNegocio || row.linea_negocio || undefined,
    documentType: row.documentType || row.document_type || undefined,
    invoiceNumber: String(row.invoiceNumber || row.folio || row.invoice_number || ''),
    date: String(row.date || row.fecha || ''),
    paymentDate: row.paymentDate || row.fecha_vencimiento || row.payment_date || undefined,
    subtotal: Number(row.subtotal ?? row.monto ?? 0),
    taxAmount: Number(row.taxAmount ?? row.tax_amount ?? 0),
    perceptions: Number(row.perceptions ?? 0),
    currency: row.currency || 'MXN',
    amount: Number(row.amount ?? row.monto ?? 0),
    itemsCount: Number(row.itemsCount ?? row.items_count ?? 1),
    status: row.status || (row.pagada ? 'paid' : 'pending'),
    voucherName: row.voucherName || row.voucher_name || undefined,
    voucherUrl: row.voucherUrl || row.voucher_url || undefined,
    items: Array.isArray(row.items) ? row.items : (typeof row.items === 'string' ? JSON.parse(row.items) : undefined)
  };
}

export function mapRowToSupplierQuote(row: any): SupplierQuote {
  // Vista vw_presupuestos_proveedores (alias) o tabla real
  // salud_animal_presupuestos_proveedores (proveedor, titulo, fecha,
  // monto, estado).
  return {
    id: String(row.id || ''),
    supplierName: String(row.supplierName || row.proveedor || row.supplier_name || ''),
    title: String(row.title || row.titulo || ''),
    date: String(row.date || row.fecha || ''),
    amount: Number(row.amount ?? row.monto ?? 0),
    status: row.status || row.estado || 'draft'
  };
}

export function mapRowToExpenseRecord(row: any): ExpenseRecord {
  // Vista vw_gastos (alias) o tabla real salud_animal_gastos (concepto,
  // categoria, monto, fecha, proveedor, comprobante). La tabla real no
  // guarda responsable, asignación, método de pago ni nota: la vista los
  // devuelve fijos o NULL.
  return {
    id: String(row.id || ''),
    date: String(row.date || row.fecha || ''),
    responsible: row.responsible || 'Administración',
    category: String(row.category || row.categoria || 'General'),
    allocation: row.allocation || 'Operativo',
    paymentMethod: row.paymentMethod || row.payment_method || 'Efectivo',
    description: String(row.description || row.concepto || ''),
    amount: Number(row.amount ?? row.monto ?? 0),
    note: row.note || undefined,
    voucherFile: row.voucherFile || row.voucher_file || undefined,
    voucherUrl: row.voucherUrl || row.comprobante || row.voucher_url || undefined
  };
}

export function mapRowToSupplierPayment(row: any): SupplierPayment {
  // Vista vw_pagos_proveedores (alias) o tabla real
  // salud_animal_pagos_proveedores (factura_id, folio_factura, proveedor,
  // fecha, monto, metodo_pago, nota, comprobante_nombre,
  // comprobante_url).
  return {
    id: String(row.id || ''),
    billId: String(row.billId || row.factura_id || row.bill_id || ''),
    billInvoiceNumber: String(row.billInvoiceNumber || row.folio_factura || row.bill_invoice_number || ''),
    supplierName: String(row.supplierName || row.proveedor || row.supplier_name || ''),
    date: String(row.date || row.fecha || ''),
    amount: Number(row.amount ?? row.monto ?? 0),
    paymentMethod: row.paymentMethod || row.metodo_pago || row.payment_method || 'Efectivo',
    note: row.note || row.nota || undefined,
    voucherName: row.voucherName || row.comprobante_nombre || row.voucher_name || undefined,
    voucherUrl: row.voucherUrl || row.comprobante_url || row.voucher_url || undefined
  };
}

// =============================================================================
// DATABASE DATA FETCHING AND SYNC (Schema: public)
// =============================================================================

export async function fetchPatientsFromSupabase(): Promise<Patient[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_pacientes').select('*');
    if (error || !data || data.length === 0) return null;
    const pacientes = data.map(mapRowToPatient);
    // Semilla de la caché de firmas: lo que ya está en la base no se
    // reescribe al editar a otro paciente (ver updatePatientInSupabase).
    pacientes.forEach(registrarFirmaPersistida);
    return pacientes;
  } catch {
    return null;
  }
}

export async function fetchSupplierBillsFromSupabase(): Promise<SupplierBill[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_facturas_proveedores').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToSupplierBill);
  } catch {
    return null;
  }
}

export async function fetchExpensesFromSupabase(): Promise<ExpenseRecord[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_gastos').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToExpenseRecord);
  } catch {
    return null;
  }
}

export async function fetchProductsFromSupabase(): Promise<Product[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_productos').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToProduct);
  } catch {
    return null;
  }
}

export async function fetchClinicalNotesFromSupabase(): Promise<ClinicalNote[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_consultas_clinicas').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToClinicalNote);
  } catch {
    return null;
  }
}

export async function fetchMedicalAppointmentsFromSupabase(): Promise<MedicalAppointment[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_turnos_clinica').select('*');
    if (error || !data) return null;
    return data.map(mapRowToMedicalAppointment);
  } catch {
    return null;
  }
}

export async function fetchGroomingAppointmentsFromSupabase(): Promise<GroomingAppointment[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_turnos_peluqueria').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToGroomingAppointment);
  } catch {
    return null;
  }
}

export async function fetchReceiptsFromSupabase(): Promise<BillReceipt[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_recibos').select('*');
    if (error) {
      const { data: rawData, error: rawError } = await supabase.from('salud_animal_recibos').select('*');
      if (rawError || !rawData || rawData.length === 0) return null;
      return rawData.map(mapRowToBillReceipt);
    }
    if (!data || data.length === 0) return null;
    return data.map(mapRowToBillReceipt);
  } catch {
    return null;
  }
}

export async function fetchVaccineCatalogFromSupabase(): Promise<VaccineCatalogItem[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vacunas_catalogo').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToVaccineCatalogItem);
  } catch {
    return null;
  }
}

export async function fetchServicesCatalogFromSupabase(): Promise<ServiceCatalogItem[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_catalogo_servicios').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToServiceCatalogItem);
  } catch {
    return null;
  }
}

export async function fetchVaccineDosesFromSupabase(): Promise<VaccineDosis[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_dosis_vacunas').select('*');
    if (error) {
      const { data: rawData, error: rawError } = await supabase.from('salud_animal_dosis_vacunas').select('*');
      if (rawError || !rawData || rawData.length === 0) return null;
      return rawData.map(mapRowToVaccineDosis);
    }
    if (!data || data.length === 0) return null;
    return data.map(mapRowToVaccineDosis);
  } catch {
    return null;
  }
}

export async function fetchSupplierQuotesFromSupabase(): Promise<SupplierQuote[] | null> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_presupuestos_proveedores').select('*');
    if (error) {
      const { data: rawData, error: rawError } = await supabase.from('salud_animal_presupuestos_proveedores').select('*');
      if (rawError || !rawData || rawData.length === 0) return null;
      return rawData.map(mapRowToSupplierQuote);
    }
    if (!data || data.length === 0) return null;
    return data.map(mapRowToSupplierQuote);
  } catch {
    return null;
  }
}

// =============================================================================
// INSERTION HELPERS (Tables prefixed with salud_animal_)
// =============================================================================

export interface SyncResult {
  success: boolean;
  error?: string;
  /** uuid real de la fila creada, cuando la base lo genera. */
  id?: string;
  /**
   * Solo en insertPatientToSupabase: uuid real del tutor
   * (salud_animal_tutores) al que quedó vinculado el paciente. El tutor
   * puede haberse creado en esa misma llamada si el ownerId local no era
   * uuid; el llamador debe adoptarlo como ownerId en la sesión.
   */
  ownerId?: string;
}

// Esquema real de nextli: las PK salud_animal_* son uuid. Un id local
// ('note-...', 'app-...', 'patient-...') nunca se envía a la base: en
// modo local no se intenta escribir y el dato queda solo en la sesión.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esUuidReal(valor: string | undefined | null): boolean {
  return typeof valor === 'string' && UUID_RE.test(valor.trim());
}

function resultadoModoLocal(detalle: string): SyncResult {
  return { success: false, error: `Modo local: ${detalle}` };
}

/**
 * Cliente mínimo inyectable para las rutas de consulta, paciente y
 * tutor: en producción es el cliente real de Supabase y en pruebas un
 * cliente simulado que registra el orden de las operaciones.
 */
export interface ClienteSupabaseMinimo {
  from: (tabla: string) => any;
  auth?: {
    getSession: () => Promise<any>;
  };
}

// =============================================================================
// Caché de firmas de paciente/tutor ya persistidos en esta sesión.
//
// App.tsx todavía reescribe TODOS los pacientes al editar uno
// (handleUpdatePatients recorre la lista completa llamando a
// updatePatientInSupabase por cada uno). Para acotar la corrección en
// esta capa sin tocar App.tsx, cada paciente y cada tutor guardan la
// firma (JSON) de su último payload persistido: si el payload no
// cambió, la escritura se omite. Así, editar un paciente solo escribe
// ese paciente y, si cambió, su tutor; los demás no se reescriben.
// La caché se siembra al leer los pacientes de la base y tras cada
// alta/edición exitosa. Si otro usuario cambia la fila en la base, la
// firma local queda vieja y un guardado sin cambios locales se omite
// (no sobrescribe el cambio ajeno con datos viejos).
// =============================================================================

const firmasPacientePersistido = new Map<string, string>();
const firmasTutorPersistido = new Map<string, string>();

/** Limpia la caché de firmas (cierre de sesión y pruebas). */
export function limpiarCachePersistenciaPacientes(): void {
  firmasPacientePersistido.clear();
  firmasTutorPersistido.clear();
}

function payloadTutorDePaciente(patient: Patient): any {
  return {
    nombre: patient.ownerName?.trim() || 'Tutor no especificado',
    telefono: patient.ownerPhone?.trim() || null,
    direccion: patient.address?.trim() || null
  };
}

function payloadPaciente(patient: Patient): any {
  const payload: any = {
    nombre: patient.name,
    especie: patient.species || 'Otro',
    raza: patient.breed?.trim() || null,
    sexo: patient.sex || null,
    fecha_nacimiento: sanitizeDateString(patient.birthDate),
    peso_kg: patient.weightKg && patient.weightKg > 0 ? patient.weightKg : null
  };
  if (esUuidReal(patient.ownerId)) payload.tutor_id = patient.ownerId.trim();
  return payload;
}

function registrarFirmaPersistida(patient: Patient): void {
  if (esUuidReal(patient.id)) {
    firmasPacientePersistido.set(patient.id.trim(), JSON.stringify(payloadPaciente(patient)));
  }
  if (esUuidReal(patient.ownerId)) {
    firmasTutorPersistido.set(
      patient.ownerId.trim(),
      JSON.stringify(payloadTutorDePaciente(patient))
    );
  }
}

export async function updateTutorInSupabase(
  ownerId: string,
  ownerName: string,
  ownerPhone?: string,
  address?: string,
  cliente: ClienteSupabaseMinimo = supabase
): Promise<SyncResult> {
  // Columnas REALES de salud_animal_tutores: nombre, telefono, email,
  // direccion. No existen name, phone ni address (esquema del repo).
  // Es un update sobre ESA fila (eq id): con id local ('owner-...') no
  // se escribe nada y nunca se tocan los demás tutores.
  if (!esUuidReal(ownerId)) {
    return resultadoModoLocal('el tutor no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  const tutorId = ownerId.trim();
  const payload: any = {
    nombre: ownerName?.trim() || 'Tutor no especificado',
    telefono: ownerPhone?.trim() || null,
    direccion: address?.trim() || null
  };
  // Sin cambios respecto a lo último persistido: no se reescribe.
  if (firmasTutorPersistido.get(tutorId) === JSON.stringify(payload)) {
    return { success: true, id: tutorId };
  }
  try {
    const { data, error } = await cliente
      .from('salud_animal_tutores')
      .update(payload)
      .eq('id', tutorId)
      .select('id')
      .single();
    if (error) console.error('Supabase error updating tutor:', error);
    if (!error) {
      firmasTutorPersistido.set(tutorId, JSON.stringify(payload));
    }
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertPatientToSupabase(
  patient: Patient,
  cliente: ClienteSupabaseMinimo = supabase
): Promise<SyncResult> {
  // Columnas REALES de salud_animal_pacientes: tutor_id (uuid NOT NULL),
  // nombre, especie, raza, sexo, fecha_nacimiento, peso_kg, color,
  // notas. No existen owner_id, name, species, breed, sex, birth_date,
  // photo_url, status, weight_kg, alerts, weight_history ni
  // required_vaccines: foto, estado, alertas, historial de peso y
  // vacunas requeridas quedan solo en la sesión (la vista los devuelve
  // fijos al recargar). El id del paciente lo genera la base si el local
  // no es uuid, y se devuelve en SyncResult.id.
  if (!patient.name?.trim()) {
    return { success: false, error: 'Ingresa el nombre de la mascota.' };
  }
  if (!patient.ownerName?.trim()) {
    return {
      success: false,
      error: 'El tutor es obligatorio: elige uno existente o crea uno nuevo en esta alta.'
    };
  }
  const fechaNacimiento = sanitizeDateString(patient.birthDate);
  if (fechaNacimiento) {
    const hoy = new Date();
    const hoyTexto = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaNacimiento) || fechaNacimiento > hoyTexto) {
      return { success: false, error: 'La fecha de nacimiento no es válida o es futura.' };
    }
  }
  try {
    // tutor_id es NOT NULL: primero se asegura la fila del tutor.
    // - Tutor EXISTENTE (ownerId uuid elegido en el alta): se reutiliza
    //   esa misma fila tal cual, sin crear duplicados ni reescribir sus
    //   datos. Solo si la fila ya no existe se crea con ese uuid.
    // - Tutor NUEVO (ownerId local 'owner-...'): se crea la fila y se
    //   usa el uuid que genera la base.
    const tutorPayload = payloadTutorDePaciente(patient);
    let tutorId: string | null = esUuidReal(patient.ownerId) ? patient.ownerId.trim() : null;
    let tutorCreado = false;
    if (tutorId) {
      const { data: tutorExistente, error: tutorErr } = await cliente
        .from('salud_animal_tutores')
        .select('id, nombre, telefono, direccion')
        .eq('id', tutorId)
        .maybeSingle();
      if (tutorErr) {
        console.error('Supabase error checking existing tutor for patient:', tutorErr);
        return {
          success: false,
          error: `No se pudo verificar el tutor existente; no se creó ningún duplicado. ${extractErrorMessage(tutorErr) || ''}`.trim()
        };
      }
      if (tutorExistente?.id) {
        // Reutilización: la firma se siembra con lo que hay en la base
        // para no reescribir al tutor en guardados posteriores.
        firmasTutorPersistido.set(
          tutorId,
          JSON.stringify({
            nombre: tutorExistente.nombre || 'Tutor no especificado',
            telefono: tutorExistente.telefono || null,
            direccion: tutorExistente.direccion || null
          })
        );
      } else {
        const { error: crearErr } = await cliente
          .from('salud_animal_tutores')
          .insert({ ...tutorPayload, id: tutorId });
        if (crearErr) {
          console.error('Supabase error inserting tutor with given uuid:', crearErr);
          return { success: false, error: extractErrorMessage(crearErr) };
        }
        tutorCreado = true;
        firmasTutorPersistido.set(tutorId, JSON.stringify(tutorPayload));
      }
    } else {
      const { data: tutorData, error: tutorErr } = await cliente
        .from('salud_animal_tutores')
        .insert(tutorPayload)
        .select('id')
        .single();
      if (tutorErr || !tutorData?.id) {
        console.error('Supabase error inserting tutor for patient:', tutorErr);
        return { success: false, error: extractErrorMessage(tutorErr) };
      }
      tutorId = String(tutorData.id);
      tutorCreado = true;
      firmasTutorPersistido.set(tutorId, JSON.stringify(tutorPayload));
    }

    const payload: any = {
      ...payloadPaciente(patient),
      tutor_id: tutorId
    };
    if (esUuidReal(patient.id)) payload.id = patient.id.trim();
    const { data, error } = await cliente
      .from('salud_animal_pacientes')
      .insert(payload)
      .select('id')
      .single();
    if (error) {
      console.error('Supabase error inserting patient:', error);
      // Si el tutor se creó solo para este paciente y el paciente no se
      // pudo guardar, se quita el tutor huérfano (mejor esfuerzo). Un
      // tutor existente reutilizado nunca se borra.
      if (tutorCreado && tutorId) {
        await cliente.from('salud_animal_tutores').delete().eq('id', tutorId);
        firmasTutorPersistido.delete(tutorId);
      }
    } else if (data?.id) {
      // Solo la firma del paciente: la del tutor ya quedó sembrada con
      // lo que hay en la base (reutilizado) o con lo recién creado.
      firmasPacientePersistido.set(
        String(data.id),
        JSON.stringify({ ...payloadPaciente(patient), tutor_id: tutorId })
      );
    }
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined,
      // Sin error, tutorId es el uuid real del tutor (existente o recién
      // creado): se devuelve para que la sesión reemplace el ownerId local.
      ownerId: !error && tutorId ? tutorId : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updatePatientInSupabase(
  patient: Patient,
  cliente: ClienteSupabaseMinimo = supabase
): Promise<SyncResult> {
  // Mismas columnas reales que insertPatientToSupabase. Con id local
  // ('patient-...') no se escribe nada: el cambio queda en la sesión.
  // Solo se actualiza ESTE paciente (eq id) y, si cambió, SU tutor
  // (eq id): nunca se reescriben los demás pacientes ni tutores. Si el
  // payload es idéntico al último persistido en la sesión, la
  // escritura se omite (ver caché de firmas arriba).
  if (!esUuidReal(patient.id)) {
    return resultadoModoLocal('el paciente no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  const pacienteId = patient.id.trim();
  try {
    if (esUuidReal(patient.ownerId)) {
      const tutorId = patient.ownerId.trim();
      const tutorPayload = payloadTutorDePaciente(patient);
      if (firmasTutorPersistido.get(tutorId) !== JSON.stringify(tutorPayload)) {
        const { error: tutorErr } = await cliente
          .from('salud_animal_tutores')
          .update(tutorPayload)
          .eq('id', tutorId);
        if (tutorErr) {
          console.error('Supabase error updating tutor for patient update:', tutorErr);
          return { success: false, error: extractErrorMessage(tutorErr) };
        }
        firmasTutorPersistido.set(tutorId, JSON.stringify(tutorPayload));
      }
    }

    const payload = payloadPaciente(patient);
    if (firmasPacientePersistido.get(pacienteId) === JSON.stringify(payload)) {
      return { success: true, id: pacienteId };
    }
    const { error } = await cliente
      .from('salud_animal_pacientes')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('id', pacienteId);
    if (error) console.error('Supabase error updating patient:', error);
    if (!error) {
      firmasPacientePersistido.set(pacienteId, JSON.stringify(payload));
    }
    return { success: !error, error: extractErrorMessage(error), id: pacienteId };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export interface OpcionesGuardarConsulta {
  /** Cliente inyectable para pruebas; en producción el real. */
  cliente?: ClienteSupabaseMinimo;
  /**
   * user_key (usuario/correo del login) del veterinario que atiende,
   * si la UI lo conoce. Solo se guarda en veterinario_user_key si ese
   * perfil existe en salud_animal_pos_perfiles_trabajador (es FK).
   */
  veterinarioUserKey?: string;
}

/**
 * Resuelve la foto fija veterinario_* (migración 0005) de la consulta:
 * user_key solo si el perfil de trabajador existe (FK), nombre del
 * perfil o el capturado en la consulta, y cédula del perfil o la
 * capturada; si no hay cédula queda null y la receta usa la de
 * referencia. Nunca lanza: sin sesión o sin perfil, snapshot parcial.
 */
async function resolverSnapshotVeterinario(
  note: ClinicalNote,
  cliente: ClienteSupabaseMinimo,
  veterinarioUserKey?: string
): Promise<{
  veterinario_user_key: string | null;
  veterinario_nombre: string | null;
  veterinario_cedula: string | null;
}> {
  const candidatos: string[] = [];
  const agregar = (valor: unknown) => {
    if (typeof valor === 'string' && valor.trim() && !candidatos.includes(valor.trim())) {
      candidatos.push(valor.trim());
    }
  };
  agregar(veterinarioUserKey);
  try {
    const { data } = (await cliente.auth?.getSession()) || {};
    const user = data?.session?.user;
    agregar(user?.email);
    agregar(user?.user_metadata?.username);
    agregar(user?.app_metadata?.username);
  } catch {
    // Sin sesión de Supabase Auth el snapshot sale solo de la consulta.
  }

  let perfil: any = null;
  if (candidatos.length > 0) {
    try {
      const { data } = await cliente
        .from('salud_animal_pos_perfiles_trabajador')
        .select('user_key, nombre_mostrar, cedula_profesional')
        .in('user_key', candidatos)
        .limit(1);
      if (data && data.length > 0) perfil = data[0];
    } catch {
      perfil = null;
    }
  }

  return {
    veterinario_user_key: perfil ? String(perfil.user_key) : null,
    veterinario_nombre:
      (perfil?.nombre_mostrar ? String(perfil.nombre_mostrar) : undefined) ||
      note.vetName?.trim() ||
      null,
    veterinario_cedula:
      (perfil?.cedula_profesional ? String(perfil.cedula_profesional) : undefined) ||
      note.vetLicenseNumber?.trim() ||
      null
  };
}

/**
 * Guarda la consulta de forma SECUENCIAL sobre su propio uuid:
 *   1. Inserta la fila base y espera el uuid que devuelve la base.
 *   2. Actualiza ESA fila (eq id = uuid devuelto) con síntomas,
 *      recomendaciones, próxima cita, cita atendida y la foto fija
 *      veterinario_*.
 * Nunca se escribe sobre «la consulta más reciente del paciente»: esa
 * era la carrera que podía sobrescribir la consulta anterior cuando el
 * insert de App.tsx y la actualización de la vista corrían en paralelo.
 * Si el segundo paso falla, se devuelve success:false con el id de la
 * consulta ya creada y un error claro en español.
 *
 * Columnas REALES de salud_animal_consultas_clinicas: paciente_id
 * (uuid), fecha, motivo (NOT NULL), diagnostico, tratamiento,
 * peso_kg, temperatura_c, costo, pagado, y de la migración 0005
 * sintomas, recomendaciones, proxima_cita_id, veterinario_user_key,
 * veterinario_nombre, veterinario_cedula (cita_id es de la 0006). No
 * existen patient_id, date, vet_name, notes ni prescription (alias de
 * la vista vw_consultas_clinicas). El id lo genera la base (uuid); el
 * id local 'note-...' no se envía.
 */
export async function guardarConsultaClinicaSecuencial(
  note: ClinicalNote,
  opciones: OpcionesGuardarConsulta = {}
): Promise<SyncResult> {
  const cliente = opciones.cliente || supabase;
  if (!esUuidReal(note.patientId)) {
    return resultadoModoLocal('el paciente no tiene uuid de Supabase; la consulta quedó solo en esta sesión.');
  }
  try {
    // Paso 1: insert de la fila base, esperando el uuid devuelto.
    const payloadBase: any = {
      paciente_id: note.patientId.trim(),
      fecha: note.date || new Date().toISOString(),
      // motivo es la razón de la visita y es NOT NULL; el dominio no lo
      // captura por separado (notes es el diagnóstico, según la vista).
      motivo: 'Consulta clínica',
      diagnostico: note.notes || null,
      tratamiento: note.prescription || null
    };
    if (esUuidReal(note.id)) payloadBase.id = note.id.trim();
    const { data, error } = await cliente
      .from('salud_animal_consultas_clinicas')
      .insert(payloadBase)
      .select('id')
      .single();
    if (error || !data?.id) {
      console.error('Supabase error inserting clinical note:', error);
      return {
        success: false,
        error: `No se pudo guardar la consulta. ${extractErrorMessage(error) || ''}`.trim()
      };
    }
    const consultaId = String(data.id);

    // Paso 2: campos estructurados y snapshot sobre ESA fila.
    const veterinario = await resolverSnapshotVeterinario(
      note,
      cliente,
      opciones.veterinarioUserKey
    );
    const payloadCampos: any = {
      sintomas: note.sintomas?.trim() || null,
      recomendaciones: note.recomendaciones?.trim() || null,
      proxima_cita_id: esUuidReal(note.proximaCitaId) ? note.proximaCitaId!.trim() : null,
      cita_id: esUuidReal(note.citaId) ? note.citaId!.trim() : null,
      veterinario_user_key: veterinario.veterinario_user_key,
      veterinario_nombre: veterinario.veterinario_nombre,
      veterinario_cedula: veterinario.veterinario_cedula
    };
    let { error: errorCampos } = await cliente
      .from('salud_animal_consultas_clinicas')
      .update(payloadCampos)
      .eq('id', consultaId);
    if (errorCampos && esErrorColumnaFaltante(errorCampos)) {
      // Compatibilidad mientras la migración 0006 (cita_id) no esté
      // aplicada: se reintenta sin esa columna, sobre la misma fila.
      ({ error: errorCampos } = await cliente
        .from('salud_animal_consultas_clinicas')
        .update(sinColumnas(payloadCampos, ['cita_id']))
        .eq('id', consultaId));
    }
    if (errorCampos) {
      console.error('Supabase error updating clinical note fields:', errorCampos);
      return {
        success: false,
        id: consultaId,
        error:
          'La consulta se guardó, pero no se pudieron guardar los síntomas, ' +
          'las recomendaciones y los datos del veterinario. Complétalos desde ' +
          `la ficha del paciente. Detalle: ${extractErrorMessage(errorCampos) || 'error desconocido'}`
      };
    }
    return { success: true, id: consultaId };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertClinicalNoteToSupabase(
  note: ClinicalNote,
  opciones: OpcionesGuardarConsulta = {}
): Promise<SyncResult> {
  return guardarConsultaClinicaSecuencial(note, opciones);
}

export async function updateClinicalNoteInSupabase(id: string, noteData: Partial<ClinicalNote>): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la consulta no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    const payload: any = {};
    if (noteData.notes !== undefined) payload.diagnostico = noteData.notes;
    // veterinario_nombre es columna de la migración 0005 (antes no
    // existía ninguna columna de veterinario en la tabla).
    if (noteData.vetName !== undefined) payload.veterinario_nombre = noteData.vetName || null;
    if (noteData.vetLicenseNumber !== undefined) payload.veterinario_cedula = noteData.vetLicenseNumber || null;
    if (noteData.prescription !== undefined) payload.tratamiento = noteData.prescription || null;
    if (noteData.sintomas !== undefined) payload.sintomas = noteData.sintomas || null;
    if (noteData.recomendaciones !== undefined) payload.recomendaciones = noteData.recomendaciones || null;
    if (noteData.citaId !== undefined) payload.cita_id = esUuidReal(noteData.citaId) ? noteData.citaId.trim() : null;
    if (noteData.proximaCitaId !== undefined) payload.proxima_cita_id = esUuidReal(noteData.proximaCitaId) ? noteData.proximaCitaId.trim() : null;

    let { error } = await supabase.from('salud_animal_consultas_clinicas').update(payload).eq('id', id.trim());
    if (error && esErrorColumnaFaltante(error)) {
      ({ error } = await supabase.from('salud_animal_consultas_clinicas')
        .update(sinColumnas(payload, ['veterinario_nombre', 'veterinario_cedula', 'sintomas', 'recomendaciones', 'cita_id', 'proxima_cita_id']))
        .eq('id', id.trim()));
    }
    if (error) console.error('Supabase error updating clinical note:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteClinicalNoteFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la consulta no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_consultas_clinicas').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting clinical note:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertMedicalAppointmentToSupabase(appt: MedicalAppointment): Promise<SyncResult> {
  // Columnas REALES de salud_animal_turnos_clinica: paciente_id (uuid),
  // fecha (date), hora (text 'HH:MM'), veterinario, motivo, estado,
  // notas, source y whatsapp_phone (migración 0004; no existe
  // "origen"). No existen patient_id, date, time, vet_name, reason ni
  // status (alias de la vista vw_turnos_clinica). El id lo genera la
  // base (uuid) y se devuelve: es el valor que debe guardarse como
  // proxima_cita_id en la consulta, nunca el id local 'app-...'.
  if (appt.patientId && !esUuidReal(appt.patientId)) {
    return resultadoModoLocal('el paciente no tiene uuid de Supabase; la cita quedó solo en esta sesión.');
  }
  try {
    const payload: any = {
      paciente_id: esUuidReal(appt.patientId) ? appt.patientId.trim() : null,
      fecha: sanitizeDateString(appt.date) || new Date().toISOString().substring(0, 10),
      hora: appt.time,
      veterinario: appt.vetName || 'Veterinaria',
      motivo: appt.reason || 'Consulta',
      estado: appt.status || 'pending',
      notas: appt.notes || null,
      source: appt.source || 'veterinario',
      whatsapp_phone: appt.whatsappPhone || appt.tutorPhone || null,
      duracion_min: appt.durationMinutes || 60,
      tutor_nombre: appt.tutorName || appt.ownerName || null,
      tutor_telefono: appt.tutorPhone || appt.whatsappPhone || null,
      mascota_nombre: appt.petNameSnapshot || appt.patientName || null,
      especie: appt.speciesSnapshot || appt.species || null,
      raza: appt.breedSnapshot || appt.breed || null,
      cliente_provisional: Boolean(appt.isProvisionalClient)
    };
    if (esUuidReal(appt.id)) payload.id = appt.id.trim();
    let { data, error } = await supabase
      .from('salud_animal_turnos_clinica')
      .insert(payload)
      .select('id')
      .single();
    if (error && (esErrorColumnaFaltante(error) || String(error.message || '').toLowerCase().includes('source'))) {
      const compatible = sinColumnas(payload, ['duracion_min', 'tutor_nombre', 'tutor_telefono', 'mascota_nombre', 'especie', 'raza', 'cliente_provisional']);
      if (!['pagina', 'whatsapp'].includes(compatible.source)) compatible.source = 'pagina';
      ({ data, error } = await supabase
        .from('salud_animal_turnos_clinica')
        .insert(compatible)
        .select('id')
        .single());
    }
    if (error) console.error('Supabase error inserting medical appointment:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertGroomingAppointmentToSupabase(appt: GroomingAppointment): Promise<SyncResult> {
  // Columnas REALES de salud_animal_turnos_peluqueria: paciente_id
  // (uuid), servicio, fecha (date), hora (text 'HH:MM'), duracion_min,
  // precio, estado, notas. No existen patient_id, service_name, date,
  // time, duration_minutes, price, status ni notes (alias de la vista
  // vw_turnos_peluqueria). El id lo genera la base si el local no es
  // uuid, y se devuelve en SyncResult.id.
  if (appt.patientId && !esUuidReal(appt.patientId)) {
    return resultadoModoLocal('el paciente no tiene uuid de Supabase; la cita de peluquería quedó solo en esta sesión.');
  }
  try {
    const payload: any = {
      paciente_id: esUuidReal(appt.patientId) ? appt.patientId.trim() : null,
      servicio: appt.serviceName || 'Peluquería',
      fecha: sanitizeDateString(appt.date) || new Date().toISOString().substring(0, 10),
      hora: appt.time,
      duracion_min: appt.durationMinutes || 45,
      precio: appt.price ?? 0,
      estado: appt.status || 'pending',
      notas: appt.notes || null
    };
    if (esUuidReal(appt.id)) payload.id = appt.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_turnos_peluqueria')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting grooming appointment:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateMedicalAppointmentInSupabase(
  id: string,
  updates: Partial<MedicalAppointment>
): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la cita no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    // Columnas reales: estado, fecha, hora, veterinario, motivo, notas.
    const payload: any = {};
    if (updates.status) payload.estado = updates.status;
    if (updates.date) payload.fecha = sanitizeDateString(updates.date);
    if (updates.time) payload.hora = updates.time;
    if (updates.vetName) payload.veterinario = updates.vetName;
    if (updates.reason) payload.motivo = updates.reason;
    if (updates.notes !== undefined) payload.notas = updates.notes || null;
    if (updates.durationMinutes !== undefined) payload.duracion_min = updates.durationMinutes;
    if (updates.source !== undefined) payload.source = updates.source;
    if (updates.whatsappPhone !== undefined) payload.whatsapp_phone = updates.whatsappPhone || null;

    let { error } = await supabase.from('salud_animal_turnos_clinica').update(payload).eq('id', id.trim());
    if (error && (esErrorColumnaFaltante(error) || String(error.message || '').toLowerCase().includes('source'))) {
      const compatible = sinColumnas(payload, ['duracion_min']);
      if (compatible.source && !['pagina', 'whatsapp'].includes(compatible.source)) compatible.source = 'pagina';
      ({ error } = await supabase.from('salud_animal_turnos_clinica').update(compatible).eq('id', id.trim()));
    }
    if (error) console.error('Supabase error updating medical appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateGroomingAppointmentInSupabase(
  id: string,
  updates: Partial<GroomingAppointment>
): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la cita de peluquería no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    // Columnas reales: paciente_id, servicio, fecha, hora, duracion_min,
    // precio, estado, notas.
    const payload: any = {};
    if (esUuidReal(updates.patientId)) payload.paciente_id = updates.patientId!.trim();
    if (updates.status) payload.estado = updates.status;
    if (updates.date) payload.fecha = sanitizeDateString(updates.date);
    if (updates.time) payload.hora = updates.time;
    if (updates.serviceName) payload.servicio = updates.serviceName;
    if (updates.durationMinutes !== undefined) payload.duracion_min = updates.durationMinutes;
    if (updates.price !== undefined) payload.precio = updates.price;
    if (updates.notes !== undefined) payload.notas = updates.notes || null;

    const { error } = await supabase.from('salud_animal_turnos_peluqueria').update(payload).eq('id', id.trim());
    if (error) console.error('Supabase error updating grooming appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteMedicalAppointmentFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la cita no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_turnos_clinica').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting medical appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteGroomingAppointmentFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la cita de peluquería no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_turnos_peluqueria').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting grooming appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}


export async function upsertProductToSupabase(prod: Product): Promise<SyncResult> {
  // Columnas REALES de salud_animal_productos: nombre, categoria,
  // precio_venta, costo, stock, stock_minimo. NO tiene sku, name,
  // category, price ni barcode (la vista vw_productos devuelve sku y
  // barcode como NULL fijo). El id es uuid: un id local no se envía y
  // la base genera el definitivo.
  try {
    const payload: any = {
      nombre: prod.name,
      categoria: prod.category,
      precio_venta: prod.price,
      stock: prod.currentStock,
      stock_minimo: prod.minStock
    };
    if (esUuidReal(prod.id)) payload.id = prod.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_productos')
      .upsert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error upserting product:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertProductToSupabase(prod: Product): Promise<SyncResult> {
  return upsertProductToSupabase(prod);
}

export async function updateProductInSupabase(id: string, prod: Partial<Product>): Promise<SyncResult> {
  try {
    // Columnas reales: nombre, categoria, precio_venta, stock,
    // stock_minimo. sku/barcode/price_last_updated no existen en la
    // tabla y no se envían.
    const payload: any = {};
    if (prod.name !== undefined) payload.nombre = prod.name;
    if (prod.category !== undefined) payload.categoria = prod.category;
    if (prod.currentStock !== undefined) payload.stock = prod.currentStock;
    if (prod.minStock !== undefined) payload.stock_minimo = prod.minStock;
    if (prod.price !== undefined) payload.precio_venta = prod.price;

    // If full product properties are present, use upsert to guarantee insertion if table is empty
    if (prod.name && prod.category) {
      return upsertProductToSupabase({ id, ...prod } as Product);
    }

    if (!esUuidReal(id)) {
      return resultadoModoLocal('el producto no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
    }
    const { error } = await supabase.from('salud_animal_productos').update(payload).eq('id', id.trim());
    if (error) console.error('Supabase error updating product:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteProductFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('el producto no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_productos').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting product:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertVaccineCatalogItemToSupabase(item: VaccineCatalogItem): Promise<SyncResult> {
  // Columnas REALES de salud_animal_vacunas_catalogo: nombre,
  // descripcion, especie (default 'Perro'), dosis_recomendadas,
  // intervalo_dias, precio. No existen name ni frequency_days. El
  // dominio solo trae nombre y frecuencia: especie, dosis y precio
  // quedan con los defaults de la base. El id lo genera la base si el
  // local no es uuid, y se devuelve en SyncResult.id.
  try {
    const payload: any = {
      nombre: item.name,
      intervalo_dias: item.frequencyDays
    };
    if (esUuidReal(item.id)) payload.id = item.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_vacunas_catalogo')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting vaccine catalog item:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateVaccineCatalogItemInSupabase(id: string, item: Partial<VaccineCatalogItem>): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la vacuna del catálogo no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    const payload: any = {};
    if (item.name !== undefined) payload.nombre = item.name;
    if (item.frequencyDays !== undefined) payload.intervalo_dias = item.frequencyDays;

    const { error } = await supabase.from('salud_animal_vacunas_catalogo').update(payload).eq('id', id.trim());
    if (error) console.error('Supabase error updating vaccine catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteVaccineCatalogItemFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la vacuna del catálogo no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_vacunas_catalogo').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting vaccine catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertVaccineDosisToSupabase(dosis: VaccineDosis): Promise<SyncResult> {
  // Columnas REALES de salud_animal_dosis_vacunas: paciente_id y
  // vacuna_id (uuid NOT NULL), fecha_aplicacion, fecha_proxima, lote,
  // veterinario, costo, pagado. No existen patient_id, vaccine_id,
  // vaccine_name, application_date, expiration_date, vet_name, batch ni
  // status (alias de la vista vw_dosis_vacunas; el estado lo calcula el
  // dominio desde fecha_proxima). Sin uuid de paciente o de vacuna del
  // catálogo no hay fila que referenciar: queda en modo local.
  if (!esUuidReal(dosis.patientId) || !esUuidReal(dosis.vaccineId)) {
    return resultadoModoLocal('el paciente o la vacuna no tienen uuid de Supabase; la dosis quedó solo en esta sesión.');
  }
  try {
    const payload: any = {
      paciente_id: dosis.patientId.trim(),
      vacuna_id: dosis.vaccineId.trim(),
      fecha_aplicacion: sanitizeDateString(dosis.applicationDate) || new Date().toISOString().substring(0, 10),
      fecha_proxima: sanitizeDateString(dosis.expirationDate),
      lote: dosis.batch || null,
      veterinario: dosis.vetName || null
    };
    if (esUuidReal(dosis.id)) payload.id = dosis.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_dosis_vacunas')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting vaccine dosis:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteVaccineDosisFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la dosis no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_dosis_vacunas').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting vaccine dosis:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteVaccineDosesByPatientAndVaccineFromSupabase(patientId: string, vaccineName: string): Promise<SyncResult> {
  // La tabla real no guarda el nombre de la vacuna (vaccine_name era del
  // esquema del repo): se resuelve el vacuna_id buscando el nombre en
  // el catálogo y se borra por paciente_id + vacuna_id.
  if (!esUuidReal(patientId)) {
    return resultadoModoLocal('el paciente no tiene uuid de Supabase; las dosis se quitaron solo de esta sesión.');
  }
  try {
    const { data: catalogo, error: catalogoErr } = await supabase
      .from('salud_animal_vacunas_catalogo')
      .select('id, nombre');
    if (catalogoErr) {
      console.error('Supabase error reading vaccine catalog:', catalogoErr);
      return { success: false, error: extractErrorMessage(catalogoErr) };
    }
    const nombreBuscado = vaccineName.trim().toLowerCase();
    const vacunaIds = (catalogo || [])
      .filter((v: any) => String(v.nombre || '').trim().toLowerCase() === nombreBuscado)
      .map((v: any) => String(v.id));
    if (vacunaIds.length === 0) {
      // La vacuna no existe en el catálogo de la base, así que ninguna
      // dosis guardada puede referenciarla: no hay nada que borrar.
      return { success: true };
    }
    const { error } = await supabase
      .from('salud_animal_dosis_vacunas')
      .delete()
      .eq('paciente_id', patientId.trim())
      .in('vacuna_id', vacunaIds);
    if (error) console.error('Supabase error deleting vaccine doses for patient and vaccine:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertServiceCatalogItemToSupabase(item: ServiceCatalogItem): Promise<SyncResult> {
  // Columnas REALES de salud_animal_catalogo_servicios: nombre,
  // descripcion, precio, duracion_min, activo. NO tiene category,
  // name, price, quantity ni is_active. El id es uuid y lo genera la
  // base si el local no es uuid.
  try {
    const payload: any = {
      nombre: item.name,
      descripcion: item.description || null,
      precio: item.price,
      activo: item.isActive !== false
    };
    if (esUuidReal(item.id)) payload.id = item.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_catalogo_servicios')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting service catalog item:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateServiceCatalogItemInSupabase(id: string, item: Partial<ServiceCatalogItem>): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('el servicio no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    const payload: any = {};
    if (item.name !== undefined) payload.nombre = item.name;
    if (item.description !== undefined) payload.descripcion = item.description || null;
    if (item.isActive !== undefined) payload.activo = item.isActive;
    if (item.price !== undefined) payload.precio = item.price;

    const { error } = await supabase.from('salud_animal_catalogo_servicios').update(payload).eq('id', id.trim());
    if (error) console.error('Supabase error updating service catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteServiceCatalogItemFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('el servicio no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_catalogo_servicios').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting service catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertSupplierBillToSupabase(bill: SupplierBill): Promise<SyncResult> {
  // Columnas REALES de salud_animal_facturas_proveedores: proveedor,
  // folio, monto, fecha, fecha_vencimiento, pagada. No existen
  // supplier_name, cuit, razon_social, linea_negocio, document_type,
  // invoice_number, date, payment_date, subtotal, tax_amount,
  // perceptions, currency, amount, items_count, status, voucher_name,
  // voucher_url ni items: esos datos del dominio quedan solo en la
  // sesión (la vista vw_facturas_proveedores los devuelve fijos). El id
  // lo genera la base si el local no es uuid, y se devuelve.
  try {
    const payload: any = {
      proveedor: bill.supplierName || 'Proveedor no especificado',
      folio: bill.invoiceNumber || null,
      monto: bill.amount || bill.subtotal || 0,
      fecha: sanitizeDateString(bill.date) || new Date().toISOString().substring(0, 10),
      fecha_vencimiento: sanitizeDateString(bill.paymentDate),
      pagada: bill.status === 'paid'
    };
    if (esUuidReal(bill.id)) payload.id = bill.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_facturas_proveedores')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting supplier bill:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateSupplierBillInSupabase(id: string, bill: Partial<SupplierBill>): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la factura de proveedor no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    // Columnas reales: proveedor, folio, monto, fecha,
    // fecha_vencimiento, pagada. El resto del dominio no tiene columna
    // y no se envía.
    const payload: any = {};
    if (bill.supplierName !== undefined) payload.proveedor = bill.supplierName;
    if (bill.invoiceNumber !== undefined) payload.folio = bill.invoiceNumber || null;
    if (bill.amount !== undefined) payload.monto = bill.amount;
    else if (bill.subtotal !== undefined) payload.monto = bill.subtotal;
    if (bill.date !== undefined) {
      const fecha = sanitizeDateString(bill.date);
      if (fecha) payload.fecha = fecha;
    }
    if (bill.paymentDate !== undefined) payload.fecha_vencimiento = sanitizeDateString(bill.paymentDate);
    if (bill.status !== undefined) payload.pagada = bill.status === 'paid';

    const { error } = await supabase.from('salud_animal_facturas_proveedores').update(payload).eq('id', id.trim());
    if (error) console.error('Supabase error updating supplier bill:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function uploadInvoiceVoucherToSupabase(file: File): Promise<{ voucherName: string; voucherUrl: string } | null> {
  try {
    const fileExt = file.name.split('.').pop() || 'pdf';
    const cleanFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${fileExt}`;
    const filePath = `facturas/${cleanFileName}`;

    const { data, error } = await supabase.storage
      .from('veterinaria-archivos')
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false
      });

    if (error) {
      console.error('Error uploading invoice voucher to Supabase Storage:', error);
      return null;
    }

    const { data: publicUrlData } = supabase.storage
      .from('veterinaria-archivos')
      .getPublicUrl(data.path);

    return {
      voucherName: file.name,
      voucherUrl: publicUrlData.publicUrl
    };
  } catch (err) {
    console.error('Exception uploading invoice voucher to Supabase Storage:', err);
    return null;
  }
}

export async function deleteSupplierBillFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('la factura de proveedor no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_facturas_proveedores').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting supplier bill:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteSupplierPaymentsForBillFromSupabase(billId: string, invoiceNumber?: string): Promise<SyncResult> {
  // Columnas REALES de salud_animal_pagos_proveedores: factura_id (uuid)
  // y folio_factura. No existen bill_id ni bill_invoice_number.
  const porFactura = esUuidReal(billId);
  const porFolio = Boolean(invoiceNumber && invoiceNumber.trim());
  if (!porFactura && !porFolio) {
    return resultadoModoLocal('la factura no tiene uuid ni folio en Supabase; sus pagos se quitaron solo de esta sesión.');
  }
  try {
    let primerError: any = null;
    if (porFactura) {
      const { error } = await supabase
        .from('salud_animal_pagos_proveedores')
        .delete()
        .eq('factura_id', billId.trim());
      if (error) primerError = error;
    }
    if (porFolio) {
      const { error } = await supabase
        .from('salud_animal_pagos_proveedores')
        .delete()
        .eq('folio_factura', invoiceNumber!.trim());
      if (error && !primerError) primerError = error;
    }
    if (primerError) console.error('Supabase error deleting supplier payments for bill:', primerError);
    return { success: !primerError, error: extractErrorMessage(primerError) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertSupplierQuoteToSupabase(quote: SupplierQuote): Promise<SyncResult> {
  // Columnas REALES de salud_animal_presupuestos_proveedores: proveedor,
  // titulo, fecha, monto, estado. No existen supplier_name, title, date,
  // amount ni status. El id lo genera la base si el local no es uuid.
  try {
    const payload: any = {
      proveedor: quote.supplierName || 'Proveedor no especificado',
      titulo: quote.title || 'Presupuesto',
      fecha: sanitizeDateString(quote.date) || new Date().toISOString().substring(0, 10),
      monto: quote.amount ?? 0,
      estado: quote.status || 'draft'
    };
    if (esUuidReal(quote.id)) payload.id = quote.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_presupuestos_proveedores')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting supplier quote:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertExpenseToSupabase(expense: ExpenseRecord): Promise<SyncResult> {
  // Columnas REALES de salud_animal_gastos: concepto, categoria, monto,
  // fecha, proveedor, comprobante. No existen category, description,
  // amount, date, month_key, responsible, allocation, payment_method,
  // note, voucher_file, voucher_url ni status: responsable, asignación,
  // método de pago y nota quedan solo en la sesión. El id lo genera la
  // base si el local no es uuid, y se devuelve.
  try {
    const payload: any = {
      concepto: expense.description || 'Gasto',
      categoria: expense.category || null,
      monto: expense.amount ?? 0,
      fecha: sanitizeDateString(expense.date) || new Date().toISOString().substring(0, 10),
      comprobante: expense.voucherUrl || null
    };
    if (esUuidReal(expense.id)) payload.id = expense.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_gastos')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting expense:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateExpenseInSupabase(id: string, expense: Omit<ExpenseRecord, 'id'>): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('el gasto no tiene uuid de Supabase; el cambio quedó solo en esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_gastos').update({
      concepto: expense.description || 'Gasto',
      categoria: expense.category || null,
      monto: expense.amount ?? 0,
      fecha: sanitizeDateString(expense.date) || new Date().toISOString().substring(0, 10),
      comprobante: expense.voucherUrl || null
    }).eq('id', id.trim());

    if (error) console.error('Supabase error updating expense:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteExpenseFromSupabase(id: string): Promise<SyncResult> {
  if (!esUuidReal(id)) {
    return resultadoModoLocal('el gasto no tiene uuid de Supabase; se quitó solo de esta sesión.');
  }
  try {
    const { error } = await supabase.from('salud_animal_gastos').delete().eq('id', id.trim());
    if (error) console.error('Supabase error deleting expense:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertReceiptToSupabase(receipt: BillReceipt): Promise<SyncResult> {
  // Columnas REALES de salud_animal_recibos: folio, tutor_id,
  // paciente_id, concepto, monto, metodo_pago, fecha (timestamptz),
  // terminal_folio. No existen patient_id, date, document_type,
  // invoice_number, subtotal, tax_amount, currency, total_amount ni
  // payment_method. El dominio no trae tutor_id (solo ownerName), así
  // que va NULL; paciente_id solo si el paciente ya tiene uuid. El
  // concepto se arma con las descripciones de los renglones. El id lo
  // genera la base si el local no es uuid, y se devuelve.
  try {
    const concepto = (receipt.items || [])
      .map(item => item.description)
      .filter(Boolean)
      .join(', ');
    const payload: any = {
      folio: receipt.receiptNumber || receipt.id,
      tutor_id: null,
      paciente_id: esUuidReal(receipt.patientId) ? receipt.patientId!.trim() : null,
      concepto: concepto || 'Venta / servicio veterinario',
      monto: receipt.totalAmount || receipt.total || receipt.subtotal || 0,
      metodo_pago: receipt.paymentMethod || null,
      fecha: receipt.date || new Date().toISOString(),
      terminal_folio: receipt.terminalFolio || null
    };
    if (esUuidReal(receipt.id)) payload.id = receipt.id.trim();
    const { data: headerData, error: headerErr } = await supabase
      .from('salud_animal_recibos')
      .insert(payload)
      .select('id')
      .single();

    if (headerErr || !headerData?.id) {
      console.error('Supabase error inserting receipt header:', headerErr);
      return { success: false, error: extractErrorMessage(headerErr) };
    }
    const reciboId = String(headerData.id);

    if (receipt.items && receipt.items.length > 0) {
      // Columnas REALES de salud_animal_detalle_recibos: recibo_id,
      // producto_id, servicio_id, descripcion, cantidad,
      // precio_unitario, subtotal. producto_id/servicio_id solo si la
      // referencia ya es uuid (un id local no se puede referenciar).
      const itemsToInsert = receipt.items.map(item => {
        const fila: any = {
          recibo_id: reciboId,
          producto_id: item.type === 'product' && esUuidReal(item.referenceId) ? item.referenceId!.trim() : null,
          servicio_id: item.type === 'service' && esUuidReal(item.referenceId) ? item.referenceId!.trim() : null,
          descripcion: item.description || 'Concepto',
          cantidad: item.quantity || 1,
          precio_unitario: item.unitPrice ?? 0,
          subtotal: item.subtotal || ((item.quantity || 1) * (item.unitPrice ?? 0))
        };
        if (esUuidReal(item.id)) fila.id = item.id.trim();
        return fila;
      });

      const { error: itemErr } = await supabase.from('salud_animal_detalle_recibos').insert(itemsToInsert);
      if (itemErr) {
        console.error('Supabase error inserting receipt items:', itemErr);
        return { success: false, error: extractErrorMessage(itemErr), id: reciboId };
      }
    }

    return { success: true, id: reciboId };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function fetchSupplierPaymentsFromSupabase(): Promise<SupplierPayment[]> {
  try {
    const { data, error } = await supabase.from('salud_animal_vw_pagos_proveedores').select('*');
    if (error) {
      console.warn('Cannot fetch supplier payments from DB view, trying physical table:', error);
      const { data: raw, error: rawErr } = await supabase.from('salud_animal_pagos_proveedores').select('*');
      if (rawErr) {
        console.error('Error fetching supplier payments:', rawErr);
        return [];
      }
      return (raw || []).map(mapRowToSupplierPayment);
    }
    return (data || []).map(mapRowToSupplierPayment);
  } catch (err) {
    console.error('Exception fetching supplier payments:', err);
    return [];
  }
}

export async function insertSupplierPaymentToSupabase(payment: SupplierPayment): Promise<SyncResult> {
  // Columnas REALES de salud_animal_pagos_proveedores: factura_id,
  // folio_factura, proveedor, fecha, monto, metodo_pago, nota,
  // comprobante_nombre, comprobante_url. No existen bill_id,
  // bill_invoice_number, supplier_name, date, amount, payment_method,
  // note, voucher_name ni voucher_url. factura_id solo si la factura ya
  // tiene uuid; si no, el pago se vincula por folio_factura. El id lo
  // genera la base si el local no es uuid, y se devuelve.
  try {
    const payload: any = {
      factura_id: esUuidReal(payment.billId) ? payment.billId.trim() : null,
      folio_factura: payment.billInvoiceNumber || null,
      proveedor: payment.supplierName || null,
      fecha: sanitizeDateString(payment.date),
      monto: payment.amount ?? 0,
      metodo_pago: payment.paymentMethod || null,
      nota: payment.note || null,
      comprobante_nombre: payment.voucherName || null,
      comprobante_url: payment.voucherUrl || null
    };
    if (esUuidReal(payment.id)) payload.id = payment.id.trim();
    const { data, error } = await supabase
      .from('salud_animal_pagos_proveedores')
      .insert(payload)
      .select('id')
      .single();
    if (error) console.error('Supabase error inserting supplier payment:', error);
    return {
      success: !error,
      error: extractErrorMessage(error),
      id: data?.id ? String(data.id) : undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function uploadVoucherToSupabase(file: File): Promise<{ voucherName: string; voucherUrl: string } | null> {
  try {
    const fileExt = file.name.split('.').pop() || 'pdf';
    const cleanFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${fileExt}`;
    const filePath = `comprobantes/${cleanFileName}`;

    const { data, error } = await supabase.storage
      .from('veterinaria-archivos')
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false
      });

    if (error) {
      console.error('Error uploading voucher to Supabase Storage:', error);
      return null;
    }

    const { data: publicUrlData } = supabase.storage
      .from('veterinaria-archivos')
      .getPublicUrl(data.path);

    return {
      voucherName: file.name,
      voucherUrl: publicUrlData.publicUrl
    };
  } catch (err) {
    console.error('Exception uploading voucher to Supabase Storage:', err);
    return null;
  }
}

export async function uploadConsultationAttachmentToSupabase(file: File): Promise<{ fileName: string; fileUrl: string } | null> {
  try {
    const fileExt = file.name.split('.').pop() || 'pdf';
    const cleanFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${fileExt}`;
    const filePath = `consultas/${cleanFileName}`;

    const { data, error } = await supabase.storage
      .from('veterinaria-archivos')
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false
      });

    if (error) {
      console.error('Error uploading consultation attachment to Supabase Storage:', error);
      return null;
    }

    const { data: publicUrlData } = supabase.storage
      .from('veterinaria-archivos')
      .getPublicUrl(data.path);

    return {
      fileName: file.name,
      fileUrl: publicUrlData.publicUrl
    };
  } catch (err) {
    console.error('Exception uploading consultation attachment to Supabase Storage:', err);
    return null;
  }
}

export async function uploadPrescriptionToSupabase(fileOrBlob: File | Blob, originalName?: string): Promise<{ fileName: string; fileUrl: string } | null> {
  try {
    const name = originalName || (fileOrBlob instanceof File ? fileOrBlob.name : `receta_${Date.now()}.pdf`);
    const fileExt = name.split('.').pop() || 'pdf';
    const cleanFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${fileExt}`;
    const filePath = `recetas/${cleanFileName}`;

    const { data, error } = await supabase.storage
      .from('veterinaria-archivos')
      .upload(filePath, fileOrBlob, {
        cacheControl: '3600',
        upsert: false
      });

    if (error) {
      console.error('Error uploading prescription to Supabase Storage:', error);
      return null;
    }

    const { data: publicUrlData } = supabase.storage
      .from('veterinaria-archivos')
      .getPublicUrl(data.path);

    return {
      fileName: name,
      fileUrl: publicUrlData.publicUrl
    };
  } catch (err) {
    console.error('Exception uploading prescription to Supabase Storage:', err);
    return null;
  }
}
