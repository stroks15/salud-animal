// ============================================================================
// Pruebas del plan de llamadas RPC del POS (cliente Supabase mockeado).
// Verifican QUÉ RPC se llama con QUÉ parámetros por operación: la RLS
// de la migración 0005 rechaza INSERT/UPDATE directos en cargos,
// pagos, descuentos, cortes, retiros y borrados, así que ninguna
// escritura puede volver a ser un insert directo sin que esto falle.
// Para correrlas: npx vitest run src/domain/services/posSupabase.test.ts
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelarCuentaPos,
  cerrarTurnoCiegoPos,
  establecerClientePosParaPruebas,
  insertarCargoPos,
  insertarCuentaPos,
  insertarDescuentoPos,
  insertarPagoPos,
  insertarRegistroBorradoPos,
  insertarRetiroPos,
  insertarTurnoCajaPos,
  obtenerCambioTurnoPendientePos,
  obtenerCuentasAbiertasPos,
  obtenerRetirosTurnoPos,
  obtenerTurnoAbiertoPos,
  resolverCambioTurnoPos,
  reversarCargoPos,
  solicitarCambioTurnoPos
} from './posSupabase';
import type {
  PosCargo,
  PosCuenta,
  PosCorteCaja,
  PosDescuento,
  PosPago,
  PosRegistroBorrado,
  PosRetiro,
  PosTurnoCaja
} from '../posTypes';

type Fila = Record<string, unknown>;

/** Constructor de consultas SELECT encadenable y "thenable", como el
 *  query builder de supabase-js para las lecturas que usa el POS. */
function consultaMock(filas: Fila[]) {
  const consulta: Record<string, unknown> = {};
  for (const metodo of ['select', 'eq', 'in', 'order', 'limit']) {
    consulta[metodo] = vi.fn(() => consulta);
  }
  consulta.then = (resolver: (v: { data: Fila[]; error: null }) => unknown) =>
    Promise.resolve({ data: filas, error: null }).then(resolver);
  return consulta;
}

interface ClienteMock {
  rpc: ReturnType<typeof vi.fn>;
  from: ReturnType<typeof vi.fn>;
  auth: { getSession: ReturnType<typeof vi.fn> };
  tablas: Record<string, Fila[]>;
}

function crearClienteMock(opciones?: {
  conSesion?: boolean;
  respuestaRpc?: (nombre: string) => { data: unknown; error: unknown };
  tablas?: Record<string, Fila[]>;
}): ClienteMock {
  const tablas = opciones?.tablas || {};
  return {
    tablas,
    rpc: vi.fn(async (nombre: string) =>
      opciones?.respuestaRpc
        ? opciones.respuestaRpc(nombre)
        : { data: null, error: null }
    ),
    from: vi.fn((tabla: string) => consultaMock(tablas[tabla] || [])),
    auth: {
      getSession: vi.fn(async () => ({
        data: {
          session:
            opciones?.conSesion === false
              ? null
              : {
                  user: {
                    email: 'luis@salud-animal.mx',
                    user_metadata: {},
                    app_metadata: { role: 'recepcion' }
                  }
                }
        }
      }))
    }
  };
}

const cuenta: PosCuenta = {
  id: 'pos-cuenta-1',
  folio: 'CTA-000001',
  patientId: '11111111-2222-3333-4444-555555555555',
  trabajador: 'Luis',
  estado: 'abierta',
  totalEsperado: 500,
  totalCobrado: 0,
  cargos: [],
  pagos: [],
  descuentos: [],
  movimientos: [],
  createdAt: '2026-12-15T12:00:00.000Z'
};

const cargo: PosCargo = {
  id: 'pos-cargo-1',
  cuentaId: 'pos-cuenta-1',
  conceptoId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  descripcion: 'Consulta general',
  cantidad: 1,
  precioUnitario: 500,
  subtotal: 500,
  origen: 'consulta',
  creadoPor: 'Luis',
  createdAt: '2026-12-15T12:00:00.000Z'
};

const pago: PosPago = {
  id: 'pos-pago-1',
  cuentaId: 'pos-cuenta-1',
  turnoCajaId: 'pos-turno-1',
  metodo: 'transferencia',
  monto: 300,
  referencia: 'REF-123',
  creadoPor: 'Luis',
  createdAt: '2026-12-15T12:05:00.000Z'
};

