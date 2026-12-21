// ============================================================================
// Módulos profesionales (migración 0010): Hospitalización, Lotes/FEFO,
// Laboratorio y Devoluciones. Vista móvil en español, 4 pestañas.
//
// Consume src/domain/services/modulos0010Service.ts tal como existe:
// filas snake_case y Resultado0010 { ok, estado, datos, mensaje } que
// nunca lanza. La traducción a los tipos camelCase de esta vista vive en
// el adaptador `api` (abajo): un Resultado0010 con ok=false se convierte
// en Error con su mensaje en español para mostrarlo tal cual, y el
// estado 'vacio' de una lista es lista vacía, no error. Si la migración
// 0010 no está aplicada o no hay sesión del personal, cada sección lo
// dice con el mensaje del servicio; nada se simula en local.
//
// Refresco: cada 30 s, al recuperar el foco y al volver a la pestaña del
// navegador. Solo recarga listas; nunca borra lo que se está capturando.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BedDouble,
  CheckCircle2,
  ChevronDown,
  Clock,
  FlaskConical,
  Package,
  Plus,
  RefreshCw,
  Search,
  Undo2,
  X,
} from 'lucide-react';
import type { Patient, Product } from '../../domain/types';
import type { PosCuenta } from '../../domain/posTypes';
import { SearchablePatientSelect } from '../Common/SearchablePatientSelect';
import { SearchableProductSelect } from '../Common/SearchableProductSelect';
import {
  actualizarInternamiento as actualizarInternamientoServicio,
  aplicarDevolucion,
  crearDevolucion as crearDevolucionServicio,
  crearInternamiento as crearInternamientoServicio,
  crearLaboratorioOrden,
  crearLaboratorioResultado,
  crearLoteInventario,
  crearOrdenMedicacion,
  descontarFefo as descontarFefoServicio,
  esUuidValido0010,
  generarAplicacionesMedicacion,
  listarAplicacionesMedicacion,
  listarDevoluciones as listarDevolucionesServicio,
  listarDevolucionesDetalle,
  listarInternamientos as listarInternamientosServicio,
  listarLaboratorioOrdenes,
  listarLaboratorioResultados,
  listarLotesInventario,
  listarOrdenesMedicacion,
  registrarAplicacionMedicacion,
} from '../../domain/services/modulos0010Service';
import type {
  AplicacionMedicacion as AplicacionFila,
  Devolucion as DevolucionFila,
  DevolucionDetalle as DevolucionDetalleFila,
  Internamiento as InternamientoFila,
  LaboratorioOrden as LabOrdenFila,
  LaboratorioResultado as LabResultadoFila,
  LoteInventario as LoteFila,
  OrdenMedicacion as OrdenFila,
  Resultado0010,
} from '../../domain/services/modulos0010Service';

// ---------------------------------------------------------------------------
// Tipos del contrato (espejo de la migración 0010)
// ---------------------------------------------------------------------------

export type EstadoInternamiento = 'activo' | 'alta' | 'fallecido' | 'trasladado' | 'cancelado';
export type EstadoOrdenMedicacion = 'activa' | 'suspendida' | 'completada' | 'cancelada';
export type EstadoAplicacion = 'pendiente' | 'aplicada' | 'omitida' | 'rechazada';
export type ViaAdministracion =
  | 'oral' | 'iv' | 'im' | 'sc' | 'topica' | 'oftalmica' | 'otica' | 'inhalada' | 'otra';
export type EstadoLote = 'activo' | 'agotado' | 'vencido' | 'cuarentena' | 'devuelto_proveedor';
export type EstadoLabOrden =
  | 'solicitada' | 'muestra_tomada' | 'en_proceso' | 'resultados_listos' | 'entregada' | 'cancelada';
export type BanderaLab = 'normal' | 'alto' | 'bajo' | 'critico' | 'sin_bandera';
export type EstadoDevolucion = 'registrada' | 'aprobada' | 'rechazada' | 'completada';
export type MetodoReembolso = 'efectivo' | 'terminal' | 'transferencia' | 'credito_cuenta' | 'sin_reembolso';
export type CondicionDevolucion = 'sellado' | 'abierto' | 'danado' | 'vencido' | 'no_aplica';

export interface Internamiento {
  id: string;
  pacienteId: string;
  tutorId?: string | null;
  cuentaId?: string | null;
  jaula?: string | null;
  motivo: string;
  diagnosticoIngreso?: string | null;
  estado: EstadoInternamiento;
  ingresoEn: string;
  altaEn?: string | null;
  veterinarioResponsable?: string | null;
  notas?: string | null;
  creadoPor?: string | null;
}

export interface NuevoInternamiento {
  pacienteId: string;
  tutorId?: string;
  cuentaId?: string;
  jaula?: string;
  motivo: string;
  diagnosticoIngreso?: string;
  veterinarioResponsable?: string;
  notas?: string;
}

export interface OrdenMedicacion {
  id: string;
  internamientoId: string;
  medicamento: string;
  productoId?: string | null;
  dosis?: string | null;
  cantidadPorAplicacion?: number | null;
  via?: ViaAdministracion | null;
  frecuenciaHoras?: number | null;
  inicioEn: string;
  finEn?: string | null;
  estado: EstadoOrdenMedicacion;
  indicaciones?: string | null;
}

export interface NuevaOrdenMedicacion {
  internamientoId: string;
  medicamento: string;
  productoId?: string;
  dosis?: string;
  cantidadPorAplicacion?: number;
  via?: ViaAdministracion;
  frecuenciaHoras?: number;
  inicioEn: string;
  finEn?: string;
  indicaciones?: string;
}

export interface AplicacionMedicacion {
  id: string;
  ordenId: string;
  programadaPara: string;
  aplicadaEn?: string | null;
  estado: EstadoAplicacion;
  cantidad?: number | null;
  loteId?: string | null;
  aplicadaPor?: string | null;
  notas?: string | null;
}

export interface LoteInventario {
  id: string;
  productoId: string;
  lote: string;
  caducidad?: string | null; // YYYY-MM-DD
  cantidadInicial: number;
  cantidadActual: number;
  unidad: string;
  costoUnitario?: number | null;
  proveedor?: string | null;
  recibidoEn?: string;
  estado: EstadoLote;
  notas?: string | null;
}

export interface NuevoLote {
  productoId: string;
  lote: string;
  caducidad?: string;
  cantidadInicial: number;
  unidad: string;
  costoUnitario?: number;
  proveedor?: string;
  notas?: string;
}

export interface LabOrden {
  id: string;
  pacienteId: string;
  internamientoId?: string | null;
  cuentaId?: string | null;
  estudio: string;
  estado: EstadoLabOrden;
  laboratorioExterno?: string | null;
  solicitadaPor?: string | null;
  solicitadaEn: string;
  muestraEn?: string | null;
  resultadosEn?: string | null;
  notas?: string | null;
}

export interface NuevaLabOrden {
  pacienteId: string;
  internamientoId?: string;
  cuentaId?: string;
  estudio: string;
  laboratorioExterno?: string;
  notas?: string;
}

export interface LabResultado {
  id: string;
  ordenId: string;
  parametro: string;
  valor: string;
  valorNumerico?: number | null;
  unidad?: string | null;
  rangoReferencia?: string | null;
  bandera: BanderaLab;
  notas?: string | null;
  registradoPor?: string | null;
}

export interface NuevoLabResultado {
  ordenId: string;
  parametro: string;
  valor: string;
  valorNumerico?: number;
  unidad?: string;
  rangoReferencia?: string;
  bandera: BanderaLab;
  notas?: string;
}

export interface DevolucionDetalle {
  id?: string;
  productoId?: string | null;
  loteId?: string | null;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  subtotal?: number;
  reingresaInventario: boolean;
  condicion: CondicionDevolucion;
}

export interface Devolucion {
  id: string;
  cuentaId?: string | null;
  pacienteId?: string | null;
  motivo: string;
  estado: EstadoDevolucion;
  total: number;
  metodoReembolso: MetodoReembolso;
  creadoPor?: string | null;
  createdAt?: string;
  creadaEn?: string;
  detalle?: DevolucionDetalle[];
}

export interface NuevaDevolucion {
  cuentaId?: string;
  pacienteId?: string;
  motivo: string;
  metodoReembolso: MetodoReembolso;
  detalle: DevolucionDetalle[];
}

interface ContratoModulos0010 {
  listarInternamientos(): Promise<unknown>;
  crearInternamiento(datos: NuevoInternamiento, actor: string): Promise<unknown>;
  altaInternamiento(
    id: string,
    actor: string,
    opciones?: { estado?: Exclude<EstadoInternamiento, 'activo'>; notas?: string },
  ): Promise<unknown>;
  listarOrdenes(internamientoId: string): Promise<unknown>;
  crearOrden(datos: NuevaOrdenMedicacion, actor: string): Promise<unknown>;
  generarAplicaciones(ordenId: string, hastaISO: string, actor: string): Promise<unknown>;
  listarAplicaciones(ordenId: string): Promise<unknown>;
  registrarAplicacion(
    aplicacionId: string,
    actor: string,
    opciones?: { cantidad?: number; generarCargo?: boolean; precioUnitario?: number; notas?: string },
  ): Promise<unknown>;
  listarLotes(productoId?: string): Promise<unknown>;
  crearLote(datos: NuevoLote, actor: string): Promise<unknown>;
  descontarFefo(productoId: string, cantidad: number, motivo: string, actor: string): Promise<unknown>;
  listarLabOrdenes(pacienteId?: string): Promise<unknown>;
  crearLabOrden(datos: NuevaLabOrden, actor: string): Promise<unknown>;
  listarLabResultados(ordenId: string): Promise<unknown>;
  crearLabResultado(datos: NuevoLabResultado, actor: string): Promise<unknown>;
  listarDevoluciones(): Promise<unknown>;
  crearDevolucionConDetalle(datos: NuevaDevolucion, actor: string): Promise<unknown>;
  completarDevolucion(id: string, actor: string): Promise<unknown>;
}

// ---------------------------------------------------------------------------
// Adaptador al servicio real (snake_case + Resultado0010 -> tipos de la vista)
// ---------------------------------------------------------------------------

/** Resultado0010 -> datos; ok=false se vuelve Error con el mensaje en español. */
function desenvolverResultado<T>(resultado: Resultado0010<T>): T {
  if (!resultado.ok) {
    throw new Error(resultado.mensaje || 'No se pudo completar la operación.');
  }
  return resultado.datos;
}

const mapearInternamiento = (fila: InternamientoFila): Internamiento => ({
  id: fila.id,
  pacienteId: fila.paciente_id,
  tutorId: fila.tutor_id,
  cuentaId: fila.cuenta_id,
  jaula: fila.jaula,
  motivo: fila.motivo,
  diagnosticoIngreso: fila.diagnostico_ingreso,
  estado: fila.estado,
  ingresoEn: fila.ingreso_en,
  altaEn: fila.alta_en,
  veterinarioResponsable: fila.veterinario_responsable,
  notas: fila.notas,
  creadoPor: fila.creado_por,
});

const mapearOrden = (fila: OrdenFila): OrdenMedicacion => ({
  id: fila.id,
  internamientoId: fila.internamiento_id,
  medicamento: fila.medicamento,
  productoId: fila.producto_id,
  dosis: fila.dosis,
  cantidadPorAplicacion: fila.cantidad_por_aplicacion,
  via: fila.via,
  frecuenciaHoras: fila.frecuencia_horas,
  inicioEn: fila.inicio_en,
  finEn: fila.fin_en,
  estado: fila.estado,
  indicaciones: fila.indicaciones,
});

const mapearAplicacion = (fila: AplicacionFila): AplicacionMedicacion => ({
  id: fila.id,
  ordenId: fila.orden_id,
  programadaPara: fila.programada_para,
  aplicadaEn: fila.aplicada_en,
  estado: fila.estado,
  cantidad: fila.cantidad,
  loteId: fila.lote_id,
  aplicadaPor: fila.aplicada_por,
  notas: fila.notas,
});

const mapearLote = (fila: LoteFila): LoteInventario => ({
  id: fila.id,
  productoId: fila.producto_id,
  lote: fila.lote,
  caducidad: fila.caducidad,
  cantidadInicial: fila.cantidad_inicial,
  cantidadActual: fila.cantidad_actual,
  unidad: fila.unidad,
  costoUnitario: fila.costo_unitario,
  proveedor: fila.proveedor,
  recibidoEn: fila.recibido_en,
  estado: fila.estado,
  notas: fila.notas,
});

const mapearLabOrden = (fila: LabOrdenFila): LabOrden => ({
  id: fila.id,
  pacienteId: fila.paciente_id,
  internamientoId: fila.internamiento_id,
  cuentaId: fila.cuenta_id,
  estudio: fila.estudio,
  estado: fila.estado,
  laboratorioExterno: fila.laboratorio_externo,
  solicitadaPor: fila.solicitada_por,
  solicitadaEn: fila.solicitada_en,
  muestraEn: fila.muestra_en,
  resultadosEn: fila.resultados_en,
  notas: fila.notas,
});

const mapearLabResultado = (fila: LabResultadoFila): LabResultado => ({
  id: fila.id,
  ordenId: fila.orden_id,
  parametro: fila.parametro,
  valor: fila.valor,
  valorNumerico: fila.valor_numerico,
  unidad: fila.unidad,
  rangoReferencia: fila.rango_referencia,
  bandera: fila.bandera,
  notas: fila.notas,
  registradoPor: fila.registrado_por,
});

const mapearDetalle = (fila: DevolucionDetalleFila): DevolucionDetalle => ({
  id: fila.id,
  productoId: fila.producto_id,
  loteId: fila.lote_id,
  descripcion: fila.descripcion,
  cantidad: fila.cantidad,
  precioUnitario: fila.precio_unitario,
  subtotal: fila.subtotal,
  reingresaInventario: fila.reingresa_inventario,
  condicion: fila.condicion,
});

