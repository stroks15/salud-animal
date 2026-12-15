import { describe, it, expect, beforeEach } from 'vitest';
import { 
  mapRowToPatient, 
  mapRowToClinicalNote, 
  mapRowToProduct, 
  mapRowToSupplierBill, 
  mapRowToExpenseRecord,
  mapRowToMedicalAppointment,
  mapRowToGroomingAppointment,
  mapRowToSupplierPayment,
  mapRowToVaccineCatalogItem,
  mapRowToServiceCatalogItem,
  mapRowToVaccineDosis,
  mapRowToSupplierQuote,
  mapRowToBillReceipt,
  formatUserFriendlyErrorMessage,
  guardarConsultaClinicaSecuencial,
  insertPatientToSupabase,
  updatePatientInSupabase,
  limpiarCachePersistenciaPacientes,
  type ClienteSupabaseMinimo
} from './supabaseService';
import type { Patient, ClinicalNote } from '../types';

describe('supabaseService row mappers', () => {
  it('should map DB row to Patient domain model', () => {
    const rawRow = {
      id: 'pat-100',
      ownerId: 'own-200',
      owner_name: 'Carlos Gómez',
      name: 'Firulais',
      species: 'Canino',
      breed: 'Labrador',
      sex: 'Macho',
      birthDate: '2020-05-15',
      status: 'active',
      weightKg: 25.5,
      alerts: ['Alergia a penicilina'],
      weight_history: [{ date: '2026-01-10', weightKg: 24.0 }],
      requiredVaccines: [{ id: 'req-1', vaccineName: 'Antirrábica', suggestedDate: '2026-10-15', status: 'pendiente' }]
    };

    const patient = mapRowToPatient(rawRow);

    expect(patient.id).toBe('pat-100');
    expect(patient.name).toBe('Firulais');
    expect(patient.species).toBe('Canino');
    expect(patient.weightKg).toBe(25.5);
    expect(patient.alerts).toContain('Alergia a penicilina');
    expect(patient.weightHistory).toHaveLength(1);
    expect(patient.weightHistory![0].weightKg).toBe(24.0);
    expect(patient.requiredVaccines).toHaveLength(1);
    expect(patient.requiredVaccines![0].vaccineName).toBe('Antirrábica');
  });

  it('should map DB row to ClinicalNote domain model', () => {
    const rawRow = {
      id: 'cn-1',
      patientId: 'pat-100',
      date: '2026-08-01T10:00:00Z',
      vetName: 'Dr. Pérez',
      notes: 'Consulta de rutina',
      prescription: 'Amoxicilina 500mg',
      attachments: ['receta.pdf'],
      attachment_urls: ['https://storage.supabase.co/consultas/receta.pdf'],
      prescription_url: 'https://storage.supabase.co/recetas/receta.pdf'
    };

    const note = mapRowToClinicalNote(rawRow);

    expect(note.id).toBe('cn-1');
    expect(note.patientId).toBe('pat-100');
    expect(note.vetName).toBe('Dr. Pérez');
    expect(note.prescription).toBe('Amoxicilina 500mg');
    expect(note.attachmentUrls).toContain('https://storage.supabase.co/consultas/receta.pdf');
    expect(note.prescriptionUrl).toBe('https://storage.supabase.co/recetas/receta.pdf');
  });

  it('should map DB row to Product domain model', () => {
    const rawRow = {
      id: 'prod-1',
      sku: 'SKU-001',
      name: 'Antiparasitario',
      category: 'Medicamentos',
      currentStock: 15,
      minStock: 5,
      price: 1500,
      barcode: '7791234567890',
      price_last_updated: '2026-09-01',
      update_frequency_days: 60
    };

    const product = mapRowToProduct(rawRow);

    expect(product.id).toBe('prod-1');
    expect(product.sku).toBe('SKU-001');
    expect(product.price).toBe(1500);
    expect(product.currentStock).toBe(15);
    expect(product.priceLastUpdated).toBe('2026-09-01');
    expect(product.updateFrequencyDays).toBe(60);
  });

  it('should map DB row to SupplierBill domain model', () => {
    const rawRow = {
      id: 'bill-1',
      supplierName: 'Distribuidora Pet',
      cuit: '30-12345678-9',
      invoiceNumber: 'FC-A-0001-00001234',
      date: '2026-08-10',
      amount: 45000,
      itemsCount: 3,
      status: 'pending',
      voucherName: 'factura_001.pdf',
      voucherUrl: 'https://ejemplo.supabase.co/storage/v1/object/public/salud-animal-archivos/factura_001.pdf'
    };

    const bill = mapRowToSupplierBill(rawRow);

    expect(bill.id).toBe('bill-1');
    expect(bill.supplierName).toBe('Distribuidora Pet');
    expect(bill.amount).toBe(45000);
    expect(bill.status).toBe('pending');
    expect(bill.voucherName).toBe('factura_001.pdf');
    expect(bill.voucherUrl).toBe('https://ejemplo.supabase.co/storage/v1/object/public/salud-animal-archivos/factura_001.pdf');
  });

  it('should map DB row with items array to SupplierBill domain model', () => {
    const rawRow = {
      id: 'bill-items-1',
      supplierName: 'FarmaVet SA',
      amount: 60000,
      items: [
        { id: 'item-1', productName: 'Vacuna Sextuple', quantity: 5, unitCost: 12000, subtotal: 60000 }
      ]
    };

    const bill = mapRowToSupplierBill(rawRow);

    expect(bill.items).toBeDefined();
    expect(bill.items).toHaveLength(1);
    expect(bill.items![0].productName).toBe('Vacuna Sextuple');
    expect(bill.items![0].quantity).toBe(5);
  });

  it('should map DB row to ExpenseRecord domain model', () => {
    const rawRow = {
      id: 'exp-1',
      date: '2026-08-15',
      category: 'Servicios',
      description: 'Luz y Agua',
      amount: 12000,
      month_key: '2026-08',
      status: 'paid'
    };

    const expense = mapRowToExpenseRecord(rawRow);

    expect(expense.id).toBe('exp-1');
    expect(expense.category).toBe('Servicios');
    expect(expense.amount).toBe(12000);
  });

  it('should map DB row to MedicalAppointment domain model', () => {
    const rawRow = {
      id: 'appt-1',
      patientId: 'pat-100',
      date: '2026-08-20',
      time: '11:00',
      vetName: 'Dra. Silva',
      reason: 'Vacunación',
      status: 'confirmed'
    };

    const appt = mapRowToMedicalAppointment(rawRow);

    expect(appt.id).toBe('appt-1');
    expect(appt.patientId).toBe('pat-100');
    expect(appt.vetName).toBe('Dra. Silva');
    expect(appt.status).toBe('confirmed');
  });

  it('should map DB row to GroomingAppointment domain model', () => {
    const rawRow = {
      id: 'groom-1',
      patientId: 'pat-100',
      patientName: 'Rocky',
      species: 'Canino',
      breed: 'Golden Retriever',
      ownerName: 'Juan Pérez',
      serviceName: 'Baño y Corte',
      date: '2026-08-21',
      time: '14:30',
      durationMinutes: 60,
      price: 3500,
      status: 'pending'
    };

    const groom = mapRowToGroomingAppointment(rawRow);

    expect(groom.id).toBe('groom-1');
    expect(groom.patientName).toBe('Rocky');
    expect(groom.ownerName).toBe('Juan Pérez');
    expect(groom.serviceName).toBe('Baño y Corte');
    expect(groom.price).toBe(3500);
  });

  it('should map DB row to SupplierPayment domain model', () => {
    const rawRow = {
      id: 'pay-100',
      billId: 'bill-50',
      billInvoiceNumber: '0002-00001500',
      supplierName: 'Laboratorios Zoonosis SRL',
      date: '2026-08-31',
      amount: 1210000,
      paymentMethod: 'Efectivo',
      note: 'Pago a cuenta',
      voucherName: 'comprobante_001.pdf',
      voucherUrl: 'https://ejemplo.supabase.co/storage/v1/object/public/comprobantes/comprobante_001.pdf'
    };

    const payment = mapRowToSupplierPayment(rawRow);

    expect(payment.id).toBe('pay-100');
    expect(payment.billId).toBe('bill-50');
    expect(payment.billInvoiceNumber).toBe('0002-00001500');
    expect(payment.supplierName).toBe('Laboratorios Zoonosis SRL');
    expect(payment.amount).toBe(1210000);
    expect(payment.paymentMethod).toBe('Efectivo');
    expect(payment.voucherName).toBe('comprobante_001.pdf');
    expect(payment.voucherUrl).toBe('https://ejemplo.supabase.co/storage/v1/object/public/comprobantes/comprobante_001.pdf');
  });

  it('should map DB row to VaccineCatalogItem domain model', () => {
    const rawRow = {
      id: 'vac-1',
      name: 'Antirrábica',
      frequency_days: 365
    };

    const vac = mapRowToVaccineCatalogItem(rawRow);

    expect(vac.id).toBe('vac-1');
    expect(vac.name).toBe('Antirrábica');
    expect(vac.frequencyDays).toBe(365);
  });

  it('should map DB row to ServiceCatalogItem domain model', () => {
    const rawRow = {
      id: 'srv-1',
      category: 'clinica',
      name: 'Consulta General',
      description: 'Atención clínica de rutina',
      quantity: 1,
      is_active: true,
      price: 15000,
      price_last_updated: '2026-08-31'
    };

    const srv = mapRowToServiceCatalogItem(rawRow);

    expect(srv.id).toBe('srv-1');
    expect(srv.name).toBe('Consulta General');
    expect(srv.price).toBe(15000);
    expect(srv.isActive).toBe(true);
  });

  it('should map DB row to VaccineDosis domain model', () => {
    const rawRow = {
      id: 'dosis-1',
      patientId: 'pat-1',
      vaccineId: 'vac-1',
      vaccineName: 'Antirrábica',
      applicationDate: '2026-09-01',
      expirationDate: '2027-09-01',
      vetName: 'Dr. Silva',
      batch: 'LOTE-123',
      status: 'ok'
    };

    const dosis = mapRowToVaccineDosis(rawRow);

    expect(dosis.id).toBe('dosis-1');
    expect(dosis.patientId).toBe('pat-1');
    expect(dosis.vaccineName).toBe('Antirrábica');
    expect(dosis.applicationDate).toBe('2026-09-01');
    expect(dosis.batch).toBe('LOTE-123');
  });

  it('should map DB row to SupplierQuote domain model', () => {
    const rawRow = {
      id: 'quote-1',
      supplierName: 'Distribuidora Pet',
      title: 'Presupuesto Alimento',
      date: '2026-09-05',
      amount: 150000,
      status: 'draft'
    };

    const quote = mapRowToSupplierQuote(rawRow);

    expect(quote.id).toBe('quote-1');
    expect(quote.supplierName).toBe('Distribuidora Pet');
    expect(quote.title).toBe('Presupuesto Alimento');
    expect(quote.amount).toBe(150000);
    expect(quote.status).toBe('draft');
  });

  it('should map DB row with snake_case columns to BillReceipt domain model', () => {
    const rawRow = {
      id: 'rec-1',
      invoice_number: 'FAC-0001-00005432',
      document_type: 'factura',
      date: '2026-09-15T12:00:00.000Z',
      patient_id: 'pat-100',
      patient_name: 'Firu',
      owner_name: 'Mateo',
      payment_method: 'cuenta-corriente',
      subtotal: 15000,
      discount_total: 1000,
      tax_amount: 2940,
      total_amount: 16940
    };

    const receipt = mapRowToBillReceipt(rawRow);

    expect(receipt.id).toBe('rec-1');
    expect(receipt.receiptNumber).toBe('FAC-0001-00005432');
    expect(receipt.patientId).toBe('pat-100');
    expect(receipt.patientName).toBe('Firu');
    expect(receipt.ownerName).toBe('Mateo');
    expect(receipt.paymentMethod).toBe('cuenta-corriente');
    expect(receipt.subtotal).toBe(15000);
    expect(receipt.discountTotal).toBe(1000);
    expect(receipt.taxAmount).toBe(2940);
    expect(receipt.totalAmount).toBe(16940);
  });
});

