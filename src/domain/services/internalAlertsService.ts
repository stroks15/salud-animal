/// <reference types="vite/client" />
/**
 * Alertas internas de la Clínica Veterinaria Salud Animal.
 *
 * Lee y actualiza la tabla `salud_animal_alertas_internas` (migración
 * 0006, aún no aplicada al momento de escribir esto). Es una vista del
 * personal: debe usarse solo detrás del inicio de sesión interno y la
 * tabla debe tener RLS para que el público no pueda leerla; el portal
 * público crea alertas únicamente vía RPC.
 *
 * Columnas de la migración 0006:
 *   id, folio, tipo, severidad, titulo, mensaje, turno_id, tutor_nombre,
 *   tutor_telefono, mascota_nombre, estado, vista_at, atendida_at,
 *   atendida_por (uuid), created_at
 *
 * Valores:
 *   estado:    'pendiente' | 'vista' | 'atendida' | 'descartada'
 *   severidad: 'critica' | 'alta' | 'media' | 'baja'
 *   tipo:      'urgencia' | 'nueva_cita' | 'cancelacion' | 'reagendada' |
 *              'bot_pausa' | 'sistema'
 *
 * Actualización en vivo: suscripción Realtime a cambios de la tabla y,
 * como respaldo, polling mientras Realtime no esté conectado (o si se
 * cae). Las funciones aceptan un cliente inyectable para poder probar
 * sin red.
 */

import { supabase } from '../supabaseClient';

export const INTERNAL_ALERTS_TABLE = 'salud_animal_alertas_internas';
export const DEFAULT_ALERTS_POLLING_MS = 30000;
export const DEFAULT_ALERTS_LIMIT = 50;

export type InternalAlertEstado = 'pendiente' | 'vista' | 'atendida' | 'descartada' | string;
export type InternalAlertPrioridad = 'critica' | 'alta' | 'media' | 'baja' | string;

export interface InternalAlert {
  id: string;
  tipo: string;
  citaId: string | null;
  titulo: string;
  descripcion: string;
  prioridad: InternalAlertPrioridad;
  estado: InternalAlertEstado;
  telefono: string;
  createdAt: string;
  vistaEn: string | null;
  atendidaEn: string | null;
  atendidaPor: string | null;
}

export type InternalAlertRow = Record<string, unknown>;

/** Cliente mínimo necesario: permite inyectar un mock en los tests. */
export interface InternalAlertsClient {
  from: (table: string) => InternalAlertsQuery;
  channel: (name: string) => InternalAlertsChannel;
  removeChannel: (channel: InternalAlertsChannel) => unknown;
}

export interface InternalAlertsQuery extends PromiseLike<{
  data: unknown;
  error: { message?: string; code?: string } | null;
  count?: number | null;
}> {
  select: (
    columns: string,
    options?: { count?: 'exact'; head?: boolean }
  ) => InternalAlertsQuery;
  update: (values: Record<string, unknown>) => InternalAlertsQuery;
  eq: (column: string, value: unknown) => InternalAlertsQuery;
  in: (column: string, values: unknown[]) => InternalAlertsQuery;
  order: (column: string, options?: { ascending?: boolean }) => InternalAlertsQuery;
  limit: (count: number) => InternalAlertsQuery;
}

export interface InternalAlertsChannel {
  on: (
    type: 'postgres_changes',
    filter: { event: string; schema: string; table: string },
    callback: (payload: unknown) => void
  ) => InternalAlertsChannel;
  subscribe: (callback?: (status: string) => void) => InternalAlertsChannel;
}

const defaultClient = supabase as unknown as InternalAlertsClient;

// ---------------------------------------------------------------------------
// Mapeo y etiquetas
// ---------------------------------------------------------------------------

function asText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function asNullableText(value: unknown): string | null {
  const text = asText(value).trim();
  return text ? text : null;
}

export function mapInternalAlertRow(row: InternalAlertRow): InternalAlert {
  const estadoCrudo = (asText(row.estado) || 'pendiente').toLowerCase();
  return {
    id: asText(row.id),
    tipo: asText(row.tipo) || 'aviso',
    citaId: asNullableText(row.turno_id ?? row.cita_id),
    titulo: asText(row.titulo) || 'Alerta interna',
    descripcion: asText(row.mensaje ?? row.descripcion),
    prioridad: (asText(row.severidad ?? row.prioridad) || 'media').toLowerCase(),
    // 'nueva' era el nombre del borrador; en la 0006 el estado es pendiente.
    estado: estadoCrudo === 'nueva' ? 'pendiente' : estadoCrudo,
    telefono: asText(row.tutor_telefono ?? row.telefono),
    createdAt: asText(row.created_at),
    vistaEn: asNullableText(row.vista_at ?? row.vista_en),
    atendidaEn: asNullableText(row.atendida_at ?? row.atendida_en),
    atendidaPor: asNullableText(row.atendida_por),
  };
}

