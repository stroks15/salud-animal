import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  listInternalAlerts,
  markAlertSeen,
  markAlertAttended,
  markAlertDismissed,
  subscribeToInternalAlerts,
  countNewAlerts,
  isActiveAlert,
  isNewAlert,
  isUrgentAlert,
  alertTipoLabel,
  alertEstadoLabel,
  alertPrioridadLabel,
  formatAlertAge,
  alertPhoneHref,
  alertWhatsappUrl,
  mapInternalAlertsError,
  DEFAULT_ALERTS_LIMIT,
  type InternalAlert,
} from '../../domain/services/internalAlertsService';
import { formatPhoneMX } from '../../domain/services/publicBookingService';

/**
 * Panel interno de alertas de la Clínica Veterinaria Salud Animal.
 *
 * Muestra las alertas que genera el portal público (urgencias y citas
 * nuevas/canceladas/reagendadas) para que el personal las atienda.
 * Se actualiza solo: Realtime cuando está disponible y polling de
 * respaldo cuando no. Debe montarse solo detrás del inicio de sesión
 * interno; la tabla debe tener RLS para el personal.
 */

type AlertFilter = 'activas' | 'nuevas' | 'todas';

const FILTERS: Array<{ id: AlertFilter; label: string }> = [
  { id: 'activas', label: 'Por atender' },
  { id: 'nuevas', label: 'Nuevas' },
  { id: 'todas', label: 'Todas' },
];

function tipoIcon(tipo: string): string {
  switch (tipo.toLowerCase()) {
    case 'urgencia':
      return 'emergency';
    case 'nueva_cita':
    case 'cita_nueva':
      return 'event_available';
    case 'cancelacion':
    case 'cita_cancelada':
      return 'event_busy';
    case 'reagendada':
    case 'cita_reagendada':
      return 'edit_calendar';
    case 'bot_pausa':
      return 'pause_circle';
    default:
      return 'notifications';
  }
}

function prioridadBadgeClass(prioridad: string): string {
  switch (prioridad) {
    case 'critica':
      return 'bg-red-600 text-white';
    case 'alta':
      return 'bg-red-100 text-red-700';
    case 'baja':
      return 'bg-surface-container text-on-surface-variant';
    default:
      return 'bg-amber-100 text-amber-700';
  }
}

function estadoBadgeClass(estado: string): string {
  switch (estado) {
    case 'pendiente':
    case 'nueva':
      return 'bg-primary text-on-primary';
    case 'vista':
      return 'bg-secondary-container text-on-secondary-container';
    case 'atendida':
      return 'bg-green-100 text-green-700';
    default:
      return 'bg-surface-container text-on-surface-variant';
  }
}

export interface InternalAlertsPanelProps {
  /** Nombre o usuario de quien atiende, para registrar atendida_por. */
  atendidaPor?: string | null;
  /** Máximo de alertas a traer. */
  limite?: number;
  /** Avisa cuántas alertas nuevas hay (para el distintivo del menú). */
  onNewCountChange?: (count: number) => void;
}

