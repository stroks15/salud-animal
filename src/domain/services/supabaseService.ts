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

// =============================================================================
// MAPPERS: Transform DB View Rows to Domain Models
// =============================================================================

export function mapRowToPatient(row: any): Patient {
  return {
    id: String(row.id || ''),
    ownerId: String(row.ownerId || row.owner_id || ''),
    ownerName: String(row.ownerName || row.owner_name || 'Tutor no especificado'),
    ownerPhone: row.ownerPhone || row.owner_phone || '',
    name: String(row.name || ''),
    species: row.species || 'Canino',
    breed: String(row.breed || ''),
    sex: row.sex || 'Macho',
    birthDate: String(row.birthDate || row.birth_date || ''),
    photoUrl: row.photoUrl || row.photo_url || undefined,
    status: row.status || 'active',
    weightKg: Number(row.weightKg ?? row.weight_kg ?? 0),
    alerts: Array.isArray(row.alerts) ? row.alerts : [],
    weightHistory: Array.isArray(row.weightHistory) ? row.weightHistory : (Array.isArray(row.weight_history) ? row.weight_history : []),
    requiredVaccines: Array.isArray(row.requiredVaccines || row.required_vaccines) ? (row.requiredVaccines || row.required_vaccines) : []
  };
}

export function mapRowToClinicalNote(row: any): ClinicalNote {
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.patient_id || ''),
    date: String(row.date || new Date().toISOString()),
    vetName: String(row.vetName || row.vet_name || ''),
    notes: String(row.notes || ''),
    prescription: row.prescription || undefined,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    attachmentUrls: Array.isArray(row.attachmentUrls || row.attachment_urls) ? (row.attachmentUrls || row.attachment_urls) : undefined,
    prescriptionUrl: row.prescriptionUrl || row.prescription_url || undefined
  };
}

export function mapRowToVaccineCatalogItem(row: any): VaccineCatalogItem {
  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    frequencyDays: Number(row.frequencyDays ?? row.frequency_days ?? 365)
  };
}

export function mapRowToVaccineDosis(row: any): VaccineDosis {
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.patient_id || ''),
    vaccineId: String(row.vaccineId || row.vaccine_id || ''),
    vaccineName: String(row.vaccineName || row.vaccine_name || ''),
    applicationDate: String(row.applicationDate || row.application_date || ''),
    expirationDate: String(row.expirationDate || row.expiration_date || ''),
    vetName: String(row.vetName || row.vet_name || ''),
    batch: row.batch || undefined,
    status: row.status || 'ok'
  };
}

export function mapRowToMedicalAppointment(row: any): MedicalAppointment {
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.patient_id || ''),
    patientName: String(row.patientName || row.patient_name || 'Paciente'),
    species: row.species || 'Canino',
    breed: String(row.breed || ''),
    ownerName: String(row.ownerName || row.owner_name || 'Tutor'),
    vetName: String(row.vetName || row.vet_name || ''),
    date: String(row.date || ''),
    time: String(row.time || ''),
    reason: String(row.reason || ''),
    status: row.status || 'pending',
    notes: row.notes || undefined
  };
}

