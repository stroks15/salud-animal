import { describe, expect, it } from 'vitest';
import {
  codigoConceptoDeProducto,
  codigoConceptoDeServicio,
  construirFilaConceptoDesdeProducto,
  construirFilaConceptoDesdeServicio,
  esCategoriaDeMedicamento,
  filtrarConceptosPos,
  generarIdentidadConceptoManual,
  idConceptoDeCatalogo,
  inferirCategoriaConceptoDesdeNombre,
  parsearPrecioRapido,
  planSincronizacionConcepto,
  puedeAdministrarConceptos,
  slugConcepto,
  validarDatosConcepto
} from './conceptosPosService';
import type { PosConcepto } from '../posTypes';

const UUID = '38496c1d-0402-460a-bd3a-0251a2cb04a5';

describe('validarDatosConcepto', () => {
  it('acepta un concepto válido con precio 0', () => {
    expect(
      validarDatosConcepto({ nombre: 'Consulta general', categoria: 'consulta', precioMxn: 0 }).ok
    ).toBe(true);
  });

  it('rechaza nombre vacío, categoría inválida y precio negativo', () => {
    const v = validarDatosConcepto({
      nombre: '   ',
      categoria: 'inventada' as never,
      precioMxn: -10
    });
    expect(v.ok).toBe(false);
    expect(v.errores).toHaveLength(3);
  });

  it('rechaza precio NaN', () => {
    expect(
      validarDatosConcepto({ nombre: 'Baño', categoria: 'servicio', precioMxn: NaN }).ok
    ).toBe(false);
  });
});

describe('inferirCategoriaConceptoDesdeNombre (reglas de la semilla 0005)', () => {
  it('consulta, análisis, estudio y servicio por defecto', () => {
    expect(inferirCategoriaConceptoDesdeNombre('Consulta general')).toBe('consulta');
    expect(inferirCategoriaConceptoDesdeNombre('Análisis de sangre')).toBe('analisis');
    expect(inferirCategoriaConceptoDesdeNombre('Analisis copro')).toBe('analisis');
    expect(inferirCategoriaConceptoDesdeNombre('Laboratorio completo')).toBe('analisis');
    expect(inferirCategoriaConceptoDesdeNombre('Radiografía de tórax')).toBe('estudio');
    expect(inferirCategoriaConceptoDesdeNombre('Ultrasonido abdominal')).toBe('estudio');
    expect(inferirCategoriaConceptoDesdeNombre('Baño y estética')).toBe('servicio');
    expect(inferirCategoriaConceptoDesdeNombre('Esterilización')).toBe('servicio');
  });
});

describe('esCategoriaDeMedicamento', () => {
  it('acepta las variantes de la semilla y rechaza el resto', () => {
    expect(esCategoriaDeMedicamento('Medicamentos')).toBe(true);
    expect(esCategoriaDeMedicamento('medicamento')).toBe(true);
    expect(esCategoriaDeMedicamento(' Farmacia ')).toBe(true);
    expect(esCategoriaDeMedicamento('Alimentación')).toBe(false);
    expect(esCategoriaDeMedicamento(undefined)).toBe(false);
  });
});

describe('identidad del concepto enlazado al catálogo', () => {
  it('id pos-concepto-<uuid> de 49 caracteres y códigos SRV-/PROD-', () => {
    expect(idConceptoDeCatalogo(UUID)).toBe(`pos-concepto-${UUID}`);
    expect(idConceptoDeCatalogo(UUID)).toHaveLength(49);
    expect(codigoConceptoDeServicio(UUID)).toBe(`SRV-${UUID.toUpperCase()}`);
    expect(codigoConceptoDeProducto(UUID)).toBe(`PROD-${UUID.toUpperCase()}`);
  });
});

describe('generarIdentidadConceptoManual', () => {
  it('slug sin acentos, id <= 50 caracteres y código en mayúsculas', () => {
    const { id, codigo } = generarIdentidadConceptoManual(
      'Revisión de oídos y limpieza profunda del conducto auditivo externo',
      'm1abc'
    );
    expect(id.startsWith('pos-concepto-revision-de-oidos')).toBe(true);
    expect(id.length).toBeLessThanOrEqual(50);
    expect(id.endsWith('-m1abc')).toBe(true);
    expect(codigo).toBe(codigo.toUpperCase());
  });

  it('nombre sin letras útiles cae a "concepto"', () => {
    expect(generarIdentidadConceptoManual('***', 'x1').id).toBe('pos-concepto-concepto-x1');
    expect(slugConcepto('Baño y estética')).toBe('bano-y-estetica');
  });
});