const descuento: PosDescuento = {
  id: 'pos-desc-1',
  cuentaId: 'pos-cuenta-1',
  tipo: 'cortesia',
  monto: 100,
  motivo: 'Cliente frecuente',
  aplicadoPor: 'Luis',
  createdAt: '2026-12-15T12:06:00.000Z'
};

const turno: PosTurnoCaja = {
  id: 'pos-turno-1',
  usuario: 'Luis',
  nombreTurno: 'Turno',
  fondoInicial: 500,
  estado: 'abierto',
  abiertoEn: '2026-12-15T08:00:00.000Z'
};

const corte: PosCorteCaja = {
  id: 'pos-corte-1',
  turnoCajaId: 'pos-turno-1',
  contadoEfectivo: 660,
  esperadoEfectivo: 680,
  esperadoTerminal: 250,
  esperadoTransferencia: 150,
  diferencia: -20,
  cerradoPor: 'Luis',
  createdAt: '2026-12-15T20:00:00.000Z'
};

const retiro: PosRetiro = {
  id: 'pos-retiro-1',
  turnoCajaId: 'pos-turno-1',
  monto: 120,
  motivo: 'Compra de insumos',
  retiradoPor: 'Luis',
  confirmadoPor: 'Carlos',
  confirmadoEn: '2026-12-15T13:00:00.000Z'
};

const registroBorrado: PosRegistroBorrado = {
  id: 'pos-borrado-1',
  cuentaId: 'pos-cuenta-1',
  usuario: 'Luis',
  inicioEn: '2026-12-15T12:00:00.000Z',
  cierreEn: '2026-12-15T12:10:00.000Z',
  dispositivo: 'Mostrador 1',
  montoTotalEsperado: 500,
  snapshot: {
    folioCuenta: 'CTA-000001',
    trabajador: 'Luis',
    cargos: [],
    pagos: [],
    descuentos: [],
    montoTotalEsperado: 500,
    montoTotalCobrado: 0
  },
  createdAt: '2026-12-15T12:10:00.000Z'
};

let cliente: ClienteMock;

beforeEach(() => {
  cliente = crearClienteMock();
  establecerClientePosParaPruebas(cliente);
});

afterEach(() => {
  establecerClientePosParaPruebas(null);
  vi.restoreAllMocks();
});

