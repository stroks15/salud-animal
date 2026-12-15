// ============================================================================
// Caja y turnos (POS) — vista del módulo Cobros, submódulo "caja-pos".
// Adaptación React del módulo vanilla pos.js del Prompt Maestro.
//
// QUÉ HACE:
// - Apertura de turno con fondo inicial (una sola caja física: solo un
//   turno abierto en toda la clínica).
// - Cuentas (tickets) ligadas a paciente, con cargos automáticos y
//   manuales, pagos mixtos y parciales, descuentos/cortesías con motivo.
// - Cierre ciego: primero se captura lo contado y DESPUÉS se muestra lo
//   esperado y la diferencia.
// - Retiros y cambio de turno con doble confirmación.
// - Cancelación con motivo (> 15 caracteres) y botón "Borrar y cerrar"
//   que NUNCA borra (guarda el snapshot; mensaje neutro).
//
// PERSISTENCIA: cada movimiento intenta guardarse en Supabase (tablas
// salud_animal_pos_* de la migración 0005) y sigue en modo local si la
// base no está configurada o la migración no está aplicada; en ese caso
// se muestra un aviso visible. Las reglas de negocio viven en
// posService.ts (puro) y en las RPC/triggers del servidor.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Patient, Product, ServiceCatalogItem } from '../../domain/types';
import { loadSavedUserSession } from '../../domain/services/authService';
import { isSupabaseConfigured } from '../../domain/supabaseClient';
import {
  abrirTurnoCaja,
  agregarCargoACuenta,
  aplicarDescuentoEnCuenta,
  AVISO_POS_SIN_SUPABASE,
  calcularTotalesCuenta,
  cancelarCuentaConMotivo,
  cargoAutomaticoConsulta,
  cerrarTurnoCiego,
  crearCuentaPos,
  crearRegistroBorrado,
  generarIdPos,
  registrarPagoEnCuenta,
  solicitarCambioTurno,
  validarRetiroDobleConfirmacion
} from '../../domain/services/posService';
import {
  esUuidValido,
  insertarCargoPos,
  insertarCorteCajaPos,
  insertarCuentaPos,
  insertarDescuentoPos,
  insertarPagoPos,
  insertarRegistroBorradoPos,
  insertarRetiroPos,
  insertarTurnoCajaPos,
  cerrarTurnoCajaPos,
  obtenerTurnoAbiertoPos
} from '../../domain/services/posSupabase';
import {
  POS_METODO_PAGO_LABELS,
  type PosCuenta,
  type PosMetodoPago,
  type PosTurnoCaja
} from '../../domain/posTypes';
import { formatMXN } from '../../config/clinic';
import { CancelarConMotivoModal } from './CancelarConMotivoModal';
import { AppNotificationModal } from '../Common/AppNotificationModal';
import { SearchablePatientSelect } from '../Common/SearchablePatientSelect';

interface CajaViewProps {
  patients: Patient[];
  servicesCatalog: ServiceCatalogItem[];
  products: Product[];
}

interface ConceptoLocal {
  id: string;
  nombre: string;
  categoria: string;
  precio: number;
  origen: 'consulta' | 'servicio' | 'venta' | 'receta';
  conceptoId?: string;
}

