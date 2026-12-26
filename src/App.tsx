import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Header } from './components/Navigation/Header';
import { getSubmodulesForModule } from './components/Navigation/submodulesConfig';
import { ActiveModule, Sidebar } from './components/Navigation/Sidebar';
import { PatientProfileView } from './components/Patient/PatientProfileView';
import { NewConsultationView } from './components/Patient/NewConsultationView';
import { VaccinesView } from './components/Vaccines/VaccinesView';
import { AgendaView } from './components/Agenda/AgendaView';
import { InternalAlertsPanel } from './components/Alerts/InternalAlertsPanel';
import { StockControlView } from './components/Inventory/StockControlView';
import { StoreBillingView } from './components/Billing/StoreBillingView';
import { SuppliersView } from './components/Suppliers/SuppliersView';
import { TutoresView } from './components/Patient/TutoresView';
import { CobrosView } from './components/Billing/CobrosView';
import { ChatPage } from './pages/ChatPage';
import { BotSimulatorView } from './components/WhatsApp/BotSimulatorView';
import { RemindersView } from './components/WhatsApp/RemindersView';
import { FinanceView } from './components/Finance/FinanceView';
import { TableroDiarioView } from './components/Dashboard/TableroDiarioView';
import { UsersView } from './components/Users/UsersView';
import { AjustesView } from './components/Settings/AjustesView';
import { Modulos0010View } from './components/Profesional/Modulos0010View';
import { BarraInferiorMovil } from './components/Navigation/BarraInferiorMovil';
import { obtenerAjustesClinicaVigentes } from './domain/services/ajustesService';
import { obtenerEstadoWhatsApp } from './domain/services/whatsappEstadoService';
import { getAccessibleModules } from './domain/services/rbacService';
import { LoginPage } from './components/Auth/LoginPage';
import { UserSession, saveUserSession, loadSavedUserSession, clearUserSession, isDemoLoginEnabled, restoreSavedUserSession, sessionFromSupabaseUser } from './domain/services/authService';
import { resolveShortcutNavigationTarget } from './domain/services/navigationService';
import { supabase, isSupabaseConfigured } from './domain/supabaseClient';
import { registrarMovimientoDispositivo } from './domain/services/dispositivoService';
import { TABLAS_SINCRONIZACION, fusionarConPendientesLocales, hayFormularioEnEdicion, EstadoSincronizacion } from './domain/services/syncService';

import { 
  initialPatients, 
  initialClinicalNotes, 
  initialVaccineCatalog, 
  initialVaccineDoses, 
  initialMedicalAppointments, 
  initialGroomingServices, 
  initialGroomingAppointments, 
  initialProducts, 
  initialReceipts,
  initialSupplierBills,
  initialSupplierPayments,
  initialSupplierQuotes,
  initialServicesCatalog,
  initialMonthlyBudgets,
  initialExpenses
} from './data/mockData';

import { 
  Patient, 
  ClinicalNote, 
  VaccineCatalogItem, 
  VaccineDosis, 
  MedicalAppointment, 
  GroomingService,
  GroomingAppointment, 
  Product, 
  BillReceipt, 
  DocumentType, 
  PaymentMethod, 
  BillItem,
  SupplierBill,
  SupplierQuote,
  SupplierPayment,
  ServiceCatalogItem,
  ExpenseRecord,
  SupplierCreditTerm
} from './domain/types';

import { createDosisRecord } from './domain/services/vaccineService';
import { getLowStockAlerts, recordStockEntry, recordStockAdjustment, processStockReceiptFromBill } from './domain/services/inventoryService';
import { processCheckout, determineAppointmentsToComplete } from './domain/services/billingService';
import { createNewPatientRecord, updateClinicalNoteRecord, deleteClinicalNoteRecord } from './domain/services/patientService';
import { createSupplierBillRecord, createSupplierQuoteRecord, saveSupplierCreditTerm, filterPaymentsByDeletedBill, formatInvoiceFullNumber } from './domain/services/supplierService';
import { createExpenseRecord } from './domain/services/expenseService';
import { createPaymentRecord, getTotalPaidForBill } from './domain/services/paymentService';
import { resolveNavigationState } from './domain/services/navigationService';
import { canAccessModule, getDefaultModuleForRole } from './domain/services/rbacService';
import { 
  fetchPatientsFromSupabase,
  fetchSupplierBillsFromSupabase,
  fetchExpensesFromSupabase,
  fetchProductsFromSupabase,
  fetchVaccineCatalogFromSupabase,
  fetchVaccineDosesFromSupabase,
  fetchServicesCatalogFromSupabase,
  fetchClinicalNotesFromSupabase,
  fetchMedicalAppointmentsFromSupabase,
  fetchGroomingAppointmentsFromSupabase,
  fetchReceiptsFromSupabase,
  fetchSupplierQuotesFromSupabase,
  insertPatientToSupabase,
  updatePatientInSupabase,
  insertVaccineDosisToSupabase,
  deleteVaccineDosisFromSupabase,
  deleteVaccineDosesByPatientAndVaccineFromSupabase,
  insertClinicalNoteToSupabase,
  updateClinicalNoteInSupabase,
  deleteClinicalNoteFromSupabase,
  insertMedicalAppointmentToSupabase,
  insertGroomingAppointmentToSupabase,
  insertProductToSupabase,
  insertSupplierBillToSupabase,
  updateSupplierBillInSupabase,
  deleteSupplierBillFromSupabase,
  deleteSupplierPaymentsForBillFromSupabase,
  insertSupplierQuoteToSupabase,
  insertExpenseToSupabase,
  updateExpenseInSupabase,
  deleteExpenseFromSupabase,
  insertReceiptToSupabase,
  fetchSupplierPaymentsFromSupabase,
  insertSupplierPaymentToSupabase,
  insertVaccineCatalogItemToSupabase,
  updateVaccineCatalogItemInSupabase,
  deleteVaccineCatalogItemFromSupabase,
  insertServiceCatalogItemToSupabase,
  updateServiceCatalogItemInSupabase,
  deleteServiceCatalogItemFromSupabase,
  updateProductInSupabase,
  upsertProductToSupabase,
  deleteProductFromSupabase,
  updateMedicalAppointmentInSupabase,
  updateGroomingAppointmentInSupabase,
  deleteMedicalAppointmentFromSupabase,
  deleteGroomingAppointmentFromSupabase
} from './domain/services/supabaseService';
import { deleteAppointmentFromList, calculateDurationMinutes, calculateEndTime, formatDateToISO } from './domain/services/agendaService';
import {
  desactivarConceptoDeCatalogo,
  sincronizarConceptoDesdeProducto,
  sincronizarConceptoDesdeServicio
} from './domain/services/conceptosPosService';
import { isSlotFree } from './domain/services/availabilityService';
import { findNextFreeSlot, notifyAppointmentChange, normalizeMxPhone } from './domain/services/whatsappSyncService';
import {
  OUTBOX_STORAGE_KEY,
  deleteOutboxMessage,
  listOutboxMessages,
  processOutbox,
  queueDueReminders,
  queueOutboxMessage,
  type OutboxMessage,
} from './domain/services/reminderService';
import { buildSurgeryStatusMessage } from './domain/services/surgeryStatusService';
import {
  buildVaccineReminderMessage,
  evaluatePatientVaccineSchedule,
} from './domain/services/vaccineScheduleService';
import { evolutionService } from './services/evolutionService';
import {
  countNewInternalAlerts,
  subscribeToInternalAlerts,
} from './domain/services/internalAlertsService';
import { extractPhoneFromChat } from './utils/chatFormat';
import { findClientForPhone } from './utils/phoneMatcher';

import { getInitialTheme, applyTheme, toggleTheme, ThemePreference } from './utils/theme';
import { Toaster } from 'sonner';
import { avisar, datosDeEjemploActivos } from './domain/services/avisos';
import { AppNotificationModal } from './components/Common/AppNotificationModal';
import { LowStockAlertModal } from './components/Inventory/LowStockAlertModal';

/**
 * Modo demo EXPLÍCITO: solo con VITE_DEMO_LOGIN=true se muestran los
 * datos de ejemplo (mockData). Sin ese flag —producción— la app arranca
 * con estados vacíos reales y, si una tabla está vacía o la lectura
 * falla, muestra el aviso de conexión en vez de operar en silencio
 * sobre datos inventados. Ojo: authService trata el demo de login como
 * habilitado salvo 'false' (eso lo cierra el PR #7); aquí, para los
 * DATOS, el criterio es estricto a propósito: sin 'true' no hay mock.
 */
const MODO_DEMO_EXPLICITO = datosDeEjemploActivos();

/** Colecciones que nacen de mockData y se reemplazan al cargar lo real. */
const COLECCIONES_EJEMPLO = [
  'pacientes',
  'notas clínicas',
  'catálogo de vacunas',
  'dosis de vacunas',
  'citas médicas',
  'citas de peluquería',
  'productos',
  'catálogo de servicios',
  'facturas de proveedores',
  'cotizaciones',
  'presupuestos',
  'gastos',
  'pagos a proveedores',
  'cobros',
] as const;

/** Estado inicial: datos de ejemplo solo en demo explícito; vacío real si no. */
function datosIniciales<T>(ejemplo: T[]): T[] {
  return MODO_DEMO_EXPLICITO ? ejemplo : [];
}

/** Paciente vacío para cuando aún no hay pacientes reales cargados. */
const PACIENTE_VACIO: Patient = {
  id: '',
  ownerId: '',
  ownerName: '',
  name: 'Sin paciente seleccionado',
  species: 'Canino',
  breed: '',
  sex: 'Macho',
  birthDate: '',
  status: 'active',
};

