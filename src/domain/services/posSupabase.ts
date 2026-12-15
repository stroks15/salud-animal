// ============================================================================
// POS y control antifraude — persistencia en Supabase (proyecto "nextli").
// Tablas salud_animal_pos_* de docs/migracion-0005-pos-antifraude-react.sql.
//
// Patrón heredado de supabaseService.ts: cada función devuelve
// { success, error? } y NUNCA lanza; la UI sigue en modo local si la
// base no está configurada o la migración 0005 no está aplicada (aviso
// visible en CajaView). Nada de esto toca las tablas salud_animal_*
// existentes, salvo actualizarConsultaClinicaReciente, que escribe los
// campos nuevos (sintomas, recomendaciones, proxima_cita_id y los tres
// veterinario_*) de la migración 0005 sobre la consulta recién guardada.
//
// ESQUEMA REAL de nextli (volcado 2026-12-09): las tablas
// salud_animal_* preexistentes tienen PK uuid y columnas en español
// (paciente_id, fecha, nombre, precio...). Las tablas POS nuevas tienen
// PK varchar(50) con ids generados aquí ('pos-cuenta-...'), pero toda
// FK hacia una tabla preexistente (patient_id, consulta_id, recibo_id,
// servicio_id, producto_id, proxima_cita_id) es uuid: el frontend debe
// enviar el uuid real de la fila, nunca un id local tipo 'patient-...'
// o 'app-...'. Por eso cada escritura valida los uuid y, si el id es
// local, no intenta escribir: queda el modo local con su aviso.
//
// RLS: mientras la app entre con la anon key sin sesión de Supabase Auth,
// las políticas de la migración 0005 rechazan las escrituras POS. Para
// no intentarlas siquiera, estas funciones exigen sesión de Supabase
// Auth y devuelven success:false (modo local) si no la hay. Con sesión
// (PR #3), las escrituras pasan por las políticas y las RPC.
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
  /** Folio definitivo generado por la base (secuencia), si se leyó. */
  folio?: string;
}

function noConfigurado(): PosSyncResult {
  return {
    success: false,
    error: 'Supabase no está configurado o la migración 0005 no está aplicada.'
  };
}

function modoLocal(motivo: string): PosSyncResult {
  return { success: false, error: `Modo local: ${motivo}` };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ¿Es un uuid real de una fila de nextli (y no un id local)? */
export function esUuidValido(valor: string | undefined | null): boolean {
  return typeof valor === 'string' && UUID_RE.test(valor.trim());
}

/** uuid real o null: nunca se envía un id local a una FK uuid. */
function uuidONull(valor: string | undefined | null): string | null {
  return esUuidValido(valor) ? String(valor).trim() : null;
}

/**
 * Usuario de la sesión de Supabase Auth, o null si la app trabaja en
 * modo local (login demo/local sin sesión Auth). Sin sesión no se
 * intenta ninguna escritura POS: la RLS de la migración 0005 la
 * rechazaría y la UI ya muestra el aviso de modo local.
 */
async function usuarioConSesion(): Promise<{
  email?: string;
  userMetadata: Record<string, unknown>;
  appMetadata: Record<string, unknown>;
} | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data } = await supabase.auth.getSession();
    const user = data?.session?.user;
    if (!user) return null;
    return {
      email: user.email || undefined,
      userMetadata: (user.user_metadata || {}) as Record<string, unknown>,
      appMetadata: (user.app_metadata || {}) as Record<string, unknown>
    };
  } catch {
    return null;
  }
}

/** ¿Hay sesión de Supabase Auth? Sin sesión, el POS trabaja en modo
 *  local y no se intenta ninguna escritura (ver encabezado). */
export async function haySesionAuthPos(): Promise<boolean> {
  return (await usuarioConSesion()) !== null;
}

