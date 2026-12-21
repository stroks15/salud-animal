import type { BillReceipt, ExpenseRecord, MedicalAppointment, Patient, Product, VaccineDosis } from '../types';
import { evaluatePatientVaccineSchedule } from './vaccineScheduleService';

export interface ResumenTableroDiario {
  fecha: string;
  citasHoy: MedicalAppointment[];
  citasSinConfirmar: number;
  proximaCita: MedicalAppointment | null;
  vacunasVencidas: number;
  vacunasProximas: number;
  pacientesVacunasPendientes: number;
  stockBajo: Product[];
  sinStock: Product[];
  ingresosHoy: number;
  gastosHoy: number;
  balanceHoy: number;
  pacientesCirugia: Patient[];
}

export function resumirTableroDiario(input: {
  fecha: string;
  citas: MedicalAppointment[];
  pacientes: Patient[];
  dosis: VaccineDosis[];
  productos: Product[];
  recibos: BillReceipt[];
  gastos: ExpenseRecord[];
}): ResumenTableroDiario {
  const citasHoy = input.citas
    .filter((c) => c.date === input.fecha && c.status !== 'cancelled')
    .sort((a, b) => a.time.localeCompare(b.time));
  let vacunasVencidas = 0;
  let vacunasProximas = 0;
  let pacientesVacunasPendientes = 0;
  for (const paciente of input.pacientes.filter((p) => p.status === 'active')) {
    const evaluacion = evaluatePatientVaccineSchedule(paciente, input.dosis, input.fecha);
    vacunasVencidas += evaluacion.vencidos + evaluacion.faltantes;
    vacunasProximas += evaluacion.proximos;
    if (evaluacion.vencidos + evaluacion.faltantes + evaluacion.proximos > 0) pacientesVacunasPendientes += 1;
  }
  const ingresosHoy = input.recibos
    .filter((r) => r.date.slice(0, 10) === input.fecha)
    .reduce((suma, r) => suma + (r.totalAmount || r.total || 0), 0);
  const gastosHoy = input.gastos
    .filter((g) => g.date.slice(0, 10) === input.fecha)
    .reduce((suma, g) => suma + g.amount, 0);
  return {
    fecha: input.fecha,
    citasHoy,
    citasSinConfirmar: citasHoy.filter((c) => c.status === 'pending').length,
    proximaCita: citasHoy.find((c) => c.status !== 'completed') || null,
    vacunasVencidas,
    vacunasProximas,
    pacientesVacunasPendientes,
    stockBajo: input.productos.filter((p) => p.currentStock > 0 && p.currentStock <= p.minStock),
    sinStock: input.productos.filter((p) => p.currentStock <= 0),
    ingresosHoy,
    gastosHoy,
    balanceHoy: ingresosHoy - gastosHoy,
    pacientesCirugia: input.pacientes.filter((p) => p.surgeryStatus && p.surgeryStatus !== 'alta'),
  };
}