const mapearDevolucion = (fila: DevolucionFila, detalle: DevolucionDetalle[]): Devolucion => ({
  id: fila.id,
  cuentaId: fila.cuenta_id,
  pacienteId: fila.paciente_id,
  motivo: fila.motivo,
  estado: fila.estado,
  total: fila.total,
  metodoReembolso: fila.metodo_reembolso,
  creadoPor: fila.creado_por,
  createdAt: fila.created_at,
  detalle,
});

const api: ContratoModulos0010 = {
  listarInternamientos: async () =>
    desenvolverResultado(await listarInternamientosServicio()).map(mapearInternamiento),

  crearInternamiento: async (datos, actor) => {
    const creada = desenvolverResultado(
      await crearInternamientoServicio({
        paciente_id: datos.pacienteId,
        tutor_id: datos.tutorId ?? null,
        cuenta_id: datos.cuentaId ?? null,
        jaula: datos.jaula ?? null,
        motivo: datos.motivo,
        diagnostico_ingreso: datos.diagnosticoIngreso ?? null,
        veterinario_responsable: datos.veterinarioResponsable ?? null,
        notas: datos.notas ?? null,
        creado_por: actor,
      }),
    );
    return creada ? mapearInternamiento(creada) : null;
  },

  altaInternamiento: async (id, _actor, opciones) => {
    const actualizado = desenvolverResultado(
      await actualizarInternamientoServicio(id, {
        estado: opciones?.estado ?? 'alta',
        ...(opciones?.notas ? { notas: opciones.notas } : {}),
      }),
    );
    return actualizado ? mapearInternamiento(actualizado) : null;
  },

  listarOrdenes: async (internamientoId) =>
    desenvolverResultado(await listarOrdenesMedicacion({ internamientoId })).map(mapearOrden),

  crearOrden: async (datos, actor) => {
    const creada = desenvolverResultado(
      await crearOrdenMedicacion({
        internamiento_id: datos.internamientoId,
        medicamento: datos.medicamento,
        producto_id: datos.productoId ?? null,
        dosis: datos.dosis ?? null,
        cantidad_por_aplicacion: datos.cantidadPorAplicacion ?? null,
        via: datos.via ?? null,
        frecuencia_horas: datos.frecuenciaHoras ?? null,
        inicio_en: datos.inicioEn,
        fin_en: datos.finEn ?? null,
        indicaciones: datos.indicaciones ?? null,
        creado_por: actor,
      }),
    );
    return creada ? mapearOrden(creada) : null;
  },

  generarAplicaciones: async (ordenId, hastaISO, actor) => {
    const resultado = desenvolverResultado(
      await generarAplicacionesMedicacion({ ordenId, hasta: hastaISO, actor }),
    );
    return resultado?.creadas ?? 0;
  },

  listarAplicaciones: async (ordenId) =>
    desenvolverResultado(await listarAplicacionesMedicacion({ ordenId })).map(mapearAplicacion),

  registrarAplicacion: async (aplicacionId, actor, opciones) =>
    desenvolverResultado(
      await registrarAplicacionMedicacion({
        aplicacionId,
        actor,
        cantidad: opciones?.cantidad ?? null,
        generarCargo: Boolean(opciones?.generarCargo),
        precioUnitario: opciones?.precioUnitario ?? null,
        notas: opciones?.notas ?? null,
      }),
    ),

  listarLotes: async (productoId) =>
    desenvolverResultado(
      await listarLotesInventario(productoId ? { productoId } : {}),
    ).map(mapearLote),

  crearLote: async (datos, actor) => {
    const creado = desenvolverResultado(
      await crearLoteInventario({
        producto_id: datos.productoId,
        lote: datos.lote,
        caducidad: datos.caducidad ?? null,
        cantidad_inicial: datos.cantidadInicial,
        unidad: datos.unidad,
        costo_unitario: datos.costoUnitario ?? null,
        proveedor: datos.proveedor ?? null,
        notas: datos.notas ?? null,
        creado_por: actor,
      }),
    );
    return creado ? mapearLote(creado) : null;
  },

  descontarFefo: async (productoId, cantidad, motivo, actor) =>
    desenvolverResultado(await descontarFefoServicio({ productoId, cantidad, motivo, actor })),

  listarLabOrdenes: async (pacienteId) =>
    desenvolverResultado(
      await listarLaboratorioOrdenes(pacienteId ? { pacienteId } : {}),
    ).map(mapearLabOrden),

  crearLabOrden: async (datos, actor) => {
    const creada = desenvolverResultado(
      await crearLaboratorioOrden({
        paciente_id: datos.pacienteId,
        internamiento_id: datos.internamientoId ?? null,
        cuenta_id: datos.cuentaId ?? null,
        estudio: datos.estudio,
        laboratorio_externo: datos.laboratorioExterno ?? null,
        solicitada_por: actor,
        notas: datos.notas ?? null,
      }),
    );
    return creada ? mapearLabOrden(creada) : null;
  },

  listarLabResultados: async (ordenId) =>
    desenvolverResultado(await listarLaboratorioResultados({ ordenId })).map(mapearLabResultado),

  crearLabResultado: async (datos, actor) => {
    const creado = desenvolverResultado(
      await crearLaboratorioResultado({
        orden_id: datos.ordenId,
        parametro: datos.parametro,
        valor: datos.valor,
        valor_numerico: datos.valorNumerico ?? null,
        unidad: datos.unidad ?? null,
        rango_referencia: datos.rangoReferencia ?? null,
        // «Sin bandera» en el formulario = que el servicio la calcule del rango.
        ...(datos.bandera !== 'sin_bandera' ? { bandera: datos.bandera } : {}),
        notas: datos.notas ?? null,
        registrado_por: actor,
      }),
    );
    return creado ? mapearLabResultado(creado) : null;
  },

  listarDevoluciones: async () => {
    const devoluciones = desenvolverResultado(await listarDevolucionesServicio());
    // El detalle va aparte; si esa lectura falla, la lista se muestra igual.
    const detalle = await listarDevolucionesDetalle()
      .then((resultado) => (resultado.ok ? resultado.datos : []))
      .catch(() => [] as DevolucionDetalleFila[]);
    const porDevolucion = new Map<string, DevolucionDetalle[]>();
    for (const renglon of detalle) {
      const lista = porDevolucion.get(renglon.devolucion_id) ?? [];
      lista.push(mapearDetalle(renglon));
      porDevolucion.set(renglon.devolucion_id, lista);
    }
    return devoluciones.map((fila) => mapearDevolucion(fila, porDevolucion.get(fila.id) ?? []));
  },

  crearDevolucionConDetalle: async (datos, actor) => {
    const resultado = await crearDevolucionServicio(
      {
        cuenta_id: datos.cuentaId ?? null,
        paciente_id: datos.pacienteId ?? null,
        motivo: datos.motivo,
        metodo_reembolso: datos.metodoReembolso,
        creado_por: actor,
      },
      datos.detalle.map((renglon) => ({
        producto_id: renglon.productoId ?? null,
        lote_id: renglon.loteId ?? null,
        descripcion: renglon.descripcion,
        cantidad: renglon.cantidad,
        precio_unitario: renglon.precioUnitario,
        reingresa_inventario: renglon.reingresaInventario,
        condicion: renglon.condicion,
      })),
    );
    // Ojo: si el detalle falló, la devolución YA quedó registrada y el
    // mensaje del servicio lo dice; se muestra tal cual, sin duplicarla.
    const creada = desenvolverResultado(resultado);
    return creada ? mapearDevolucion(creada.devolucion, creada.detalle.map(mapearDetalle)) : null;
  },

  completarDevolucion: async (id, actor) =>
    desenvolverResultado(await aplicarDevolucion({ devolucionId: id, actor })),
};


// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const ZONA = 'America/Mexico_City';

/** Numérico de Postgres puede llegar como texto; esto lo deja en número. */
const num = (valor: unknown): number => {
  const n = typeof valor === 'number' ? valor : parseFloat(String(valor ?? ''));
  return Number.isFinite(n) ? n : 0;
};

const dinero = (valor: unknown): string =>
  num(valor).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

const cantidadTexto = (valor: unknown): string =>
  num(valor).toLocaleString('es-MX', { maximumFractionDigits: 3 });

