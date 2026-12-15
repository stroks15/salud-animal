// ============================================================================
// Reporte de trabajadores (SOLO Administrador) — Fase 4 del Prompt Maestro.
// Historial día a día por trabajador: cuentas cobradas, canceladas con
// motivo, registros de "Borrar y cerrar" y cortes con diferencia.
// Reporte semanal por trabajador, filtros por trabajador/fecha/tipo de
// evento, exportación a CSV y marcado de eventos sospechosos.
//
// Los registros de "Borrar y cerrar" NO aparecen en ninguna vista del
// trabajador: solo existen aquí. Si el rol no es Administrador, la vista
// muestra un aviso de acceso restringido y ningún dato.
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { loadSavedUserSession } from '../../domain/services/authService';
import { isSupabaseConfigured } from '../../domain/supabaseClient';
import {
  esEventoSospechoso,
  puedeVerReporteTrabajadores,
  resumirSemanaTrabajador
} from '../../domain/services/posService';
import {
  obtenerCortesPos,
  obtenerCuentasPos,
  obtenerRegistrosBorradoPos
} from '../../domain/services/posSupabase';
import { UMBRAL_MONTO_ALTO_MXN, type PosEventoTrabajador } from '../../domain/posTypes';
import { formatMXN, formatDateMX } from '../../config/clinic';
import { exportToCsv, type CsvColumn } from '../../utils/csvExport';

type FiltroTipo = 'todos' | 'cuenta_cobrada' | 'cuenta_cancelada' | 'borrar_y_cerrar' | 'corte_con_diferencia';

const TIPO_LABEL: Record<PosEventoTrabajador['tipo'], string> = {
  cuenta_cobrada: 'Cuenta cobrada',
  cuenta_cancelada: 'Cuenta cancelada',
  borrar_y_cerrar: 'Borrar y cerrar',
  corte_con_diferencia: 'Corte con diferencia',
  retiro: 'Retiro'
};

