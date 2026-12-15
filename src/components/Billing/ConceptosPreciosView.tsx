// ============================================================================
// Conceptos y precios (SOLO Administrador) — administración rápida del
// catálogo que cobra Caja, pensada para teléfono: agregar servicios de
// la clínica con su precio, editar el precio en línea tocándolo,
// activar/desactivar con un interruptor y editar nombre/categoría/
// requiere receta.
//
// Vive en Cobros junto a "Caja y turnos" y "Reporte de trabajadores"
// porque es el catálogo del POS (salud_animal_pos_conceptos). La RLS de
// la migración 0005 es la enforcement real (escribir = admin/master);
// aquí además se oculta a quien no es Administrador. Sin sesión de
// Supabase Auth se muestra el aviso de modo local y no se escribe nada.
//
// La sincronización con Inventario/Caja vive en conceptosPosService:
// crear/editar aquí actualiza catalogo_servicios/productos y avisa a
// App por callbacks para refrescar su estado sin recargar.
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { loadSavedUserSession } from '../../domain/services/authService';
import { formatMXN } from '../../config/clinic';
import type { PosCategoriaConcepto, PosConcepto } from '../../domain/posTypes';
import type { Product, ServiceCatalogItem } from '../../domain/types';
import {
  CATEGORIAS_CONCEPTO,
  actualizarConceptoPos,
  crearConceptoPos,
  etiquetaCategoriaConcepto,
  filtrarConceptosPos,
  listarConceptosPosAdmin,
  parsearPrecioRapido,
  puedeAdministrarConceptos,
  type ResultadoConcepto
} from '../../domain/services/conceptosPosService';

interface ConceptosPreciosViewProps {
  /** Refresca el servicio en el estado de App (Inventario/Caja sin recargar). */
  onServicioCatalogoSincronizado?: (item: ServiceCatalogItem) => void;
  /** Refresca el producto en el estado de App (Inventario/Caja sin recargar). */
  onProductoSincronizado?: (producto: Product) => void;
}

interface Mensaje {
  tipo: 'ok' | 'error';
  texto: string;
}