const TIPO_LABELS: Record<string, string> = {
  urgencia: 'Urgencia',
  nueva_cita: 'Cita nueva',
  cita_nueva: 'Cita nueva',
  cancelacion: 'Cita cancelada',
  cita_cancelada: 'Cita cancelada',
  reagendada: 'Cita reagendada',
  cita_reagendada: 'Cita reagendada',
  bot_pausa: 'Bot en pausa',
  sistema: 'Aviso del sistema',
  aviso: 'Aviso',
};

export function alertTipoLabel(tipo: string | null | undefined): string {
  const key = (tipo || '').trim().toLowerCase();
  if (TIPO_LABELS[key]) return TIPO_LABELS[key];
  if (!key) return 'Aviso';
  const readable = key.replace(/_/g, ' ');
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

const ESTADO_LABELS: Record<string, string> = {
  pendiente: 'Nueva',
  nueva: 'Nueva',
  vista: 'Vista',
  atendida: 'Atendida',
  descartada: 'Descartada',
};

export function alertEstadoLabel(estado: string | null | undefined): string {
  const key = (estado || '').trim().toLowerCase();
  return ESTADO_LABELS[key] || (estado ? String(estado) : 'Nueva');
}

const PRIORIDAD_LABELS: Record<string, string> = {
  critica: 'Prioridad crítica',
  alta: 'Prioridad alta',
  media: 'Prioridad media',
  baja: 'Prioridad baja',
};

export function alertPrioridadLabel(prioridad: string | null | undefined): string {
  const key = (prioridad || '').trim().toLowerCase();
  return PRIORIDAD_LABELS[key] || 'Prioridad media';
}

export function isNewAlert(alert: InternalAlert): boolean {
  return alert.estado === 'pendiente' || alert.estado === 'nueva';
}

export function isActiveAlert(alert: InternalAlert): boolean {
  return alert.estado === 'pendiente' || alert.estado === 'nueva' || alert.estado === 'vista';
}

export function isUrgentAlert(alert: InternalAlert): boolean {
  return alert.tipo.toLowerCase() === 'urgencia' || alert.prioridad === 'critica' || alert.prioridad === 'alta';
}

export function countNewAlerts(alerts: InternalAlert[]): number {
  return (Array.isArray(alerts) ? alerts : []).filter(isNewAlert).length;
}

const PRIORIDAD_RANK: Record<string, number> = { critica: 0, alta: 1, media: 2, baja: 3 };
const ESTADO_RANK: Record<string, number> = {
  pendiente: 0,
  nueva: 0,
  vista: 1,
  atendida: 2,
  descartada: 3,
};

/**
 * Orden para el panel: primero las que esperan atención (nuevas antes
 * que vistas, atendidas/descartadas al final), dentro de cada grupo la
 * prioridad más alta y luego la más reciente.
 */
export function sortInternalAlerts(alerts: InternalAlert[]): InternalAlert[] {
  return [...(Array.isArray(alerts) ? alerts : [])].sort((a, b) => {
    const estadoDiff = (ESTADO_RANK[a.estado] ?? 1) - (ESTADO_RANK[b.estado] ?? 1);
    if (estadoDiff !== 0) return estadoDiff;
    const prioridadDiff =
      (PRIORIDAD_RANK[a.prioridad] ?? 1) - (PRIORIDAD_RANK[b.prioridad] ?? 1);
    if (prioridadDiff !== 0) return prioridadDiff;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}

/** "hace 5 min", "hace 2 h", "hace 3 días" para la lista de alertas. */
export function formatAlertAge(createdAt: string, now: Date = new Date()): string {
  const created = Date.parse(createdAt || '');
  if (Number.isNaN(created)) return '';
  const minutes = Math.floor((now.getTime() - created) / 60000);
  if (minutes < 1) return 'ahora mismo';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? 'hace 1 h' : `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

/** Enlace tel: para llamar al tutor desde la alerta. '' si no hay número. */
export function alertPhoneHref(telefono: string | null | undefined): string {
  let digits = (telefono || '').replace(/\D/g, '');
  if (digits.length === 10) digits = `52${digits}`;
  return digits.length >= 12 ? `tel:+${digits}` : '';
}

/** Enlace de WhatsApp para escribir al tutor. '' si no hay número. */
export function alertWhatsappUrl(telefono: string | null | undefined): string {
  let digits = (telefono || '').replace(/\D/g, '');
  if (digits.length === 10) digits = `52${digits}`;
  return digits.length >= 12 ? `https://wa.me/${digits}` : '';
}

// ---------------------------------------------------------------------------
// Errores en español
// ---------------------------------------------------------------------------

export class InternalAlertsError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'InternalAlertsError';
    this.code = code;
  }
}

export function mapInternalAlertsError(error: unknown): InternalAlertsError {
  if (error instanceof InternalAlertsError) return error;
  const raw =
    error && typeof error === 'object'
      ? (error as { message?: string }).message || ''
      : String(error || '');
  const msg = raw.toLowerCase();
  const code =
    error && typeof error === 'object' ? (error as { code?: string }).code : undefined;
  if (/permission|rls|policy|jwt|unauthorized|not authorized/.test(msg)) {
    return new InternalAlertsError(
      'Tu sesión no tiene permiso para ver las alertas. Vuelve a iniciar sesión e inténtalo de nuevo.',
      code
    );
  }
  if (/fetch|network|conexión|conexion|timeout|failed to/.test(msg)) {
    return new InternalAlertsError(
      'No hay conexión para cargar las alertas. Revisa el internet de la clínica.',
      code
    );
  }
  if (/does not exist|relation|tabla|table/.test(msg)) {
    return new InternalAlertsError(
      'Las alertas internas todavía no están activadas en la base de datos (falta la migración 0006).',
      code
    );
  }
  return new InternalAlertsError(
    'No pudimos cargar las alertas. Inténtalo de nuevo en unos minutos.',
    code
  );
}

// ---------------------------------------------------------------------------
// Consultas y cambios de estado
// ---------------------------------------------------------------------------

const ALERT_COLUMNS =
  'id,folio,tipo,severidad,titulo,mensaje,turno_id,tutor_nombre,tutor_telefono,mascota_nombre,estado,created_at,vista_at,atendida_at,atendida_por';

export interface ListInternalAlertsOptions {
  /** Solo 'pendiente' y 'vista'. Por defecto false (trae también el historial). */
  soloActivas?: boolean;
  limite?: number;
  client?: InternalAlertsClient;
}

export async function listInternalAlerts(
  options: ListInternalAlertsOptions = {}
): Promise<InternalAlert[]> {
  const client = options.client || defaultClient;
  const limite = Math.max(1, Math.min(options.limite || DEFAULT_ALERTS_LIMIT, 200));
  let query = client
    .from(INTERNAL_ALERTS_TABLE)
    .select(ALERT_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limite);
  if (options.soloActivas) query = query.in('estado', ['pendiente', 'vista']);
  let result: { data: unknown; error: { message?: string; code?: string } | null };
  try {
    result = await query;
  } catch (err) {
    throw mapInternalAlertsError(err);
  }
  if (result.error) throw mapInternalAlertsError(result.error);
  const rows = Array.isArray(result.data) ? (result.data as InternalAlertRow[]) : [];
  return sortInternalAlerts(rows.map(mapInternalAlertRow).filter((a) => a.id));
}

/** Cuántas alertas siguen pendientes (para el distintivo del menú). */
export async function countNewInternalAlerts(
  client: InternalAlertsClient = defaultClient
): Promise<number> {
  let result: {
    data: unknown;
    error: { message?: string; code?: string } | null;
    count?: number | null;
  };
  try {
    result = await client
      .from(INTERNAL_ALERTS_TABLE)
      .select('id', { count: 'exact', head: true })
      .eq('estado', 'pendiente');
  } catch (err) {
    throw mapInternalAlertsError(err);
  }
  if (result.error) throw mapInternalAlertsError(result.error);
  return typeof result.count === 'number' ? result.count : 0;
}

async function updateAlertEstado(
  id: string,
  values: Record<string, unknown>,
  client: InternalAlertsClient
): Promise<void> {
  let result: { data: unknown; error: { message?: string; code?: string } | null };
  try {
    result = await client.from(INTERNAL_ALERTS_TABLE).update(values).eq('id', id);
  } catch (err) {
    throw mapInternalAlertsError(err);
  }
  if (result.error) throw mapInternalAlertsError(result.error);
}

/** Marca la alerta como vista (ya no cuenta como nueva). */
export async function markAlertSeen(
  id: string,
  client: InternalAlertsClient = defaultClient,
  now: Date = new Date()
): Promise<void> {
  await updateAlertEstado(
    id,
    { estado: 'vista', vista_at: now.toISOString() },
    client
  );
}

/** Marca la alerta como atendida, registrando quién la atendió si se sabe. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function uuidONull(value?: string | null): string | null {
  const text = value?.trim() || '';
  return UUID_RE.test(text) ? text : null;
}

export async function markAlertAttended(
  id: string,
  atendidaPor?: string | null,
  client: InternalAlertsClient = defaultClient,
  now: Date = new Date()
): Promise<void> {
  await updateAlertEstado(
    id,
    {
      estado: 'atendida',
      atendida_at: now.toISOString(),
      // atendida_por es uuid en la 0006: un nombre visible no se puede guardar ahí.
      atendida_por: uuidONull(atendidaPor),
    },
    client
  );
}

/** Descarta la alerta (por ejemplo, duplicada o de prueba). */
export async function markAlertDismissed(
  id: string,
  atendidaPor?: string | null,
  client: InternalAlertsClient = defaultClient,
  now: Date = new Date()
): Promise<void> {
  await updateAlertEstado(
    id,
    {
      estado: 'descartada',
      atendida_at: now.toISOString(),
      atendida_por: uuidONull(atendidaPor),
    },
    client
  );
}

// ---------------------------------------------------------------------------
// Tiempo real + polling de respaldo
// ---------------------------------------------------------------------------

export interface InternalAlertsChange {
  source: 'realtime' | 'polling';
  payload?: unknown;
}

export interface PollingTimers {
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
}

const defaultTimers: PollingTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

/**
 * Polling simple y desacoplado: llama `callback` cada `intervalMs`
 * hasta que se invoca la función de paro devuelta.
 */
export function createPollingRefresher(
  callback: () => void,
  intervalMs: number = DEFAULT_ALERTS_POLLING_MS,
  timers: PollingTimers = defaultTimers
): () => void {
  const id = timers.setInterval(callback, Math.max(1000, intervalMs));
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    timers.clearInterval(id);
  };
}

