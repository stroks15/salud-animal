// ============================================================================
// Pruebas del POS y control antifraude (lógica pura, sin Supabase ni DOM).
// Cubren las reglas del Prompt Maestro que no deben romperse:
// motivo > 15 caracteres, cierre ciego, pagos sin exceder saldo,
// descuentos con motivo, "Borrar y cerrar" que nunca borra, doble
// confirmación de retiros y una sola caja física.
// Para correrlas: npm test (vitest).
// ============================================================================

import { describe, it, expect } from 'vitest';
import {
  abrirTurnoCaja,
  agregarCargoACuenta,
  aplicarDescuentoEnCuenta,
  calcularHashCadena,
  calcularTotalesCuenta,
  calcularEsperadoCorteCiego,
  cancelarCuentaConMotivo,
  caracteresRestantesMotivo,
  cargoEstaReversado,
  cerrarTurnoCiego,
  crearCuentaPos,
  crearRegistroBorrado,
  crearReversaDeCargo,
  esEventoSospechoso,
  generarSnapshotBorrado,
  MENSAJE_BORRAR_Y_CERRAR,
  motivoValido,
  puedeVerReporteTrabajadores,
  registrarPagoEnCuenta,
  resumirSemanaTrabajador,
  solicitarCambioTurno,
  validarResolucionCambioTurno,
  validarRetiroDobleConfirmacion
} from './posService';
import type { PosCuenta, PosPago, PosRetiro } from '../posTypes';

function cuentaConCargo(monto = 500): PosCuenta {
  let cuenta = crearCuentaPos({ patientId: 'patient-1', trabajador: 'Luis' });
  const r = agregarCargoACuenta(cuenta, {
    descripcion: 'Consulta general',
    cantidad: 1,
    precioUnitario: monto,
    origen: 'consulta',
    creadoPor: 'Luis'
  });
  cuenta = r.cuenta;
  return cuenta;
}

describe('motivo de cancelación (más de 15 caracteres)', () => {
  it('rechaza un motivo de exactamente 15 caracteres', () => {
    expect(motivoValido('123456789012345')).toBe(false);
  });

  it('acepta un motivo de 16 caracteres', () => {
    expect(motivoValido('1234567890123456')).toBe(true);
  });

  it('el contador en vivo dice cuántos faltan', () => {
    expect(caracteresRestantesMotivo('Corto')).toBe(11);
    expect(caracteresRestantesMotivo('1234567890123456')).toBe(0);
  });

  it('cancelarCuentaConMotivo exige más de 15 caracteres', () => {
    const cuenta = crearCuentaPos({ trabajador: 'Luis' });
    expect(() => cancelarCuentaConMotivo(cuenta, 'Motivo corto', 'Luis')).toThrow(
      'más de 15 caracteres'
    );
    const cancelada = cancelarCuentaConMotivo(cuenta, 'El tutor decidió no atender hoy', 'Luis');
    expect(cancelada.estado).toBe('cancelada');
    expect(cancelada.motivoCancelacion).toBe('El tutor decidió no atender hoy');
  });
});

describe('cuentas y cargos automáticos', () => {
  it('una cuenta nueva empieza en cero y abierta', () => {
    const cuenta = crearCuentaPos({ patientId: 'patient-1', trabajador: 'Luis' });
    expect(cuenta.estado).toBe('abierta');
    expect(calcularTotalesCuenta(cuenta).totalEsperado).toBe(0);
  });

  it('el cargo actualiza el total esperado y queda registrado', () => {
    const cuenta = cuentaConCargo(350);
    const totales = calcularTotalesCuenta(cuenta);
    expect(totales.totalEsperado).toBe(350);
    expect(cuenta.cargos).toHaveLength(1);
    expect(cuenta.movimientos.some((m) => m.tipo === 'cargo')).toBe(true);
  });

  it('no se agregan cargos a una cuenta cerrada', () => {
    const cuenta = cancelarCuentaConMotivo(
      crearCuentaPos({ trabajador: 'Luis' }),
      'El tutor decidió no atender hoy',
      'Luis'
    );
    expect(() =>
      agregarCargoACuenta(cuenta, {
        descripcion: 'Consulta',
        cantidad: 1,
        precioUnitario: 100,
        origen: 'consulta',
        creadoPor: 'Luis'
      })
    ).toThrow('cerrada o cancelada');
  });
});

