// ============================================================================
// Caja y turnos (POS) — vista del módulo Cobros, submódulo "caja-pos".
// Adaptación React del módulo vanilla pos.js del Prompt Maestro.
//
// QUÉ HACE:
// - Al abrir carga de Supabase el turno abierto, las cuentas abiertas
//   de sesiones anteriores (con cargos/pagos/descuentos/reversas), los
//   pagos y retiros del turno y el cambio de turno pendiente.
// - Apertura de turno con fondo inicial (una sola caja física).
// - Cuentas ligadas a paciente, cargos, pagos mixtos/parciales,
//   descuentos/cortesías con motivo y reversa de cargos con motivo.
// - Cierre ciego: primero lo contado, después lo esperado
//   (fondo + efectivo − retiros) con desglose terminal/transferencia.
// - Retiros y cambio de turno con doble confirmación verificada: quien
//   confirma se elige de los usuarios existentes y escribe SU
//   contraseña (se verifica contra el almacén local de usuarios, sin
//   cambiar la sesión). Nada de texto libre.
// - Cancelación con motivo (> 15 caracteres) y "Borrar y cerrar" que
//   NUNCA borra (snapshot por RPC; mensaje neutro).
//
// PERSISTENCIA: toda escritura va por RPC SECURITY DEFINER
// (posSupabase.ts); la RLS de la migración 0005 rechaza INSERT/UPDATE
// directos. Sin sesión de Supabase Auth se trabaja en modo local con
// aviso visible, y ningún mensaje afirma que algo se guardó en la
// base si la RPC no lo confirmó.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { registrarMovimientoDispositivo, cargarMovimientosDispositivo, alertaMismoUsuario, type MovimientoDispositivo } from '../../domain/services/dispositivoService';
import { hayFormularioEnEdicion } from '../../domain/services/syncService';
import { Patient, Product, ServiceCatalogItem } from '../../domain/types';
import { loadSavedUserSession } from '../../domain/services/authService';
import {
  authenticateLocalUser,
  hasLocalUsersStore,
  listLocalUsers,
  type LocalUser
} from '../../domain/services/userManagementService';
import { isSupabaseConfigured } from '../../domain/supabaseClient';
import { avisar } from '../../domain/services/avisos';
import {
  abrirTurnoCaja,
  agregarCargoACuenta,
  aplicarDescuentoEnCuenta,
  AVISO_POS_SIN_SUPABASE,
  calcularEsperadoCorteCiego,
  calcularTotalesCuenta,
  cancelarCuentaConMotivo,
  cargoAutomaticoConsulta,
  cargoEstaReversado,
  cerrarTurnoCiego,
  crearCuentaPos,
  crearRegistroBorrado,
  crearReversaDeCargo,
  generarIdPos,
  motivoValido,
  registrarPagoEnCuenta,
  solicitarCambioTurno,
  validarResolucionCambioTurno,
  validarRetiroDobleConfirmacion
} from '../../domain/services/posService';
import {
  cancelarCuentaPos,
  cerrarTurnoCiegoPos,
  esUuidValido,
  haySesionAuthPos,
  insertarCargoPos,
  insertarCuentaPos,
  insertarDescuentoPos,
  insertarPagoPos,
  insertarRegistroBorradoPos,
  insertarRetiroPos,
  insertarTurnoCajaPos,
  obtenerCambioTurnoPendientePos,
  obtenerCuentasAbiertasPos,
  obtenerPagosTurnoPos,
  obtenerRetirosTurnoPos,
  obtenerTurnoAbiertoPos,
  resolverCambioTurnoPos,
  reversarCargoPos,
  solicitarCambioTurnoPos,
  type PosSyncResult
} from '../../domain/services/posSupabase';
import {
  POS_METODO_PAGO_LABELS,
  type PosCambioTurno,
  type PosCuenta,
  type PosMetodoPago,
  type PosPago,
  type PosRetiro,
  type PosTurnoCaja
} from '../../domain/posTypes';
import { formatMXN } from '../../config/clinic';
import { CancelarConMotivoModal } from './CancelarConMotivoModal';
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

/** ¿El resultado es "modo local" (sin sesión/configuración) y no un
 *  rechazo real de la base? En modo local el movimiento sí queda en
 *  esta sesión; ante un rechazo real no se debe afirmar que se hizo. */
