// Pruebas del servicio de módulos 0010 (cliente Supabase simulado).
// Verifican: clasificación de errores (vacio/permiso/conexion/
// no_instalado y demás), que vacío no es error, que sin sesión no se
// toca la base, los payloads de alta/edición, las llamadas RPC con sus
// parámetros, y los helpers puros de caducidad, bandera de laboratorio
// y evolución del internamiento.
// Para correrlas: npx vitest run src/domain/services/modulos0010Service.test.ts

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  actualizarAplicacionMedicacion,
  actualizarDevolucion,
  actualizarDevolucionDetalle,
  actualizarInternamiento,
  actualizarLaboratorioResultado,
  adherenciaMedicacion,
  alertasCaducidad,
  aplicarDevolucion,
  aplicacionesVencidas,
  banderaLaboratorioPorRango,
  clasificarCaducidadLote,
  clasificarError0010,
  crearDevolucion,
  crearInternamiento,
  crearLaboratorioResultado,
  crearLoteInventario,
  descontarFefo,
  diasParaCaducar,
  establecerClienteModulos0010ParaPruebas,
  evolucionInternamiento,
  generarAplicacionesMedicacion,
  lineaDeTiempoEvolucion,
  listarAplicacionesMedicacion,
  listarInternamientos,
  listarLotesInventario,
  parsearRangoReferenciaLaboratorio,
  parsearValorNumericoLaboratorio,
  proximaAplicacion,
  registrarAplicacionMedicacion,
  resumenBanderasLaboratorio,
  resumenCaducidad,
  totalDevolucion,
  verificarModulos0010,
  type AplicacionMedicacion,
  type Internamiento,
  type LaboratorioOrden,
  type LoteInventario,
  type OrdenMedicacion
} from './modulos0010Service';

const UUID_PACIENTE = '11111111-1111-4111-8111-111111111111';
const UUID_PRODUCTO = '22222222-2222-4222-8222-222222222222';
const UUID_INTERNAMIENTO = '33333333-3333-4333-8333-333333333333';
const UUID_ORDEN = '44444444-4444-4444-8444-444444444444';
const UUID_APLICACION = '55555555-5555-4555-8555-555555555555';
const UUID_LAB = '66666666-6666-4666-8666-666666666666';
const UUID_DEVOLUCION = '77777777-7777-4777-8777-777777777777';
const UUID_RESULTADO = '88888888-8888-4888-8888-888888888888';

// ---------------------------------------------------------------------------
// Cliente simulado: respuestas en cola por tabla o por RPC, con registro
// de qué se llamó (tabla, operación, payload y filtros).
// ---------------------------------------------------------------------------

interface RespuestaMock {
  data: unknown;
  error: unknown;
}

interface EntradaRegistro {
  tabla: string;
  operacion: string;
  payload?: unknown;
  filtros: Array<[string, ...unknown[]]>;
}

const respuestas = new Map<string, RespuestaMock[]>();
const registro: EntradaRegistro[] = [];
const registroRpc: Array<{ nombre: string; parametros: Record<string, unknown> }> = [];
let sesion: unknown = { user: { email: 'personal@saludanimal.app' } };

function encolar(clave: string, respuesta: RespuestaMock): void {
  const cola = respuestas.get(clave) || [];
  cola.push(respuesta);
  respuestas.set(clave, cola);
}

function siguiente(clave: string): RespuestaMock {
  const cola = respuestas.get(clave);
  if (cola && cola.length > 0) return cola.shift() as RespuestaMock;
  return { data: [], error: null };
}

function consultaMock(tabla: string) {
  const entrada: EntradaRegistro = { tabla, operacion: 'select', filtros: [] };
  registro.push(entrada);
  const consulta: Record<string, unknown> = {};
  consulta.select = () => consulta;
  consulta.insert = (payload: unknown) => {
    entrada.operacion = 'insert';
    entrada.payload = payload;
    return consulta;
  };
  consulta.update = (payload: unknown) => {
    entrada.operacion = 'update';
    entrada.payload = payload;
    return consulta;
  };
  for (const metodo of ['eq', 'gt', 'gte', 'lte', 'in', 'order', 'limit']) {
    consulta[metodo] = (...args: unknown[]) => {
      entrada.filtros.push([metodo, ...args]);
      return consulta;
    };
  }
  consulta.single = async () => siguiente(tabla);
  consulta.maybeSingle = async () => siguiente(tabla);
  consulta.then = (
    resolver: (valor: RespuestaMock) => unknown,
    rechazar?: (error: unknown) => unknown
  ) => Promise.resolve(siguiente(tabla)).then(resolver, rechazar);
  return consulta;
}

