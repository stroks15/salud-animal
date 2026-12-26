import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CLINIC } from '../../config/clinic';
import { PrevencionSugerida } from '../Common/PrevencionSugerida';
import {
  isPublicBookingEnabled,
  minBookingDate,
  maxBookingDate,
  validateBookingDate,
  validatePublicBookingInput,
  validatePublicEmergencyInput,
  hasFieldErrors,
  isSlotInPast,
  createIdempotencyKey,
  buildAppointmentManageUrl,
  formatFechaLarga,
  formatHora,
  estadoCitaLabel,
  fetchPublicAvailability,
  createPublicAppointment,
  registerPublicEmergency,
  mapPublicBookingError,
  type PublicSlot,
  type PublicBookingConfirmation,
  type PublicBookingFieldErrors,
} from '../../domain/services/publicBookingService';

/**
 * Página pública para agendar cita en la Clínica Veterinaria Salud Animal.
 *
 * - Confirmación automática: al enviar, la cita queda confirmada y se
 *   entrega folio + enlace privado /cita/<token> para gestionar.
 * - Consultas de 60 min, lunes a sábado 08:00–19:00 (último inicio
 *   18:00), hasta 30 días de anticipación.
 * - Urgencias: llamada inmediata siempre visible; el formulario de
 *   urgencia solo avisa a la clínica, no sustituye la llamada.
 * - Feature flag VITE_PUBLIC_BOOKING_ENABLED: si no es 'true', se
 *   muestra el aviso de no disponible y NO se llama ninguna RPC.
 *
 * Ruta sugerida al integrarla: /agendar (pública, sin inicio de sesión).
 */

const ESPECIES = ['Perro', 'Gato', 'Ave', 'Roedor', 'Reptil', 'Otro'];

const inputClass =
  'block w-full rounded-lg border border-outline-variant bg-surface-container-low px-3 py-3 text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';
const labelClass = 'block text-sm font-semibold text-on-surface mb-1.5';
const errorClass = 'mt-1.5 text-sm font-medium text-error';

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className={errorClass} role="alert">
      {message}
    </p>
  );
}

/** Campo trampa anti-bots: invisible para personas, tentador para bots. */
function HoneypotField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div aria-hidden="true" className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
      <label htmlFor={id}>Empresa (deja este campo vacío)</label>
      <input
        id={id}
        name="empresa"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function ClinicHeader() {
  return (
    <header className="text-center">
      <img
        src="/logo.svg"
        alt={CLINIC.name}
        className="mx-auto mb-3 h-16 w-16 rounded-xl bg-white object-contain shadow"
      />
      <h1 className="text-2xl font-bold text-on-surface">{CLINIC.name}</h1>
      <p className="mt-1 text-sm text-on-surface-variant">
        Agenda tu cita en línea · Confirmación inmediata
      </p>
      <p className="mt-1 text-sm text-on-surface-variant">
        Consultas de lunes a sábado de 08:00 a 19:00 · Urgencias las 24 horas
      </p>
    </header>
  );
}

