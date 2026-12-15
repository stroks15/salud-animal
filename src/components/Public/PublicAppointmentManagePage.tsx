import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CLINIC } from '../../config/clinic';
import {
  parseAppointmentTokenFromPath,
  isValidPhoneMX,
  minBookingDate,
  maxBookingDate,
  validateBookingDate,
  validateBookingTime,
  isSlotInPast,
  canModifyAppointment,
  isCancelledEstado,
  estadoCitaLabel,
  formatFechaLarga,
  formatHora,
  fetchPublicAvailability,
  fetchPublicAppointment,
  cancelPublicAppointment,
  reschedulePublicAppointment,
  mapPublicBookingError,
  type PublicAppointment,
  type PublicSlot,
} from '../../domain/services/publicBookingService';

/**
 * Página privada para gestionar una cita agendada en línea.
 *
 * Ruta sugerida al integrarla: /cita/<token>. El token llega en el
 * enlace que se entrega al agendar; además se pide el teléfono usado
 * en la reserva, para que el enlace solo no baste. No muestra datos de
 * ningún otro paciente y los errores no confirman si un token existe.
 *
 * Cancelar o reagendar en línea es posible hasta 2 horas antes de la
 * cita (la RPC lo valida; aquí solo se decide qué mostrar). Después de
 * ese límite se ofrece llamar a la clínica.
 *
 * Nota: esta página no depende del feature flag de la agenda pública;
 * aunque se apague la reserva en línea, quien ya tiene cita debe poder
 * consultarla y cancelarla.
 */

const inputClass =
  'block w-full rounded-lg border border-outline-variant bg-surface-container-low px-3 py-3 text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';
const labelClass = 'block text-sm font-semibold text-on-surface mb-1.5';

export interface PublicAppointmentManagePageProps {
  /** Token de la cita. Si no se pasa, se lee de la ruta /cita/<token>. */
  token?: string;
}

type ActionMode = 'none' | 'reschedule' | 'cancel';