const clienteMock = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: sesion }, error: null }))
  },
  from: vi.fn((tabla: string) => consultaMock(tabla)),
  rpc: vi.fn(async (nombre: string, parametros: Record<string, unknown>) => {
    registroRpc.push({ nombre, parametros });
    return siguiente(`rpc:${nombre}`);
  })
};

beforeEach(() => {
  respuestas.clear();
  registro.length = 0;
  registroRpc.length = 0;
  sesion = { user: { email: 'personal@saludanimal.app' } };
  establecerClienteModulos0010ParaPruebas(clienteMock, true);
});

afterEach(() => {
  establecerClienteModulos0010ParaPruebas(null);
});

// ---------------------------------------------------------------------------
// Clasificación de errores
// ---------------------------------------------------------------------------

describe('clasificarError0010', () => {
  it('tabla o RPC inexistente es no_instalado', () => {
    expect(clasificarError0010({ code: 'PGRST205', message: 'x' }).estado).toBe('no_instalado');
    expect(clasificarError0010({ code: 'PGRST202', message: 'x' }).estado).toBe('no_instalado');
    expect(
      clasificarError0010({
        message: "Could not find the table 'public.salud_animal_internamientos' in the schema cache"
      }).estado
    ).toBe('no_instalado');
    expect(
      clasificarError0010({ message: 'relation "salud_animal_lotes_inventario" does not exist' })
        .estado
    ).toBe('no_instalado');
  });

  it('RLS, JWT y raise de rol de las RPC son permiso', () => {
    expect(clasificarError0010({ code: '42501', message: 'permission denied' }).estado).toBe('permiso');
    expect(
      clasificarError0010({ message: 'new row violates row-level security policy' }).estado
    ).toBe('permiso');
    expect(clasificarError0010({ status: 401, message: 'JWT expired' }).estado).toBe('permiso');
    expect(
      clasificarError0010({
        code: 'P0001',
        message: 'Se requiere rol administrador o maestro (app_metadata.role)'
      }).estado
    ).toBe('permiso');
  });

  it('red caída y timeout son conexion', () => {
    expect(clasificarError0010(new TypeError('Failed to fetch')).estado).toBe('conexion');
    expect(clasificarError0010({ message: 'Network request timed out' }).estado).toBe('conexion');
    expect(clasificarError0010({ status: 503, message: 'Service Unavailable' }).estado).toBe('conexion');
  });

  it('duplicado unique es conflicto y sin filas es vacio', () => {
    expect(
      clasificarError0010({ code: '23505', message: 'duplicate key value violates unique constraint' })
        .estado
    ).toBe('conflicto');
    expect(clasificarError0010({ code: 'PGRST116', message: 'no rows' }).estado).toBe('vacio');
  });

  it('regla de negocio de una RPC es validacion y conserva su mensaje en español', () => {
    const clasificado = clasificarError0010({
      code: 'P0001',
      message: 'FEFO: stock vigente insuficiente (disponible 2, solicitado 5)'
    });
    expect(clasificado.estado).toBe('validacion');
    expect(clasificado.mensaje).toContain('stock vigente insuficiente');
    expect(clasificarError0010({ code: '23514', message: 'check constraint' }).estado).toBe(
      'validacion'
    );
  });

  it('lo demás es desconocido, con código y detalle aparte del mensaje', () => {
    const clasificado = clasificarError0010({ code: 'XX000', message: 'internal error' });
    expect(clasificado.estado).toBe('desconocido');
    expect(clasificado.codigo).toBe('XX000');
    expect(clasificado.detalle).toBe('internal error');
    expect(clasificado.mensaje).not.toContain('internal error');
  });
});

// ---------------------------------------------------------------------------
// Listar: vacío no es error; errores clasificados; sin sesión no se toca
// ---------------------------------------------------------------------------