function InicioCliente(){return <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-teal-700 to-teal-500 p-6 text-white shadow-xl"><p className="text-sm font-semibold">Cuidamos a tu mejor amigo</p><h2 className="mt-2 text-3xl font-black">Citas, vacunas y urgencias 24 horas</h2><p className="mt-2 text-teal-50">Agenda sincronizada con la clínica, carnet de prevención y atención cercana en Nezahualcóyotl.</p><div className="mt-5 grid grid-cols-2 gap-3">{[['📅','Agendar cita'],['💉','Vacunas'],['🐾','Mi mascota'],['🚨','Urgencias 24 h']].map(([i,l])=><div key={l} className="rounded-2xl bg-white/15 p-4 backdrop-blur"><span className="text-[28px]">{i}</span><p className="font-bold mt-1">{l}</p></div>)}</div></section>}
function UrgencyCallBanner() {
  return (
    <section
      aria-label="Urgencias"
      className="rounded-2xl border border-red-300 bg-red-100 p-4 text-center"
    >
      <p className="flex items-center justify-center gap-2 font-bold text-red-700">
        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
          emergency
        </span>
        ¿Es una urgencia? No esperes al formulario.
      </p>
      <p className="mt-1 text-sm text-red-700">
        Atendemos urgencias las 24 horas, todos los días. Llámanos ahora y ven en camino.
      </p>
      <a
        href={CLINIC.phoneHref}
        className="mt-3 inline-flex items-center gap-2 rounded-full bg-red-600 px-6 py-3 font-bold text-white shadow transition hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-2"
      >
        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
          call
        </span>
        Llamar ahora: {CLINIC.phone}
      </a>
    </section>
  );
}

export interface PublicBookingPageProps {
  /** Permite forzar el estado del feature flag (pruebas / vista previa). */
  enabled?: boolean;
}

export const PublicBookingPage: React.FC<PublicBookingPageProps> = ({ enabled }) => {
  const bookingEnabled = enabled ?? isPublicBookingEnabled();

  // Datos de la cita
  const [tutorNombre, setTutorNombre] = useState('');
  const [tutorTelefono, setTutorTelefono] = useState('');
  const [mascotaNombre, setMascotaNombre] = useState('');
  const [especie, setEspecie] = useState('Perro');
  const [raza, setRaza] = useState('');
  const [motivo, setMotivo] = useState('');
  const [fecha, setFecha] = useState('');
  const [hora, setHora] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [aceptaPrivacidad, setAceptaPrivacidad] = useState(false);
  const [errors, setErrors] = useState<PublicBookingFieldErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<PublicBookingConfirmation | null>(null);
  const [copied, setCopied] = useState(false);
  // La misma llave se reutiliza si el envío se reintenta sin editar el
  // formulario; al editar cualquier dato se genera una nueva.
  const idempotencyKeyRef = useRef<string | null>(null);
  const resetIdempotencyKey = () => {
    idempotencyKeyRef.current = null;
  };

  // Disponibilidad del día elegido
  const [slots, setSlots] = useState<PublicSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const fechaError = useMemo(
    () => (fecha ? validateBookingDate(fecha) : null),
    [fecha]
  );

  const loadSlots = useCallback(
    async (dia: string) => {
      if (!bookingEnabled) return;
      setSlotsLoading(true);
      setSlotsError('');
      try {
        const result = await fetchPublicAvailability(dia);
        setSlots(result);
      } catch (err) {
        setSlots([]);
        setSlotsError(mapPublicBookingError(err).message);
      } finally {
        setSlotsLoading(false);
      }
    },
    [bookingEnabled]
  );

  useEffect(() => {
    setHora('');
    setSlots([]);
    setSlotsError('');
    // Domingo, fecha pasada o fuera de horizonte: se explica sin llamar RPC.
    if (!bookingEnabled || !fecha || fechaError) return;
    let cancelled = false;
    setSlotsLoading(true);
    fetchPublicAvailability(fecha)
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
  }, [bookingEnabled, fecha, fechaError]);

  // Formulario de urgencia
  const [showEmergency, setShowEmergency] = useState(false);
  const [emergencia, setEmergencia] = useState({
    tutorNombre: '',
    tutorTelefono: '',
    mascotaNombre: '',
    descripcion: '',
    honeypot: '',
    aceptaPrivacidad: false,
  });
  const [emergencyErrors, setEmergencyErrors] = useState<PublicBookingFieldErrors>({});
  const [emergencyError, setEmergencyError] = useState('');
  const [emergencySending, setEmergencySending] = useState(false);
  const [emergencySent, setEmergencySent] = useState(false);

  if (!bookingEnabled) {
    return (
      <main className="min-h-screen bg-teal-50 px-4 py-10 font-sans">
        <div className="mx-auto w-full max-w-xl space-y-6">
          <ClinicHeader /><InicioCliente /><UrgencyCallBanner /><PrevencionSugerida />
          <section className="rounded-2xl bg-surface-container-lowest p-6 text-center shadow">
            <span
              className="material-symbols-outlined text-[40px] text-outline"
              aria-hidden="true"
            >
              event_busy
            </span>
            <h2 className="mt-2 text-lg font-bold text-on-surface">
              La agenda en línea no está disponible por ahora
            </h2>
            <p className="mt-2 text-sm text-on-surface-variant">
              Estamos ajustando el servicio de citas en línea. Mientras tanto, agenda tu
              consulta por teléfono o WhatsApp y con gusto te atendemos.
            </p>
            <div className="mt-5 flex flex-col justify-center gap-3 sm:flex-row">
              <a
                href={CLINIC.phoneHref}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-on-primary shadow transition hover:bg-secondary"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  call
                </span>
                Llamar: {CLINIC.phone}
              </a>
              <a
                href={CLINIC.whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-6 py-3 font-bold text-on-surface shadow transition hover:bg-surface-container"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  chat
                </span>
                Escribir por WhatsApp
              </a>
            </div>
            <p className="mt-4 text-xs text-on-surface-variant">{CLINIC.address}</p>
          </section>
        </div>
      </main>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    const input = {
      tutorNombre,
      tutorTelefono,
      mascotaNombre,
      especie,
      raza,
      motivo,
      fecha,
      hora,
      honeypot,
      aceptaPrivacidad,
    };
    const validation = validatePublicBookingInput(input);
    setErrors(validation);
    if (hasFieldErrors(validation)) {
      if (validation.formulario) setSubmitError(validation.formulario);
      return;
    }
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = createIdempotencyKey();
    }
    setIsSubmitting(true);
    try {
      const result = await createPublicAppointment(input, idempotencyKeyRef.current);
      setConfirmation(result);
      setCopied(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSubmitError(mapPublicBookingError(err).message);
      // Si el horario se ocupó, refresca la disponibilidad del día.
      if (fecha && !fechaError) void loadSlots(fecha);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmergencySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmergencyError('');
    const validation = validatePublicEmergencyInput(emergencia);
    setEmergencyErrors(validation);
    if (hasFieldErrors(validation)) {
      if (validation.formulario) setEmergencyError(validation.formulario);
      return;
    }
    setEmergencySending(true);
    try {
      await registerPublicEmergency(emergencia);
      setEmergencySent(true);
    } catch (err) {
      setEmergencyError(mapPublicBookingError(err).message);
    } finally {
      setEmergencySending(false);
    }
  };

  const manageUrl = confirmation?.token
    ? buildAppointmentManageUrl(confirmation.token, window.location.origin)
    : '';

  const copyManageUrl = async () => {
    try {
      await navigator.clipboard.writeText(manageUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const startOver = () => {
    setConfirmation(null);
    setFecha('');
    setHora('');
    setMotivo('');
    setErrors({});
    setSubmitError('');
    resetIdempotencyKey();
  };

  return (
    <main className="min-h-screen bg-teal-50 px-4 py-8 font-sans">
      <div className="mx-auto w-full max-w-xl space-y-6">
        <ClinicHeader /><InicioCliente /><UrgencyCallBanner />

        {confirmation ? (
          <section
            aria-label="Cita confirmada"
            className="rounded-2xl bg-surface-container-lowest p-6 shadow"
          >
            <div className="text-center">
              <span
                className="material-symbols-outlined text-[48px] text-green-600"
                aria-hidden="true"
              >
                check_circle
              </span>
              <h2 className="mt-2 text-xl font-bold text-on-surface">
                ¡Tu cita quedó {estadoCitaLabel(confirmation.estado).toLowerCase()}!
              </h2>
              <p className="mt-1 text-sm text-on-surface-variant">
                {mascotaNombre ? `${mascotaNombre} tiene cita el ` : 'Tu cita es el '}
                <strong className="text-on-surface">
                  {formatFechaLarga(confirmation.fecha)} a las {formatHora(confirmation.hora)}
                </strong>
                .
              </p>
              {confirmation.folio && (
                <p className="mt-2 text-sm text-on-surface-variant">
                  Folio: <strong className="text-on-surface">{confirmation.folio}</strong>
                </p>
              )}
              <p className="mt-2 text-sm text-on-surface-variant">
                Llega 10 minutos antes. Puedes cancelar o reagendar en línea hasta 2 horas
                antes de tu cita.
              </p>
            </div>

            {manageUrl ? (
            <div className="mt-5 rounded-xl bg-surface-container p-4">
              <p className="text-sm font-semibold text-on-surface">
                Guarda tu enlace privado para ver, cancelar o reagendar tu cita:
              </p>
              <p className="mt-2 break-all text-sm font-medium text-primary">{manageUrl}</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={copyManageUrl}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 font-bold text-on-primary transition hover:bg-secondary"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    content_copy
                  </span>
                  {copied ? '¡Enlace copiado!' : 'Copiar enlace'}
                </button>
                <a
                  href={confirmation.managePath}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-5 py-2.5 font-bold text-on-surface transition hover:bg-surface-container"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    event_note
                  </span>
                  Ver mi cita
                </a>
              </div>
              <p className="mt-3 text-xs text-on-surface-variant">
                No compartas este enlace: es personal. Para abrirlo te pediremos tu teléfono.
              </p>
            </div>
            ) : (
              <p className="mt-5 rounded-xl bg-surface-container p-4 text-sm text-on-surface-variant">
                Tu cita ya estaba registrada con ese folio. Si necesitas cambiarla,
                llámanos y te ayudamos con tu folio y teléfono.
              </p>
            )}

            <div className="mt-5 flex flex-col justify-center gap-3 sm:flex-row">
              <a
                href={CLINIC.phoneHref}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-outline-variant px-5 py-2.5 font-bold text-on-surface transition hover:bg-surface-container"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  call
                </span>
                Llamar a la clínica
              </a>
              <button
                type="button"
                onClick={startOver}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-outline-variant px-5 py-2.5 font-bold text-on-surface transition hover:bg-surface-container"
              >
                Agendar otra cita
              </button>
            </div>
            <p className="mt-4 text-center text-xs text-on-surface-variant">{CLINIC.address}</p>
          </section>
        ) : (
          <section
            aria-label="Agendar cita"
            className="relative rounded-2xl bg-surface-container-lowest p-6 shadow"
          >
            <h2 className="text-lg font-bold text-on-surface">Agendar una consulta</h2>
            <p className="mt-1 text-sm text-on-surface-variant">
              La consulta dura 60 minutos y tu cita se confirma al momento. Puedes agendar
              hasta con 30 días de anticipación.
            </p>

            {submitError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-700"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  error
                </span>
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="relative mt-5 space-y-5">
              <HoneypotField
                id="empresa-cita"
                value={honeypot}
                onChange={(value) => {
                  setHoneypot(value);
                }}
              />

              <div>
                <label htmlFor="tutor-nombre" className={labelClass}>
                  Tu nombre
                </label>
                <input
                  id="tutor-nombre"
                  type="text"
                  autoComplete="name"
                  placeholder="Ej. María López"
                  value={tutorNombre}
                  onChange={(e) => {
                    setTutorNombre(e.target.value);
                    resetIdempotencyKey();
                  }}
                  aria-invalid={Boolean(errors.tutorNombre)}
                  aria-describedby={errors.tutorNombre ? 'error-tutor-nombre' : undefined}
                  className={inputClass}
                />
                <FieldError id="error-tutor-nombre" message={errors.tutorNombre} />
              </div>

              <div>
                <label htmlFor="tutor-telefono" className={labelClass}>
                  Tu teléfono (10 dígitos)
                </label>
                <input
                  id="tutor-telefono"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="Ej. 55 1234 5678"
                  value={tutorTelefono}
                  onChange={(e) => {
                    setTutorTelefono(e.target.value);
                    resetIdempotencyKey();
                  }}
                  aria-invalid={Boolean(errors.tutorTelefono)}
                  aria-describedby={
                    errors.tutorTelefono ? 'error-tutor-telefono' : 'ayuda-tutor-telefono'
                  }
                  className={inputClass}
                />
                <p id="ayuda-tutor-telefono" className="mt-1.5 text-xs text-on-surface-variant">
                  Lo usaremos solo para tu cita y para que puedas consultarla o cambiarla.
                </p>
                <FieldError id="error-tutor-telefono" message={errors.tutorTelefono} />
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="mascota-nombre" className={labelClass}>
                    Nombre de tu mascota
                  </label>
                  <input
                    id="mascota-nombre"
                    type="text"
                    placeholder="Ej. Rocky"
                    value={mascotaNombre}
                    onChange={(e) => {
                      setMascotaNombre(e.target.value);
                      resetIdempotencyKey();
                    }}
                    aria-invalid={Boolean(errors.mascotaNombre)}
                    aria-describedby={errors.mascotaNombre ? 'error-mascota' : undefined}
                    className={inputClass}
                  />
                  <FieldError id="error-mascota" message={errors.mascotaNombre} />
                </div>
                <div>
                  <label htmlFor="mascota-especie" className={labelClass}>
                    Especie
                  </label>
                  <select
                    id="mascota-especie"
                    value={especie}
                    onChange={(e) => {
                      setEspecie(e.target.value);
                      resetIdempotencyKey();
                    }}
                    className={inputClass}
                  >
                    {ESPECIES.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <FieldError id="error-especie" message={errors.especie} />
                </div>
              </div>

              <div>
                <label htmlFor="mascota-raza" className={labelClass}>
                  Raza <span className="font-normal text-on-surface-variant">(opcional)</span>
                </label>
                <input
                  id="mascota-raza"
                  type="text"
                  placeholder="Ej. Pug, mestizo, siamés…"
                  value={raza}
                  onChange={(e) => {
                    setRaza(e.target.value);
                    resetIdempotencyKey();
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="motivo" className={labelClass}>
                  Motivo de la consulta
                </label>
                <textarea
                  id="motivo"
                  rows={3}
                  placeholder="Ej. Vacuna anual y revisión general"
                  value={motivo}
                  onChange={(e) => {
                    setMotivo(e.target.value);
                    resetIdempotencyKey();
                  }}
                  aria-invalid={Boolean(errors.motivo)}
                  aria-describedby={errors.motivo ? 'error-motivo' : undefined}
                  className={inputClass}
                />
                <FieldError id="error-motivo" message={errors.motivo} />
              </div>

              <div>
                <label htmlFor="fecha" className={labelClass}>
                  Día de la cita
                </label>
                <input
                  id="fecha"
                  type="date"
                  min={minBookingDate()}
                  max={maxBookingDate()}
                  value={fecha}
                  onChange={(e) => {
                    setFecha(e.target.value);
                    resetIdempotencyKey();
                  }}
                  aria-invalid={Boolean(errors.fecha || fechaError)}
                  aria-describedby={
                    errors.fecha || fechaError ? 'error-fecha' : 'ayuda-fecha'
                  }
                  className={inputClass}
                />
                <p id="ayuda-fecha" className="mt-1.5 text-xs text-on-surface-variant">
                  De lunes a sábado. Los domingos solo atendemos urgencias por teléfono.
                </p>
                <FieldError id="error-fecha" message={errors.fecha || fechaError || undefined} />
              </div>

              {fecha && !fechaError && (
                <fieldset>
                  <legend className={labelClass}>
                    Horario disponible · {formatFechaLarga(fecha)}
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
                    <div className="rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-700">
                      <p role="alert">{slotsError}</p>
                      <button
                        type="button"
                        onClick={() => void loadSlots(fecha)}
                        className="mt-2 font-bold underline"
                      >
                        Intentar de nuevo
                      </button>
                    </div>
                  ) : slots.length === 0 ? (
                    <p className="text-sm text-on-surface-variant">
                      No hay horarios para este día. Prueba con otro día o llámanos al{' '}
                      {CLINIC.phone}.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {slots.map((slot) => {
                          const past = isSlotInPast(fecha, slot.hora);
                          const disabled = !slot.disponible || past;
                          const selected = hora === slot.hora;
                          return (
                            <button
                              key={slot.hora}
                              type="button"
                              disabled={disabled}
                              aria-pressed={selected}
                              aria-label={`${formatHora(slot.hora)}${disabled ? ', no disponible' : ''}`}
                              onClick={() => {
                                setHora(slot.hora);
                                resetIdempotencyKey();
                              }}
                              className={
                                selected
                                  ? 'rounded-lg bg-primary px-2 py-2.5 text-sm font-bold text-on-primary shadow'
                                  : disabled
                                    ? 'cursor-not-allowed rounded-lg bg-surface-container px-2 py-2.5 text-sm font-medium text-outline line-through'
                                    : 'rounded-lg border border-outline-variant bg-surface-container-lowest px-2 py-2.5 text-sm font-semibold text-on-surface transition hover:border-primary hover:text-primary'
                              }
                            >
                              {formatHora(slot.hora)}
                            </button>
                          );
                        })}
                      </div>
                      {slots.every((slot) => !slot.disponible || isSlotInPast(fecha, slot.hora)) && (
                        <p className="mt-2 text-sm text-on-surface-variant">
                          Todos los horarios de este día están ocupados. Elige otro día, por
                          favor.
                        </p>
                      )}
                    </>
                  )}
                  <FieldError id="error-hora" message={errors.hora} />
                </fieldset>
              )}

              <div>
                <label className="flex cursor-pointer items-start gap-3 text-sm text-on-surface">
                  <input
                    type="checkbox"
                    checked={aceptaPrivacidad}
                    onChange={(e) => setAceptaPrivacidad(e.target.checked)}
                    aria-invalid={Boolean(errors.aceptaPrivacidad)}
                    aria-describedby={
                      errors.aceptaPrivacidad ? 'error-privacidad' : undefined
                    }
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[#2563EB]"
                  />
                  <span>
                    Acepto que {CLINIC.name} use mi nombre y teléfono solo para gestionar
                    esta cita y contactarme sobre la salud de mi mascota. No compartiremos
                    tus datos con terceros.
                  </span>
                </label>
                <FieldError id="error-privacidad" message={errors.aceptaPrivacidad} />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 font-bold text-on-primary shadow transition hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  event_available
                </span>
                {isSubmitting ? 'Confirmando tu cita…' : 'Confirmar mi cita'}
              </button>
              <p className="text-center text-xs text-on-surface-variant">
                Sin registro y sin costo por agendar. Recibirás un enlace privado para
                cancelar o reagendar hasta 2 horas antes.
              </p>
            </form>
          </section>
        )}

        <section
          aria-label="Avisar una urgencia"
          className="relative rounded-2xl bg-surface-container-lowest p-6 shadow"
        >
          <h2 className="flex items-center gap-2 text-lg font-bold text-on-surface">
            <span className="material-symbols-outlined text-[22px] text-red-600" aria-hidden="true">
              emergency
            </span>
            Avisar una urgencia
          </h2>
          <p className="mt-1 text-sm text-on-surface-variant">
            Lo más rápido siempre es llamar. Si además quieres avisarnos por aquí, déjanos
            tus datos y el equipo de la clínica verá tu alerta de inmediato.
          </p>
          <a
            href={CLINIC.phoneHref}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-red-600 px-6 py-3.5 font-bold text-white shadow transition hover:bg-red-700"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              call
            </span>
            Llamar ahora: {CLINIC.phone}
          </a>

          {!showEmergency && !emergencySent && (
            <button
              type="button"
              onClick={() => setShowEmergency(true)}
              className="mt-3 w-full rounded-full border border-outline-variant px-6 py-3 font-bold text-on-surface transition hover:bg-surface-container"
            >
              También quiero dejar un aviso escrito
            </button>
          )}

          {emergencySent ? (
            <div
              role="status"
              className="mt-4 rounded-lg border border-green-300 bg-green-100 px-4 py-3 text-sm font-semibold text-green-700"
            >
              Ya avisamos al equipo de la clínica. Por favor, llámanos ahora al {CLINIC.phone}{' '}
              y ven en camino: en una urgencia cada minuto cuenta.
            </div>
          ) : (
            showEmergency && (
              <form onSubmit={handleEmergencySubmit} noValidate className="relative mt-5 space-y-5">
                <HoneypotField
                  id="empresa-urgencia"
                  value={emergencia.honeypot}
                  onChange={(value) => setEmergencia((prev) => ({ ...prev, honeypot: value }))}
                />
                {emergencyError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-700"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      error
                    </span>
                    <span>{emergencyError}</span>
                  </div>
                )}
                <div>
                  <label htmlFor="urgencia-nombre" className={labelClass}>
                    Tu nombre
                  </label>
                  <input
                    id="urgencia-nombre"
                    type="text"
                    autoComplete="name"
                    value={emergencia.tutorNombre}
                    onChange={(e) =>
                      setEmergencia((prev) => ({ ...prev, tutorNombre: e.target.value }))
                    }
                    className={inputClass}
                  />
                  <FieldError id="error-urgencia-nombre" message={emergencyErrors.tutorNombre} />
                </div>
                <div>
                  <label htmlFor="urgencia-telefono" className={labelClass}>
                    Tu teléfono (10 dígitos)
                  </label>
                  <input
                    id="urgencia-telefono"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="Ej. 55 1234 5678"
                    value={emergencia.tutorTelefono}
                    onChange={(e) =>
                      setEmergencia((prev) => ({ ...prev, tutorTelefono: e.target.value }))
                    }
                    className={inputClass}
                  />
                  <FieldError
                    id="error-urgencia-telefono"
                    message={emergencyErrors.tutorTelefono}
                  />
                </div>
                <div>
                  <label htmlFor="urgencia-mascota" className={labelClass}>
                    Nombre de tu mascota
                  </label>
                  <input
                    id="urgencia-mascota"
                    type="text"
                    value={emergencia.mascotaNombre}
                    onChange={(e) =>
                      setEmergencia((prev) => ({ ...prev, mascotaNombre: e.target.value }))
                    }
                    className={inputClass}
                  />
                  <FieldError
                    id="error-urgencia-mascota"
                    message={emergencyErrors.mascotaNombre}
                  />
                </div>
                <div>
                  <label htmlFor="urgencia-descripcion" className={labelClass}>
                    ¿Qué le pasa?
                  </label>
                  <textarea
                    id="urgencia-descripcion"
                    rows={3}
                    placeholder="Ej. Vomita desde hace una hora y está muy decaído"
                    value={emergencia.descripcion}
                    onChange={(e) =>
                      setEmergencia((prev) => ({ ...prev, descripcion: e.target.value }))
                    }
                    className={inputClass}
                  />
                  <FieldError
                    id="error-urgencia-descripcion"
                    message={emergencyErrors.descripcion}
                  />
                </div>
                <div>
                  <label className="flex cursor-pointer items-start gap-3 text-sm text-on-surface">
                    <input
                      type="checkbox"
                      checked={emergencia.aceptaPrivacidad}
                      onChange={(e) =>
                        setEmergencia((prev) => ({
                          ...prev,
                          aceptaPrivacidad: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-5 w-5 shrink-0 accent-[#2563EB]"
                    />
                    <span>
                      Acepto que {CLINIC.name} use mi nombre y teléfono solo para atender
                      esta urgencia.
                    </span>
                  </label>
                  <FieldError
                    id="error-urgencia-privacidad"
                    message={emergencyErrors.aceptaPrivacidad}
                  />
                </div>
                <button
                  type="submit"
                  disabled={emergencySending}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-red-300 bg-red-100 px-6 py-3 font-bold text-red-700 transition hover:bg-red-200 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    send
                  </span>
                  {emergencySending ? 'Enviando aviso…' : 'Enviar aviso a la clínica'}
                </button>
              </form>
            )
          )}
        </section>

        <footer className="pb-4 text-center text-xs text-on-surface-variant">
          <p>{CLINIC.address}</p>
          <p className="mt-1">
            <a href={CLINIC.phoneHref} className="font-semibold text-primary">
              {CLINIC.phone}
            </a>{' '}
            ·{' '}
            <a
              href={CLINIC.whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-primary"
            >
              WhatsApp
            </a>{' '}
            · {CLINIC.hours}
          </p>
        </footer>
      <PrevencionSugerida />
      </div>
    </main>
  );
};

export default PublicBookingPage;
