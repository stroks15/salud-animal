// ============================================================================
// POS y control antifraude — persistencia en Supabase (proyecto "nextli").
// Tablas salud_animal_pos_* de docs/migracion-0005-pos-antifraude-react.sql.
//
// Patrón heredado de supabaseService.ts: cada función devuelve
// { success, error? } y NUNCA lanza; la UI sigue en modo local si la
// base no está configurada o la migración 0005 no está aplicada (aviso
// visible en CajaView). Nada de esto toca las tablas salud_animal_*
// existentes, salvo actualizarConsultaClinicaReciente, que escribe los
// campos nuevos (sintomas, recomendaciones, proxima_cita_id) de la
// migración 0005 sobre la consulta recién guardada.
//
// RLS: mientras la app entre con la anon key sin sesión de Supabase Auth,
// las políticas de la migración 0005 rechazan las escrituras y estas
// funciones devuelven success:false (modo local). Con sesión de Supabase
// Auth (PR #3), las escrituras pasan por las políticas y las RPC.
// ============================================================================

import { supabase, isSupabaseConfigured } from '../supabaseClient';
import type {
  PosCargo,
  PosConcepto,
  PosCuenta,
  PosCorteCaja,
  PosDescuento,
  PosMedicamento,
  PosPago,
  PosPerfilTrabajador,
  PosRegistroBorrado,
  PosRetiro,
  PosTurnoCaja
} from '../posTypes';

export interface PosSyncResult {
  success: boolean;
  error?: string;
  id?: string;
}

function noConfigurado(): PosSyncResult {
  return {
    success: false,
    error: 'Supabase no está configurado o la migración 0005 no está aplicada.'
  };
}

async function insertar(
  tabla: string,
  fila: Record<string, unknown>
): Promise<PosSyncResult> {
  if (!isSupabaseConfigured) return noConfigurado();
  try {
    const { error } = await supabase.from(tabla).insert(fila);
    if (error) return { success: false, error: error.message };
    return { success: true, id: String((fila as { id?: unknown }).id || '') };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Error desconocido' };
  }
}

// ---------------------------------------------------------------------------
// Catálogo de conceptos y vademécum
// ---------------------------------------------------------------------------

export async function obtenerConceptosPos(): Promise<PosConcepto[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_conceptos')
      .select('*')
      .eq('activo', true)
      .order('nombre');
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      codigo: String(r.codigo || ''),
      nombre: String(r.nombre || ''),
      categoria: (r.categoria as PosConcepto['categoria']) || 'otro',
      precioMxn: Number(r.precio_mxn || 0),
      requiereReceta: Boolean(r.requiere_receta),
      servicioId: r.servicio_id ? String(r.servicio_id) : undefined,
      productoId: r.producto_id ? String(r.producto_id) : undefined,
      activo: Boolean(r.activo)
    }));
  } catch {
    return [];
  }
}

export async function obtenerMedicamentosPos(): Promise<PosMedicamento[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_medicamentos')
      .select('*')
      .eq('activo', true)
      .order('principio_activo');
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      conceptoId: r.concepto_id ? String(r.concepto_id) : undefined,
      nombreComercial: r.nombre_comercial ? String(r.nombre_comercial) : undefined,
      principioActivo: String(r.principio_activo || ''),
      presentacion: r.presentacion ? String(r.presentacion) : undefined,
      concentracion: r.concentracion ? String(r.concentracion) : undefined,
      dosisHabitual: r.dosis_habitual ? String(r.dosis_habitual) : undefined,
      via: r.via ? String(r.via) : undefined,
      requiereReceta: Boolean(r.requiere_receta),
      activo: Boolean(r.activo)
    }));
  } catch {
    return [];
  }
}

export async function obtenerPerfilesTrabajadorPos(): Promise<PosPerfilTrabajador[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_perfiles_trabajador')
      .select('*')
      .eq('activo', true)
      .order('nombre_mostrar');
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      userKey: String(r.user_key),
      nombreMostrar: String(r.nombre_mostrar || ''),
      cedulaProfesional: r.cedula_profesional ? String(r.cedula_profesional) : undefined,
      titulo: String(r.titulo || 'MVZ.'),
      activo: Boolean(r.activo)
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Cuentas, cargos, pagos y descuentos
// ---------------------------------------------------------------------------

export async function insertarCuentaPos(cuenta: PosCuenta): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_cuentas', {
    id: cuenta.id,
    folio: cuenta.folio,
    patient_id: cuenta.patientId || null,
    consulta_id: cuenta.consultaId || null,
    trabajador: cuenta.trabajador,
    estado: cuenta.estado,
    total_esperado: cuenta.totalEsperado,
    total_cobrado: cuenta.totalCobrado
  });
}

