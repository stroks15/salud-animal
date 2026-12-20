// ============================================================================
// Servicio de ajustes de la Clínica Veterinaria Salud Animal.
//
// PERSISTENCIA HONESTA: todavía no existe tabla de ajustes en la base de
// datos. Mientras no se aplique la migración propuesta
// docs/migracion-0009-ajustes-clinica.sql (PROPUESTA, SIN APLICAR), los
// ajustes editados se guardan SOLO como borrador local versionado en el
// localStorage de este dispositivo. Nada de esto se guarda en el servidor
// ni se sincroniza entre dispositivos, y la interfaz lo dice así.
//
// Cuando la migración se aplique, este servicio es el punto de cambio:
// cargar/guardar pasarán a la tabla salud_animal_ajustes_clinica (RPC con
// chequeo de rol admin/maestro) y el borrador local quedará como respaldo.
//
// No se importa rbacService a propósito: ese módulo importa el componente
// Sidebar y metería React en servicios puros como posService. La
// comprobación de maestro aquí refleja rbacService.isMasterUsername
// (usuario corto o correo real del maestro) y además acepta appRole /
// isMaster de la sesión, que es la señal real de app_metadata.
// ============================================================================

import {
  AJUSTES_POR_DEFECTO,
  clonarAjustes,
  normalizarAjustesClinica,
  validarAjustesClinica,
  type AjustesClinica,
  type ResultadoValidacionAjustes
} from '../../config/ajustesClinica';

/** Clave del borrador local. Versionada: si el formato cambia, sube la v. */
export const CLAVE_BORRADOR_LOCAL_AJUSTES = 'salud_animal_ajustes_clinica_borrador_v1';
export const VERSION_BORRADOR_LOCAL_AJUSTES = 1;

export interface BorradorLocalAjustes {
  version: number;
  /** ISO de cuándo se guardó el borrador en este dispositivo. */
  guardadoEn: string;
  /** Usuario que lo guardó, si se conoce. Solo informativo. */
  guardadoPor?: string;
  ajustes: AjustesClinica;
}

export type OrigenAjustes = 'borrador-local' | 'por-defecto';

export interface ResultadoCargarAjustes {
  ajustes: AjustesClinica;
  origen: OrigenAjustes;
  /** ISO del último guardado local, si hay borrador. */
  guardadoEn?: string;
  guardadoPor?: string;
  /** Aviso si el borrador existía pero no se pudo leer; se usan los valores por defecto. */
  error?: string;
}

export interface ResultadoGuardarAjustes {
  ok: boolean;
  /** Mensaje honesto para la interfaz (dice dónde quedó guardado). */
  mensaje: string;
  errores?: Record<string, string>;
  guardadoEn?: string;
}

/** Identidad mínima para decidir si puede editar ajustes. */
export interface IdentidadAjustes {
  /** Rol visible de la sesión: Administrador | Veterinario | Recepcion. */
  rol?: string | null;
  username?: string | null;
  email?: string | null;
  /** Rol real de app_metadata: maestro | admin | veterinario | recepcion. */
  appRole?: string | null;
  isMaster?: boolean;
}

/**
 * ¿Puede editar los ajustes? Solo Administrador o maestro, igual que
 * Conceptos y precios (puedeAdministrarConceptos). La enforcement real,
 * cuando exista la tabla, será la RLS/RPC de la migración 0009 propuesta;
 * esto solo gobierna la interfaz y el borrador local.
 */
export function puedeEditarAjustes(identidad?: IdentidadAjustes | null): boolean {
  if (!identidad) return false;
  if (identidad.isMaster) return true;
  const appRole = (identidad.appRole || '').trim().toLowerCase();
  if (appRole === 'maestro' || appRole === 'master' || appRole === 'admin' || appRole === 'administrador') {
    return true;
  }
  if (identidad.rol === 'Administrador') return true;
  const login = (identidad.username || identidad.email || '').trim().toLowerCase();
  return login === 'dexterh4ck' || login === 'dexterh4ck@gmail.com';
}