const fechaHora = (iso?: string | null): string => {
  if (!iso) return '—';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '—';
  return fecha.toLocaleString('es-MX', {
    timeZone: ZONA,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

const fechaCorta = (iso?: string | null): string => {
  if (!iso) return 'Sin fecha';
  const soloDia = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (soloDia) {
    const fecha = new Date(Number(soloDia[1]), Number(soloDia[2]) - 1, Number(soloDia[3]));
    return fecha.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime())
    ? 'Sin fecha'
    : fecha.toLocaleDateString('es-MX', { timeZone: ZONA, day: '2-digit', month: 'short', year: 'numeric' });
};

/** Días desde hoy (Ciudad de México) hasta una fecha YYYY-MM-DD. */
const diasHasta = (fechaDia?: string | null): number | null => {
  if (!fechaDia) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fechaDia);
  if (!m) return null;
  const hoyTexto = new Date().toLocaleDateString('en-CA', { timeZone: ZONA });
  const [ha, hm, hd] = hoyTexto.split('-').map(Number);
  const hoy = Date.UTC(ha, hm - 1, hd);
  const destino = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round((destino - hoy) / 86_400_000);
};

const paraInputLocal = (fecha: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`;
};

const desdeInputLocal = (valor: string): string | undefined => {
  if (!valor) return undefined;
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? undefined : fecha.toISOString();
};

const textoError = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'No se pudo completar la acción. Revisa la conexión e inténtalo de nuevo.';
};

/** Acepta respuesta directa o { success, error, data } del servicio. */
function desenvolver<T>(respuesta: unknown): T {
  if (respuesta && typeof respuesta === 'object' && 'success' in respuesta) {
    const sobre = respuesta as { success: boolean; error?: string; data?: T };
    if (!sobre.success) throw new Error(sobre.error || 'El servidor rechazó la acción.');
    return (sobre.data ?? respuesta) as T;
  }
  return respuesta as T;
}

function comoLista<T>(respuesta: unknown): T[] {
  const datos = desenvolver<unknown>(respuesta);
  if (Array.isArray(datos)) return datos as T[];
  if (datos && typeof datos === 'object' && Array.isArray((datos as { data?: unknown }).data)) {
    return (datos as { data: T[] }).data;
  }
  return [];
}

const limpio = (valor: string): string | undefined => {
  const texto = valor.trim();
  return texto ? texto : undefined;
};

const numeroOpcional = (valor: string): number | undefined => {
  if (!valor.trim()) return undefined;
  const n = parseFloat(valor.replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
};

// Estilos compartidos (tokens del tema + modo oscuro como el resto de vistas)
const tarjeta = 'rounded-2xl border border-outline-variant bg-surface-container-lowest p-4 shadow-sm dark:bg-slate-900';
const etiqueta = 'block text-xs font-semibold uppercase tracking-wide opacity-70';
const campo =
  'mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none focus:border-[#2563EB] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const botonPrimario =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50';
const botonSecundario =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-outline-variant px-4 py-2 text-sm font-semibold transition hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-slate-800';
const chipBase =
  'inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition';
const chipActivo = 'border-[#2563EB] bg-[#2563EB] text-white';
const chipInactivo = 'border-outline-variant bg-surface-container-lowest dark:bg-slate-900';

const colorEstado = (estado: string): string => {
  switch (estado) {
    case 'activo':
    case 'activa':
    case 'normal':
    case 'completada':
    case 'entregada':
    case 'resultados_listos':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200';
    case 'pendiente':
    case 'solicitada':
    case 'registrada':
    case 'muestra_tomada':
    case 'en_proceso':
    case 'alto':
    case 'bajo':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
    case 'fallecido':
    case 'vencido':
    case 'critico':
    case 'rechazada':
    case 'cancelado':
    case 'cancelada':
      return 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200';
    default:
      return 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200';
  }
};

const Insignia: React.FC<{ texto: string; estado: string }> = ({ texto, estado }) => (
  <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${colorEstado(estado)}`}>
    {texto}
  </span>
);

const ETIQUETAS: Record<string, string> = {
  activo: 'Activo', alta: 'Alta', fallecido: 'Fallecido', trasladado: 'Trasladado', cancelado: 'Cancelado',
  activa: 'Activa', suspendida: 'Suspendida', completada: 'Completada', cancelada: 'Cancelada',
  pendiente: 'Pendiente', aplicada: 'Aplicada', omitida: 'Omitida', rechazada: 'Rechazada',
  agotado: 'Agotado', vencido: 'Vencido', cuarentena: 'Cuarentena', devuelto_proveedor: 'Devuelto a proveedor',
  solicitada: 'Solicitada', muestra_tomada: 'Muestra tomada', en_proceso: 'En proceso',
  resultados_listos: 'Resultados listos', entregada: 'Entregada',
  normal: 'Normal', alto: 'Alto', bajo: 'Bajo', critico: 'Crítico', sin_bandera: 'Sin bandera',
  registrada: 'Registrada', aprobada: 'Aprobada',
  efectivo: 'Efectivo', terminal: 'Terminal', transferencia: 'Transferencia',
  credito_cuenta: 'Crédito a cuenta', sin_reembolso: 'Sin reembolso',
  sellado: 'Sellado', abierto: 'Abierto', danado: 'Dañado', no_aplica: 'No aplica',
  oral: 'Oral', iv: 'Intravenosa (IV)', im: 'Intramuscular (IM)', sc: 'Subcutánea (SC)',
  topica: 'Tópica', oftalmica: 'Oftálmica', otica: 'Ótica', inhalada: 'Inhalada', otra: 'Otra',
};
const etiquetaDe = (valor?: string | null): string => (valor ? ETIQUETAS[valor] ?? valor : '—');

type Pestana = 'hospitalizacion' | 'lotes' | 'laboratorio' | 'devoluciones';
type Seccion = Pestana;

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface Modulos0010ViewProps {
  pacientes: Patient[];
  productos: Product[];
  /** Cuentas POS (se ofrecen las abiertas para ligar cargos). */
  cuentas?: PosCuenta[];
  /** Usuario que registra (queda en creado_por / actor de auditoría). */
  actor: string;
  /** Solo administración completa devoluciones (RPC exige admin). */
  esAdmin: boolean;
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------

export const Modulos0010View: React.FC<Modulos0010ViewProps> = ({
  pacientes,
  productos,
  cuentas = [],
  actor,
  esAdmin,
}) => {
  const [pestana, setPestana] = useState<Pestana>('hospitalizacion');
  const [internamientos, setInternamientos] = useState<Internamiento[]>([]);
  const [lotes, setLotes] = useState<LoteInventario[]>([]);
  const [labOrdenes, setLabOrdenes] = useState<LabOrden[]>([]);
  const [devoluciones, setDevoluciones] = useState<Devolucion[]>([]);
  const [errores, setErrores] = useState<Record<Seccion, string | null>>({
    hospitalizacion: null, lotes: null, laboratorio: null, devoluciones: null,
  });
  const [cargando, setCargando] = useState(true);
  const [actualizando, setActualizando] = useState(false);
  const [ultimaActualizacion, setUltimaActualizacion] = useState<Date | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<string | null>(null);

  // Detalle hospitalización / laboratorio
  const [internamientoAbierto, setInternamientoAbierto] = useState<string | null>(null);
  const [ordenesPorInternamiento, setOrdenesPorInternamiento] = useState<Record<string, OrdenMedicacion[]>>({});
  const [aplicacionesPorOrden, setAplicacionesPorOrden] = useState<Record<string, AplicacionMedicacion[]>>({});
  const [labAbierta, setLabAbierta] = useState<string | null>(null);
  const [resultadosPorOrden, setResultadosPorOrden] = useState<Record<string, LabResultado[]>>({});
  const [cargandoDetalle, setCargandoDetalle] = useState<string | null>(null);
  const [errorDetalle, setErrorDetalle] = useState<string | null>(null);

  // Filtros
  const [filtroInternamientos, setFiltroInternamientos] = useState<'activos' | 'todos'>('activos');
  const [busquedaLote, setBusquedaLote] = useState('');
  const [filtroLote, setFiltroLote] = useState<'todos' | 'vencidos' | 'por_vencer' | 'activos'>('todos');
  const [filtroLab, setFiltroLab] = useState<'todas' | 'pendientes' | 'listas'>('todas');

  // Formularios
  const [mostrarFormInternamiento, setMostrarFormInternamiento] = useState(false);
  const [formInternamiento, setFormInternamiento] = useState({
    pacienteId: '', cuentaId: '', jaula: '', motivo: '', diagnosticoIngreso: '',
    veterinarioResponsable: actor, notas: '',
  });
  const [ordenParaInternamiento, setOrdenParaInternamiento] = useState<string | null>(null);
  const [formOrden, setFormOrden] = useState({
    medicamento: '', productoId: '', dosis: '', cantidadPorAplicacion: '', via: '' as '' | ViaAdministracion,
    frecuenciaHoras: '', inicioEn: paraInputLocal(new Date()), finEn: '', indicaciones: '', generarTomas: true,
  });
  const [generarHasta, setGenerarHasta] = useState<Record<string, string>>({});
  const [aplicacionAbierta, setAplicacionAbierta] = useState<string | null>(null);
  const [formAplicacion, setFormAplicacion] = useState({
    cantidad: '', generarCargo: false, precioUnitario: '', notas: '',
  });
  const [altaPara, setAltaPara] = useState<string | null>(null);
  const [formAlta, setFormAlta] = useState<{ estado: Exclude<EstadoInternamiento, 'activo'>; notas: string }>({
    estado: 'alta', notas: '',
  });
  const [mostrarFormLote, setMostrarFormLote] = useState(false);
  const [formLote, setFormLote] = useState({
    productoId: '', productoNombre: '', lote: '', caducidad: '', cantidadInicial: '',
    unidad: 'pieza', costoUnitario: '', proveedor: '', notas: '',
  });
  const [mostrarFefo, setMostrarFefo] = useState(false);
  const [formFefo, setFormFefo] = useState({ productoId: '', productoNombre: '', cantidad: '', motivo: '' });
  const [mostrarFormLab, setMostrarFormLab] = useState(false);
  const [formLab, setFormLab] = useState({
    pacienteId: '', estudio: '', laboratorioExterno: '', cuentaId: '', internamientoId: '', notas: '',
  });
  const [formResultado, setFormResultado] = useState({
    parametro: '', valor: '', unidad: '', rangoReferencia: '', bandera: 'sin_bandera' as BanderaLab, notas: '',
  });
  const [mostrarFormDevolucion, setMostrarFormDevolucion] = useState(false);
  const [formDevolucion, setFormDevolucion] = useState({
    pacienteId: '', cuentaId: '', motivo: '', metodoReembolso: 'sin_reembolso' as MetodoReembolso,
  });
  interface RenglonDevolucion {
    clave: string; productoId: string; productoNombre: string; loteId: string;
    descripcion: string; cantidad: string; precioUnitario: string;
    condicion: CondicionDevolucion; reingresaInventario: boolean;
  }
  const contadorRenglon = useRef(1);
  const renglonVacio = (): RenglonDevolucion => ({
    clave: `renglon-${contadorRenglon.current++}`, productoId: '', productoNombre: '', loteId: '',
    descripcion: '', cantidad: '1', precioUnitario: '', condicion: 'sellado', reingresaInventario: false,
  });
  const [detalleDevolucion, setDetalleDevolucion] = useState<RenglonDevolucion[]>(() => [renglonVacio()]);

  const nombrePaciente = useCallback(
    (id?: string | null): string => {
      if (!id) return 'Sin paciente';
      const paciente = pacientes.find((p) => p.id === id);
      return paciente ? `${paciente.name} · ${paciente.ownerName}` : 'Paciente no encontrado';
    },
    [pacientes],
  );
  const nombreProducto = useCallback(
    (id?: string | null): string => {
      if (!id) return 'Sin producto';
      return productos.find((p) => p.id === id)?.name ?? 'Producto no encontrado';
    },
    [productos],
  );
  const cuentasAbiertas = useMemo(() => cuentas.filter((c) => c.estado === 'abierta'), [cuentas]);
  const folioCuenta = useCallback(
    (id?: string | null): string => {
      if (!id) return 'Sin cuenta';
      const cuenta = cuentas.find((c) => c.id === id);
      return cuenta ? `Cuenta ${cuenta.folio}` : 'Cuenta ligada';
    },
    [cuentas],
  );

  // -------------------------------------------------------------------------
  // Carga y refresco (30 s / foco / volver a la pestaña)
  // -------------------------------------------------------------------------

  const cargarDetalleInternamiento = useCallback(async (internamientoId: string) => {
    setCargandoDetalle(internamientoId);
    try {
      const ordenes = comoLista<OrdenMedicacion>(await api.listarOrdenes(internamientoId));
      setOrdenesPorInternamiento((prev) => ({ ...prev, [internamientoId]: ordenes }));
      const aplicaciones = await Promise.all(
        ordenes.map(async (orden) => {
          try {
            return [orden.id, comoLista<AplicacionMedicacion>(await api.listarAplicaciones(orden.id))] as const;
          } catch {
            return [orden.id, []] as const;
          }
        }),
      );
      setAplicacionesPorOrden((prev) => ({ ...prev, ...Object.fromEntries(aplicaciones) }));
      setErrorDetalle(null);
    } catch (error) {
      setErrorDetalle(textoError(error));
    } finally {
      setCargandoDetalle((actual) => (actual === internamientoId ? null : actual));
    }
  }, []);

  const cargarResultados = useCallback(async (ordenId: string) => {
    setCargandoDetalle(ordenId);
    try {
      const resultados = comoLista<LabResultado>(await api.listarLabResultados(ordenId));
      setResultadosPorOrden((prev) => ({ ...prev, [ordenId]: resultados }));
      setErrorDetalle(null);
    } catch (error) {
      setErrorDetalle(textoError(error));
    } finally {
      setCargandoDetalle((actual) => (actual === ordenId ? null : actual));
    }
  }, []);

  const refrescar = useCallback(async () => {
    setActualizando(true);
    const cargas: Array<[Seccion, () => Promise<unknown>, (datos: never[]) => void]> = [
      ['hospitalizacion', () => api.listarInternamientos(), (d) => setInternamientos(d)],
      ['lotes', () => api.listarLotes(), (d) => setLotes(d)],
      ['laboratorio', () => api.listarLabOrdenes(), (d) => setLabOrdenes(d)],
      ['devoluciones', () => api.listarDevoluciones(), (d) => setDevoluciones(d)],
    ];
    const resultados = await Promise.allSettled(cargas.map(([, cargar]) => cargar()));
    const nuevosErrores: Record<Seccion, string | null> = {
      hospitalizacion: null, lotes: null, laboratorio: null, devoluciones: null,
    };
    resultados.forEach((resultado, indice) => {
      const [seccion, , guardar] = cargas[indice];
      if (resultado.status === 'fulfilled') {
        try {
          guardar(comoLista(resultado.value) as never[]);
        } catch (error) {
          nuevosErrores[seccion] = textoError(error);
        }
      } else {
        nuevosErrores[seccion] = textoError(resultado.reason);
      }
    });
    setErrores(nuevosErrores);
    setUltimaActualizacion(new Date());
    setCargando(false);
    setActualizando(false);
    if (internamientoAbierto) void cargarDetalleInternamiento(internamientoAbierto);
    if (labAbierta) void cargarResultados(labAbierta);
  }, [internamientoAbierto, labAbierta, cargarDetalleInternamiento, cargarResultados]);

  useEffect(() => {
    void refrescar();
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refrescar();
    }, 30_000);
    const alEnfocar = () => void refrescar();
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === 'visible') void refrescar();
    };
    window.addEventListener('focus', alEnfocar);
    document.addEventListener('visibilitychange', alCambiarVisibilidad);
    return () => {
      window.clearInterval(intervalo);
      window.removeEventListener('focus', alEnfocar);
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
    };
  }, [refrescar]);

  /** Ejecuta una acción del servicio con estado ocupado y mensaje claro. */
  const ejecutar = async <T,>(
    clave: string,
    accion: () => Promise<unknown>,
    mensajeOk: string | ((datos: T) => string),
  ): Promise<T | null> => {
    setOcupado(clave);
    setMensaje(null);
    try {
      const datos = desenvolver<T>(await accion());
      setMensaje({ tipo: 'ok', texto: typeof mensajeOk === 'function' ? mensajeOk(datos) : mensajeOk });
      setConfirmando(null);
      await refrescar();
      return datos;
    } catch (error) {
      setMensaje({ tipo: 'error', texto: textoError(error) });
      return null;
    } finally {
      setOcupado(null);
    }
  };

  const errorValidacion = (texto: string) => setMensaje({ tipo: 'error', texto });

  // -------------------------------------------------------------------------
  // Contadores para pestañas y resúmenes
  // -------------------------------------------------------------------------

  const internamientosActivos = internamientos.filter((i) => i.estado === 'activo');
  const lotesEnAlerta = lotes.filter((lote) => {
    if (lote.estado !== 'activo' || num(lote.cantidadActual) <= 0) return false;
    const dias = diasHasta(lote.caducidad);
    return dias !== null && dias <= 30;
  });
  const labPendientes = labOrdenes.filter((o) =>
    ['solicitada', 'muestra_tomada', 'en_proceso'].includes(o.estado),
  );
  const devolucionesPorCompletar = devoluciones.filter((d) =>
    ['registrada', 'aprobada'].includes(d.estado),
  );

  const pestanas: Array<{ id: Pestana; texto: string; icono: React.ReactNode; contador: number }> = [
    { id: 'hospitalizacion', texto: 'Hospitalización', icono: <BedDouble size={18} />, contador: internamientosActivos.length },
    { id: 'lotes', texto: 'Lotes', icono: <Package size={18} />, contador: lotesEnAlerta.length },
    { id: 'laboratorio', texto: 'Laboratorio', icono: <FlaskConical size={18} />, contador: labPendientes.length },
    { id: 'devoluciones', texto: 'Devoluciones', icono: <Undo2 size={18} />, contador: devolucionesPorCompletar.length },
  ];

  // -------------------------------------------------------------------------
  // Bloques comunes
  // -------------------------------------------------------------------------

  const estadoSeccion = (seccion: Seccion, hayDatos: boolean, textoVacio: string) => {
    if (cargando && !hayDatos) {
      return <p className="py-8 text-center text-sm opacity-70">Cargando…</p>;
    }
    if (errores[seccion] && !hayDatos) {
      return (
        <div className={`${tarjeta} border-red-300 text-center dark:border-red-800`} role="alert">
          <AlertTriangle className="mx-auto text-red-600" size={28} />
          <p className="mt-2 text-sm font-semibold">No se pudo cargar esta sección</p>
          <p className="mt-1 text-sm opacity-80">{errores[seccion]}</p>
          <p className="mt-1 text-xs opacity-60">
            Si la migración 0010 aún no se aplica, esta pantalla se activa cuando exista en la base.
          </p>
          <button type="button" className={`${botonSecundario} mt-3`} onClick={() => void refrescar()}>
            <RefreshCw size={16} /> Reintentar
          </button>
        </div>
      );
    }
    if (!hayDatos) {
      return <p className="py-8 text-center text-sm opacity-70">{textoVacio}</p>;
    }
    return null;
  };

  const avisoErrorConDatos = (seccion: Seccion, hayDatos: boolean) =>
    errores[seccion] && hayDatos ? (
      <p className="mb-3 rounded-xl bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" role="alert">
        No se pudo actualizar ({errores[seccion]}). Se muestran los últimos datos cargados.
      </p>
    ) : null;

  const selectorCuenta = (
    valor: string,
    alCambiar: (cuentaId: string) => void,
    id: string,
  ) => (
    <div>
      <label className={etiqueta} htmlFor={id}>Cuenta de Caja (opcional)</label>
      <select id={id} className={campo} value={valor} onChange={(e) => alCambiar(e.target.value)}>
        <option value="">Sin cuenta ligada</option>
        {cuentasAbiertas.map((cuenta) => (
          <option key={cuenta.id} value={cuenta.id}>
            {cuenta.folio} · {cuenta.patientName || cuenta.ownerName || 'Sin paciente'} · saldo{' '}
            {dinero(Math.max(0, num(cuenta.totalEsperado) - num(cuenta.totalCobrado)))}
          </option>
        ))}
      </select>
      {cuentasAbiertas.length === 0 && (
        <p className="mt-1 text-xs opacity-60">No hay cuentas abiertas disponibles; se puede guardar sin cuenta.</p>
      )}
    </div>
  );

  // -------------------------------------------------------------------------
  // Hospitalización
  // -------------------------------------------------------------------------

  const guardarInternamiento = async () => {
    if (!formInternamiento.pacienteId) return errorValidacion('Elige el paciente a internar.');
    if (!formInternamiento.motivo.trim()) return errorValidacion('Escribe el motivo del internamiento.');
    if (internamientosActivos.some((i) => i.pacienteId === formInternamiento.pacienteId)) {
      return errorValidacion('Ese paciente ya tiene un internamiento activo. Dale de alta antes de crear otro.');
    }
    const creado = await ejecutar<Internamiento>(
      'crear-internamiento',
      () =>
        api.crearInternamiento(
          {
            pacienteId: formInternamiento.pacienteId,
            tutorId: (() => {
              const paciente = pacientes.find((p) => p.id === formInternamiento.pacienteId);
              return paciente && esUuidValido0010(paciente.ownerId) ? paciente.ownerId : undefined;
            })(),
            cuentaId: limpio(formInternamiento.cuentaId),
            jaula: limpio(formInternamiento.jaula),
            motivo: formInternamiento.motivo.trim(),
            diagnosticoIngreso: limpio(formInternamiento.diagnosticoIngreso),
            veterinarioResponsable: limpio(formInternamiento.veterinarioResponsable),
            notas: limpio(formInternamiento.notas),
          },
          actor,
        ),
      'Internamiento registrado.',
    );
    if (creado) {
      setMostrarFormInternamiento(false);
      setFormInternamiento({
        pacienteId: '', cuentaId: '', jaula: '', motivo: '', diagnosticoIngreso: '',
        veterinarioResponsable: actor, notas: '',
      });
      if (creado.id) {
        setInternamientoAbierto(creado.id);
        void cargarDetalleInternamiento(creado.id);
      }
    }
  };

  const guardarOrden = async (internamientoId: string) => {
    if (!formOrden.medicamento.trim()) return errorValidacion('Escribe el medicamento de la orden.');
    const frecuencia = numeroOpcional(formOrden.frecuenciaHoras);
    if (formOrden.frecuenciaHoras.trim() && (!frecuencia || frecuencia <= 0)) {
      return errorValidacion('La frecuencia debe ser un número de horas mayor a cero.');
    }
    const cantidad = numeroOpcional(formOrden.cantidadPorAplicacion);
    if (formOrden.cantidadPorAplicacion.trim() && (!cantidad || cantidad <= 0)) {
      return errorValidacion('La cantidad por aplicación debe ser mayor a cero.');
    }
    const inicioEn = desdeInputLocal(formOrden.inicioEn);
    if (!inicioEn) return errorValidacion('Indica la fecha y hora de inicio de la orden.');
    const creada = await ejecutar<OrdenMedicacion>(
      'crear-orden',
      () =>
        api.crearOrden(
          {
            internamientoId,
            medicamento: formOrden.medicamento.trim(),
            productoId: limpio(formOrden.productoId),
            dosis: limpio(formOrden.dosis),
            cantidadPorAplicacion: cantidad,
            via: formOrden.via || undefined,
            frecuenciaHoras: frecuencia,
            inicioEn,
            finEn: desdeInputLocal(formOrden.finEn),
            indicaciones: limpio(formOrden.indicaciones),
          },
          actor,
        ),
      'Orden de medicación creada.',
    );
    if (!creada) return;
    setOrdenParaInternamiento(null);
    setFormOrden({
      medicamento: '', productoId: '', dosis: '', cantidadPorAplicacion: '', via: '',
      frecuenciaHoras: '', inicioEn: paraInputLocal(new Date()), finEn: '', indicaciones: '', generarTomas: true,
    });
    if (creada.id && formOrden.generarTomas && frecuencia) {
      const hasta = new Date(Date.now() + 48 * 3_600_000).toISOString();
      try {
        const generadas = desenvolver<number>(await api.generarAplicaciones(creada.id, hasta, actor));
        setMensaje({
          tipo: 'ok',
          texto: `Orden creada y ${num(generadas)} toma(s) programadas para las próximas 48 horas.`,
        });
      } catch (error) {
        setMensaje({
          tipo: 'error',
          texto: `La orden se creó, pero no se pudieron generar las tomas: ${textoError(error)}`,
        });
      }
      await refrescar();
    }
  };

  const generarTomas = async (orden: OrdenMedicacion) => {
    const hastaTexto = generarHasta[orden.id] || paraInputLocal(new Date(Date.now() + 48 * 3_600_000));
    const hasta = desdeInputLocal(hastaTexto);
    if (!hasta) return errorValidacion('Indica hasta qué fecha y hora generar las tomas.');
    await ejecutar<number>(
      `generar-${orden.id}`,
      () => api.generarAplicaciones(orden.id, hasta, actor),
      (generadas) => `Se programaron ${num(generadas)} toma(s) nueva(s) de ${orden.medicamento}.`,
    );
  };

  const registrarToma = async (aplicacion: AplicacionMedicacion, internamiento: Internamiento) => {
    const cantidad = numeroOpcional(formAplicacion.cantidad);
    if (formAplicacion.cantidad.trim() && (!cantidad || cantidad <= 0)) {
      return errorValidacion('La cantidad aplicada debe ser mayor a cero.');
    }
    if (formAplicacion.generarCargo && !internamiento.cuentaId) {
      return errorValidacion('Para generar el cargo, el internamiento debe tener una cuenta de Caja ligada.');
    }
    const registrada = await ejecutar(
      `aplicacion-${aplicacion.id}`,
      () =>
        api.registrarAplicacion(aplicacion.id, actor, {
          cantidad,
          generarCargo: formAplicacion.generarCargo,
          precioUnitario: numeroOpcional(formAplicacion.precioUnitario),
          notas: limpio(formAplicacion.notas),
        }),
      formAplicacion.generarCargo
        ? 'Aplicación registrada y cargo generado en la cuenta.'
        : 'Aplicación registrada.',
    );
    if (registrada !== null) {
      setAplicacionAbierta(null);
      setFormAplicacion({ cantidad: '', generarCargo: false, precioUnitario: '', notas: '' });
    }
  };

  const darAlta = async (internamiento: Internamiento) => {
    const hecho = await ejecutar(
      `alta-${internamiento.id}`,
      () =>
        api.altaInternamiento(internamiento.id, actor, {
          estado: formAlta.estado,
          notas: limpio(formAlta.notas),
        }),
      `Internamiento cerrado como «${etiquetaDe(formAlta.estado)}».`,
    );
    if (hecho !== null) {
      setAltaPara(null);
      setFormAlta({ estado: 'alta', notas: '' });
    }
  };

  const renderAplicaciones = (orden: OrdenMedicacion, internamiento: Internamiento) => {
    const aplicaciones = [...(aplicacionesPorOrden[orden.id] ?? [])].sort(
      (a, b) => new Date(a.programadaPara).getTime() - new Date(b.programadaPara).getTime(),
    );
    const pendientes = aplicaciones.filter((a) => a.estado === 'pendiente');
    const registradas = aplicaciones.filter((a) => a.estado !== 'pendiente').slice(-5).reverse();
    if (aplicaciones.length === 0) {
      return <p className="mt-2 text-xs opacity-70">Sin tomas programadas todavía. Genera las tomas de esta orden.</p>;
    }
    return (
      <div className="mt-2 flex flex-col gap-2">
        {pendientes.map((aplicacion) => {
          const vencida = new Date(aplicacion.programadaPara).getTime() < Date.now();
          const abierta = aplicacionAbierta === aplicacion.id;
          return (
            <div
              key={aplicacion.id}
              className={`rounded-xl border px-3 py-2 ${vencida ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30' : 'border-outline-variant'}`}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Clock size={15} className={vencida ? 'text-red-600' : 'opacity-60'} />
                <strong>{fechaHora(aplicacion.programadaPara)}</strong>
                {vencida && <Insignia texto="Vencida" estado="vencido" />}
                {orden.cantidadPorAplicacion != null && (
                  <span className="opacity-70">{cantidadTexto(orden.cantidadPorAplicacion)} por toma</span>
                )}
                <button
                  type="button"
                  className="ml-auto min-h-[36px] rounded-lg bg-[#2563EB] px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
                  disabled={ocupado !== null}
                  onClick={() => {
                    setAplicacionAbierta(abierta ? null : aplicacion.id);
                    setFormAplicacion({
                      cantidad: orden.cantidadPorAplicacion != null ? String(num(orden.cantidadPorAplicacion)) : '',
                      generarCargo: false, precioUnitario: '', notas: '',
                    });
                  }}
                >
                  {abierta ? 'Cerrar' : 'Registrar'}
                </button>
              </div>
              {abierta && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={etiqueta} htmlFor={`cantidad-${aplicacion.id}`}>Cantidad aplicada</label>
                    <input
                      id={`cantidad-${aplicacion.id}`} className={campo} inputMode="decimal" type="number" min="0" step="any"
                      value={formAplicacion.cantidad}
                      onChange={(e) => setFormAplicacion({ ...formAplicacion, cantidad: e.target.value })}
                      placeholder="Ej. 2.5"
                    />
                  </div>
                  <div>
                    <label className={etiqueta} htmlFor={`notas-aplicacion-${aplicacion.id}`}>Notas</label>
                    <input
                      id={`notas-aplicacion-${aplicacion.id}`} className={campo}
                      value={formAplicacion.notas}
                      onChange={(e) => setFormAplicacion({ ...formAplicacion, notas: e.target.value })}
                      placeholder="Opcional"
                    />
                  </div>
                  <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold sm:col-span-2">
                    <input
                      type="checkbox" className="h-5 w-5 accent-[#2563EB]"
                      checked={formAplicacion.generarCargo}
                      disabled={!internamiento.cuentaId}
                      onChange={(e) => setFormAplicacion({ ...formAplicacion, generarCargo: e.target.checked })}
                    />
                    Generar cargo en {folioCuenta(internamiento.cuentaId).toLowerCase()}
                    {!internamiento.cuentaId && <span className="font-normal opacity-60">(sin cuenta ligada)</span>}
                  </label>
                  {formAplicacion.generarCargo && (
                    <div>
                      <label className={etiqueta} htmlFor={`precio-${aplicacion.id}`}>Precio unitario (opcional)</label>
                      <input
                        id={`precio-${aplicacion.id}`} className={campo} inputMode="decimal" type="number" min="0" step="any"
                        value={formAplicacion.precioUnitario}
                        onChange={(e) => setFormAplicacion({ ...formAplicacion, precioUnitario: e.target.value })}
                        placeholder="Si va vacío usa el precio del producto"
                      />
                    </div>
                  )}
                  <button
                    type="button" className={`${botonPrimario} sm:col-span-2`}
                    disabled={ocupado !== null}
                    onClick={() => void registrarToma(aplicacion, internamiento)}
                  >
                    {ocupado === `aplicacion-${aplicacion.id}` ? 'Registrando…' : 'Confirmar aplicación'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {registradas.map((aplicacion) => (
          <p key={aplicacion.id} className="flex flex-wrap items-center gap-2 px-1 text-xs opacity-80">
            <Insignia texto={etiquetaDe(aplicacion.estado)} estado={aplicacion.estado} />
            <span>{fechaHora(aplicacion.aplicadaEn || aplicacion.programadaPara)}</span>
            {aplicacion.cantidad != null && <span>· {cantidadTexto(aplicacion.cantidad)}</span>}
            {aplicacion.aplicadaPor && <span>· {aplicacion.aplicadaPor}</span>}
            {aplicacion.notas && <span>· {aplicacion.notas}</span>}
          </p>
        ))}
      </div>
    );
  };

  const renderHospitalizacion = () => {
    const visibles =
      filtroInternamientos === 'activos' ? internamientosActivos : internamientos;
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button" className={`${chipBase} ${filtroInternamientos === 'activos' ? chipActivo : chipInactivo}`}
            onClick={() => setFiltroInternamientos('activos')}
          >
            Activos ({internamientosActivos.length})
          </button>
          <button
            type="button" className={`${chipBase} ${filtroInternamientos === 'todos' ? chipActivo : chipInactivo}`}
            onClick={() => setFiltroInternamientos('todos')}
          >
            Todos ({internamientos.length})
          </button>
          <button
            type="button" className={`${botonPrimario} ml-auto`}
            onClick={() => setMostrarFormInternamiento((v) => !v)}
          >
            <Plus size={16} /> Nuevo internamiento
          </button>
        </div>

        {mostrarFormInternamiento && (
          <form
            className={`${tarjeta} grid grid-cols-1 gap-3 sm:grid-cols-2`}
            onSubmit={(e) => { e.preventDefault(); void guardarInternamiento(); }}
          >
            <div className="sm:col-span-2">
              <span className={etiqueta}>Paciente *</span>
              <SearchablePatientSelect
                patients={pacientes}
                selectedPatientId={formInternamiento.pacienteId}
                onSelectPatient={(pacienteId) => setFormInternamiento({ ...formInternamiento, pacienteId })}
                placeholder="Buscar paciente…"
              />
            </div>
            <div>
              <label className={etiqueta} htmlFor="jaula">Jaula</label>
              <input id="jaula" className={campo} value={formInternamiento.jaula}
                onChange={(e) => setFormInternamiento({ ...formInternamiento, jaula: e.target.value })}
                placeholder="Ej. Jaula 3" />
            </div>
            <div>
              <label className={etiqueta} htmlFor="veterinario-responsable">Veterinario responsable</label>
              <input id="veterinario-responsable" className={campo} value={formInternamiento.veterinarioResponsable}
                onChange={(e) => setFormInternamiento({ ...formInternamiento, veterinarioResponsable: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={etiqueta} htmlFor="motivo-internamiento">Motivo *</label>
              <input id="motivo-internamiento" className={campo} value={formInternamiento.motivo}
                onChange={(e) => setFormInternamiento({ ...formInternamiento, motivo: e.target.value })}
                placeholder="Ej. Observación posquirúrgica" />
            </div>
            <div className="sm:col-span-2">
              <label className={etiqueta} htmlFor="diagnostico-ingreso">Diagnóstico de ingreso</label>
              <input id="diagnostico-ingreso" className={campo} value={formInternamiento.diagnosticoIngreso}
                onChange={(e) => setFormInternamiento({ ...formInternamiento, diagnosticoIngreso: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              {selectorCuenta(formInternamiento.cuentaId,
                (cuentaId) => setFormInternamiento({ ...formInternamiento, cuentaId }), 'cuenta-internamiento')}
            </div>
            <div className="sm:col-span-2">
              <label className={etiqueta} htmlFor="notas-internamiento">Notas</label>
              <textarea id="notas-internamiento" className={campo} rows={2} value={formInternamiento.notas}
                onChange={(e) => setFormInternamiento({ ...formInternamiento, notas: e.target.value })} />
            </div>
            <button type="submit" className={`${botonPrimario} sm:col-span-2`} disabled={ocupado !== null}>
              {ocupado === 'crear-internamiento' ? 'Guardando…' : 'Registrar internamiento'}
            </button>
          </form>
        )}

        {avisoErrorConDatos('hospitalizacion', internamientos.length > 0)}
        {estadoSeccion(
          'hospitalizacion',
          visibles.length > 0,
          filtroInternamientos === 'activos'
            ? 'No hay pacientes internados en este momento.'
            : 'Aún no hay internamientos registrados.',
        )}

        {visibles.map((internamiento) => {
          const abierto = internamientoAbierto === internamiento.id;
          const ordenes = ordenesPorInternamiento[internamiento.id] ?? [];
          const pendientes = ordenes.reduce(
            (suma, orden) =>
              suma + (aplicacionesPorOrden[orden.id] ?? []).filter((a) => a.estado === 'pendiente').length,
            0,
          );
          return (
            <article key={internamiento.id} className={tarjeta}>
              <button
                type="button" className="flex w-full items-start gap-2 text-left"
                aria-expanded={abierto}
                onClick={() => {
                  setInternamientoAbierto(abierto ? null : internamiento.id);
                  setErrorDetalle(null);
                  if (!abierto) void cargarDetalleInternamiento(internamiento.id);
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-base">{nombrePaciente(internamiento.pacienteId)}</strong>
                    <Insignia texto={etiquetaDe(internamiento.estado)} estado={internamiento.estado} />
                    {abierto && pendientes > 0 && (
                      <Insignia texto={`${pendientes} toma(s) pendiente(s)`} estado="pendiente" />
                    )}
                  </span>
                  <span className="mt-1 block text-sm opacity-80">
                    {internamiento.jaula ? `${internamiento.jaula} · ` : ''}{internamiento.motivo}
                  </span>
                  <span className="mt-0.5 block text-xs opacity-60">
                    Ingreso {fechaHora(internamiento.ingresoEn)}
                    {internamiento.altaEn ? ` · Cierre ${fechaHora(internamiento.altaEn)}` : ''}
                    {internamiento.veterinarioResponsable ? ` · ${internamiento.veterinarioResponsable}` : ''}
                    {` · ${folioCuenta(internamiento.cuentaId)}`}
                  </span>
                </span>
                <ChevronDown size={20} className={`mt-1 shrink-0 transition ${abierto ? 'rotate-180' : ''}`} />
              </button>

              {abierto && (
                <div className="mt-3 border-t border-outline-variant pt-3">
                  {internamiento.diagnosticoIngreso && (
                    <p className="text-sm"><strong>Diagnóstico:</strong> {internamiento.diagnosticoIngreso}</p>
                  )}
                  {internamiento.notas && <p className="mt-1 text-sm opacity-80">{internamiento.notas}</p>}
                  {cargandoDetalle === internamiento.id && (
                    <p className="mt-2 text-sm opacity-70">Cargando órdenes de medicación…</p>
                  )}
                  {errorDetalle && cargandoDetalle !== internamiento.id && (
                    <p className="mt-2 rounded-xl bg-red-100 px-3 py-2 text-xs font-semibold text-red-900 dark:bg-red-900/40 dark:text-red-100" role="alert">
                      No se pudieron cargar las órdenes: {errorDetalle}
                    </p>
                  )}

                  <div className="mt-3 flex flex-col gap-3">
                    {ordenes.length === 0 && cargandoDetalle !== internamiento.id && !errorDetalle && (
                      <p className="text-sm opacity-70">Sin órdenes de medicación. Agrega la primera abajo.</p>
                    )}
                    {ordenes.map((orden) => (
                      <div key={orden.id} className="rounded-xl border border-outline-variant p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm">{orden.medicamento}</strong>
                          <Insignia texto={etiquetaDe(orden.estado)} estado={orden.estado} />
                          <span className="text-xs opacity-70">
                            {[
                              orden.dosis,
                              orden.via ? etiquetaDe(orden.via) : null,
                              orden.frecuenciaHoras != null ? `cada ${cantidadTexto(orden.frecuenciaHoras)} h` : null,
                              orden.productoId ? nombreProducto(orden.productoId) : null,
                            ].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs opacity-60">
                          Inicio {fechaHora(orden.inicioEn)}
                          {orden.finEn ? ` · Fin ${fechaHora(orden.finEn)}` : ''}
                          {orden.indicaciones ? ` · ${orden.indicaciones}` : ''}
                        </p>
                        {renderAplicaciones(orden, internamiento)}
                        {orden.estado === 'activa' && (
                          <div className="mt-3 flex flex-wrap items-end gap-2">
                            <div className="min-w-[180px] flex-1">
                              <label className={etiqueta} htmlFor={`generar-hasta-${orden.id}`}>Generar tomas hasta</label>
                              <input
                                id={`generar-hasta-${orden.id}`} className={campo} type="datetime-local"
                                value={generarHasta[orden.id] ?? paraInputLocal(new Date(Date.now() + 48 * 3_600_000))}
                                onChange={(e) => setGenerarHasta({ ...generarHasta, [orden.id]: e.target.value })}
                              />
                            </div>
                            <button
                              type="button" className={botonSecundario} disabled={ocupado !== null}
                              onClick={() => void generarTomas(orden)}
                            >
                              {ocupado === `generar-${orden.id}` ? 'Generando…' : 'Generar tomas'}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {internamiento.estado === 'activo' && (
                    <>
                      {ordenParaInternamiento === internamiento.id ? (
                        <form
                          className="mt-3 grid grid-cols-1 gap-3 rounded-xl bg-surface-container p-3 dark:bg-slate-800 sm:grid-cols-2"
                          onSubmit={(e) => { e.preventDefault(); void guardarOrden(internamiento.id); }}
                        >
                          <div className="sm:col-span-2">
                            <span className={etiqueta}>Producto de inventario (opcional, descuenta lote FEFO)</span>
                            <SearchableProductSelect
                              products={productos}
                              selectedProductId={formOrden.productoId}
                              selectedProductName={formOrden.medicamento}
                              onSelectProduct={(seleccion) =>
                                setFormOrden({
                                  ...formOrden,
                                  productoId: seleccion.productId ?? '',
                                  medicamento: seleccion.productName,
                                })
                              }
                              placeholder="Buscar producto o escribir medicamento…"
                            />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="medicamento">Medicamento *</label>
                            <input id="medicamento" className={campo} value={formOrden.medicamento}
                              onChange={(e) => setFormOrden({ ...formOrden, medicamento: e.target.value })} />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="dosis">Dosis</label>
                            <input id="dosis" className={campo} value={formOrden.dosis}
                              onChange={(e) => setFormOrden({ ...formOrden, dosis: e.target.value })}
                              placeholder="Ej. 10 mg/kg" />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="cantidad-aplicacion">Cantidad por toma</label>
                            <input id="cantidad-aplicacion" className={campo} type="number" inputMode="decimal" min="0" step="any"
                              value={formOrden.cantidadPorAplicacion}
                              onChange={(e) => setFormOrden({ ...formOrden, cantidadPorAplicacion: e.target.value })}
                              placeholder="En la unidad del lote (ml, tableta…)" />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="via">Vía</label>
                            <select id="via" className={campo} value={formOrden.via}
                              onChange={(e) => setFormOrden({ ...formOrden, via: e.target.value as '' | ViaAdministracion })}>
                              <option value="">Sin especificar</option>
                              {(['oral', 'iv', 'im', 'sc', 'topica', 'oftalmica', 'otica', 'inhalada', 'otra'] as ViaAdministracion[]).map(
                                (via) => <option key={via} value={via}>{etiquetaDe(via)}</option>,
                              )}
                            </select>
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="frecuencia">Cada cuántas horas</label>
                            <input id="frecuencia" className={campo} type="number" inputMode="decimal" min="0" step="any"
                              value={formOrden.frecuenciaHoras}
                              onChange={(e) => setFormOrden({ ...formOrden, frecuenciaHoras: e.target.value })}
                              placeholder="Ej. 8" />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="inicio-orden">Inicio *</label>
                            <input id="inicio-orden" className={campo} type="datetime-local" value={formOrden.inicioEn}
                              onChange={(e) => setFormOrden({ ...formOrden, inicioEn: e.target.value })} />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="fin-orden">Fin (opcional)</label>
                            <input id="fin-orden" className={campo} type="datetime-local" value={formOrden.finEn}
                              onChange={(e) => setFormOrden({ ...formOrden, finEn: e.target.value })} />
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="indicaciones">Indicaciones</label>
                            <input id="indicaciones" className={campo} value={formOrden.indicaciones}
                              onChange={(e) => setFormOrden({ ...formOrden, indicaciones: e.target.value })} />
                          </div>
                          <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold sm:col-span-2">
                            <input type="checkbox" className="h-5 w-5 accent-[#2563EB]" checked={formOrden.generarTomas}
                              onChange={(e) => setFormOrden({ ...formOrden, generarTomas: e.target.checked })} />
                            Programar tomas de las próximas 48 horas al guardar
                          </label>
                          <div className="flex gap-2 sm:col-span-2">
                            <button type="submit" className={`${botonPrimario} flex-1`} disabled={ocupado !== null}>
                              {ocupado === 'crear-orden' ? 'Guardando…' : 'Guardar orden'}
                            </button>
                            <button type="button" className={botonSecundario} onClick={() => setOrdenParaInternamiento(null)}>
                              Cancelar
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button" className={`${botonSecundario} mt-3 w-full`}
                          onClick={() => setOrdenParaInternamiento(internamiento.id)}
                        >
                          <Plus size={16} /> Nueva orden de medicación
                        </button>
                      )}

                      {altaPara === internamiento.id ? (
                        <form
                          className="mt-3 grid grid-cols-1 gap-3 rounded-xl bg-surface-container p-3 dark:bg-slate-800 sm:grid-cols-2"
                          onSubmit={(e) => { e.preventDefault(); void darAlta(internamiento); }}
                        >
                          <div>
                            <label className={etiqueta} htmlFor="estado-alta">Cerrar internamiento como</label>
                            <select id="estado-alta" className={campo} value={formAlta.estado}
                              onChange={(e) => setFormAlta({ ...formAlta, estado: e.target.value as Exclude<EstadoInternamiento, 'activo'> })}>
                              <option value="alta">Alta</option>
                              <option value="trasladado">Trasladado</option>
                              <option value="fallecido">Fallecido</option>
                              <option value="cancelado">Cancelado</option>
                            </select>
                          </div>
                          <div>
                            <label className={etiqueta} htmlFor="notas-alta">Notas de cierre</label>
                            <input id="notas-alta" className={campo} value={formAlta.notas}
                              onChange={(e) => setFormAlta({ ...formAlta, notas: e.target.value })} />
                          </div>
                          {confirmando === `alta-${internamiento.id}` ? (
                            <div className="flex gap-2 sm:col-span-2">
                              <button type="submit" className={`${botonPrimario} flex-1`} disabled={ocupado !== null}>
                                {ocupado === `alta-${internamiento.id}` ? 'Cerrando…' : 'Sí, cerrar internamiento'}
                              </button>
                              <button type="button" className={botonSecundario} onClick={() => setConfirmando(null)}>
                                Volver
                              </button>
                            </div>
                          ) : (
                            <div className="flex gap-2 sm:col-span-2">
                              <button type="button" className={`${botonPrimario} flex-1`}
                                onClick={() => setConfirmando(`alta-${internamiento.id}`)}>
                                Cerrar internamiento
                              </button>
                              <button type="button" className={botonSecundario} onClick={() => setAltaPara(null)}>
                                Cancelar
                              </button>
                            </div>
                          )}
                        </form>
                      ) : (
                        <button
                          type="button" className={`${botonSecundario} mt-2 w-full`}
                          onClick={() => { setAltaPara(internamiento.id); setConfirmando(null); }}
                        >
                          Dar de alta / cerrar internamiento
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    );
  };

  // -------------------------------------------------------------------------
  // Lotes / FEFO
  // -------------------------------------------------------------------------

  const guardarLote = async () => {
    if (!formLote.productoId) return errorValidacion('Elige el producto del lote.');
    if (!formLote.lote.trim()) return errorValidacion('Escribe el número o clave del lote.');
    const cantidad = numeroOpcional(formLote.cantidadInicial);
    if (!cantidad || cantidad <= 0) return errorValidacion('La cantidad inicial debe ser mayor a cero.');
    const creado = await ejecutar(
      'crear-lote',
      () =>
        api.crearLote(
          {
            productoId: formLote.productoId,
            lote: formLote.lote.trim(),
            caducidad: limpio(formLote.caducidad),
            cantidadInicial: cantidad,
            unidad: formLote.unidad.trim() || 'pieza',
            costoUnitario: numeroOpcional(formLote.costoUnitario),
            proveedor: limpio(formLote.proveedor),
            notas: limpio(formLote.notas),
          },
          actor,
        ),
      `Lote ${formLote.lote.trim()} registrado.`,
    );
    if (creado !== null) {
      setMostrarFormLote(false);
      setFormLote({
        productoId: '', productoNombre: '', lote: '', caducidad: '', cantidadInicial: '',
        unidad: 'pieza', costoUnitario: '', proveedor: '', notas: '',
      });
    }
  };

  const descontarFefo = async () => {
    if (!formFefo.productoId) return errorValidacion('Elige el producto a descontar.');
    const cantidad = numeroOpcional(formFefo.cantidad);
    if (!cantidad || cantidad <= 0) return errorValidacion('La cantidad a descontar debe ser mayor a cero.');
    if (!formFefo.motivo.trim()) return errorValidacion('Escribe el motivo del descuento (queda en auditoría).');
    const disponible = lotes
      .filter((l) => l.productoId === formFefo.productoId && l.estado === 'activo')
      .reduce((suma, l) => suma + num(l.cantidadActual), 0);
    if (cantidad > disponible) {
      return errorValidacion(
        `Solo hay ${cantidadTexto(disponible)} disponible en lotes activos de ese producto.`,
      );
    }
    const hecho = await ejecutar(
      'descontar-fefo',
      () => api.descontarFefo(formFefo.productoId, cantidad, formFefo.motivo.trim(), actor),
      `Se descontaron ${cantidadTexto(cantidad)} de ${formFefo.productoNombre || 'el producto'} (primero el lote que caduca antes).`,
    );
    if (hecho !== null) {
      setMostrarFefo(false);
      setFormFefo({ productoId: '', productoNombre: '', cantidad: '', motivo: '' });
    }
  };

  const renderLotes = () => {
    const busqueda = busquedaLote.trim().toLowerCase();
    const visibles = lotes
      .filter((lote) => {
        const dias = diasHasta(lote.caducidad);
        if (filtroLote === 'vencidos' && !(dias !== null && dias < 0 && num(lote.cantidadActual) > 0)) return false;
        if (filtroLote === 'por_vencer' && !(dias !== null && dias >= 0 && dias <= 30 && num(lote.cantidadActual) > 0)) return false;
        if (filtroLote === 'activos' && lote.estado !== 'activo') return false;
        if (!busqueda) return true;
        return [nombreProducto(lote.productoId), lote.lote, lote.proveedor ?? '']
          .join(' ').toLowerCase().includes(busqueda);
      })
      .sort((a, b) => {
        const da = diasHasta(a.caducidad);
        const db = diasHasta(b.caducidad);
        if (da === null && db === null) return 0;
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db;
      });
    const vencidos = lotes.filter(
      (l) => num(l.cantidadActual) > 0 && (diasHasta(l.caducidad) ?? 1) < 0,
    ).length;

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${botonPrimario} flex-1 sm:flex-none`}
            onClick={() => { setMostrarFormLote((v) => !v); setMostrarFefo(false); }}>
            <Plus size={16} /> Nuevo lote
          </button>
          <button type="button" className={`${botonSecundario} flex-1 sm:flex-none`}
            onClick={() => { setMostrarFefo((v) => !v); setMostrarFormLote(false); setConfirmando(null); }}>
            Descuento FEFO
          </button>
        </div>

        {mostrarFormLote && (
          <form className={`${tarjeta} grid grid-cols-1 gap-3 sm:grid-cols-2`}
            onSubmit={(e) => { e.preventDefault(); void guardarLote(); }}>
            <div className="sm:col-span-2">
              <span className={etiqueta}>Producto *</span>
              <SearchableProductSelect
                products={productos}
                selectedProductId={formLote.productoId}
                selectedProductName={formLote.productoNombre}
                onSelectProduct={(seleccion) =>
                  setFormLote({ ...formLote, productoId: seleccion.productId ?? '', productoNombre: seleccion.productName })
                }
                placeholder="Buscar producto…"
              />
            </div>
            <div>
              <label className={etiqueta} htmlFor="clave-lote">Lote *</label>
              <input id="clave-lote" className={campo} value={formLote.lote}
                onChange={(e) => setFormLote({ ...formLote, lote: e.target.value })} placeholder="Ej. L-2026-014" />
            </div>
            <div>
              <label className={etiqueta} htmlFor="caducidad-lote">Caducidad</label>
              <input id="caducidad-lote" className={campo} type="date" value={formLote.caducidad}
                onChange={(e) => setFormLote({ ...formLote, caducidad: e.target.value })} />
            </div>
            <div>
              <label className={etiqueta} htmlFor="cantidad-lote">Cantidad inicial *</label>
              <input id="cantidad-lote" className={campo} type="number" inputMode="decimal" min="0" step="any"
                value={formLote.cantidadInicial}
                onChange={(e) => setFormLote({ ...formLote, cantidadInicial: e.target.value })}
                placeholder="Acepta fracciones: 2.5" />
            </div>
            <div>
              <label className={etiqueta} htmlFor="unidad-lote">Unidad</label>
              <select id="unidad-lote" className={campo} value={formLote.unidad}
                onChange={(e) => setFormLote({ ...formLote, unidad: e.target.value })}>
                {['pieza', 'ml', 'tableta', 'ampolleta', 'frasco', 'sobre', 'kg', 'g'].map((unidad) => (
                  <option key={unidad} value={unidad}>{unidad}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={etiqueta} htmlFor="costo-lote">Costo unitario</label>
              <input id="costo-lote" className={campo} type="number" inputMode="decimal" min="0" step="any"
                value={formLote.costoUnitario}
                onChange={(e) => setFormLote({ ...formLote, costoUnitario: e.target.value })} />
            </div>
            <div>
              <label className={etiqueta} htmlFor="proveedor-lote">Proveedor</label>
              <input id="proveedor-lote" className={campo} value={formLote.proveedor}
                onChange={(e) => setFormLote({ ...formLote, proveedor: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={etiqueta} htmlFor="notas-lote">Notas</label>
              <input id="notas-lote" className={campo} value={formLote.notas}
                onChange={(e) => setFormLote({ ...formLote, notas: e.target.value })} />
            </div>
            <button type="submit" className={`${botonPrimario} sm:col-span-2`} disabled={ocupado !== null}>
              {ocupado === 'crear-lote' ? 'Guardando…' : 'Registrar lote'}
            </button>
          </form>
        )}

        {mostrarFefo && (
          <form className={`${tarjeta} grid grid-cols-1 gap-3 sm:grid-cols-2`}
            onSubmit={(e) => { e.preventDefault(); void descontarFefo(); }}>
            <p className="text-sm opacity-80 sm:col-span-2">
              Descuenta del lote activo que caduca primero. El movimiento queda en auditoría y no se puede deshacer desde aquí.
            </p>
            <div className="sm:col-span-2">
              <span className={etiqueta}>Producto *</span>
              <SearchableProductSelect
                products={productos}
                selectedProductId={formFefo.productoId}
                selectedProductName={formFefo.productoNombre}
                onSelectProduct={(seleccion) =>
                  setFormFefo({ ...formFefo, productoId: seleccion.productId ?? '', productoNombre: seleccion.productName })
                }
                placeholder="Buscar producto…"
              />
              {formFefo.productoId && (
                <p className="mt-1 text-xs opacity-70">
                  Disponible en lotes activos:{' '}
                  {cantidadTexto(
                    lotes
                      .filter((l) => l.productoId === formFefo.productoId && l.estado === 'activo')
                      .reduce((suma, l) => suma + num(l.cantidadActual), 0),
                  )}
                </p>
              )}
            </div>
            <div>
              <label className={etiqueta} htmlFor="cantidad-fefo">Cantidad a descontar *</label>
              <input id="cantidad-fefo" className={campo} type="number" inputMode="decimal" min="0" step="any"
                value={formFefo.cantidad}
                onChange={(e) => setFormFefo({ ...formFefo, cantidad: e.target.value })} />
            </div>
            <div>
              <label className={etiqueta} htmlFor="motivo-fefo">Motivo *</label>
              <input id="motivo-fefo" className={campo} value={formFefo.motivo}
                onChange={(e) => setFormFefo({ ...formFefo, motivo: e.target.value })}
                placeholder="Ej. Uso en consulta, merma…" />
            </div>
            {confirmando === 'fefo' ? (
              <div className="flex gap-2 sm:col-span-2">
                <button type="submit" className={`${botonPrimario} flex-1`} disabled={ocupado !== null}>
                  {ocupado === 'descontar-fefo' ? 'Descontando…' : 'Sí, descontar ahora'}
                </button>
                <button type="button" className={botonSecundario} onClick={() => setConfirmando(null)}>Volver</button>
              </div>
            ) : (
              <button type="button" className={`${botonPrimario} sm:col-span-2`}
                onClick={() => setConfirmando('fefo')}>
                Descontar por FEFO
              </button>
            )}
          </form>
        )}

        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
          <input
            className={`${campo} mt-0 pl-9`} value={busquedaLote} aria-label="Buscar lote"
            onChange={(e) => setBusquedaLote(e.target.value)}
            placeholder="Buscar por producto, lote o proveedor…"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {([
            ['todos', `Todos (${lotes.length})`],
            ['vencidos', `Vencidos (${vencidos})`],
            ['por_vencer', `Por vencer 30 días (${lotesEnAlerta.length - vencidos})`],
            ['activos', 'Solo activos'],
          ] as const).map(([valor, texto]) => (
            <button key={valor} type="button"
              className={`${chipBase} ${filtroLote === valor ? chipActivo : chipInactivo}`}
              onClick={() => setFiltroLote(valor)}>
              {texto}
            </button>
          ))}
        </div>

        {avisoErrorConDatos('lotes', lotes.length > 0)}
        {estadoSeccion('lotes', visibles.length > 0,
          lotes.length === 0
            ? 'Aún no hay lotes registrados. Registra el primero con «Nuevo lote».'
            : 'Ningún lote coincide con la búsqueda o el filtro.')}

        {visibles.map((lote) => {
          const dias = diasHasta(lote.caducidad);
          const vencido = dias !== null && dias < 0 && num(lote.cantidadActual) > 0;
          const porVencer = dias !== null && dias >= 0 && dias <= 30 && num(lote.cantidadActual) > 0;
          return (
            <article key={lote.id} className={tarjeta}>
              <div className="flex flex-wrap items-center gap-2">
                <strong className="min-w-0 flex-1 text-base">{nombreProducto(lote.productoId)}</strong>
                <Insignia texto={etiquetaDe(lote.estado)} estado={lote.estado} />
                {vencido && <Insignia texto={`Venció hace ${Math.abs(dias)} día(s)`} estado="vencido" />}
                {porVencer && <Insignia texto={dias === 0 ? 'Caduca hoy' : `Caduca en ${dias} día(s)`} estado="pendiente" />}
              </div>
              <p className="mt-1 text-sm opacity-80">
                Lote {lote.lote} · {cantidadTexto(lote.cantidadActual)} de {cantidadTexto(lote.cantidadInicial)}{' '}
                {lote.unidad} · Caduca {fechaCorta(lote.caducidad)}
              </p>
              <p className="mt-0.5 text-xs opacity-60">
                {[
                  lote.proveedor ? `Proveedor: ${lote.proveedor}` : null,
                  lote.costoUnitario != null ? `Costo: ${dinero(lote.costoUnitario)}` : null,
                  lote.recibidoEn ? `Recibido ${fechaCorta(lote.recibidoEn)}` : null,
                  lote.notas,
                ].filter(Boolean).join(' · ')}
              </p>
            </article>
          );
        })}
      </div>
    );
  };

  // -------------------------------------------------------------------------
  // Laboratorio
  // -------------------------------------------------------------------------

  const guardarLabOrden = async () => {
    if (!formLab.pacienteId) return errorValidacion('Elige el paciente del estudio.');
    if (!formLab.estudio.trim()) return errorValidacion('Escribe el estudio solicitado.');
    const creada = await ejecutar<LabOrden>(
      'crear-lab-orden',
      () =>
        api.crearLabOrden(
          {
            pacienteId: formLab.pacienteId,
            internamientoId: limpio(formLab.internamientoId),
            cuentaId: limpio(formLab.cuentaId),
            estudio: formLab.estudio.trim(),
            laboratorioExterno: limpio(formLab.laboratorioExterno),
            notas: limpio(formLab.notas),
          },
          actor,
        ),
      'Orden de laboratorio solicitada.',
    );
    if (creada) {
      setMostrarFormLab(false);
      setFormLab({ pacienteId: '', estudio: '', laboratorioExterno: '', cuentaId: '', internamientoId: '', notas: '' });
      if (creada.id) {
        setLabAbierta(creada.id);
        void cargarResultados(creada.id);
      }
    }
  };

  const guardarResultado = async (ordenId: string) => {
    if (!formResultado.parametro.trim()) return errorValidacion('Escribe el parámetro (ej. Glucosa).');
    if (!formResultado.valor.trim()) return errorValidacion('Escribe el valor del resultado.');
    const numerico = parseFloat(formResultado.valor.replace(',', '.'));
    const creado = await ejecutar(
      'crear-lab-resultado',
      () =>
        api.crearLabResultado(
          {
            ordenId,
            parametro: formResultado.parametro.trim(),
            valor: formResultado.valor.trim(),
            valorNumerico: Number.isFinite(numerico) ? numerico : undefined,
            unidad: limpio(formResultado.unidad),
            rangoReferencia: limpio(formResultado.rangoReferencia),
            bandera: formResultado.bandera,
            notas: limpio(formResultado.notas),
          },
          actor,
        ),
      `Resultado de ${formResultado.parametro.trim()} registrado.`,
    );
    if (creado !== null) {
      setFormResultado({ parametro: '', valor: '', unidad: '', rangoReferencia: '', bandera: 'sin_bandera', notas: '' });
      void cargarResultados(ordenId);
    }
  };

  const renderLaboratorio = () => {
    const visibles = labOrdenes.filter((orden) => {
      if (filtroLab === 'pendientes') return ['solicitada', 'muestra_tomada', 'en_proceso'].includes(orden.estado);
      if (filtroLab === 'listas') return ['resultados_listos', 'entregada'].includes(orden.estado);
      return true;
    });
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {([
            ['todas', `Todas (${labOrdenes.length})`],
            ['pendientes', `Pendientes (${labPendientes.length})`],
            ['listas', 'Con resultados'],
          ] as const).map(([valor, texto]) => (
            <button key={valor} type="button"
              className={`${chipBase} ${filtroLab === valor ? chipActivo : chipInactivo}`}
              onClick={() => setFiltroLab(valor)}>
              {texto}
            </button>
          ))}
          <button type="button" className={`${botonPrimario} ml-auto`}
            onClick={() => setMostrarFormLab((v) => !v)}>
            <Plus size={16} /> Nuevo estudio
          </button>
        </div>

        {mostrarFormLab && (
          <form className={`${tarjeta} grid grid-cols-1 gap-3 sm:grid-cols-2`}
            onSubmit={(e) => { e.preventDefault(); void guardarLabOrden(); }}>
            <div className="sm:col-span-2">
              <span className={etiqueta}>Paciente *</span>
              <SearchablePatientSelect
                patients={pacientes}
                selectedPatientId={formLab.pacienteId}
                onSelectPatient={(pacienteId) => setFormLab({ ...formLab, pacienteId })}
                placeholder="Buscar paciente…"
              />
            </div>
            <div>
              <label className={etiqueta} htmlFor="estudio">Estudio *</label>
              <input id="estudio" className={campo} value={formLab.estudio}
                onChange={(e) => setFormLab({ ...formLab, estudio: e.target.value })}
                placeholder="Ej. Biometría hemática" />
            </div>
            <div>
              <label className={etiqueta} htmlFor="laboratorio-externo">Laboratorio externo</label>
              <input id="laboratorio-externo" className={campo} value={formLab.laboratorioExterno}
                onChange={(e) => setFormLab({ ...formLab, laboratorioExterno: e.target.value })}
                placeholder="Vacío si es interno" />
            </div>
            <div>
              <label className={etiqueta} htmlFor="internamiento-lab">Internamiento (opcional)</label>
              <select id="internamiento-lab" className={campo} value={formLab.internamientoId}
                onChange={(e) => setFormLab({ ...formLab, internamientoId: e.target.value })}>
                <option value="">Sin internamiento</option>
                {internamientosActivos.map((internamiento) => (
                  <option key={internamiento.id} value={internamiento.id}>
                    {nombrePaciente(internamiento.pacienteId)}
                    {internamiento.jaula ? ` · ${internamiento.jaula}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              {selectorCuenta(formLab.cuentaId,
                (cuentaId) => setFormLab({ ...formLab, cuentaId }), 'cuenta-lab')}
            </div>
            <div className="sm:col-span-2">
              <label className={etiqueta} htmlFor="notas-lab">Notas</label>
              <input id="notas-lab" className={campo} value={formLab.notas}
                onChange={(e) => setFormLab({ ...formLab, notas: e.target.value })} />
            </div>
            <button type="submit" className={`${botonPrimario} sm:col-span-2`} disabled={ocupado !== null}>
              {ocupado === 'crear-lab-orden' ? 'Guardando…' : 'Solicitar estudio'}
            </button>
          </form>
        )}

        {avisoErrorConDatos('laboratorio', labOrdenes.length > 0)}
        {estadoSeccion('laboratorio', visibles.length > 0,
          labOrdenes.length === 0
            ? 'Aún no hay estudios de laboratorio. Solicita el primero con «Nuevo estudio».'
            : 'Ningún estudio coincide con el filtro.')}

        {visibles.map((orden) => {
          const abierta = labAbierta === orden.id;
          const resultados = resultadosPorOrden[orden.id] ?? [];
          const criticos = resultados.filter((r) => r.bandera === 'critico').length;
          return (
            <article key={orden.id} className={tarjeta}>
              <button
                type="button" className="flex w-full items-start gap-2 text-left" aria-expanded={abierta}
                onClick={() => {
                  setLabAbierta(abierta ? null : orden.id);
                  setErrorDetalle(null);
                  if (!abierta) void cargarResultados(orden.id);
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-base">{orden.estudio}</strong>
                    <Insignia texto={etiquetaDe(orden.estado)} estado={orden.estado} />
                    {abierta && criticos > 0 && <Insignia texto={`${criticos} crítico(s)`} estado="critico" />}
                  </span>
                  <span className="mt-1 block text-sm opacity-80">{nombrePaciente(orden.pacienteId)}</span>
                  <span className="mt-0.5 block text-xs opacity-60">
                    Solicitado {fechaHora(orden.solicitadaEn)}
                    {orden.solicitadaPor ? ` por ${orden.solicitadaPor}` : ''}
                    {orden.laboratorioExterno ? ` · ${orden.laboratorioExterno}` : ' · Interno'}
                    {orden.cuentaId ? ` · ${folioCuenta(orden.cuentaId)}` : ''}
                  </span>
                </span>
                <ChevronDown size={20} className={`mt-1 shrink-0 transition ${abierta ? 'rotate-180' : ''}`} />
              </button>

              {abierta && (
                <div className="mt-3 border-t border-outline-variant pt-3">
                  {orden.notas && <p className="text-sm opacity-80">{orden.notas}</p>}
                  {cargandoDetalle === orden.id && <p className="mt-2 text-sm opacity-70">Cargando resultados…</p>}
                  {errorDetalle && cargandoDetalle !== orden.id && (
                    <p className="mt-2 rounded-xl bg-red-100 px-3 py-2 text-xs font-semibold text-red-900 dark:bg-red-900/40 dark:text-red-100" role="alert">
                      No se pudieron cargar los resultados: {errorDetalle}
                    </p>
                  )}
                  {resultados.length === 0 && cargandoDetalle !== orden.id && !errorDetalle && (
                    <p className="mt-2 text-sm opacity-70">Sin resultados capturados todavía.</p>
                  )}
                  {resultados.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full min-w-[420px] text-left text-sm">
                        <thead>
                          <tr className="border-b border-outline-variant text-xs uppercase tracking-wide opacity-60">
                            <th className="py-2 pr-2">Parámetro</th>
                            <th className="py-2 pr-2">Valor</th>
                            <th className="py-2 pr-2">Referencia</th>
                            <th className="py-2">Bandera</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resultados.map((resultado) => (
                            <tr key={resultado.id} className="border-b border-outline-variant/50">
                              <td className="py-2 pr-2 font-semibold">{resultado.parametro}</td>
                              <td className="py-2 pr-2">
                                {resultado.valor}{resultado.unidad ? ` ${resultado.unidad}` : ''}
                              </td>
                              <td className="py-2 pr-2 opacity-70">{resultado.rangoReferencia || '—'}</td>
                              <td className="py-2">
                                <Insignia texto={etiquetaDe(resultado.bandera)} estado={resultado.bandera} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <form
                    className="mt-3 grid grid-cols-1 gap-3 rounded-xl bg-surface-container p-3 dark:bg-slate-800 sm:grid-cols-2"
                    onSubmit={(e) => { e.preventDefault(); void guardarResultado(orden.id); }}
                  >
                    <div>
                      <label className={etiqueta} htmlFor={`parametro-${orden.id}`}>Parámetro *</label>
                      <input id={`parametro-${orden.id}`} className={campo} value={formResultado.parametro}
                        onChange={(e) => setFormResultado({ ...formResultado, parametro: e.target.value })}
                        placeholder="Ej. Glucosa" />
                    </div>
                    <div>
                      <label className={etiqueta} htmlFor={`valor-${orden.id}`}>Valor *</label>
                      <input id={`valor-${orden.id}`} className={campo} value={formResultado.valor}
                        onChange={(e) => setFormResultado({ ...formResultado, valor: e.target.value })}
                        placeholder="Ej. 110 o Positivo" />
                    </div>
                    <div>
                      <label className={etiqueta} htmlFor={`unidad-${orden.id}`}>Unidad</label>
                      <input id={`unidad-${orden.id}`} className={campo} value={formResultado.unidad}
                        onChange={(e) => setFormResultado({ ...formResultado, unidad: e.target.value })}
                        placeholder="Ej. mg/dL" />
                    </div>
                    <div>
                      <label className={etiqueta} htmlFor={`rango-${orden.id}`}>Rango de referencia</label>
                      <input id={`rango-${orden.id}`} className={campo} value={formResultado.rangoReferencia}
                        onChange={(e) => setFormResultado({ ...formResultado, rangoReferencia: e.target.value })}
                        placeholder="Ej. 70–140" />
                    </div>
                    <div>
                      <label className={etiqueta} htmlFor={`bandera-${orden.id}`}>Bandera</label>
                      <select id={`bandera-${orden.id}`} className={campo} value={formResultado.bandera}
                        onChange={(e) => setFormResultado({ ...formResultado, bandera: e.target.value as BanderaLab })}>
                        {(['sin_bandera', 'normal', 'alto', 'bajo', 'critico'] as BanderaLab[]).map((bandera) => (
                          <option key={bandera} value={bandera}>{etiquetaDe(bandera)}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={etiqueta} htmlFor={`notas-resultado-${orden.id}`}>Notas</label>
                      <input id={`notas-resultado-${orden.id}`} className={campo} value={formResultado.notas}
                        onChange={(e) => setFormResultado({ ...formResultado, notas: e.target.value })} />
                    </div>
                    <button type="submit" className={`${botonPrimario} sm:col-span-2`} disabled={ocupado !== null}>
                      {ocupado === 'crear-lab-resultado' ? 'Guardando…' : 'Agregar resultado'}
                    </button>
                  </form>
                </div>
              )}
            </article>
          );
        })}
      </div>
    );
  };

  // -------------------------------------------------------------------------
  // Devoluciones
  // -------------------------------------------------------------------------

  const totalDevolucion = detalleDevolucion.reduce(
    (suma, renglon) => suma + num(renglon.cantidad) * num(renglon.precioUnitario),
    0,
  );

  const actualizarRenglon = (clave: string, cambios: Partial<RenglonDevolucion>) =>
    setDetalleDevolucion((prev) =>
      prev.map((renglon) => {
        if (renglon.clave !== clave) return renglon;
        const actualizado = { ...renglon, ...cambios };
        // Solo lo sellado puede reingresar al inventario (regla de la 0010).
        if (actualizado.condicion !== 'sellado') actualizado.reingresaInventario = false;
        return actualizado;
      }),
    );

  const guardarDevolucion = async () => {
    if (!formDevolucion.motivo.trim()) return errorValidacion('Escribe el motivo de la devolución.');
    if (formDevolucion.metodoReembolso === 'credito_cuenta' && !formDevolucion.cuentaId) {
      return errorValidacion('El crédito a cuenta necesita elegir la cuenta de Caja abierta.');
    }
    for (const [indice, renglon] of detalleDevolucion.entries()) {
      if (!renglon.descripcion.trim()) {
        return errorValidacion(`Escribe la descripción del renglón ${indice + 1}.`);
      }
      if (num(renglon.cantidad) <= 0) {
        return errorValidacion(`La cantidad del renglón ${indice + 1} debe ser mayor a cero.`);
      }
      if (num(renglon.precioUnitario) < 0) {
        return errorValidacion(`El precio del renglón ${indice + 1} no puede ser negativo.`);
      }
    }
    const creada = await ejecutar(
      'crear-devolucion',
      () =>
        api.crearDevolucionConDetalle(
          {
            cuentaId: limpio(formDevolucion.cuentaId),
            pacienteId: limpio(formDevolucion.pacienteId),
            motivo: formDevolucion.motivo.trim(),
            metodoReembolso: formDevolucion.metodoReembolso,
            detalle: detalleDevolucion.map((renglon) => ({
              productoId: limpio(renglon.productoId),
              loteId: limpio(renglon.loteId),
              descripcion: renglon.descripcion.trim(),
              cantidad: num(renglon.cantidad),
              precioUnitario: num(renglon.precioUnitario),
              reingresaInventario: renglon.reingresaInventario,
              condicion: renglon.condicion,
            })),
          },
          actor,
        ),
      `Devolución registrada por ${dinero(totalDevolucion)}. Queda pendiente de completar.`,
    );
    if (creada !== null) {
      setMostrarFormDevolucion(false);
      setFormDevolucion({ pacienteId: '', cuentaId: '', motivo: '', metodoReembolso: 'sin_reembolso' });
      setDetalleDevolucion([renglonVacio()]);
    }
  };

  const completar = async (devolucion: Devolucion) => {
    await ejecutar(
      `completar-${devolucion.id}`,
      () => api.completarDevolucion(devolucion.id, actor),
      `Devolución completada (${dinero(devolucion.total)}). Se aplicó el reingreso y el reembolso que correspondan.`,
    );
  };

  const renderDevoluciones = () => (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm opacity-70">
          {devolucionesPorCompletar.length} por completar · Solo administración las completa.
        </p>
        <button type="button" className={`${botonPrimario} ml-auto`}
          onClick={() => setMostrarFormDevolucion((v) => !v)}>
          <Plus size={16} /> Nueva devolución
        </button>
      </div>

      {mostrarFormDevolucion && (
        <form className={`${tarjeta} grid grid-cols-1 gap-3 sm:grid-cols-2`}
          onSubmit={(e) => { e.preventDefault(); void guardarDevolucion(); }}>
          <div className="sm:col-span-2">
            <span className={etiqueta}>Paciente (opcional)</span>
            <SearchablePatientSelect
              patients={pacientes}
              selectedPatientId={formDevolucion.pacienteId}
              onSelectPatient={(pacienteId) => setFormDevolucion({ ...formDevolucion, pacienteId })}
              placeholder="Buscar paciente…"
            />
          </div>
          <div>
            {selectorCuenta(formDevolucion.cuentaId,
              (cuentaId) => setFormDevolucion({ ...formDevolucion, cuentaId }), 'cuenta-devolucion')}
          </div>
          <div>
            <label className={etiqueta} htmlFor="metodo-reembolso">Método de reembolso</label>
            <select id="metodo-reembolso" className={campo} value={formDevolucion.metodoReembolso}
              onChange={(e) => setFormDevolucion({ ...formDevolucion, metodoReembolso: e.target.value as MetodoReembolso })}>
              {(['sin_reembolso', 'efectivo', 'terminal', 'transferencia', 'credito_cuenta'] as MetodoReembolso[]).map(
                (metodo) => <option key={metodo} value={metodo}>{etiquetaDe(metodo)}</option>,
              )}
            </select>
            {formDevolucion.metodoReembolso === 'credito_cuenta' && (
              <p className="mt-1 text-xs opacity-60">
                Solo procede si la cuenta sigue abierta y el total no supera el saldo pendiente.
              </p>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className={etiqueta} htmlFor="motivo-devolucion">Motivo *</label>
            <input id="motivo-devolucion" className={campo} value={formDevolucion.motivo}
              onChange={(e) => setFormDevolucion({ ...formDevolucion, motivo: e.target.value })}
              placeholder="Ej. Producto equivocado, cambio de tratamiento…" />
          </div>

          <div className="flex flex-col gap-3 sm:col-span-2">
            <span className={etiqueta}>Renglones</span>
            {detalleDevolucion.map((renglon, indice) => {
              const lotesDelProducto = lotes.filter(
                (lote) => lote.productoId === renglon.productoId && lote.estado === 'activo',
              );
              return (
                <div key={renglon.clave} className="grid grid-cols-1 gap-3 rounded-xl border border-outline-variant p-3 sm:grid-cols-2">
                  <div className="flex items-center justify-between sm:col-span-2">
                    <strong className="text-sm">Renglón {indice + 1}</strong>
                    {detalleDevolucion.length > 1 && (
                      <button
                        type="button" className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-bold text-red-700 dark:text-red-300"
                        onClick={() => setDetalleDevolucion((prev) => prev.filter((r) => r.clave !== renglon.clave))}
                      >
                        <X size={14} /> Quitar
                      </button>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <span className={etiqueta}>Producto (opcional)</span>
                    <SearchableProductSelect
                      products={productos}
                      selectedProductId={renglon.productoId}
                      selectedProductName={renglon.productoNombre}
                      onSelectProduct={(seleccion) =>
                        actualizarRenglon(renglon.clave, {
                          productoId: seleccion.productId ?? '',
                          productoNombre: seleccion.productName,
                          descripcion: renglon.descripcion || seleccion.productName,
                          precioUnitario:
                            renglon.precioUnitario || (seleccion.price != null ? String(seleccion.price) : ''),
                          loteId: '',
                        })
                      }
                      placeholder="Buscar producto…"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={etiqueta} htmlFor={`descripcion-${renglon.clave}`}>Descripción *</label>
                    <input id={`descripcion-${renglon.clave}`} className={campo} value={renglon.descripcion}
                      onChange={(e) => actualizarRenglon(renglon.clave, { descripcion: e.target.value })} />
                  </div>
                  <div>
                    <label className={etiqueta} htmlFor={`cantidad-dev-${renglon.clave}`}>Cantidad *</label>
                    <input id={`cantidad-dev-${renglon.clave}`} className={campo} type="number" inputMode="decimal" min="0" step="any"
                      value={renglon.cantidad}
                      onChange={(e) => actualizarRenglon(renglon.clave, { cantidad: e.target.value })} />
                  </div>
                  <div>
                    <label className={etiqueta} htmlFor={`precio-dev-${renglon.clave}`}>Precio unitario</label>
                    <input id={`precio-dev-${renglon.clave}`} className={campo} type="number" inputMode="decimal" min="0" step="any"
                      value={renglon.precioUnitario}
                      onChange={(e) => actualizarRenglon(renglon.clave, { precioUnitario: e.target.value })} />
                  </div>
                  <div>
                    <label className={etiqueta} htmlFor={`condicion-${renglon.clave}`}>Condición</label>
                    <select id={`condicion-${renglon.clave}`} className={campo} value={renglon.condicion}
                      onChange={(e) => actualizarRenglon(renglon.clave, { condicion: e.target.value as CondicionDevolucion })}>
                      {(['sellado', 'abierto', 'danado', 'vencido', 'no_aplica'] as CondicionDevolucion[]).map(
                        (condicion) => <option key={condicion} value={condicion}>{etiquetaDe(condicion)}</option>,
                      )}
                    </select>
                  </div>
                  <div>
                    <label className={etiqueta} htmlFor={`lote-dev-${renglon.clave}`}>Lote de reingreso (opcional)</label>
                    <select id={`lote-dev-${renglon.clave}`} className={campo} value={renglon.loteId}
                      disabled={!renglon.productoId}
                      onChange={(e) => actualizarRenglon(renglon.clave, { loteId: e.target.value })}>
                      <option value="">Sin lote específico</option>
                      {lotesDelProducto.map((lote) => (
                        <option key={lote.id} value={lote.id}>
                          {lote.lote} · caduca {fechaCorta(lote.caducidad)} · {cantidadTexto(lote.cantidadActual)} {lote.unidad}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold sm:col-span-2">
                    <input
                      type="checkbox" className="h-5 w-5 accent-[#2563EB]"
                      checked={renglon.reingresaInventario}
                      disabled={renglon.condicion !== 'sellado'}
                      onChange={(e) => actualizarRenglon(renglon.clave, { reingresaInventario: e.target.checked })}
                    />
                    Reingresa al inventario al completar
                    {renglon.condicion !== 'sellado' && (
                      <span className="font-normal opacity-60">(solo si está sellado)</span>
                    )}
                  </label>
                  <p className="text-right text-sm font-semibold sm:col-span-2">
                    Subtotal: {dinero(num(renglon.cantidad) * num(renglon.precioUnitario))}
                  </p>
                </div>
              );
            })}
            <button type="button" className={botonSecundario}
              onClick={() => setDetalleDevolucion((prev) => [...prev, renglonVacio()])}>
              <Plus size={16} /> Agregar renglón
            </button>
            <p className="text-right text-base font-bold">Total: {dinero(totalDevolucion)}</p>
          </div>

          <button type="submit" className={`${botonPrimario} sm:col-span-2`} disabled={ocupado !== null}>
            {ocupado === 'crear-devolucion' ? 'Guardando…' : 'Registrar devolución'}
          </button>
        </form>
      )}

      {avisoErrorConDatos('devoluciones', devoluciones.length > 0)}
      {estadoSeccion('devoluciones', devoluciones.length > 0,
        'Aún no hay devoluciones registradas.')}

      {devoluciones.map((devolucion) => {
        const porCompletar = ['registrada', 'aprobada'].includes(devolucion.estado);
        return (
          <article key={devolucion.id} className={tarjeta}>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="min-w-0 flex-1 text-base">{devolucion.motivo}</strong>
              <Insignia texto={etiquetaDe(devolucion.estado)} estado={devolucion.estado} />
              <strong>{dinero(devolucion.total)}</strong>
            </div>
            <p className="mt-1 text-sm opacity-80">
              {devolucion.pacienteId ? nombrePaciente(devolucion.pacienteId) : 'Sin paciente'} ·{' '}
              {folioCuenta(devolucion.cuentaId)} · {etiquetaDe(devolucion.metodoReembolso)}
            </p>
            <p className="mt-0.5 text-xs opacity-60">
              {fechaHora(devolucion.createdAt || devolucion.creadaEn)}
              {devolucion.creadoPor ? ` · Registró ${devolucion.creadoPor}` : ''}
            </p>
            {devolucion.detalle && devolucion.detalle.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 border-t border-outline-variant pt-2 text-sm">
                {devolucion.detalle.map((renglon, indice) => (
                  <li key={renglon.id ?? indice} className="flex flex-wrap gap-x-2">
                    <span className="min-w-0 flex-1">
                      {cantidadTexto(renglon.cantidad)} × {renglon.descripcion}
                      <span className="opacity-60">
                        {' '}· {etiquetaDe(renglon.condicion)}
                        {renglon.reingresaInventario ? ' · reingresa' : ''}
                      </span>
                    </span>
                    <span className="font-semibold">
                      {dinero(renglon.subtotal ?? num(renglon.cantidad) * num(renglon.precioUnitario))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {porCompletar && (
              esAdmin ? (
                confirmando === `completar-${devolucion.id}` ? (
                  <div className="mt-3 flex gap-2">
                    <button type="button" className={`${botonPrimario} flex-1`} disabled={ocupado !== null}
                      onClick={() => void completar(devolucion)}>
                      {ocupado === `completar-${devolucion.id}`
                        ? 'Completando…'
                        : 'Sí, completar (reingreso y reembolso)'}
                    </button>
                    <button type="button" className={botonSecundario} onClick={() => setConfirmando(null)}>
                      Volver
                    </button>
                  </div>
                ) : (
                  <button type="button" className={`${botonPrimario} mt-3 w-full`}
                    onClick={() => setConfirmando(`completar-${devolucion.id}`)}>
                    Completar devolución
                  </button>
                )
              ) : (
                <p className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
                  Pendiente de que administración la complete (reingreso a lote y reembolso).
                </p>
              )
            )}
          </article>
        );
      })}
    </div>
  );

  // -------------------------------------------------------------------------
  // Estructura
  // -------------------------------------------------------------------------

  return (
    <section className="mx-auto w-full max-w-3xl pb-24" aria-label="Módulos profesionales">
      <header className="mb-3 flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">Módulos profesionales</h1>
          <p className="text-sm opacity-70">
            Hospitalización, lotes, laboratorio y devoluciones · Registrando como {actor}
          </p>
          {ultimaActualizacion && (
            <p className="text-xs opacity-50">
              Actualizado {fechaHora(ultimaActualizacion.toISOString())} · se refresca solo cada 30 segundos
            </p>
          )}
        </div>
        <button
          type="button" className={botonSecundario} disabled={actualizando}
          onClick={() => void refrescar()} aria-label="Actualizar ahora"
        >
          <RefreshCw size={16} className={actualizando ? 'animate-spin' : ''} />
          {actualizando ? 'Actualizando…' : 'Actualizar'}
        </button>
      </header>

      {mensaje && (
        <div
          role={mensaje.tipo === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`mb-3 flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ${
            mensaje.tipo === 'ok'
              ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100'
              : 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100'
          }`}
        >
          {mensaje.tipo === 'ok' ? <CheckCircle2 size={18} className="mt-0.5 shrink-0" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0" />}
          <span className="min-w-0 flex-1">{mensaje.texto}</span>
          <button type="button" aria-label="Cerrar aviso" className="shrink-0 rounded-lg p-1" onClick={() => setMensaje(null)}>
            <X size={16} />
          </button>
        </div>
      )}

      <nav
        role="tablist" aria-label="Secciones de módulos profesionales"
        className="sticky top-0 z-10 -mx-1 mb-3 grid grid-cols-4 gap-1 rounded-2xl border border-outline-variant bg-surface-container-lowest/95 p-1 backdrop-blur dark:bg-slate-900/95"
      >
        {pestanas.map((item) => (
          <button
            key={item.id} type="button" role="tab" aria-selected={pestana === item.id}
            className={`relative flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold leading-tight transition sm:text-xs ${
              pestana === item.id ? 'bg-[#2563EB] text-white' : 'opacity-80 hover:bg-surface-container dark:hover:bg-slate-800'
            }`}
            onClick={() => setPestana(item.id)}
          >
            {item.icono}
            <span className="max-w-full truncate">{item.texto}</span>
            {item.contador > 0 && (
              <span
                className={`absolute right-1 top-1 inline-flex min-w-[20px] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                  pestana === item.id ? 'bg-white text-[#2563EB]' : 'bg-[#2563EB] text-white'
                }`}
                aria-label={`${item.contador} en atención`}
              >
                {item.contador}
              </span>
            )}
          </button>
        ))}
      </nav>

      {pestana === 'hospitalizacion' && renderHospitalizacion()}
      {pestana === 'lotes' && renderLotes()}
      {pestana === 'laboratorio' && renderLaboratorio()}
      {pestana === 'devoluciones' && renderDevoluciones()}
    </section>
  );
};

export default Modulos0010View;