describe('parsearPrecioRapido', () => {
  it('acepta formatos rápidos de teléfono', () => {
    expect(parsearPrecioRapido('350')).toBe(350);
    expect(parsearPrecioRapido('$350')).toBe(350);
    expect(parsearPrecioRapido('350.50')).toBe(350.5);
    expect(parsearPrecioRapido('1,200')).toBe(1200);
    expect(parsearPrecioRapido(' 1,200.50 ')).toBe(1200.5);
    expect(parsearPrecioRapido('0')).toBe(0);
  });

  it('rechaza texto, negativos y decimales de más', () => {
    expect(parsearPrecioRapido('')).toBeNull();
    expect(parsearPrecioRapido('abc')).toBeNull();
    expect(parsearPrecioRapido('-50')).toBeNull();
    expect(parsearPrecioRapido('10.999')).toBeNull();
  });
});

describe('construir filas desde el catálogo', () => {
  it('servicio: enlaza servicio_id, infiere categoría y respeta activo', () => {
    const fila = construirFilaConceptoDesdeServicio({
      id: UUID,
      nombre: 'Consulta general',
      precio: 350,
      activo: true
    });
    expect(fila).toMatchObject({
      id: `pos-concepto-${UUID}`,
      codigo: `SRV-${UUID.toUpperCase()}`,
      categoria: 'consulta',
      precio_mxn: 350,
      servicio_id: UUID,
      producto_id: null,
      activo: true
    });
  });

  it('producto medicamento enlaza producto_id; otro producto no lleva concepto', () => {
    const fila = construirFilaConceptoDesdeProducto({
      id: UUID,
      nombre: 'Antiparasitario interno',
      categoria: 'Medicamentos',
      precio: 120
    });
    expect(fila).toMatchObject({
      categoria: 'medicamento',
      producto_id: UUID,
      servicio_id: null,
      precio_mxn: 120
    });
    expect(
      construirFilaConceptoDesdeProducto({
        id: UUID,
        nombre: 'Croquetas 2 kg',
        categoria: 'Alimentación',
        precio: 400
      })
    ).toBeNull();
  });
});

describe('planSincronizacionConcepto', () => {
  const filaNueva = construirFilaConceptoDesdeServicio({
    id: UUID,
    nombre: 'Consulta general',
    precio: 400,
    activo: true
  });

  it('sin concepto existente inserta la fila completa', () => {
    expect(planSincronizacionConcepto(null, filaNueva)).toEqual({
      accion: 'insertar',
      fila: filaNueva
    });
  });

  it('con concepto existente actualiza nombre/precio/activo sin pisar categoría ni requiere_receta', () => {
    const existente: PosConcepto = {
      id: filaNueva.id,
      codigo: 'CODIGO-DEL-ADMIN',
      nombre: 'Consulta general',
      categoria: 'otro',
      precioMxn: 350,
      requiereReceta: true,
      servicioId: UUID,
      activo: true
    };
    const plan = planSincronizacionConcepto(existente, filaNueva);
    expect(plan.accion).toBe('actualizar');
    if (plan.accion === 'actualizar') {
      expect(plan.cambios).toEqual({
        nombre: 'Consulta general',
        precio_mxn: 400,
        activo: true,
        servicio_id: UUID
      });
      expect(plan.cambios).not.toHaveProperty('categoria');
      expect(plan.cambios).not.toHaveProperty('requiere_receta');
      expect(plan.cambios).not.toHaveProperty('codigo');
    }
  });
});

describe('filtrarConceptosPos', () => {
  const conceptos: PosConcepto[] = [
    { id: '1', codigo: 'SRV-1', nombre: 'Consulta general', categoria: 'consulta', precioMxn: 350, activo: true },
    { id: '2', codigo: 'CONSULTA-GENERAL', nombre: 'Consulta general', categoria: 'consulta', precioMxn: 0, activo: false },
    { id: '3', codigo: 'PROD-1', nombre: 'Antiparasitario', categoria: 'medicamento', precioMxn: 120, activo: true }
  ];

  it('incluye inactivos y busca sin acentos', () => {
    expect(filtrarConceptosPos(conceptos, 'consulta', 'todas')).toHaveLength(2);
    expect(filtrarConceptosPos(conceptos, '', 'todas')).toHaveLength(3);
  });

  it('filtra por categoría', () => {
    expect(filtrarConceptosPos(conceptos, '', 'medicamento')).toHaveLength(1);
    expect(filtrarConceptosPos(conceptos, 'antiparasitario', 'consulta')).toHaveLength(0);
  });
});

describe('puedeAdministrarConceptos', () => {
  it('solo Administrador y la cuenta maestra', () => {
    expect(puedeAdministrarConceptos('Administrador', 'carlos')).toBe(true);
    expect(puedeAdministrarConceptos('Recepcion', 'luis')).toBe(false);
    expect(puedeAdministrarConceptos('Veterinario', 'vet')).toBe(false);
    expect(puedeAdministrarConceptos('Recepcion', 'Dexterh4ck')).toBe(true);
    expect(puedeAdministrarConceptos(undefined, undefined)).toBe(false);
  });
});