function esModoLocal(res: PosSyncResult): boolean {
  return Boolean(
    res.error &&
      (res.error.startsWith('Modo local') ||
        res.error.includes('no está configurado') ||
        res.error.includes('todavía no existe en la base'))
  );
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
  // en modo local, sus movimientos no se intentan escribir (la FK
  // apuntaría a una fila que no existe en la base).
  const cuentasSincronizadasRef = useRef<Set<string>>(new Set());
  const sincronizacionCuentaRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const [turnoSincronizado, setTurnoSincronizado] = useState(false);

  const [turno, setTurno] = useState<PosTurnoCaja | null>(null);
  const [cuentas, setCuentas] = useState<PosCuenta[]>([]);
  const [cuentaSeleccionadaId, setCuentaSeleccionadaId] = useState<string | null>(null);
  const [pagosTurnoBase, setPagosTurnoBase] = useState<PosPago[]>([]);
  const [retirosTurno, setRetirosTurno] = useState<PosRetiro[]>([]);
  const [avisoSync, setAvisoSync] = useState<string | null>(
    !isSupabaseConfigured ? AVISO_POS_SIN_SUPABASE : null
  );
  const [cargandoCaja, setCargandoCaja] = useState(true);

  // Apertura de turno
  const [fondoInicial, setFondoInicial] = useState('0');
  const [nombreTurno, setNombreTurno] = useState('Turno');

  // Nueva cuenta
  const [nuevoPacienteId, setNuevoPacienteId] = useState<string>(patients[0]?.id || '');

  // Agregar cargo
  const [conceptoElegidoId, setConceptoElegidoId] = useState('');
  const [cargoDescripcion, setCargoDescripcion] = useState('');
  const [cargoPrecio, setCargoPrecio] = useState('0');

  // Reversa de cargo
  const [cargoAReversarId, setCargoAReversarId] = useState<string | null>(null);
  const [reversaMotivo, setReversaMotivo] = useState('');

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

  // Confirmantes verificados (usuarios locales existentes). Si no hay
  // almacén local, no hay forma de verificar credenciales en main: la
  // verificación contra Supabase Auth de otro usuario depende de la
  // Edge Function gestionar-usuarios del PR #7 (aún no en main), así
  // que retiro/cambio quedan bloqueados con aviso honesto.
  const [usuariosConfirmantes, setUsuariosConfirmantes] = useState<LocalUser[]>([]);
  const hayAlmacenLocal = hasLocalUsersStore();

  // Retiro con doble confirmación verificada
  const [retiroMonto, setRetiroMonto] = useState('');
  const [retiroMotivo, setRetiroMotivo] = useState('');
  const [retiroConfirmante, setRetiroConfirmante] = useState('');
  const [retiroPassword, setRetiroPassword] = useState('');

  // Cambio de turno
  const [cambioPendiente, setCambioPendiente] = useState<PosCambioTurno | null>(null);
  const [cambioConfirmante, setCambioConfirmante] = useState('');
  const [cambioPassword, setCambioPassword] = useState('');
  const [cambioMotivoRechazo, setCambioMotivoRechazo] = useState('');

  // Cancelación
  const [cuentaACancelar, setCuentaACancelar] = useState<PosCuenta | null>(null);

  // Conceptos POS desde los catálogos React. concepto_id es FK a
  // salud_animal_pos_conceptos, donde la semilla creó cada concepto
  // como 'pos-concepto-<uuid>'; un id local queda undefined.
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
    if (!hayAlmacenLocal) return;
    void listLocalUsers()
      .then((usuarios) => {
        const actual = usuarioActual.trim().toLowerCase();
        setUsuariosConfirmantes(
          usuarios.filter(
            (u) =>
              u.isActive &&
              u.username.trim().toLowerCase() !== actual &&
              u.email.trim().toLowerCase() !== actual
          )
        );
      })
      .catch(() => setUsuariosConfirmantes([]));
    // usuarioActual viene de la sesión guardada; no cambia en la vista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hayAlmacenLocal]);

  /**
   * Carga la caja desde Supabase: turno abierto, cuentas abiertas de
   * sesiones anteriores, pagos/retiros del turno y cambio pendiente.
   * Las cuentas locales que no están en la base se conservan.
   */
  const cargarCaja = useCallback(async () => {
    const [turnoBase, cuentasBase, cambioBase, conSesion] = await Promise.all([
      obtenerTurnoAbiertoPos(),
      obtenerCuentasAbiertasPos(),
      obtenerCambioTurnoPendientePos(),
      haySesionAuthPos()
    ]);
    if (turnoBase) {
      setTurno(turnoBase);
      setTurnoSincronizado(true);
      const [pagos, retiros] = await Promise.all([
        obtenerPagosTurnoPos(turnoBase.id),
        obtenerRetirosTurnoPos(turnoBase.id)
      ]);
      setPagosTurnoBase(pagos);
      setRetirosTurno(retiros);
    }
    if (cuentasBase.length > 0) {
      cuentasBase.forEach((c) => cuentasSincronizadasRef.current.add(c.id));
      setCuentas((prev) => {
        const idsBase = new Set(cuentasBase.map((c) => c.id));
        const soloLocales = prev.filter((c) => !idsBase.has(c.id));
        return [...cuentasBase, ...soloLocales];
      });
      setCuentaSeleccionadaId((prev) => prev || cuentasBase[0].id);
    }
    if (cambioBase) setCambioPendiente(cambioBase);
    if (isSupabaseConfigured && !conSesion) {
      setAvisoSync(
        'Modo local: no hay sesión de Supabase Auth, así que la caja no carga ni guarda en la base de datos; los movimientos quedan solo en esta sesión.'
      );
    }
    return { turnoBase, cuentasBase, cambioBase };
  }, []);

  const [movimientosDispositivo,setMovimientosDispositivo]=useState<MovimientoDispositivo[]>([]);
  useEffect(()=>{const refrescar=()=>{if(!hayFormularioEnEdicion()){void cargarCaja();void cargarMovimientosDispositivo().then(setMovimientosDispositivo)}};const id=window.setInterval(refrescar,15000);window.addEventListener('focus',refrescar);document.addEventListener('visibilitychange',refrescar);return()=>{window.clearInterval(id);window.removeEventListener('focus',refrescar);document.removeEventListener('visibilitychange',refrescar)}},[cargarCaja]);
  useEffect(() => {
    void cargarCaja()
      .catch(() => {})
      .finally(() => setCargandoCaja(false));
  }, [cargarCaja]);

  const cuentaSeleccionada = cuentas.find((c) => c.id === cuentaSeleccionadaId) || null;
  const pagosDelTurno = useMemo(() => {
    const porId = new Map<string, PosPago>();
    pagosTurnoBase.forEach((p) => porId.set(p.id, p));
    cuentas
      .flatMap((c) => c.pagos)
      .filter((p) => p.turnoCajaId === turno?.id)
      .forEach((p) => porId.set(p.id, p));
    return [...porId.values()];
  }, [pagosTurnoBase, cuentas, turno?.id]);

  const registrarFalloSync = (res: PosSyncResult) => {
    if (!res.success && res.error) {
      setAvisoSync(`No se pudo guardar en Supabase (${res.error}). El movimiento quedó solo en esta sesión.`);
    }
  };

  /** Avisa según el resultado REAL: éxito solo si la base confirmó. */
  const avisarResultado = (res: PosSyncResult, mensajeExito: string, mensajeLocal: string) => {
    if (res.success) {
      avisar.exito(mensajeExito);
    } else if (esModoLocal(res)) {
      registrarFalloSync(res);
      avisar.info(mensajeLocal);
    } else {
      registrarFalloSync(res);
      avisar.error(`No se guardó en la base de datos: ${res.error || 'error desconocido'}`);
    }
  };

  const actualizarCuenta = (actualizada: PosCuenta) => {
    setCuentas((prev) => prev.map((c) => (c.id === actualizada.id ? actualizada : c)));
  };

  /** ¿La cuenta ya quedó en la base? Espera su sincronización si sigue en curso. */
  const cuentaEnBase = async (cuentaId: string): Promise<boolean> => {
    if (cuentasSincronizadasRef.current.has(cuentaId)) return true;
    const pendiente = sincronizacionCuentaRef.current.get(cuentaId);
    return pendiente ? pendiente : false;
  };

  const sincronizarSiCuentaEnBase = async (
    cuentaId: string,
    escribir: () => Promise<PosSyncResult>
  ): Promise<PosSyncResult> => {
    if (!(await cuentaEnBase(cuentaId))) {
      const res: PosSyncResult = {
        success: false,
        error: 'Modo local: la cuenta no quedó en Supabase, así que este movimiento tampoco se escribió en la base de datos.'
      };
      registrarFalloSync(res);
      return res;
    }
    const res = await escribir();
    registrarFalloSync(res);
    return res;
  };

  /**
   * Verifica las credenciales de quien confirma (retiro o cambio de
   * turno) contra el almacén local de usuarios. authenticateLocalUser
   * solo compara el hash: NO inicia sesión ni cambia la sesión actual
   * (a diferencia de authenticateUser, que sí entraría a Supabase Auth
   * como el confirmante). Devuelve su usuario o lanza con el motivo.
   */
  const verificarConfirmante = async (
    username: string,
    password: string
  ): Promise<string> => {
    if (!hayAlmacenLocal) {
      throw new Error(
        'No hay almacén local de usuarios para verificar al confirmante. La verificación con Supabase Auth depende de la Edge Function gestionar-usuarios (PR #7, aún no en main).'
      );
    }
    if (!username) throw new Error('Seleccione quién confirma.');
    if (!password) throw new Error('Quien confirma debe escribir su contraseña.');
    const usuario = await authenticateLocalUser(username, password);
    if (!usuario) {
      throw new Error('La contraseña de quien confirma no coincide; no se registró nada.');
    }
    if (usuario.username.trim().toLowerCase() === usuarioActual.trim().toLowerCase()) {
      throw new Error('Debe confirmar un usuario distinto de quien está operando la caja.');
    }
    return usuario.username;
  };

  const handleAbrirTurno = async () => {
    try {
      const nuevo = abrirTurnoCaja({
        usuario: usuarioActual,
        nombreTurno: nombreTurno.trim() || 'Turno',
        fondoInicial: Math.max(0, Number(fondoInicial) || 0),
        turnoAbiertoExistente: turno && turno.estado === 'abierto' ? turno : null
      });
      const res = await insertarTurnoCajaPos(nuevo);
      if (res.success) {
        setTurno(nuevo);
        setTurnoSincronizado(true);
        setPagosTurnoBase([]);
        setRetirosTurno([]);
        avisar.exito(`Turno abierto y guardado en la base de datos, con fondo inicial de ${formatMXN(nuevo.fondoInicial)}.`);
      } else if (esModoLocal(res)) {
        setTurno(nuevo);
        setTurnoSincronizado(false);
        registrarFalloSync(res);
        avisar.info(`Turno abierto solo en esta sesión (modo local), con fondo inicial de ${formatMXN(nuevo.fondoInicial)}.`);
      } else {
        // Rechazo real (p. ej. ya hay un turno abierto en la base):
        // se recarga la caja para mostrar el turno que sí existe.
        avisar.error(`No se abrió el turno: ${res.error}`);
        await cargarCaja();
      }
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo abrir el turno.');
    }
  };

  const handleCrearCuenta = () => {
    const paciente = patients.find((p) => p.id === nuevoPacienteId) || patients[0];
    if (!paciente) {
      avisar.error('Seleccione un paciente para abrir la cuenta.');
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
      if (!resCuenta.success) {
        avisarResultado(
          resCuenta,
          '',
          `Cuenta ${cuenta.folio} abierta solo en esta sesión (modo local).`
        );
        return false;
      }
      cuentasSincronizadasRef.current.add(cuenta.id);
      if (resCuenta.folio && resCuenta.folio !== cuenta.folio) {
        setCuentas((prev) =>
          prev.map((c) => (c.id === cuenta.id ? { ...c, folio: resCuenta.folio as string } : c))
        );
      }
      const resCargo = await insertarCargoPos(cuenta.cargos[0]);
      avisarResultado(
        resCargo,
        `Cuenta ${resCuenta.folio || cuenta.folio} abierta y guardada en la base de datos.`,
        `Cuenta ${cuenta.folio} abierta solo en esta sesión (modo local).`
      );
      return true;
    })();
    sincronizacionCuentaRef.current.set(cuenta.id, sincronizacion);
    void sincronizacion;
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
      void sincronizarSiCuentaEnBase(cuenta.id, () => insertarCargoPos(cargo)).then((res) =>
        avisarResultado(
          res,
          `Cargo "${cargo.descripcion}" guardado en la base de datos.`,
          `Cargo "${cargo.descripcion}" registrado solo en esta sesión (modo local).`
        )
      );
      setCargoDescripcion('');
      setCargoPrecio('0');
      setConceptoElegidoId('');
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo agregar el cargo.');
    }
  };

  const handleReversarCargo = () => {
    if (!cuentaSeleccionada || !cargoAReversarId) return;
    try {
      const { cuenta, movimiento } = crearReversaDeCargo(
        cuentaSeleccionada,
        cargoAReversarId,
        reversaMotivo,
        usuarioActual
      );
      actualizarCuenta(cuenta);
      void sincronizarSiCuentaEnBase(cuenta.id, () =>
        reversarCargoPos({
          movimientoId: movimiento.id,
          cuentaId: cuenta.id,
          cargoId: cargoAReversarId,
          motivo: reversaMotivo.trim(),
          creadoPor: usuarioActual
        })
      ).then((res) =>
        avisarResultado(
          res,
          'Reversa guardada en la base de datos; el cargo original quedó intacto.',
          'Reversa registrada solo en esta sesión: en la base requiere la RPC de la migración 0008 propuesta, aún sin aplicar.'
        )
      );
      setCargoAReversarId(null);
      setReversaMotivo('');
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo reversar el cargo.');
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
        turnoCajaId: turno?.id,
        creadoPor: usuarioActual
      });
      actualizarCuenta(cuenta); void registrarMovimientoDispositivo('cobro',usuarioActual,`Cobro ${formatMXN(pago.monto)} ${pago.metodo} cuenta ${cuenta.folio}`);
      void sincronizarSiCuentaEnBase(cuenta.id, () =>
        // turno_caja_id es FK: si el turno quedó en modo local no se
        // manda su id (la fila no existe en la base).
        insertarPagoPos({ ...pago, turnoCajaId: turnoSincronizado ? pago.turnoCajaId : undefined })
      ).then((res) =>
        avisarResultado(
          res,
          cuenta.estado === 'cobrada'
            ? `Pago guardado en la base de datos. Cuenta ${cuenta.folio} cobrada en su totalidad.`
            : `Pago de ${formatMXN(pago.monto)} guardado en la base de datos.`,
          `Pago de ${formatMXN(pago.monto)} registrado solo en esta sesión (modo local).`
        )
      );
      setPagoMonto('');
      setPagoUltimos4('');
      setPagoReferencia('');
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo registrar el pago.');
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
      void sincronizarSiCuentaEnBase(cuenta.id, () => insertarDescuentoPos(descuento)).then((res) =>
        avisarResultado(
          res,
          `${descuento.tipo === 'cortesia' ? 'Cortesía' : 'Descuento'} guardado en la base de datos.`,
          `${descuento.tipo === 'cortesia' ? 'Cortesía' : 'Descuento'} registrado solo en esta sesión (modo local).`
        )
      );
      setDescMonto('');
      setDescMotivo('');
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo aplicar el descuento.');
    }
  };

  const handleAceptarCancelacion = async (motivo: string) => {
    if (!cuentaACancelar) return;
    const cancelada = cancelarCuentaConMotivo(cuentaACancelar, motivo, usuarioActual);
    if (await cuentaEnBase(cuentaACancelar.id)) {
      const res = await cancelarCuentaPos(cuentaACancelar.id, motivo, usuarioActual);
      if (!res.success) {
        registrarFalloSync(res);
        avisar.error(`La cuenta NO se canceló en la base de datos: ${res.error}`);
        throw new Error(res.error || 'No se pudo cancelar la cuenta.');
      }
      actualizarCuenta(cancelada);
      setCuentaACancelar(null);
      avisar.exito(`Cuenta ${cancelada.folio} cancelada y registrada en la base de datos con su motivo.`);
      return;
    }
    actualizarCuenta(cancelada);
    setCuentaACancelar(null);
    avisar.info(`Cuenta ${cancelada.folio} cancelada solo en esta sesión (modo local): no quedó registrada en la base de datos.`);
  };

  const handleBorrarYCerrar = async () => {
    if (!cuentaACancelar) return;
    const { registro, cuenta } = crearRegistroBorrado(
      cuentaACancelar,
      usuarioActual,
      typeof navigator !== 'undefined' ? navigator.userAgent : undefined
    );
    if (await cuentaEnBase(cuentaACancelar.id)) {
      const res = await insertarRegistroBorradoPos(registro);
      if (!res.success) {
        registrarFalloSync(res);
        avisar.error(`No se guardó el registro de cierre en la base de datos: ${res.error}`);
        throw new Error(res.error || 'No se pudo guardar el registro de cierre.');
      }
      actualizarCuenta(cuenta);
      setCuentaACancelar(null);
      // Sin mensaje de éxito: el modal muestra el neutro "Registro cerrado".
      return;
    }
    actualizarCuenta(cuenta);
    setCuentaACancelar(null);
    avisar.info('Registro cerrado solo en esta sesión (modo local): el snapshot no quedó en la base de datos.');
  };

  const handleRevelarCorte = () => {
    if (corteContado.trim() === '' || Number(corteContado) < 0) {
      avisar.error('Capture primero lo contado en efectivo.');
      return;
    }
    setCorteRevelado(true);
  };

  const handleConfirmarCierre = async () => {
    if (!turno) return;
    try {
      const { corte, turno: cerrado } = cerrarTurnoCiego({
        turno,
        contadoEfectivo: Number(corteContado) || 0,
        pagos: pagosDelTurno,
        retiros: retirosTurno,
        cerradoPor: usuarioActual
      });
      if (turnoSincronizado) {
        const res = await cerrarTurnoCiegoPos(corte); void registrarMovimientoDispositivo('corte',usuarioActual,`Corte de turno diferencia ${corte.diferencia}`);
        if (!res.success) {
          registrarFalloSync(res);
          avisar.error(`El turno NO se cerró en la base de datos: ${res.error}`);
          return;
        }
        setTurnoSincronizado(false);
        setTurno(cerrado);
        setCorteRevelado(false);
        setCorteContado('');
        if (res.corte && res.corte.diferencia !== corte.diferencia) {
          // La RPC de la 0005 aún no suma fondo ni resta retiros.
          avisar.info(
            `Turno cerrado en la base de datos. Ojo: el corte guardado marca diferencia de ${formatMXN(res.corte.diferencia)} y el cálculo con fondo y retiros da ${formatMXN(corte.diferencia)}; coinciden cuando se aplique la migración 0008 propuesta.`
          );
        } else {
          avisar.exito(
            corte.diferencia === 0
              ? 'Turno cerrado en la base de datos sin diferencias.'
              : `Turno cerrado en la base de datos con diferencia de ${formatMXN(corte.diferencia)} (${corte.diferencia > 0 ? 'sobrante' : 'faltante'}).`
          );
        }
        return;
      }
      setTurno(cerrado);
      setCorteRevelado(false);
      setCorteContado('');
      avisar.info(
        `Turno cerrado solo en esta sesión (modo local) con diferencia de ${formatMXN(corte.diferencia)}; el corte no quedó en la base de datos.`
      );
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo cerrar el turno.');
    }
  };

  const handleRetiro = async () => {
    if (!turno) return;
    try {
      const confirmadoPor = await verificarConfirmante(retiroConfirmante, retiroPassword);
      validarRetiroDobleConfirmacion(
        usuarioActual,
        confirmadoPor,
        retiroMotivo,
        Number(retiroMonto) || 0
      );
      const retiro: PosRetiro = {
        id: generarIdPos('pos-retiro'),
        turnoCajaId: turno.id,
        monto: Number(retiroMonto),
        motivo: retiroMotivo.trim(),
        retiradoPor: usuarioActual,
        confirmadoPor,
        confirmadoEn: new Date().toISOString()
      };
      if (turnoSincronizado) {
        const res = await insertarRetiroPos(retiro);
        if (!res.success) {
          registrarFalloSync(res);
          avisar.error(`El retiro NO se registró en la base de datos: ${res.error}`);
          return;
        }
        setRetirosTurno((prev) => [...prev, retiro]);
        avisar.exito(`Retiro de ${formatMXN(retiro.monto)} guardado en la base de datos (confirmado por ${confirmadoPor}).`);
      } else {
        setRetirosTurno((prev) => [...prev, retiro]);
        avisar.info(`Retiro de ${formatMXN(retiro.monto)} registrado solo en esta sesión (modo local), confirmado por ${confirmadoPor}.`);
      }
      setRetiroMonto('');
      setRetiroMotivo('');
      setRetiroConfirmante('');
      setRetiroPassword('');
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo registrar el retiro.');
    }
  };

  const handleSolicitarCambioTurno = async () => {
    if (!turno) return;
    const cambio = solicitarCambioTurno(turno.id, usuarioActual);
    const pendiente: PosCambioTurno = { ...cambio };
    if (turnoSincronizado) {
      const res = await solicitarCambioTurnoPos(cambio);
      if (!res.success) {
        registrarFalloSync(res);
        avisar.error(`El cambio de turno NO se solicitó en la base de datos: ${res.error}`);
        return;
      }
      setCambioPendiente(pendiente);
      avisar.exito('Cambio de turno solicitado y guardado en la base de datos. Falta que otro usuario lo acepte con sus credenciales.');
      return;
    }
    setCambioPendiente(pendiente);
    avisar.info('Cambio de turno solicitado solo en esta sesión (modo local).');
  };

  const handleResolverCambioTurno = async (aceptado: boolean) => {
    if (!cambioPendiente) return;
    try {
      const resueltoPor = await verificarConfirmante(cambioConfirmante, cambioPassword);
      validarResolucionCambioTurno({
        estado: cambioPendiente.estado,
        solicitadoPor: cambioPendiente.solicitadoPor,
        resueltoPor,
        aceptado,
        motivoRechazo: cambioMotivoRechazo
      });
      if (turnoSincronizado) {
        const res = await resolverCambioTurnoPos({
          id: cambioPendiente.id,
          aceptado,
          resueltoPor,
          motivoRechazo: cambioMotivoRechazo.trim() || undefined
        });
        if (!res.success) {
          registrarFalloSync(res);
          avisar.error(`El cambio de turno NO se resolvió en la base de datos: ${res.error}`);
          return;
        }
        setCambioPendiente(null);
        setCambioConfirmante('');
        setCambioPassword('');
        setCambioMotivoRechazo('');
        if (!aceptado) {
          avisar.exito(`Cambio de turno rechazado por ${resueltoPor} y registrado en la base de datos. El turno sigue abierto.`);
          return;
        }
        // Se verifica qué pasó de verdad releyendo el turno abierto:
        // con la 0008 se abre el turno entrante; sin ella, la RPC de
        // la 0005 solo marca el cambio aceptado y el turno sigue igual.
        const { turnoBase } = await cargarCaja();
        if (turnoBase && turnoBase.usuario.trim().toLowerCase() === resueltoPor.trim().toLowerCase()) {
          avisar.exito(`Cambio de turno aceptado por ${resueltoPor}: se cerró el turno saliente y quedó abierto su turno con el efectivo esperado.`);
        } else {
          avisar.info(
            `Cambio de turno aceptado por ${resueltoPor} y registrado en la base de datos, pero el turno abierto sigue a nombre de ${turnoBase?.usuario || 'quien lo abrió'}: cerrar el saliente y abrir el entrante requiere la migración 0008 propuesta, aún sin aplicar.`
          );
        }
        return;
      }
      setCambioPendiente(null);
      setCambioConfirmante('');
      setCambioPassword('');
      setCambioMotivoRechazo('');
      avisar.info(
        aceptado
          ? `Cambio de turno aceptado por ${resueltoPor} solo en esta sesión (modo local); el turno no cambió en la base de datos.`
          : `Cambio de turno rechazado por ${resueltoPor} solo en esta sesión (modo local).`
      );
    } catch (err) {
      avisar.error(err instanceof Error ? err.message : 'No se pudo resolver el cambio de turno.');
    }
  };

  const totalesSeleccionada = cuentaSeleccionada ? calcularTotalesCuenta(cuentaSeleccionada) : null;
  const resumenCorte = turno
    ? calcularEsperadoCorteCiego({ turno, pagos: pagosDelTurno, retiros: retirosTurno })
    : null;
  const diferenciaCorte = resumenCorte
    ? (Number(corteContado) || 0) - resumenCorte.esperadoEfectivo
    : 0;

  const selectorConfirmante = (
    valor: string,
    onChange: (v: string) => void,
    etiqueta: string
  ) => (
    <select
      value={valor}
      onChange={(e) => onChange(e.target.value)}
      className="w-full bg-white border border-slate-300 rounded-xl p-2 text-xs font-semibold cursor-pointer"
      aria-label={etiqueta}
    >
      <option value="">-- {etiqueta} --</option>
      {usuariosConfirmantes.map((u) => (
        <option key={u.id} value={u.username}>
          {u.name} ({u.username} · {u.roleLabel})
        </option>
      ))}
    </select>
  );

  const avisoSinVerificacion = !hayAlmacenLocal && (
    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
      No hay almacén local de usuarios para verificar credenciales del confirmante.
      La verificación con Supabase Auth depende de la Edge Function gestionar-usuarios
      (PR #7, aún no en main); mientras tanto esta acción queda bloqueada.
    </p>
  );

  return (
    <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
            Cobros — Caja y turnos
          </h1>
          <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
            Una sola caja física · Turno actual: {turno ? `${turno.nombreTurno} (abierto por ${turno.usuario})` : 'sin turno abierto'} · Usuario: {nombreUsuario} ({rolActual})
            {cargandoCaja ? ' · Cargando la caja…' : ''}
          </p>
        </div>
      </div>

      {avisoSync && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 text-xs font-medium">
          {avisoSync}
        </div>
      )}

      <section className="bg-white rounded-2xl p-md shadow-sm border border-teal-100"><h2 className="font-semibold text-sm">Movimientos por equipo y ubicación</h2>{alertaMismoUsuario(movimientosDispositivo,usuarioActual)&&<p role="alert" className="mt-2 text-xs font-semibold text-red-700 bg-red-50 rounded-xl p-2">{alertaMismoUsuario(movimientosDispositivo,usuarioActual)}</p>}<ul className="mt-2 space-y-2 max-h-56 overflow-auto">{movimientosDispositivo.slice(0,20).map(m=><li key={m.id} className="text-xs border-b pb-2"><b>{m.tipo}</b> · {m.usuario} · {new Date(m.creadoEn).toLocaleString('es-MX')}<br/>{m.dispositivo} · {m.ubicacion}<br/>{m.detalle}</li>)}</ul>{movimientosDispositivo.length===0&&<p className="text-xs mt-2">Aún no hay movimientos con equipo registrados.</p>}</section>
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
            onClick={() => void handleAbrirTurno()}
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
                Las cuentas abiertas de sesiones anteriores se cargan al entrar a la caja.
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
                    {cuentaSeleccionada.cargos.map((cargo) => {
                      const reversado = cargoEstaReversado(cuentaSeleccionada, cargo.id);
                      return (
                        <div key={cargo.id} className="flex justify-between items-center text-xs border-b border-slate-100 py-1 gap-2">
                          <span className={reversado ? 'line-through text-slate-400' : ''}>
                            {cargo.descripcion} <span className="text-slate-400">({cargo.origen})</span>
                            {reversado && <span className="text-red-600 no-underline"> · reversado</span>}
                          </span>
                          <span className="flex items-center gap-2 shrink-0">
                            <span className="font-semibold">{formatMXN(cargo.subtotal)}</span>
                            {cuentaSeleccionada.estado === 'abierta' && !reversado && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCargoAReversarId(cargoAReversarId === cargo.id ? null : cargo.id);
                                  setReversaMotivo('');
                                }}
                                className="px-2 py-1 rounded-lg bg-white border border-red-300 text-red-700 hover:bg-red-50 font-bold text-[11px] cursor-pointer"
                              >
                                Reversar
                              </button>
                            )}
                          </span>
                        </div>
                      );
                    })}
                    {cargoAReversarId && cuentaSeleccionada.estado === 'abierta' && (
                      <div className="flex flex-col gap-2 bg-red-50 border border-red-200 rounded-xl p-3">
                        <span className="font-semibold text-xs text-red-900">
                          Reversar cargo: el original queda intacto y se registra el movimiento de reversa.
                        </span>
                        <input
                          type="text"
                          value={reversaMotivo}
                          onChange={(e) => setReversaMotivo(e.target.value)}
                          placeholder="Motivo de la reversa (más de 15 caracteres)"
                          className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                        />
                        <div className="flex gap-xs">
                          <button
                            type="button"
                            disabled={!motivoValido(reversaMotivo)}
                            onClick={handleReversarCargo}
                            className="px-3 py-2 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
                          >
                            Confirmar reversa
                          </button>
                          <button
                            type="button"
                            onClick={() => setCargoAReversarId(null)}
                            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-xs cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                    {cuentaSeleccionada.movimientos
                      .filter((m) => m.tipo === 'reversa')
                      .map((m) => (
                        <div key={m.id} className="flex justify-between text-xs text-red-700 border-b border-slate-100 py-1">
                          <span>Reversa: {m.motivo}</span>
                          <span className="font-semibold">{formatMXN(m.monto)}</span>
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
                      <span className="flex justify-between text-slate-500"><span>Fondo inicial</span><span>{formatMXN(resumenCorte.fondoInicial)}</span></span>
                      <span className="flex justify-between text-slate-500"><span>+ Pagos en efectivo</span><span>{formatMXN(resumenCorte.pagosEfectivo)}</span></span>
                      <span className="flex justify-between text-slate-500"><span>− Retiros</span><span>{formatMXN(resumenCorte.totalRetiros)}</span></span>
                      <span className="flex justify-between"><span>Esperado efectivo</span><b>{formatMXN(resumenCorte.esperadoEfectivo)}</b></span>
                      <span className="flex justify-between"><span>Esperado terminal</span><b>{formatMXN(resumenCorte.esperadoTerminal)}</b></span>
                      <span className="flex justify-between"><span>Esperado transferencia</span><b>{formatMXN(resumenCorte.esperadoTransferencia)}</b></span>
                      <span className="flex justify-between border-t border-slate-200 pt-1">
                        <span>Diferencia</span>
                        <b className={diferenciaCorte === 0 ? 'text-green-700' : 'text-red-700'}>
                          {formatMXN(diferenciaCorte)}
                          {diferenciaCorte > 0 ? ' (sobrante)' : diferenciaCorte < 0 ? ' (faltante)' : ''}
                        </b>
                      </span>
                    </div>
                    <div className="flex gap-xs">
                      <button
                        type="button"
                        onClick={() => void handleConfirmarCierre()}
                        className="flex-1 px-4 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 text-white font-bold text-xs cursor-pointer"
                      >
                        Confirmar cierre
                      </button>
                      <span className="px-2 py-2.5 text-[11px] text-slate-500">Corte ciego: el contado ya no se puede editar tras revelar.</span>
                    </div>
                  </>
                )
              )}
            </div>

            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-2">
              <h3 className="font-headline-sm text-sm font-semibold text-slate-900">Retiro de caja</h3>
              <p className="text-[11px] text-slate-500">
                Todos pueden retirar (P3). Quien confirma debe ser otro usuario y escribir su contraseña: se verifica, no es texto libre.
              </p>
              {avisoSinVerificacion}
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
              {selectorConfirmante(retiroConfirmante, setRetiroConfirmante, 'Confirmado por (otro usuario)')}
              <input
                type="password"
                value={retiroPassword}
                onChange={(e) => setRetiroPassword(e.target.value)}
                placeholder="Contraseña de quien confirma"
                autoComplete="off"
                className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
              />
              <button
                type="button"
                disabled={!hayAlmacenLocal}
                onClick={() => void handleRetiro()}
                className="px-4 py-2.5 rounded-xl bg-slate-900 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
              >
                Registrar retiro
              </button>
              {retirosTurno.length > 0 && (
                <div className="text-[11px] text-slate-500 flex flex-col gap-1 border-t border-slate-100 pt-2">
                  {retirosTurno.map((r) => (
                    <span key={r.id} className="flex justify-between">
                      <span>Retiro · {r.motivo} ({r.retiradoPor} / confirma {r.confirmadoPor})</span>
                      <b>{formatMXN(r.monto)}</b>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200 flex flex-col gap-2">
              <h3 className="font-headline-sm text-sm font-semibold text-slate-900">Cambio de turno</h3>
              <p className="text-[11px] text-slate-500">
                El turno es un evento, sin horario fijo (P2). Lo solicita quien sale y lo acepta o rechaza otro usuario con sus credenciales.
              </p>
              {!cambioPendiente ? (
                <button
                  type="button"
                  onClick={() => void handleSolicitarCambioTurno()}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
                >
                  Solicitar cambio de turno
                </button>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
                    Cambio solicitado por {cambioPendiente.solicitadoPor}. Pendiente de que otro usuario lo acepte o rechace con sus credenciales.
                  </p>
                  {avisoSinVerificacion}
                  {selectorConfirmante(cambioConfirmante, setCambioConfirmante, 'Acepta/rechaza (otro usuario)')}
                  <input
                    type="password"
                    value={cambioPassword}
                    onChange={(e) => setCambioPassword(e.target.value)}
                    placeholder="Contraseña de quien acepta/rechaza"
                    autoComplete="off"
                    className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                  />
                  <input
                    type="text"
                    value={cambioMotivoRechazo}
                    onChange={(e) => setCambioMotivoRechazo(e.target.value)}
                    placeholder="Motivo (solo si rechaza)"
                    className="w-full bg-white border border-slate-300 rounded-xl py-2 px-3 text-xs font-semibold outline-none"
                  />
                  <div className="flex gap-xs">
                    <button
                      type="button"
                      disabled={!hayAlmacenLocal}
                      onClick={() => void handleResolverCambioTurno(true)}
                      className="flex-1 px-4 py-2.5 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
                    >
                      Aceptar cambio
                    </button>
                    <button
                      type="button"
                      disabled={!hayAlmacenLocal}
                      onClick={() => void handleResolverCambioTurno(false)}
                      className="flex-1 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 font-bold text-xs cursor-pointer"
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
    </div>
  );
};