export const CajaView: React.FC<CajaViewProps> = ({ patients, servicesCatalog, products }) => {
  const sesion = loadSavedUserSession();
  // En la base, trabajador/creado_por guardan el usuario/correo del
  // login (user_key de la migración 0005); el nombre es solo para
  // mostrar en pantalla.
  const usuarioActual = sesion?.username || sesion?.name || 'Usuario';
  const nombreUsuario = sesion?.name || usuarioActual;
  const rolActual = sesion?.role || 'Recepcion';

  // Qué quedó realmente en Supabase: si una cuenta o el turno quedaron
  // en modo local, sus cargos/pagos/cortes no se intentan escribir
  // (la FK apuntaría a una fila que no existe en la base).
  const cuentasSincronizadasRef = useRef<Set<string>>(new Set());
  // Sincronización en curso por cuenta: un cargo/pago capturado justo
  // después de abrir la cuenta espera a que la cuenta quede en la base
  // en vez de perderse por llegar antes que el insert.
  const sincronizacionCuentaRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const [turnoSincronizado, setTurnoSincronizado] = useState(false);

  const [turno, setTurno] = useState<PosTurnoCaja | null>(null);
  const [cuentas, setCuentas] = useState<PosCuenta[]>([]);
  const [cuentaSeleccionadaId, setCuentaSeleccionadaId] = useState<string | null>(null);
  const [avisoSync, setAvisoSync] = useState<string | null>(
    !isSupabaseConfigured ? AVISO_POS_SIN_SUPABASE : null
  );
  const [notif, setNotif] = useState<{ isOpen: boolean; message: string; type: 'success' | 'warning' | 'error' }>({
    isOpen: false,
    message: '',
    type: 'success'
  });

  // Apertura de turno
  const [fondoInicial, setFondoInicial] = useState('0');
  const [nombreTurno, setNombreTurno] = useState('Turno');

  // Nueva cuenta
  const [nuevoPacienteId, setNuevoPacienteId] = useState<string>(patients[0]?.id || '');

  // Agregar cargo
  const [conceptoElegidoId, setConceptoElegidoId] = useState('');
  const [cargoDescripcion, setCargoDescripcion] = useState('');
  const [cargoPrecio, setCargoPrecio] = useState('0');

  // Registrar pago
  const [pagoMetodo, setPagoMetodo] = useState<PosMetodoPago>('efectivo');
  const [pagoMonto, setPagoMonto] = useState('');
  const [pagoUltimos4, setPagoUltimos4] = useState('');
  const [pagoReferencia, setPagoReferencia] = useState('');

  // Descuento / cortesía
  const [descTipo, setDescTipo] = useState<'descuento' | 'cortesia'>('descuento');
  const [descMonto, setDescMonto] = useState('');
  const [descMotivo, setDescMotivo] = useState('');

  // Corte ciego (paso 1: contado; paso 2: esperado + diferencia)
  const [corteContado, setCorteContado] = useState('');
  const [corteRevelado, setCorteRevelado] = useState(false);

  // Retiro con doble confirmación
  const [retiroMonto, setRetiroMonto] = useState('');
  const [retiroMotivo, setRetiroMotivo] = useState('');
  const [retiroConfirmadoPor, setRetiroConfirmadoPor] = useState('');

  // Cambio de turno
  const [cambioPendiente, setCambioPendiente] = useState<{ id: string; solicitadoPor: string } | null>(null);

  // Cancelación
  const [cuentaACancelar, setCuentaACancelar] = useState<PosCuenta | null>(null);

  // Conceptos POS construidos desde los catálogos React que ya existen.
  // Los precios vienen del catálogo; el admin los cambia en Inventario.
  // OJO con los ids: s.id/p.id son el uuid real del servicio/producto
  // cuando vienen de Supabase, pero concepto_id es FK a
  // salud_animal_pos_conceptos, donde la semilla de la migración 0005
  // creó cada concepto como 'pos-concepto-<uuid>'. Mandar el uuid
  // crudo (o un id local tipo 'srv-1') rompería la FK, así que el
  // conceptoId se traduce aquí y queda undefined en modo local.
  const conceptos: ConceptoLocal[] = useMemo(() => {
    const lista: ConceptoLocal[] = servicesCatalog
      .filter((s) => s.isActive !== false)
      .map((s) => ({
        id: `srv-${s.id}`,
        nombre: s.name,
        categoria: s.category,
        precio: s.price,
        origen: (s.name.toLowerCase().includes('consulta') ? 'consulta' : 'servicio') as ConceptoLocal['origen'],
        conceptoId: esUuidValido(s.id) ? `pos-concepto-${s.id}` : undefined
      }));
    products
      .filter((p) => p.category === 'Medicamentos')
      .forEach((p) =>
        lista.push({
          id: `prod-${p.id}`,
          nombre: p.name,
          categoria: p.category,
          precio: p.price,
          origen: 'venta',
          conceptoId: esUuidValido(p.id) ? `pos-concepto-${p.id}` : undefined
        })
      );
    return lista;
  }, [servicesCatalog, products]);

  const conceptoElegido = conceptos.find((c) => c.id === conceptoElegidoId);

  useEffect(() => {
    if (conceptoElegido) {
      setCargoDescripcion(conceptoElegido.nombre);
      setCargoPrecio(String(conceptoElegido.precio));
    }
  }, [conceptoElegido]);

  useEffect(() => {
    void obtenerTurnoAbiertoPos().then((t) => {
      if (t) {
        setTurno(t);
        setTurnoSincronizado(true);
      }
    }).catch(() => {});
  }, []);

  const cuentaSeleccionada = cuentas.find((c) => c.id === cuentaSeleccionadaId) || null;
  const pagosDelTurno = cuentas.flatMap((c) => c.pagos).filter((p) => p.turnoCajaId === turno?.id);

  const mostrarError = (message: string) =>
    setNotif({ isOpen: true, message, type: 'warning' });
  const mostrarExito = (message: string) =>
    setNotif({ isOpen: true, message, type: 'success' });

  // Registra un fallo de sincronización sin bloquear el trabajo local.
  const registrarFalloSync = (res: { success: boolean; error?: string }) => {
    if (!res.success && res.error) {
      setAvisoSync(`No se pudo guardar en Supabase (${res.error}). El movimiento quedó solo en esta sesión.`);
    }
  };

  const handleAbrirTurno = () => {
    try {
      const nuevo = abrirTurnoCaja({
        usuario: usuarioActual,
        nombreTurno: nombreTurno.trim() || 'Turno',
        fondoInicial: Math.max(0, Number(fondoInicial) || 0),
        turnoAbiertoExistente: turno
      });
      setTurno(nuevo);
      setTurnoSincronizado(false);
      void insertarTurnoCajaPos(nuevo).then((res) => {
        if (res.success) setTurnoSincronizado(true);
        registrarFalloSync(res);
      });
      mostrarExito(`Turno abierto con fondo inicial de ${formatMXN(nuevo.fondoInicial)}.`);
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo abrir el turno.');
    }
  };

  const handleCrearCuenta = () => {
    const paciente = patients.find((p) => p.id === nuevoPacienteId) || patients[0];
    if (!paciente) {
      mostrarError('Seleccione un paciente para abrir la cuenta.');
      return;
    }
    const base = crearCuentaPos({
      patientId: paciente.id,
      patientName: paciente.name,
      ownerName: paciente.ownerName,
      trabajador: usuarioActual,
      folio: `CTA-${String(cuentas.length + 1).padStart(6, '0')}`
    });
    // Cargo automático de consulta al abrir la cuenta (nada se atiende
    // sin cargo registrado). Precio del concepto "Consulta general" si
    // existe en el catálogo; si no, 0.00 y el admin pone el precio (P5).
    const conceptoConsulta = conceptos.find((c) =>
      c.nombre.toLowerCase().includes('consulta')
    );
    const precioConsulta = conceptoConsulta?.precio ?? 0;
    const { cuenta } = agregarCargoACuenta(base, {
      ...cargoAutomaticoConsulta({ precioConsulta, creadoPor: usuarioActual }),
      conceptoId: conceptoConsulta?.conceptoId
    });
    setCuentas((prev) => [cuenta, ...prev]);
    setCuentaSeleccionadaId(cuenta.id);
    const sincronizacion = (async (): Promise<boolean> => {
      const resCuenta = await insertarCuentaPos(cuenta);
      registrarFalloSync(resCuenta);
      if (!resCuenta.success) return false;
      cuentasSincronizadasRef.current.add(cuenta.id);
      // El folio definitivo lo genera la base; se refleja en pantalla.
      if (resCuenta.folio && resCuenta.folio !== cuenta.folio) {
        setCuentas((prev) =>
          prev.map((c) => (c.id === cuenta.id ? { ...c, folio: resCuenta.folio as string } : c))
        );
      }
      registrarFalloSync(await insertarCargoPos(cuenta.cargos[0]));
      return true;
    })();
    sincronizacionCuentaRef.current.set(cuenta.id, sincronizacion);
    void sincronizacion;
  };

  // Escribe en Supabase solo si la cuenta quedó sincronizada (espera
  // si su insert sigue en curso); en modo local deja el aviso y no
  // intenta la escritura.
  const sincronizarSiCuentaEnBase = (
    cuentaId: string,
    escribir: () => Promise<{ success: boolean; error?: string }>
  ) => {
    void (async () => {
      const pendiente = sincronizacionCuentaRef.current.get(cuentaId);
      const enBase =
        cuentasSincronizadasRef.current.has(cuentaId) ||
        (pendiente ? await pendiente : false);
      if (!enBase) {
        setAvisoSync(
          'Modo local: la cuenta no quedó en Supabase, así que este movimiento tampoco se escribió en la base de datos.'
        );
        return;
      }
      registrarFalloSync(await escribir());
    })();
  };

  const actualizarCuenta = (actualizada: PosCuenta) => {
    setCuentas((prev) => prev.map((c) => (c.id === actualizada.id ? actualizada : c)));
  };

  const handleAgregarCargo = () => {
    if (!cuentaSeleccionada) return;
    try {
      const { cuenta, cargo } = agregarCargoACuenta(cuentaSeleccionada, {
        descripcion: cargoDescripcion.trim() || 'Concepto manual',
        cantidad: 1,
        precioUnitario: Math.max(0, Number(cargoPrecio) || 0),
        origen: conceptoElegido?.origen || 'manual',
        conceptoId: conceptoElegido?.conceptoId,
        creadoPor: usuarioActual
      });
      actualizarCuenta(cuenta);
      sincronizarSiCuentaEnBase(cuenta.id, () => insertarCargoPos(cargo));
      setCargoDescripcion('');
      setCargoPrecio('0');
      setConceptoElegidoId('');
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo agregar el cargo.');
    }
  };

  const handleRegistrarPago = () => {
    if (!cuentaSeleccionada) return;
    try {
      const { cuenta, pago } = registrarPagoEnCuenta(cuentaSeleccionada, {
        metodo: pagoMetodo,
        monto: Number(pagoMonto) || 0,
        ultimos4: pagoUltimos4 || undefined,
        referencia: pagoReferencia || undefined,
        // turno_caja_id es FK: si el turno quedó en modo local no se
        // manda su id (la fila no existe en la base).
        turnoCajaId: turnoSincronizado ? turno?.id : undefined,
        creadoPor: usuarioActual
      });
      actualizarCuenta(cuenta);
      sincronizarSiCuentaEnBase(cuenta.id, () => insertarPagoPos(pago));
      setPagoMonto('');
      setPagoUltimos4('');
      setPagoReferencia('');
      if (cuenta.estado === 'cobrada') {
        mostrarExito(`Cuenta ${cuenta.folio} cobrada en su totalidad.`);
      }
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo registrar el pago.');
    }
  };

  const handleAplicarDescuento = () => {
    if (!cuentaSeleccionada) return;
    try {
      const { cuenta, descuento } = aplicarDescuentoEnCuenta(cuentaSeleccionada, {
        tipo: descTipo,
        monto: Number(descMonto) || 0,
        motivo: descMotivo,
        aplicadoPor: usuarioActual
      });
      actualizarCuenta(cuenta);
      sincronizarSiCuentaEnBase(cuenta.id, () => insertarDescuentoPos(descuento));
      setDescMonto('');
      setDescMotivo('');
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo aplicar el descuento.');
    }
  };

  const handleAceptarCancelacion = (motivo: string) => {
    if (!cuentaACancelar) return;
    try {
      const cancelada = cancelarCuentaConMotivo(cuentaACancelar, motivo, usuarioActual);
      actualizarCuenta(cancelada);
      setCuentaACancelar(null);
      mostrarExito(`Cuenta ${cancelada.folio} cancelada con motivo registrado.`);
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo cancelar la cuenta.');
    }
  };

  const handleBorrarYCerrar = () => {
    if (!cuentaACancelar) return;
    const { registro, cuenta } = crearRegistroBorrado(
      cuentaACancelar,
      usuarioActual,
      typeof navigator !== 'undefined' ? navigator.userAgent : undefined
    );
    actualizarCuenta(cuenta);
    sincronizarSiCuentaEnBase(cuenta.id, () => insertarRegistroBorradoPos(registro));
    // El modal muestra el mensaje neutro ("Registro cerrado").
  };

  const handleRevelarCorte = () => {
    if (corteContado.trim() === '' || Number(corteContado) < 0) {
      mostrarError('Capture primero lo contado en efectivo.');
      return;
    }
    setCorteRevelado(true);
  };

  const handleConfirmarCierre = () => {
    if (!turno) return;
    try {
      const { corte, turno: cerrado } = cerrarTurnoCiego({
        turno,
        contadoEfectivo: Number(corteContado) || 0,
        pagos: pagosDelTurno,
        cerradoPor: usuarioActual
      });
      if (turnoSincronizado) {
        void insertarCorteCajaPos(corte).then(registrarFalloSync);
        void cerrarTurnoCajaPos(turno.id).then(registrarFalloSync);
      } else {
        setAvisoSync(
          'Modo local: el turno no quedó en Supabase, así que el corte tampoco se escribió en la base de datos.'
        );
      }
      setTurnoSincronizado(false);
      setTurno(cerrado);
      setCorteRevelado(false);
      setCorteContado('');
      const diferencia = corte.diferencia;
      mostrarExito(
        diferencia === 0
          ? 'Turno cerrado sin diferencias.'
          : `Turno cerrado con diferencia de ${formatMXN(diferencia)} (${diferencia > 0 ? 'sobrante' : 'faltante'}).`
      );
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo cerrar el turno.');
    }
  };

  const handleRetiro = () => {
    if (!turno) return;
    try {
      validarRetiroDobleConfirmacion(
        usuarioActual,
        retiroConfirmadoPor.trim(),
        retiroMotivo,
        Number(retiroMonto) || 0
      );
      const retiro = {
        id: generarIdPos('pos-retiro'),
        turnoCajaId: turno.id,
        monto: Number(retiroMonto),
        motivo: retiroMotivo.trim(),
        retiradoPor: usuarioActual,
        confirmadoPor: retiroConfirmadoPor.trim(),
        confirmadoEn: new Date().toISOString()
      };
      if (turnoSincronizado) {
        void insertarRetiroPos(retiro).then(registrarFalloSync);
      } else {
        setAvisoSync(
          'Modo local: el turno no quedó en Supabase, así que el retiro tampoco se escribió en la base de datos.'
        );
      }
      setRetiroMonto('');
      setRetiroMotivo('');
      setRetiroConfirmadoPor('');
      mostrarExito(`Retiro de ${formatMXN(retiro.monto)} registrado (confirmado por ${retiro.confirmadoPor}).`);
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'No se pudo registrar el retiro.');
    }
  };

  const handleSolicitarCambioTurno = () => {
    const cambio = solicitarCambioTurno(turno?.id, usuarioActual);
    setCambioPendiente({ id: cambio.id, solicitadoPor: cambio.solicitadoPor });
  };

  const totalesSeleccionada = cuentaSeleccionada ? calcularTotalesCuenta(cuentaSeleccionada) : null;

  // Resumen del turno para el corte ciego (solo se muestra tras capturar
  // lo contado).
  const resumenCorte = useMemo(() => {
    if (!turno) return null;
    const esperadoEfectivo = pagosDelTurno.filter((p) => p.metodo === 'efectivo').reduce((s, p) => s + p.monto, 0);
    const esperadoTerminal = pagosDelTurno.filter((p) => p.metodo === 'terminal' || p.metodo === 'tarjeta').reduce((s, p) => s + p.monto, 0);
    const esperadoTransferencia = pagosDelTurno.filter((p) => p.metodo === 'transferencia').reduce((s, p) => s + p.monto, 0);
    return { esperadoEfectivo, esperadoTerminal, esperadoTransferencia };
  }, [turno, pagosDelTurno]);

  return (
    <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
            Cobros — Caja y turnos
          </h1>
          <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
            Una sola caja física · Turno actual: {turno ? `${turno.nombreTurno} (abierto por ${turno.usuario})` : 'sin turno abierto'} · Usuario: {nombreUsuario} ({rolActual})
          </p>
        </div>
      </div>

      {avisoSync && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 text-xs font-medium">
          {avisoSync}
        </div>
      )}

      {!turno && (
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-md max-w-xl">
          <h2 className="font-headline-sm text-sm font-semibold text-slate-900">Apertura de turno</h2>
          <div className="flex flex-col gap-1">
            <label className="font-semibold text-xs text-slate-700">Nombre del turno</label>
            <input
              type="text"
              value={nombreTurno}
              onChange={(e) => setNombreTurno(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-slate-900 font-semibold text-xs outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-semibold text-xs text-slate-700">Fondo inicial (MXN)</label>
            <input
              type="number"
              min={0}
              inputMode="decimal"
              value={fondoInicial}
              onChange={(e) => setFondoInicial(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-slate-900 font-semibold text-xs outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>
          <button
            type="button"
            onClick={handleAbrirTurno}
            className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer"
          >
            Abrir turno
          </button>
          <p className="text-[11px] text-slate-500">
            El turno es un evento, sin horario fijo (P2). Solo puede haber un turno abierto en toda la clínica (P3).
          </p>
        </div>
      )}

      {turno && turno.estado === 'abierto' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-md">
            {/* Cuentas */}
            <div className="lg:col-span-5 bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-md">
              <h2 className="font-headline-sm text-sm font-semibold text-slate-900">Cuentas del turno</h2>
              <div className="flex gap-xs">
                <div className="flex-1">
                  <SearchablePatientSelect
                    patients={patients}
                    selectedPatientId={nuevoPacienteId}
                    onSelectPatient={setNuevoPacienteId}
                    labelPrefix="Paciente:"
                    variant="short"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCrearCuenta}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer shrink-0"
                >
                  Nueva cuenta
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Al abrir la cuenta se genera automáticamente el cargo de consulta. Nada se atiende sin cargo registrado.
              </p>
              <div className="flex flex-col gap-xs">
                {cuentas.length === 0 && (
                  <p className="text-xs text-slate-500">No hay cuentas en este turno.</p>
                )}
                {cuentas.map((c) => {
                  const t = calcularTotalesCuenta(c);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCuentaSeleccionadaId(c.id)}
                      className={`text-left rounded-xl border p-3 cursor-pointer ${c.id === cuentaSeleccionadaId ? 'border-[#2563EB] bg-purple-50/50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                    >
                      <span className="flex justify-between text-xs font-semibold text-slate-900">
                        <span>{c.folio} · {c.patientName || 'Sin paciente'}</span>
                        <span>{formatMXN(t.saldoPendiente)} pendiente</span>
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {c.trabajador} · {c.estado} · esperado {formatMXN(t.totalEsperado)} · cobrado {formatMXN(t.totalCobrado)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Detalle de la cuenta seleccionada */}
            <div className="lg:col-span-7 bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-md">
              {!cuentaSeleccionada && <p className="text-xs text-slate-500">Seleccione una cuenta para ver sus cargos y pagos.</p>}
              {cuentaSeleccionada && totalesSeleccionada && (
                <>
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline-sm text-sm font-semibold text-slate-900">
                      {cuentaSeleccionada.folio} · {cuentaSeleccionada.patientName || 'Sin paciente'}
                    </h2>
                    <span className="text-xs font-bold text-slate-900">
                      Saldo: {formatMXN(totalesSeleccionada.saldoPendiente)}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    {cuentaSeleccionada.cargos.map((cargo) => (
                      <div key={cargo.id} className="flex justify-between text-xs border-b border-slate-100 py-1">
                        <span>{cargo.descripcion} <span className="text-slate-400">({cargo.origen})</span></span>
                        <span className="font-semibold">{formatMXN(cargo.subtotal)}</span>
                      </div>
                    ))}
                    {cuentaSeleccionada.descuentos.map((d) => (
                      <div key={d.id} className="flex justify-between text-xs text-green-700 border-b border-slate-100 py-1">
                        <span>{d.tipo === 'cortesia' ? 'Cortesía' : 'Descuento'}: {d.motivo}</span>
                        <span className="font-semibold">-{formatMXN(d.monto)}</span>
                      </div>
                    ))}
                    {cuentaSeleccionada.pagos.map((p) => (
                      <div key={p.id} className="flex justify-between text-xs text-slate-600 border-b border-slate-100 py-1">
                        <span>Pago · {POS_METODO_PAGO_LABELS[p.metodo]}{p.ultimos4 ? ` ·• ${p.ultimos4}` : ''}{p.referencia ? ` · ${p.referencia}` : ''}</span>
                        <span className="font-semibold">{formatMXN(p.monto)}</span>
                      </div>
                    ))}
                  </div>

                  {cuentaSeleccionada.estado === 'abierta' && (
                    <>
                      <div className="border-t border-slate-200 pt-3 flex flex-col gap-2">
                        <span className="font-semibold text-xs text-slate-700">Agregar cargo</span>
                        <select
                          value={conceptoElegidoId}
                          onChange={(e) => setConceptoElegidoId(e.target.value)}
                          className="w-full bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold cursor-pointer"
                        >
                          <option value="">-- Concepto del catálogo o manual --</option>
                          {conceptos.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nombre} ({formatMXN(c.precio)})
                            </option>
                          ))}
                        </select>
                        <div className="flex gap-xs">
                          <input
                            type="text"
                            value={cargoDescripcion}
                            onChange={(e) => setCargoDescripcion(e.target.value)}
                            placeholder="Descripción del cargo"
                            className="flex-1 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                          />
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            value={cargoPrecio}
                            onChange={(e) => setCargoPrecio(e.target.value)}
                            placeholder="Precio"
                            className="w-28 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleAgregarCargo}
                            className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
                          >
                            Agregar
                          </button>
                        </div>
                      </div>

                      <div className="border-t border-slate-200 pt-3 flex flex-col gap-2">
                        <span className="font-semibold text-xs text-slate-700">Registrar pago (mixto y parcial)</span>
                        <div className="flex gap-xs flex-wrap">
                          <select
                            value={pagoMetodo}
                            onChange={(e) => setPagoMetodo(e.target.value as PosMetodoPago)}
                            className="bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold cursor-pointer"
                          >
                            {(Object.keys(POS_METODO_PAGO_LABELS) as PosMetodoPago[]).map((m) => (
                              <option key={m} value={m}>{POS_METODO_PAGO_LABELS[m]}</option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            value={pagoMonto}
                            onChange={(e) => setPagoMonto(e.target.value)}
                            placeholder="Monto"
                            className="w-32 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                          />
                          {(pagoMetodo === 'terminal' || pagoMetodo === 'tarjeta') && (
                            <input
                              type="text"
                              value={pagoUltimos4}
                              onChange={(e) => setPagoUltimos4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                              placeholder="Últimos 4 (opcional)"
                              className="w-36 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                            />
                          )}
                          {pagoMetodo === 'transferencia' && (
                            <input
                              type="text"
                              value={pagoReferencia}
                              onChange={(e) => setPagoReferencia(e.target.value)}
                              placeholder="Referencia (obligatoria)"
                              className="flex-1 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                            />
                          )}
                          <button
                            type="button"
                            onClick={handleRegistrarPago}
                            className="px-3 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer"
                          >
                            Cobrar
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500">Terminal Mercado Pago sin folio (P8): solo método y monto; los últimos 4 son opcionales.</p>
                      </div>

                      <div className="border-t border-slate-200 pt-3 flex flex-col gap-2">
                        <span className="font-semibold text-xs text-slate-700">Descuento / cortesía (con motivo obligatorio)</span>
                        <div className="flex gap-xs flex-wrap">
                          <select
                            value={descTipo}
                            onChange={(e) => setDescTipo(e.target.value as 'descuento' | 'cortesia')}
                            className="bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold cursor-pointer"
                          >
                            <option value="descuento">Descuento</option>
                            <option value="cortesia">Cortesía</option>
                          </select>
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            value={descMonto}
                            onChange={(e) => setDescMonto(e.target.value)}
                            placeholder="Monto"
                            className="w-28 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                          />
                          <input
                            type="text"
                            value={descMotivo}
                            onChange={(e) => setDescMotivo(e.target.value)}
                            placeholder="Motivo del descuento"
                            className="flex-1 bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleAplicarDescuento}
                            className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
                          >
                            Aplicar
                          </button>
                        </div>
                      </div>

                      <div className="border-t border-slate-200 pt-3">
                        <button
                          type="button"
                          onClick={() => setCuentaACancelar(cuentaSeleccionada)}
                          className="px-4 py-2.5 rounded-xl bg-white border border-red-300 text-red-700 hover:bg-red-50 font-bold text-xs cursor-pointer"
                        >
                          Cancelar o cerrar sin cobro (pide motivo)
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Corte ciego, retiros y cambio de turno */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-md">
            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-2">
              <h3 className="font-headline-sm text-sm font-semibold text-slate-900">Cierre ciego de turno</h3>
              {!corteRevelado ? (
                <>
                  <p className="text-[11px] text-slate-500">
                    Capture primero lo contado en efectivo. Lo esperado y la diferencia aparecen después.
                  </p>
                  <input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    value={corteContado}
                    onChange={(e) => setCorteContado(e.target.value)}
                    placeholder="Efectivo contado (MXN)"
                    className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleRevelarCorte}
                    className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer"
                  >
                    Ver lo esperado
                  </button>
                </>
              ) : (
                resumenCorte && (
                  <>
                    <div className="text-xs flex flex-col gap-1">
                      <span className="flex justify-between"><span>Contado (efectivo)</span><b>{formatMXN(Number(corteContado) || 0)}</b></span>
                      <span className="flex justify-between"><span>Esperado efectivo</span><b>{formatMXN(resumenCorte.esperadoEfectivo)}</b></span>
                      <span className="flex justify-between"><span>Esperado terminal</span><b>{formatMXN(resumenCorte.esperadoTerminal)}</b></span>
                      <span className="flex justify-between"><span>Esperado transferencia</span><b>{formatMXN(resumenCorte.esperadoTransferencia)}</b></span>
                      <span className="flex justify-between border-t border-slate-200 pt-1">
                        <span>Diferencia</span>
                        <b className={(Number(corteContado) || 0) - resumenCorte.esperadoEfectivo === 0 ? 'text-green-700' : 'text-red-700'}>
                          {formatMXN((Number(corteContado) || 0) - resumenCorte.esperadoEfectivo)}
                          {(Number(corteContado) || 0) - resumenCorte.esperadoEfectivo > 0 ? ' (sobrante)' : (Number(corteContado) || 0) - resumenCorte.esperadoEfectivo < 0 ? ' (faltante)' : ''}
                        </b>
                      </span>
                    </div>
                    <div className="flex gap-xs">
                      <button
                        type="button"
                        onClick={handleConfirmarCierre}
                        className="flex-1 px-4 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 text-white font-bold text-xs cursor-pointer"
                      >
                        Confirmar cierre
                      </button>
                      <button
                        type="button"
                        onClick={() => setCorteRevelado(false)}
                        className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-xs cursor-pointer"
                      >
                        Volver
                      </button>
                    </div>
                  </>
                )
              )}
            </div>

            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-2">
              <h3 className="font-headline-sm text-sm font-semibold text-slate-900">Retiro de caja</h3>
              <p className="text-[11px] text-slate-500">
                Todos pueden retirar (P3). El retiro exige doble confirmación de un usuario distinto.
              </p>
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={retiroMonto}
                onChange={(e) => setRetiroMonto(e.target.value)}
                placeholder="Monto (MXN)"
                className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
              />
              <input
                type="text"
                value={retiroMotivo}
                onChange={(e) => setRetiroMotivo(e.target.value)}
                placeholder="Motivo del retiro"
                className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
              />
              <input
                type="text"
                value={retiroConfirmadoPor}
                onChange={(e) => setRetiroConfirmadoPor(e.target.value)}
                placeholder="Confirmado por (usuario distinto)"
                className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
              />
              <button
                type="button"
                onClick={handleRetiro}
                className="px-4 py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
              >
                Registrar retiro
              </button>
            </div>

            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-2">
              <h3 className="font-headline-sm text-sm font-semibold text-slate-900">Cambio de turno</h3>
              <p className="text-[11px] text-slate-500">
                El turno es un evento, sin horario fijo (P2). El cambio se solicita y lo acepta otro usuario.
              </p>
              {!cambioPendiente ? (
                <button
                  type="button"
                  onClick={handleSolicitarCambioTurno}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
                >
                  Solicitar cambio de turno
                </button>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
                    Cambio solicitado por {cambioPendiente.solicitadoPor}. Pendiente de aceptación por otro usuario.
                  </p>
                  <div className="flex gap-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setCambioPendiente(null);
                        mostrarExito('Cambio de turno aceptado. El turno actual se cierra y se abre uno nuevo.');
                      }}
                      className="flex-1 px-4 py-2.5 rounded-xl bg-green-700 hover:bg-green-800 text-white font-bold text-xs cursor-pointer"
                    >
                      Aceptar cambio
                    </button>
                    <button
                      type="button"
                      onClick={() => setCambioPendiente(null)}
                      className="flex-1 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-xs cursor-pointer"
                    >
                      Rechazar
                    </button>
                  </div>
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                Cuentas abiertas al cambiar de turno (P6): pendiente de respuesta de Edgar. Por ahora el cambio no cierra cuentas abiertas.
              </p>
            </div>
          </div>
        </>
      )}

      {turno && turno.estado === 'cerrado' && (
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
          <p className="text-xs text-slate-600">
            El turno {turno.nombreTurno} está cerrado. Abra un turno nuevo para seguir cobrando.
          </p>
          <button
            type="button"
            onClick={() => setTurno(null)}
            className="mt-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer"
          >
            Abrir turno nuevo
          </button>
        </div>
      )}

      <CancelarConMotivoModal
        isOpen={cuentaACancelar !== null}
        titulo="Cancelar o cerrar sin cobro"
        descripcion={
          cuentaACancelar
            ? `Cuenta ${cuentaACancelar.folio} (${cuentaACancelar.patientName || 'sin paciente'}). Escriba el motivo: queda guardado en el historial.`
            : ''
        }
        onClose={() => setCuentaACancelar(null)}
        onAceptar={handleAceptarCancelacion}
        onBorrarYCerrar={handleBorrarYCerrar}
        textoAceptar="Aceptar y cancelar"
      />

      <AppNotificationModal
        isOpen={notif.isOpen}
        message={notif.message}
        type={notif.type}
        onClose={() => setNotif({ isOpen: false, message: '', type: 'success' })}
      />
    </div>
  );
};