describe('formatUserFriendlyErrorMessage', () => {
  it('translates RLS policy violations into friendly message', () => {
    const error = { message: 'new row violates row-level security policy for table "salud_animal_pacientes"' };
    expect(formatUserFriendlyErrorMessage(error)).toBe('No se pudo completar la operación por permisos del sistema.');
  });

  it('translates 401 unauthorized errors into friendly message', () => {
    const error = 'HTTP Error 401: Unauthorized';
    expect(formatUserFriendlyErrorMessage(error)).toBe('La sesión no es válida o ha expirado. Por favor recargue la página o inicie sesión nuevamente.');
  });

  it('translates network or fetch failures into friendly message', () => {
    const error = new Error('Failed to fetch');
    expect(formatUserFriendlyErrorMessage(error)).toBe('Error de conexión con el servidor. Por favor verifique su acceso a internet.');
  });

  it('translates duplicate key errors into friendly message', () => {
    const error = { message: 'duplicate key value violates unique constraint' };
    expect(formatUserFriendlyErrorMessage(error)).toBe('Ya existe un registro con estos datos en el sistema.');
  });

  it('returns default fallback message for empty error', () => {
    expect(formatUserFriendlyErrorMessage(null)).toBe('Error de conexión o datos inválidos.');
  });
});