function almacenamientoLocal(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Carga los ajustes vigentes en este dispositivo: el borrador local si
 * existe y es de la versión actual; si no, los valores por defecto.
 * Nunca lanza excepciones.
 */
export function cargarAjustesClinica(): ResultadoCargarAjustes {
  const porDefecto: ResultadoCargarAjustes = {
    ajustes: clonarAjustes(AJUSTES_POR_DEFECTO),
    origen: 'por-defecto'
  };
  const storage = almacenamientoLocal();
  if (!storage) return porDefecto;
  let crudo: string | null;
  try {
    crudo = storage.getItem(CLAVE_BORRADOR_LOCAL_AJUSTES);
  } catch {
    return porDefecto;
  }
  if (!crudo) return porDefecto;
  try {
    const parsed = JSON.parse(crudo) as Partial<BorradorLocalAjustes>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== VERSION_BORRADOR_LOCAL_AJUSTES) {
      return {
        ...porDefecto,
        error:
          'El borrador de ajustes guardado en este dispositivo es de una versión anterior y no se usó; se muestran los valores por defecto.'
      };
    }
    return {
      ajustes: normalizarAjustesClinica(parsed.ajustes),
      origen: 'borrador-local',
      guardadoEn: typeof parsed.guardadoEn === 'string' ? parsed.guardadoEn : undefined,
      guardadoPor: typeof parsed.guardadoPor === 'string' ? parsed.guardadoPor : undefined
    };
  } catch {
    return {
      ...porDefecto,
      error:
        'No se pudo leer el borrador de ajustes de este dispositivo; se muestran los valores por defecto.'
    };
  }
}

/**
 * Ajustes vigentes en este dispositivo, listos para pasar a los
 * consumidores que aceptan ajustes opcionales (availabilityService,
 * reminderService, posService). Punto de extensión para el coordinador:
 * App puede cargar esto una vez y pasarlo, o cada vista puede pedirlo.
 */
export function obtenerAjustesClinicaVigentes(): AjustesClinica {
  return cargarAjustesClinica().ajustes;
}

/**
 * Guarda el borrador SOLO en este dispositivo (localStorage versionado).
 * Valida antes de escribir; si no valida o no hay almacenamiento,
 * devuelve ok=false con el motivo en español. Nunca dice que se guardó
 * en el servidor, porque no es verdad todavía.
 */
export function guardarBorradorLocalAjustes(
  ajustes: AjustesClinica,
  guardadoPor?: string
): ResultadoGuardarAjustes {
  const validacion: ResultadoValidacionAjustes = validarAjustesClinica(ajustes);
  if (!validacion.valido) {
    return {
      ok: false,
      mensaje: 'No se guardó: revisa los campos marcados en rojo.',
      errores: validacion.errores
    };
  }
  const storage = almacenamientoLocal();
  if (!storage) {
    return {
      ok: false,
      mensaje:
        'No se pudo guardar: este navegador no permite guardar datos en el dispositivo.'
    };
  }
  const guardadoEn = new Date().toISOString();
  const borrador: BorradorLocalAjustes = {
    version: VERSION_BORRADOR_LOCAL_AJUSTES,
    guardadoEn,
    guardadoPor: guardadoPor || undefined,
    ajustes: clonarAjustes(ajustes)
  };
  try {
    storage.setItem(CLAVE_BORRADOR_LOCAL_AJUSTES, JSON.stringify(borrador));
  } catch {
    return {
      ok: false,
      mensaje:
        'No se pudo guardar en este dispositivo: el almacenamiento local está lleno o bloqueado.'
    };
  }
  return {
    ok: true,
    mensaje:
      'Ajustes guardados en este dispositivo. La sincronización entre dispositivos espera la migración propuesta; todavía no se guardan en el servidor.',
    guardadoEn
  };
}

/**
 * Borra el borrador local y vuelve a los valores por defecto.
 * Devuelve los valores por defecto para refrescar la vista.
 */
export function borrarBorradorLocalAjustes(): ResultadoGuardarAjustes & {
  ajustes: AjustesClinica;
} {
  const storage = almacenamientoLocal();
  try {
    storage?.removeItem(CLAVE_BORRADOR_LOCAL_AJUSTES);
  } catch {
    return {
      ok: false,
      mensaje: 'No se pudo borrar el borrador de este dispositivo.',
      ajustes: clonarAjustes(AJUSTES_POR_DEFECTO)
    };
  }
  return {
    ok: true,
    mensaje:
      'Borrador local borrado: la clínica vuelve a los valores por defecto en este dispositivo.',
    ajustes: clonarAjustes(AJUSTES_POR_DEFECTO)
  };
}
