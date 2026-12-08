import { describe, it, expect } from 'vitest';
import {
  computeFinanceSummary,
  monthlyPnL,
  breakdownByPaymentMethod,
  breakdownExpensesByCategory,
  pendingBills,
  formatMonthLabel
} from './financeService';
import { BillReceipt, ExpenseRecord, SupplierBill, SupplierPayment } from '../types';

const receipts: BillReceipt[] = [
  {
    id: 'r1', receiptNumber: 'FAC-0001-00000001', documentType: 'factura', emitFactura: true,
    date: '2026-12-02T10:00:00Z', patientName: 'Max', ownerName: 'María',
    paymentMethod: 'efectivo', items: [], subtotal: 350, discountTotal: 0, taxAmount: 0,
    total: 350, totalAmount: 350
  },
  {
    id: 'r2', receiptNumber: 'FAC-0001-00000002', documentType: 'factura', emitFactura: true,
    date: '2026-12-03T10:00:00Z', patientName: 'Luna', ownerName: 'Luis',
    paymentMethod: 'tarjeta', items: [], subtotal: 1200, discountTotal: 0, taxAmount: 192,
    total: 1392, totalAmount: 1392
  },
  {
    id: 'r3', receiptNumber: 'TCK-0001-00000003', documentType: 'ticket', emitFactura: false,
    date: '2026-11-18T10:00:00Z', patientName: 'Toby', ownerName: 'Carmen',
    paymentMethod: 'efectivo', items: [], subtotal: 650, discountTotal: 0, taxAmount: 0,
    total: 650, totalAmount: 650
  }
];

const expenses: ExpenseRecord[] = [
  { id: 'e1', date: '2026-12-01', responsible: 'Carlos', category: 'Renta', allocation: 'Clínica', paymentMethod: 'Transferencia', description: 'Renta del local', amount: 6000 },
  { id: 'e2', date: '2026-11-20', responsible: 'Carlos', category: 'Insumos', allocation: 'Clínica', paymentMethod: 'Efectivo', description: 'Insumos médicos', amount: 1500 }
];

const bills: SupplierBill[] = [
  { id: 'b1', supplierName: 'Distribuidora VetMex', invoiceNumber: 'A-1024', date: '2026-11-20', amount: 3200, itemsCount: 3, status: 'paid' },
  { id: 'b2', supplierName: 'Proveedora Mascotas MX', invoiceNumber: 'B-558', date: '2026-12-04', amount: 1800, itemsCount: 2, status: 'pending' }
];

const payments: SupplierPayment[] = [
  { id: 'p1', billId: 'b1', billInvoiceNumber: 'A-1024', supplierName: 'Distribuidora VetMex', date: '2026-11-22', amount: 3200, paymentMethod: 'Transferencia' },
  { id: 'p2', billId: 'b2', billInvoiceNumber: 'B-558', supplierName: 'Proveedora Mascotas MX', date: '2026-12-05', amount: 800, paymentMethod: 'Transferencia' }
];

describe('financeService', () => {
  it('suma ingresos, egresos y utilidad de todo el periodo', () => {
    const s = computeFinanceSummary({ receipts, expenses, payments, bills });
    expect(s.ingresos).toBe(2392);
    expect(s.gastosDirectos).toBe(7500);
    expect(s.pagosProveedores).toBe(4000);
    expect(s.egresos).toBe(11500);
    expect(s.utilidad).toBe(-9108);
    expect(s.margenUtilidad).toBeCloseTo(-380.8, 1);
    expect(s.cobrosCount).toBe(3);
    expect(s.ticketPromedio).toBeCloseTo(797.33, 2);
  });

  it('filtra por mes', () => {
    const s = computeFinanceSummary({ receipts, expenses, payments, bills, monthKey: '2026-12' });
    expect(s.ingresos).toBe(1742);
    expect(s.gastosDirectos).toBe(6000);
    expect(s.pagosProveedores).toBe(800);
    expect(s.utilidad).toBe(-5058);
  });

  it('calcula lo por pagar descontando abonos parciales', () => {
    const s = computeFinanceSummary({ receipts, expenses, payments, bills });
    // b1 pagada completa, b2 debe 1800 - 800 = 1000
    expect(s.porPagar).toBe(1000);
    expect(s.pagadoProveedores).toBe(4000);
  });

  it('arma el P&G mensual ordenado', () => {
    const rows = monthlyPnL({ receipts, expenses, payments, bills });
    expect(rows.map((r) => r.monthKey)).toEqual(['2026-11', '2026-12']);
    expect(rows[0].ingresos).toBe(650);
    expect(rows[0].egresos).toBe(4700);
    expect(rows[0].utilidad).toBe(-4050);
    expect(rows[1].ingresos).toBe(1742);
  });

  it('desglosa cobros por método de pago', () => {
    const by = breakdownByPaymentMethod(receipts);
    expect(by).toEqual([
      { method: 'tarjeta', label: 'Tarjeta', total: 1392, count: 1 },
      { method: 'efectivo', label: 'Efectivo', total: 1000, count: 2 }
    ]);
  });

  it('desglosa gastos por categoría', () => {
    const by = breakdownExpensesByCategory(expenses);
    expect(by).toEqual([
      { category: 'Renta', total: 6000, count: 1 },
      { category: 'Insumos', total: 1500, count: 1 }
    ]);
  });

  it('lista solo las facturas pendientes con su restante', () => {
    const list = pendingBills(bills, payments);
    expect(list).toHaveLength(1);
    expect(list[0].bill.id).toBe('b2');
    expect(list[0].paid).toBe(800);
    expect(list[0].remaining).toBe(1000);
  });

  it('con datos vacíos no divide entre cero', () => {
    const s = computeFinanceSummary({ receipts: [], expenses: [], payments: [], bills: [] });
    expect(s.ingresos).toBe(0);
    expect(s.utilidad).toBe(0);
    expect(s.margenUtilidad).toBe(0);
    expect(s.ticketPromedio).toBe(0);
    expect(monthlyPnL({ receipts: [], expenses: [], payments: [], bills: [] })).toEqual([]);
  });

  it('etiqueta los meses en español de México', () => {
    expect(formatMonthLabel('2026-12')).toContain('dic');
    expect(formatMonthLabel('2026-11')).toContain('nov');
  });
});