describe('pagos mixtos y parciales', () => {
  it('un pago parcial deja saldo pendiente', () => {
    const cuenta = cuentaConCargo(500);
    const { cuenta: actualizada } = registrarPagoEnCuenta(cuenta, {
      metodo: 'efectivo',
      monto: 200,
      creadoPor: 'Luis'
    });
    const totales = calcularTotalesCuenta(actualizada);
    expect(totales.totalCobrado).toBe(200);
    expect(totales.saldoPendiente).toBe(300);
    expect(actualizada.estado).toBe('abierta');
  });

  it('pagos mixtos (efectivo + terminal) liquidan la cuenta', () => {
    let cuenta = cuentaConCargo(500);
    cuenta = registrarPagoEnCuenta(cuenta, {
      metodo: 'efectivo',
      monto: 300,
      creadoPor: 'Luis'
    }).cuenta;
    cuenta = registrarPagoEnCuenta(cuenta, {
      metodo: 'terminal',
      monto: 200,
      ultimos4: '1234',
      creadoPor: 'Luis'
    }).cuenta;
    const totales = calcularTotalesCuenta(cuenta);
    expect(totales.saldoPendiente).toBe(0);
    expect(cuenta.estado).toBe('cobrada');
  });

  it('un pago no puede exceder el saldo pendiente', () => {
    const cuenta = cuentaConCargo(500);
    expect(() =>
      registrarPagoEnCuenta(cuenta, { metodo: 'efectivo', monto: 501, creadoPor: 'Luis' })
    ).toThrow('excede el saldo pendiente');
  });

  it('la transferencia exige referencia', () => {
    const cuenta = cuentaConCargo(500);
    expect(() =>
      registrarPagoEnCuenta(cuenta, { metodo: 'transferencia', monto: 100, creadoPor: 'Luis' })
    ).toThrow('referencia');
  });
});

describe('descuentos y cortesías (P4)', () => {
  it('exigen motivo obligatorio', () => {
    const cuenta = cuentaConCargo(500);
    expect(() =>
      aplicarDescuentoEnCuenta(cuenta, {
        tipo: 'descuento',
        monto: 50,
        motivo: '   ',
        aplicadoPor: 'Luis'
      })
    ).toThrow('motivo');
  });

  it('reducen el total esperado y registran quién lo aplicó', () => {
    const cuenta = cuentaConCargo(500);
    const { cuenta: actualizada, descuento } = aplicarDescuentoEnCuenta(cuenta, {
      tipo: 'cortesia',
      monto: 100,
      motivo: 'Cortesía por ser cliente frecuente',
      aplicadoPor: 'Luis'
    });
    expect(calcularTotalesCuenta(actualizada).totalEsperado).toBe(400);
    expect(descuento.aplicadoPor).toBe('Luis');
  });
});