export async function insertarCargoPos(cargo: PosCargo): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_cargos_cuenta', {
    id: cargo.id,
    cuenta_id: cargo.cuentaId,
    concepto_id: cargo.conceptoId || null,
    descripcion: cargo.descripcion,
    cantidad: cargo.cantidad,
    precio_unitario: cargo.precioUnitario,
    subtotal: cargo.subtotal,
    origen: cargo.origen,
    creado_por: cargo.creadoPor
  });
}

export async function insertarPagoPos(pago: PosPago): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_pagos_cuenta', {
    id: pago.id,
    cuenta_id: pago.cuentaId,
    turno_caja_id: pago.turnoCajaId || null,
    metodo: pago.metodo,
    monto: pago.monto,
    ultimos_4: pago.ultimos4 || null,
    referencia: pago.referencia || null,
    creado_por: pago.creadoPor
  });
}

export async function insertarDescuentoPos(descuento: PosDescuento): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_descuentos_cuenta', {
    id: descuento.id,
    cuenta_id: descuento.cuentaId,
    tipo: descuento.tipo,
    monto: descuento.monto,
    motivo: descuento.motivo,
    aplicado_por: descuento.aplicadoPor
  });
}

export async function obtenerCuentasPos(): Promise<PosCuenta[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('salud_animal_vw_pos_cuentas')
      .select('*')
      .order('createdAt', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      folio: String(r.folio || ''),
      patientId: r.patientId ? String(r.patientId) : undefined,
      patientName: r.patientName ? String(r.patientName) : undefined,
      ownerName: r.ownerName ? String(r.ownerName) : undefined,
      consultaId: r.consultaId ? String(r.consultaId) : undefined,
      trabajador: String(r.trabajador || ''),
      estado: (r.estado as PosCuenta['estado']) || 'abierta',
      totalEsperado: Number(r.totalEsperado || 0),
      totalCobrado: Number(r.totalCobrado || 0),
      motivoCancelacion: r.motivoCancelacion ? String(r.motivoCancelacion) : undefined,
      cargos: [],
      pagos: [],
      descuentos: [],
      movimientos: [],
      createdAt: String(r.createdAt || ''),
      cerradaEn: r.cerradaEn ? String(r.cerradaEn) : undefined
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Turnos de caja, cortes, retiros y registros de borrado
// ---------------------------------------------------------------------------

export async function insertarTurnoCajaPos(turno: PosTurnoCaja): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_turnos_caja', {
    id: turno.id,
    usuario: turno.usuario,
    nombre_turno: turno.nombreTurno,
    fondo_inicial: turno.fondoInicial,
    estado: turno.estado
  });
}

export async function obtenerTurnoAbiertoPos(): Promise<PosTurnoCaja | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_turnos_caja')
      .select('*')
      .eq('estado', 'abierto')
      .order('abierto_en', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    const r = data[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      usuario: String(r.usuario || ''),
      nombreTurno: String(r.nombre_turno || 'Turno'),
      fondoInicial: Number(r.fondo_inicial || 0),
      estado: 'abierto',
      abiertoEn: String(r.abierto_en || '')
    };
  } catch {
    return null;
  }
}

export async function insertarCorteCajaPos(corte: PosCorteCaja): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_cortes_caja', {
    id: corte.id,
    turno_caja_id: corte.turnoCajaId,
    contado_efectivo: corte.contadoEfectivo,
    esperado_efectivo: corte.esperadoEfectivo,
    esperado_terminal: corte.esperadoTerminal,
    esperado_transferencia: corte.esperadoTransferencia,
    diferencia: corte.diferencia,
    cerrado_por: corte.cerradoPor
  });
}

export async function cerrarTurnoCajaPos(turnoId: string): Promise<PosSyncResult> {
  if (!isSupabaseConfigured) return noConfigurado();
  try {
    const { error } = await supabase
      .from('salud_animal_pos_turnos_caja')
      .update({ estado: 'cerrado', cerrado_en: new Date().toISOString() })
      .eq('id', turnoId);
    if (error) return { success: false, error: error.message };
    return { success: true, id: turnoId };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Error desconocido' };
  }
}