describe('listar', () => {
  it('lista vacía es ok con estado vacio y datos []', async () => {
    encolar('salud_animal_internamientos', { data: [], error: null });
    const resultado = await listarInternamientos({ soloActivos: true });
    expect(resultado.ok).toBe(true);
    expect(resultado.estado).toBe('vacio');
    expect(resultado.datos).toEqual([]);
    expect(registro[0].tabla).toBe('salud_animal_internamientos');
    expect(registro[0].filtros).toContainEqual(['eq', 'estado', 'activo']);
  });

  it('lista con filas es ok y aplica filtros de rango en aplicaciones', async () => {
    encolar('salud_animal_aplicaciones_medicacion', {
      data: [{ id: UUID_APLICACION }],
      error: null
    });
    const resultado = await listarAplicacionesMedicacion({
      ordenId: UUID_ORDEN,
      soloPendientes: true,
      desde: '2026-12-21T00:00:00Z',
      hasta: '2026-12-22T00:00:00Z'
    });
    expect(resultado.ok).toBe(true);
    expect(resultado.estado).toBe('ok');
    expect(resultado.datos).toHaveLength(1);
    expect(registro[0].filtros).toContainEqual(['eq', 'orden_id', UUID_ORDEN]);
    expect(registro[0].filtros).toContainEqual(['eq', 'estado', 'pendiente']);
    expect(registro[0].filtros).toContainEqual(['gte', 'programada_para', '2026-12-21T00:00:00Z']);
    expect(registro[0].filtros).toContainEqual(['lte', 'programada_para', '2026-12-22T00:00:00Z']);
  });

  it('error de la base se clasifica y datos queda []', async () => {
    encolar('salud_animal_lotes_inventario', {
      data: null,
      error: { code: 'PGRST205', message: 'Could not find the table in the schema cache' }
    });
    const resultado = await listarLotesInventario();
    expect(resultado.ok).toBe(false);
    expect(resultado.estado).toBe('no_instalado');
    expect(resultado.datos).toEqual([]);
  });

  it('sin sesión es permiso y ni siquiera se consulta la tabla', async () => {
    sesion = null;
    const resultado = await listarInternamientos();
    expect(resultado.ok).toBe(false);
    expect(resultado.estado).toBe('permiso');
    expect(registro).toHaveLength(0);
  });

  it('verificarModulos0010 distingue instalado de no_instalado', async () => {
    encolar('salud_animal_internamientos', { data: [], error: null });
    await expect(verificarModulos0010()).resolves.toMatchObject({
      ok: true,
      estado: 'vacio',
      datos: { instalado: true }
    });
    encolar('salud_animal_internamientos', {
      data: null,
      error: { code: '42P01', message: 'relation does not exist' }
    });
    await expect(verificarModulos0010()).resolves.toMatchObject({
      ok: false,
      estado: 'no_instalado',
      datos: { instalado: false }
    });
  });
});

// ---------------------------------------------------------------------------
// Crear / actualizar
// ---------------------------------------------------------------------------