describe('plan de llamadas RPC por operación', () => {
  it('crear cuenta: salud_animal_pos_crear_cuenta y folio de la base', async () => {
    cliente = crearClienteMock({
      respuestaRpc: () => ({
        data: { id: 'pos-cuenta-1', folio: 'CTA-000042' },
        error: null
      })
    });
    establecerClientePosParaPruebas(cliente);
    const res = await insertarCuentaPos(cuenta);
    expect(cliente.rpc).toHaveBeenCalledTimes(1);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_crear_cuenta', {
      p_id: 'pos-cuenta-1',
      p_patient_id: '11111111-2222-3333-4444-555555555555',
      p_consulta_id: null,
      p_recibo_id: null,
      p_trabajador: 'Luis'
    });
    expect(res).toEqual({ success: true, id: 'pos-cuenta-1', folio: 'CTA-000042' });
    expect(cliente.from).not.toHaveBeenCalled();
  });

  it('agregar cargo: salud_animal_pos_agregar_cargo con concepto traducido', async () => {
    const res = await insertarCargoPos(cargo);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_agregar_cargo', {
      p_id: 'pos-cargo-1',
      p_cuenta_id: 'pos-cuenta-1',
      p_concepto_id: 'pos-concepto-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      p_descripcion: 'Consulta general',
      p_cantidad: 1,
      p_precio_unitario: 500,
      p_origen: 'consulta',
      p_creado_por: 'Luis'
    });
    expect(res.success).toBe(true);
  });

  it('pago: salud_animal_pos_registrar_pago (firma de la migración 0005)', async () => {
    await insertarPagoPos(pago);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_registrar_pago', {
      p_id: 'pos-pago-1',
      p_cuenta_id: 'pos-cuenta-1',
      p_turno_caja_id: 'pos-turno-1',
      p_metodo: 'transferencia',
      p_monto: 300,
      p_ultimos_4: null,
      p_referencia: 'REF-123',
      p_creado_por: 'Luis'
    });
  });

  it('descuento: salud_animal_pos_aplicar_descuento', async () => {
    await insertarDescuentoPos(descuento);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_aplicar_descuento', {
      p_id: 'pos-desc-1',
      p_cuenta_id: 'pos-cuenta-1',
      p_tipo: 'cortesia',
      p_monto: 100,
      p_motivo: 'Cliente frecuente',
      p_aplicado_por: 'Luis'
    });
  });

  it('cancelación con motivo: salud_animal_pos_cancelar_cuenta (antes no se escribía)', async () => {
    const res = await cancelarCuentaPos(
      'pos-cuenta-1',
      'El tutor decidió no atender hoy',
      'Luis'
    );
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_cancelar_cuenta', {
      p_cuenta_id: 'pos-cuenta-1',
      p_motivo: 'El tutor decidió no atender hoy',
      p_cancelado_por: 'Luis'
    });
    expect(res.success).toBe(true);
  });

  it('reversa: salud_animal_pos_reversar_cargo', async () => {
    await reversarCargoPos({
      movimientoId: 'pos-mov-9',
      cuentaId: 'pos-cuenta-1',
      cargoId: 'pos-cargo-1',
      motivo: 'Se cobró por error la consulta',
      creadoPor: 'Luis'
    });
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_reversar_cargo', {
      p_id: 'pos-mov-9',
      p_cuenta_id: 'pos-cuenta-1',
      p_cargo_id: 'pos-cargo-1',
      p_motivo: 'Se cobró por error la consulta',
      p_creado_por: 'Luis'
    });
  });

  it('abrir turno: salud_animal_pos_abrir_turno', async () => {
    await insertarTurnoCajaPos(turno);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_abrir_turno', {
      p_id: 'pos-turno-1',
      p_usuario: 'Luis',
      p_nombre_turno: 'Turno',
      p_fondo_inicial: 500
    });
  });

  it('cierre ciego: salud_animal_pos_cerrar_turno_ciego y lee el corte guardado', async () => {
    cliente = crearClienteMock({
      tablas: {
        salud_animal_pos_cortes_caja: [
          {
            id: 'pos-corte-1',
            turno_caja_id: 'pos-turno-1',
            contado_efectivo: 660,
            esperado_efectivo: 300,
            esperado_terminal: 250,
            esperado_transferencia: 150,
            diferencia: 360,
            cerrado_por: 'Luis',
            created_at: '2026-12-15T20:00:00.000Z'
          }
        ]
      }
    });
    establecerClientePosParaPruebas(cliente);
    const res = await cerrarTurnoCiegoPos(corte);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_cerrar_turno_ciego', {
      p_id: 'pos-corte-1',
      p_turno_caja_id: 'pos-turno-1',
      p_contado_efectivo: 660,
      p_cerrado_por: 'Luis'
    });
    expect(res.success).toBe(true);
    // El corte de la base (RPC 0005, sin fondo/retiros) se devuelve tal
    // cual para que la UI avise la diferencia hasta aplicar la 0008.
    expect(res.corte?.esperadoEfectivo).toBe(300);
    expect(res.corte?.diferencia).toBe(360);
  });

  it('retiro: salud_animal_pos_retirar_dinero con confirmante verificado', async () => {
    await insertarRetiroPos(retiro);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_retirar_dinero', {
      p_id: 'pos-retiro-1',
      p_turno_caja_id: 'pos-turno-1',
      p_monto: 120,
      p_motivo: 'Compra de insumos',
      p_retirado_por: 'Luis',
      p_confirmado_por: 'Carlos'
    });
  });

  it('"Borrar y cerrar": salud_animal_pos_borrar_y_cerrar con snapshot', async () => {
    await insertarRegistroBorradoPos(registroBorrado);
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_borrar_y_cerrar', {
      p_id: 'pos-borrado-1',
      p_cuenta_id: 'pos-cuenta-1',
      p_usuario: 'Luis',
      p_dispositivo: 'Mostrador 1',
      p_snapshot: registroBorrado.snapshot
    });
  });

  it('cambio de turno: solicitar y resolver por RPC', async () => {
    await solicitarCambioTurnoPos({
      id: 'pos-cambio-turno-1',
      turnoSalienteId: 'pos-turno-1',
      solicitadoPor: 'Luis'
    });
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_solicitar_cambio_turno', {
      p_id: 'pos-cambio-turno-1',
      p_turno_saliente_id: 'pos-turno-1',
      p_solicitado_por: 'Luis'
    });

    await resolverCambioTurnoPos({
      id: 'pos-cambio-turno-1',
      aceptado: false,
      resueltoPor: 'Carlos',
      motivoRechazo: 'Todavía hay pacientes en espera'
    });
    expect(cliente.rpc).toHaveBeenCalledWith('salud_animal_pos_resolver_cambio_turno', {
      p_id: 'pos-cambio-turno-1',
      p_aceptado: false,
      p_resuelto_por: 'Carlos',
      p_motivo_rechazo: 'Todavía hay pacientes en espera'
    });
  });

  it('ninguna operación escribe con insert/update directo', async () => {
    await insertarCuentaPos(cuenta);
    await insertarCargoPos(cargo);
    await insertarPagoPos(pago);
    await insertarDescuentoPos(descuento);
    await cancelarCuentaPos('pos-cuenta-1', 'El tutor decidió no atender hoy', 'Luis');
    await insertarTurnoCajaPos(turno);
    await insertarRetiroPos(retiro);
    await insertarRegistroBorradoPos(registroBorrado);
    expect(cliente.rpc).toHaveBeenCalledTimes(8);
    expect(cliente.from).not.toHaveBeenCalled();
  });
});