export interface SubscribeInternalAlertsOptions {
  client?: InternalAlertsClient;
  pollingMs?: number;
  timers?: PollingTimers;
}

let channelCounter = 0;

/**
 * Escucha cambios en las alertas. Usa Realtime cuando conecta; mientras
 * tanto (y si Realtime se cae) hace polling de respaldo cada
 * `pollingMs`. Devuelve la función para cancelar la suscripción.
 *
 * Requiere que la tabla esté en la publicación de Realtime de Supabase;
 * si no lo está, el polling mantiene el panel actualizado igual.
 */
export function subscribeToInternalAlerts(
  onChange: (change: InternalAlertsChange) => void,
  options: SubscribeInternalAlertsOptions = {}
): () => void {
  const client = options.client || defaultClient;
  const pollingMs = options.pollingMs || DEFAULT_ALERTS_POLLING_MS;
  const timers = options.timers || defaultTimers;

  let closed = false;
  let stopPolling: (() => void) | null = null;
  let channel: InternalAlertsChannel | null = null;

  const startPolling = () => {
    if (closed || stopPolling) return;
    stopPolling = createPollingRefresher(
      () => {
        if (!closed) onChange({ source: 'polling' });
      },
      pollingMs,
      timers
    );
  };
  const stopPollingNow = () => {
    if (stopPolling) {
      stopPolling();
      stopPolling = null;
    }
  };

  // Respaldo desde el inicio: si Realtime tarda o no está habilitado,
  // el panel igual se refresca solo.
  startPolling();

  try {
    channelCounter += 1;
    channel = client
      .channel(`salud-animal-alertas-${channelCounter}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: INTERNAL_ALERTS_TABLE },
        (payload) => {
          if (!closed) onChange({ source: 'realtime', payload });
        }
      );
    channel.subscribe((status) => {
      if (closed) return;
      if (status === 'SUBSCRIBED') stopPollingNow();
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        startPolling();
      }
    });
  } catch {
    // Sin Realtime: el polling de respaldo ya quedó activo.
    channel = null;
    startPolling();
  }

  return () => {
    closed = true;
    stopPollingNow();
    if (channel) {
      try {
        client.removeChannel(channel);
      } catch {
        // La limpieza nunca debe tronar la pantalla.
      }
      channel = null;
    }
  };
}