describe('crear y actualizar', () => {
  it('crear lote: cantidad_actual nace igual a la inicial y unidad por defecto', async () => {
    encolar('salud_animal_lotes_inventario', {
      data: { id: UUID_PRODUCTO, lote: 'L-1' },
      error: null
    });
    const resultado = await crearLoteInventario({
      producto_id: UUID_PRODUCTO,
      lote: ' L-1 ',
      cantidad_inicial: 10,
      caducidad: '2027-01-15'
    });
    expect(resultado.ok).toBe(true);
    expect(registro[0]).toMatchObject({
      tabla: 'salud_animal_lotes_inventario',
      operacion: 'insert',
      payload: {
        producto_id: UUID_PRODUCTO,
        lote: 'L-1',
        cantidad_inicial: 10,
        cantidad_actual: 10,
        unidad: 'pieza',
        estado: 'activo'
      }
    });
  });

  it('crear lote con cantidad_actual mayor que la inicial es validacion sin tocar la base', async () => {
    const resultado = await crearLoteInventario({
      producto_id: UUID_PRODUCTO,
      lote: 'L-1',
      cantidad_inicial: 5,
      cantidad_actual: 8
    });
    expect(resultado.estado).toBe('validacion');
    expect(registro).toHaveLength(0);
  });

  it('crear internamiento con id local de paciente es validacion sin tocar la base', async () => {
    const resultado = await crearInternamiento({
      paciente_id: 'patient-123',
      motivo: 'Observación'
    });
    expect(resultado.estado).toBe('validacion');
    expect(resultado.mensaje).toContain('id local');
    expect(registro).toHaveLength(0);
  });

  it('actualizar internamiento a alta pone alta_en si no viene', async () => {
    encolar('salud_animal_internamientos', {
      data: { id: UUID_INTERNAMIENTO, estado: 'alta' },
      error: null
    });
    const resultado = await actualizarInternamiento(UUID_INTERNAMIENTO, { estado: 'alta' });
    expect(resultado.ok).toBe(true);
    const payload = registro[0].payload as Record<string, unknown>;
    expect(payload.estado).toBe('alta');
    expect(typeof payload.alta_en).toBe('string');
    expect(registro[0].filtros).toContainEqual(['eq', 'id', UUID_INTERNAMIENTO]);
  });

  it('actualizar una fila que no existe o no se ve es vacio, no ok', async () => {
    encolar('salud_animal_internamientos', { data: null, error: null });
    const resultado = await actualizarInternamiento(UUID_INTERNAMIENTO, { jaula: '3' });
    expect(resultado.ok).toBe(false);
    expect(resultado.estado).toBe('vacio');
    expect(resultado.datos).toBeNull();
  });

  it('crear resultado de laboratorio deriva valor_numerico y bandera del rango', async () => {
    encolar('salud_animal_laboratorio_resultados', {
      data: { id: UUID_RESULTADO },
      error: null
    });
    const resultado = await crearLaboratorioResultado({
      orden_id: UUID_LAB,
      parametro: 'Glucosa',
      valor: '180',
      unidad: 'mg/dL',
      rango_referencia: '70 - 110'
    });
    expect(resultado.ok).toBe(true);
    expect(registro[0].payload).toMatchObject({
      valor_numerico: 180,
      bandera: 'alto'
    });
  });

  it('actualizar resultado recalcula la bandera con el valor corregido', async () => {
    encolar('salud_animal_laboratorio_resultados', {
      data: {
        id: UUID_RESULTADO,
        orden_id: UUID_LAB,
        parametro: 'Glucosa',
        valor: '180',
        valor_numerico: 180,
        unidad: 'mg/dL',
        rango_referencia: '70 - 110',
        bandera: 'alto',
        notas: null,
        registrado_por: null,
        created_at: '2026-12-21T00:00:00Z',
        updated_at: '2026-12-21T00:00:00Z'
      },
      error: null
    });
    encolar('salud_animal_laboratorio_resultados', {
      data: { id: UUID_RESULTADO, valor: '95', bandera: 'normal' },
      error: null
    });
    const resultado = await actualizarLaboratorioResultado(UUID_RESULTADO, { valor: '95' });
    expect(resultado.ok).toBe(true);
    expect(registro[1].operacion).toBe('update');
    expect(registro[1].payload).toMatchObject({
      valor: '95',
      valor_numerico: 95,
      bandera: 'normal'
    });
  });

  it('crear devolución con detalle calcula subtotales y total', async () => {
    encolar('salud_animal_devoluciones', {
      data: { id: UUID_DEVOLUCION, total: 350 },
      error: null
    });
    encolar('salud_animal_devoluciones_detalle', {
      data: [{ id: 'detalle-1' }, { id: 'detalle-2' }],
      error: null
    });
    const resultado = await crearDevolucion(
      { motivo: 'Producto equivocado', metodo_reembolso: 'efectivo' },
      [
        { descripcion: 'Alimento 2 kg', cantidad: 1, precio_unitario: 250 },
        { descripcion: 'Shampoo', cantidad: 2, precio_unitario: 50 }
      ]
    );
    expect(resultado.ok).toBe(true);
    expect(resultado.datos?.detalle).toHaveLength(2);
    expect(registro[0].payload).toMatchObject({ total: 350, estado: 'registrada' });
    const renglones = registro[1].payload as Array<Record<string, unknown>>;
    expect(renglones[0]).toMatchObject({ devolucion_id: UUID_DEVOLUCION, subtotal: 250 });
    expect(renglones[1]).toMatchObject({ subtotal: 100 });
    expect(
      totalDevolucion([
        { cantidad: 3, precio_unitario: 33.333 },
        { cantidad: 1, precio_unitario: 0.01 }
      ])
    ).toBe(100.01);
  });

  it('si el detalle falla, la devolución creada vuelve en datos con ok=false', async () => {
    encolar('salud_animal_devoluciones', {
      data: { id: UUID_DEVOLUCION, total: 250 },
      error: null
    });
    encolar('salud_animal_devoluciones_detalle', {
      data: null,
      error: { code: '42501', message: 'permission denied' }
    });
    const resultado = await crearDevolucion({ motivo: 'Equivocado' }, [
      { descripcion: 'Alimento', cantidad: 1, precio_unitario: 250 }
    ]);
    expect(resultado.ok).toBe(false);
    expect(resultado.estado).toBe('permiso');
    expect(resultado.datos?.devolucion.id).toBe(UUID_DEVOLUCION);
    expect(resultado.mensaje).toContain('quedó registrada');
  });

  it('completar devolución editándola y editar aplicaciones/detalle se rechaza con aviso', async () => {
    const devolucion = await actualizarDevolucion(UUID_DEVOLUCION, { estado: 'completada' });
    expect(devolucion.estado).toBe('validacion');
    expect(devolucion.mensaje).toContain('aplicarDevolucion');
    const aplicacion = await actualizarAplicacionMedicacion();
    expect(aplicacion.estado).toBe('validacion');
    expect(aplicacion.mensaje).toContain('registrarAplicacionMedicacion');
    const detalle = await actualizarDevolucionDetalle();
    expect(detalle.estado).toBe('validacion');
    expect(registro).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// RPC
// ---------------------------------------------------------------------------

describe('RPC de la 0010', () => {
  it('descontarFefo llama salud_animal_fefo_descontar y lee los lotes consumidos', async () => {
    encolar('rpc:salud_animal_fefo_descontar', {
      data: {
        producto_id: UUID_PRODUCTO,
        cantidad: 3,
        lotes: [
          { lote_id: 'lote-1', lote: 'L-1', caducidad: '2026-12-30', cantidad: 2 },
          { lote_id: 'lote-2', lote: 'L-2', caducidad: null, cantidad: 1 }
        ]
      },
      error: null
    });
    const resultado = await descontarFefo({
      productoId: UUID_PRODUCTO,
      cantidad: 3,
      motivo: 'Venta',
      actor: 'luis'
    });
    expect(resultado.ok).toBe(true);
    expect(resultado.datos?.lotes).toHaveLength(2);
    expect(registroRpc[0]).toEqual({
      nombre: 'salud_animal_fefo_descontar',
      parametros: {
        p_producto_id: UUID_PRODUCTO,
        p_cantidad: 3,
        p_motivo: 'Venta',
        p_actor: 'luis'
      }
    });
  });

  it('generarAplicacionesMedicacion devuelve cuántas tomas creó', async () => {
    encolar('rpc:salud_animal_generar_aplicaciones', { data: 6, error: null });
    const resultado = await generarAplicacionesMedicacion({
      ordenId: UUID_ORDEN,
      hasta: '2026-12-23T00:00:00Z',
      actor: 'luis'
    });
    expect(resultado.datos).toEqual({ creadas: 6 });
    expect(registroRpc[0].parametros).toEqual({
      p_orden_id: UUID_ORDEN,
      p_hasta: '2026-12-23T00:00:00Z',
      p_actor: 'luis'
    });
  });

  it('registrarAplicacionMedicacion manda defaults y lee ya_aplicada/cargo', async () => {
    encolar('rpc:salud_animal_registrar_aplicacion', {
      data: {
        aplicacion_id: UUID_APLICACION,
        ya_aplicada: true,
        cargo_id: 'pos-cargo-hosp-1',
        lotes: []
      },
      error: null
    });
    const resultado = await registrarAplicacionMedicacion({
      aplicacionId: UUID_APLICACION,
      actor: 'carlos'
    });
    expect(resultado.datos).toMatchObject({ ya_aplicada: true, cargo_id: 'pos-cargo-hosp-1' });
    expect(registroRpc[0].parametros).toEqual({
      p_aplicacion_id: UUID_APLICACION,
      p_actor: 'carlos',
      p_cantidad: null,
      p_generar_cargo: false,
      p_precio_unitario: null,
      p_notas: null
    });
  });

  it('aplicarDevolucion lee total y reingresos', async () => {
    encolar('rpc:salud_animal_aplicar_devolucion', {
      data: {
        devolucion_id: UUID_DEVOLUCION,
        ya_completada: false,
        total: '350.00',
        reingresos: [
          { detalle_id: 'd1', descripcion: 'Alimento', cantidad: 1, lote_id: 'lote-1' }
        ]
      },
      error: null
    });
    const resultado = await aplicarDevolucion({
      devolucionId: UUID_DEVOLUCION,
      actor: 'admin'
    });
    expect(resultado.datos?.total).toBe(350);
    expect(resultado.datos?.reingresos[0].descripcion).toBe('Alimento');
  });

  it('RPC inexistente es no_instalado y sin actor es validacion sin llamar', async () => {
    encolar('rpc:salud_animal_fefo_descontar', {
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' }
    });
    const resultado = await descontarFefo({
      productoId: UUID_PRODUCTO,
      cantidad: 1,
      actor: 'luis'
    });
    expect(resultado.estado).toBe('no_instalado');

    const sinActor = await descontarFefo({
      productoId: UUID_PRODUCTO,
      cantidad: 1,
      actor: '  '
    });
    expect(sinActor.estado).toBe('validacion');
    expect(registroRpc).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Helpers puros: caducidad
// ---------------------------------------------------------------------------

function lote(parcial: Partial<LoteInventario>): LoteInventario {
  return {
    id: 'lote-x',
    producto_id: UUID_PRODUCTO,
    lote: 'L-X',
    caducidad: null,
    cantidad_inicial: 10,
    cantidad_actual: 10,
    unidad: 'pieza',
    costo_unitario: null,
    proveedor: null,
    recibido_en: '2026-12-01T00:00:00Z',
    estado: 'activo',
    notas: null,
    creado_por: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...parcial
  };
}

describe('alertas de caducidad', () => {
  const hoy = '2026-12-21';

  it('diasParaCaducar: hoy es 0, ayer negativo, sin fecha null', () => {
    expect(diasParaCaducar('2026-12-21', hoy)).toBe(0);
    expect(diasParaCaducar('2026-12-20', hoy)).toBe(-1);
    expect(diasParaCaducar('2027-01-20', hoy)).toBe(30);
    expect(diasParaCaducar(null, hoy)).toBeNull();
    expect(diasParaCaducar('no-es-fecha', hoy)).toBeNull();
  });

  it('clasificar: vencido, por vencer en el límite, vigente, sin caducidad', () => {
    expect(clasificarCaducidadLote(lote({ caducidad: '2026-12-20' }), { hoy })).toBe('vencido');
    expect(clasificarCaducidadLote(lote({ caducidad: '2026-12-21' }), { hoy })).toBe('por_vencer');
    expect(clasificarCaducidadLote(lote({ caducidad: '2027-01-20' }), { hoy })).toBe('por_vencer');
    expect(clasificarCaducidadLote(lote({ caducidad: '2027-01-21' }), { hoy })).toBe('vigente');
    expect(clasificarCaducidadLote(lote({ caducidad: null }), { hoy })).toBe('sin_caducidad');
    expect(
      clasificarCaducidadLote(lote({ caducidad: '2027-03-01' }), { hoy, diasAviso: 90 })
    ).toBe('por_vencer');
  });

  it('lote sin stock o inactivo no alerta aunque esté vencido', () => {
    expect(
      clasificarCaducidadLote(lote({ caducidad: '2026-01-01', cantidad_actual: 0 }), { hoy })
    ).toBe('sin_stock');
    expect(
      clasificarCaducidadLote(lote({ caducidad: '2026-01-01', estado: 'cuarentena' }), { hoy })
    ).toBe('inactivo');
  });

  it('alertasCaducidad ordena vencidos primero y resumenCaducidad cuenta', () => {
    const lotes = [
      lote({ id: 'vigente', caducidad: '2027-06-01' }),
      lote({ id: 'por-vencer', caducidad: '2027-01-10' }),
      lote({ id: 'vencido-reciente', caducidad: '2026-12-19' }),
      lote({ id: 'vencido-viejo', caducidad: '2026-11-01' }),
      lote({ id: 'sin-fecha', caducidad: null }),
      lote({ id: 'agotado', caducidad: '2026-01-01', cantidad_actual: 0, estado: 'agotado' })
    ];
    const alertas = alertasCaducidad(lotes, { hoy });
    expect(alertas.map((alerta) => alerta.lote.id)).toEqual([
      'vencido-viejo',
      'vencido-reciente',
      'por-vencer'
    ]);
    expect(alertas[0]).toMatchObject({ nivel: 'vencido', diasParaCaducar: -50 });
    expect(resumenCaducidad(lotes, { hoy })).toEqual({
      vencidos: 2,
      porVencer: 1,
      vigentes: 1,
      sinCaducidad: 1,
      totalActivosConStock: 5
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers puros: bandera de laboratorio
// ---------------------------------------------------------------------------

describe('bandera de laboratorio por rango', () => {
  it('parsea rangos de dos lados, un lado y con unidad detrás', () => {
    expect(parsearRangoReferenciaLaboratorio('70 - 110')).toEqual({ minimo: 70, maximo: 110 });
    expect(parsearRangoReferenciaLaboratorio('4.5 a 5.5 mg/dL')).toEqual({
      minimo: 4.5,
      maximo: 5.5
    });
    expect(parsearRangoReferenciaLaboratorio('10–20')).toEqual({ minimo: 10, maximo: 20 });
    expect(parsearRangoReferenciaLaboratorio('< 5')).toEqual({ minimo: null, maximo: 5 });
    expect(parsearRangoReferenciaLaboratorio('>= 10')).toEqual({ minimo: 10, maximo: null });
    expect(parsearRangoReferenciaLaboratorio('0,5 - 1,5')).toEqual({ minimo: 0.5, maximo: 1.5 });
    expect(parsearRangoReferenciaLaboratorio('ver nota')).toBeNull();
    expect(parsearRangoReferenciaLaboratorio('')).toBeNull();
    expect(parsearRangoReferenciaLaboratorio(null)).toBeNull();
  });

  it('parsea valor numérico y rechaza cualitativos y comparaciones', () => {
    expect(parsearValorNumericoLaboratorio('12.5')).toBe(12.5);
    expect(parsearValorNumericoLaboratorio('12,5')).toBe(12.5);
    expect(parsearValorNumericoLaboratorio(' 12.5 mg/dL ')).toBe(12.5);
    expect(parsearValorNumericoLaboratorio(7)).toBe(7);
    expect(parsearValorNumericoLaboratorio('Negativo')).toBeNull();
    expect(parsearValorNumericoLaboratorio('<0.5')).toBeNull();
    expect(parsearValorNumericoLaboratorio('')).toBeNull();
  });

  it('bandera: normal inclusive, bajo, alto y sin_bandera sin datos', () => {
    expect(banderaLaboratorioPorRango(70, '70 - 110')).toBe('normal');
    expect(banderaLaboratorioPorRango(110, '70 - 110')).toBe('normal');
    expect(banderaLaboratorioPorRango(69.9, '70 - 110')).toBe('bajo');
    expect(banderaLaboratorioPorRango('180', '70 - 110')).toBe('alto');
    expect(banderaLaboratorioPorRango(5, '< 5')).toBe('normal');
    expect(banderaLaboratorioPorRango(5.1, '< 5')).toBe('alto');
    expect(banderaLaboratorioPorRango(9, '> 10')).toBe('bajo');
    expect(banderaLaboratorioPorRango('Negativo', '70 - 110')).toBe('sin_bandera');
    expect(banderaLaboratorioPorRango(90, null)).toBe('sin_bandera');
    expect(banderaLaboratorioPorRango(90, 'sin rango')).toBe('sin_bandera');
  });

  it('critico solo con límites críticos explícitos, nunca por porcentaje', () => {
    expect(banderaLaboratorioPorRango(900, '70 - 110')).toBe('alto');
    expect(
      banderaLaboratorioPorRango(900, '70 - 110', { criticoAlto: 500 })
    ).toBe('critico');
    expect(
      banderaLaboratorioPorRango(30, '70 - 110', { criticoBajo: 40 })
    ).toBe('critico');
  });

  it('resumenBanderasLaboratorio cuenta anormales y críticos', () => {
    expect(
      resumenBanderasLaboratorio([
        { bandera: 'normal' },
        { bandera: 'alto' },
        { bandera: 'bajo' },
        { bandera: 'critico' },
        { bandera: 'sin_bandera' }
      ])
    ).toEqual({
      normal: 1,
      alto: 1,
      bajo: 1,
      critico: 1,
      sinBandera: 1,
      anormales: 3,
      hayCriticos: true
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers puros: evolución del internamiento
// ---------------------------------------------------------------------------

const internamiento: Internamiento = {
  id: UUID_INTERNAMIENTO,
  paciente_id: UUID_PACIENTE,
  tutor_id: null,
  consulta_id: null,
  cuenta_id: null,
  jaula: '2',
  motivo: 'Gastroenteritis',
  diagnostico_ingreso: null,
  estado: 'activo',
  ingreso_en: '2026-12-20T08:00:00',
  alta_en: null,
  veterinario_responsable: null,
  notas: null,
  creado_por: null,
  created_at: '2026-12-20T08:00:00',
  updated_at: '2026-12-20T08:00:00'
};

const orden: OrdenMedicacion = {
  id: UUID_ORDEN,
  internamiento_id: UUID_INTERNAMIENTO,
  medicamento: 'Metronidazol',
  producto_id: null,
  concepto_id: null,
  dosis: '10 mg/kg',
  cantidad_por_aplicacion: 1,
  via: 'oral',
  frecuencia_horas: 12,
  inicio_en: '2026-12-20T09:00:00',
  fin_en: null,
  estado: 'activa',
  indicaciones: null,
  creado_por: null,
  created_at: '2026-12-20T09:00:00',
  updated_at: '2026-12-20T09:00:00'
};

function aplicacion(parcial: Partial<AplicacionMedicacion>): AplicacionMedicacion {
  return {
    id: 'aplicacion-x',
    orden_id: UUID_ORDEN,
    programada_para: '2026-12-20T09:00:00',
    aplicada_en: null,
    estado: 'pendiente',
    cantidad: 1,
    lote_id: null,
    lotes_consumidos: [],
    cargo_id: null,
    aplicada_por: null,
    notas: null,
    created_at: '2026-12-20T09:00:00',
    updated_at: '2026-12-20T09:00:00',
    ...parcial
  };
}

const aplicaciones: AplicacionMedicacion[] = [
  aplicacion({
    id: 'a1',
    estado: 'aplicada',
    programada_para: '2026-12-20T09:00:00',
    aplicada_en: '2026-12-20T09:05:00',
    aplicada_por: 'luis'
  }),
  aplicacion({ id: 'a2', estado: 'omitida', programada_para: '2026-12-20T21:00:00' }),
  aplicacion({ id: 'a3', estado: 'pendiente', programada_para: '2026-12-21T09:00:00' }),
  aplicacion({ id: 'a4', estado: 'pendiente', programada_para: '2026-12-21T21:00:00' })
];

const laboratorioOrdenes: LaboratorioOrden[] = [
  {
    id: UUID_LAB,
    paciente_id: UUID_PACIENTE,
    internamiento_id: UUID_INTERNAMIENTO,
    consulta_id: null,
    cuenta_id: null,
    concepto_id: null,
    estudio: 'Biometría hemática',
    estado: 'resultados_listos',
    laboratorio_externo: null,
    solicitada_por: null,
    solicitada_en: '2026-12-20T10:00:00',
    muestra_en: '2026-12-20T10:30:00',
    resultados_en: '2026-12-20T16:00:00',
    notas: null,
    created_at: '2026-12-20T10:00:00',
    updated_at: '2026-12-20T16:00:00'
  }
];

describe('evolución del internamiento', () => {
  const ahora = '2026-12-21T12:00:00';

  it('vencidas, próxima y adherencia sobre tomas resueltas', () => {
    expect(aplicacionesVencidas(aplicaciones, ahora).map((a) => a.id)).toEqual(['a3']);
    expect(proximaAplicacion(aplicaciones)?.id).toBe('a3');
    expect(adherenciaMedicacion(aplicaciones)).toEqual({
      aplicadas: 1,
      omitidas: 1,
      rechazadas: 0,
      pendientes: 2,
      porcentajeAplicadas: 50
    });
    expect(adherenciaMedicacion([]).porcentajeAplicadas).toBeNull();
  });

  it('línea de tiempo ordenada con ingreso, orden, tomas y laboratorio', () => {
    const hitos = lineaDeTiempoEvolucion({
      internamiento,
      ordenes: [orden],
      aplicaciones,
      laboratorioOrdenes
    });
    expect(hitos.map((hito) => hito.tipo)).toEqual([
      'ingreso',
      'orden_medicacion',
      'aplicacion_aplicada',
      'laboratorio_solicitado',
      'laboratorio_resultados',
      'aplicacion_omitida',
      'aplicacion_programada',
      'aplicacion_programada'
    ]);
    expect(hitos[0].descripcion).toContain('jaula 2');
    expect(hitos[2].descripcion).toContain('Metronidazol');
  });

  it('resumen de evolución: horas, días, medicación y laboratorio', () => {
    const evolucion = evolucionInternamiento(
      { internamiento, ordenes: [orden], aplicaciones, laboratorioOrdenes },
      ahora
    );
    expect(evolucion.estado).toBe('activo');
    expect(evolucion.horasInternado).toBe(28);
    expect(evolucion.diasInternado).toBe(2);
    expect(evolucion.ordenesActivas).toBe(1);
    expect(evolucion.aplicaciones).toMatchObject({
      total: 4,
      vencidas: 1,
      porcentajeAplicadas: 50
    });
    expect(evolucion.aplicaciones.proxima?.id).toBe('a3');
    expect(evolucion.laboratorio).toEqual({
      total: 1,
      pendientes: 0,
      resultadosListos: 1
    });
    expect(evolucion.hitos).toHaveLength(8);
  });

  it('con alta, el tiempo se mide hasta el alta y el hito cierra la línea', () => {
    const dadoDeAlta: Internamiento = {
      ...internamiento,
      estado: 'alta',
      alta_en: '2026-12-22T08:00:00'
    };
    const evolucion = evolucionInternamiento({ internamiento: dadoDeAlta }, ahora);
    expect(evolucion.horasInternado).toBe(48);
    expect(evolucion.diasInternado).toBe(3);
    expect(evolucion.hitos[evolucion.hitos.length - 1]).toMatchObject({
      tipo: 'alta',
      descripcion: 'Alta'
    });
  });
});