async function insertar(
  tabla: string,
  fila: Record<string, unknown>
): Promise<PosSyncResult> {
  if (!isSupabaseConfigured) return noConfigurado();
  if (!(await usuarioConSesion())) {
    return modoLocal('sin sesión de Supabase Auth no se escribe en la base de datos.');
  }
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return [];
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return [];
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return [];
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
  if (!isSupabaseConfigured) return noConfigurado();
  // patient_id/consulta_id/recibo_id son FK uuid a tablas reales: si el
  // paciente es local (modo demo, id tipo 'patient-...') la cuenta se
  // queda en modo local y no se intenta escribir con ese id.
  if (cuenta.patientId && !esUuidValido(cuenta.patientId)) {
    return modoLocal('el paciente no tiene uuid de Supabase; la cuenta quedó solo en esta sesión.');
  }
  if (!(await usuarioConSesion())) {
    return modoLocal('sin sesión de Supabase Auth no se escribe en la base de datos.');
  }
  try {
    // El folio NO se envía: lo genera la secuencia de la base
    // (salud_animal_pos_generar_folio_cuenta). El folio local de la UI
    // es provisional y puede repetirse entre sesiones; enviarlo
    // chocaría con el UNIQUE de pos_cuentas.folio.
    const { data, error } = await supabase
      .from('salud_animal_pos_cuentas')
      .insert({
        id: cuenta.id,
        patient_id: uuidONull(cuenta.patientId),
        consulta_id: uuidONull(cuenta.consultaId),
        recibo_id: uuidONull(cuenta.reciboId),
        trabajador: cuenta.trabajador,
        estado: cuenta.estado,
        total_esperado: cuenta.totalEsperado,
        total_cobrado: cuenta.totalCobrado
      })
      .select('id, folio')
      .single();
    if (error) return { success: false, error: error.message };
    return {
      success: true,
      id: String((data as Record<string, unknown>)?.id || cuenta.id),
      folio: (data as Record<string, unknown>)?.folio
        ? String((data as Record<string, unknown>).folio)
        : undefined
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Error desconocido' };
  }
}

/**
 * concepto_id es FK varchar(50) a salud_animal_pos_conceptos. La semilla
 * de la migración 0005 crea los conceptos como 'pos-concepto-<uuid del
 * servicio/producto>' (49 caracteres), así que un uuid crudo de
 * servicio/producto se traduce a ese id; un id local ('srv-1',
 * 'prod-...') no existe en la base y se guarda como null (el cargo
 * conserva descripción y precio).
 */
function normalizarConceptoId(conceptoId: string | undefined): string | null {
  if (!conceptoId) return null;
  if (conceptoId.startsWith('pos-concepto-')) return conceptoId;
  if (esUuidValido(conceptoId)) return `pos-concepto-${conceptoId.trim()}`;
  return null;
}

export async function insertarCargoPos(cargo: PosCargo): Promise<PosSyncResult> {
  return insertar('salud_animal_pos_cargos_cuenta', {
    id: cargo.id,
    cuenta_id: cargo.cuentaId,
    concepto_id: normalizarConceptoId(cargo.conceptoId),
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return [];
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return null;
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
  if (!(await usuarioConSesion())) {
    return modoLocal('sin sesión de Supabase Auth no se escribe en la base de datos.');
  }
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return [];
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
  if (!isSupabaseConfigured || !(await usuarioConSesion())) return [];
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
  /** uuid real de la cita en salud_animal_turnos_clinica (no 'app-...'). */
  proximaCitaId?: string;
  citaId?: string;
  /** user_key del veterinario, si la UI lo conoce; si no, se resuelve
   *  desde la sesión de Supabase Auth. */
  veterinarioUserKey?: string;
  /** Nombre capturado en la consulta; el perfil de trabajador manda si existe.
   *  La cédula no se captura aquí: sale solo del perfil (o queda null). */
  veterinarioNombre?: string;
}

/**
 * Resuelve los tres campos veterinario_* de la migración 0005 §9.
 * veterinario_user_key es FK text a
 * salud_animal_pos_perfiles_trabajador.user_key (el usuario/correo del
 * login React), así que solo se escribe si ese perfil EXISTE; si no
 * existe, queda null y la receta cae al perfil de referencia.
 * veterinario_nombre/veterinario_cedula son la foto fija al atender:
 * salen del perfil si hay, y si el perfil no tiene cédula queda null
 * (la receta usa entonces la cédula de referencia del PDF oficial).
 */
async function resolverVeterinarioConsulta(
  campos: CamposConsultaPos,
  sesion: NonNullable<Awaited<ReturnType<typeof usuarioConSesion>>>
): Promise<{
  veterinario_user_key: string | null;
  veterinario_nombre: string | null;
  veterinario_cedula: string | null;
}> {
  const candidatos = [
    campos.veterinarioUserKey,
    sesion.email,
    typeof sesion.userMetadata.username === 'string'
      ? sesion.userMetadata.username
      : undefined,
    typeof sesion.appMetadata.username === 'string'
      ? sesion.appMetadata.username
      : undefined
  ].filter((c): c is string => Boolean(c && c.trim()));

  let perfil: Record<string, unknown> | null = null;
  if (candidatos.length > 0) {
    try {
      const { data } = await supabase
        .from('salud_animal_pos_perfiles_trabajador')
        .select('user_key, nombre_mostrar, cedula_profesional')
        .in('user_key', candidatos)
        .limit(1);
      if (data && data.length > 0) {
        perfil = data[0] as Record<string, unknown>;
      }
    } catch {
      perfil = null;
    }
  }

  const nombreSesion =
    (typeof sesion.userMetadata.full_name === 'string' &&
      sesion.userMetadata.full_name) ||
    (typeof sesion.userMetadata.nombre === 'string' &&
      sesion.userMetadata.nombre) ||
    (typeof sesion.userMetadata.name === 'string' && sesion.userMetadata.name) ||
    undefined;

  return {
    veterinario_user_key: perfil ? String(perfil.user_key) : null,
    veterinario_nombre:
      (perfil?.nombre_mostrar ? String(perfil.nombre_mostrar) : undefined) ||
      campos.veterinarioNombre?.trim() ||
      nombreSesion ||
      null,
    // La cédula sale SOLO del perfil: si el perfil no tiene cédula (o
    // no hay perfil) queda null y la receta usa la de referencia.
    veterinario_cedula: perfil?.cedula_profesional
      ? String(perfil.cedula_profesional)
      : null
  };
}

/**
 * Escribe los campos estructurados sobre la consulta más reciente del
 * paciente. Mecanismo de transición: App.tsx todavía genera el id de la
 * nota en su propio handler, así que la consulta se localiza por
 * paciente + fecha más reciente. Reintenta porque el insert de App es
 * asíncrono y puede no haber llegado aún. El arreglo limpio (pasar los
 * campos por onSaveConsultation) está documentado en
 * docs/POS-ANTIFRAUDE-REACT.md como seguimiento.
 *
 * Columnas REALES de salud_animal_consultas_clinicas: paciente_id
 * (uuid) y fecha (timestamptz); no existen patient_id ni date (esos
 * nombres son del esquema del repo y de las vistas vw_*). En modo
 * local (sin sesión Auth o paciente con id local) no se intenta
 * escribir.
 */
export async function actualizarConsultaClinicaReciente(
  patientId: string,
  campos: CamposConsultaPos,
  intentos = 4,
  esperaMs = 600
): Promise<PosSyncResult> {
  if (!isSupabaseConfigured) return noConfigurado();
  if (!esUuidValido(patientId)) {
    return modoLocal(
      'el paciente no tiene uuid de Supabase; los campos de la consulta quedaron solo en esta sesión.'
    );
  }
  const sesion = await usuarioConSesion();
  if (!sesion) {
    return modoLocal('sin sesión de Supabase Auth no se escribe en la base de datos.');
  }
  const veterinario = await resolverVeterinarioConsulta(campos, sesion);
  let ultimoError = '';
  for (let intento = 0; intento < intentos; intento++) {
    try {
      const { data, error } = await supabase
        .from('salud_animal_consultas_clinicas')
        .select('id')
        .eq('paciente_id', patientId.trim())
        .order('fecha', { ascending: false })
        .limit(1);
      if (error) {
        ultimoError = error.message;
      } else if (data && data.length > 0) {
        const noteId = String((data[0] as Record<string, unknown>).id);
        const payload: Record<string, unknown> = {
          sintomas: campos.sintomas || null,
          recomendaciones: campos.recomendaciones || null,
          // FK uuid a turnos_clinica: un id local ('app-...') va null.
          proxima_cita_id: uuidONull(campos.proximaCitaId),
          cita_id: uuidONull(campos.citaId),
          veterinario_user_key: veterinario.veterinario_user_key,
          veterinario_nombre: veterinario.veterinario_nombre,
          veterinario_cedula: veterinario.veterinario_cedula
        };
        let { error: updError } = await supabase
          .from('salud_animal_consultas_clinicas')
          .update(payload)
          .eq('id', noteId);
        if (updError && /cita_id|42703|PGRST204|could not find/i.test(updError.message || '')) {
          delete payload.cita_id;
          ({ error: updError } = await supabase
            .from('salud_animal_consultas_clinicas')
            .update(payload)
            .eq('id', noteId));
        }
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