describe('corrección con reversa (inmutabilidad)', () => {
  it('la reversa es un movimiento: no borra ni edita el cargo original ni crea un cargo negativo', () => {
    const cuenta = cuentaConCargo(500);
    const cargoId = cuenta.cargos[0].id;
    const { cuenta: corregida, movimiento } = crearReversaDeCargo(
      cuenta,
      cargoId,
      'Se cobró por error la consulta',
      'Luis'
    );
    // La tabla de cargos tiene CHECK subtotal >= 0: un cargo negativo
    // sería rechazado por la base; la corrección vive en movimientos.
    expect(corregida.cargos).toHaveLength(1);
    expect(corregida.cargos[0].subtotal).toBe(500);
    expect(movimiento.tipo).toBe('reversa');
    expect(movimiento.monto).toBe(-500);
    expect(movimiento.cargoId).toBe(cargoId);
    expect(cargoEstaReversado(corregida, cargoId)).toBe(true);
    const totales = calcularTotalesCuenta(corregida);
    expect(totales.totalEsperado).toBe(0);
    expect(totales.totalReversas).toBe(500);
    expect(totales.saldoPendiente).toBe(0);
  });

  it('un cargo no se reversa dos veces y la reversa exige motivo largo', () => {
    const cuenta = cuentaConCargo(500);
    const cargoId = cuenta.cargos[0].id;
    expect(() => crearReversaDeCargo(cuenta, cargoId, 'Error', 'Luis')).toThrow(
      'más de 15 caracteres'
    );
    const { cuenta: corregida } = crearReversaDeCargo(
      cuenta,
      cargoId,
      'Se cobró por error la consulta',
      'Luis'
    );
    expect(() =>
      crearReversaDeCargo(corregida, cargoId, 'Otra vez el mismo error', 'Luis')
    ).toThrow('ya fue reversado');
  });

  it('no se reversa un cargo mayor al saldo pendiente (parte ya cobrada)', () => {
    let cuenta = cuentaConCargo(500);
    cuenta = registrarPagoEnCuenta(cuenta, {
      metodo: 'efectivo',
      monto: 200,
      creadoPor: 'Luis'
    }).cuenta;
    expect(() =>
      crearReversaDeCargo(cuenta, cuenta.cargos[0].id, 'Se cobró por error la consulta', 'Luis')
    ).toThrow('saldo pendiente');
  });
});

describe('"Borrar y cerrar" nunca borra', () => {
  it('guarda el snapshot completo y marca la cuenta cerrada sin cobro', () => {
    const cuenta = cuentaConCargo(500);
    const { registro, cuenta: cerrada } = crearRegistroBorrado(
      cuenta,
      'Luis',
      'Mostrador 1',
      { sintomas: 'Vómito', notas: 'Revisión general' }
    );
    expect(cerrada.estado).toBe('cerrada_sin_cobro');
    expect(registro.montoTotalEsperado).toBe(500);
    expect(registro.snapshot.cargos).toHaveLength(1);
    expect(registro.snapshot.consulta?.sintomas).toBe('Vómito');
    expect(generarSnapshotBorrado(cuenta).montoTotalEsperado).toBe(500);
  });

  it('el mensaje al trabajador es neutro', () => {
    expect(MENSAJE_BORRAR_Y_CERRAR).toBe('Registro cerrado');
    expect(MENSAJE_BORRAR_Y_CERRAR.toLowerCase()).not.toContain('elimin');
    expect(MENSAJE_BORRAR_Y_CERRAR.toLowerCase()).not.toContain('borr');
  });
});

