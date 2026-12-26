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


function Icono({nombre,clase='text-[22px]'}:{nombre:string;clase?:string}){const iconos:Record<string,string>={call:'☎',home:'⌂',calendar_month:'📅',pets:'🐾',chat:'💬',arrow_forward:'→',stethoscope:'🩺',emergency:'✚',vaccines:'💉',medication:'💊',favorite:'♥',content_cut:'✂',schedule:'◷',location_on:'📍'};return <span className={`inline-grid place-items-center leading-none ${clase}`} aria-hidden="true">{iconos[nombre]||'•'}</span>}
function ClinicHeader({ruta}:{ruta:string}) {
 const nav=[['/inicio','home','Inicio'],['/agendar','calendar_month','Agendar'],['/mi-mascota','pets','Mi mascota']] as const;
 return <>
  <header className="sticky top-0 z-30 -mx-4 border-b border-teal-100 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
   <div className="mx-auto flex max-w-xl items-center gap-3">
    <img src="/logo.svg" alt="" className="h-12 w-12 rounded-2xl bg-teal-600 object-contain p-1 shadow"/>
    <div className="min-w-0 flex-1"><p className="truncate text-[17px] font-black leading-tight text-slate-900">Clínica Veterinaria <span className="text-teal-700">Salud Animal</span></p><p className="text-xs font-medium text-slate-500">Cuidado integral para tu mascota · Urgencias 24 h</p></div>
    <a href={CLINIC.phoneHref} aria-label={`Llamar al ${CLINIC.phone}`} className="grid h-11 w-11 place-items-center rounded-full border border-teal-100 bg-teal-50 text-teal-700"><Icono nombre="call"/></a>
   </div>
  </header>
  <nav aria-label="Página del cliente" className="fixed inset-x-0 bottom-0 z-30 border-t border-teal-100 bg-white/95 px-4 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(15,118,110,.12)] backdrop-blur">
   <div className="mx-auto grid max-w-xl grid-cols-4">
    {nav.map(([href,icono,label])=><a key={href} href={href} aria-current={ruta===href?'page':undefined} className={`flex min-h-[64px] flex-col items-center justify-center gap-0.5 text-xs font-bold ${ruta===href?'text-teal-700':'text-slate-500'}`}><span className={`rounded-full px-4 py-1 ${ruta===href?'bg-teal-100':''}`}><Icono nombre={icono}/></span>{label}</a>)}
    <a href={CLINIC.whatsappUrl} target="_blank" rel="noreferrer" className="flex min-h-[64px] flex-col items-center justify-center gap-0.5 text-xs font-bold text-slate-500"><span className="rounded-full px-4 py-1"><Icono nombre="chat"/></span>WhatsApp</a>
   </div>
  </nav>
 </>;
}
function InicioCliente(){
 const tarjetas=[
  {href:'/agendar',icono:'calendar_month',titulo:'Agendar cita',texto:'Reserva en minutos',accion:'Agendar ahora',clase:'from-teal-100 to-cyan-50 text-teal-800',iconoClase:'bg-teal-600'},
  {href:'#servicios',icono:'stethoscope',titulo:'Servicios',texto:'Vacunas, cirugía y más',accion:'Ver servicios',clase:'from-emerald-100 to-teal-50 text-emerald-900',iconoClase:'bg-emerald-600'},
  {href:'/mi-mascota',icono:'pets',titulo:'Mi mascota',texto:'Historial y cuidados',accion:'Ingresar',clase:'from-orange-100 to-amber-50 text-orange-950',iconoClase:'bg-orange-500'},
 ] as const;
 return <div className="space-y-5">
  <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-teal-100 via-cyan-50 to-white p-6 shadow-xl shadow-teal-900/10">
   <div aria-hidden="true" className="absolute -right-10 -top-12 h-48 w-48 rounded-full bg-teal-300/30"/><div aria-hidden="true" className="absolute -bottom-16 right-16 text-[150px] leading-none text-teal-600/10">🐾</div>
   <div className="relative max-w-[78%]"><p className="inline-flex rounded-full bg-white/80 px-3 py-1 text-[11px] font-black tracking-wide text-teal-800">🐾 ATENCIÓN CON AMOR</p>
   <h1 className="mt-4 text-4xl font-black leading-[1.02] text-slate-900">Cuidamos a tu <span className="text-teal-700">mejor amigo</span></h1>
   <p className="mt-3 text-[15px] leading-relaxed text-slate-600">Atención médica, prevención y bienestar en un solo lugar.</p>
   <a href="/agendar" className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-full bg-teal-700 px-5 font-black text-white shadow-lg shadow-teal-700/25">Agendar cita <Icono nombre="arrow_forward" clase="text-[19px]"/></a></div>
   <div aria-hidden="true" className="absolute bottom-5 right-4 text-[76px] leading-none drop-shadow-xl">🐶</div><div aria-hidden="true" className="absolute bottom-4 right-24 text-[48px] leading-none drop-shadow-xl">🐱</div>
  </section>
  <section className="grid grid-cols-2 gap-3" aria-label="Accesos principales">
   {tarjetas.map(t=><a key={t.titulo} href={t.href} className={`rounded-[1.6rem] bg-gradient-to-br ${t.clase} p-4 shadow-sm`}><span className={`grid h-12 w-12 place-items-center rounded-2xl ${t.iconoClase} text-white shadow`}><Icono nombre={t.icono} clase="text-[27px]"/></span><h2 className="mt-3 text-lg font-black">{t.titulo}</h2><p className="text-sm opacity-75">{t.texto}</p><span className="mt-3 inline-flex items-center gap-1 rounded-full bg-white/70 px-3 py-1.5 text-xs font-black">{t.accion} <Icono nombre="arrow_forward" clase="text-[15px]"/></span></a>)}
   <a href={CLINIC.phoneHref} className="rounded-[1.6rem] bg-gradient-to-br from-red-500 to-rose-600 p-4 text-white shadow-lg shadow-red-600/25"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/20"><Icono nombre="emergency" clase="text-[27px]"/></span><h2 className="mt-3 text-lg font-black">Urgencias 24 h</h2><p className="text-sm text-red-50">Atención inmediata</p><span className="mt-3 inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-black text-red-700"><Icono nombre="call" clase="text-[15px]"/> Llamar ahora</span></a>
  </section>
  <section id="servicios" className="scroll-mt-24 rounded-[1.6rem] bg-white p-5 shadow-sm">
   <div className="flex items-center justify-between"><h2 className="text-lg font-black text-slate-900">Servicios destacados</h2><a href="/agendar" className="text-sm font-black text-teal-700">Agendar</a></div>
   <div className="mt-4 grid grid-cols-4 gap-2 text-center">{[['vaccines','Vacunación','bg-teal-100 text-teal-700'],['medication','Desparasitación','bg-violet-100 text-violet-700'],['favorite','Esterilización','bg-rose-100 text-rose-700'],['content_cut','Peluquería y baño','bg-sky-100 text-sky-700']].map(([icono,label,clase])=><div key={label}><span className={`mx-auto grid h-14 w-14 place-items-center rounded-full ${clase}`}><Icono nombre={icono} clase="text-[28px]"/></span><p className="mt-2 text-[11px] font-bold leading-tight text-slate-700">{label}</p></div>)}</div>
   <div className="mt-5 grid gap-3 rounded-2xl bg-teal-50 p-4 text-sm text-slate-700 sm:grid-cols-2">
    <p className="flex gap-2"><Icono nombre="schedule" clase="text-[20px] text-teal-700"/><span><b className="block text-slate-900">Horario de atención</b>Consultas lun. a sáb. 8:00 a. m.–7:00 p. m.<br/>Urgencias las 24 horas</span></p>
    <p className="flex gap-2"><Icono nombre="location_on" clase="text-[20px] text-teal-700"/><span><b className="block text-slate-900">Visítanos</b>José Bernardo Couto 226<br/>Nezahualcóyotl</span></p>
   </div>
   <div className="mt-4 grid grid-cols-2 gap-3"><a href={CLINIC.phoneHref} className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-teal-200 font-black text-teal-800"><Icono nombre="call"/> {CLINIC.phone}</a><a href={CLINIC.whatsappUrl} target="_blank" rel="noreferrer" className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-green-600 font-black text-white"><Icono nombre="chat"/> WhatsApp</a></div>
  </section>
 </div>;
}
function EncabezadoRuta({ruta}:{ruta:string}){
 if(ruta==='/inicio')return <InicioCliente/>;
 if(ruta==='/mi-mascota')return <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-teal-700 to-teal-500 p-6 text-white shadow-xl"><p className="text-sm font-bold text-teal-100">Portal del cliente</p><h1 className="mt-2 text-3xl font-black">Mi mascota</h1><p className="mt-2 text-teal-50">Carnet sanitario, próximas fechas sugeridas y prevención personalizada por especie, edad y raza.</p><p className="mt-4 rounded-2xl bg-white/15 p-3 text-sm">Acceso web sin instalar app y sin activar ubicación.</p></section>;
 return <section className="rounded-[2rem] bg-white p-5 shadow-sm"><p className="text-xs font-black tracking-wide text-teal-700">AGENDAR CITA · PASO A PASO</p><h1 className="mt-2 text-3xl font-black text-slate-900">Elige fecha y hora</h1><p className="mt-2 flex items-center gap-2 text-sm font-semibold text-teal-800"><span className="h-2.5 w-2.5 rounded-full bg-green-500"/> Horarios sincronizados con la clínica</p><div className="mt-4 grid grid-cols-3 gap-2 text-center text-[11px] font-black text-slate-500"><span className="rounded-full bg-teal-700 px-2 py-2 text-white">1 · Mascota</span><span className="rounded-full bg-teal-100 px-2 py-2 text-teal-800">2 · Horario</span><span className="rounded-full bg-slate-100 px-2 py-2">3 · Confirmación</span></div></section>;
}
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
  enabled?: boolean;
  ruta?: string;
}

export const PublicBookingPage: React.FC<PublicBookingPageProps> = ({ enabled, ruta = '/agendar' }) => {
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
      <main className="min-h-screen bg-[#f2fbf9] px-4 pb-28 pt-0 font-sans">
        <div className="mx-auto w-full max-w-xl space-y-5">
          <ClinicHeader ruta={ruta} /><EncabezadoRuta ruta={ruta} />{ruta !== '/inicio' && <UrgencyCallBanner />}{ruta !== '/agendar' && <PrevencionSugerida />}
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
    <main className="min-h-screen bg-[#f2fbf9] px-4 pb-28 pt-0 font-sans">
      <div className="mx-auto w-full max-w-xl space-y-5">
        <ClinicHeader ruta={ruta} /><EncabezadoRuta ruta={ruta} />{ruta !== '/inicio' && <UrgencyCallBanner />}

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
      {ruta !== '/agendar' && <PrevencionSugerida />}
      </div>
    </main>
  );
};

export default PublicBookingPage;