export function mapRowToGroomingAppointment(row: any): GroomingAppointment {
  return {
    id: String(row.id || ''),
    patientId: String(row.patientId || row.patient_id || ''),
    patientName: String(row.patientName || row.patient_name || 'Paciente'),
    species: row.species || 'Canino',
    breed: String(row.breed || ''),
    ownerName: String(row.ownerName || row.owner_name || 'Tutor'),
    serviceId: String(row.serviceId || row.service_id || 'serv-1'),
    serviceName: String(row.serviceName || row.service_name || 'Peluquería'),
    date: String(row.date || ''),
    time: String(row.time || ''),
    durationMinutes: Number(row.durationMinutes ?? row.duration_minutes ?? 45),
    price: Number(row.price ?? 0),
    status: row.status || 'pending',
    notes: row.notes || undefined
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
  return {
    id: String(row.id || ''),
    category: row.category || 'clinica',
    name: String(row.name || ''),
    description: String(row.description || ''),
    quantity: Number(row.quantity ?? 1),
    isActive: Boolean(row.isActive ?? row.is_active ?? true),
    price: Number(row.price ?? 0),
    priceLastUpdated: String(row.priceLastUpdated || row.price_last_updated || new Date().toISOString().substring(0, 10)),
    lastSoldAt: row.lastSoldAt || row.last_sold_at || undefined
  };
}

export function mapRowToBillReceipt(row: any): BillReceipt {
  return {
    id: String(row.id || ''),
    receiptNumber: String(row.receiptNumber || row.invoiceNumber || row.receipt_number || row.invoice_number || row.id || ''),
    documentType: row.documentType || row.document_type || 'factura',
    emitFactura: Boolean(row.emitFactura ?? row.emit_factura ?? row.emitAfip ?? row.emit_afip ?? false),
    fiscalFolio: row.fiscalFolio || row.fiscal_folio || row.afipCae || row.afip_cae || undefined,
    fiscalFolioVigencia: row.fiscalFolioVigencia || row.fiscal_folio_vigencia || row.afipCaeExpiration || row.afip_cae_expiration || undefined,
    date: String(row.date || new Date().toISOString()),
    patientId: row.patientId || row.patient_id || undefined,
    patientName: row.patientName || row.patient_name || undefined,
    ownerName: row.ownerName || row.owner_name || undefined,
    paymentMethod: row.paymentMethod || row.payment_method || 'efectivo',
    items: Array.isArray(row.items) ? row.items : [],
    subtotal: Number(row.subtotal ?? 0),
    discountTotal: Number(row.discountTotal ?? row.discount_total ?? 0),
    taxAmount: Number(row.taxAmount ?? row.tax_amount ?? 0),
    total: Number(row.total ?? row.totalAmount ?? row.total_amount ?? 0),
    totalAmount: Number(row.totalAmount ?? row.total_amount ?? row.total ?? 0)
  };
}

export function mapRowToSupplierBill(row: any): SupplierBill {
  return {
    id: String(row.id || ''),
    supplierName: String(row.supplierName || row.supplier_name || ''),
    cuit: row.cuit || undefined,
    razonSocial: row.razonSocial || row.razon_social || undefined,
    lineaNegocio: row.lineaNegocio || row.linea_negocio || undefined,
    documentType: row.documentType || row.document_type || undefined,
    invoiceNumber: String(row.invoiceNumber || row.invoice_number || ''),
    date: String(row.date || ''),
    paymentDate: row.paymentDate || row.payment_date || undefined,
    subtotal: Number(row.subtotal ?? 0),
    taxAmount: Number(row.taxAmount ?? row.tax_amount ?? 0),
    perceptions: Number(row.perceptions ?? 0),
    currency: row.currency || 'MXN',
    amount: Number(row.amount ?? 0),
    itemsCount: Number(row.itemsCount ?? row.items_count ?? 1),
    status: row.status || 'pending',
    voucherName: row.voucherName || row.voucher_name || undefined,
    voucherUrl: row.voucherUrl || row.voucher_url || undefined,
    items: Array.isArray(row.items) ? row.items : (typeof row.items === 'string' ? JSON.parse(row.items) : undefined)
  };
}

export function mapRowToSupplierQuote(row: any): SupplierQuote {
  return {
    id: String(row.id || ''),
    supplierName: String(row.supplierName || row.supplier_name || ''),
    title: String(row.title || ''),
    date: String(row.date || ''),
    amount: Number(row.amount ?? 0),
    status: row.status || 'draft'
  };
}

export function mapRowToExpenseRecord(row: any): ExpenseRecord {
  return {
    id: String(row.id || ''),
    date: String(row.date || ''),
    responsible: row.responsible || 'Administración',
    category: String(row.category || 'General'),
    allocation: row.allocation || 'Operativo',
    paymentMethod: row.paymentMethod || row.payment_method || 'Efectivo',
    description: String(row.description || ''),
    amount: Number(row.amount ?? 0),
    note: row.note || undefined,
    voucherFile: row.voucherFile || row.voucher_file || undefined,
    voucherUrl: row.voucherUrl || row.voucher_url || undefined
  };
}

export function mapRowToSupplierPayment(row: any): SupplierPayment {
  return {
    id: String(row.id || ''),
    billId: String(row.billId || row.bill_id || ''),
    billInvoiceNumber: String(row.billInvoiceNumber || row.bill_invoice_number || ''),
    supplierName: String(row.supplierName || row.supplier_name || ''),
    date: String(row.date || ''),
    amount: Number(row.amount ?? 0),
    paymentMethod: row.paymentMethod || row.payment_method || 'Efectivo',
    note: row.note || undefined,
    voucherName: row.voucherName || row.voucher_name || undefined,
    voucherUrl: row.voucherUrl || row.voucher_url || undefined
  };
}

// =============================================================================
// DATABASE DATA FETCHING AND SYNC (Schema: public)
// =============================================================================

export async function fetchPatientsFromSupabase(): Promise<Patient[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_pacientes').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToPatient);
  } catch {
    return null;
  }
}