export const PublicAppointmentManagePage: React.FC<PublicAppointmentManagePageProps> = ({
  token: tokenProp,
}) => {
  const token = useMemo(
    () => (tokenProp || parseAppointmentTokenFromPath(window.location.pathname)).trim(),
    [tokenProp]
  );

  const [telefono, setTelefono] = useState('');
  const [telefonoError, setTelefonoError] = useState('');
  const [cita, setCita] = useState<PublicAppointment | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [mode, setMode] = useState<ActionMode>('none');
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState('');

  // Reagendar
  const [nuevaFecha, setNuevaFecha] = useState('');
  const [nuevaHora, setNuevaHora] = useState('');
  const [slots, setSlots] = useState<PublicSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const nuevaFechaError = useMemo(
    () => (nuevaFecha ? validateBookingDate(nuevaFecha) : null),
    [nuevaFecha]
  );

  useEffect(() => {
    setNuevaHora('');
    setSlots([]);
    setSlotsError('');
    if (mode !== 'reschedule' || !nuevaFecha || nuevaFechaError) return;
    let cancelled = false;
    setSlotsLoading(true);
    fetchPublicAvailability(nuevaFecha)
      .then((result) => {
        if (!cancelled) setSlots(result);
      })
      .catch((err) => {
        if (!cancelled) {
          setSlots([]);
          setSlotsError(mapPublicBookingError(err).message);
        }
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, nuevaFecha, nuevaFechaError]);

  const loadAppointment = useCallback(
    async (phone: string) => {
      setLoading(true);
      setError('');
      try {
        const result = await fetchPublicAppointment(token, phone);
        setCita(result);
        setMode('none');
        setConfirmingCancel(false);
      } catch (err) {
        setCita(null);
        setError(mapPublicBookingError(err).message);
      } finally {
        setLoading(false);
      }
    },
    [token]
  );

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    if (!isValidPhoneMX(telefono)) {
      setTelefonoError('Escribe el teléfono de 10 dígitos que usaste al agendar.');
      return;
    }
    setTelefonoError('');
    await loadAppointment(telefono);
  };

  const handleCancel = async () => {
    if (!cita) return;
    setActionLoading(true);
    setActionError('');
    try {
      const result = await cancelPublicAppointment(token, telefono, cancelMotivo);
      setCita({ ...cita, folio: result.folio || cita.folio, estado: result.estado, puedeModificar: false });
      setMode('none');
      setConfirmingCancel(false);
      setNotice(
        'Tu cita quedó cancelada. Esperamos verte pronto; si necesitas otra cita, puedes agendar en línea o llamarnos.'
      );
    } catch (err) {
      setActionError(mapPublicBookingError(err).message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleReschedule = async () => {
    if (!cita) return;
    const fechaError = validateBookingDate(nuevaFecha);
    const horaError = validateBookingTime(nuevaHora);
    if (fechaError || horaError) {
      setActionError(fechaError || horaError || '');
      return;
    }
    if (nuevaFecha === cita.fecha && nuevaHora === cita.hora) {
      setActionError('Ese ya es el horario de tu cita. Elige un día u horario distinto.');
      return;
    }
    setActionLoading(true);
    setActionError('');
    try {
      const result = await reschedulePublicAppointment(token, telefono, nuevaFecha, nuevaHora);
      setCita({
        ...cita,
        folio: result.folio || cita.folio,
        fecha: result.fecha,
        hora: result.hora,
        estado: result.estado || cita.estado,
        puedeModificar: canModifyAppointment(result.fecha, result.hora),
      });
      setMode('none');
      setNotice(
        `Listo: tu cita se movió al ${formatFechaLarga(result.fecha)} a las ${formatHora(result.hora)}.`
      );
    } catch (err) {
      setActionError(mapPublicBookingError(err).message);
    } finally {
      setActionLoading(false);
    }
  };

  const cancelled = cita ? isCancelledEstado(cita.estado) : false;
  // La RPC manda puede_modificar; el cálculo local es respaldo visual.
  const puedeModificar = cita
    ? !cancelled && cita.puedeModificar && canModifyAppointment(cita.fecha, cita.hora)
    : false;

  return (
    <main className="min-h-screen bg-surface px-4 py-8 font-sans">
      <div className="mx-auto w-full max-w-xl space-y-6">
        <header className="text-center">
          <img
            src="/logo.svg"
            alt={CLINIC.name}
            className="mx-auto mb-3 h-16 w-16 rounded-xl bg-white object-contain shadow"
          />
          <h1 className="text-2xl font-bold text-on-surface">{CLINIC.name}</h1>
          <p className="mt-1 text-sm text-on-surface-variant">Consulta y gestiona tu cita</p>
        </header>

        {!token ? (
          <section className="rounded-2xl bg-surface-container-lowest p-6 text-center shadow">
            <span className="material-symbols-outlined text-[40px] text-outline" aria-hidden="true">
              link_off
            </span>
            <h2 className="mt-2 text-lg font-bold text-on-surface">Este enlace está incompleto</h2>
            <p className="mt-2 text-sm text-on-surface-variant">
              Abre el enlace completo que recibiste al agendar tu cita, o llámanos y te
              ayudamos a consultarla.
            </p>
            <a
              href={CLINIC.phoneHref}
              className="mt-5 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-on-primary shadow transition hover:bg-secondary"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                call
              </span>
              Llamar: {CLINIC.phone}
            </a>
          </section>
        ) : !cita ? (
          <section
            aria-label="Buscar mi cita"
            className="rounded-2xl bg-surface-container-lowest p-6 shadow"
          >
            <h2 className="text-lg font-bold text-on-surface">Ver mi cita</h2>
            <p className="mt-1 text-sm text-on-surface-variant">
              Para proteger tu información, confirma el teléfono que usaste al agendar.
            </p>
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
            <form onSubmit={handleLookup} noValidate className="mt-5 space-y-5">
              <div>
                <label htmlFor="telefono-cita" className={labelClass}>
                  Tu teléfono (10 dígitos)
                </label>
                <input
                  id="telefono-cita"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="Ej. 55 1234 5678"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  aria-invalid={Boolean(telefonoError)}
                  aria-describedby={telefonoError ? 'error-telefono-cita' : undefined}
                  className={inputClass}
                />
                {telefonoError && (
                  <p id="error-telefono-cita" role="alert" className="mt-1.5 text-sm font-medium text-error">
                    {telefonoError}
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 font-bold text-on-primary shadow transition hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  search
                </span>
                {loading ? 'Buscando tu cita…' : 'Ver mi cita'}
              </button>
            </form>
            <p className="mt-4 text-center text-sm text-on-surface-variant">
              ¿Es una urgencia? Llámanos ahora al{' '}
              <a href={CLINIC.phoneHref} className="font-bold text-red-600">
                {CLINIC.phone}
              </a>{' '}
              (24 horas).
            </p>
          </section>
        ) : (
          <section
            aria-label="Detalle de mi cita"
            className="rounded-2xl bg-surface-container-lowest p-6 shadow"
          >
            {notice && (
              <div
                role="status"
                className="mb-4 flex items-start gap-2 rounded-lg border border-green-300 bg-green-100 px-4 py-3 text-sm font-semibold text-green-700"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  check_circle
                </span>
                <span>{notice}</span>
              </div>
            )}

            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-on-surface">
                  Cita de {cita.mascotaNombre || 'tu mascota'}
                </h2>
                <p className="mt-1 text-sm text-on-surface-variant">
                  {formatFechaLarga(cita.fecha)} · {formatHora(cita.hora)}
                </p>
              </div>
              <span
                className={
                  cancelled
                    ? 'shrink-0 rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-700'
                    : 'shrink-0 rounded-full bg-green-100 px-3 py-1 text-xs font-bold text-green-700'
                }
              >
                {estadoCitaLabel(cita.estado)}
              </span>
            </div>

            <dl className="mt-5 space-y-3 rounded-xl bg-surface-container p-4 text-sm">
              {cita.folio && (
                <div className="flex justify-between gap-4">
                  <dt className="font-semibold text-on-surface-variant">Folio</dt>
                  <dd className="text-right font-medium text-on-surface">{cita.folio}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="font-semibold text-on-surface-variant">Tutor</dt>
                <dd className="text-right font-medium text-on-surface">{cita.tutorNombre}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="font-semibold text-on-surface-variant">Mascota</dt>
                <dd className="text-right font-medium text-on-surface">
                  {cita.mascotaNombre}
                  {cita.especie ? ` · ${cita.especie}` : ''}
                  {cita.raza ? ` · ${cita.raza}` : ''}
                </dd>
              </div>
              {cita.motivo && (
                <div className="flex justify-between gap-4">
                  <dt className="shrink-0 font-semibold text-on-surface-variant">Motivo</dt>
                  <dd className="text-right font-medium text-on-surface">{cita.motivo}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="font-semibold text-on-surface-variant">Lugar</dt>
                <dd className="text-right font-medium text-on-surface">{CLINIC.address}</dd>
              </div>
            </dl>

            {actionError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-700"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  error
                </span>
                <span>{actionError}</span>
              </div>
            )}

            {cancelled ? (
              <div className="mt-5 text-center">
                <p className="text-sm text-on-surface-variant">
                  Esta cita está cancelada. Si necesitas una nueva, agenda en línea o
                  llámanos.
                </p>
                <div className="mt-4 flex flex-col justify-center gap-3 sm:flex-row">
                  <a
                    href="/agendar"
                    className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-on-primary shadow transition hover:bg-secondary"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      event_available
                    </span>
                    Agendar una cita
                  </a>
                  <a
                    href={CLINIC.phoneHref}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-outline-variant px-6 py-3 font-bold text-on-surface transition hover:bg-surface-container"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      call
                    </span>
                    Llamar: {CLINIC.phone}
                  </a>
                </div>
              </div>
            ) : !puedeModificar ? (
              <div className="mt-5 rounded-xl border border-amber-300 bg-amber-100 px-4 py-3 text-sm text-amber-700">
                <p className="font-semibold">
                  Ya no puedes cancelar o reagendar en línea porque faltan menos de 2 horas
                  para tu cita.
                </p>
                <p className="mt-1">
                  Llámanos al{' '}
                  <a href={CLINIC.phoneHref} className="font-bold underline">
                    {CLINIC.phone}
                  </a>{' '}
                  y te ayudamos. Te esperamos 10 minutos antes de tu horario.
                </p>
              </div>
            ) : mode === 'none' ? (
              <div className="mt-5">
                <p className="text-sm text-on-surface-variant">
                  Puedes cancelar o reagendar en línea hasta 2 horas antes de tu cita.
                </p>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reschedule');
                      setActionError('');
                      setNotice('');
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-on-primary shadow transition hover:bg-secondary"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      edit_calendar
                    </span>
                    Reagendar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('cancel');
                      setActionError('');
                      setNotice('');
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-red-300 bg-red-100 px-6 py-3 font-bold text-red-700 transition hover:bg-red-200"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      event_busy
                    </span>
                    Cancelar cita
                  </button>
                </div>
              </div>
            ) : mode === 'reschedule' ? (
              <div className="mt-5 space-y-5">
                <h3 className="font-bold text-on-surface">Elige el nuevo día y horario</h3>
                <div>
                  <label htmlFor="nueva-fecha" className={labelClass}>
                    Nuevo día
                  </label>
                  <input
                    id="nueva-fecha"
                    type="date"
                    min={minBookingDate()}
                    max={maxBookingDate()}
                    value={nuevaFecha}
                    onChange={(e) => setNuevaFecha(e.target.value)}
                    aria-invalid={Boolean(nuevaFechaError)}
                    aria-describedby={nuevaFechaError ? 'error-nueva-fecha' : undefined}
                    className={inputClass}
                  />
                  {nuevaFechaError && (
                    <p id="error-nueva-fecha" role="alert" className="mt-1.5 text-sm font-medium text-error">
                      {nuevaFechaError}
                    </p>
                  )}
                </div>

                {nuevaFecha && !nuevaFechaError && (
                  <fieldset>
                    <legend className={labelClass}>
                      Horario disponible · {formatFechaLarga(nuevaFecha)}
                    </legend>
                    {slotsLoading ? (
                      <p className="flex items-center gap-2 text-sm text-on-surface-variant">
                        <span
                          className="material-symbols-outlined animate-spin text-[18px]"
                          aria-hidden="true"
                        >
                          progress_activity
                        </span>
                        Buscando horarios disponibles…
                      </p>
                    ) : slotsError ? (
                      <p role="alert" className="text-sm font-semibold text-error">
                        {slotsError}
                      </p>
                    ) : slots.length === 0 ? (
                      <p className="text-sm text-on-surface-variant">
                        No hay horarios para este día. Prueba con otro día.
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {slots.map((slot) => {
                          const isCurrent =
                            nuevaFecha === cita.fecha && slot.hora === cita.hora;
                          const disabled =
                            !slot.disponible || isSlotInPast(nuevaFecha, slot.hora);
                          const selected = nuevaHora === slot.hora;
                          return (
                            <button
                              key={slot.hora}
                              type="button"
                              disabled={disabled}
                              aria-pressed={selected}
                              aria-label={`${formatHora(slot.hora)}${isCurrent ? ', tu horario actual' : ''}${disabled ? ', no disponible' : ''}`}
                              onClick={() => setNuevaHora(slot.hora)}
                              className={
                                selected
                                  ? 'rounded-lg bg-primary px-2 py-2.5 text-sm font-bold text-on-primary shadow'
                                  : disabled
                                    ? 'cursor-not-allowed rounded-lg bg-surface-container px-2 py-2.5 text-sm font-medium text-outline line-through'
                                    : 'rounded-lg border border-outline-variant bg-surface-container-lowest px-2 py-2.5 text-sm font-semibold text-on-surface transition hover:border-primary hover:text-primary'
                              }
                            >
                              {formatHora(slot.hora)}
                              {isCurrent ? ' · actual' : ''}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </fieldset>
                )}

                <div className="flex flex-col gap-3 sm:flex-row">
                  <button
                    type="button"
                    disabled={actionLoading || !nuevaFecha || !nuevaHora}
                    onClick={handleReschedule}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-on-primary shadow transition hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      check
                    </span>
                    {actionLoading ? 'Reagendando…' : 'Confirmar nuevo horario'}
                  </button>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => {
                      setMode('none');
                      setActionError('');
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-outline-variant px-6 py-3 font-bold text-on-surface transition hover:bg-surface-container"
                  >
                    Volver
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-5">
                <h3 className="font-bold text-on-surface">Cancelar tu cita</h3>
                {!confirmingCancel ? (
                  <>
                    <div>
                      <label htmlFor="motivo-cancelacion" className={labelClass}>
                        Motivo{' '}
                        <span className="font-normal text-on-surface-variant">(opcional)</span>
                      </label>
                      <textarea
                        id="motivo-cancelacion"
                        rows={2}
                        placeholder="Ej. Me surgió un imprevisto"
                        value={cancelMotivo}
                        onChange={(e) => setCancelMotivo(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => setConfirmingCancel(true)}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-red-300 bg-red-100 px-6 py-3 font-bold text-red-700 transition hover:bg-red-200"
                      >
                        Quiero cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('none');
                          setActionError('');
                        }}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-outline-variant px-6 py-3 font-bold text-on-surface transition hover:bg-surface-container"
                      >
                        Mejor no, conservar mi cita
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl border border-red-300 bg-red-100 p-4">
                    <p className="text-sm font-semibold text-red-700">
                      ¿Seguro que quieres cancelar la cita de {cita.mascotaNombre} del{' '}
                      {formatFechaLarga(cita.fecha)} a las {formatHora(cita.hora)}? El horario
                      quedará libre para otra mascota.
                    </p>
                    <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={handleCancel}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-red-600 px-6 py-3 font-bold text-white shadow transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {actionLoading ? 'Cancelando…' : 'Sí, cancelar mi cita'}
                      </button>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => setConfirmingCancel(false)}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-6 py-3 font-bold text-on-surface transition hover:bg-surface-container"
                      >
                        No, conservarla
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <p className="mt-6 text-center text-sm text-on-surface-variant">
              ¿Dudas o una urgencia? Llámanos al{' '}
              <a href={CLINIC.phoneHref} className="font-bold text-primary">
                {CLINIC.phone}
              </a>{' '}
              (urgencias 24 horas) o escríbenos por{' '}
              <a
                href={CLINIC.whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="font-bold text-primary"
              >
                WhatsApp
              </a>
              .
            </p>
          </section>
        )}

        <footer className="pb-4 text-center text-xs text-on-surface-variant">
          <p>{CLINIC.address}</p>
        </footer>
      </div>
    </main>
  );
};

export default PublicAppointmentManagePage;