// =============================================================================
// Cliente simulado: registra cada operación en orden para verificar el
// guardado secuencial de la consulta y la reutilización del tutor sin
// tocar Supabase real.
// =============================================================================

interface OperacionSimulada {
  tabla: string;
  accion: string;
  payload?: any;
  filtros: Array<[string, any]>;
}

const PACIENTE_UUID = '33333333-3333-4333-8333-333333333333';
const TUTOR_UUID = '11111111-1111-4111-8111-111111111111';
const TUTOR_NUEVO_UUID = '44444444-4444-4444-8444-444444444444';
const CONSULTA_UUID = '55555555-5555-4555-8555-555555555555';
const PROXIMA_CITA_UUID = '66666666-6666-4666-8666-666666666666';

function crearClienteSimulado(opciones: {
  tutorExistente?: any;
  perfilVeterinario?: any;
  errorAlActualizarConsulta?: any;
} = {}): { cliente: ClienteSupabaseMinimo; operaciones: OperacionSimulada[] } {
  const operaciones: OperacionSimulada[] = [];

  const cliente: ClienteSupabaseMinimo = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { email: 'veterinaria@salud-animal.mx', user_metadata: {}, app_metadata: {} } } }
      })
    },
    from: (tabla: string) => {
      const op: OperacionSimulada = { tabla, accion: 'select', filtros: [] };
      const builder: any = {
        insert: (payload: any) => { op.accion = 'insert'; op.payload = payload; operaciones.push(op); return builder; },
        update: (payload: any) => { op.accion = 'update'; op.payload = payload; operaciones.push(op); return builder; },
        upsert: (payload: any) => { op.accion = 'upsert'; op.payload = payload; operaciones.push(op); return builder; },
        delete: () => { op.accion = 'delete'; operaciones.push(op); return builder; },
        select: () => builder,
        eq: (columna: string, valor: any) => { op.filtros.push([columna, valor]); return builder; },
        in: (columna: string, valor: any) => { op.filtros.push([columna, valor]); return builder; },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: opciones.tutorExistente ?? null, error: null }),
        single: async () => {
          if (tabla === 'salud_animal_consultas_clinicas') return { data: { id: CONSULTA_UUID }, error: null };
          if (tabla === 'salud_animal_pacientes') return { data: { id: PACIENTE_UUID }, error: null };
          if (tabla === 'salud_animal_tutores') return { data: { id: TUTOR_NUEVO_UUID }, error: null };
          return { data: { id: 'sin-id' }, error: null };
        },
        then: (resolve: (valor: any) => void) => {
          if (tabla === 'salud_animal_pos_perfiles_trabajador') {
            operaciones.push(op);
            resolve({ data: opciones.perfilVeterinario ? [opciones.perfilVeterinario] : [], error: null });
            return;
          }
          if (tabla === 'salud_animal_consultas_clinicas' && op.accion === 'update' && opciones.errorAlActualizarConsulta) {
            resolve({ data: null, error: opciones.errorAlActualizarConsulta });
            return;
          }
          resolve({ data: null, error: null });
        }
      };
      return builder;
    }
  };

  return { cliente, operaciones };
}