describe('modo local y migración 0008 sin aplicar', () => {
  it('sin sesión Auth no se llama ninguna RPC y se devuelve modo local', async () => {
    cliente = crearClienteMock({ conSesion: false });
    establecerClientePosParaPruebas(cliente);
    const res = await insertarPagoPos(pago);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Modo local');
    expect(cliente.rpc).not.toHaveBeenCalled();
  });

  it('paciente con id local: la cuenta queda en modo local sin llamar RPC', async () => {
    const res = await insertarCuentaPos({ ...cuenta, patientId: 'patient-1' });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Modo local');
    expect(cliente.rpc).not.toHaveBeenCalled();
  });

  it('RPC inexistente (PGRST202): error claro en español que pide la migración 0008', async () => {
    cliente = crearClienteMock({
      respuestaRpc: () => ({
        data: null,
        error: {
          code: 'PGRST202',
          message: 'Could not find the function public.salud_animal_pos_agregar_cargo in the schema cache'
        }
      })
    });
    establecerClientePosParaPruebas(cliente);
    const res = await insertarCargoPos(cargo);
    expect(res.success).toBe(false);
    expect(res.error).toContain('salud_animal_pos_agregar_cargo');
    expect(res.error).toContain('migración 0008');
    expect(res.error).toContain('solo en esta sesión');
  });

  it('un rechazo real de la base se devuelve tal cual, sin disfrazarlo de modo local', async () => {
    cliente = crearClienteMock({
      respuestaRpc: () => ({
        data: null,
        error: { code: 'P0001', message: 'Ya hay un turno de caja abierto en la clínica' }
      })
    });
    establecerClientePosParaPruebas(cliente);
    const res = await insertarTurnoCajaPos(turno);
    expect(res.success).toBe(false);
    expect(res.error).toBe('Ya hay un turno de caja abierto en la clínica');
  });
});