const inputClase =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-[#2563EB]';
const etiquetaClase = 'block text-[11px] font-semibold text-slate-600 mb-1';

export const ConceptosPreciosView: React.FC<ConceptosPreciosViewProps> = ({
  onServicioCatalogoSincronizado,
  onProductoSincronizado
}) => {
  const sesion = loadSavedUserSession();
  const esAdmin = puedeAdministrarConceptos(sesion?.role, sesion?.username);
  const creadoPor = sesion?.username || sesion?.name || undefined;

  const [conceptos, setConceptos] = useState<PosConcepto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [modoLocal, setModoLocal] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [categoriaFiltro, setCategoriaFiltro] = useState<PosCategoriaConcepto | 'todas'>('todas');

  // Edición rápida de precio en línea.
  const [precioEditandoId, setPrecioEditandoId] = useState<string | null>(null);
  const [precioTexto, setPrecioTexto] = useState('');
  // Fila expandida para editar nombre/categoría/requiere receta.
  const [expandidoId, setExpandidoId] = useState<string | null>(null);
  const [edicion, setEdicion] = useState<{
    nombre: string;
    categoria: PosCategoriaConcepto;
    requiereReceta: boolean;
  }>({ nombre: '', categoria: 'servicio', requiereReceta: false });
  const [guardandoId, setGuardandoId] = useState<string | null>(null);

  // Alta rápida.
  const [mostrarAlta, setMostrarAlta] = useState(false);
  const [alta, setAlta] = useState<{
    nombre: string;
    categoria: PosCategoriaConcepto;
    precio: string;
    requiereReceta: boolean;
  }>({ nombre: '', categoria: 'servicio', precio: '', requiereReceta: false });
  const [creando, setCreando] = useState(false);

  useEffect(() => {
    if (!esAdmin) {
      setCargando(false);
      return;
    }
    let cancelado = false;
    listarConceptosPosAdmin()
      .then((res) => {
        if (cancelado) return;
        setConceptos(res.conceptos);
        setModoLocal(res.modoLocal);
        if (res.error && !res.modoLocal) {
          setMensaje({ tipo: 'error', texto: res.error });
        }
      })
      .catch(() => {
        if (!cancelado) setMensaje({ tipo: 'error', texto: 'No se pudieron cargar los conceptos.' });
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [esAdmin]);

  const conceptosFiltrados = useMemo(
    () => filtrarConceptosPos(conceptos, busqueda, categoriaFiltro),
    [conceptos, busqueda, categoriaFiltro]
  );

  const aplicarResultado = (res: ResultadoConcepto, textoOk: string) => {
    if (res.concepto) {
      setConceptos((prev) => {
        const existe = prev.some((c) => c.id === res.concepto!.id);
        const lista = existe
          ? prev.map((c) => (c.id === res.concepto!.id ? res.concepto! : c))
          : [...prev, res.concepto!];
        return lista.sort(
          (a, b) =>
            a.categoria.localeCompare(b.categoria) || a.nombre.localeCompare(b.nombre)
        );
      });
    }
    if (res.servicioCatalogo) onServicioCatalogoSincronizado?.(res.servicioCatalogo);
    if (res.producto) onProductoSincronizado?.(res.producto);
    if (res.success) {
      setMensaje({ tipo: 'ok', texto: textoOk });
    } else {
      if (res.modoLocal) setModoLocal(true);
      setMensaje({ tipo: 'error', texto: res.error || 'No se pudo guardar.' });
    }
  };

  const guardarPrecioRapido = async (concepto: PosConcepto) => {
    const precio = parsearPrecioRapido(precioTexto);
    if (precio === null) {
      setMensaje({ tipo: 'error', texto: 'Escribe un precio válido, por ejemplo 350 o 1,200.50.' });
      return;
    }
    setGuardandoId(concepto.id);
    const res = await actualizarConceptoPos(concepto, { precioMxn: precio });
    setGuardandoId(null);
    if (res.success) setPrecioEditandoId(null);
    aplicarResultado(res, `Precio de "${concepto.nombre}" guardado: ${formatMXN(precio)}.`);
  };

  const alternarActivo = async (concepto: PosConcepto) => {
    setGuardandoId(concepto.id);
    const res = await actualizarConceptoPos(concepto, { activo: !concepto.activo });
    setGuardandoId(null);
    aplicarResultado(
      res,
      concepto.activo
        ? `"${concepto.nombre}" desactivado: ya no se ofrece al cobrar.`
        : `"${concepto.nombre}" reactivado.`
    );
  };

  const abrirEdicion = (concepto: PosConcepto) => {
    if (expandidoId === concepto.id) {
      setExpandidoId(null);
      return;
    }
    setExpandidoId(concepto.id);
    setEdicion({
      nombre: concepto.nombre,
      categoria: concepto.categoria,
      requiereReceta: Boolean(concepto.requiereReceta)
    });
  };

  const guardarEdicion = async (concepto: PosConcepto) => {
    setGuardandoId(concepto.id);
    const res = await actualizarConceptoPos(concepto, {
      nombre: edicion.nombre,
      categoria: edicion.categoria,
      requiereReceta: edicion.requiereReceta
    });
    setGuardandoId(null);
    if (res.success) setExpandidoId(null);
    aplicarResultado(res, `"${edicion.nombre.trim()}" guardado.`);
  };

  const crearConcepto = async () => {
    const precio = parsearPrecioRapido(alta.precio);
    if (!alta.nombre.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe el nombre del servicio o concepto.' });
      return;
    }
    if (precio === null) {
      setMensaje({ tipo: 'error', texto: 'Escribe un precio válido, por ejemplo 350 o 1,200.50.' });
      return;
    }
    setCreando(true);
    const res = await crearConceptoPos(
      {
        nombre: alta.nombre,
        categoria: alta.categoria,
        precioMxn: precio,
        requiereReceta: alta.requiereReceta
      },
      creadoPor
    );
    setCreando(false);
    if (res.success) {
      setAlta({ nombre: '', categoria: 'servicio', precio: '', requiereReceta: false });
      setMostrarAlta(false);
    }
    aplicarResultado(
      res,
      alta.categoria === 'medicamento'
        ? `"${alta.nombre.trim()}" agregado como medicamento y producto, listo para cobrar en Caja.`
        : `"${alta.nombre.trim()}" agregado a los servicios de la clínica, listo para cobrar en Caja.`
    );
  };

  if (!esAdmin) {
    return (
      <div className="flex flex-col w-full flex-1 gap-md font-body-md text-slate-800 h-full overflow-y-auto p-md lg:p-0">
        <h1 className="font-display-lg text-lg lg:text-[22px] text-slate-900 font-semibold leading-tight">
          Cobros — Conceptos y precios
        </h1>
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
          <p className="text-xs text-slate-600 font-medium">
            Acceso restringido: agregar servicios, cambiar precios y desactivar conceptos solo lo
            hace el Administrador.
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
            Cobros — Conceptos y precios
          </h1>
          <p className="font-body-md text-xs text-slate-600 font-normal mt-0.5">
            Solo Administrador. Toca un precio para cambiarlo; el interruptor activa o desactiva el
            concepto al cobrar. Todo se sincroniza con Inventario y Caja.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMostrarAlta((v) => !v)}
          className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer flex items-center gap-1"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
          Agregar servicio
        </button>
      </div>

      {modoLocal && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 text-xs font-medium">
          Modo local: entra con una sesión real de administrador para ver y guardar conceptos y
          precios en la base de datos. Sin sesión no se escribe nada.
        </div>
      )}

      {mensaje && (
        <div
          role="status"
          className={
            mensaje.tipo === 'ok'
              ? 'bg-green-100 border border-green-200 text-green-900 rounded-xl p-3 text-xs font-medium'
              : 'bg-red-100 border border-red-200 text-red-900 rounded-xl p-3 text-xs font-medium'
          }
        >
          {mensaje.texto}
        </div>
      )}

      {mostrarAlta && (
        <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
          <h2 className="font-headline-sm text-sm font-semibold text-slate-900 mb-3">
            Nuevo servicio o concepto
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className={etiquetaClase} htmlFor="alta-nombre">Nombre</label>
              <input
                id="alta-nombre"
                className={inputClase}
                value={alta.nombre}
                onChange={(e) => setAlta({ ...alta, nombre: e.target.value })}
                placeholder="Ej. Consulta general, Baño y estética, Esterilización…"
              />
            </div>
            <div>
              <label className={etiquetaClase} htmlFor="alta-categoria">Categoría</label>
              <select
                id="alta-categoria"
                className={inputClase}
                value={alta.categoria}
                onChange={(e) =>
                  setAlta({ ...alta, categoria: e.target.value as PosCategoriaConcepto })
                }
              >
                {CATEGORIAS_CONCEPTO.map((c) => (
                  <option key={c.id} value={c.id}>{c.etiqueta}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={etiquetaClase} htmlFor="alta-precio">Precio (MXN)</label>
              <input
                id="alta-precio"
                className={inputClase}
                value={alta.precio}
                onChange={(e) => setAlta({ ...alta, precio: e.target.value })}
                placeholder="350"
                inputMode="decimal"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 sm:col-span-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alta.requiereReceta}
                onChange={(e) => setAlta({ ...alta, requiereReceta: e.target.checked })}
                className="w-4 h-4"
              />
              Requiere receta
            </label>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {alta.categoria === 'medicamento'
              ? 'Se crea también como producto de Medicamentos (stock 0) para cobrarlo en Caja y controlarlo en Inventario.'
              : 'Se crea también en el catálogo de servicios para que aparezca en Inventario y Caja cobre este precio.'}
          </p>
          <div className="flex gap-2 mt-3">
            <button
              type="button"
              onClick={crearConcepto}
              disabled={creando}
              className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-bold text-xs cursor-pointer"
            >
              {creando ? 'Guardando…' : 'Guardar servicio'}
            </button>
            <button
              type="button"
              onClick={() => setMostrarAlta(false)}
              className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl p-md shadow-sm border border-slate-200">
        <div className="flex flex-col sm:flex-row gap-2 mb-3">
          <input
            className={inputClase}
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar concepto…"
            aria-label="Buscar concepto"
          />
          <select
            className={`${inputClase} sm:w-48`}
            value={categoriaFiltro}
            onChange={(e) =>
              setCategoriaFiltro(e.target.value as PosCategoriaConcepto | 'todas')
            }
            aria-label="Filtrar por categoría"
          >
            <option value="todas">Todas las categorías</option>
            {CATEGORIAS_CONCEPTO.map((c) => (
              <option key={c.id} value={c.id}>{c.etiqueta}</option>
            ))}
          </select>
        </div>

        {cargando ? (
          <p className="text-xs text-slate-500">Cargando conceptos…</p>
        ) : conceptosFiltrados.length === 0 ? (
          <p className="text-xs text-slate-500">
            {modoLocal
              ? 'Sin sesión de administrador no se pueden cargar los conceptos de la base.'
              : 'No hay conceptos con ese criterio. Agrega el primer servicio con el botón "Agregar servicio".'}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {conceptosFiltrados.map((concepto) => {
              const guardando = guardandoId === concepto.id;
              return (
                <li
                  key={concepto.id}
                  className={`py-3 ${concepto.activo ? '' : 'opacity-60'}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {concepto.nombre}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {etiquetaCategoriaConcepto(concepto.categoria)}
                        {concepto.requiereReceta ? ' · Requiere receta' : ''}
                        {concepto.activo ? '' : ' · Inactivo'}
                      </p>
                    </div>

                    {precioEditandoId === concepto.id ? (
                      <div className="flex items-center gap-1">
                        <input
                          className="w-24 rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm text-slate-800 outline-none focus:border-[#2563EB]"
                          value={precioTexto}
                          onChange={(e) => setPrecioTexto(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void guardarPrecioRapido(concepto);
                            if (e.key === 'Escape') setPrecioEditandoId(null);
                          }}
                          inputMode="decimal"
                          autoFocus
                          aria-label={`Precio de ${concepto.nombre}`}
                        />
                        <button
                          type="button"
                          onClick={() => void guardarPrecioRapido(concepto)}
                          disabled={guardando}
                          className="px-3 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-bold text-xs cursor-pointer"
                        >
                          {guardando ? '…' : 'Guardar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrecioEditandoId(null)}
                          className="px-2 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                          aria-label="Cancelar edición de precio"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setPrecioEditandoId(concepto.id);
                          setPrecioTexto(String(concepto.precioMxn));
                        }}
                        className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-sm cursor-pointer whitespace-nowrap"
                        title="Toca para cambiar el precio"
                      >
                        {formatMXN(concepto.precioMxn)}
                      </button>
                    )}

                    <button
                      type="button"
                      role="switch"
                      aria-checked={concepto.activo}
                      aria-label={`${concepto.activo ? 'Desactivar' : 'Reactivar'} ${concepto.nombre}`}
                      disabled={guardando}
                      onClick={() => void alternarActivo(concepto)}
                      className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer disabled:opacity-60 shrink-0 ${
                        concepto.activo ? 'bg-[#2563EB]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${
                          concepto.activo ? 'left-[22px]' : 'left-0.5'
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => abrirEdicion(concepto)}
                      className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer shrink-0"
                      aria-label={`Editar ${concepto.nombre}`}
                      aria-expanded={expandidoId === concepto.id}
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        edit
                      </span>
                    </button>
                  </div>

                  {expandidoId === concepto.id && (
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className={etiquetaClase}>Nombre</label>
                        <input
                          className={inputClase}
                          value={edicion.nombre}
                          onChange={(e) => setEdicion({ ...edicion, nombre: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className={etiquetaClase}>Categoría</label>
                        <select
                          className={inputClase}
                          value={edicion.categoria}
                          onChange={(e) =>
                            setEdicion({
                              ...edicion,
                              categoria: e.target.value as PosCategoriaConcepto
                            })
                          }
                        >
                          {CATEGORIAS_CONCEPTO.map((c) => (
                            <option key={c.id} value={c.id}>{c.etiqueta}</option>
                          ))}
                        </select>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer sm:mt-6">
                        <input
                          type="checkbox"
                          checked={edicion.requiereReceta}
                          onChange={(e) =>
                            setEdicion({ ...edicion, requiereReceta: e.target.checked })
                          }
                          className="w-4 h-4"
                        />
                        Requiere receta
                      </label>
                      <div className="flex gap-2 sm:col-span-2">
                        <button
                          type="button"
                          onClick={() => void guardarEdicion(concepto)}
                          disabled={guardando}
                          className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-bold text-xs cursor-pointer"
                        >
                          {guardando ? 'Guardando…' : 'Guardar cambios'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandidoId(null)}
                          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
