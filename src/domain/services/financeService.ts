import { BillReceipt, ExpenseRecord, SupplierBill, SupplierPayment } from '../types';

export interface FinanceInput {
  receipts: BillReceipt[];
  expenses: ExpenseRecord[];
  payments: SupplierPayment[];
  bills: SupplierBill[];
  /** Mes YYYY-MM para filtrar; sin él se toma todo. */
  monthKey?: string;
}

export interface FinanceSummary {
  ingresos: number;
  egresos: number;
  utilidad: number;
  /** Utilidad como % de los ingresos. */
  margenUtilidad: number;
  gastosDirectos: number;
  pagosProveedores: number;
  porPagar: number;
  pagadoProveedores: number;
  ticketPromedio: number;
  cobrosCount: number;
  gastosCount: number;
}

export interface MonthlyPnL {
  monthKey: string;
  label: string;
  ingresos: number;
  egresos: number;
  utilidad: number;
  margenUtilidad: number;
}

export interface PaymentMethodBreakdown {
  method: string;
  label: string;
  total: number;
  count: number;
}

export interface ExpenseCategoryBreakdown {
  category: string;
  total: number;
  count: number;
}

export interface PendingBill {
  bill: SupplierBill;
  paid: number;
  remaining: number;
}

export function monthKeyOf(dateValue: string | undefined | null): string {
  if (!dateValue || typeof dateValue !== 'string' || dateValue.length < 7) return '';
  return dateValue.substring(0, 7);
}

export function formatMonthLabel(monthKey: string): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return monthKey;
  const [year, month] = monthKey.split('-').map(Number);
  const d = new Date(year, month - 1, 1);
  const label = new Intl.DateTimeFormat('es-MX', { month: 'short', year: 'numeric' }).format(d);
  return label.replace('.', '');
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
  'cuenta-corriente': 'Cuenta corriente',
  'terminal-mercado-pago': 'Terminal Mercado Pago'
};

export function getTotalPaidForBillLocal(payments: SupplierPayment[], billId: string): number {
  return payments
    .filter((p) => p.billId === billId)
    .reduce((sum, p) => sum + (p.amount || 0), 0);
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function computeFinanceSummary(input: FinanceInput): FinanceSummary {
  const { receipts, expenses, payments, bills, monthKey } = input;
  const inMonth = (dateValue: string | undefined | null) =>
    !monthKey || monthKeyOf(dateValue) === monthKey;

  const monthReceipts = receipts.filter((r) => inMonth(r.date));
  const monthExpenses = expenses.filter((e) => inMonth(e.date));
  const monthPayments = payments.filter((p) => inMonth(p.date));

  const ingresos = round2(monthReceipts.reduce((s, r) => s + (r.total || r.totalAmount || 0), 0));
  const gastosDirectos = round2(monthExpenses.reduce((s, e) => s + (e.amount || 0), 0));
  const pagosProveedores = round2(monthPayments.reduce((s, p) => s + (p.amount || 0), 0));
  const egresos = round2(gastosDirectos + pagosProveedores);
  const utilidad = round2(ingresos - egresos);
  const margenUtilidad = ingresos > 0 ? round2((utilidad / ingresos) * 100) : 0;

  const pagadoProveedores = round2(
    bills.reduce((s, b) => s + getTotalPaidForBillLocal(payments, b.id), 0)
  );
  const porPagar = round2(
    bills.reduce((s, b) => {
      if (b.status === 'paid') return s;
      const paid = getTotalPaidForBillLocal(payments, b.id);
      return s + Math.max(0, (b.amount || 0) - paid);
    }, 0)
  );

  const cobrosCount = monthReceipts.length;
  const ticketPromedio = cobrosCount > 0 ? round2(ingresos / cobrosCount) : 0;

  return {
    ingresos,
    egresos,
    utilidad,
    margenUtilidad,
    gastosDirectos,
    pagosProveedores,
    porPagar,
    pagadoProveedores,
    ticketPromedio,
    cobrosCount,
    gastosCount: monthExpenses.length
  };
}

export function monthlyPnL(
  input: Omit<FinanceInput, 'monthKey'>,
  monthsBack = 6
): MonthlyPnL[] {
  const keys = new Set<string>();
  input.receipts.forEach((r) => {
    const k = monthKeyOf(r.date);
    if (k) keys.add(k);
  });
  input.expenses.forEach((e) => {
    const k = monthKeyOf(e.date);
    if (k) keys.add(k);
  });
  input.payments.forEach((p) => {
    const k = monthKeyOf(p.date);
    if (k) keys.add(k);
  });
  const sorted = [...keys].sort().slice(-monthsBack);
  return sorted.map((monthKey) => {
    const s = computeFinanceSummary({ ...input, monthKey });
    return {
      monthKey,
      label: formatMonthLabel(monthKey),
      ingresos: s.ingresos,
      egresos: s.egresos,
      utilidad: s.utilidad,
      margenUtilidad: s.margenUtilidad
    };
  });
}

export function breakdownByPaymentMethod(receipts: BillReceipt[]): PaymentMethodBreakdown[] {
  const map = new Map<string, { total: number; count: number }>();
  receipts.forEach((r) => {
    const method = r.paymentMethod || 'efectivo';
    const entry = map.get(method) || { total: 0, count: 0 };
    entry.total += r.total || r.totalAmount || 0;
    entry.count += 1;
    map.set(method, entry);
  });
  return [...map.entries()]
    .map(([method, v]) => ({
      method,
      label: PAYMENT_METHOD_LABELS[method] || method,
      total: round2(v.total),
      count: v.count
    }))
    .sort((a, b) => b.total - a.total);
}

export function breakdownExpensesByCategory(expenses: ExpenseRecord[]): ExpenseCategoryBreakdown[] {
  const map = new Map<string, { total: number; count: number }>();
  expenses.forEach((e) => {
    const category = e.category || 'Sin categoría';
    const entry = map.get(category) || { total: 0, count: 0 };
    entry.total += e.amount || 0;
    entry.count += 1;
    map.set(category, entry);
  });
  return [...map.entries()]
    .map(([category, v]) => ({ category, total: round2(v.total), count: v.count }))
    .sort((a, b) => b.total - a.total);
}

export function pendingBills(
  bills: SupplierBill[],
  payments: SupplierPayment[]
): PendingBill[] {
  return bills
    .map((bill) => {
      const paid = round2(getTotalPaidForBillLocal(payments, bill.id));
      return { bill, paid, remaining: round2(Math.max(0, (bill.amount || 0) - paid)) };
    })
    .filter((p) => p.bill.status !== 'paid' && p.remaining > 0)
    .sort((a, b) => (a.bill.date || '').localeCompare(b.bill.date || ''));
}