export async function fetchSupplierBillsFromSupabase(): Promise<SupplierBill[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_facturas_proveedores').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToSupplierBill);
  } catch {
    return null;
  }
}

export async function fetchExpensesFromSupabase(): Promise<ExpenseRecord[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_gastos').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToExpenseRecord);
  } catch {
    return null;
  }
}

export async function fetchProductsFromSupabase(): Promise<Product[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_productos').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToProduct);
  } catch {
    return null;
  }
}

export async function fetchClinicalNotesFromSupabase(): Promise<ClinicalNote[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_consultas_clinicas').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToClinicalNote);
  } catch {
    return null;
  }
}

export async function fetchMedicalAppointmentsFromSupabase(): Promise<MedicalAppointment[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_turnos_clinica').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToMedicalAppointment);
  } catch {
    return null;
  }
}

export async function fetchGroomingAppointmentsFromSupabase(): Promise<GroomingAppointment[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_turnos_peluqueria').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToGroomingAppointment);
  } catch {
    return null;
  }
}

export async function fetchReceiptsFromSupabase(): Promise<BillReceipt[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_recibos').select('*');
    if (error) {
      const { data: rawData, error: rawError } = await supabase.from('salud-animal_recibos').select('*');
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
    const { data, error } = await supabase.from('salud-animal_vacunas_catalogo').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToVaccineCatalogItem);
  } catch {
    return null;
  }
}

export async function fetchServicesCatalogFromSupabase(): Promise<ServiceCatalogItem[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_catalogo_servicios').select('*');
    if (error || !data || data.length === 0) return null;
    return data.map(mapRowToServiceCatalogItem);
  } catch {
    return null;
  }
}