export async function insertarRetiroPos(retiro: PosRetiro): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_retiros_caja', {
    id: retiro.id,
    turno_caja_id: retiro.turnoCajaId,
    monto: retiro.monto,
    motivo: retiro.motivo,
    retirado_por: retiro.retiradoPor,
    confirmado_por: retiro.confirmadoPor
  });
}

export async function insertarRegistroBorradoPos(
  registro: PosRegistroBorrado
): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_registros_borrado', {
    id: registro.id,
    cuenta_id: registro.cuentaId || null,
    usuario: registro.usuario,
    inicio_en: registro.inicioEn,
    cierre_en: registro.cierreEn,
    dispositivo: registro.dispositivo || null,
    monto_total_esperado: registro.montoTotalEsperado,
    snapshot: registro.snapshot
  });
}

// ---------------------------------------------------------------------------
// Reporte de trabajadores (solo admin): registros de borrado y cortes
// ---------------------------------------------------------------------------

export async function obtenerRegistrosBorradoPos(): Promise<PosRegistroBorrado[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_registros_borrado')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      cuentaId: r.cuenta_id ? String(r.cuenta_id) : undefined,
      usuario: String(r.usuario || ''),
      inicioEn: String(r.inicio_en || ''),
      cierreEn: String(r.cierre_en || ''),
      dispositivo: r.dispositivo ? String(r.dispositivo) : undefined,
      montoTotalEsperado: Number(r.monto_total_esperado || 0),
      snapshot: (r.snapshot as PosRegistroBorrado['snapshot']) || {
        trabajador: String(r.usuario || ''),
        cargos: [],
        pagos: [],
        descuentos: [],
        montoTotalEsperado: Number(r.monto_total_esperado || 0),
        montoTotalCobrado: 0
      },
      createdAt: String(r.created_at || '')
    }));
  } catch {
    return [];
  }
}

export async function obtenerCortesPos(): Promise<PosCorteCaja[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('salud_animal_pos_cortes_caja')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      turnoCajaId: String(r.turno_caja_id || ''),
      contadoEfectivo: Number(r.contado_efectivo || 0),
      esperadoEfectivo: Number(r.esperado_efectivo || 0),
      esperadoTerminal: Number(r.esperado_terminal || 0),
      esperadoTransferencia: Number(r.esperado_transferencia || 0),
      diferencia: Number(r.diferencia || 0),
      cerradoPor: String(r.cerrado_por || ''),
      createdAt: String(r.created_at || '')
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Consulta clínica: campos estructurados nuevos (migración 0005 §9)
// ---------------------------------------------------------------------------

export interface CamposConsultaPos {
  sintomas?: string;
  recomendaciones?: string;
  proximaCitaId?: string;
}

/**
 * Escribe los campos estructurados sobre la consulta más reciente del
 * paciente. Mecanismo de transición: App.tsx todavía genera el id de la
 * nota en su propio handler, así que la consulta se localiza por
 * paciente + fecha más reciente. Reintenta porque el insert de App es
 * asíncrono y puede no haber llegado aún. El arreglo limpio (pasar los
 * campos por onSaveConsultation) está documentado en
 * docs/POS-ANTIFRAUDE-REACT.md como seguimiento.
 */
export async function actualizarConsultaClinicaReciente(
  patientId: string,
  campos: CamposConsultaPos,
  intentos = 4,
  esperaMs = 600
): Promise<PosSyncResult> {
  if (!isSupabaseConfigured) return noConfigurado();
  let ultimoError = '';
  for (let intento = 0; intento < intentos; intento++) {
    try {
      const { data, error } = await supabase
        .from('salud_animal_consultas_clinicas')
        .select('id')
        .eq('patient_id', patientId)
        .order('date', { ascending: false })
        .limit(1);
      if (error) {
        ultimoError = error.message;
      } else if (data && data.length > 0) {
        const noteId = String((data[0] as Record<string, unknown>).id);
        const { error: updError } = await supabase
          .from('salud_animal_consultas_clinicas')
          .update({
            sintomas: campos.sintomas || null,
            recomendaciones: campos.recomendaciones || null,
            proxima_cita_id: campos.proximaCitaId || null
          })
          .eq('id', noteId);
        if (updError) return { success: false, error: updError.message };
        return { success: true, id: noteId };
      }
    } catch (err) {
      ultimoError = err instanceof Error ? err.message : 'Error desconocido';
    }
    if (intento < intentos - 1) {
      await new Promise((resolve) => setTimeout(resolve, esperaMs));
    }
  }
  return { success: false, error: ultimoError || 'No se encontró la consulta recién guardada.' };
}
