import React, { useState, useMemo, useEffect } from 'react';
import { SupplierBill, SupplierQuote, ExpenseRecord, SupplierPayment, SupplierPaymentMethod, SupplierCreditTerm, Product } from '../../domain/types';
import { calculateSupplierTotals, calculateMonthlyExpenditureProjections, groupProjectionsByYear, formatInvoiceFullNumber, filterBillsByDateRange, filterPaymentsByDateRange, getDefaultDateRange, filterAndSortSupplierBills, getDeleteBillConfirmationDetails } from '../../domain/services/supplierService';
import { filterExpenseRecords, calculateExpenseTotals } from '../../domain/services/expenseService';
import { getTotalPaidForBill, getRemainingBalance } from '../../domain/services/paymentService';
import { NewInvoiceDrawer } from './NewInvoiceDrawer';
import { PaymentDrawer } from './PaymentDrawer';
import { PowerBIDateRangeFilter } from './PowerBIDateRangeFilter';
import { AppConfirmModal } from '../Common/AppConfirmModal';
import { uploadVoucherToSupabase } from '../../domain/services/supabaseService';
import { ExpenseCategoryModal } from './ExpenseCategoryModal';
import { SupplierCreditTermsView } from './SupplierCreditTermsView';
import { SupplierCurrentAccountView } from './SupplierCurrentAccountView';
import { formatDate } from '../../utils/dateUtils';

interface SuppliersViewProps {
  bills: SupplierBill[];
  quotes: SupplierQuote[];
  expenses?: ExpenseRecord[];
  payments?: SupplierPayment[];
  creditTerms?: SupplierCreditTerm[];
  monthlyBudgets?: Record<string, number>;
  products?: Product[];
  activeSubModule: 'facturas' | 'presupuestos' | 'pagos' | 'cuentas' | 'plazos';
  onAddBill: (bill: Omit<SupplierBill, 'id'>) => void;
  onUpdateBill?: (id: string, bill: Omit<SupplierBill, 'id'>) => void;
  onDeleteBill?: (id: string) => void;
  onAddQuote: (quote: Omit<SupplierQuote, 'id'>) => void;
  onUpdateMonthlyBudget?: (monthKey: string, amount: number) => void;
  onAddExpense?: (expense: Omit<ExpenseRecord, 'id'>) => void;
  onUpdateExpense?: (id: string, expense: Omit<ExpenseRecord, 'id'>) => void;
  onDeleteExpense?: (id: string) => void;
  onDuplicateExpense?: (id: string) => void;
  onAddPayment?: (payment: Omit<SupplierPayment, 'id'>) => void;
  onSaveCreditTerm?: (term: SupplierCreditTerm) => void;
  onNavigateSubModule?: (subModule: string) => void;
}