export const App: React.FC = () => {
  // Modo día/noche: preferencia guardada o, si no hay, la del sistema.
  const [theme, setTheme] = useState<ThemePreference>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme(prev => toggleTheme(prev));
  }, []);

  const [userSession, setUserSession] = useState<UserSession | null>(() =>
    isDemoLoginEnabled() ? loadSavedUserSession() : null
  );
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(() => !isDemoLoginEnabled());

  useEffect(() => {
    if (isDemoLoginEnabled()) return;
    let cancelled = false;
    restoreSavedUserSession()
      .then((session) => {
        if (!cancelled) setUserSession(session);
      })
      .finally(() => {
        if (!cancelled) setIsRestoringSession(false);
      });
    return () => { cancelled = true; };
  }, []);
  // Origen de los datos en pantalla, para el aviso permanente:
  // 'cargando' | 'ok' (todo real, incluidas tablas vacías) | 'parcial'
  // (alguna lectura falló: fetch null) | 'sin-conexion' (sin Supabase
  // o sin sesión Auth).
  const [estadoCarga, setEstadoCarga] = useState<'cargando' | 'ok' | 'parcial' | 'sin-conexion'>('cargando');
  // Colecciones que todavía muestran datos de ejemplo (solo en demo).
  const [coleccionesEjemplo, setColeccionesEjemplo] = useState<string[]>(
    () => (MODO_DEMO_EXPLICITO ? [...COLECCIONES_EJEMPLO] : [])
  );
  const marcarColeccionReal = useCallback((coleccion: string) => {
    setColeccionesEjemplo(prev => prev.filter(c => c !== coleccion));
  }, []);

  /**
   * En modo demo explícito se ve la app con datos de ejemplo, pero NO
   * se guarda nada como real: todo guardado de App se bloquea aquí con
   * un aviso claro, en vez de escribir sobre el mock o en la base real.
   * Devuelve true si la acción quedó bloqueada.
   */
  const bloquearSiDemo = useCallback((accion: string): boolean => {
    if (!MODO_DEMO_EXPLICITO) return false;
    avisar.error(
      `Modo demo con datos de ejemplo: no se guardó nada como real (${accion}). ` +
      'Para trabajar con datos reales, entra sin el modo demo.'
    );
    return true;
  }, []);
  const [showLowStockModal, setShowLowStockModal] = useState<boolean>(false);
  const [activeModule, setActiveModuleState] = useState<ActiveModule>('inicio');
  const [activeSubmodule, setActiveSubmodule] = useState<string>('ficha-pacientes');

  // Schedule appointment prefill state
  const [schedulePrefill, setSchedulePrefill] = useState<{ patientId?: string; reason?: string; autoOpen?: boolean }>({});

  // Cita que se está atendiendo: al guardar la consulta se vincula
  // (cita_id, migración 0006) y la cita pasa a completada.
  const [pendingConsultationAppointment, setPendingConsultationAppointment] =
    useState<MedicalAppointment | null>(null);
  const [internalAlertsCount, setInternalAlertsCount] = useState(0);

  const handleScheduleAppointmentFromVaccines = useCallback((patientId: string, vaccineName?: string) => {
    setSchedulePrefill({
      patientId,
      reason: vaccineName ? `Vacunación: ${vaccineName}` : 'Vacunación',
      autoOpen: true
    });
    setActiveModuleState('clinica');
    setActiveSubmodule('calendario-clinica');
  }, []);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return typeof window !== 'undefined' ? window.innerWidth < 1280 : false;
  });
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    return typeof window !== 'undefined' ? window.innerWidth < 1024 : false;
  });
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 1023px)');
    const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
      setIsMobile(e.matches);
      if (!e.matches) setIsMobileNavOpen(false);
    };
    handleChange(mediaQuery);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const [searchQuery, setSearchQuery] = useState('');

  // Domain state
  const [patients, setPatients] = useState<Patient[]>(() => datosIniciales(initialPatients));
  const [selectedPatient, setSelectedPatient] = useState<Patient>(() => (MODO_DEMO_EXPLICITO ? initialPatients[0] : PACIENTE_VACIO));

  const [clinicalNotes, setClinicalNotes] = useState<ClinicalNote[]>(() => datosIniciales(initialClinicalNotes));
  const [vaccineCatalog, setVaccineCatalog] = useState<VaccineCatalogItem[]>(() => datosIniciales(initialVaccineCatalog));
  const [vaccineDoses, setVaccineDoses] = useState<VaccineDosis[]>(() => datosIniciales(initialVaccineDoses));
  const [medicalAppointments, setMedicalAppointments] = useState<MedicalAppointment[]>(() => datosIniciales(initialMedicalAppointments));
  const [groomingAppointments, setGroomingAppointments] = useState<GroomingAppointment[]>(() => datosIniciales(initialGroomingAppointments));
  
  const [products, setProducts] = useState<Product[]>(() => datosIniciales(initialProducts));
  const [servicesCatalog, setServicesCatalog] = useState<ServiceCatalogItem[]>(() => datosIniciales(initialServicesCatalog));

  const effectiveGroomingServices: GroomingService[] = useMemo(() => {
    const fromCatalog = servicesCatalog
      .filter(s => s.category.toLowerCase().includes('peluquer') || s.category.toLowerCase().includes('estetic') || s.category.toLowerCase().includes('bano') || s.category.toLowerCase().includes('baño'))
      .filter(s => s.isActive !== false)
      .map(s => ({
        id: s.id,
        name: s.name,
        durationMinutes: 45,
        price: s.price,
        description: s.description
      }));

    if (fromCatalog.length > 0) {
      return fromCatalog;
    }
    if (initialGroomingServices.length > 0) {
      return initialGroomingServices;
    }
    // La lista de respaldo es de ejemplo: sin demo explícito, vacío real.
    if (!MODO_DEMO_EXPLICITO) {
      return [];
    }
    return [
      { id: 'srv-groom-1', name: 'Baño y Secado Completo', durationMinutes: 45, price: 350, description: 'Baño con shampoo medicado/neutro y secado' },
      { id: 'srv-groom-2', name: 'Corte y Peinado Canino/Felino', durationMinutes: 60, price: 450, description: 'Corte de raza o a máquina con tijera' },
      { id: 'srv-groom-3', name: 'Corte Higiénico + Baño', durationMinutes: 30, price: 300, description: 'Despeje de zonas y almohadillas' },
      { id: 'srv-groom-4', name: 'Deslanado y Cepillado Profundo', durationMinutes: 40, price: 250, description: 'Eliminación de pelo muerto' }
    ];
  }, [servicesCatalog]);
  const [supplierBills, setSupplierBills] = useState<SupplierBill[]>(() => datosIniciales(initialSupplierBills));
  const [supplierQuotes, setSupplierQuotes] = useState<SupplierQuote[]>(() => datosIniciales(initialSupplierQuotes));
  const [monthlyBudgets, setMonthlyBudgets] = useState<Record<string, number>>(() => (MODO_DEMO_EXPLICITO ? initialMonthlyBudgets : {}));
  const [expenses, setExpenses] = useState<ExpenseRecord[]>(() => datosIniciales(initialExpenses));
  const [payments, setPayments] = useState<SupplierPayment[]>(() => datosIniciales(initialSupplierPayments));
  const [creditTerms, setCreditTerms] = useState<SupplierCreditTerm[]>(() => {
    try {
      const saved = localStorage.getItem('salud_animal_supplier_credit_terms');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const handleSaveCreditTerm = (term: SupplierCreditTerm) => {
    if (bloquearSiDemo('guardar plazo de crédito')) return;
    setCreditTerms(prev => {
      const updated = saveSupplierCreditTerm(term, prev);
      localStorage.setItem('salud_animal_supplier_credit_terms', JSON.stringify(updated));
      return updated;
    });
  };

  React.useEffect(() => {
    const preventDefaultDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventDefaultDrop);
    window.addEventListener('drop', preventDefaultDrop);
    return () => {
      window.removeEventListener('dragover', preventDefaultDrop);
      window.removeEventListener('drop', preventDefaultDrop);
    };
  }, []);
  const [receipts, setReceipts] = useState<BillReceipt[]>(() => datosIniciales(initialReceipts));
  const [pendingBillingItems, setPendingBillingItems] = useState<BillItem[] | undefined>(undefined);

  // Bandeja de salida de WhatsApp (recordatorios, avisos de cirugía y de
  // vacunas). Vive en localStorage (reminderService) y se refleja aquí.
  // Se declara antes de adoptarUuidEnSesion porque la adopción de uuid
  // también re-apunta los mensajes encolados (ver abajo).
  const [outbox, setOutbox] = useState<OutboxMessage[]>(() => listOutboxMessages());
  const refreshOutbox = useCallback(() => {
    setOutbox(listOutboxMessages());
  }, []);

  // Adopción del uuid que genera la base al insertar (SyncResult.id):
  // el registro recién creado nace con un id local ('patient-...',
  // 'app-...', 'bill-...') y, si la sesión lo conserva, editarlo o
  // borrarlo antes de recargar cae en modo local y nunca llega a la
  // base. Al recibir éxito con id, se reemplaza el id local por el uuid
  // en la colección dueña y en toda referencia de la sesión que apunte a
  // él (paciente→tutor ownerId, dosis→paciente/vacuna, cita→paciente,
  // consulta→próxima cita, pago→factura, recibo→paciente y renglones,
  // etc.). Sin id devuelto (modo local o error) no se toca nada.
  const adoptarUuidEnSesion = (idLocal: string, uuid?: string) => {
    if (!uuid || uuid === idLocal) return;
    const remap = (valor: string) => (valor === idLocal ? uuid : valor);
    const remapOpcional = (valor?: string) => (valor === idLocal ? uuid : valor);

    setPatients(prev => prev.map(p =>
      p.id === idLocal || p.ownerId === idLocal
        ? { ...p, id: remap(p.id), ownerId: remap(p.ownerId) }
        : p
    ));
    setSelectedPatient(prev =>
      prev && (prev.id === idLocal || prev.ownerId === idLocal)
        ? { ...prev, id: remap(prev.id), ownerId: remap(prev.ownerId) }
        : prev
    );
    setSchedulePrefill(prev =>
      prev.patientId === idLocal ? { ...prev, patientId: uuid } : prev
    );
    setClinicalNotes(prev => prev.map(n =>
      n.id === idLocal || n.patientId === idLocal || n.proximaCitaId === idLocal || n.citaId === idLocal
        ? { ...n, id: remap(n.id), patientId: remap(n.patientId), proximaCitaId: remapOpcional(n.proximaCitaId), citaId: remapOpcional(n.citaId) }
        : n
    ));
    setPendingConsultationAppointment(prev =>
      prev && (prev.id === idLocal || prev.patientId === idLocal)
        ? { ...prev, id: remap(prev.id), patientId: remap(prev.patientId) }
        : prev
    );
    setVaccineCatalog(prev => prev.map(v => (v.id === idLocal ? { ...v, id: uuid } : v)));
    setVaccineDoses(prev => prev.map(d =>
      d.id === idLocal || d.patientId === idLocal || d.vaccineId === idLocal
        ? { ...d, id: remap(d.id), patientId: remap(d.patientId), vaccineId: remap(d.vaccineId) }
        : d
    ));
    setMedicalAppointments(prev => prev.map(a =>
      a.id === idLocal || a.patientId === idLocal
        ? { ...a, id: remap(a.id), patientId: remap(a.patientId) }
        : a
    ));
    setGroomingAppointments(prev => prev.map(g =>
      g.id === idLocal || g.patientId === idLocal || g.serviceId === idLocal
        ? { ...g, id: remap(g.id), patientId: remap(g.patientId), serviceId: remap(g.serviceId) }
        : g
    ));
    setProducts(prev => prev.map(p => (p.id === idLocal ? { ...p, id: uuid } : p)));
    setServicesCatalog(prev => prev.map(s => (s.id === idLocal ? { ...s, id: uuid } : s)));
    setSupplierBills(prev => prev.map(b =>
      b.id === idLocal || b.items?.some(item => item.productId === idLocal)
        ? {
            ...b,
            id: remap(b.id),
            items: b.items?.map(item =>
              item.productId === idLocal ? { ...item, productId: uuid } : item
            )
          }
        : b
    ));
    setSupplierQuotes(prev => prev.map(q => (q.id === idLocal ? { ...q, id: uuid } : q)));
    setExpenses(prev => prev.map(e => (e.id === idLocal ? { ...e, id: uuid } : e)));
    setPayments(prev => prev.map(p =>
      p.id === idLocal || p.billId === idLocal
        ? { ...p, id: remap(p.id), billId: remap(p.billId) }
        : p
    ));
    setReceipts(prev => prev.map(r =>
      r.id === idLocal || r.patientId === idLocal ||
      r.items.some(item => item.referenceId === idLocal || item.appointmentId === idLocal)
        ? {
            ...r,
            id: remap(r.id),
            patientId: remapOpcional(r.patientId),
            items: r.items.map(item =>
              item.referenceId === idLocal || item.appointmentId === idLocal
                ? { ...item, referenceId: remapOpcional(item.referenceId), appointmentId: remapOpcional(item.appointmentId) }
                : item
            )
          }
        : r
    ));
    setPendingBillingItems(prev => prev?.map(item =>
      item.referenceId === idLocal || item.appointmentId === idLocal
        ? { ...item, referenceId: remapOpcional(item.referenceId), appointmentId: remapOpcional(item.appointmentId) }
        : item
    ));
    // Bandeja de salida de WhatsApp: si el recordatorio de una cita recién
    // creada (dentro de la ventana de 2 h) ya se encoló con el id local,
    // sin re-apuntarlo el escaneo de recordatorios no lo reconocería tras
    // adoptar el uuid y encolaría (y podría enviar) un duplicado. Se
    // re-apuntan appointmentId/patientId en localStorage y en el estado.
    try {
      const mensajes = listOutboxMessages();
      if (mensajes.some(m => m.appointmentId === idLocal || m.patientId === idLocal)) {
        const reApuntados = mensajes.map(m =>
          m.appointmentId === idLocal || m.patientId === idLocal
            ? { ...m, appointmentId: remapOpcional(m.appointmentId), patientId: remapOpcional(m.patientId) }
            : m
        );
        localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(reApuntados));
        setOutbox(reApuntados);
      }
    } catch {
      // Sin almacenamiento: la bandeja simplemente no se re-apunta.
    }
  };

  const handleLoginSuccess = useCallback((session: UserSession) => {
    saveUserSession(session);
    setUserSession(session);
    const defaultMod = getDefaultModuleForRole(session.role);
    const nav = resolveNavigationState(defaultMod);
    setActiveModuleState(nav.module);
    setActiveSubmodule(nav.submodule);

    const lowStock = getLowStockAlerts(products);
    if (lowStock.length > 0) {
      setShowLowStockModal(true);
    }
  }, [products]);

  const handleGoToInventoryFromAlert = () => {
    setShowLowStockModal(false);
    if (userSession && canAccessModule(userSession.role, 'inventario')) {
      setActiveModuleState('inventario');
      setActiveSubmodule('productos-fisicos');
    }
  };

  const [notifModal, setNotifModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type: 'success' | 'warning' | 'error' | 'info';
  }>({
    isOpen: false,
    title: 'Aviso de Salud Animal',
    message: '',
    type: 'success'
  });

  const handleSetActiveModule = useCallback((mod: ActiveModule) => {
    if (userSession && (!canAccessModule(userSession.role, mod) || (mod === 'usuarios' && !userSession.isMaster))) {
      setNotifModal({
        isOpen: true,
        title: 'Acceso Restringido',
        type: 'warning',
        message: mod === 'usuarios' ? 'Solo la cuenta maestra Dexterh4ck puede gestionar usuarios.' : `Su rol (${userSession.roleLabel}) no tiene permisos para acceder a este módulo.`
      });
      return;
    }
    const nav = resolveNavigationState(mod);
    if (mod === 'cobros') {
      setPendingBillingItems(undefined);
    }
    setActiveModuleState(nav.module);
    setActiveSubmodule(nav.submodule);
    setIsMobileNavOpen(false);
  }, [userSession]);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed(prev => !prev);
  }, []);

  const hasLoadedDataRef = useRef(false);
  const patientsRef = useRef(patients);
  patientsRef.current = patients;
  const [syncStatus, setSyncStatus] = useState<EstadoSincronizacion>('en-linea');
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);

  const refreshAllData = useCallback(async (motivo: 'inicial' | 'realtime' | 'polling' | 'foco' = 'polling') => {
    if (!isSupabaseConfigured) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) { setSyncStatus('sin-conexion'); return; }
    if (motivo !== 'inicial' && hayFormularioEnEdicion()) { syncPendingRef.current = true; return; }
    if (syncInFlightRef.current) { syncPendingRef.current = true; return; }
    syncInFlightRef.current = true;
    setSyncStatus('sincronizando');
    try {
      const [dbPatients, dbBills, dbExpenses, dbProducts, dbPayments, dbVaccines, dbDoses, dbServices, dbNotes, dbMedApps, dbGroomApps, dbReceipts, dbQuotes] = await Promise.all([
        fetchPatientsFromSupabase(), fetchSupplierBillsFromSupabase(), fetchExpensesFromSupabase(),
        fetchProductsFromSupabase(), fetchSupplierPaymentsFromSupabase(), fetchVaccineCatalogFromSupabase(),
        fetchVaccineDosesFromSupabase(), fetchServicesCatalogFromSupabase(), fetchClinicalNotesFromSupabase(),
        fetchMedicalAppointmentsFromSupabase(), fetchGroomingAppointmentsFromSupabase(),
        fetchReceiptsFromSupabase(), fetchSupplierQuotesFromSupabase()
      ]);
      const resultados = [dbPatients, dbBills, dbExpenses, dbProducts, dbPayments, dbVaccines, dbDoses, dbServices, dbNotes, dbMedApps, dbGroomApps, dbReceipts, dbQuotes];
      // Cada fetch devuelve [] si la tabla está vacía (lectura exitosa,
      // dato real) y null solo si la lectura falló. Colección real
      // —aunque vacía— reemplaza a la de ejemplo sin aviso; solo null
      // marca parcial/error de sincronización.
      const colecciones: Array<[string, unknown[] | null]> = [
        ['pacientes', dbPatients],
        ['facturas de proveedores', dbBills],
        ['gastos', dbExpenses],
        ['productos', dbProducts],
        ['pagos a proveedores', dbPayments],
        ['catálogo de vacunas', dbVaccines],
        ['dosis de vacunas', dbDoses],
        ['catálogo de servicios', dbServices],
        ['notas clínicas', dbNotes],
        ['citas médicas', dbMedApps],
        ['citas de peluquería', dbGroomApps],
        ['cobros', dbReceipts],
        ['cotizaciones', dbQuotes],
      ];
      const sinDatos: string[] = [];
      for (const [coleccion, datos] of colecciones) {
        if (datos !== null) marcarColeccionReal(coleccion);
        else sinDatos.push(coleccion);
      }
      setEstadoCarga(sinDatos.length > 0 ? 'parcial' : 'ok');
      if (motivo === 'inicial' && sinDatos.length > 0 && !MODO_DEMO_EXPLICITO) {
        avisar.info(
          'Algunas secciones no se pudieron leer de la base de datos: ' +
          sinDatos.join(', ') +
          '. Se muestran vacías, sin datos de ejemplo.'
        );
      }
      if (dbPatients) {
        setPatients(prev => fusionarConPendientesLocales(dbPatients, prev));
        setSelectedPatient(prev => dbPatients.find(p => p.id === prev?.id) || prev || dbPatients[0]);
      }
      if (dbBills) setSupplierBills(prev => fusionarConPendientesLocales(dbBills, prev));
      if (dbExpenses) setExpenses(prev => fusionarConPendientesLocales(dbExpenses, prev));
      if (dbProducts) setProducts(prev => fusionarConPendientesLocales(dbProducts, prev));
      if (dbPayments) setPayments(dbPayments);
      if (dbVaccines) setVaccineCatalog(prev => fusionarConPendientesLocales(dbVaccines, prev));
      if (dbDoses) setVaccineDoses(prev => fusionarConPendientesLocales(dbDoses, prev));
      if (dbServices) setServicesCatalog(prev => fusionarConPendientesLocales(dbServices, prev));
      if (dbNotes) setClinicalNotes(prev => fusionarConPendientesLocales(dbNotes, prev));
      const listaPacientes = dbPatients || patientsRef.current;
      if (dbMedApps) {
        const enriched = dbMedApps.map(m => {
          const match = listaPacientes.find(p => p.id === m.patientId);
          return match ? { ...m, patientName: match.name, species: match.species, breed: match.breed, ownerName: match.ownerName } : m;
        });
        setMedicalAppointments(prev => fusionarConPendientesLocales(enriched, prev));
      }
      if (dbGroomApps) {
        const enriched = dbGroomApps.map(g => {
          const match = listaPacientes.find(p => p.id === g.patientId);
          return match ? { ...g, patientName: match.name, species: match.species, breed: match.breed, ownerName: match.ownerName } : g;
        });
        setGroomingAppointments(prev => fusionarConPendientesLocales(enriched, prev));
      }
      if (dbReceipts) setReceipts(prev => fusionarConPendientesLocales(dbReceipts, prev));
      if (dbQuotes) setSupplierQuotes(prev => fusionarConPendientesLocales(dbQuotes, prev));
      try { setInternalAlertsCount(await countNewInternalAlerts()); } catch { /* 0006 aún no aplicada */ }
      const huboError = resultados.some(r => r === null);
      setSyncStatus(huboError ? 'error' : 'en-linea');
      if (!huboError) setLastSyncAt(new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }));
    } catch {
      setSyncStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'sin-conexion' : 'error');
      if (motivo === 'inicial') setEstadoCarga('sin-conexion');
    } finally {
      syncInFlightRef.current = false;
      if (syncPendingRef.current && !hayFormularioEnEdicion()) {
        syncPendingRef.current = false;
        setTimeout(() => void refreshAllData('foco'), 300);
      }
    }
  }, [marcarColeccionReal]);

  React.useEffect(() => {
    async function checkSessionAndLoadData() {
      // Sin Supabase configurado no hay datos reales que cargar: en
      // demo explícito se ven los de ejemplo (con aviso permanente y
      // guardado bloqueado); sin demo, estados vacíos y aviso.
      if (!isSupabaseConfigured) {
        setEstadoCarga('sin-conexion');
        return;
      }
      // Confirmar sesión con supabase.auth.getSession() antes de hacer fetches
      let authSession = null;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        authSession = session;
      } catch {
        setEstadoCarga('sin-conexion');
        return;
      }
      if (!authSession && !userSession) {
        return;
      }

      if (!isDemoLoginEnabled() && !authSession?.user) {
        clearUserSession();
        setUserSession(null);
        return;
      }

      if (authSession?.user) {
        const updatedSession = sessionFromSupabaseUser(authSession.user);
        if (!updatedSession) {
          if (!isDemoLoginEnabled()) {
            clearUserSession();
            setUserSession(null);
            return;
          }
          // En demo se conserva la sesión local; una sesión Supabase sin
          // rol válido nunca eleva permisos.
        } else if (!userSession || userSession.username !== updatedSession.username || userSession.role !== updatedSession.role || userSession.appRole !== updatedSession.appRole) {
          setUserSession(updatedSession);
          saveUserSession(updatedSession);
        }
      }

      if (!hasLoadedDataRef.current) {
        hasLoadedDataRef.current = true;
        void refreshAllData('inicial');
      }
    }

    checkSessionAndLoadData();
  }, [userSession, refreshAllData]);



  // Sincronización constante: Realtime en tablas principales + polling
  // de respaldo + refresco al volver el foco/conexión. Si hay un
  // formulario en edición se pospone para no pisar lo que se escribe.
  useEffect(() => {
    if (!userSession || !isSupabaseConfigured) return;
    let cancelled = false;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const schedule = (motivo: 'realtime' | 'polling' | 'foco') => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => { if (!cancelled) void refreshAllData(motivo); }, 500);
    };
    const unsubscribeAlerts = subscribeToInternalAlerts(() => schedule('realtime'));
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase.channel('salud-animal-sincronizacion');
      for (const tabla of TABLAS_SINCRONIZACION) {
        channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: tabla }, () => schedule('realtime'));
      }
      channel.subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') schedule('polling');
      });
    } catch { /* polling sigue activo */ }
    const polling = setInterval(() => schedule('polling'), 30000);
    const onFocus = () => schedule('foco');
    const onVisibility = () => { if (document.visibilityState === 'visible') schedule('foco'); };
    const onOnline = () => { setSyncStatus('sincronizando'); schedule('foco'); };
    const onOffline = () => setSyncStatus('sin-conexion');
    const onFocusOut = () => { if (syncPendingRef.current) schedule('foco'); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      cancelled = true;
      if (reloadTimer) clearTimeout(reloadTimer);
      clearInterval(polling);
      unsubscribeAlerts();
      if (channel) void supabase.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [userSession, refreshAllData]);

  // Handlers
  const handleAddClinicalNote = (data: { notes: string; prescription?: string }) => {
    if (bloquearSiDemo('agregar nota clínica')) return;
    if (!selectedPatient.id) {
      avisar.error('No hay un paciente real seleccionado: no se guardó la nota.');
      return;
    }
    const newNote: ClinicalNote = {
      id: 'note-' + Date.now(),
      patientId: selectedPatient.id,
      date: new Date().toISOString(),
      vetName: userSession ? userSession.name : 'Veterinaria',
      notes: data.notes,
      prescription: data.prescription
    };
    setClinicalNotes([newNote, ...clinicalNotes]);
    insertClinicalNoteToSupabase(newNote, {
      veterinarioUserKey: loadSavedUserSession()?.username
    }).then(res => {
      // Adoptar el uuid aunque el paso 2 haya fallado: la fila existe.
      if (res.id) adoptarUuidEnSesion(newNote.id, res.id);
      if (!res.success && res.error) avisar.error(res.error);
    });
  };

  const handleSaveFullConsultation = (data: {
    patientId: string;
    vetName: string;
    vetLicenseNumber?: string;
    notes: string;
    prescription?: string;
    prescriptionUrl?: string;
    attachments?: string[];
    attachmentUrls?: string[];
    sintomas?: string;
    recomendaciones?: string;
    proximaCitaId?: string;
    citaId?: string;
    veterinarioUserKey?: string;
  }) => {
    if (bloquearSiDemo('guardar consulta')) return;
    const citaAtendidaId = data.citaId || pendingConsultationAppointment?.id;
    const newNote: ClinicalNote = {
      id: 'note-' + Date.now(),
      patientId: data.patientId,
      date: new Date().toISOString(),
      vetName: data.vetName,
      vetLicenseNumber: data.vetLicenseNumber || undefined,
      notes: data.notes,
      prescription: data.prescription,
      prescriptionUrl: data.prescriptionUrl,
      attachments: data.attachments,
      attachmentUrls: data.attachmentUrls,
      sintomas: data.sintomas,
      recomendaciones: data.recomendaciones,
      proximaCitaId: data.proximaCitaId,
      citaId: citaAtendidaId
    };
    setClinicalNotes([newNote, ...clinicalNotes]);
    insertClinicalNoteToSupabase(newNote, {
      veterinarioUserKey: data.veterinarioUserKey
    }).then(res => {
      // Adoptar el uuid aunque el paso 2 haya fallado: la fila existe.
      if (res.id) adoptarUuidEnSesion(newNote.id, res.id);
      if (res.success) {
        // Cerrar la cita atendida solo cuando la consulta quedó guardada.
        if (citaAtendidaId) {
          setMedicalAppointments(prev => prev.map(a =>
            a.id === citaAtendidaId ? { ...a, status: 'completed' as const } : a
          ));
          void updateMedicalAppointmentInSupabase(citaAtendidaId, { status: 'completed' });
          setPendingConsultationAppointment(null);
        }
      } else {
        if (res.error) avisar.error(res.error);
        if (citaAtendidaId) {
          setNotifModal({
            isOpen: true, title: 'Consulta no sincronizada', type: 'warning',
            message: 'La consulta quedó en esta sesión, pero no se confirmó en línea; la cita no se marcó completada para poder reintentarlo.'
          });
        }
      }
    });

    const pat = patients.find(p => p.id === data.patientId);
    if (pat) {
      setSelectedPatient(pat);
    }
    setActiveModuleState('pacientes');
    setActiveSubmodule('ficha-pacientes');
  };

  const handleStartConsultation = (appointment: MedicalAppointment) => {
    const pat = patients.find(p => p.id === appointment.patientId);
    if (!pat) {
      setNotifModal({
        isOpen: true,
        title: 'Cliente provisional sin ficha',
        type: 'warning',
        message:
          'Esta cita del portal/WhatsApp todavía no está vinculada a una ficha. ' +
          'Verifica tutor y mascota en recepción y vincúlalos antes de iniciar la consulta; ' +
          'no se vinculó automáticamente para evitar duplicados.'
      });
      return;
    }
    setSelectedPatient(pat);
    setPendingConsultationAppointment(appointment);
    setActiveModuleState('clinica');
    setActiveSubmodule('fichas-medicas');
  };

  const handleUpdateClinicalNote = (noteId: string, updatedFields: { notes?: string; prescription?: string }) => {
    if (bloquearSiDemo('editar nota clínica')) return;
    setClinicalNotes(prev => updateClinicalNoteRecord(prev, noteId, updatedFields));
    updateClinicalNoteInSupabase(noteId, updatedFields);
  };

  const handleDeleteClinicalNote = (noteId: string) => {
    if (bloquearSiDemo('eliminar nota clínica')) return;
    setClinicalNotes(prev => deleteClinicalNoteRecord(prev, noteId));
    deleteClinicalNoteFromSupabase(noteId);
  };

  const handleAddVaccineToCatalog = (name: string, frequencyDays: number) => {
    if (bloquearSiDemo('agregar vacuna al catálogo')) return;
    const newItem: VaccineCatalogItem = {
      id: 'vac-' + Date.now(),
      name,
      frequencyDays
    };
    setVaccineCatalog(prev => [...prev, newItem]);
    insertVaccineCatalogItemToSupabase(newItem).then(res => {
      if (res.success) adoptarUuidEnSesion(newItem.id, res.id);
    });
  };

  const handleUpdateVaccineInCatalog = (id: string, name: string, frequencyDays: number) => {
    if (bloquearSiDemo('editar vacuna del catálogo')) return;
    setVaccineCatalog(prev => prev.map(v => v.id === id ? { ...v, name, frequencyDays } : v));
    updateVaccineCatalogItemInSupabase(id, { name, frequencyDays });
  };

  const handleDeleteVaccineFromCatalog = (id: string) => {
    if (bloquearSiDemo('eliminar vacuna del catálogo')) return;
    setVaccineCatalog(prev => prev.filter(v => v.id !== id));
    deleteVaccineCatalogItemFromSupabase(id);
  };

  const handleRegisterDosis = (data: { patientId?: string; vaccineId: string; applicationDate: string; vetName: string; batch?: string }) => {
    if (bloquearSiDemo('registrar dosis')) return;
    const targetPatientId = data.patientId || selectedPatient.id;
    if (!targetPatientId) {
      avisar.error('No hay un paciente real seleccionado: no se registró la dosis.');
      return;
    }
    let vac = vaccineCatalog.find(v => v.id === data.vaccineId || v.name.toLowerCase() === data.vaccineId.toLowerCase());

    if (!vac) {
      vac = {
        id: data.vaccineId || `vac-${Date.now()}`,
        name: data.vaccineId || 'Vacuna General',
        frequencyDays: 365
      };
    }

    const newDosis = createDosisRecord(
      targetPatientId,
      vac,
      data.applicationDate,
      data.vetName || (userSession ? userSession.name : 'Veterinaria'),
      undefined,
      data.batch
    );

    setVaccineDoses(prev => [newDosis, ...prev]);
    insertVaccineDosisToSupabase(newDosis).then(res => {
      if (res.success) adoptarUuidEnSesion(newDosis.id, res.id);
    });

    // Sync patient's requiredVaccines status to 'aplicada'
    setPatients(prevPatients => {
      const updated = prevPatients.map(p => {
        if (p.id === targetPatientId && p.requiredVaccines) {
          const updatedReqs = p.requiredVaccines.map(req => {
            if (req.vaccineName.toLowerCase() === vac!.name.toLowerCase()) {
              return { ...req, status: 'aplicada' as const, appliedDate: data.applicationDate };
            }
            return req;
          });
          const updatedPatient = { ...p, requiredVaccines: updatedReqs };
          updatePatientInSupabase(updatedPatient);
          return updatedPatient;
        }
        return p;
      });
      return updated;
    });
  };

  const handleDeleteDosis = (dosisId: string) => {
    if (bloquearSiDemo('eliminar dosis')) return;
    setVaccineDoses(prev => prev.filter(d => d.id !== dosisId));
    deleteVaccineDosisFromSupabase(dosisId);
  };

  const handleRemoveDosisByVaccine = (patientId: string, vaccineName: string) => {
    if (bloquearSiDemo('eliminar dosis')) return;
    setVaccineDoses(prev => prev.filter(d => !(d.patientId === patientId && d.vaccineName.toLowerCase() === vaccineName.toLowerCase())));
    deleteVaccineDosesByPatientAndVaccineFromSupabase(patientId, vaccineName);
  };

  const handleUpdatePatients = (updatedPatients: Patient[]) => {
    if (bloquearSiDemo('guardar cambios de pacientes')) return;
    // Detecta cambios de estado de cirugía para avisar al tutor por WhatsApp.
    for (const updated of updatedPatients) {
      const previous = patients.find((p) => p.id === updated.id);
      if (
        previous &&
        updated.surgeryStatus &&
        updated.surgeryStatus !== previous.surgeryStatus
      ) {
        notifyTutorOfSurgeryStatus(updated, updated.surgeryStatus);
      }
    }
    setPatients(updatedPatients);
    setSelectedPatient(prev => {
      const match = updatedPatients.find(p => p.id === prev?.id);
      return match || updatedPatients[0] || PACIENTE_VACIO;
    });
    // Solo se persiste quien cambió de verdad (la caché de firmas de
    // supabaseService es la segunda barrera contra reescrituras).
    updatedPatients
      .filter(p => {
        const previous = patients.find(prev => prev.id === p.id);
        return !previous || JSON.stringify(previous) !== JSON.stringify(p);
      })
      .forEach(p => {
        updatePatientInSupabase(p);
      });
  };

  /** Aviso al tutor cuando cambia el estado de cirugía de su mascota. */
  const notifyTutorOfSurgeryStatus = (
    patient: Patient,
    status: NonNullable<Patient['surgeryStatus']>
  ) => {
    const phone = normalizeMxPhone(patient.ownerPhone);
    if (!phone) return;
    const message = buildSurgeryStatusMessage(patient, status);
    queueOutboxMessage({
      kind: 'cirugia',
      phone,
      message,
      patientId: patient.id,
      patientName: patient.name,
    });
    refreshOutbox();
    if (isEvolutionConfigured()) {
      void processOutbox(
        (p, text) => evolutionService.sendTextMessage(p, text),
        true
      ).then(() => refreshOutbox()).catch(() => {});
    }
  };

  // --- Notificación al tutor por WhatsApp cuando cambia una cita ---
  // Solo se notifica si la cita viene de WhatsApp (source === 'whatsapp'),
  // para no spamear a tutores cuyas citas no se gestionaron por ese canal.
  // Envío directo desde este navegador (legado). En modo bandeja o
  // servidor, los mensajes quedan en la bandeja de salida / salen del
  // servidor; nunca se finge un envío desde aquí.
  const isEvolutionConfigured = () => obtenerEstadoWhatsApp().modo === 'navegador';

  const notifyTutorOfAppointmentChange = (
    appointment: MedicalAppointment,
    change: 'created' | 'confirmed' | 'cancelled' | 'rescheduled'
  ) => {
    if (appointment.source !== 'whatsapp') return;
    void notifyAppointmentChange({
      appointment,
      change,
      patients,
      send: (phone, text) => evolutionService.sendTextMessage(phone, text),
      isConfigured: isEvolutionConfigured(),
    }).catch(() => {});
  };

  const handleAddMedicalAppointment = (app: Omit<MedicalAppointment, 'id'>, source: 'whatsapp' | 'pagina' = 'pagina'): boolean => {
    void registrarMovimientoDispositivo('agenda', userSession?.username || userSession?.name || 'Usuario', `Agendamiento desde ${source}`);
    if (bloquearSiDemo('agendar cita médica')) return false;
    // Anti-doble-reserva: no se agenda si el horario choca con otra cita
    // vigente ese día (ni desde la página ni desde WhatsApp).
    const duration = app.endTime ? calculateDurationMinutes(app.time, app.endTime) || 60 : 60;
    if (!isSlotFree(app.date, app.time, medicalAppointments, duration)) {
      setNotifModal({
        isOpen: true,
        title: 'Horario ocupado',
        type: 'warning',
        message: `El ${app.date.split('-').reverse().join('/')} a las ${app.time} ya está ocupado. Elige otro horario.`
      });
      return false;
    }
    const whatsappPhone = source === 'whatsapp'
      ? normalizeMxPhone(app.whatsappPhone || patients.find(p => p.id === app.patientId)?.ownerPhone)
      : undefined;
    const newApp: MedicalAppointment = {
      ...app,
      id: 'app-' + Date.now(),
      source,
      ...(whatsappPhone ? { whatsappPhone } : {}),
    };
    setMedicalAppointments([...medicalAppointments, newApp]);
    insertMedicalAppointmentToSupabase(newApp).then(res => {
      if (res.success) adoptarUuidEnSesion(newApp.id, res.id);
    });
    return true;
  };

  const handleUpdateMedicalAppointment = (id: string, updates: Partial<MedicalAppointment>) => {
    if (bloquearSiDemo('actualizar cita médica')) return;
    const previous = medicalAppointments.find(a => a.id === id);
    const mergedPrevio = previous ? { ...previous, ...updates } : null;
    const cambiaHorario = Boolean(updates.date || updates.time || updates.endTime || updates.durationMinutes);
    if (mergedPrevio && cambiaHorario && mergedPrevio.status !== 'cancelled') {
      const duracion = mergedPrevio.durationMinutes || calculateDurationMinutes(mergedPrevio.time, mergedPrevio.endTime || '') || 60;
      const otras = medicalAppointments.filter(a => a.id !== id);
      if (!isSlotFree(mergedPrevio.date, mergedPrevio.time, otras, duracion)) {
        setNotifModal({
          isOpen: true, title: 'Horario ocupado', type: 'warning',
          message: `No se reagendó: el ${mergedPrevio.date.split('-').reverse().join('/')} a las ${mergedPrevio.time} choca con otra cita o está fuera del horario Lun–Sáb 08:00–19:00.`
        });
        return;
      }
    }
    setMedicalAppointments(prev => prev.map(a => a.id === id ? { ...a, ...updates } : a));
    updateMedicalAppointmentInSupabase(id, updates);
    if (previous) {
      const merged: MedicalAppointment = { ...previous, ...updates };
      let change: 'confirmed' | 'cancelled' | 'rescheduled' | null = null;
      if (updates.status === 'confirmed' && previous.status !== 'confirmed') {
        change = 'confirmed';
      } else if (updates.status === 'cancelled' && previous.status !== 'cancelled') {
        change = 'cancelled';
      } else if (
        (updates.date && updates.date !== previous.date) ||
        (updates.time && updates.time !== previous.time)
      ) {
        change = 'rescheduled';
      }
      if (change) notifyTutorOfAppointmentChange(merged, change);
    }
  };

  const handleDeleteMedicalAppointment = (id: string) => {
    if (bloquearSiDemo('eliminar cita médica')) return;
    const target = medicalAppointments.find(a => a.id === id);
    if (target) notifyTutorOfAppointmentChange(target, 'cancelled');
    setMedicalAppointments(prev => deleteAppointmentFromList(prev, id));
    deleteMedicalAppointmentFromSupabase(id);
  };

  // --- Recordatorios automáticos de citas (2 horas antes) ---
  // El motor corre en la app: revisa al abrir y cada 5 minutos. Genera el
  // recordatorio con CONFIRMAR / CANCELAR / REAGENDAR y lo deja en la
  // bandeja de salida; si Evolution está configurado lo envía, si no queda
  // listo para enviar desde la vista Recordatorios. El envío 24/7 sin
  // abrir la app requiere el servidor Evolution + QR (pendiente).
  const handleScanReminders = useCallback(() => {
    if (MODO_DEMO_EXPLICITO) return;
    const created = queueDueReminders(medicalAppointments, patients, new Date(), obtenerAjustesClinicaVigentes());
    if (created.length > 0) {
      refreshOutbox();
      if (isEvolutionConfigured()) {
        void processOutbox(
          (phone, text) => evolutionService.sendTextMessage(phone, text),
          true
        ).then(() => refreshOutbox()).catch(() => {});
      }
      setNotifModal({
        isOpen: true,
        title: 'Recordatorios de citas',
        type: 'info',
        message: `Se ${created.length === 1 ? 'generó 1 recordatorio' : `generaron ${created.length} recordatorios`} de citas próximas (2 horas antes). ${isEvolutionConfigured() ? 'Se están enviando por WhatsApp.' : 'Quedaron en la bandeja de salida, listos para enviar.'}`
      });
    }
  }, [medicalAppointments, patients, refreshOutbox]);

  useEffect(() => {
    handleScanReminders();
    const timer = setInterval(handleScanReminders, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [handleScanReminders]);

  const handleProcessOutbox = useCallback(() => {
    if (bloquearSiDemo('enviar mensajes de WhatsApp')) return;
    void processOutbox(
      (phone, text) => evolutionService.sendTextMessage(phone, text),
      isEvolutionConfigured()
    ).then((result) => {
      refreshOutbox();
      setNotifModal({
        isOpen: true,
        title: 'Bandeja de salida de WhatsApp',
        type: result.failed > 0 ? 'warning' : 'success',
        message: result.sent > 0
          ? `Se enviaron ${result.sent} mensaje(s) por WhatsApp.${result.failed > 0 ? ` ${result.failed} fallaron.` : ''}`
          : isEvolutionConfigured()
            ? 'No se pudo enviar: revisa que el número de la clínica siga conectado.'
            : 'WhatsApp automático aún no conectado: los mensajes siguen en la bandeja de salida, listos para enviarse por wa.me o copiarse.'
      });
    }).catch(() => {});
  }, [refreshOutbox, bloquearSiDemo]);

  const handleDeleteOutboxMessage = useCallback((id: string) => {
    if (bloquearSiDemo('eliminar mensaje de la bandeja')) return;
    deleteOutboxMessage(id);
    refreshOutbox();
  }, [refreshOutbox, bloquearSiDemo]);

  /** Encola un recordatorio de vacunas/desparasitación para el tutor. */
  const handleQueueVaccineReminder = useCallback((patient: Patient) => {
    if (bloquearSiDemo('encolar recordatorio de vacunas')) return;
    const phone = normalizeMxPhone(patient.ownerPhone);
    if (!phone) {
      setNotifModal({
        isOpen: true,
        title: 'Sin teléfono del tutor',
        type: 'warning',
        message: `No hay teléfono registrado para el tutor de ${patient.name}.`
      });
      return;
    }
    const evaluation = evaluatePatientVaccineSchedule(
      patient,
      vaccineDoses,
      formatDateToISO(new Date())
    );
    const message = buildVaccineReminderMessage(patient, evaluation);
    queueOutboxMessage({
      kind: 'vacuna',
      phone,
      message,
      patientId: patient.id,
      patientName: patient.name,
    });
    refreshOutbox();
    setNotifModal({
      isOpen: true,
      title: 'Recordatorio de vacunas',
      type: 'success',
      message: `El recordatorio de vacunas de ${patient.name} quedó en la bandeja de salida de WhatsApp.`
    });
  }, [vaccineDoses, refreshOutbox, bloquearSiDemo]);

  // --- Bot de WhatsApp: citas creadas desde el chat (o desde el simulador) ---
  const createAppointmentFromBotBooking = (
    booking: { petName?: string; reason?: string; date?: string; time?: string },
    phone: string,
    ownerNameHint?: string
  ) => {
    const petName = String(booking?.petName || '').trim();
    const matchedPatient = petName
      ? patients.find(p => p.name.trim().toLowerCase() === petName.toLowerCase())
      : undefined;
    const today = formatDateToISO(new Date());
    const date = booking?.date || today;
    let time = booking?.time || findNextFreeSlot(date, medicalAppointments) || '08:00';
    // Si el horario pedido ya se ocupó entre tanto, usa el siguiente libre.
    if (!isSlotFree(date, time, medicalAppointments, 60)) {
      time = findNextFreeSlot(date, medicalAppointments) || time;
    }
    const ownerName = matchedPatient?.ownerName || ownerNameHint || phone || 'Tutor WhatsApp';

    handleAddMedicalAppointment({
      patientId: matchedPatient ? matchedPatient.id : `whatsapp-${phone || 'sin-telefono'}`,
      patientName: matchedPatient ? matchedPatient.name : (petName || 'Mascota'),
      species: matchedPatient ? matchedPatient.species : 'Otro',
      breed: matchedPatient ? matchedPatient.breed : '',
      ownerName,
      vetName: 'Bot WhatsApp',
      date,
      time,
      endTime: calculateEndTime(time, 60),
      reason: booking?.reason || 'Cita por WhatsApp',
      status: 'confirmed',
      whatsappPhone: phone || undefined,
    }, 'whatsapp');
  };

  const handleBotBookingComplete = (booking: any, chat: any) => {
    const phone = normalizeMxPhone(extractPhoneFromChat(chat)) || '';
    const chatName = chat?.pushName || chat?.name || chat?.verifiedName || '';
    createAppointmentFromBotBooking(booking, phone, chatName);
  };

  /** Acciones del bot sobre citas: cancelar, reprogramar o confirmar. */
  const handleBotAppointmentUpdate = (action: {
    type: 'cancel' | 'reschedule' | 'confirm';
    appointmentId: string;
    date?: string;
    time?: string;
  }) => {
    if (action.type === 'cancel') {
      handleUpdateMedicalAppointment(action.appointmentId, { status: 'cancelled' });
    } else if (action.type === 'confirm') {
      handleUpdateMedicalAppointment(action.appointmentId, { status: 'confirmed' });
    } else if (action.type === 'reschedule' && action.date && action.time) {
      handleUpdateMedicalAppointment(action.appointmentId, {
        date: action.date,
        time: action.time,
        endTime: calculateEndTime(action.time, 60),
      });
    }
  };

  const handleBotUrgentDetected = (chat: any, matchedKeywords: string[]) => {
    const phone = normalizeMxPhone(extractPhoneFromChat(chat)) || '';
    const today = formatDateToISO(new Date());
    const keywords = Array.isArray(matchedKeywords) ? matchedKeywords : [];

    // Evita duplicados: si ya existe hoy una cita urgente de WhatsApp para
    // ese mismo teléfono, no se crea otra.
    const alreadyExists = medicalAppointments.some(a =>
      a.date === today &&
      a.source === 'whatsapp' &&
      a.status !== 'cancelled' &&
      a.reason.startsWith('Urgencia por WhatsApp') &&
      (
        (a.whatsappPhone && phone && normalizeMxPhone(a.whatsappPhone) === phone) ||
        (phone && patients.some(p => p.id === a.patientId && normalizeMxPhone(p.ownerPhone) === phone))
      )
    );
    if (alreadyExists) {
      setNotifModal({
        isOpen: true,
        title: 'Urgencia por WhatsApp',
        type: 'info',
        message: 'Ya existe una cita urgente de WhatsApp para este número hoy.'
      });
      return;
    }

    const matchedPatient = phone ? findClientForPhone(phone, patients) : null;
    const slotToday = findNextFreeSlot(today, medicalAppointments);
    let date = today;
    let time = slotToday;
    if (!time) {
      // Sin hueco hoy: mañana a las 08:00.
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      date = formatDateToISO(tomorrow);
      time = '08:00';
    }
    const chatName = chat?.pushName || chat?.name || chat?.verifiedName || '';

    handleAddMedicalAppointment({
      patientId: matchedPatient ? matchedPatient.id : `whatsapp-${phone || 'sin-telefono'}`,
      patientName: matchedPatient ? matchedPatient.name : 'Mascota (WhatsApp)',
      species: matchedPatient ? matchedPatient.species : 'Otro',
      breed: matchedPatient ? matchedPatient.breed : '',
      ownerName: matchedPatient ? matchedPatient.ownerName : (chatName || phone || 'Tutor WhatsApp'),
      vetName: 'Bot WhatsApp',
      date,
      time,
      endTime: calculateEndTime(time, 60),
      reason: `Urgencia por WhatsApp: ${keywords.join(', ')}`,
      status: 'pending',
      whatsappPhone: phone || undefined,
    }, 'whatsapp');

    setNotifModal({
      isOpen: true,
      title: 'Urgencia por WhatsApp',
      type: 'warning',
      message: `Se detectó una urgencia por WhatsApp y se creó una cita urgente en la Agenda para el ${date} a las ${time}.`
    });
  };

  const handleAddGroomingAppointment = (app: Omit<GroomingAppointment, 'id'>) => {
    if (bloquearSiDemo('agendar cita de peluquería')) return;
    const newApp: GroomingAppointment = {
      ...app,
      id: 'groom-' + Date.now()
    };
    setGroomingAppointments([...groomingAppointments, newApp]);
    insertGroomingAppointmentToSupabase(newApp).then(res => {
      if (res.success) adoptarUuidEnSesion(newApp.id, res.id);
    });
  };

  const handleUpdateGroomingAppointment = (id: string, updates: Partial<GroomingAppointment>) => {
    if (bloquearSiDemo('actualizar cita de peluquería')) return;
    setGroomingAppointments(prev => prev.map(g => g.id === id ? { ...g, ...updates } : g));
    updateGroomingAppointmentInSupabase(id, updates);
  };

  const handleDeleteGroomingAppointment = (id: string) => {
    if (bloquearSiDemo('eliminar cita de peluquería')) return;
    setGroomingAppointments(prev => deleteAppointmentFromList(prev, id));
    deleteGroomingAppointmentFromSupabase(id);
  };

  // --- Conceptos y precios: sincronización catálogo <-> pos_conceptos ---
  // Al crear/editar en Inventario se hace upsert del concepto
  // 'pos-concepto-<uuid>' para que el cargo en Caja no falle por FK y
  // el precio sea el mismo en ambos lados. Sin sesión Auth o sin uuid
  // real no se escribe nada (modo local, como hasta ahora); un fallo de
  // sincronización nunca bloquea el flujo de Inventario.
  const sincronizarConceptoDeServicio = (servicio: ServiceCatalogItem) => {
    void sincronizarConceptoDesdeServicio(
      {
        id: servicio.id,
        nombre: servicio.name,
        precio: servicio.price,
        activo: servicio.isActive !== false
      },
      userSession?.username
    ).catch(() => {});
  };

  const sincronizarConceptoDeProducto = (producto: Product) => {
    void sincronizarConceptoDesdeProducto(
      {
        id: producto.id,
        nombre: producto.name,
        categoria: producto.category,
        precio: producto.price
      },
      userSession?.username
    ).catch(() => {});
  };

  // La vista Conceptos y precios avisa cuando creó/actualizó una fila
  // del catálogo: se refleja en el estado sin recargar, conservando los
  // campos locales (categoría de dominio, descripción, stock).
  const handleServicioCatalogoSincronizado = (item: ServiceCatalogItem) => {
    setServicesCatalog(prev =>
      prev.some(s => s.id === item.id)
        ? prev.map(s =>
            s.id === item.id
              ? {
                  ...s,
                  name: item.name,
                  price: item.price,
                  isActive: item.isActive,
                  priceLastUpdated: item.priceLastUpdated
                }
              : s
          )
        : [...prev, item]
    );
  };

  const handleProductoSincronizado = (producto: Product) => {
    setProducts(prev =>
      prev.some(p => p.id === producto.id)
        ? prev.map(p =>
            p.id === producto.id ? { ...p, name: producto.name, price: producto.price } : p
          )
        : [...prev, producto]
    );
  };

  const handleAddStockEntry = (productId: string, quantity: number, provider?: string) => {
    if (bloquearSiDemo('registrar entrada de inventario')) return;
    const product = products.find(p => p.id === productId);
    if (!product) return;
    const { updatedProduct } = recordStockEntry(product, quantity, provider);
    setProducts(products.map(p => p.id === productId ? updatedProduct : p));
    upsertProductToSupabase(updatedProduct).then(res => {
      if (res.success) {
        adoptarUuidEnSesion(productId, res.id);
        sincronizarConceptoDeProducto(res.id ? { ...updatedProduct, id: res.id } : updatedProduct);
      }
    });
  };

  const handleAddProduct = async (newProduct: Omit<Product, 'id'>) => {
    if (bloquearSiDemo('crear producto')) return;
    const product: Product = {
      ...newProduct,
      id: 'prod-' + Date.now()
    };
    const res = await insertProductToSupabase(product);
    if (res.success) {
      // Se adopta el uuid antes de entrar al estado; el ayudante además
      // re-apunta cualquier referencia de la sesión al id local.
      adoptarUuidEnSesion(product.id, res.id);
      const productoGuardado = res.id ? { ...product, id: res.id } : product;
      sincronizarConceptoDeProducto(productoGuardado);
      setProducts(prev => [...prev, productoGuardado]);
      setNotifModal({
        isOpen: true,
        title: '¡Producto Creado!',
        type: 'success',
        message: `El producto "${product.name}" se guardó correctamente.`
      });
    } else {
      setNotifModal({
        isOpen: true,
        title: 'Error al Guardar Producto',
        type: 'warning',
        message: res.error || `No se pudo guardar el producto "${product.name}" en el sistema. Por favor intente nuevamente.`
      });
    }
  };

  const handleUpdateProduct = (id: string, prodData: Partial<Product>) => {
    if (bloquearSiDemo('editar producto')) return;
    const actual = products.find(p => p.id === id);
    setProducts(prev => prev.map(p => p.id === id ? { ...p, ...prodData } : p));
    updateProductInSupabase(id, prodData).then(res => {
      if (res.success) {
        adoptarUuidEnSesion(id, res.id);
        if (actual) {
          sincronizarConceptoDeProducto({ ...actual, ...prodData, id: res.id || id });
        }
      }
    });
  };

  const handleDeleteProduct = (id: string) => {
    if (bloquearSiDemo('eliminar producto')) return;
    setProducts(prev => prev.filter(p => p.id !== id));
    deleteProductFromSupabase(id);
    // El concepto no se borra (cargos históricos): se desactiva.
    void desactivarConceptoDeCatalogo(id).catch(() => {});
  };

  const handleAddServiceToCatalog = async (item: Omit<ServiceCatalogItem, 'id'>) => {
    if (bloquearSiDemo('crear servicio')) return;
    const newItem: ServiceCatalogItem = {
      ...item,
      id: 'srv-' + Date.now(),
      isActive: true,
      priceLastUpdated: new Date().toISOString().substring(0, 10)
    };
    const res = await insertServiceCatalogItemToSupabase(newItem);
    if (res.success) {
      adoptarUuidEnSesion(newItem.id, res.id);
      const servicioGuardado = res.id ? { ...newItem, id: res.id } : newItem;
      sincronizarConceptoDeServicio(servicioGuardado);
      setServicesCatalog(prev => [...prev, servicioGuardado]);
      setNotifModal({
        isOpen: true,
        title: '¡Servicio Creado!',
        type: 'success',
        message: `El servicio "${newItem.name}" se guardó correctamente.`
      });
    } else {
      setNotifModal({
        isOpen: true,
        title: 'Error al Guardar Servicio',
        type: 'warning',
        message: res.error || `No se pudo guardar el servicio "${newItem.name}" en el sistema. Por favor intente nuevamente.`
      });
    }
  };

  const handleUpdateServiceInCatalog = (id: string, itemData: Partial<ServiceCatalogItem>) => {
    if (bloquearSiDemo('editar servicio')) return;
    const actual = servicesCatalog.find(s => s.id === id);
    const actualizado = actual
      ? { ...actual, ...itemData, priceLastUpdated: new Date().toISOString().substring(0, 10) }
      : null;
    setServicesCatalog(prev => prev.map(s => s.id === id ? { ...s, ...itemData, priceLastUpdated: new Date().toISOString().substring(0, 10) } : s));
    updateServiceCatalogItemInSupabase(id, { ...itemData, priceLastUpdated: new Date().toISOString().substring(0, 10) }).then(res => {
      if (res.success && actualizado) sincronizarConceptoDeServicio(actualizado);
    });
  };

  const handleDeleteServiceFromCatalog = (id: string) => {
    if (bloquearSiDemo('eliminar servicio')) return;
    setServicesCatalog(prev => prev.filter(s => s.id !== id));
    deleteServiceCatalogItemFromSupabase(id);
    // El concepto no se borra (cargos históricos): se desactiva.
    void desactivarConceptoDeCatalogo(id).catch(() => {});
  };

  const handleUpdateServicesCatalog = (updatedServices: ServiceCatalogItem[]) => {
    if (bloquearSiDemo('guardar catálogo de servicios')) return;
    setServicesCatalog(updatedServices);
    updatedServices.forEach(item => {
      updateServiceCatalogItemInSupabase(item.id, item).then(res => {
        if (res.success) sincronizarConceptoDeServicio(item);
      });
    });
  };

  const handleAdjustStock = (productId: string, newStock: number, reason: string) => {
    if (bloquearSiDemo('ajustar inventario')) return;
    const product = products.find(p => p.id === productId);
    if (!product) return;
    const { updatedProduct } = recordStockAdjustment(product, newStock, reason);
    setProducts(products.map(p => p.id === productId ? updatedProduct : p));
    upsertProductToSupabase(updatedProduct).then(res => {
      if (res.success) {
        adoptarUuidEnSesion(productId, res.id);
        sincronizarConceptoDeProducto(res.id ? { ...updatedProduct, id: res.id } : updatedProduct);
      }
    });
  };

  const handleBulkUpdateProducts = (updatedProducts: Product[]) => {
    if (bloquearSiDemo('guardar productos')) return;
    setProducts(updatedProducts);
    updatedProducts.forEach(p => {
      upsertProductToSupabase(p).then(res => {
        if (res.success) {
          adoptarUuidEnSesion(p.id, res.id);
          sincronizarConceptoDeProducto(res.id ? { ...p, id: res.id } : p);
        }
      });
    });
  };

  const handleAddPatient = async (patientData: {
    name: string;
    species: any;
    breed: string;
    sex: any;
    birthDate: string;
    ownerName: string;
    ownerPhone?: string;
    weightKg?: number;
    alerts?: string[];
    /** uuid del tutor existente elegido: se reutiliza su fila. */
    ownerId?: string;
  }) => {
    if (bloquearSiDemo('crear paciente')) return;
    const newPat = createNewPatientRecord(patientData);
    const res = await insertPatientToSupabase(newPat);
    if (res.success) {
      // Adopción del uuid del paciente y del tutor (res.ownerId): sin
      // esto, editar al paciente o a su tutor antes de recargar caería
      // en modo local. Sin id devuelto se conserva el id local.
      adoptarUuidEnSesion(newPat.id, res.id);
      adoptarUuidEnSesion(newPat.ownerId, res.ownerId);
      const pacienteGuardado: Patient = {
        ...newPat,
        id: res.id || newPat.id,
        ownerId: res.ownerId || newPat.ownerId
      };
      setPatients(prev => [pacienteGuardado, ...prev]);
      setSelectedPatient(pacienteGuardado);
      setActiveModuleState('pacientes');
      setActiveSubmodule('ficha-pacientes');
      setNotifModal({
        isOpen: true,
        title: '¡Paciente Guardado!',
        type: 'success',
        message: `¡Paciente ${newPat.name} guardado exitosamente!`
      });
    } else {
      setNotifModal({
        isOpen: true,
        title: 'Error al Guardar Paciente',
        type: 'warning',
        message: res.error || `No se pudo guardar el paciente "${newPat.name}" en el sistema. Por favor intente nuevamente.`
      });
    }
  };

  const syncProductsAfterBill = (bill: SupplierBill) => {
    if (!bill.items || bill.items.length === 0) return;
    setProducts(prevProducts => {
      const nextProducts = processStockReceiptFromBill(bill, prevProducts);
      nextProducts.forEach(p => {
        upsertProductToSupabase(p).then(res => {
          if (res.success) {
            adoptarUuidEnSesion(p.id, res.id);
            sincronizarConceptoDeProducto(res.id ? { ...p, id: res.id } : p);
          }
        });
      });
      return nextProducts;
    });
  };

  const handleAddSupplierBill = async (billData: Omit<SupplierBill, 'id'>) => {
    if (bloquearSiDemo('guardar factura de proveedor')) return;
    const bill = createSupplierBillRecord(billData);
    setSupplierBills([bill, ...supplierBills]);

    syncProductsAfterBill(bill);

    const res = await insertSupplierBillToSupabase(bill);
    // Al adoptar el uuid, los pagos de la sesión que apuntaban al id
    // local de la factura quedan re-apuntados (pago→factura).
    if (res.success) adoptarUuidEnSesion(bill.id, res.id);
    setNotifModal({
      isOpen: true,
      title: res.success ? '¡Factura Guardada!' : 'Aviso de Almacenamiento',
      type: res.success ? 'success' : 'warning',
      message: res.success
        ? `¡Factura N° ${bill.invoiceNumber} de ${bill.supplierName} guardada exitosamente!`
        : `Factura agregada localmente. (${res.error || 'Verifique la conexión'})`
    });
  };

  const handleUpdateSupplierBill = async (id: string, billData: Omit<SupplierBill, 'id'>) => {
    if (bloquearSiDemo('actualizar factura de proveedor')) return;
    setSupplierBills(prev => prev.map(b => b.id === id ? { ...billData, id } : b));
    
    const updatedBill = { ...billData, id };
    syncProductsAfterBill(updatedBill);

    const res = await updateSupplierBillInSupabase(id, billData);
    setNotifModal({
      isOpen: true,
      title: res.success ? '¡Factura Actualizada!' : 'Aviso de Almacenamiento',
      type: res.success ? 'success' : 'warning',
      message: res.success
        ? `¡Factura N° ${billData.invoiceNumber} de ${billData.supplierName} actualizada exitosamente!`
        : `Factura actualizada localmente. (${res.error || 'Verifique la conexión'})`
    });
  };

  const handleDeleteSupplierBill = async (id: string) => {
    if (bloquearSiDemo('eliminar factura de proveedor')) return;
    const target = supplierBills.find(b => b.id === id);
    const invNum = target ? target.invoiceNumber : undefined;
    const fullInvNum = target ? formatInvoiceFullNumber(target) : undefined;

    setSupplierBills(prev => prev.filter(b => b.id !== id));
    setPayments(prev => filterPaymentsByDeletedBill(prev, id, invNum, fullInvNum));

    const res = await deleteSupplierBillFromSupabase(id);
    await deleteSupplierPaymentsForBillFromSupabase(id, invNum || fullInvNum);

    setNotifModal({
      isOpen: true,
      title: res.success ? 'Factura Eliminada' : 'Aviso de Almacenamiento',
      type: res.success ? 'success' : 'warning',
      message: res.success
        ? `Factura ${target ? 'N° ' + target.invoiceNumber : ''} y sus pagos asociados fueron eliminados.`
        : `Factura eliminada localmente. (${res.error || 'Verifique la conexión'})`
    });
  };

  const handleAddSupplierQuote = (quoteData: Omit<SupplierQuote, 'id'>) => {
    if (bloquearSiDemo('guardar cotización')) return;
    const quote = createSupplierQuoteRecord(quoteData);
    setSupplierQuotes([quote, ...supplierQuotes]);
    insertSupplierQuoteToSupabase(quote).then(res => {
      if (res.success) adoptarUuidEnSesion(quote.id, res.id);
    });
  };

  const handleUpdateMonthlyBudget = (monthKey: string, budgetAmount: number) => {
    if (bloquearSiDemo('guardar presupuesto')) return;
    setMonthlyBudgets(prev => ({
      ...prev,
      [monthKey]: budgetAmount
    }));
  };

  const handleAddExpense = async (expenseData: Omit<ExpenseRecord, 'id'>) => {
    if (bloquearSiDemo('registrar gasto')) return;
    const newExp = createExpenseRecord(expenseData);
    setExpenses([newExp, ...expenses]);
    const res = await insertExpenseToSupabase(newExp);
    if (res.success) adoptarUuidEnSesion(newExp.id, res.id);
    setNotifModal({
      isOpen: true,
      title: res.success ? '¡Gasto Registrado!' : 'Aviso de Almacenamiento',
      type: res.success ? 'success' : 'warning',
      message: res.success
        ? `¡Gasto de $${newExp.amount.toLocaleString('es-MX')} registrado exitosamente!`
        : `Gasto registrado localmente. (${res.error || 'Verifique la conexión'})`
    });
  };

  const handleUpdateExpense = async (id: string, updatedData: Omit<ExpenseRecord, 'id'>) => {
    if (bloquearSiDemo('editar gasto')) return;
    setExpenses(prev => prev.map(e => e.id === id ? { ...updatedData, id } : e));
    await updateExpenseInSupabase(id, updatedData);
  };

  const handleNavigateToBillingFromAppointment = useCallback((
    patientId: string, 
    serviceName: string, 
    amount: number, 
    appointmentId?: string, 
    appointmentType?: 'medical' | 'grooming'
  ) => {
    const pat = patients.find(p => p.id === patientId);
    if (pat) {
      setSelectedPatient(pat);
    }
    const autoItem: BillItem = {
      id: `appt-${Date.now()}`,
      description: serviceName || 'Consulta / Servicio',
      category: 'Servicio agendado',
      quantity: 1,
      unitPrice: amount || 350,
      discountPercent: 0,
      appointmentId,
      appointmentType
    };
    setPendingBillingItems([autoItem]);
    setActiveModuleState('cobros');
    setActiveSubmodule('nueva-facturacion');
  }, [patients]);

  const handleDeleteExpense = async (id: string) => {
    if (bloquearSiDemo('eliminar gasto')) return;
    setExpenses(prev => prev.filter(e => e.id !== id));
    await deleteExpenseFromSupabase(id);
  };

  const handleDuplicateExpense = (id: string) => {
    if (bloquearSiDemo('duplicar gasto')) return;
    const target = expenses.find(e => e.id === id);
    if (!target) return;
    const duplicated = createExpenseRecord({
      date: target.date,
      responsible: target.responsible,
      category: target.category,
      allocation: target.allocation,
      paymentMethod: target.paymentMethod,
      description: `${target.description} (Copia)`,
      amount: target.amount,
      note: target.note
    });
    setExpenses([duplicated, ...expenses]);
    insertExpenseToSupabase(duplicated).then(res => {
      if (res.success) adoptarUuidEnSesion(duplicated.id, res.id);
    });
  };

  const handleAddPayment = (paymentData: Omit<SupplierPayment, 'id'>) => {
    if (bloquearSiDemo('registrar pago a proveedor')) return;
    const payment = createPaymentRecord(paymentData);
    setPayments(prevPayments => {
      const updatedPayments = [payment, ...prevPayments];

      // Update bill status if fully paid
      if (payment.billId || payment.billInvoiceNumber) {
        setSupplierBills(prevBills => prevBills.map(b => {
          if (b.id === payment.billId || (payment.billInvoiceNumber && b.invoiceNumber.includes(payment.billInvoiceNumber))) {
            const totalPaid = getTotalPaidForBill(updatedPayments, b.id);
            const remaining = Math.max(0, (b.amount || 0) - totalPaid);
            if (remaining === 0) {
              updateSupplierBillInSupabase(b.id, { status: 'paid' });
              return { ...b, status: 'paid' };
            }
          }
          return b;
        }));
      }

      return updatedPayments;
    });
    insertSupplierPaymentToSupabase(payment).then(res => {
      if (res.success) adoptarUuidEnSesion(payment.id, res.id);
    });
    setNotifModal({
      isOpen: true,
      title: '¡Pago Registrado!',
      type: 'success',
      message: `Pago de $${payment.amount.toLocaleString('es-MX')} registrado para la factura ${payment.billInvoiceNumber} de ${payment.supplierName}.`
    });
  };

  const handleCheckout = (data: {
    patientId?: string;
    patientName?: string;
    ownerName?: string;
    documentType: DocumentType;
    paymentMethod: PaymentMethod;
    emitFactura: boolean;
    items: BillItem[];
    voucherName?: string;
    voucherUrl?: string;
    posNumber?: string;
    customInvoiceNumber?: string;
    terminalFolio?: string;
  }) => {
    if (bloquearSiDemo('emitir cobro')) return;
    const pat = patients.find(p => p.id === data.patientId) || selectedPatient;
    const result = processCheckout({
      patientId: pat.id,
      patientName: pat.name,
      ownerName: pat.ownerName,
      documentType: data.documentType,
      emitFactura: data.emitFactura,
      paymentMethod: data.paymentMethod,
      items: data.items,
      productsCatalog: products,
      voucherName: data.voucherName,
      voucherUrl: data.voucherUrl,
      posNumber: data.posNumber,
      customInvoiceNumber: data.customInvoiceNumber,
      terminalFolio: data.terminalFolio
    });
    setReceipts(prev => [result.receipt, ...prev]);
    setProducts(result.updatedProducts);
    insertReceiptToSupabase(result.receipt).then(res => {
      // insertReceiptToSupabase devuelve el uuid del encabezado incluso
      // si falló el detalle (success false con id): la fila ya existe en
      // la base, así que se adopta igual para no quedar en modo local.
      if (res.id) adoptarUuidEnSesion(result.receipt.id, res.id);
    });

    // Marcar solo los turnos correspondientes cobrados en la agenda y persistir en Supabase DB
    const { medicalIdsToComplete, groomingIdsToComplete } = determineAppointmentsToComplete(
      data.items,
      pat.id,
      medicalAppointments,
      groomingAppointments
    );

    if (medicalIdsToComplete.length > 0) {
      setMedicalAppointments(prev => prev.map(app => {
        if (medicalIdsToComplete.includes(app.id)) {
          updateMedicalAppointmentInSupabase(app.id, { status: 'completed' });
          return { ...app, status: 'completed' as const };
        }
        return app;
      }));
    }

    if (groomingIdsToComplete.length > 0) {
      setGroomingAppointments(prev => prev.map(app => {
        if (groomingIdsToComplete.includes(app.id)) {
          updateGroomingAppointmentInSupabase(app.id, { status: 'completed' });
          return { ...app, status: 'completed' as const };
        }
        return app;
      }));
    }

    setNotifModal({
      isOpen: true,
      title: '¡Cobro Emitido!',
      type: 'success',
      message: `¡Cobro emitido exitosamente! Comprobante N° ${result.receipt.receiptNumber}${result.receipt.fiscalFolio ? ' (Folio fiscal: ' + result.receipt.fiscalFolio + ')' : ''}`
    });
    setActiveSubmodule('historial-cobros');
  };

  const handleNavigateFromShortcut = (target: string) => {
    const nav = resolveShortcutNavigationTarget(target);
    setActiveModuleState(nav.module);
    setActiveSubmodule(nav.submodule);
  };

  // Avisos emergentes de toda la app (Sonner), en el tema actual.
  const avisosEmergentes = (
    <Toaster
      theme={theme}
      position="top-right"
      richColors
      closeButton
      toastOptions={{
        style: { fontFamily: 'inherit' },
      }}
    />
  );

  if (isRestoringSession) {
    return (
      <>
        {avisosEmergentes}
        <div className="flex min-h-screen items-center justify-center bg-[#1D4ED8] text-white">
          <p className="text-sm font-semibold">Verificando sesión segura…</p>
        </div>
      </>
    );
  }

  if (!userSession) {
    return (
      <>
        {avisosEmergentes}
        <LoginPage onLoginSuccess={handleLoginSuccess} />
      </>
    );
  }

  // Aviso permanente mientras se vean datos de ejemplo (demo) o falten
  // datos reales (sin demo): nunca debe parecer información real.
  const avisoDatos = MODO_DEMO_EXPLICITO ? (
    <div
      role="alert"
      className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      Datos de ejemplo (modo demo): lo que ves no es información real de la
      clínica y no se guardará nada como real.
      {coleccionesEjemplo.length > 0 && (
        <span className="block font-normal">
          Secciones de ejemplo: {coleccionesEjemplo.join(', ')}.
        </span>
      )}
    </div>
  ) : estadoCarga === 'sin-conexion' || estadoCarga === 'parcial' ? (
    <div
      role="alert"
      className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100"
    >
      <span>
        {estadoCarga === 'sin-conexion'
          ? 'Sin conexión con los datos reales: se muestran estados vacíos, sin datos de ejemplo. Verifica tu conexión y vuelve a entrar antes de guardar.'
          : 'Algunas secciones no se pudieron leer de la base de datos y se muestran vacías, sin datos de ejemplo. Verifica tu conexión antes de guardar.'}
      </span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800"
      >
        Reintentar
      </button>
    </div>
  ) : null;

  return (
    <div className="min-h-screen bg-surface-container-low text-on-surface flex flex-col font-body-md antialiased overflow-hidden dark:bg-slate-950 dark:text-slate-100">
      {/* Fixed Header with Top Submodules */}
      <Header
        activeModule={activeModule}
        activeSubmodule={activeSubmodule}
        setActiveSubmodule={setActiveSubmodule}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        isSidebarCollapsed={isSidebarCollapsed}
        isMobile={isMobile}
        onOpenMobileNav={() => setIsMobileNavOpen(true)}
        lowStockCount={getLowStockAlerts(products).length + internalAlertsCount}
        onToggleAlerts={() => {
          if (internalAlertsCount > 0) {
            setActiveModuleState('clinica');
            setActiveSubmodule('calendario-clinica');
          } else {
            setShowLowStockModal(prev => !prev);
          }
        }}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        syncStatus={syncStatus}
        lastSyncAt={lastSyncAt}
      />

      {/* Fixed Left Sidebar with Main Modules (off-canvas drawer on mobile) */}
      <Sidebar
        activeModule={activeModule}
        setActiveModule={handleSetActiveModule}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleSidebar}
        isMobile={isMobile}
        isMobileOpen={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
        userName={userSession.name}
        userRole={userSession.roleLabel}
        userRoleType={userSession.role}
        isMaster={Boolean(userSession.isMaster)}
        onLogout={() => {
          clearUserSession();
          setUserSession(null);
          hasLoadedDataRef.current = false;
        }}
      />

      {/* Main Layout Area (Pegado directamente a la barra lateral) */}
      <div className={`h-screen w-full overflow-hidden flex flex-col transition-all duration-300 ${
        isMobile ? (getSubmodulesForModule(activeModule).length > 0 ? 'pt-28' : 'pt-16') : 'pt-16'
      } ${
        isMobile ? 'pl-0' : (isSidebarCollapsed ? 'pl-16' : 'pl-64')
      }`}>
        {/* Dynamic Main Workspace Container */}
        <main className="flex-1 h-full overflow-hidden flex flex-col p-md pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-md bg-surface-container-low dark:bg-slate-950">
          {avisosEmergentes}
          {avisoDatos}
          <div className="flex-1 h-full overflow-hidden flex flex-col">
            {activeModule === 'inicio' && (
              <TableroDiarioView patients={patients} medicalAppointments={medicalAppointments} vaccineDoses={vaccineDoses} products={products} receipts={receipts} expenses={expenses} internalAlertsCount={internalAlertsCount} onNavigate={handleSetActiveModule} />
            )}
            {/* Module: Proveedores */}
            {activeModule === 'proveedores' && (
              <SuppliersView
                bills={supplierBills}
                quotes={supplierQuotes}
                expenses={expenses}
                payments={payments}
                monthlyBudgets={monthlyBudgets}
                products={products}
                activeSubModule={
                  activeSubmodule === 'presupuestos'
                    ? 'presupuestos'
                    : activeSubmodule === 'pagos'
                    ? 'pagos'
                    : activeSubmodule === 'cuentas'
                    ? 'cuentas'
                    : activeSubmodule === 'plazos'
                    ? 'plazos'
                    : 'facturas'
                }
                creditTerms={creditTerms}
                onSaveCreditTerm={handleSaveCreditTerm}
                onNavigateSubModule={(sub) => setActiveSubmodule(sub)}
                onAddBill={handleAddSupplierBill}
                onUpdateBill={handleUpdateSupplierBill}
                onDeleteBill={handleDeleteSupplierBill}
                onAddQuote={handleAddSupplierQuote}
                onUpdateMonthlyBudget={handleUpdateMonthlyBudget}
                onAddExpense={handleAddExpense}
                onUpdateExpense={handleUpdateExpense}
                onDeleteExpense={handleDeleteExpense}
                onDuplicateExpense={handleDuplicateExpense}
                onAddPayment={handleAddPayment}
              />
            )}

            {/* Module: Clínica */}
            {activeModule === 'clinica' && (
              <>
                {activeSubmodule === 'fichas-medicas' && (
                  <NewConsultationView
                    key={pendingConsultationAppointment?.id || 'consulta-nueva'}
                    patients={patients}
                    selectedPatient={selectedPatient}
                    onSaveConsultation={handleSaveFullConsultation}
                    onCancel={() => {
                      setPendingConsultationAppointment(null);
                      handleSetActiveModule('clinica');
                    }}
                    currentVetName={userSession?.name}
                    appointmentId={pendingConsultationAppointment?.id}
                    medicalAppointments={medicalAppointments}
                    onAppointmentCreated={(cita) => setMedicalAppointments(prev => prev.some(a => a.id === cita.id) ? prev : [...prev, cita])}
                    initialReason={pendingConsultationAppointment?.reason}
                  />
                )}

                {activeSubmodule === 'vacunas' && (
                  <VaccinesView
                    isGeneralCatalog={true}
                    selectedPatient={selectedPatient}
                    vaccineCatalog={vaccineCatalog}
                    onAddVaccineToCatalog={handleAddVaccineToCatalog}
                    onUpdateVaccineInCatalog={handleUpdateVaccineInCatalog}
                    onDeleteVaccineFromCatalog={handleDeleteVaccineFromCatalog}
                    vaccineDoses={vaccineDoses}
                    onRegisterDosis={handleRegisterDosis}
                    onDeleteDosis={handleDeleteDosis}
                    onRemoveDosisByVaccine={handleRemoveDosisByVaccine}
                    currentVetName={userSession?.name}
                    onScheduleAppointment={handleScheduleAppointmentFromVaccines}
                  />
                )}

                {activeSubmodule === 'calendario-clinica' && (
                  <div className="flex h-full flex-col gap-4 overflow-y-auto pr-1">
                    <InternalAlertsPanel
                      atendidaPor={userSession?.username}
                      onNewCountChange={setInternalAlertsCount}
                    />
                    <div className="min-h-[720px] flex-1">
                  <AgendaView
                    patients={patients}
                    medicalAppointments={medicalAppointments}
                    onAddMedicalAppointment={handleAddMedicalAppointment}
                    onUpdateMedicalAppointment={handleUpdateMedicalAppointment}
                    onDeleteMedicalAppointment={handleDeleteMedicalAppointment}
                    groomingAppointments={groomingAppointments}
                    groomingServices={effectiveGroomingServices}
                    onAddGroomingAppointment={handleAddGroomingAppointment}
                    onUpdateGroomingAppointment={handleUpdateGroomingAppointment}
                    onDeleteGroomingAppointment={handleDeleteGroomingAppointment}
                    onNavigateToBilling={handleNavigateToBillingFromAppointment}
                    fixedMode="medica"
                    initialPatientId={schedulePrefill.patientId}
                    initialReason={schedulePrefill.reason}
                    autoOpenNewModal={schedulePrefill.autoOpen}
                    currentVetName={userSession?.name}
                    onStartConsultation={handleStartConsultation}
                  />
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Module: Peluquería */}
            {activeModule === 'peluqueria' && (
              <AgendaView
                patients={patients}
                medicalAppointments={medicalAppointments}
                onAddMedicalAppointment={handleAddMedicalAppointment}
                onUpdateMedicalAppointment={handleUpdateMedicalAppointment}
                onDeleteMedicalAppointment={handleDeleteMedicalAppointment}
                groomingAppointments={groomingAppointments}
                groomingServices={effectiveGroomingServices}
                onAddGroomingAppointment={handleAddGroomingAppointment}
                onUpdateGroomingAppointment={handleUpdateGroomingAppointment}
                onDeleteGroomingAppointment={handleDeleteGroomingAppointment}
                onNavigateToBilling={handleNavigateToBillingFromAppointment}
                fixedMode="peluqueria"
                currentVetName={userSession?.name}
              />
            )}

            {/* Module: Pacientes */}
            {activeModule === 'pacientes' && (
              <>
                {activeSubmodule === 'control-vacunas' && (
                  <VaccinesView
                    isGeneralCatalog={false}
                    patients={patients}
                    selectedPatient={selectedPatient}
                    onSelectPatient={setSelectedPatient}
                    onNavigateToPatient={(pat) => {
                      setSelectedPatient(pat);
                      setActiveSubmodule('ficha-pacientes');
                    }}
                    vaccineCatalog={vaccineCatalog}
                    onAddVaccineToCatalog={handleAddVaccineToCatalog}
                    onUpdateVaccineInCatalog={handleUpdateVaccineInCatalog}
                    onDeleteVaccineFromCatalog={handleDeleteVaccineFromCatalog}
                    vaccineDoses={vaccineDoses}
                    onRegisterDosis={handleRegisterDosis}
                    onDeleteDosis={handleDeleteDosis}
                    onRemoveDosisByVaccine={handleRemoveDosisByVaccine}
                    currentVetName={userSession?.name}
                    onScheduleAppointment={handleScheduleAppointmentFromVaccines}
                    onUpdatePatients={handleUpdatePatients}
                    onQueueVaccineReminder={handleQueueVaccineReminder}
                  />
                )}

                {activeSubmodule === 'tutores' && (
                  <TutoresView
                    patients={patients}
                    onUpdatePatients={handleUpdatePatients}
                    onAdoptUuid={adoptarUuidEnSesion}
                    receipts={receipts}
                    medicalAppointments={medicalAppointments}
                    groomingAppointments={groomingAppointments}
                    onSelectPatient={(pat) => {
                      setSelectedPatient(pat);
                      setActiveSubmodule('ficha-pacientes');
                    }}
                  />
                )}

                {activeSubmodule === 'ficha-pacientes' && (
                  <PatientProfileView
                    patients={patients}
                    selectedPatient={selectedPatient}
                    onSelectPatient={setSelectedPatient}
                    clinicalNotes={clinicalNotes}
                    onAddClinicalNote={handleAddClinicalNote}
                    onUpdateClinicalNote={handleUpdateClinicalNote}
                    onDeleteClinicalNote={handleDeleteClinicalNote}
                    vaccineDoses={vaccineDoses}
                    onNavigateToTab={handleNavigateFromShortcut}
                    onAddPatient={handleAddPatient}
                    onUpdatePatients={handleUpdatePatients}
                    vaccineCatalog={vaccineCatalog}
                    onRegisterDosis={handleRegisterDosis}
                    onRemoveDosisByVaccine={handleRemoveDosisByVaccine}
                    currentVetName={userSession?.name}
                    onAddVaccineToCatalog={handleAddVaccineToCatalog}
                    medicalAppointments={medicalAppointments}
                    groomingAppointments={groomingAppointments}
                    onScheduleAppointment={handleScheduleAppointmentFromVaccines}
                    canEditSurgeryStatus={
                      userSession?.role === 'Veterinario' || userSession?.role === 'Administrador'
                    }
                  />
                )}
              </>
            )}

            {/* Module: Inventario */}
            {activeModule === 'inventario' && (
              <StockControlView
                products={products}
                servicesCatalog={servicesCatalog}
                activeSubmodule={activeSubmodule === 'servicios-catalogo' ? 'servicios-catalogo' : 'productos-fisicos'}
                onAddStockEntry={handleAddStockEntry}
                onAddProduct={handleAddProduct}
                onUpdateProduct={handleUpdateProduct}
                onDeleteProduct={handleDeleteProduct}
                onAddServiceCatalogItem={handleAddServiceToCatalog}
                onUpdateServiceCatalogItem={handleUpdateServiceInCatalog}
                onDeleteServiceCatalogItem={handleDeleteServiceFromCatalog}
                onAdjustStock={handleAdjustStock}
                onUpdateServicesCatalog={handleUpdateServicesCatalog}
                onAddBill={handleAddSupplierBill}
                onBulkUpdateProducts={handleBulkUpdateProducts}
              />
            )}

            {/* Module: Cobros */}
            {activeModule === 'cobros' && (
              <CobrosView
                patients={patients}
                selectedPatient={selectedPatient}
                receipts={receipts}
                activeSubmodule={activeSubmodule}
                initialItems={pendingBillingItems}
                products={products}
                servicesCatalog={servicesCatalog}
                onCheckout={handleCheckout}
                onNavigateToHistorial={() => setActiveSubmodule('historial-cobros')}
                onServicioCatalogoSincronizado={handleServicioCatalogoSincronizado}
                onProductoSincronizado={handleProductoSincronizado}
              />
            )}

            {/* Module: Finanzas */}
            {activeModule === 'finanzas' && (
              <FinanceView
                receipts={receipts}
                expenses={expenses}
                payments={payments}
                bills={supplierBills}
              />
            )}

            {activeModule === 'profesional' && (<Modulos0010View pacientes={patients} productos={products} actor={userSession?.username || userSession?.name || 'personal'} esAdmin={userSession?.role === 'Administrador' || Boolean(userSession?.isMaster)} />)}
            {/* Module: Usuarios (solo cuenta maestra) */}
            {activeModule === 'usuarios' && (
              <UsersView
                currentUsername={userSession.username}
                currentUserId={userSession.userId}
                isMaster={Boolean(userSession.isMaster)}
              />
            )}

            {/* Module: Ajustes (solo Administrador/maestro) */}
            {activeModule === 'ajustes' && (
              <AjustesView
                rol={userSession.role}
                username={userSession.username}
                email={userSession.email}
                appRole={userSession.appRole}
                esMaestro={Boolean(userSession.isMaster)}
              />
            )}

            {/* Module: WhatsApp */}
            {activeModule === 'whatsapp' && (
              <>
                {activeSubmodule === 'simulador' && (
                  <BotSimulatorView
                    patients={patients}
                    medicalAppointments={medicalAppointments}
                    vaccineDoses={vaccineDoses}
                    onBookingCreated={(booking, clientPhone) =>
                      createAppointmentFromBotBooking(booking, clientPhone)
                    }
                    onCancelAppointment={(appointmentId) =>
                      handleUpdateMedicalAppointment(appointmentId, { status: 'cancelled' })
                    }
                    onRescheduleAppointment={(appointmentId, date, time) =>
                      handleUpdateMedicalAppointment(appointmentId, {
                        date,
                        time,
                        endTime: calculateEndTime(time, 60),
                      })
                    }
                    onConfirmAppointment={(appointmentId) =>
                      handleUpdateMedicalAppointment(appointmentId, { status: 'confirmed' })
                    }
                  />
                )}

                {activeSubmodule === 'recordatorios' && (
                  <RemindersView
                    appointments={medicalAppointments}
                    patients={patients}
                    vaccineDoses={vaccineDoses}
                    outbox={outbox}
                    isEvolutionConfigured={isEvolutionConfigured()}
                    onProcessOutbox={handleProcessOutbox}
                    onQueueVaccineReminder={handleQueueVaccineReminder}
                    onDeleteOutboxMessage={handleDeleteOutboxMessage}
                    onScanReminders={handleScanReminders}
                  />
                )}

                {activeSubmodule !== 'simulador' && activeSubmodule !== 'recordatorios' && (
                  <ChatPage
                    patientsList={patients}
                    medicalAppointments={medicalAppointments}
                    vaccineDoses={vaccineDoses}
                    canConfigureBot={userSession.role === 'Administrador'}
                    readOnly={userSession.role === 'Veterinario'}
                    onBotBookingComplete={handleBotBookingComplete}
                    onBotUrgentDetected={handleBotUrgentDetected}
                    onBotAppointmentUpdate={handleBotAppointmentUpdate}
                    onOpenPatientProfile={(clientData: any) => {
                      const targetPatient = patients.find(p => p.id === clientData.id || p.ownerPhone === clientData.ownerPhone);
                      if (targetPatient) {
                        setSelectedPatient(targetPatient);
                      }
                      setActiveModuleState('pacientes');
                      setActiveSubmodule('ficha-pacientes');
                    }}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Barra inferior móvil: secciones principales con una mano */}
      <BarraInferiorMovil
        moduloActivo={activeModule}
        submoduloActivo={activeSubmodule}
        alNavegar={(modulo, submodulo) => {
          if (modulo === activeModule) {
            setActiveSubmodule(submodulo);
          } else {
            handleSetActiveModule(modulo);
            setActiveSubmodule(submodulo);
          }
        }}
        alAbrirMas={() => setIsMobileNavOpen(true)}
        modulosPermitidos={getAccessibleModules(userSession.role)}
      />

      {/* Low Stock Automatic Alert Modal on Entry */}
      {showLowStockModal && (
        <LowStockAlertModal
          lowStockProducts={getLowStockAlerts(products)}
          onClose={() => setShowLowStockModal(false)}
          onGoToInventory={handleGoToInventoryFromAlert}
        />
      )}

      <AppNotificationModal
        isOpen={notifModal.isOpen}
        title={notifModal.title}
        type={notifModal.type}
        message={notifModal.message}
        onClose={() => setNotifModal(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
};