const pacienteBase: Patient = {
  id: 'patient-local-1',
  ownerId: TUTOR_UUID,
  ownerName: 'Ana Gomez',
  ownerPhone: '5512345678',
  name: 'Rocky',
  species: 'Canino',
  breed: 'Labrador',
  sex: 'Macho',
  birthDate: '2018-03-12',
  status: 'active',
  weightKg: 30,
  alerts: [],
  weightHistory: []
};

describe('guardado secuencial de consulta (sin carrera)', () => {
  beforeEach(() => limpiarCachePersistenciaPacientes());

  const nota: ClinicalNote = {
    id: 'note-local-1',
    patientId: PACIENTE_UUID,
    date: '2026-12-15T10:00:00.000Z',
    vetName: 'Dra. Prueba',
    notes: 'Diagnóstico de prueba',
    prescription: 'Tratamiento de prueba',
    sintomas: 'Tos leve',
    recomendaciones: 'Reposo en casa',
    proximaCitaId: PROXIMA_CITA_UUID
  };

  it('inserta primero y actualiza ESA fila por el uuid devuelto, nunca la más reciente', async () => {
    const { cliente, operaciones } = crearClienteSimulado({
      perfilVeterinario: {
        user_key: 'veterinaria@salud-animal.mx',
        nombre_mostrar: 'Dra. Perfil',
        cedula_profesional: '1234567'
      }
    });

    const resultado = await guardarConsultaClinicaSecuencial(nota, { cliente });

    expect(resultado).toEqual({ success: true, id: CONSULTA_UUID });
    const consultas = operaciones.filter(op => op.tabla === 'salud_animal_consultas_clinicas');
    // Orden secuencial: insert y después update, sin select de «la más reciente».
    expect(consultas.map(op => op.accion)).toEqual(['insert', 'update']);
    expect(consultas[0].payload.paciente_id).toBe(PACIENTE_UUID);
    expect(consultas[0].payload.sintomas).toBeUndefined();
    expect(consultas[1].filtros).toEqual([['id', CONSULTA_UUID]]);
    expect(consultas[1].payload).toMatchObject({
      sintomas: 'Tos leve',
      recomendaciones: 'Reposo en casa',
      proxima_cita_id: PROXIMA_CITA_UUID,
      veterinario_user_key: 'veterinaria@salud-animal.mx',
      veterinario_nombre: 'Dra. Perfil',
      veterinario_cedula: '1234567'
    });
  });

  it('si el segundo paso falla, devuelve el id creado y un error claro en español', async () => {
    const { cliente } = crearClienteSimulado({
      errorAlActualizarConsulta: { message: 'fallo de red simulado' }
    });

    const resultado = await guardarConsultaClinicaSecuencial(nota, { cliente });

    expect(resultado.success).toBe(false);
    expect(resultado.id).toBe(CONSULTA_UUID);
    expect(resultado.error).toContain('La consulta se guardó, pero no se pudieron guardar');
  });
});