export const ReporteTrabajadoresView: React.FC = () => {
  const sesion = loadSavedUserSession();
  const rol = sesion?.role || 'Recepcion';
  const esAdmin = puedeVerReporteTrabajadores(rol);

  const [eventos, setEventos] = useState<PosEventoTrabajador[]>([]);
  const [cargando, setCargando] = useState(true);
  const [filtroTrabajador, setFiltroTrabajador] = useState('todos');
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>('todos');
  const [filtroFecha, setFiltroFecha] = useState('');

  useEffect(() => {
    if (!esAdmin) {
      setCargando(false);
      return;
    }
    let cancelado = false;
    Promise.all([obtenerCuentasPos(), obtenerRegistrosBorradoPos(), obtenerCortesPos()])
      .then(([cuentas, borrados, cortes]) => {
        if (cancelado) return;
        const lista: PosEventoTrabajador[] = [];
        cuentas.forEach((c) => {
          const fecha = (c.cerradaEn || c.createdAt || '').substring(0, 10);
          if (c.estado === 'cobrada') {
            lista.push({
              tipo: 'cuenta_cobrada',
              fecha,
              trabajador: c.trabajador,
              folio: c.folio,
              paciente: c.patientName,
              monto: c.totalCobrado
            });
          } else if (c.estado === 'cancelada') {
            lista.push({
              tipo: 'cuenta_cancelada',
              fecha,
              trabajador: c.trabajador,
              folio: c.folio,
              paciente: c.patientName,
              monto: c.totalEsperado,
              motivo: c.motivoCancelacion || ''
            });
          }
        });
        borrados.forEach((b) => {
          const fecha = (b.cierreEn || '').substring(0, 10);
          lista.push({
            tipo: 'borrar_y_cerrar',
            fecha,
            trabajador: b.usuario,
            folio: b.snapshot.folioCuenta || b.cuentaId || '',
            paciente: b.snapshot.paciente,
            monto: b.montoTotalEsperado,
            inicioEn: b.inicioEn,
            cierreEn: b.cierreEn,
            sospechoso: b.montoTotalEsperado >= UMBRAL_MONTO_ALTO_MXN
          });
        });
        cortes.forEach((corte) => {
          if (corte.diferencia === 0) return;
          lista.push({
            tipo: 'corte_con_diferencia',
            fecha: (corte.createdAt || '').substring(0, 10),
            trabajador: corte.cerradoPor,
            folio: corte.turnoCajaId,
            monto: corte.esperadoEfectivo,
            diferencia: corte.diferencia,
            sospechoso: Math.abs(corte.diferencia) >= UMBRAL_MONTO_ALTO_MXN
          });
        });
        // Marca de sospechoso por cancelaciones acumuladas en la semana.
        const cancelacionesPorTrabajador = new Map<string, number>();
        lista
          .filter((e) => e.tipo === 'cuenta_cancelada')
          .forEach((e) => cancelacionesPorTrabajador.set(e.trabajador, (cancelacionesPorTrabajador.get(e.trabajador) || 0) + 1));
        const conSospecha = lista.map((e) => {
          if (e.tipo === 'cuenta_cancelada') {
            return {
              ...e,
              sospechoso: esEventoSospechoso(e, cancelacionesPorTrabajador.get(e.trabajador) || 0)
            };
          }
          return e;
        });
        setEventos(conSospecha.sort((a, b) => b.fecha.localeCompare(a.fecha)));
        setCargando(false);
      })
      .catch(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [esAdmin]);

  const trabajadores = useMemo(
    () => [...new Set(eventos.map((e) => e.trabajador))].sort(),
    [eventos]
  );

  const eventosFiltrados = useMemo(
    () =>
      eventos.filter((e) => {
        if (filtroTrabajador !== 'todos' && e.trabajador !== filtroTrabajador) return false;
        if (filtroTipo !== 'todos' && e.tipo !== filtroTipo) return false;
        if (filtroFecha && e.fecha !== filtroFecha) return false;
        return true;
      }),
    [eventos, filtroTrabajador, filtroTipo, filtroFecha]
  );

  const resumenSemanal = useMemo(
    () => trabajadores.map((t) => resumirSemanaTrabajador(t, eventos)),
    [trabajadores, eventos]
  );

  const handleExportCsv = () => {
    const columnas: CsvColumn<PosEventoTrabajador>[] = [
      { header: 'Fecha', value: (r) => formatDateMX(r.fecha) },
      { header: 'Trabajador', value: (r) => r.trabajador },
      { header: 'Tipo de evento', value: (r) => TIPO_LABEL[r.tipo] },
      { header: 'Folio', value: (r) => r.folio },
      { header: 'Paciente', value: (r) => ('paciente' in r ? r.paciente || '' : '') },
      { header: 'Monto (MXN)', value: (r) => r.monto },
      {
        header: 'Detalle',
        value: (r) => {
          if (r.tipo === 'cuenta_cancelada') return `Motivo: ${r.motivo}`;
          if (r.tipo === 'borrar_y_cerrar') return `Inicio ${r.inicioEn} · Cierre ${r.cierreEn}`;
          if (r.tipo === 'corte_con_diferencia') return `Diferencia: ${r.diferencia}`;
          return '';
        }
      },
      { header: 'Sospechoso', value: (r) => ('sospechoso' in r && r.sospechoso ? 'Sí' : 'No') }
    ];
    exportToCsv('reporte-trabajadores', columnas, eventosFiltrados);
  };

  if (!esAdmin) {
    return (
      <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
        <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
          Cobros — Reporte de trabajadores
        </h1>
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
          <p className="text-xs text-slate-600 font-medium">
            Acceso restringido: el reporte de trabajadores y la auditoría solo los ve el Administrador.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
      <div className="flex items-center justify-between flex-wrap gap-sm">
        <div>
          <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
            Cobros — Reporte de trabajadores
          </h1>
          <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
            Solo Administrador. Los registros de "Borrar y cerrar" solo existen aquí: ningún trabajador los ve.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer"
        >
          Exportar CSV
        </button>
      </div>

      {!isSupabaseConfigured && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 text-xs font-medium">
          Supabase no está configurado o la migración 0005 no está aplicada: el reporte está vacío hasta que los
          movimientos POS se guarden en la base de datos.
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        Umbral provisional de "monto alto": {formatMXN(UMBRAL_MONTO_ALTO_MXN)} (P7, pendiente de confirmar por Edgar).
        La exportación a PDF queda como seguimiento (Fase 4): por ahora el reporte se exporta a CSV.
      </p>

      {/* Resumen semanal por trabajador */}
      <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
        <h2 className="font-headline-sm text-sm font-semibold text-slate-900 mb-2">Resumen semanal por trabajador</h2>
        {resumenSemanal.length === 0 ? (
          <p className="text-xs text-slate-500">Sin eventos registrados en el periodo.</p>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 text-[11px]">
                  <th className="p-sm px-md">Trabajador</th>
                  <th className="p-sm px-md text-right">Cobradas</th>
                  <th className="p-sm px-md text-right">Monto cobrado</th>
                  <th className="p-sm px-md text-right">Canceladas</th>
                  <th className="p-sm px-md text-right">Borrar y cerrar</th>
                  <th className="p-sm px-md text-right">Monto borrado</th>
                  <th className="p-sm px-md text-right">Dif. caja</th>
                  <th className="p-sm px-md text-right">Sospechosos</th>
                </tr>
              </thead>
              <tbody>
                {resumenSemanal.map((r) => (
                  <tr key={r.trabajador} className="border-b border-slate-200">
                    <td className="p-sm px-md font-semibold">{r.trabajador}</td>
                    <td className="p-sm px-md text-right">{r.cuentasCobradas}</td>
                    <td className="p-sm px-md text-right">{formatMXN(r.montoCobrado)}</td>
                    <td className="p-sm px-md text-right">{r.cuentasCanceladas}</td>
                    <td className="p-sm px-md text-right">{r.intentosBorrado}</td>
                    <td className="p-sm px-md text-right">{formatMXN(r.montoBorrado)}</td>
                    <td className="p-sm px-md text-right">{formatMXN(r.diferenciaCaja)}</td>
                    <td className="p-sm px-md text-right font-bold text-red-700">{r.eventosSospechosos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Filtros */}
      <div className="flex gap-xs flex-wrap">
        <select
          value={filtroTrabajador}
          onChange={(e) => setFiltroTrabajador(e.target.value)}
          className="bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold cursor-pointer"
        >
          <option value="todos">Todos los trabajadores</option>
          {trabajadores.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          value={filtroTipo}
          onChange={(e) => setFiltroTipo(e.target.value as FiltroTipo)}
          className="bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold cursor-pointer"
        >
          <option value="todos">Todos los eventos</option>
          <option value="cuenta_cobrada">Cuentas cobradas</option>
          <option value="cuenta_cancelada">Cuentas canceladas</option>
          <option value="borrar_y_cerrar">Borrar y cerrar</option>
          <option value="corte_con_diferencia">Cortes con diferencia</option>
        </select>
        <input
          type="date"
          value={filtroFecha}
          onChange={(e) => setFiltroFecha(e.target.value)}
          className="bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold"
        />
      </div>

      {/* Historial */}
      <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 text-[11px]">
                <th className="p-sm px-md">Fecha</th>
                <th className="p-sm px-md">Trabajador</th>
                <th className="p-sm px-md">Evento</th>
                <th className="p-sm px-md">Folio</th>
                <th className="p-sm px-md">Paciente</th>
                <th className="p-sm px-md text-right">Monto</th>
                <th className="p-sm px-md">Detalle</th>
                <th className="p-sm px-md text-center">Sospechoso</th>
              </tr>
            </thead>
            <tbody>
              {cargando ? (
                <tr><td colSpan={8} className="p-md text-center text-slate-500">Cargando eventos...</td></tr>
              ) : eventosFiltrados.length === 0 ? (
                <tr><td colSpan={8} className="p-md text-center text-slate-500">Sin eventos para los filtros elegidos.</td></tr>
              ) : (
                eventosFiltrados.map((e, idx) => (
                  <tr key={`${e.tipo}-${e.folio}-${idx}`} className="border-b border-slate-200">
                    <td className="p-sm px-md">{formatDateMX(e.fecha)}</td>
                    <td className="p-sm px-md font-semibold">{e.trabajador}</td>
                    <td className="p-sm px-md">{TIPO_LABEL[e.tipo]}</td>
                    <td className="p-sm px-md">{e.folio}</td>
                    <td className="p-sm px-md">{'paciente' in e ? e.paciente || '' : ''}</td>
                    <td className="p-sm px-md text-right font-semibold">{formatMXN(e.monto)}</td>
                    <td className="p-sm px-md text-slate-600">
                      {e.tipo === 'cuenta_cancelada' ? `Motivo: ${e.motivo}` : ''}
                      {e.tipo === 'borrar_y_cerrar' ? `Inicio ${formatDateMX(e.inicioEn)} · Cierre ${formatDateMX(e.cierreEn)}` : ''}
                      {e.tipo === 'corte_con_diferencia' ? `Diferencia: ${formatMXN(e.diferencia)}` : ''}
                    </td>
                    <td className="p-sm px-md text-center">
                      {'sospechoso' in e && e.sospechoso ? (
                        <span className="bg-red-100 text-red-700 font-bold px-2 py-0.5 rounded-full text-[10px]">Sospechoso</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