export async function fetchVaccineDosesFromSupabase(): Promise<VaccineDosis[] | null> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_dosis_vacunas').select('*');
    if (error) {
      const { data: rawData, error: rawError } = await supabase.from('salud-animal_dosis_vacunas').select('*');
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
    const { data, error } = await supabase.from('salud-animal_vw_presupuestos_proveedores').select('*');
    if (error) {
      const { data: rawData, error: rawError } = await supabase.from('salud-animal_presupuestos_proveedores').select('*');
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
// INSERTION HELPERS (Tables prefixed with salud-animal_)
// =============================================================================

export interface SyncResult {
  success: boolean;
  error?: string;
}

export async function updateTutorInSupabase(
  ownerId: string,
  ownerName: string,
  ownerPhone?: string,
  address?: string
): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_tutores').upsert({
      id: ownerId,
      name: ownerName,
      phone: ownerPhone || null,
      address: address || null
    });
    if (error) console.error('Supabase error updating tutor:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertPatientToSupabase(patient: Patient): Promise<SyncResult> {
  try {
    if (patient.ownerId) {
      await supabase.from('salud-animal_tutores').upsert({
        id: patient.ownerId,
        name: patient.ownerName,
        phone: patient.ownerPhone || null,
        address: patient.address || null
      });
    }

    const { error } = await supabase.from('salud-animal_pacientes').insert({
      id: patient.id,
      owner_id: patient.ownerId || null,
      name: patient.name,
      species: patient.species,
      breed: patient.breed,
      sex: patient.sex,
      birth_date: sanitizeDateString(patient.birthDate),
      photo_url: patient.photoUrl || null,
      status: patient.status,
      weight_kg: patient.weightKg || null,
      alerts: patient.alerts || [],
      required_vaccines: patient.requiredVaccines || []
    });

    if (error) console.error('Supabase error inserting patient:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updatePatientInSupabase(patient: Patient): Promise<SyncResult> {
  try {
    if (patient.ownerId) {
      await supabase.from('salud-animal_tutores').upsert({
        id: patient.ownerId,
        name: patient.ownerName,
        phone: patient.ownerPhone || null,
        address: patient.address || null
      });
    }

    const { error } = await supabase.from('salud-animal_pacientes').update({
      owner_id: patient.ownerId || null,
      name: patient.name,
      species: patient.species,
      breed: patient.breed,
      sex: patient.sex,
      birth_date: sanitizeDateString(patient.birthDate),
      photo_url: patient.photoUrl || null,
      status: patient.status,
      weight_kg: patient.weightKg || null,
      alerts: patient.alerts || [],
      weight_history: patient.weightHistory || [],
      required_vaccines: patient.requiredVaccines || [],
      updated_at: new Date().toISOString()
    }).eq('id', patient.id);

    if (error) console.error('Supabase error updating patient:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertClinicalNoteToSupabase(note: ClinicalNote): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_consultas_clinicas').insert({
      id: note.id,
      patient_id: note.patientId,
      date: note.date,
      vet_name: note.vetName,
      notes: note.notes,
      prescription: note.prescription || null,
      attachments: note.attachments || [],
      attachment_urls: note.attachmentUrls || [],
      prescription_url: note.prescriptionUrl || null
    });
    if (error) console.error('Supabase error inserting clinical note:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateClinicalNoteInSupabase(id: string, noteData: Partial<ClinicalNote>): Promise<SyncResult> {
  try {
    const payload: any = {};
    if (noteData.notes !== undefined) payload.notes = noteData.notes;
    if (noteData.vetName !== undefined) payload.vet_name = noteData.vetName;
    if (noteData.prescription !== undefined) payload.prescription = noteData.prescription || null;

    const { error } = await supabase.from('salud-animal_consultas_clinicas').update(payload).eq('id', id);
    if (error) console.error('Supabase error updating clinical note:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteClinicalNoteFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_consultas_clinicas').delete().eq('id', id);
    if (error) console.error('Supabase error deleting clinical note:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertMedicalAppointmentToSupabase(appt: MedicalAppointment): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_turnos_clinica').insert({
      id: appt.id,
      patient_id: appt.patientId,
      date: sanitizeDateString(appt.date) || new Date().toISOString().substring(0, 10),
      time: appt.time,
      vet_name: appt.vetName,
      reason: appt.reason,
      status: appt.status
    });
    if (error) console.error('Supabase error inserting medical appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertGroomingAppointmentToSupabase(appt: GroomingAppointment): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_turnos_peluqueria').insert({
      id: appt.id,
      patient_id: appt.patientId,
      service_name: appt.serviceName,
      date: sanitizeDateString(appt.date) || new Date().toISOString().substring(0, 10),
      time: appt.time,
      duration_minutes: appt.durationMinutes,
      price: appt.price,
      status: appt.status,
      notes: appt.notes || null
    });
    if (error) console.error('Supabase error inserting grooming appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateMedicalAppointmentInSupabase(
  id: string, 
  updates: Partial<MedicalAppointment>
): Promise<SyncResult> {
  try {
    const payload: any = {};
    if (updates.status) payload.status = updates.status;
    if (updates.date) payload.date = sanitizeDateString(updates.date);
    if (updates.time) payload.time = updates.time;
    if (updates.vetName) payload.vet_name = updates.vetName;
    if (updates.reason) payload.reason = updates.reason;

    const { error } = await supabase.from('salud-animal_turnos_clinica').update(payload).eq('id', id);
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
  try {
    const payload: any = {};
    if (updates.status) payload.status = updates.status;
    if (updates.date) payload.date = sanitizeDateString(updates.date);
    if (updates.time) payload.time = updates.time;
    if (updates.serviceName) payload.service_name = updates.serviceName;
    if (updates.price !== undefined) payload.price = updates.price;
    if (updates.notes !== undefined) payload.notes = updates.notes;

    const { error } = await supabase.from('salud-animal_turnos_peluqueria').update(payload).eq('id', id);
    if (error) console.error('Supabase error updating grooming appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteMedicalAppointmentFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_turnos_clinica').delete().eq('id', id);
    if (error) console.error('Supabase error deleting medical appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteGroomingAppointmentFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_turnos_peluqueria').delete().eq('id', id);
    if (error) console.error('Supabase error deleting grooming appointment:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}


export async function upsertProductToSupabase(prod: Product): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_productos').upsert({
      id: prod.id,
      sku: prod.sku,
      name: prod.name,
      category: prod.category,
      current_stock: prod.currentStock,
      min_stock: prod.minStock,
      price: prod.price,
      barcode: prod.barcode || null,
      price_last_updated: prod.priceLastUpdated || new Date().toISOString().substring(0, 10),
      update_frequency_days: prod.updateFrequencyDays || 30
    });
    if (error) console.error('Supabase error upserting product:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertProductToSupabase(prod: Product): Promise<SyncResult> {
  return upsertProductToSupabase(prod);
}

export async function updateProductInSupabase(id: string, prod: Partial<Product>): Promise<SyncResult> {
  try {
    const payload: any = {};
    if (prod.sku !== undefined) payload.sku = prod.sku;
    if (prod.name !== undefined) payload.name = prod.name;
    if (prod.category !== undefined) payload.category = prod.category;
    if (prod.currentStock !== undefined) payload.current_stock = prod.currentStock;
    if (prod.minStock !== undefined) payload.min_stock = prod.minStock;
    if (prod.price !== undefined) payload.price = prod.price;
    if (prod.barcode !== undefined) payload.barcode = prod.barcode || null;
    if (prod.priceLastUpdated !== undefined) payload.price_last_updated = prod.priceLastUpdated;
    if (prod.updateFrequencyDays !== undefined) payload.update_frequency_days = prod.updateFrequencyDays;

    // If full product properties are present, use upsert to guarantee insertion if table is empty
    if (prod.name && prod.sku && prod.category) {
      return upsertProductToSupabase({ id, ...prod } as Product);
    }

    const { error } = await supabase.from('salud-animal_productos').update(payload).eq('id', id);
    if (error) console.error('Supabase error updating product:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteProductFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_productos').delete().eq('id', id);
    if (error) console.error('Supabase error deleting product:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertVaccineCatalogItemToSupabase(item: VaccineCatalogItem): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_vacunas_catalogo').insert({
      id: item.id,
      name: item.name,
      frequency_days: item.frequencyDays
    });
    if (error) console.error('Supabase error inserting vaccine catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateVaccineCatalogItemInSupabase(id: string, item: Partial<VaccineCatalogItem>): Promise<SyncResult> {
  try {
    const payload: any = {};
    if (item.name !== undefined) payload.name = item.name;
    if (item.frequencyDays !== undefined) payload.frequency_days = item.frequencyDays;

    const { error } = await supabase.from('salud-animal_vacunas_catalogo').update(payload).eq('id', id);
    if (error) console.error('Supabase error updating vaccine catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteVaccineCatalogItemFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_vacunas_catalogo').delete().eq('id', id);
    if (error) console.error('Supabase error deleting vaccine catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertVaccineDosisToSupabase(dosis: VaccineDosis): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_dosis_vacunas').insert({
      id: dosis.id,
      patient_id: dosis.patientId,
      vaccine_id: dosis.vaccineId,
      vaccine_name: dosis.vaccineName,
      application_date: sanitizeDateString(dosis.applicationDate),
      expiration_date: sanitizeDateString(dosis.expirationDate),
      vet_name: dosis.vetName,
      batch: dosis.batch || null,
      status: dosis.status || 'ok'
    });

    if (error) console.error('Supabase error inserting vaccine dosis:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteVaccineDosisFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_dosis_vacunas').delete().eq('id', id);
    if (error) console.error('Supabase error deleting vaccine dosis:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteVaccineDosesByPatientAndVaccineFromSupabase(patientId: string, vaccineName: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_dosis_vacunas').delete().eq('patient_id', patientId).ilike('vaccine_name', vaccineName.trim());
    if (error) console.error('Supabase error deleting vaccine doses for patient and vaccine:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertServiceCatalogItemToSupabase(item: ServiceCatalogItem): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_catalogo_servicios').insert({
      id: item.id,
      category: item.category,
      name: item.name,
      description: item.description,
      quantity: item.quantity,
      is_active: item.isActive,
      price: item.price,
      price_last_updated: item.priceLastUpdated || new Date().toISOString().substring(0, 10),
      last_sold_at: item.lastSoldAt || null
    });
    if (error) console.error('Supabase error inserting service catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateServiceCatalogItemInSupabase(id: string, item: Partial<ServiceCatalogItem>): Promise<SyncResult> {
  try {
    const payload: any = {};
    if (item.category !== undefined) payload.category = item.category;
    if (item.name !== undefined) payload.name = item.name;
    if (item.description !== undefined) payload.description = item.description;
    if (item.quantity !== undefined) payload.quantity = item.quantity;
    if (item.isActive !== undefined) payload.is_active = item.isActive;
    if (item.price !== undefined) payload.price = item.price;
    if (item.priceLastUpdated !== undefined) payload.price_last_updated = item.priceLastUpdated;
    if (item.lastSoldAt !== undefined) payload.last_sold_at = item.lastSoldAt || null;

    const { error } = await supabase.from('salud-animal_catalogo_servicios').update(payload).eq('id', id);
    if (error) console.error('Supabase error updating service catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteServiceCatalogItemFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_catalogo_servicios').delete().eq('id', id);
    if (error) console.error('Supabase error deleting service catalog item:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertSupplierBillToSupabase(bill: SupplierBill): Promise<SyncResult> {
  try {
    const cleanDate = sanitizeDateString(bill.date) || new Date().toISOString().substring(0, 10);
    const cleanPaymentDate = sanitizeDateString(bill.paymentDate);

    const { error } = await supabase.from('salud-animal_facturas_proveedores').insert({
      id: bill.id,
      supplier_name: bill.supplierName,
      cuit: bill.cuit || null,
      razon_social: bill.razonSocial || null,
      linea_negocio: bill.lineaNegocio || null,
      document_type: bill.documentType || null,
      invoice_number: bill.invoiceNumber,
      date: cleanDate,
      payment_date: cleanPaymentDate,
      subtotal: bill.subtotal || 0,
      tax_amount: bill.taxAmount || 0,
      perceptions: bill.perceptions || 0,
      currency: bill.currency || 'MXN',
      amount: bill.amount,
      items_count: bill.itemsCount,
      status: bill.status,
      voucher_name: bill.voucherName || null,
      voucher_url: bill.voucherUrl || null,
      items: bill.items || []
    });
    if (error) console.error('Supabase error inserting supplier bill:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateSupplierBillInSupabase(id: string, bill: Partial<SupplierBill>): Promise<SyncResult> {
  try {
    const payload: any = {};
    if (bill.supplierName !== undefined) payload.supplier_name = bill.supplierName;
    if (bill.cuit !== undefined) payload.cuit = bill.cuit || null;
    if (bill.razonSocial !== undefined) payload.razon_social = bill.razonSocial || null;
    if (bill.lineaNegocio !== undefined) payload.linea_negocio = bill.lineaNegocio || null;
    if (bill.documentType !== undefined) payload.document_type = bill.documentType || null;
    if (bill.invoiceNumber !== undefined) payload.invoice_number = bill.invoiceNumber;
    if (bill.date !== undefined) payload.date = sanitizeDateString(bill.date);
    if (bill.paymentDate !== undefined) payload.payment_date = sanitizeDateString(bill.paymentDate);
    if (bill.subtotal !== undefined) payload.subtotal = bill.subtotal;
    if (bill.taxAmount !== undefined) payload.tax_amount = bill.taxAmount;
    if (bill.perceptions !== undefined) payload.perceptions = bill.perceptions;
    if (bill.currency !== undefined) payload.currency = bill.currency;
    if (bill.amount !== undefined) payload.amount = bill.amount;
    if (bill.itemsCount !== undefined) payload.items_count = bill.itemsCount;
    if (bill.status !== undefined) payload.status = bill.status;
    if (bill.voucherName !== undefined) payload.voucher_name = bill.voucherName || null;
    if (bill.voucherUrl !== undefined) payload.voucher_url = bill.voucherUrl || null;
    if (bill.items !== undefined) payload.items = bill.items || [];

    const { error } = await supabase.from('salud-animal_facturas_proveedores').update(payload).eq('id', id);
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
  try {
    const { error } = await supabase.from('salud-animal_facturas_proveedores').delete().eq('id', id);
    if (error) console.error('Supabase error deleting supplier bill:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteSupplierPaymentsForBillFromSupabase(billId: string, invoiceNumber?: string): Promise<SyncResult> {
  try {
    const { error: err1 } = await supabase.from('salud-animal_pagos_proveedores').delete().eq('bill_id', billId);
    if (invoiceNumber && invoiceNumber.trim()) {
      await supabase.from('salud-animal_pagos_proveedores').delete().eq('bill_invoice_number', invoiceNumber.trim());
    }
    if (err1) console.error('Supabase error deleting supplier payments for bill:', err1);
    return { success: !err1, error: extractErrorMessage(err1) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertSupplierQuoteToSupabase(quote: SupplierQuote): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_presupuestos_proveedores').insert({
      id: quote.id,
      supplier_name: quote.supplierName,
      title: quote.title,
      date: sanitizeDateString(quote.date) || new Date().toISOString().substring(0, 10),
      amount: quote.amount,
      status: quote.status
    });

    if (error) console.error('Supabase error inserting supplier quote:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertExpenseToSupabase(expense: ExpenseRecord): Promise<SyncResult> {
  try {
    const cleanDate = sanitizeDateString(expense.date) || new Date().toISOString().substring(0, 10);

    const { error } = await supabase.from('salud-animal_gastos').insert({
      id: expense.id,
      category: expense.category,
      description: expense.description,
      amount: expense.amount,
      date: cleanDate,
      month_key: cleanDate.substring(0, 7),
      responsible: expense.responsible,
      allocation: expense.allocation,
      payment_method: expense.paymentMethod,
      note: expense.note,
      voucher_file: expense.voucherFile,
      voucher_url: expense.voucherUrl,
      status: 'paid'
    });
    if (error) console.error('Supabase error inserting expense:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function updateExpenseInSupabase(id: string, expense: Omit<ExpenseRecord, 'id'>): Promise<SyncResult> {
  try {
    const cleanDate = sanitizeDateString(expense.date) || new Date().toISOString().substring(0, 10);

    const { error } = await supabase.from('salud-animal_gastos').update({
      category: expense.category,
      description: expense.description,
      amount: expense.amount,
      date: cleanDate,
      month_key: cleanDate.substring(0, 7),
      responsible: expense.responsible,
      allocation: expense.allocation,
      payment_method: expense.paymentMethod,
      note: expense.note,
      voucher_file: expense.voucherFile,
      voucher_url: expense.voucherUrl
    }).eq('id', id);

    if (error) console.error('Supabase error updating expense:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function deleteExpenseFromSupabase(id: string): Promise<SyncResult> {
  try {
    const { error } = await supabase.from('salud-animal_gastos').delete().eq('id', id);
    if (error) console.error('Supabase error deleting expense:', error);
    return { success: !error, error: extractErrorMessage(error) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function insertReceiptToSupabase(receipt: BillReceipt): Promise<SyncResult> {
  try {
    const { error: headerErr } = await supabase.from('salud-animal_recibos').insert({
      id: receipt.id,
      patient_id: receipt.patientId || null,
      date: sanitizeDateString(receipt.date) || new Date().toISOString().substring(0, 10),
      document_type: receipt.documentType,
      invoice_number: receipt.receiptNumber,
      subtotal: receipt.subtotal,
      tax_amount: receipt.taxAmount,
      currency: 'MXN',
      total_amount: receipt.totalAmount || receipt.total,
      payment_method: receipt.paymentMethod
    });

    if (headerErr) {
      console.error('Supabase error inserting receipt header:', headerErr);
      return { success: false, error: extractErrorMessage(headerErr) };
    }

    if (receipt.items && receipt.items.length > 0) {
      const itemsToInsert = receipt.items.map(item => ({
        id: item.id || ('item-' + Math.random().toString(36).substring(2, 9)),
        receipt_id: receipt.id,
        product_id: item.type === 'product' ? item.referenceId : null,
        service_id: item.type === 'service' ? item.referenceId : null,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        subtotal: item.subtotal || (item.quantity * item.unitPrice)
      }));

      const { error: itemErr } = await supabase.from('salud-animal_detalle_recibos').insert(itemsToInsert);
      if (itemErr) console.error('Supabase error inserting receipt items:', itemErr);
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

export async function fetchSupplierPaymentsFromSupabase(): Promise<SupplierPayment[]> {
  try {
    const { data, error } = await supabase.from('salud-animal_vw_pagos_proveedores').select('*');
    if (error) {
      console.warn('Cannot fetch supplier payments from DB view, trying physical table:', error);
      const { data: raw, error: rawErr } = await supabase.from('salud-animal_pagos_proveedores').select('*');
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
  try {
    const { error } = await supabase.from('salud-animal_pagos_proveedores').insert({
      id: payment.id,
      bill_id: payment.billId,
      bill_invoice_number: payment.billInvoiceNumber,
      supplier_name: payment.supplierName,
      date: sanitizeDateString(payment.date),
      amount: payment.amount,
      payment_method: payment.paymentMethod,
      note: payment.note || null,
      voucher_name: payment.voucherName || null,
      voucher_url: payment.voucherUrl || null
    });
    if (error) console.error('Supabase error inserting supplier payment:', error);
    return { success: !error, error: extractErrorMessage(error) };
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