describe('alta y edición de paciente/tutor acotadas', () => {
  beforeEach(() => limpiarCachePersistenciaPacientes());

  it('tutor existente: reutiliza su fila (mismo uuid) sin crear duplicados ni reescribirla', async () => {
    const { cliente, operaciones } = crearClienteSimulado({
      tutorExistente: { id: TUTOR_UUID, nombre: 'Ana Gomez', telefono: '5512345678', direccion: null }
    });

    const resultado = await insertPatientToSupabase(pacienteBase, cliente);

    expect(resultado.success).toBe(true);
    expect(resultado.ownerId).toBe(TUTOR_UUID);
    const tutores = operaciones.filter(op => op.tabla === 'salud_animal_tutores');
    expect(tutores.filter(op => ['insert', 'upsert', 'update'].includes(op.accion))).toEqual([]);
    const insertPaciente = operaciones.find(
      op => op.tabla === 'salud_animal_pacientes' && op.accion === 'insert'
    );
    expect(insertPaciente?.payload.tutor_id).toBe(TUTOR_UUID);
  });

  it('tutor nuevo: crea una sola fila y vincula al paciente a su uuid', async () => {
    const { cliente, operaciones } = crearClienteSimulado();

    const resultado = await insertPatientToSupabase(
      { ...pacienteBase, ownerId: 'owner-local-1' },
      cliente
    );

    expect(resultado.success).toBe(true);
    expect(resultado.ownerId).toBe(TUTOR_NUEVO_UUID);
    expect(
      operaciones.filter(op => op.tabla === 'salud_animal_tutores' && op.accion === 'insert')
    ).toHaveLength(1);
  });

  it('alta sin tutor: no escribe nada y devuelve error en español', async () => {
    const { cliente, operaciones } = crearClienteSimulado();

    const resultado = await insertPatientToSupabase(
      { ...pacienteBase, ownerName: '  ' },
      cliente
    );

    expect(resultado.success).toBe(false);
    expect(resultado.error).toContain('tutor es obligatorio');
    expect(operaciones).toEqual([]);
  });

  it('editar un paciente no reescribe a los demás ni a su tutor sin cambios', async () => {
    const { cliente, operaciones } = crearClienteSimulado();
    const pacienteGuardado: Patient = { ...pacienteBase, id: PACIENTE_UUID };
    const otroPaciente: Patient = {
      ...pacienteBase,
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Muna'
    };

    // Primer guardado de ambos (siembra las firmas, como la lectura inicial).
    await updatePatientInSupabase(pacienteGuardado, cliente);
    await updatePatientInSupabase(otroPaciente, cliente);
    operaciones.length = 0;

    // App.tsx recorre TODOS los pacientes al editar uno: solo el
    // cambiado debe escribir, y el tutor sin cambios tampoco.
    const editado = { ...pacienteGuardado, weightKg: 31 };
    await updatePatientInSupabase(editado, cliente);
    await updatePatientInSupabase(otroPaciente, cliente);
    await updatePatientInSupabase(editado, cliente);

    expect(operaciones).toHaveLength(1);
    expect(operaciones[0].tabla).toBe('salud_animal_pacientes');
    expect(operaciones[0].accion).toBe('update');
    expect(operaciones[0].filtros).toEqual([['id', PACIENTE_UUID]]);
    expect(operaciones[0].payload.peso_kg).toBe(31);
  });
});