export const SuppliersView: React.FC<SuppliersViewProps> = ({
  bills,
  quotes,
  expenses = [],
  payments = [],
  creditTerms = [],
  monthlyBudgets = {},
  products = [],
  activeSubModule,
  onAddBill,
  onUpdateBill,
  onDeleteBill,
  onAddQuote,
  onUpdateMonthlyBudget,
  onAddExpense,
  onUpdateExpense,
  onDeleteExpense,
  onDuplicateExpense,
  onAddPayment,
  onSaveCreditTerm,
  onNavigateSubModule
}) => {
  const [showModal, setShowModal] = useState(false);
  const [showInvoiceDrawer, setShowInvoiceDrawer] = useState(false);
  const [editingBill, setEditingBill] = useState<SupplierBill | null>(null);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; type: 'bill' | 'expense'; id: string; name: string; customTitle?: string; customMessage?: string }>({
    isOpen: false,
    type: 'bill',
    id: '',
    name: ''
  });

  // Submodule: Facturas state
  const [facturasTab, setFacturasTab] = useState<'resumen' | 'listado'>('resumen');
  const [editingBudgetMonth, setEditingBudgetMonth] = useState<string | null>(null);
  const [tempBudgetInput, setTempBudgetInput] = useState<string>('');

  // Submodule: Facturas date range state (Estilo Power BI: mes actual a 6 meses adelante por defecto)
  const default6MonthsRange = useMemo(() => getDefaultDateRange('2026-08-01'), []);

  const defaultMinDate = useMemo(() => {
    const dates = [...bills.map(b => b.paymentDate || b.date), ...payments.map(p => p.date)].filter(Boolean);
    if (dates.length === 0) return '2025-01-01';
    dates.sort();
    return dates[0].slice(0, 7) + '-01';
  }, [bills, payments]);

  const defaultMaxDate = useMemo(() => {
    const dates = [...bills.map(b => b.paymentDate || b.date), ...payments.map(p => p.date)].filter(Boolean);
    if (dates.length === 0) return '2027-12-31';
    dates.sort();
    const last = dates[dates.length - 1];
    const [y, m] = last.split('-');
    return `${y}-${m}-31`;
  }, [bills, payments]);

  const [filterStartDate, setFilterStartDate] = useState<string>(default6MonthsRange.startDate);
  const [filterEndDate, setFilterEndDate] = useState<string>(default6MonthsRange.endDate);

  const filteredBills = useMemo(() => filterBillsByDateRange(bills, filterStartDate, filterEndDate), [bills, filterStartDate, filterEndDate]);
  const filteredPayments = useMemo(() => filterPaymentsByDateRange(payments, filterStartDate, filterEndDate), [payments, filterStartDate, filterEndDate]);

  const handleDeleteBillClick = (bill: SupplierBill) => {
    const details = getDeleteBillConfirmationDetails(bill);
    setDeleteConfirm({
      isOpen: true,
      type: 'bill',
      id: bill.id,
      name: `Factura N° ${formatInvoiceFullNumber(bill)} (${bill.supplierName})`,
      customTitle: details.title,
      customMessage: details.message
    });
  };

  // Submodule: Facturas list filters and sorting state
  const [billFilterSupplier, setBillFilterSupplier] = useState<string>('');
  const [billFilterInvoiceNumber, setBillFilterInvoiceNumber] = useState<string>('');
  const [billSortField, setBillSortField] = useState<string>('date');
  const [billSortDirection, setBillSortDirection] = useState<'asc' | 'desc'>('desc');

  const availableSupplierOptions = useMemo(() => {
    const set = new Set<string>();
    bills.forEach(b => { if (b.supplierName) set.add(b.supplierName); });
    creditTerms.forEach(c => { if (c.supplierName) set.add(c.supplierName); });
    quotes.forEach(q => { if (q.supplierName) set.add(q.supplierName); });
    return Array.from(set).sort();
  }, [bills, creditTerms, quotes]);

  const displayBills = useMemo(() => {
    return filterAndSortSupplierBills(
      filteredBills,
      billFilterSupplier,
      billFilterInvoiceNumber,
      billSortField,
      billSortDirection,
      payments
    );
  }, [filteredBills, billFilterSupplier, billFilterInvoiceNumber, billSortField, billSortDirection, payments]);

  const handleSortBills = (field: string) => {
    if (billSortField === field) {
      setBillSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setBillSortField(field);
      setBillSortDirection('asc');
    }
  };

  const totals = useMemo(() => calculateSupplierTotals(bills, quotes, payments, undefined, expenses, creditTerms), [bills, quotes, payments, expenses, creditTerms]);
  const projections = useMemo(() => calculateMonthlyExpenditureProjections(bills, monthlyBudgets, payments, filterStartDate, filterEndDate, creditTerms, expenses), [bills, monthlyBudgets, payments, filterStartDate, filterEndDate, creditTerms, expenses]);

  const yearlyProjections = useMemo(() => {
    return groupProjectionsByYear(projections);
  }, [projections]);

  const [expandedYears, setExpandedYears] = useState<Record<number, boolean>>(() => {
    const currentYear = new Date().getFullYear();
    return { [currentYear]: true };
  });

  const toggleYearExpand = (year: number) => {
    setExpandedYears(prev => ({ ...prev, [year]: !prev[year] }));
  };

  const [expandedMonths, setExpandedMonths] = useState<Record<string, boolean>>({});

  const toggleMonthExpand = (monthKey: string) => {
    setExpandedMonths(prev => ({ ...prev, [monthKey]: !prev[monthKey] }));
  };

  // Submodule: Pagos — drawer de registro de pago
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentBillId, setPaymentBillId] = useState<string>('');

  // Submodule: Registrar Gastos filter state
  const [filterResponsible, setFilterResponsible] = useState<string>('all');
  const [filterPeriod, setFilterPeriod] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterAllocation, setFilterAllocation] = useState<string>('all');
  const [filterPaymentMethod, setFilterPaymentMethod] = useState<string>('all');

  // Expense form state
  const [expDate, setExpDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [expResponsible, setExpResponsible] = useState<string>('Administración');
  const [expCategory, setExpCategory] = useState<string>('Gastos Varios / Caja Chica');
  const [expAllocation, setExpAllocation] = useState<string>('Santo Tomé');
  const [expPaymentMethod, setExpPaymentMethod] = useState<string>('Efectivo');
  const [expDescription, setExpDescription] = useState<string>('');
  const [expAmount, setExpAmount] = useState<number>(1000);
  const [expNote, setExpNote] = useState<string>('');
  const [expVoucherFile, setExpVoucherFile] = useState<File | null>(null);
  const [expVoucherFileName, setExpVoucherFileName] = useState<string>('');
  const [expVoucherUrl, setExpVoucherUrl] = useState<string>('');

  // Modal para crear nuevas asignaciones y categorías de gastos
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('salud-animal_custom_expense_categories');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const [customAllocations, setCustomAllocations] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('salud-animal_custom_expense_allocations');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const [customResponsibles, setCustomResponsibles] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('salud-animal_custom_expense_responsibles');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const handleAddCustomCategory = (newCat: string) => {
    setCustomCategories(prev => {
      if (prev.includes(newCat)) return prev;
      const updated = [...prev, newCat];
      localStorage.setItem('salud-animal_custom_expense_categories', JSON.stringify(updated));
      return updated;
    });
    setExpCategory(newCat);
  };

  const handleRemoveCustomCategory = (catToRemove: string) => {
    setCustomCategories(prev => {
      const updated = prev.filter(c => c !== catToRemove);
      localStorage.setItem('salud-animal_custom_expense_categories', JSON.stringify(updated));
      return updated;
    });
  };

  const handleAddCustomAllocation = (newAlloc: string) => {
    setCustomAllocations(prev => {
      if (prev.includes(newAlloc)) return prev;
      const updated = [...prev, newAlloc];
      localStorage.setItem('salud-animal_custom_expense_allocations', JSON.stringify(updated));
      return updated;
    });
    setExpAllocation(newAlloc);
  };

  const handleRemoveCustomAllocation = (allocToRemove: string) => {
    setCustomAllocations(prev => {
      const updated = prev.filter(a => a !== allocToRemove);
      localStorage.setItem('salud-animal_custom_expense_allocations', JSON.stringify(updated));
      return updated;
    });
  };

  const handleAddCustomResponsible = (newResp: string) => {
    setCustomResponsibles(prev => {
      if (prev.includes(newResp)) return prev;
      const updated = [...prev, newResp];
      localStorage.setItem('salud-animal_custom_expense_responsibles', JSON.stringify(updated));
      return updated;
    });
    setExpResponsible(newResp);
  };

  const handleRemoveCustomResponsible = (respToRemove: string) => {
    setCustomResponsibles(prev => {
      const updated = prev.filter(r => r !== respToRemove);
      localStorage.setItem('salud-animal_custom_expense_responsibles', JSON.stringify(updated));
      return updated;
    });
  };

  // Dynamic filter options derived from expense data with default presets
  const uniqueResponsibles = useMemo(() => {
    const DEFAULT_RESPONSIBLES = ['Administración', 'Clínica', 'Peluquería'];
    const extraResponsibles = expenses.map(e => e.responsible).filter(Boolean);
    return Array.from(new Set([...DEFAULT_RESPONSIBLES, ...customResponsibles, ...extraResponsibles]));
  }, [expenses, customResponsibles]);
  const uniqueCategories = useMemo(() => {
    const OFFICIAL_EXPENSE_CATEGORIES = [
      'Alimentos y Balanceados',
      'Farmacología y Medicamentos',
      'Accesorios y Juguetes',
      'Higiene y Estética',
      'Materiales Descartables y Quirúrgicos',
      'Alquiler del Local',
      'Servicios Públicos',
      'Internet y Telefonía',
      'Seguridad y Monitoreo',
      'Tasas e Impuestos',
      'Sueldos y Jornales',
      'Honorarios Profesionales',
      'Cargas Sociales y Sindicales',
      'Mantenimiento de Equipos',
      'Limpieza y Desinfección',
      'Fletes y Logística',
      'Gastos Bancarios y Comisiones',
      'Software y Suscripciones',
      'Gastos Varios / Caja Chica'
    ];
    const extraCategories = expenses
      .map(e => e.category)
      .filter(c => c && c.trim().toLowerCase() !== 'gastos varios' && !OFFICIAL_EXPENSE_CATEGORIES.includes(c));
    return Array.from(new Set([...OFFICIAL_EXPENSE_CATEGORIES, ...customCategories, ...extraCategories]));
  }, [expenses, customCategories]);

  const uniqueAllocations = useMemo(() => {
    const DEFAULT_ALLOCATIONS = ['Santo Tomé'];
    const extraAllocations = expenses.map(e => e.allocation).filter(Boolean);
    return Array.from(new Set([...DEFAULT_ALLOCATIONS, ...customAllocations, ...extraAllocations]));
  }, [expenses, customAllocations]);
  const uniquePaymentMethods = useMemo(() => Array.from(new Set(['Efectivo', 'Efectivo, Caja chica', 'Caja administración, Mercado Pago', 'Transferencia bancaria', 'Tarjeta de crédito/débito', 'Cheque', ...expenses.map(e => e.paymentMethod)])), [expenses]);

  const filteredExpenses = useMemo(() => {
    return filterExpenseRecords(expenses, {
      responsible: filterResponsible,
      period: filterPeriod,
      category: filterCategory,
      allocation: filterAllocation,
      paymentMethod: filterPaymentMethod
    });
  }, [expenses, filterResponsible, filterPeriod, filterCategory, filterAllocation, filterPaymentMethod]);

  const expenseTotals = useMemo(() => calculateExpenseTotals(filteredExpenses), [filteredExpenses]);

  const handleClearFilters = () => {
    setFilterResponsible('all');
    setFilterPeriod('all');
    setFilterCategory('all');
    setFilterAllocation('all');
    setFilterPaymentMethod('all');
  };

  const handleOpenAddBill = () => {
    setEditingBill(null);
    setShowInvoiceDrawer(true);
  };

  const handleOpenEditBill = (bill: SupplierBill) => {
    setEditingBill(bill);
    setShowInvoiceDrawer(true);
  };

  const handleOpenAddExpenseModal = () => {
    setEditingExpenseId(null);
    setExpDate(new Date().toISOString().split('T')[0]);
    setExpResponsible('Administración');
    setExpCategory('Gastos Varios / Caja Chica');
    setExpAllocation('Santo Tomé');
    setExpPaymentMethod('Efectivo');
    setExpDescription('');
    setExpAmount(1000);
    setExpNote('');
    setExpVoucherFile(null);
    setExpVoucherFileName('');
    setExpVoucherUrl('');
    setShowModal(true);
  };

  const handleOpenEditExpenseModal = (exp: ExpenseRecord) => {
    setEditingExpenseId(exp.id);
    setExpDate(exp.date);
    setExpResponsible(exp.responsible);
    setExpCategory(exp.category);
    setExpAllocation(exp.allocation);
    setExpPaymentMethod(exp.paymentMethod);
    setExpDescription(exp.description);
    setExpAmount(exp.amount);
    setExpNote(exp.note || '');
    setExpVoucherFile(null);
    setExpVoucherFileName(exp.voucherFile || exp.note || '');
    setExpVoucherUrl(exp.voucherUrl || '');
    setShowModal(true);
  };

  const handleOpenCopyExpenseModal = (exp: ExpenseRecord) => {
    setEditingExpenseId(null);
    setExpDate(exp.date || new Date().toISOString().split('T')[0]);
    setExpResponsible(exp.responsible);
    setExpCategory(exp.category);
    setExpAllocation(exp.allocation);
    setExpPaymentMethod(exp.paymentMethod);
    setExpDescription(exp.description);
    setExpAmount(exp.amount);
    setExpNote(exp.note || '');
    setExpVoucherFile(null);
    setExpVoucherFileName('');
    setExpVoucherUrl('');
    setShowModal(true);
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    let finalVoucherName = expVoucherFileName || (expVoucherFile ? expVoucherFile.name : '');
    let finalVoucherUrl = expVoucherUrl;

    if (expVoucherFile) {
      const uploadRes = await uploadVoucherToSupabase(expVoucherFile);
      if (uploadRes) {
        finalVoucherName = uploadRes.voucherName;
        finalVoucherUrl = uploadRes.voucherUrl;
      } else {
        finalVoucherUrl = URL.createObjectURL(expVoucherFile);
      }
    }

    if (!expDescription.trim() || expAmount <= 0 || !finalVoucherName) {
      alert('Por favor completa todos los campos requeridos, incluyendo el comprobante adjunto.');
      return;
    }

    if (editingExpenseId && onUpdateExpense) {
      onUpdateExpense(editingExpenseId, {
        date: expDate,
        responsible: expResponsible,
        category: expCategory,
        allocation: expAllocation,
        paymentMethod: expPaymentMethod,
        description: expDescription.trim(),
        amount: Number(expAmount),
        note: expNote.trim() || undefined,
        voucherFile: finalVoucherName,
        voucherUrl: finalVoucherUrl || undefined
      });
    } else if (onAddExpense) {
      onAddExpense({
        date: expDate,
        responsible: expResponsible,
        category: expCategory,
        allocation: expAllocation,
        paymentMethod: expPaymentMethod,
        description: expDescription.trim(),
        amount: Number(expAmount),
        note: expNote.trim() || undefined,
        voucherFile: finalVoucherName,
        voucherUrl: finalVoucherUrl || undefined
      });
    }
    setShowModal(false);
  };

  const handleSaveBudget = (monthKey: string) => {
    const parsed = parseFloat(tempBudgetInput);
    if (!isNaN(parsed) && parsed >= 0 && onUpdateMonthlyBudget) {
      onUpdateMonthlyBudget(monthKey, parsed);
    }
    setEditingBudgetMonth(null);
  };

  const handleOpenPaymentModal = (bill?: SupplierBill) => {
    if (bill) {
      setPaymentBillId(bill.id);
    } else {
      setPaymentBillId(bills.length > 0 ? bills[0].id : '');
    }
    setShowPaymentModal(true);
  };

  return (
    <div className="flex flex-col w-full flex-1 gap-md font-body-md text-on-surface h-full overflow-y-auto p-md lg:p-0 lg:overflow-hidden">
      {activeSubModule === 'cuentas' ? (
        <SupplierCurrentAccountView
          bills={bills}
          payments={payments}
          creditTerms={creditTerms}
          onSaveCreditTerm={onSaveCreditTerm}
          onDeleteBill={(billId) => {
            const targetBill = bills.find(b => b.id === billId);
            if (targetBill) {
              handleDeleteBillClick(targetBill);
            } else if (onDeleteBill) {
              onDeleteBill(billId);
            }
          }}
          onNavigateToPlazos={() => onNavigateSubModule && onNavigateSubModule('plazos')}
          onOpenRegisterPayment={(billId) => handleOpenPaymentModal(bills.find(b => b.id === billId))}
        />
      ) : activeSubModule === 'plazos' ? (
        <SupplierCreditTermsView
          bills={bills}
          payments={payments}
          creditTerms={creditTerms}
          onSaveCreditTerm={onSaveCreditTerm}
          onNavigateToCuentas={() => onNavigateSubModule && onNavigateSubModule('cuentas')}
        />
      ) : (
        <>
          {/* Header */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-sm mb-md">
            <div>
              <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 leading-tight font-semibold">
                {activeSubModule === 'facturas'
                  ? 'Proveedores — Facturas de Compras'
                  : activeSubModule === 'pagos'
                  ? 'Proveedores — Pagos'
                  : 'Proveedores — Registrar Gastos'}
              </h1>
              <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
                {activeSubModule === 'facturas'
                  ? 'Control de comprobantes de ingreso de mercadería, proyección de erogaciones y pagos'
                  : activeSubModule === 'pagos'
                  ? 'Historial de pagos registrados a facturas de proveedores'
                  : 'Gestión y registro directo de gastos de operación y proveedores'}
              </p>
            </div>

            <div className="flex items-center gap-sm flex-wrap">
              {activeSubModule === 'facturas' && (
                <PowerBIDateRangeFilter
                  minDate={default6MonthsRange.startDate}
                  maxDate={default6MonthsRange.endDate}
                  startDate={filterStartDate}
                  endDate={filterEndDate}
                  onChange={(s, e) => {
                    setFilterStartDate(s);
                    setFilterEndDate(e);
                  }}
                  onReset={() => {
                    setFilterStartDate(default6MonthsRange.startDate);
                    setFilterEndDate(default6MonthsRange.endDate);
                  }}
                />
              )}

              {activeSubModule === 'presupuestos' && (
                <button
                  type="button"
                  onClick={() => setShowConfigModal(true)}
                  className="bg-[#EFF6FF] text-[#1E40AF] hover:bg-[#EFE4F5] border border-[#2563EB]/30 px-md py-2 rounded-xl font-label-md text-xs font-medium flex items-center gap-xs shadow-sm transition-all cursor-pointer whitespace-nowrap"
                  title="Crear nuevas asignaciones y categorías de gastos"
                >
                  <span className="material-symbols-outlined text-[18px]">settings_suggest</span>
                  <span>Categorías y Asignaciones</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  activeSubModule === 'facturas'
                    ? handleOpenAddBill()
                    : activeSubModule === 'pagos'
                    ? handleOpenPaymentModal()
                    : handleOpenAddExpenseModal()
                }
                className="bg-primary text-on-primary hover:bg-primary-container px-md py-2 rounded-xl font-label-md text-xs font-medium flex items-center gap-xs shadow-sm transition-all cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                {activeSubModule === 'facturas'
                  ? 'Registrar Factura'
                  : activeSubModule === 'pagos'
                  ? 'Registrar pago'
                  : 'Registrar Gasto'}
              </button>
            </div>
          </div>

          {activeSubModule === 'facturas' ? (
        <>
          {/* KPI Cards Summary for Facturas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-md">
            <div className="bg-surface-container-lowest p-md rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col justify-between">
              <span className="font-label-md text-[11px] text-on-surface-variant font-semibold">Comprado este mes</span>
              <span className="font-display-lg text-2xl font-semibold text-primary mt-xs">${totals.purchasedThisMonthTotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="bg-surface-container-lowest p-md rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col justify-between">
              <span className="font-label-md text-[11px] text-on-surface-variant font-semibold">Facturas pagadas</span>
              <span className="font-display-lg text-2xl font-semibold text-[#27AE60] mt-xs">${totals.paidBillsTotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="bg-surface-container-lowest p-md rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col justify-between">
              <span className="font-label-md text-[11px] text-on-surface-variant font-semibold">Pendiente de pago</span>
              <span className="font-display-lg text-2xl font-semibold text-error mt-xs">${totals.pendingBillsTotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="bg-surface-container-lowest p-md rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col justify-between">
              <span className="font-label-md text-[11px] text-on-surface-variant font-semibold">Comprometido a 30 días</span>
              <span className="font-display-lg text-2xl font-semibold text-amber-600 mt-xs">${totals.committed30DaysTotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
          </div>

          {/* Submodule Inner Tabs for Facturas */}
          <div className="flex items-center gap-sm border-b border-outline-variant/20 pb-xs">
            <button
              onClick={() => setFacturasTab('resumen')}
              className={`px-4 py-2 rounded-xl font-label-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                facturasTab === 'resumen'
                  ? 'bg-primary text-on-primary shadow-xs'
                  : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">bar_chart</span>
              <span>Resumen (Proyección)</span>
            </button>
            <button
              onClick={() => setFacturasTab('listado')}
              className={`px-4 py-2 rounded-xl font-label-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                facturasTab === 'listado'
                  ? 'bg-primary text-on-primary shadow-xs'
                  : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">receipt_long</span>
              <span>Listado de facturas ({bills.length})</span>
            </button>
          </div>

          {/* Main Content Card for Facturas */}
          <div className="bg-surface-container-lowest rounded-2xl p-md shadow-sm border border-outline-variant/30 flex flex-col lg:flex-1 lg:overflow-hidden">
            <div className="overflow-x-auto lg:flex-1">
              {facturasTab === 'resumen' ? (
                <div>
                  <h2 className="font-headline-sm text-base font-semibold text-primary mb-md">Resumen de proyección (por fecha de pago)</h2>
                  <div className="overflow-x-auto border border-outline-variant/30 rounded-xl">
                  <table className="w-full text-left font-body-md text-xs border-collapse">
                    <thead className="bg-surface-container-low text-on-surface-variant font-label-sm text-[11px] font-semibold">
                      <tr>
                        <th className="p-sm px-md">Año/Mes</th>
                        <th className="p-sm px-md text-right">Total Adeudado</th>
                        <th className="p-sm px-md text-right">Total Pagado</th>
                        <th className="p-sm px-md text-right">Total</th>
                        <th className="p-sm px-md text-right">Presupuesto total</th>
                        <th className="p-sm px-md text-center">Cumplimiento %</th>
                      </tr>
                    </thead>
                    <tbody className="text-on-surface">
                      {yearlyProjections.map((yearGroup) => {
                        const isExpanded = !!expandedYears[yearGroup.year];
                        return (
                          <React.Fragment key={`year-${yearGroup.year}`}>
                            {/* Year Header Accordion Row */}
                            <tr className="bg-surface-container/80 border-y border-outline-variant/40 font-semibold">
                              <td className="p-sm px-md">
                                <button
                                  type="button"
                                  onClick={() => toggleYearExpand(yearGroup.year)}
                                  className="inline-flex items-center gap-1.5 text-primary hover:text-primary-container font-semibold text-xs cursor-pointer select-none"
                                >
                                  <span className="material-symbols-outlined text-[18px]">
                                    {isExpanded ? 'expand_more' : 'chevron_right'}
                                  </span>
                                  <span className="font-headline-sm text-sm font-semibold text-slate-900">
                                    Año {yearGroup.year}
                                  </span>
                                  <span className="text-[11px] font-medium text-slate-500">
                                    ({yearGroup.projections.length} {yearGroup.projections.length === 1 ? 'mes' : 'meses'})
                                  </span>
                                </button>
                              </td>
                              <td className="p-sm px-md text-right font-semibold text-[#C0392B] whitespace-nowrap">
                                $ {yearGroup.totalAdeudado.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-sm px-md text-right font-semibold text-[#27AE60] whitespace-nowrap">
                                $ {yearGroup.totalPagado.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-sm px-md text-right font-semibold text-slate-900 whitespace-nowrap">
                                $ {yearGroup.total.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-sm px-md text-right font-semibold text-slate-700 whitespace-nowrap">
                                $ {yearGroup.presupuestoTotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-sm px-md text-center text-slate-400">
                                -
                              </td>
                            </tr>

                            {/* Monthly child rows inside year */}
                            {isExpanded && yearGroup.projections.map((proj) => {
                              const isMonthExpanded = !!expandedMonths[proj.monthKey];
                              const hasSupplierBreakdown = proj.supplierBreakdown && proj.supplierBreakdown.length > 0;
                              const hasExpenses = (proj.totalGastos || 0) > 0;
                              const hasAnyBreakdown = hasSupplierBreakdown || hasExpenses;
                              const totalItemsCount = (hasSupplierBreakdown ? proj.supplierBreakdown!.length : 0) + (hasExpenses ? 1 : 0);

                              return (
                                <React.Fragment key={proj.monthKey}>
                                  <tr className="border-b border-surface-container-low hover:bg-surface-container/40 transition-colors">
                                    <td className="p-sm px-md font-medium text-slate-700 pl-8">
                                      <button
                                        type="button"
                                        onClick={() => toggleMonthExpand(proj.monthKey)}
                                        className="inline-flex items-center gap-1.5 text-slate-800 hover:text-[#1E40AF] font-semibold text-xs cursor-pointer select-none"
                                      >
                                        <span className="material-symbols-outlined text-[16px] text-slate-500">
                                          {isMonthExpanded ? 'expand_more' : 'chevron_right'}
                                        </span>
                                        <span>{proj.dateLabel}</span>
                                        {hasAnyBreakdown && (
                                          <span className="text-[10px] font-normal text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-full ml-1">
                                            {totalItemsCount} {totalItemsCount === 1 ? 'desglose' : 'desgloses'}
                                          </span>
                                        )}
                                      </button>
                                    </td>
                                    <td className="p-sm px-md text-right whitespace-nowrap">
                                      {proj.totalAdeudado > 0 ? (
                                        <span className="font-semibold text-[#C0392B] whitespace-nowrap">
                                          $ {proj.totalAdeudado.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </span>
                                      ) : (
                                        <span className="text-on-surface-variant/60 whitespace-nowrap">0.00</span>
                                      )}
                                    </td>
                                    <td className="p-sm px-md text-right whitespace-nowrap">
                                      {proj.totalPagado > 0 ? (
                                        <span className="font-semibold text-[#27AE60] whitespace-nowrap">
                                          $ {proj.totalPagado.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </span>
                                      ) : (
                                        <span className="text-on-surface-variant/60 whitespace-nowrap">0.00</span>
                                      )}
                                    </td>
                                    <td className="p-sm px-md text-right font-medium text-on-surface whitespace-nowrap">
                                      {proj.total > 0
                                        ? `$ ${proj.total.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                        : '0.00'}
                                    </td>
                                    <td className="p-sm px-md text-right whitespace-nowrap">
                                      {editingBudgetMonth === proj.monthKey ? (
                                        <div className="flex items-center justify-end gap-1">
                                          <input
                                            type="number"
                                            value={tempBudgetInput}
                                            onChange={(e) => setTempBudgetInput(e.target.value)}
                                            className="w-28 p-1 text-right text-xs rounded border border-primary outline-none"
                                            autoFocus
                                          />
                                          <button onClick={() => handleSaveBudget(proj.monthKey)} className="text-[#27AE60] font-semibold px-1">✓</button>
                                        </div>
                                      ) : (
                                        <div className="group inline-flex items-center gap-1 cursor-pointer whitespace-nowrap" onClick={() => {
                                          setEditingBudgetMonth(proj.monthKey);
                                          setTempBudgetInput(proj.presupuestoTotal.toString());
                                        }}>
                                          <span className="whitespace-nowrap">{proj.presupuestoTotal > 0 ? `$ ${proj.presupuestoTotal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '0.00'}</span>
                                          <span className="material-symbols-outlined text-[12px] text-primary">edit</span>
                                        </div>
                                      )}
                                    </td>
                                    <td className="p-sm px-md text-center">
                                      {proj.statusLevel === 'exceeded' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FDEDEC] text-[#C0392B]">
                                          <span className="material-symbols-outlined text-[14px]">cancel</span>
                                          {proj.cumplimientoPercentage}%
                                        </span>
                                      )}
                                      {proj.statusLevel === 'warning' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FEF9E7] text-[#D35400]">
                                          <span className="material-symbols-outlined text-[14px]">warning</span>
                                          {proj.cumplimientoPercentage}%
                                        </span>
                                      )}
                                      {proj.statusLevel === 'ok' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#E8F5E9] text-[#27AE60]">
                                          <span className="material-symbols-outlined text-[14px]">check_circle</span>
                                          {proj.cumplimientoPercentage}%
                                        </span>
                                      )}
                                    </td>
                                  </tr>

                                  {/* Supplier & Expense Summary child rows */}
                                  {isMonthExpanded && (
                                    hasAnyBreakdown ? (
                                      <>
                                        {hasSupplierBreakdown && proj.supplierBreakdown!.map((sb) => (
                                          <tr key={`${proj.monthKey}-supp-${sb.supplierName}`} className="bg-purple-50/40 border-b border-purple-100/70 text-[11px]">
                                            <td className="p-2 px-md pl-16 font-medium text-slate-700 flex items-center gap-2">
                                              <span className="material-symbols-outlined text-[15px] text-[#1D4ED8]">store</span>
                                              <span className="font-semibold text-[#1E40AF]">{sb.supplierName}</span>
                                            </td>
                                            <td className="p-2 px-md text-right font-medium text-[#C0392B] whitespace-nowrap">
                                              {sb.totalAdeudado > 0 ? `$ ${sb.totalAdeudado.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '0.00'}
                                            </td>
                                            <td className="p-2 px-md text-right font-medium text-[#27AE60] whitespace-nowrap">
                                              {sb.totalPagado > 0 ? `$ ${sb.totalPagado.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '0.00'}
                                            </td>
                                            <td className="p-2 px-md text-right font-semibold text-slate-900 whitespace-nowrap">
                                              $ {sb.total.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </td>
                                            <td className="p-2 px-md text-right text-slate-400">-</td>
                                            <td className="p-2 px-md text-center text-slate-400">-</td>
                                          </tr>
                                        ))}

                                        {hasExpenses && (
                                          <tr key={`${proj.monthKey}-gastos-total`} className="bg-[#FAF5FF] border-b border-purple-100/80 text-[11px]">
                                            <td className="p-2 px-md pl-16 font-medium text-slate-700 flex items-center gap-2">
                                              <span className="material-symbols-outlined text-[15px] text-purple-600">receipt_long</span>
                                              <span className="font-semibold text-purple-900">Gastos del mes (Total)</span>
                                            </td>
                                            <td className="p-2 px-md text-right text-slate-400">-</td>
                                            <td className="p-2 px-md text-right font-medium text-[#27AE60] whitespace-nowrap">
                                              $ {proj.totalGastos.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </td>
                                            <td className="p-2 px-md text-right font-semibold text-purple-900 whitespace-nowrap">
                                              $ {proj.totalGastos.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </td>
                                            <td className="p-2 px-md text-right text-slate-400">-</td>
                                            <td className="p-2 px-md text-center text-slate-400">-</td>
                                          </tr>
                                        )}
                                      </>
                                    ) : (
                                      <tr key={`${proj.monthKey}-empty`} className="bg-purple-50/30 border-b border-purple-100/50 text-[11px]">
                                        <td colSpan={6} className="p-2 px-md pl-16 text-slate-400 italic font-normal">
                                          Sin facturas, pagos ni gastos registrados en este mes.
                                        </td>
                                      </tr>
                                    )
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-xs flex-1">
                  {/* Filter toolbar for Facturas */}
                  <div className="bg-surface-container-low p-sm rounded-xl border border-outline-variant/30 mb-xs flex flex-wrap items-center justify-between gap-sm">
                    <div className="flex flex-wrap items-center gap-sm flex-1">
                      {/* Filtro por Proveedor (Texto + Desplegable) */}
                      <div className="flex items-center gap-1.5 bg-surface-container border border-outline-variant/40 rounded-xl px-2.5 py-1 text-xs">
                        <span className="material-symbols-outlined text-[16px] text-on-surface-variant">store</span>
                        <select
                          value={billFilterSupplier}
                          onChange={(e) => setBillFilterSupplier(e.target.value)}
                          className="bg-transparent text-xs text-on-surface font-medium outline-none cursor-pointer pr-1 border-r border-outline-variant/30 max-w-[130px]"
                          title="Seleccionar Proveedor"
                        >
                          <option value="">Todos los prov.</option>
                          {availableSupplierOptions.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                        <input
                          type="text"
                          placeholder="Buscar proveedor..."
                          value={billFilterSupplier}
                          onChange={(e) => setBillFilterSupplier(e.target.value)}
                          className="bg-transparent text-xs text-on-surface outline-none w-36 placeholder:text-on-surface-variant/60"
                        />
                        {billFilterSupplier && (
                          <button
                            type="button"
                            onClick={() => setBillFilterSupplier('')}
                            className="text-on-surface-variant hover:text-on-surface cursor-pointer"
                            title="Limpiar filtro de proveedor"
                          >
                            <span className="material-symbols-outlined text-[14px]">close</span>
                          </button>
                        )}
                      </div>

                      {/* Filtro por N° Factura */}
                      <div className="flex items-center gap-1.5 bg-surface-container border border-outline-variant/40 rounded-xl px-2.5 py-1 text-xs">
                        <span className="material-symbols-outlined text-[16px] text-on-surface-variant">tag</span>
                        <input
                          type="text"
                          placeholder="Buscar N° factura..."
                          value={billFilterInvoiceNumber}
                          onChange={(e) => setBillFilterInvoiceNumber(e.target.value)}
                          className="bg-transparent text-xs text-on-surface outline-none w-40 placeholder:text-on-surface-variant/60 font-mono text-[11px]"
                        />
                        {billFilterInvoiceNumber && (
                          <button
                            type="button"
                            onClick={() => setBillFilterInvoiceNumber('')}
                            className="text-on-surface-variant hover:text-on-surface cursor-pointer"
                            title="Limpiar filtro de factura"
                          >
                            <span className="material-symbols-outlined text-[14px]">close</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {(billFilterSupplier || billFilterInvoiceNumber) && (
                      <button
                        type="button"
                        onClick={() => {
                          setBillFilterSupplier('');
                          setBillFilterInvoiceNumber('');
                        }}
                        className="text-xs text-primary font-semibold hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">filter_alt_off</span>
                        <span>Limpiar filtros</span>
                      </button>
                    )}
                  </div>

                  <div className="overflow-x-auto border border-outline-variant/30 rounded-xl">
                  <table className="w-full text-left font-body-md text-xs">
                    <thead className="bg-surface-container-low text-on-surface-variant font-label-sm text-[11px] font-semibold">
                      <tr>
                        <th
                          onClick={() => handleSortBills('date')}
                          className="p-sm px-md cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por fecha de emisión"
                        >
                          <div className="inline-flex items-center gap-1">
                            <span>Fecha emisión</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'date' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('paymentDate')}
                          className="p-sm px-md cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por fecha de pago"
                        >
                          <div className="inline-flex items-center gap-1">
                            <span>Fecha pago</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'paymentDate' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('supplierName')}
                          className="p-sm px-md cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por proveedor"
                        >
                          <div className="inline-flex items-center gap-1">
                            <span>Proveedor</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'supplierName' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('invoiceNumber')}
                          className="p-sm px-md cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por N° factura"
                        >
                          <div className="inline-flex items-center gap-1">
                            <span>N° factura</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'invoiceNumber' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('itemsCount')}
                          className="p-sm px-md text-center cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por número de ítems"
                        >
                          <div className="inline-flex items-center gap-1 justify-center">
                            <span>Ítems</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'itemsCount' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('amount')}
                          className="p-sm px-md text-right cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por monto total"
                        >
                          <div className="inline-flex items-center gap-1 justify-end">
                            <span>Monto total</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'amount' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('remaining')}
                          className="p-sm px-md text-right cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por saldo restante"
                        >
                          <div className="inline-flex items-center gap-1 justify-end">
                            <span>Saldo restante</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'remaining' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th
                          onClick={() => handleSortBills('status')}
                          className="p-sm px-md text-center cursor-pointer select-none hover:bg-surface-container-high transition-colors"
                          title="Ordenar por estado"
                        >
                          <div className="inline-flex items-center gap-1 justify-center">
                            <span>Estado</span>
                            <span className="material-symbols-outlined text-[14px]">
                              {billSortField === 'status' ? (billSortDirection === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                            </span>
                          </div>
                        </th>
                        <th className="p-sm px-md">Comprobante</th>
                        <th className="p-sm px-md text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="text-on-surface">
                      {displayBills.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="p-md text-center text-slate-400 italic font-normal py-6">
                            No se encontraron facturas con los filtros aplicados.
                          </td>
                        </tr>
                      ) : (
                        displayBills.map((bill) => {
                        const totalPaid = getTotalPaidForBill(payments, bill.id);
                        const remaining = getRemainingBalance(bill, payments);
                        const isPaid = remaining === 0;
                        const isPartial = totalPaid > 0 && !isPaid;

                        let badgeClass = 'bg-[#FDEDEC] text-[#C0392B]';
                        let badgeLabel = 'Pendiente';
                        if (isPaid) {
                          badgeClass = 'bg-[#E8F5E9] text-[#27AE60]';
                          badgeLabel = 'Pagado';
                        } else if (isPartial) {
                          badgeClass = 'bg-[#FEF9E7] text-[#D35400]';
                          badgeLabel = 'Pago parcial';
                        }

                        return (
                          <tr
                            key={bill.id}
                            onClick={() => handleOpenEditBill(bill)}
                            className="border-b border-surface-container-low hover:bg-surface-container transition-colors cursor-pointer"
                          >
                            <td className="p-sm px-md font-normal text-slate-700">{formatDate(bill.date)}</td>
                            <td className="p-sm px-md font-normal text-slate-700">{formatDate(bill.paymentDate || bill.date)}</td>
                            <td className="p-sm px-md font-medium text-slate-900">{bill.supplierName}</td>
                            <td className="p-sm px-md font-mono text-[11px]">{formatInvoiceFullNumber(bill)}</td>
                            <td className="p-sm px-md text-center">{bill.itemsCount}</td>
                            <td className="p-sm px-md text-right font-semibold whitespace-nowrap">${(bill.amount || 0).toLocaleString('es-MX')}</td>
                            <td className="p-sm px-md text-right font-semibold text-error whitespace-nowrap">
                              {remaining > 0 ? `$${remaining.toLocaleString('es-MX')}` : <span className="text-[#27AE60]">$0</span>}
                            </td>
                            <td className="p-sm px-md text-center">
                              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${badgeClass}`}>
                                {badgeLabel}
                              </span>
                            </td>
                            <td className="p-sm px-md" onClick={(e) => e.stopPropagation()}>
                              {bill.voucherUrl ? (
                                <a
                                  href={bill.voucherUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#E8F5E9] text-[#27AE60] hover:bg-[#C8E6C9] border border-[#27AE60]/30 transition-colors cursor-pointer"
                                  title={`Ver/Descargar ${bill.voucherName || 'Comprobante'}`}
                                >
                                  <span className="material-symbols-outlined text-[12px]">download</span>
                                  <span className="truncate max-w-[120px] font-semibold">{bill.voucherName || 'Ver Comprobante'}</span>
                                </a>
                              ) : bill.voucherName ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#E8F5E9] text-[#27AE60] border border-[#27AE60]/30" title={bill.voucherName}>
                                  <span className="material-symbols-outlined text-[12px]">attach_file</span>
                                  <span className="truncate max-w-[120px] font-semibold">{bill.voucherName}</span>
                                </span>
                              ) : (
                                <span className="text-slate-400 text-[11px]">—</span>
                              )}
                            </td>
                            <td className="p-sm px-md text-center" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  title="Registrar pago"
                                  onClick={(e) => { e.stopPropagation(); handleOpenPaymentModal(bill); }}
                                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-emerald-700 transition-colors rounded-lg hover:bg-emerald-50 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[20px]">wallet</span>
                                </button>
                                <button
                                  type="button"
                                  title="Editar factura"
                                  onClick={(e) => { e.stopPropagation(); handleOpenEditBill(bill); }}
                                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-primary transition-colors rounded-lg hover:bg-purple-50 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[20px]">edit</span>
                                </button>
                                <button
                                  type="button"
                                  title="Eliminar factura"
                                  onClick={(e) => { e.stopPropagation(); handleDeleteBillClick(bill); }}
                                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-red-600 transition-colors rounded-lg hover:bg-red-50 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[20px]">delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      }))}
                    </tbody>
                  </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      ) : activeSubModule === 'pagos' ? (
        /* SUBMODULE: Pagos */
        <div className="bg-surface-container-lowest rounded-2xl shadow-sm border border-outline-variant/30 flex flex-col lg:flex-1 lg:overflow-hidden">
          {payments.length === 0 ? (
            <div className="flex flex-col items-center justify-center flex-1 gap-sm text-on-surface-variant py-xl">
              <span className="material-symbols-outlined text-[48px] opacity-30">wallet</span>
              <p className="font-label-md text-sm font-medium">No hay pagos registrados aún.</p>
              <button
                type="button"
                onClick={() => handleOpenPaymentModal()}
                className="mt-sm bg-primary text-on-primary hover:bg-primary-container px-md py-2 rounded-xl font-label-md text-xs font-bold flex items-center gap-xs shadow-sm transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                Registrar primer pago
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto lg:flex-1 border border-outline-variant/30 rounded-xl">
              <table className="w-full text-left font-body-md text-xs">
                <thead className="bg-surface-container-low text-on-surface-variant font-label-md uppercase text-[10px]">
                  <tr>
                    <th className="p-sm px-md">Fecha</th>
                    <th className="p-sm px-md">Proveedor</th>
                    <th className="p-sm px-md">N° Factura</th>
                    <th className="p-sm px-md">Método</th>
                    <th className="p-sm px-md text-right">Total</th>
                    <th className="p-sm px-md text-right">Monto Pagado</th>
                    <th className="p-sm px-md text-right">Saldo Restante</th>
                    <th className="p-sm px-md">Comprobante</th>
                    <th className="p-sm px-md">Nota</th>
                  </tr>
                </thead>
                <tbody className="text-on-surface">
                  {[...payments].sort((a, b) => b.date.localeCompare(a.date)).map((pay) => {
                    const matchingBill = bills.find(b => b.id === pay.billId || (b.invoiceNumber && formatInvoiceFullNumber(b) === pay.billInvoiceNumber));
                    const totalAmount = matchingBill ? matchingBill.amount : pay.amount;
                    const remainingBalance = matchingBill ? getRemainingBalance(matchingBill, payments) : 0;

                    return (
                      <tr key={pay.id} className="border-b border-surface-container-low hover:bg-surface-container transition-colors">
                        <td className="p-sm px-md font-normal text-slate-700">{formatDate(pay.date)}</td>
                        <td className="p-sm px-md font-medium text-slate-900">{pay.supplierName}</td>
                        <td className="p-sm px-md font-mono text-[11px]">{pay.billInvoiceNumber}</td>
                        <td className="p-sm px-md">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-container text-on-surface-variant border border-outline-variant/40">
                            {pay.paymentMethod}
                          </span>
                        </td>
                        <td className="p-sm px-md text-right font-medium text-slate-800 whitespace-nowrap">
                          ${totalAmount.toLocaleString('es-MX')}
                        </td>
                        <td className="p-sm px-md text-right font-semibold text-[#27AE60] whitespace-nowrap">
                          ${pay.amount.toLocaleString('es-MX')}
                        </td>
                        <td className="p-sm px-md text-right font-medium text-error whitespace-nowrap">
                          {remainingBalance > 0 ? `$${remainingBalance.toLocaleString('es-MX')}` : <span className="text-[#27AE60]">$0</span>}
                        </td>
                        <td className="p-sm px-md">
                          {pay.voucherUrl ? (
                            <a
                              href={pay.voucherUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#E8F5E9] text-[#27AE60] hover:bg-[#C8E6C9] border border-[#27AE60]/30 transition-colors cursor-pointer"
                              title={`Ver/Descargar ${pay.voucherName || 'Comprobante'}`}
                            >
                              <span className="material-symbols-outlined text-[12px]">download</span>
                              <span className="truncate max-w-[120px] font-semibold">{pay.voucherName || 'Ver comprobante'}</span>
                            </a>
                          ) : pay.voucherName ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#E8F5E9] text-[#27AE60] border border-[#27AE60]/30" title={pay.voucherName}>
                              <span className="material-symbols-outlined text-[12px]">attach_file</span>
                              <span className="truncate max-w-[120px] font-semibold">{pay.voucherName}</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">—</span>
                          )}
                        </td>
                        <td className="p-sm px-md text-slate-500 italic text-[11px]">{pay.note || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* SUBMODULE: Registrar Gastos */

        <div className="flex flex-col gap-md flex-1 overflow-hidden">
          {/* Filters Bar & KPI Card Container */}
          <div className="bg-surface-container-lowest p-md rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-md">
            {/* Filters grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-xs flex-1">
              <div className="flex flex-col gap-0.5">
                <label className="text-[11px] font-medium text-on-surface-variant">Responsable</label>
                <div className="relative">
                  <select
                    value={filterResponsible}
                    onChange={(e) => setFilterResponsible(e.target.value)}
                    className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs text-on-surface font-medium outline-none focus:border-primary cursor-pointer"
                  >
                    <option value="all">Todos</option>
                    {uniqueResponsibles.map(r => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[16px]">expand_more</span>
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[11px] font-medium text-on-surface-variant">Período</label>
                <div className="relative">
                  <select
                    value={filterPeriod}
                    onChange={(e) => setFilterPeriod(e.target.value)}
                    className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs text-on-surface font-medium outline-none focus:border-primary cursor-pointer"
                  >
                    <option value="all">Todos</option>
                    <option value="current_month">Mes actual</option>
                    <option value="last_month">Mes anterior</option>
                    <option value="year_2026">Año 2026</option>
                  </select>
                  <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[16px]">expand_more</span>
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[11px] font-medium text-on-surface-variant">Rubro</label>
                <div className="relative">
                  <select
                    value={filterCategory}
                    onChange={(e) => setFilterCategory(e.target.value)}
                    className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs text-on-surface font-medium outline-none focus:border-primary cursor-pointer"
                  >
                    <option value="all">Todos</option>
                    {uniqueCategories.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[16px]">expand_more</span>
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[11px] font-medium text-on-surface-variant">Asignación</label>
                <div className="relative">
                  <select
                    value={filterAllocation}
                    onChange={(e) => setFilterAllocation(e.target.value)}
                    className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs text-on-surface font-medium outline-none focus:border-primary cursor-pointer"
                  >
                    <option value="all">Todas</option>
                    {uniqueAllocations.map(a => (
                      <option key={a} value={a}>{a}</option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[16px]">expand_more</span>
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[11px] font-medium text-on-surface-variant">Método pago</label>
                <div className="relative">
                  <select
                    value={filterPaymentMethod}
                    onChange={(e) => setFilterPaymentMethod(e.target.value)}
                    className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs text-on-surface font-medium outline-none focus:border-primary cursor-pointer"
                  >
                    <option value="all">Todos</option>
                    {uniquePaymentMethods.map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[16px]">expand_more</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-md border-t md:border-t-0 md:border-l border-outline-variant/30 pt-xs md:pt-0 md:pl-md">
              <button
                type="button"
                onClick={handleClearFilters}
                className="text-on-surface-variant hover:text-primary text-xs font-semibold transition-colors flex items-center gap-xs cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">filter_alt_off</span>
                <span>Limpiar</span>
              </button>

              <div className="bg-primary/10 border border-primary/30 p-xs px-md rounded-xl flex flex-col items-end shrink-0">
                <span className="text-[10px] font-semibold text-primary">Total filtrado ({expenseTotals.count})</span>
                <span className="font-display-lg text-lg font-semibold text-primary">${expenseTotals.totalAmount.toLocaleString('es-MX')}</span>
              </div>
            </div>
          </div>

          {/* Expenses Table */}
          <div className="bg-surface-container-lowest rounded-2xl p-md shadow-sm border border-outline-variant/30 flex flex-col lg:flex-1 lg:overflow-hidden">
            <div className="overflow-x-auto lg:flex-1 border border-outline-variant/30 rounded-xl">
              <table className="w-full text-left font-body-md text-xs">
                <thead className="bg-surface-container-low text-on-surface-variant font-label-sm text-[11px] font-semibold">
                  <tr>
                    <th className="p-sm px-md">Fecha</th>
                    <th className="p-sm px-md">Responsable</th>
                    <th className="p-sm px-md">Rubro</th>
                    <th className="p-sm px-md">Asignación</th>
                    <th className="p-sm px-md">Método pago</th>
                    <th className="p-sm px-md">Descripción</th>
                    <th className="p-sm px-md">Comprobante</th>
                    <th className="p-sm px-md text-right">Monto ($)</th>
                    <th className="p-sm px-md text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody className="text-on-surface">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-xl text-center text-slate-500 text-xs font-medium">
                        <div className="flex flex-col items-center justify-center gap-2 py-6">
                          <span className="material-symbols-outlined text-slate-400 text-[32px]">receipt_long</span>
                          <span className="font-semibold text-slate-700">No hay gastos registrados.</span>
                          <span className="text-slate-500 text-[11px]">Utilice el botón "+ Registrar gasto" para añadir un nuevo egreso.</span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((exp) => (
                    <tr key={exp.id} className="border-b border-surface-container-low hover:bg-surface-container/60 transition-colors">
                      <td className="p-sm px-md font-mono text-[11px]">{formatDate(exp.date)}</td>
                      <td className="p-sm px-md font-semibold text-primary capitalize">{exp.responsible}</td>
                      <td className="p-sm px-md">{exp.category}</td>
                      <td className="p-sm px-md">{exp.allocation}</td>
                      <td className="p-sm px-md">{exp.paymentMethod}</td>
                      <td className="p-sm px-md font-medium">{exp.description}</td>
                      <td className="p-sm px-md">
                        {exp.voucherUrl || exp.voucherFile ? (
                          <a
                            href={exp.voucherUrl || '#'}
                            target={exp.voucherUrl ? "_blank" : undefined}
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              if (!exp.voucherUrl) {
                                e.preventDefault();
                                alert(`Comprobante adjunto: ${exp.voucherFile || 'Archivo'}\n(Cargado sin enlace público)`);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 hover:text-emerald-700 border border-emerald-500/30 transition-all cursor-pointer shadow-2xs group"
                            title="Haz clic para ver/abrir el comprobante adjunto"
                          >
                            <span className="material-symbols-outlined text-[14px] group-hover:scale-110 transition-transform">visibility</span>
                            <span className="truncate max-w-[120px]">{exp.voucherFile || 'Ver comprobante'}</span>
                            <span className="material-symbols-outlined text-[12px] opacity-75">open_in_new</span>
                          </a>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-medium">—</span>
                        )}
                      </td>
                      <td className="p-sm px-md text-right font-semibold text-on-surface whitespace-nowrap">${exp.amount.toLocaleString('es-MX')}</td>
                      <td className="p-sm px-md text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            title="Editar gasto"
                            onClick={() => handleOpenEditExpenseModal(exp)}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-primary transition-colors rounded-lg hover:bg-purple-50 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[20px]">edit</span>
                          </button>
                            <button
                              type="button"
                              title="Copiar gasto"
                              onClick={() => handleOpenCopyExpenseModal(exp)}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-secondary transition-colors rounded-lg hover:bg-surface-container-high cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[20px]">content_copy</span>
                            </button>
                          {onDeleteExpense && (
                            <button
                              type="button"
                              title="Eliminar gasto"
                              onClick={() => setDeleteConfirm({ isOpen: true, type: 'expense', id: exp.id, name: `Gasto de $${exp.amount.toLocaleString('es-MX')} (${exp.category})` })}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-red-600 transition-colors rounded-lg hover:bg-red-50 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[20px]">delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  )}

      {/* New Invoice Drawer */}
      <NewInvoiceDrawer
        isOpen={showInvoiceDrawer}
        onClose={() => {
          setShowInvoiceDrawer(false);
          setEditingBill(null);
        }}
        onSaveBill={onAddBill}
        onUpdateBill={onUpdateBill}
        editingBill={editingBill}
        creditTerms={creditTerms}
        products={products}
      />

      {/* Register / Edit Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-md pt-6 sm:pt-10 animate-fade-in overflow-y-auto">
          <div className="bg-surface-container-lowest text-on-surface rounded-2xl max-w-lg w-full p-lg shadow-2xl border border-outline-variant/30 flex flex-col gap-md my-4 sm:my-auto">
            <div className="flex items-center justify-between border-b border-outline-variant/20 pb-sm">
              <h3 className="font-display-lg text-base font-semibold text-primary">
                {editingExpenseId ? 'Editar gasto registrado' : 'Registrar nuevo gasto'}
              </h3>
              <button onClick={() => setShowModal(false)} className="text-on-surface-variant hover:text-on-surface cursor-pointer">
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <form onSubmit={handleSubmitExpense} className="flex flex-col gap-md">
              <div className="grid grid-cols-2 gap-md">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-on-surface-variant">Fecha *</label>
                  <input
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    required
                    className="bg-surface-container py-2.5 px-3 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-medium outline-none focus:border-primary cursor-pointer"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-on-surface-variant">Responsable *</label>
                  <div className="relative">
                    <select
                      value={expResponsible}
                      onChange={(e) => setExpResponsible(e.target.value)}
                      required
                      className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-medium outline-none focus:border-primary cursor-pointer"
                    >
                      {uniqueResponsibles.map(r => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                    <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[18px]">expand_more</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-md">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-on-surface-variant">Rubro / categoría *</label>
                  <div className="relative">
                    <select
                      value={expCategory}
                      onChange={(e) => setExpCategory(e.target.value)}
                      required
                      className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-medium outline-none focus:border-primary cursor-pointer"
                    >
                      {uniqueCategories.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[18px]">expand_more</span>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-on-surface-variant">Asignación *</label>
                  <div className="relative">
                    <select
                      value={expAllocation}
                      onChange={(e) => setExpAllocation(e.target.value)}
                      required
                      className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-medium outline-none focus:border-primary cursor-pointer"
                    >
                      {uniqueAllocations.map(a => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                    <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[18px]">expand_more</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-md">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-on-surface-variant">Forma de pago *</label>
                  <div className="relative">
                    <select
                      value={expPaymentMethod}
                      onChange={(e) => setExpPaymentMethod(e.target.value)}
                      required
                      className="w-full appearance-none bg-surface-container pr-8 pl-3 py-2.5 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-medium outline-none focus:border-primary cursor-pointer"
                    >
                      {uniquePaymentMethods.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                    <span className="material-symbols-outlined absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-[18px]">expand_more</span>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-on-surface-variant">Monto ($) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    inputMode="decimal"
                    value={expAmount}
                    onChange={(e) => setExpAmount(Number(e.target.value))}
                    required
                    className="bg-surface-container py-2.5 px-3 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-semibold outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-on-surface-variant">Descripción / detalle *</label>
                <input
                  type="text"
                  value={expDescription}
                  onChange={(e) => setExpDescription(e.target.value)}
                  placeholder=""
                  required
                  className="bg-surface-container py-2.5 px-3 min-h-[44px] rounded-xl border border-outline-variant/40 text-base sm:text-xs font-medium outline-none focus:border-primary"
                />
              </div>

              {/* Comprobante (Opcional) - Dropzone / File input */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-on-surface-variant flex items-center justify-between">
                  <span>Comprobante (opcional)</span>
                </label>

                <label
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                      setExpVoucherFile(e.dataTransfer.files[0]);
                      setExpVoucherFileName(e.dataTransfer.files[0].name);
                    }
                  }}
                  className={`border-2 rounded-xl transition-all cursor-pointer ${
                    expVoucherFileName || expVoucherFile
                      ? 'border-solid border-emerald-500/60 bg-emerald-500/5 p-2.5'
                      : 'border-dashed border-outline-variant/60 hover:border-primary bg-surface-container p-3 flex flex-col items-center justify-center text-center'
                  }`}
                >
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        setExpVoucherFile(e.target.files[0]);
                        setExpVoucherFileName(e.target.files[0].name);
                      }
                    }}
                    className="hidden"
                  />

                  {expVoucherFileName || expVoucherFile ? (
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-600 flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-lg">description</span>
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="font-semibold text-xs text-on-surface truncate" title={expVoucherFileName}>
                            {expVoucherFileName}
                          </span>
                          <span className="text-[10px] text-emerald-600 font-medium">Comprobante adjuntado</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        {(expVoucherUrl || expVoucherFile) && (
                          <a
                            href={expVoucherUrl || (expVoucherFile ? URL.createObjectURL(expVoucherFile) : '#')}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="px-2 py-1 rounded-md text-[10px] font-bold bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/30 flex items-center gap-1 cursor-pointer transition-colors"
                            title="Abrir comprobante en nueva pestaña"
                          >
                            <span className="material-symbols-outlined text-[13px]">visibility</span>
                            <span>Ver</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setExpVoucherFile(null);
                            setExpVoucherFileName('');
                            setExpVoucherUrl('');
                          }}
                          className="p-1 text-slate-400 hover:text-error rounded-lg hover:bg-surface-container-high cursor-pointer"
                          title="Quitar archivo"
                        >
                          <span className="material-symbols-outlined text-base">close</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1">
                      <span className="material-symbols-outlined text-xl text-primary">cloud_upload</span>
                      <span className="font-semibold text-xs text-primary">Adjuntar comprobante (opcional)</span>
                      <span className="text-[10px] text-on-surface-variant">Seleccionar o arrastrar PDF, PNG o JPG desde tu equipo</span>
                    </div>
                  )}
                </label>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-on-surface-variant">Nota u observación (opcional)</label>
                <input
                  type="text"
                  value={expNote}
                  onChange={(e) => setExpNote(e.target.value)}
                  placeholder=""
                  className="bg-surface-container p-2 rounded-xl border border-outline-variant/40 text-xs font-medium outline-none focus:border-primary"
                />
              </div>

              <div className="flex justify-end gap-sm pt-sm border-t border-outline-variant/20">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-md py-2 rounded-xl text-xs font-medium bg-surface-container hover:bg-surface-container-high text-on-surface-variant transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!expDescription.trim() || expAmount <= 0}
                  className="px-md py-2 rounded-xl text-xs font-medium bg-primary hover:bg-primary-container text-on-primary shadow-sm transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {editingExpenseId ? 'Guardar Cambios' : 'Registrar Gasto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Drawer Registrar Pago */}
      <PaymentDrawer
        isOpen={showPaymentModal}
        onClose={() => setShowPaymentModal(false)}
        bills={bills}
        payments={payments}
        preselectedBillId={paymentBillId}
        onSavePayment={(paymentData) => {
          if (onAddPayment) {
            onAddPayment(paymentData);
          }
        }}
      />

      {/* Delete Confirmation Modal */}
      <AppConfirmModal
        isOpen={deleteConfirm.isOpen}
        title={deleteConfirm.customTitle || (deleteConfirm.type === 'bill' ? 'Confirmar eliminación de factura' : 'Confirmar eliminación de gasto')}
        message={deleteConfirm.customMessage || `¿Está seguro de que desea eliminar ${deleteConfirm.name}?`}
        confirmText="Sí, eliminar"
        cancelText="Cancelar"
        isDanger={true}
        onConfirm={() => {
          if (deleteConfirm.type === 'bill' && onDeleteBill && deleteConfirm.id) {
            onDeleteBill(deleteConfirm.id);
          } else if (deleteConfirm.type === 'expense' && onDeleteExpense && deleteConfirm.id) {
            onDeleteExpense(deleteConfirm.id);
          }
          setDeleteConfirm({ isOpen: false, type: 'bill', id: '', name: '' });
        }}
        onCancel={() => setDeleteConfirm({ isOpen: false, type: 'bill', id: '', name: '' })}
      />

      {/* Config Categories, Allocations & Responsibles Modal */}
      <ExpenseCategoryModal
        isOpen={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        allCategories={uniqueCategories}
        allAllocations={uniqueAllocations}
        allResponsibles={uniqueResponsibles}
        customCategories={customCategories}
        customAllocations={customAllocations}
        customResponsibles={customResponsibles}
        onAddCategory={handleAddCustomCategory}
        onRemoveCategory={handleRemoveCustomCategory}
        onAddAllocation={handleAddCustomAllocation}
        onRemoveAllocation={handleRemoveCustomAllocation}
        onAddResponsible={handleAddCustomResponsible}
        onRemoveResponsible={handleRemoveCustomResponsible}
      />
    </div>
  );
};
