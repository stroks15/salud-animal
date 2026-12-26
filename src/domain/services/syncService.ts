export const TABLAS_SINCRONIZACION = [
  'salud_animal_tutores', 'salud_animal_pacientes', 'salud_animal_consultas_clinicas',
  'salud_animal_turnos_clinica', 'salud_animal_turnos_peluqueria',
  'salud_animal_recibos', 'salud_animal_detalle_recibos', 'salud_animal_productos',
  'salud_animal_catalogo_servicios', 'salud_animal_vacunas_catalogo',
  'salud_animal_dosis_vacunas', 'salud_animal_facturas_proveedores',
  'salud_animal_gastos', 'salud_animal_pagos_proveedores',
  'salud_animal_presupuestos_proveedores', 'salud_animal_alertas_internas',
  'salud_animal_pos_conceptos', 'salud_animal_pos_cuentas',
  'salud_animal_pos_cargos_cuenta', 'salud_animal_pos_pagos_cuenta',
  'salud_animal_pos_turnos_caja', 'salud_animal_pos_cortes_caja',
  'salud_animal_lotes_inventario','salud_animal_internamientos','salud_animal_ordenes_medicacion','salud_animal_aplicaciones_medicacion','salud_animal_laboratorio_ordenes','salud_animal_laboratorio_resultados','salud_animal_devoluciones','salud_animal_devoluciones_detalle','salud_animal_auditoria_clinica','salud_animal_movimientos_dispositivo','salud_animal_sesiones_dispositivos','salud_animal_pos_descuentos_cuenta','salud_animal_pos_movimientos_cuenta','salud_animal_pos_retiros_caja','salud_animal_pos_cambios_turno','salud_animal_pos_registros_borrado','salud_animal_pos_auditoria_eventos',
] as const;

const PREFIJOS_LOCALES = ['app-', 'note-', 'patient-', 'bill-', 'groom-', 'vac-', 'prod-', 'srv-', 'exp-', 'pay-', 'quote-'];

/** Conserva registros locales aún no adoptados por Supabase al refrescar. */
export function fusionarConPendientesLocales<T extends { id: string }>(remotos: T[], actuales: T[]): T[] {
  const ids = new Set(remotos.map((r) => r.id));
  const pendientes = actuales.filter((a) => !ids.has(a.id) && PREFIJOS_LOCALES.some((p) => a.id.startsWith(p)));
  return [...remotos, ...pendientes];
}

export function hayFormularioEnEdicion(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  const el = doc?.activeElement as HTMLElement | null | undefined;
  if (!el) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || Boolean(el.isContentEditable);
}

export type EstadoSincronizacion = 'en-linea' | 'sincronizando' | 'sin-conexion' | 'error';