describe('turnos de caja y cierre ciego', () => {
  it('no se abre un segundo turno si ya hay uno abierto (una sola caja)', () => {
    const abierto = abrirTurnoCaja({
      usuario: 'Luis',
      fondoInicial: 500,
      turnoAbiertoExistente: null
    });
    expect(() =>
      abrirTurnoCaja({ usuario: 'Carlos', fondoInicial: 0, turnoAbiertoExistente: abierto })
    ).toThrow('Ya hay un turno');
  });

  it('el cierre ciego: esperado = fondo inicial + efectivo − retiros, con desglose', () => {
    const turno = abrirTurnoCaja({ usuario: 'Luis', fondoInicial: 500, turnoAbiertoExistente: null });
    const pagos: PosPago[] = [
      { id: 'p1', cuentaId: 'c1', turnoCajaId: turno.id, metodo: 'efectivo', monto: 300, creadoPor: 'Luis', createdAt: '' },
      { id: 'p2', cuentaId: 'c1', turnoCajaId: turno.id, metodo: 'terminal', monto: 200, creadoPor: 'Luis', createdAt: '' },
      { id: 'p3', cuentaId: 'c2', turnoCajaId: turno.id, metodo: 'transferencia', monto: 150, creadoPor: 'Luis', createdAt: '' },
      { id: 'p4', cuentaId: 'c3', turnoCajaId: turno.id, metodo: 'tarjeta', monto: 50, creadoPor: 'Luis', createdAt: '' },
      // Pago de OTRO turno: no debe contar en este corte.
      { id: 'p5', cuentaId: 'c4', turnoCajaId: 'pos-turno-otro', metodo: 'efectivo', monto: 999, creadoPor: 'Luis', createdAt: '' }
    ];
    const retiros: PosRetiro[] = [
      { id: 'r1', turnoCajaId: turno.id, monto: 120, motivo: 'Compra de insumos', retiradoPor: 'Luis', confirmadoPor: 'Carlos', confirmadoEn: '' },
      { id: 'r2', turnoCajaId: 'pos-turno-otro', monto: 999, motivo: 'Otro turno', retiradoPor: 'Luis', confirmadoPor: 'Carlos', confirmadoEn: '' }
    ];
    const esperado = calcularEsperadoCorteCiego({ turno, pagos, retiros });
    expect(esperado.fondoInicial).toBe(500);
    expect(esperado.pagosEfectivo).toBe(300);
    expect(esperado.totalRetiros).toBe(120);
    expect(esperado.esperadoEfectivo).toBe(680);
    expect(esperado.esperadoTerminal).toBe(250);
    expect(esperado.esperadoTransferencia).toBe(150);

    // Contado 660 contra 680 esperados: faltante de 20.
    const { corte, turno: cerrado } = cerrarTurnoCiego({
      turno,
      contadoEfectivo: 660,
      pagos,
      retiros,
      cerradoPor: 'Luis'
    });
    expect(corte.esperadoEfectivo).toBe(680);
    expect(corte.esperadoTerminal).toBe(250);
    expect(corte.esperadoTransferencia).toBe(150);
    expect(corte.diferencia).toBe(-20);
    expect(corte.fondoInicial).toBe(500);
    expect(corte.totalRetiros).toBe(120);
    expect(cerrado.estado).toBe('cerrado');
  });

  it('sin retiros, el fondo inicial sí forma parte de lo esperado', () => {
    const turno = abrirTurnoCaja({ usuario: 'Luis', fondoInicial: 500, turnoAbiertoExistente: null });
    const { corte } = cerrarTurnoCiego({
      turno,
      contadoEfectivo: 800,
      pagos: [
        { id: 'p1', cuentaId: 'c1', metodo: 'efectivo', monto: 300, creadoPor: 'Luis', createdAt: '' }
      ],
      cerradoPor: 'Luis'
    });
    expect(corte.esperadoEfectivo).toBe(800);
    expect(corte.diferencia).toBe(0);
  });
});

describe('retiros con doble confirmación', () => {
  it('quien confirma debe ser distinto de quien retira', () => {
    expect(() => validarRetiroDobleConfirmacion('Luis', 'Luis', 'Compra de insumos', 200)).toThrow(
      'distinto'
    );
    expect(() => validarRetiroDobleConfirmacion('Luis', '', 'Compra de insumos', 200)).toThrow();
    expect(() =>
      validarRetiroDobleConfirmacion('Luis', 'Carlos', 'Compra de insumos', 200)
    ).not.toThrow();
  });
});

