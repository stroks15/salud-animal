import React, { useMemo, useState } from 'react';
import { BillReceipt, ExpenseRecord, SupplierBill, SupplierPayment } from '../../domain/types';
import {
  computeFinanceSummary,
  monthlyPnL,
  breakdownByPaymentMethod,
  breakdownExpensesByCategory,
  pendingBills,
  formatMonthLabel
} from '../../domain/services/financeService';
import { formatMXN, formatDateMX } from '../../config/clinic';
import { exportToCsv, type CsvColumn } from '../../utils/csvExport';

interface FinanceViewProps {
  receipts: BillReceipt[];
  expenses: ExpenseRecord[];
  payments: SupplierPayment[];
  bills: SupplierBill[];
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  receipts,
  expenses,
  payments,
  bills
}) => {
  const availableMonths = useMemo(() => {
    const keys = new Set<string>();
    const add = (d?: string) => {
      if (d && d.length >= 7) keys.add(d.substring(0, 7));
    };
    receipts.forEach((r) => add(r.date));
    expenses.forEach((e) => add(e.date));
    payments.forEach((p) => add(p.date));
    return [...keys].sort().reverse();
  }, [receipts, expenses, payments]);

  const [selectedMonth, setSelectedMonth] = useState<string>('todos');
  const monthKey = selectedMonth === 'todos' ? undefined : selectedMonth;

  const summary = useMemo(
    () => computeFinanceSummary({ receipts, expenses, payments, bills, monthKey }),
    [receipts, expenses, payments, bills, monthKey]
  );
  const pnl = useMemo(
    () => monthlyPnL({ receipts, expenses, payments, bills }),
    [receipts, expenses, payments, bills]
  );
  const byMethod = useMemo(
    () =>
      breakdownByPaymentMethod(
        monthKey ? receipts.filter((r) => r.date.substring(0, 7) === monthKey) : receipts
      ),
    [receipts, monthKey]
  );
  const byCategory = useMemo(
    () =>
      breakdownExpensesByCategory(
        monthKey ? expenses.filter((e) => e.date.substring(0, 7) === monthKey) : expenses
      ),
    [expenses, monthKey]
  );
  const pending = useMemo(() => pendingBills(bills, payments), [bills, payments]);

  const hasData = receipts.length + expenses.length + payments.length + bills.length > 0;
  const utilidadPositiva = summary.utilidad >= 0;

  // Exportación a Excel (CSV) de los movimientos del periodo seleccionado:
  // cobros como ingresos, gastos y pagos a proveedores como egresos.
  // Los montos van como números (sin símbolo) para poder sumarlos en Excel.
  const handleExportFinanceCsv = () => {
    interface FilaMovimiento {
      fecha: string;
      tipo: string;
      concepto: string;
      detalle: string;
      ingreso: number | '';
      egreso: number | '';
    }
    const enMes = (d: string) => !monthKey || d.substring(0, 7) === monthKey;
    const filas: FilaMovimiento[] = [
      ...receipts.filter((r) => enMes(r.date)).map((r) => ({
        fecha: formatDateMX(r.date),
        tipo: 'Cobro (ingreso)',
        concepto: r.patientName || r.ownerName || r.clientName || 'Cobro',
        detalle: `${r.receiptNumber}${r.paymentMethod ? ` · ${r.paymentMethod}` : ''}`,
        ingreso: r.total,
        egreso: '' as const,
      })),
      ...expenses.filter((e) => enMes(e.date)).map((e) => ({
        fecha: formatDateMX(e.date),
        tipo: 'Gasto (egreso)',
        concepto: e.description,
        detalle: `${e.category}${e.allocation ? ` · ${e.allocation}` : ''}${e.paymentMethod ? ` · ${e.paymentMethod}` : ''}`,
        ingreso: '' as const,
        egreso: e.amount,
      })),
      ...payments.filter((p) => enMes(p.date)).map((p) => ({
        fecha: formatDateMX(p.date),
        tipo: 'Pago a proveedor (egreso)',
        concepto: p.supplierName,
        detalle: `Factura ${p.billInvoiceNumber}${p.paymentMethod ? ` · ${p.paymentMethod}` : ''}`,
        ingreso: '' as const,
        egreso: p.amount,
      })),
    ];
    const columnas: CsvColumn<FilaMovimiento>[] = [
      { header: 'Fecha', value: (r) => r.fecha },
      { header: 'Tipo', value: (r) => r.tipo },
      { header: 'Concepto', value: (r) => r.concepto },
      { header: 'Detalle', value: (r) => r.detalle },
      { header: 'Ingreso (MXN)', value: (r) => r.ingreso },
      { header: 'Egreso (MXN)', value: (r) => r.egreso },
    ];
    exportToCsv('finanzas-movimientos', columnas, filas);
  };

  const kpi = (label: string, value: string, sub: string, accent: string) => (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 flex flex-col gap-1">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      <span className={`text-2xl font-bold ${accent}`}>{value}</span>
      <span className="text-xs text-slate-500">{sub}</span>
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto flex flex-col gap-4 pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Finanzas</h1>
          <p className="text-sm text-slate-500">
            Ganancias, pagos y pérdidas de la clínica. Los cobros son ingresos; los gastos
            y los pagos a proveedores son egresos.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportFinanceCsv}
            className="bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl py-2.5 px-3 text-sm font-semibold outline-none cursor-pointer flex items-center gap-1.5"
            title="Descargar los movimientos del periodo en CSV para abrir en Excel"
          >
            <span className="material-symbols-outlined text-[18px]">download</span>
            Exportar a Excel (CSV)
          </button>
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="bg-white border border-slate-300 rounded-xl py-2.5 px-3 text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-[#2563EB] cursor-pointer"
            aria-label="Filtrar por mes"
          >
            <option value="todos">Todos los meses</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!hasData && (
        <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-2xl p-4 text-sm">
          Aún no hay movimientos. Registra un cobro en <strong>Cobros</strong>, un gasto o una
          factura en <strong>Proveedores</strong> y aquí verás la ganancia o pérdida.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpi('Ingresos (cobros)', formatMXN(summary.ingresos), `${summary.cobrosCount} cobros · ticket promedio ${formatMXN(summary.ticketPromedio)}`, 'text-emerald-700')}
        {kpi('Egresos', formatMXN(summary.egresos), `Gastos ${formatMXN(summary.gastosDirectos)} · Proveedores ${formatMXN(summary.pagosProveedores)}`, 'text-red-700')}
        {kpi(
          utilidadPositiva ? 'Utilidad neta' : 'Pérdida neta',
          formatMXN(summary.utilidad),
          `Margen ${summary.margenUtilidad.toFixed(1)}% sobre ingresos`,
          utilidadPositiva ? 'text-emerald-700' : 'text-red-700'
        )}
        {kpi('Por pagar a proveedores', formatMXN(summary.porPagar), `Ya pagado ${formatMXN(summary.pagadoProveedores)}`, 'text-amber-700')}
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
        <h2 className="text-base font-bold text-slate-900 mb-1">Pérdidas y ganancias por mes</h2>
        <p className="text-xs text-slate-500 mb-3">Ingresos menos egresos de cada mes.</p>
        {pnl.length === 0 ? (
          <p className="text-sm text-slate-500">Sin movimientos mensuales todavía.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-2 font-semibold">Mes</th>
                  <th className="py-2 pr-2 font-semibold text-right">Ingresos</th>
                  <th className="py-2 pr-2 font-semibold text-right">Egresos</th>
                  <th className="py-2 pr-2 font-semibold text-right">Utilidad</th>
                  <th className="py-2 font-semibold text-right">Margen</th>
                </tr>
              </thead>
              <tbody>
                {pnl.map((row) => (
                  <tr key={row.monthKey} className="border-b last:border-0">
                    <td className="py-2 pr-2 font-semibold text-slate-900 capitalize">{row.label}</td>
                    <td className="py-2 pr-2 text-right text-emerald-700">{formatMXN(row.ingresos)}</td>
                    <td className="py-2 pr-2 text-right text-red-700">{formatMXN(row.egresos)}</td>
                    <td className={`py-2 pr-2 text-right font-bold ${row.utilidad >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {formatMXN(row.utilidad)}
                    </td>
                    <td className="py-2 text-right text-slate-600">{row.margenUtilidad.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
          <h2 className="text-base font-bold text-slate-900 mb-3">Cobros por método de pago</h2>
          {byMethod.length === 0 ? (
            <p className="text-sm text-slate-500">Sin cobros en el periodo.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {byMethod.map((m) => (
                <li key={m.method} className="flex items-center justify-between text-sm">
                  <span className="text-slate-700">
                    {m.method === 'terminal-mercado-pago' ? 'Terminal Mercado Pago' : m.label} <span className="text-slate-400">· {m.count} cobros</span>
                  </span>
                  <span className="font-bold text-slate-900">{formatMXN(m.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
          <h2 className="text-base font-bold text-slate-900 mb-3">Gastos por categoría</h2>
          {byCategory.length === 0 ? (
            <p className="text-sm text-slate-500">Sin gastos en el periodo.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {byCategory.map((c) => (
                <li key={c.category} className="flex items-center justify-between text-sm">
                  <span className="text-slate-700">
                    {c.category} <span className="text-slate-400">· {c.count} gastos</span>
                  </span>
                  <span className="font-bold text-slate-900">{formatMXN(c.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
        <h2 className="text-base font-bold text-slate-900 mb-1">Cuentas por pagar</h2>
        <p className="text-xs text-slate-500 mb-3">Facturas de proveedores que aún no están liquidadas.</p>
        {pending.length === 0 ? (
          <p className="text-sm text-slate-500">No hay cuentas pendientes. Todo al corriente.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-2 font-semibold">Proveedor</th>
                  <th className="py-2 pr-2 font-semibold">Factura</th>
                  <th className="py-2 pr-2 font-semibold">Fecha</th>
                  <th className="py-2 pr-2 font-semibold text-right">Total</th>
                  <th className="py-2 pr-2 font-semibold text-right">Pagado</th>
                  <th className="py-2 font-semibold text-right">Restante</th>
                </tr>
              </thead>
              <tbody>
                {pending.map(({ bill, paid, remaining }) => (
                  <tr key={bill.id} className="border-b last:border-0">
                    <td className="py-2 pr-2 font-semibold text-slate-900">{bill.supplierName}</td>
                    <td className="py-2 pr-2 text-slate-600">{bill.invoiceNumber}</td>
                    <td className="py-2 pr-2 text-slate-600">{formatDateMX(bill.date)}</td>
                    <td className="py-2 pr-2 text-right">{formatMXN(bill.amount)}</td>
                    <td className="py-2 pr-2 text-right text-emerald-700">{formatMXN(paid)}</td>
                    <td className="py-2 text-right font-bold text-amber-700">{formatMXN(remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