describe('carga de la caja al abrir (lecturas SELECT)', () => {
  it('cuentas abiertas con cargos, pagos, descuentos y reversas', async () => {
    cliente = crearClienteMock({
      tablas: {
        salud_animal_vw_pos_cuentas: [
          {
            id: 'pos-cuenta-1',
            folio: 'CTA-000007',
            patientId: '11111111-2222-3333-4444-555555555555',
            patientName: 'Firulais',
            ownerName: 'Ana',
            trabajador: 'Luis',
            estado: 'abierta',
            totalEsperado: 400,
            totalCobrado: 100,
            createdAt: '2026-12-14T10:00:00.000Z'
          }
        ],
        salud_animal_pos_cargos_cuenta: [
          {
            id: 'pos-cargo-1',
            cuenta_id: 'pos-cuenta-1',
            concepto_id: null,
            descripcion: 'Consulta general',
            cantidad: 1,
            precio_unitario: 500,
            subtotal: 500,
            origen: 'consulta',
            creado_por: 'Luis',
            created_at: '2026-12-14T10:00:00.000Z'
          }
        ],
        salud_animal_pos_pagos_cuenta: [
          {
            id: 'pos-pago-1',
            cuenta_id: 'pos-cuenta-1',
            turno_caja_id: 'pos-turno-1',
            metodo: 'efectivo',
            monto: 100,
            ultimos_4: null,
            referencia: null,
            creado_por: 'Luis',
            created_at: '2026-12-14T10:05:00.000Z'
          }
        ],
        salud_animal_pos_descuentos_cuenta: [
          {
            id: 'pos-desc-1',
            cuenta_id: 'pos-cuenta-1',
            tipo: 'descuento',
            monto: 50,
            motivo: 'Cliente frecuente',
            aplicado_por: 'Luis',
            created_at: '2026-12-14T10:06:00.000Z'
          }
        ],
        salud_animal_pos_movimientos_cuenta: [
          {
            id: 'pos-mov-9',
            cuenta_id: 'pos-cuenta-1',
            tipo: 'reversa',
            monto: -50,
            motivo: 'Cargo duplicado por error',
            cargo_id: 'pos-cargo-2',
            creado_por: 'Luis',
            created_at: '2026-12-14T10:07:00.000Z'
          }
        ]
      }
    });
    establecerClientePosParaPruebas(cliente);
    const cuentas = await obtenerCuentasAbiertasPos();
    expect(cuentas).toHaveLength(1);
    expect(cuentas[0].folio).toBe('CTA-000007');
    expect(cuentas[0].patientName).toBe('Firulais');
    expect(cuentas[0].cargos).toHaveLength(1);
    expect(cuentas[0].pagos[0].monto).toBe(100);
    expect(cuentas[0].descuentos[0].monto).toBe(50);
    expect(cuentas[0].movimientos[0].tipo).toBe('reversa');
    expect(cuentas[0].movimientos[0].cargoId).toBe('pos-cargo-2');
  });

  it('turno abierto, retiros del turno y cambio pendiente', async () => {
    cliente = crearClienteMock({
      tablas: {
        salud_animal_pos_turnos_caja: [
          {
            id: 'pos-turno-1',
            usuario: 'Luis',
            nombre_turno: 'Turno',
            fondo_inicial: 500,
            estado: 'abierto',
            abierto_en: '2026-12-15T08:00:00.000Z'
          }
        ],
        salud_animal_pos_retiros_caja: [
          {
            id: 'pos-retiro-1',
            turno_caja_id: 'pos-turno-1',
            monto: 120,
            motivo: 'Compra de insumos',
            retirado_por: 'Luis',
            confirmado_por: 'Carlos',
            confirmado_en: '2026-12-15T13:00:00.000Z',
            created_at: '2026-12-15T13:00:00.000Z'
          }
        ],
        salud_animal_pos_cambios_turno: [
          {
            id: 'pos-cambio-turno-1',
            turno_saliente_id: 'pos-turno-1',
            turno_entrante_id: null,
            solicitado_por: 'Luis',
            aceptado_por: null,
            estado: 'pendiente',
            motivo_rechazo: null,
            creado_en: '2026-12-15T14:00:00.000Z',
            resuelto_en: null
          }
        ]
      }
    });
    establecerClientePosParaPruebas(cliente);

    const turnoAbierto = await obtenerTurnoAbiertoPos();
    expect(turnoAbierto?.id).toBe('pos-turno-1');
    expect(turnoAbierto?.fondoInicial).toBe(500);

    const retiros = await obtenerRetirosTurnoPos('pos-turno-1');
    expect(retiros).toHaveLength(1);
    expect(retiros[0].confirmadoPor).toBe('Carlos');

    const cambio = await obtenerCambioTurnoPendientePos();
    expect(cambio?.id).toBe('pos-cambio-turno-1');
    expect(cambio?.solicitadoPor).toBe('Luis');
    expect(cambio?.estado).toBe('pendiente');
  });

  it('sin sesión Auth las lecturas devuelven vacío (modo local)', async () => {
    cliente = crearClienteMock({ conSesion: false });
    establecerClientePosParaPruebas(cliente);
    expect(await obtenerCuentasAbiertasPos()).toEqual([]);
    expect(await obtenerTurnoAbiertoPos()).toBeNull();
    expect(await obtenerCambioTurnoPendientePos()).toBeNull();
    expect(cliente.from).not.toHaveBeenCalled();
  });
});