export const InternalAlertsPanel: React.FC<InternalAlertsPanelProps> = ({
  atendidaPor,
  limite = DEFAULT_ALERTS_LIMIT,
  onNewCountChange,
}) => {
  const [alerts, setAlerts] = useState<InternalAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<AlertFilter>('activas');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [confirmDismissId, setConfirmDismissId] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const loadingRef = useRef(false);
  const onNewCountChangeRef = useRef(onNewCountChange);
  onNewCountChangeRef.current = onNewCountChange;

  const reload = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const result = await listInternalAlerts({ limite });
      setAlerts(result);
      setError('');
      setLastUpdated(new Date());
      onNewCountChangeRef.current?.(countNewAlerts(result));
    } catch (err) {
      setError(mapInternalAlertsError(err).message);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [limite]);

  useEffect(() => {
    void reload();
    const unsubscribe = subscribeToInternalAlerts(() => {
      void reload();
    });
    return unsubscribe;
  }, [reload]);

  const applyLocalUpdate = (id: string, patch: Partial<InternalAlert>) => {
    setAlerts((prev) => {
      const next = prev.map((alert) => (alert.id === id ? { ...alert, ...patch } : alert));
      onNewCountChangeRef.current?.(countNewAlerts(next));
      return next;
    });
  };

  const runAction = async (
    alert: InternalAlert,
    action: () => Promise<void>,
    patch: Partial<InternalAlert>
  ) => {
    setUpdatingId(alert.id);
    setError('');
    try {
      await action();
      applyLocalUpdate(alert.id, patch);
      setConfirmDismissId(null);
    } catch (err) {
      setError(mapInternalAlertsError(err).message);
    } finally {
      setUpdatingId(null);
    }
  };

  const newCount = countNewAlerts(alerts);
  const visibleAlerts = alerts.filter((alert) => {
    if (filter === 'nuevas') return isNewAlert(alert);
    if (filter === 'activas') return isActiveAlert(alert);
    return true;
  });

  return (
    <section
      aria-label="Alertas internas"
      className="rounded-2xl bg-surface-container-lowest p-4 shadow sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold text-on-surface">
          <span className="material-symbols-outlined text-[24px] text-primary" aria-hidden="true">
            notifications_active
          </span>
          Alertas internas
          {newCount > 0 && (
            <span
              aria-label={`${newCount} alertas nuevas`}
              className="rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white"
            >
              {newCount} nueva{newCount === 1 ? '' : 's'}
            </span>
          )}
        </h2>
        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="hidden text-xs text-on-surface-variant sm:inline">
              Actualizado{' '}
              {lastUpdated.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant px-4 py-2 text-sm font-bold text-on-surface transition hover:bg-surface-container"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              refresh
            </span>
            Actualizar
          </button>
        </div>
      </div>
      <p className="mt-1 text-sm text-on-surface-variant">
        Urgencias y movimientos de citas del portal público. Esta lista se actualiza sola.
      </p>

      <div className="mt-4 flex gap-2" role="tablist" aria-label="Filtrar alertas">
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={filter === option.id}
            onClick={() => setFilter(option.id)}
            className={
              filter === option.id
                ? 'rounded-full bg-primary px-4 py-2 text-sm font-bold text-on-primary shadow'
                : 'rounded-full border border-outline-variant px-4 py-2 text-sm font-semibold text-on-surface transition hover:bg-surface-container'
            }
          >
            {option.label}
            {option.id === 'nuevas' && newCount > 0 ? ` (${newCount})` : ''}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-700"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            error
          </span>
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <p className="mt-6 flex items-center gap-2 text-sm text-on-surface-variant">
          <span className="material-symbols-outlined animate-spin text-[18px]" aria-hidden="true">
            progress_activity
          </span>
          Cargando alertas…
        </p>
      ) : visibleAlerts.length === 0 ? (
        <div className="mt-6 rounded-xl bg-surface-container p-6 text-center">
          <span className="material-symbols-outlined text-[36px] text-outline" aria-hidden="true">
            notifications_off
          </span>
          <p className="mt-2 font-semibold text-on-surface">
            {filter === 'todas'
              ? 'Todavía no hay alertas'
              : 'No hay alertas por atender. ¡Todo en orden!'}
          </p>
          <p className="mt-1 text-sm text-on-surface-variant">
            Cuando un cliente agende, cancele, reagende o avise una urgencia en línea,
            aparecerá aquí.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {visibleAlerts.map((alert) => {
            const urgent = isUrgentAlert(alert) && isActiveAlert(alert);
            const phoneHref = alertPhoneHref(alert.telefono);
            const whatsappUrl = alertWhatsappUrl(alert.telefono);
            const updating = updatingId === alert.id;
            return (
              <li
                key={alert.id}
                className={
                  urgent
                    ? 'rounded-xl border-2 border-red-400 bg-red-100/60 p-4'
                    : 'rounded-xl border border-outline-variant bg-surface-container-low p-4'
                }
              >
                <div className="flex items-start gap-3">
                  <span
                    className={
                      urgent
                        ? 'material-symbols-outlined mt-0.5 text-[24px] text-red-600'
                        : 'material-symbols-outlined mt-0.5 text-[24px] text-primary'
                    }
                    aria-hidden="true"
                  >
                    {tipoIcon(alert.tipo)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-on-surface">{alert.titulo}</h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${estadoBadgeClass(alert.estado)}`}
                      >
                        {alertEstadoLabel(alert.estado)}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${prioridadBadgeClass(alert.prioridad)}`}
                      >
                        {alertPrioridadLabel(alert.prioridad)}
                      </span>
                      <span className="text-xs font-medium text-on-surface-variant">
                        {alertTipoLabel(alert.tipo)}
                        {alert.createdAt ? ` · ${formatAlertAge(alert.createdAt)}` : ''}
                      </span>
                    </div>
                    {alert.descripcion && (
                      <p className="mt-1.5 whitespace-pre-line text-sm text-on-surface">
                        {alert.descripcion}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      {alert.telefono && (
                        <span className="font-semibold text-on-surface">
                          Tel. {formatPhoneMX(alert.telefono)}
                        </span>
                      )}
                      {alert.citaId && (
                        <span className="text-on-surface-variant">
                          Cita: {alert.citaId.slice(0, 8)}…
                        </span>
                      )}
                      {alert.atendidaPor && (
                        <span className="text-on-surface-variant">
                          Atendida por {alert.atendidaPor}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {phoneHref && (
                        <a
                          href={phoneHref}
                          className={
                            urgent
                              ? 'inline-flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-sm font-bold text-white shadow transition hover:bg-red-700'
                              : 'inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-bold text-on-primary shadow transition hover:bg-secondary'
                          }
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            call
                          </span>
                          Llamar
                        </a>
                      )}
                      {whatsappUrl && (
                        <a
                          href={whatsappUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-4 py-2 text-sm font-bold text-on-surface transition hover:bg-surface-container"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            chat
                          </span>
                          WhatsApp
                        </a>
                      )}
                      {isNewAlert(alert) && (
                        <button
                          type="button"
                          disabled={updating}
                          onClick={() =>
                            void runAction(
                              alert,
                              () => markAlertSeen(alert.id),
                              { estado: 'vista', vistaEn: new Date().toISOString() }
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-4 py-2 text-sm font-bold text-on-surface transition hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            visibility
                          </span>
                          Marcar vista
                        </button>
                      )}
                      {isActiveAlert(alert) && (
                        <button
                          type="button"
                          disabled={updating}
                          onClick={() =>
                            void runAction(
                              alert,
                              () => markAlertAttended(alert.id, atendidaPor),
                              {
                                estado: 'atendida',
                                atendidaEn: new Date().toISOString(),
                                atendidaPor: atendidaPor || null,
                              }
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-full bg-green-600 px-4 py-2 text-sm font-bold text-white shadow transition hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            check
                          </span>
                          {updating ? 'Guardando…' : 'Atendida'}
                        </button>
                      )}
                      {isActiveAlert(alert) &&
                        (confirmDismissId === alert.id ? (
                          <>
                            <button
                              type="button"
                              disabled={updating}
                              onClick={() =>
                                void runAction(
                                  alert,
                                  () => markAlertDismissed(alert.id, atendidaPor),
                                  {
                                    estado: 'descartada',
                                    atendidaEn: new Date().toISOString(),
                                    atendidaPor: atendidaPor || null,
                                  }
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-sm font-bold text-white shadow transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Sí, descartar
                            </button>
                            <button
                              type="button"
                              disabled={updating}
                              onClick={() => setConfirmDismissId(null)}
                              className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-4 py-2 text-sm font-bold text-on-surface transition hover:bg-surface-container"
                            >
                              No
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={updating}
                            onClick={() => setConfirmDismissId(alert.id)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-4 py-2 text-sm font-semibold text-on-surface-variant transition hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <span
                              className="material-symbols-outlined text-[16px]"
                              aria-hidden="true"
                            >
                              close
                            </span>
                            Descartar
                          </button>
                        ))}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default InternalAlertsPanel;