describe('cambio de turno (P2: evento, sin horario)', () => {
  it('la solicitud queda pendiente', () => {
    const cambio = solicitarCambioTurno('pos-turno-1', 'Luis');
    expect(cambio.estado).toBe('pendiente');
    expect(cambio.solicitadoPor).toBe('Luis');
  });

  it('lo resuelve otro usuario; el rechazo exige motivo y no se resuelve dos veces', () => {
    const base = { estado: 'pendiente', solicitadoPor: 'Luis', aceptado: true };
    expect(() => validarResolucionCambioTurno({ ...base, resueltoPor: 'Luis' })).toThrow(
      'distinto'
    );
    expect(() => validarResolucionCambioTurno({ ...base, resueltoPor: ' luis ' })).toThrow(
      'distinto'
    );
    expect(() =>
      validarResolucionCambioTurno({ ...base, resueltoPor: 'Carlos', aceptado: false })
    ).toThrow('motivo');
    expect(() =>
      validarResolucionCambioTurno({
        ...base,
        estado: 'aceptado',
        resueltoPor: 'Carlos'
      })
    ).toThrow('ya fue resuelto');
    expect(() => validarResolucionCambioTurno({ ...base, resueltoPor: 'Carlos' })).not.toThrow();
    expect(() =>
      validarResolucionCambioTurno({
        ...base,
        resueltoPor: 'Carlos',
        aceptado: false,
        motivoRechazo: 'Todavía hay pacientes en espera'
      })
    ).not.toThrow();
  });
});

describe('reporte de trabajadores (solo admin)', () => {
  it('recepción y veterinario no ven el reporte', () => {
    expect(puedeVerReporteTrabajadores('Administrador')).toBe(true);
    expect(puedeVerReporteTrabajadores('Recepcion')).toBe(false);
    expect(puedeVerReporteTrabajadores('Veterinario')).toBe(false);
  });

  it('un "Borrar y cerrar" con monto alto es sospechoso', () => {
    expect(
      esEventoSospechoso(
        {
          tipo: 'borrar_y_cerrar',
          fecha: '2026-12-09',
          trabajador: 'Luis',
          folio: 'CTA-000001',
          monto: 5000,
          inicioEn: '',
          cierreEn: '',
          sospechoso: false
        },
        0
      )
    ).toBe(true);
    expect(
      esEventoSospechoso(
        {
          tipo: 'borrar_y_cerrar',
          fecha: '2026-12-09',
          trabajador: 'Luis',
          folio: 'CTA-000001',
          monto: 100,
          inicioEn: '',
          cierreEn: '',
          sospechoso: false
        },
        0
      )
    ).toBe(false);
  });

  it('el resumen semanal acumula por trabajador', () => {
    const resumen = resumirSemanaTrabajador('Luis', [
      { tipo: 'cuenta_cobrada', fecha: '2026-12-09', trabajador: 'Luis', folio: 'CTA-1', monto: 500 },
      { tipo: 'cuenta_cobrada', fecha: '2026-12-09', trabajador: 'Luis', folio: 'CTA-2', monto: 300 },
      { tipo: 'cuenta_cancelada', fecha: '2026-12-09', trabajador: 'Luis', folio: 'CTA-3', monto: 200, motivo: 'El tutor decidió no atender hoy' },
      { tipo: 'borrar_y_cerrar', fecha: '2026-12-09', trabajador: 'Luis', folio: 'CTA-4', monto: 1500, inicioEn: '', cierreEn: '', sospechoso: true },
      { tipo: 'cuenta_cobrada', fecha: '2026-12-09', trabajador: 'Carlos', folio: 'CTA-5', monto: 999 }
    ]);
    expect(resumen.cuentasCobradas).toBe(2);
    expect(resumen.montoCobrado).toBe(800);
    expect(resumen.cuentasCanceladas).toBe(1);
    expect(resumen.intentosBorrado).toBe(1);
    expect(resumen.montoBorrado).toBe(1500);
    expect(resumen.eventosSospechosos).toBe(1);
  });
});

describe('hash encadenado de auditoría', () => {
  it('es determinista y cambia si cambia el contenido', async () => {
    const a = await calcularHashCadena('GENESIS', 'cuenta-1|cargo|500');
    const b = await calcularHashCadena('GENESIS', 'cuenta-1|cargo|500');
    const c = await calcularHashCadena('GENESIS', 'cuenta-1|cargo|501');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.length).toBeGreaterThan(10);
  });
});
