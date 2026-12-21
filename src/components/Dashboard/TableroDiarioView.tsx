import React, { useEffect, useMemo, useState } from 'react';
import type { BillReceipt, ExpenseRecord, MedicalAppointment, Patient, Product, VaccineDosis } from '../../domain/types';
import type { PosCuenta } from '../../domain/posTypes';
import { resumirTableroDiario } from '../../domain/services/tableroDiarioService';
import { obtenerCuentasAbiertasPos } from '../../domain/services/posSupabase';
import { estadoCaducidad } from '../../domain/services/herramientasClinicas';
import { Modulos0010Panel } from './Modulos0010Panel';
import type { ActiveModule } from '../Navigation/Sidebar';

interface Props {
  patients: Patient[];
  medicalAppointments: MedicalAppointment[];
  vaccineDoses: VaccineDosis[];
  products: Product[];
  receipts: BillReceipt[];
  expenses: ExpenseRecord[];
  internalAlertsCount: number;
  onNavigate: (module: ActiveModule) => void;
}

const dinero = (valor: number) => valor.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

export const TableroDiarioView: React.FC<Props> = (props) => {
  const [cuentas, setCuentas] = useState<PosCuenta[]>([]);
  const [cuentasError, setCuentasError] = useState(false);
  useEffect(() => {
    let activo = true;
    obtenerCuentasAbiertasPos()
      .then((data) => { if (activo) setCuentas(data); })
      .catch(() => { if (activo) setCuentasError(true); });
    return () => { activo = false; };
  }, []);
  const fecha = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  const resumen = useMemo(() => resumirTableroDiario({
    fecha,
    citas: props.medicalAppointments,
    pacientes: props.patients,
    dosis: props.vaccineDoses,
    productos: props.products,
    recibos: props.receipts,
    gastos: props.expenses,
  }), [fecha, props]);
  const caducidad = props.products.map((p) => estadoCaducidad(p.expiryDate, fecha));
  const vencidos = caducidad.filter((e) => e === 'vencido').length;
  const porVencer = caducidad.filter((e) => e === 'por_vencer').length;
  const conDatoCaducidad = caducidad.filter((e) => e !== 'sin_dato').length;
  const adeudo = cuentas.reduce((suma, cuenta) => suma + Math.max(0, cuenta.totalEsperado - cuenta.totalCobrado), 0);
  const tarjetas = [
    { titulo: 'Citas de hoy', valor: String(resumen.citasHoy.length), detalle: resumen.proximaCita ? `Próxima ${resumen.proximaCita.time} · ${resumen.citasSinConfirmar} sin confirmar` : 'Sin citas pendientes', modulo: 'clinica' as ActiveModule, alerta: resumen.citasSinConfirmar > 0 },
    { titulo: 'Vacunas por atender', valor: String(resumen.vacunasVencidas + resumen.vacunasProximas), detalle: `${resumen.vacunasVencidas} vencidas/faltantes · ${resumen.vacunasProximas} próximas`, modulo: 'pacientes' as ActiveModule, alerta: resumen.vacunasVencidas > 0 },
    { titulo: 'Inventario en alerta', valor: String(resumen.stockBajo.length + resumen.sinStock.length), detalle: `${resumen.sinStock.length} sin stock · ${resumen.stockBajo.length} en stock bajo`, modulo: 'inventario' as ActiveModule, alerta: resumen.sinStock.length > 0 },
    { titulo: 'Caducidad de inventario', valor: conDatoCaducidad ? String(vencidos + porVencer) : '—', detalle: conDatoCaducidad ? `${vencidos} vencidos · ${porVencer} por vencer en 30 días` : 'Sin fechas de caducidad capturadas; lotes/FEFO en migración 0010 propuesta', modulo: 'inventario' as ActiveModule, alerta: vencidos > 0 },
    { titulo: 'Cuentas abiertas', valor: cuentasError ? '—' : String(cuentas.length), detalle: cuentasError ? 'No se pudieron leer de Caja' : `Adeudo ${dinero(adeudo)}`, modulo: 'cobros' as ActiveModule, alerta: adeudo > 0 },
    { titulo: 'Balance de hoy', valor: dinero(resumen.balanceHoy), detalle: `Ingresos ${dinero(resumen.ingresosHoy)} · Gastos ${dinero(resumen.gastosHoy)}`, modulo: 'finanzas' as ActiveModule, alerta: resumen.balanceHoy < 0 },
    { titulo: 'Alertas internas', valor: String(props.internalAlertsCount), detalle: resumen.pacientesCirugia.length ? `${resumen.pacientesCirugia.length} paciente(s) en cirugía/recuperación` : 'Sin pacientes en cirugía', modulo: 'clinica' as ActiveModule, alerta: props.internalAlertsCount > 0 },
  ];
  return (
    <section className="h-full overflow-y-auto pr-1" aria-label="Tablero diario operativo">
      <header className="mb-4">
        <h1 className="text-2xl font-bold">Tablero de hoy</h1>
        <p className="text-sm opacity-70">Resumen operativo de la clínica en un vistazo. Toca una tarjeta para ir al módulo.</p>
      </header>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tarjetas.map((tarjeta) => (
          <button key={tarjeta.titulo} type="button" onClick={() => props.onNavigate(tarjeta.modulo)} className="min-h-[112px] rounded-2xl border border-outline-variant bg-surface-container-lowest p-4 text-left shadow-sm transition hover:shadow-md dark:bg-slate-900">
            <span className="text-sm font-semibold opacity-70">{tarjeta.titulo}</span>
            <strong className={`mt-1 block text-3xl ${tarjeta.alerta ? 'text-amber-600' : 'text-emerald-600'}`}>{tarjeta.valor}</strong>
            <span className="mt-1 block text-sm opacity-80">{tarjeta.detalle}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 rounded-2xl border border-outline-variant bg-surface-container-lowest p-4 dark:bg-slate-900">
        <h2 className="font-bold">Agenda de hoy</h2>
        {resumen.citasHoy.length === 0 ? <p className="mt-2 text-sm opacity-70">No hay citas médicas para hoy.</p> : (
          <ul className="mt-2 divide-y divide-outline-variant">
            {resumen.citasHoy.map((cita) => (
              <li key={cita.id} className="flex flex-wrap gap-x-3 py-2 text-sm">
                <strong>{cita.time}</strong><span>{cita.petNameSnapshot || cita.patientName}</span><span className="opacity-70">{cita.reason}</span>
                <span className="ml-auto opacity-70">{cita.status === 'pending' ? 'Sin confirmar' : cita.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Modulos0010Panel />
      <p className="mt-3 text-xs opacity-60">Caducidad por lote, hospitalización con medicación programada, laboratorio estructurado y CFDI requieren modelo nuevo; quedan como propuesta separada, no se simulan aquí.</p>
    </section>
  );
};
