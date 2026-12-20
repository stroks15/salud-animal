// ============================================================================
// Ajustes centralizados de la Clínica Veterinaria Salud Animal
// (SOLO Administrador / maestro).
//
// Una sola pantalla para los valores que antes vivían fijos y duplicados:
// datos de la clínica, horario y duración de cita, ventana de
// recordatorios, plantillas rápidas de WhatsApp y umbrales antifraude
// provisionales. La fuente única es src/config/ajustesClinica.ts.
//
// PERSISTENCIA HONESTA: todavía no hay tabla de ajustes en la base. Al
// guardar, el borrador queda SOLO en este dispositivo (localStorage
// versionado, ver ajustesService) y la pantalla lo dice así. Las
// plantillas guardadas aquí ya se usan en el chat de WhatsApp de este
// dispositivo; horario, recordatorios y antifraude quedan en la fuente
// única con su punto de extensión listo, y se aplicarán en toda la app
// cuando esta vista se conecte desde App y se aplique la migración
// propuesta docs/migracion-0009-ajustes-clinica.sql (SIN APLICAR).
//
// INTEGRACIÓN (coordinador): se puede montar sin props
// (<AjustesView />: lee la sesión guardada, igual que Conceptos y
// precios) o pasar la sesión de App por props. Ver AjustesViewProps.
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  Clock,
  Lock,
  MessageCircle,
  Plus,
  RotateCcw,
  Save,
  Settings,
  ShieldAlert,
  Trash2
} from 'lucide-react';
import { loadSavedUserSession } from '../../domain/services/authService';
import { obtenerEstadoWhatsApp } from '../../domain/services/whatsappEstadoService';
import { avisar } from '../../domain/services/avisos';
import {
  borrarBorradorLocalAjustes,
  cargarAjustesClinica,
  guardarBorradorLocalAjustes,
  puedeEditarAjustes,
  type ResultadoGuardarAjustes
} from '../../domain/services/ajustesService';
import {
  clonarAjustes,
  etiquetaDiaCorta,
  formatearTelefonoMx,
  textoHorarioConsulta,
  validarAjustesClinica,
  type AjustesClinica,
  type DiaSemana
} from '../../config/ajustesClinica';

export interface AjustesViewProps {
  /** Rol visible de la sesión de App. Si se omite, se lee la sesión guardada. */
  rol?: string | null;
  /** Usuario de la sesión (para reconocer al maestro y firmar el borrador). */
  username?: string | null;
  /** Correo de la sesión, si App lo tiene a la mano. */
  email?: string | null;
  /** Rol real de app_metadata: maestro | admin | veterinario | recepcion. */
  appRole?: string | null;
  /** true si la sesión es la del maestro (Dexterh4ck). */
  esMaestro?: boolean;
  /**
   * Ajustes ya cargados por App (p. ej. mañana desde la base). Si se
   * omite, la vista carga el borrador local o los valores por defecto.
   */
  ajustesIniciales?: AjustesClinica;
  /** Se llama tras guardar el borrador local, con los ajustes guardados. */
  onAjustesGuardados?: (ajustes: AjustesClinica, resultado: ResultadoGuardarAjustes) => void;
  /** Se llama tras borrar el borrador local y volver a los valores por defecto. */
  onRestablecer?: () => void;
}

const inputClase =
  'w-full min-h-[48px] rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20';
const inputErrorClase =
  'w-full min-h-[48px] rounded-xl border border-red-500 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-500/20';
const etiquetaClase = 'block text-sm font-semibold text-slate-700 mb-1.5';
const ayudaClase = 'text-sm text-slate-500 mt-1.5';
const errorClase = 'text-sm font-medium text-red-700 mt-1.5';

const DIAS_ORDEN: DiaSemana[] = [1, 2, 3, 4, 5, 6, 0]; // Lun … Dom

function Seccion({
  titulo,
  descripcion,
  icono,
  children
}: {
  titulo: string;
  descripcion: string;
  icono: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-white rounded-2xl p-4 sm:p-5 shadow-sm border border-slate-200">
      <div className="flex items-start gap-3 mb-4">
        <span className="text-[#2563EB] mt-0.5 shrink-0" aria-hidden="true">
          {icono}
        </span>
        <div>
          <h2 className="text-lg font-semibold text-slate-900 leading-tight">{titulo}</h2>
          <p className="text-sm text-slate-600 mt-0.5">{descripcion}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Campo({
  etiqueta,
  error,
  ayuda,
  children
}: {
  etiqueta: string;
  error?: string;
  ayuda?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className={etiquetaClase}>{etiqueta}</span>
      {children}
      {error ? (
        <p className={errorClase} role="alert">
          {error}
        </p>
      ) : ayuda ? (
        <p className={ayudaClase}>{ayuda}</p>
      ) : null}
    </div>
  );
}

export const AjustesView: React.FC<AjustesViewProps> = (props) => {
  const sesionGuardada = useMemo(() => loadSavedUserSession(), []);
  const identidad = {
    rol: props.rol ?? sesionGuardada?.role ?? null,
    username: props.username ?? sesionGuardada?.username ?? null,
    email: props.email ?? sesionGuardada?.email ?? null,
    appRole: props.appRole ?? sesionGuardada?.appRole ?? null,
    isMaster: props.esMaestro ?? sesionGuardada?.isMaster ?? false
  };
  const puedeEditar = puedeEditarAjustes(identidad);
  const guardadoPor = identidad.username || identidad.email || undefined;

  const cargaInicial = useMemo(
    () =>
      props.ajustesIniciales
        ? { ajustes: clonarAjustes(props.ajustesIniciales), origen: 'externo' as const }
        : cargarAjustesClinica(),
    // Solo la carga inicial: si App pasa otros ajustes, se remonta la vista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [formulario, setFormulario] = useState<AjustesClinica>(() =>
    clonarAjustes(cargaInicial.ajustes)
  );
  const [guardado, setGuardado] = useState<AjustesClinica>(() =>
    clonarAjustes(cargaInicial.ajustes)
  );
  const [origen, setOrigen] = useState<string>(cargaInicial.origen);
  const [guardadoEn, setGuardadoEn] = useState<string | undefined>(
    'guardadoEn' in cargaInicial ? cargaInicial.guardadoEn : undefined
  );
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [confirmandoRestablecer, setConfirmandoRestablecer] = useState(false);

  // Si el borrador local existía pero no se pudo leer, se avisa con un
  // error que no se autodescarta (se muestran los valores por defecto).
  useEffect(() => {
    if ('error' in cargaInicial && cargaInicial.error) {
      avisar.error(cargaInicial.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hayCambios = JSON.stringify(formulario) !== JSON.stringify(guardado);

  const actualizar = (cambio: Partial<AjustesClinica>) => {
    setFormulario((prev) => ({ ...prev, ...cambio }));
    setConfirmandoRestablecer(false);
  };

  const numeroDesdeInput = (valor: string): number => {
    const limpio = valor.replace(/,/g, '').trim();
    return limpio === '' ? NaN : Number(limpio);
  };

  const valorNumero = (valor: number): string =>
    typeof valor === 'number' && isFinite(valor) ? String(valor) : '';

  const guardar = () => {
    const validacion = validarAjustesClinica(formulario);
    if (!validacion.valido) {
      setErrores(validacion.errores);
      avisar.error(
        'No se guardaron los ajustes: revisa los campos marcados en rojo y vuelve a intentarlo.'
      );
      return;
    }
    const resultado = guardarBorradorLocalAjustes(formulario, guardadoPor);
    if (!resultado.ok) {
      if (resultado.errores) setErrores(resultado.errores);
      avisar.error(resultado.mensaje);
      return;
    }
    setErrores({});
    setGuardado(clonarAjustes(formulario));
    setOrigen('borrador-local');
    setGuardadoEn(resultado.guardadoEn);
    avisar.exito(resultado.mensaje);
    props.onAjustesGuardados?.(clonarAjustes(formulario), resultado);
  };

  const descartarCambios = () => {
    setFormulario(clonarAjustes(guardado));
    setErrores({});
    setConfirmandoRestablecer(false);
    avisar.info('Cambios descartados: se muestra lo último guardado en este dispositivo.');
  };

  const restablecer = () => {
    if (!confirmandoRestablecer) {
      setConfirmandoRestablecer(true);
      return;
    }
    const resultado = borrarBorradorLocalAjustes();
    setConfirmandoRestablecer(false);
    if (!resultado.ok) {
      avisar.error(resultado.mensaje);
      return;
    }
    setFormulario(clonarAjustes(resultado.ajustes));
    setGuardado(clonarAjustes(resultado.ajustes));
    setOrigen('por-defecto');
    setGuardadoEn(undefined);
    setErrores({});
    avisar.exito(resultado.mensaje);
    props.onRestablecer?.();
  };

  if (!puedeEditar) {
    return (
      <div className="flex flex-col w-full flex-1 gap-4 text-slate-800 h-full overflow-y-auto p-4 lg:p-0">
        <h1 className="text-xl lg:text-2xl text-slate-900 font-semibold leading-tight flex items-center gap-2">
          <Settings className="w-6 h-6 text-[#2563EB]" aria-hidden="true" />
          Ajustes de la clínica
        </h1>
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 flex items-start gap-3">
          <Lock className="w-6 h-6 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-base text-slate-700">
            Acceso restringido: los ajustes de la clínica solo los puede ver y cambiar el
            Administrador. Si necesitas un cambio de horario, teléfono o plantillas, pídeselo
            al Administrador.
          </p>
        </div>
      </div>
    );
  }

  const { clinica, horario, recordatorios, antifraude, whatsapp } = formulario;
  const ventanaHoras = recordatorios.ventanaMinutos / 60;

  return (
    <div className="flex flex-col w-full flex-1 gap-4 text-slate-800 h-full overflow-y-auto p-4 lg:p-0 pb-8">
      <div>
        <h1 className="text-xl lg:text-2xl text-slate-900 font-semibold leading-tight flex items-center gap-2">
          <Settings className="w-6 h-6 text-[#2563EB]" aria-hidden="true" />
          Ajustes de la clínica
        </h1>
        <p className="text-base text-slate-600 mt-1">
          Solo Administrador. Aquí se cambian los datos de la clínica, el horario, los
          recordatorios, las plantillas de WhatsApp y los umbrales antifraude.
        </p>
      </div>

      <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl p-4 text-base">
        <p className="font-semibold">Se guarda en este dispositivo.</p>
        <p className="mt-1">
          La sincronización entre dispositivos espera la migración propuesta; todavía no se
          guarda en el servidor. Las plantillas de WhatsApp guardadas aquí ya se usan en el
          chat de este dispositivo. El horario, los recordatorios y el antifraude quedan
          listos en un solo lugar y se aplicarán en toda la app cuando esta pantalla se
          conecte con el resto y se aplique la migración.
        </p>
        <p className="mt-2 text-sm">
          {origen === 'borrador-local'
            ? `Ahora se muestra el borrador guardado en este dispositivo${
                guardadoEn
                  ? ` el ${new Date(guardadoEn).toLocaleString('es-MX')}`
                  : ''
              }.`
            : origen === 'externo'
              ? 'Ahora se muestran los ajustes cargados por la app.'
              : 'Ahora se muestran los valores por defecto de la clínica.'}
          {hayCambios ? ' Tienes cambios sin guardar.' : ''}
        </p>
      </div>

      <Seccion
        titulo="Clínica"
        descripcion="Nombre, dirección y teléfonos que ve el cliente."
        icono={<Building2 className="w-6 h-6" />}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Campo etiqueta="Nombre de la clínica" error={errores['clinica.nombre']}>
            <input
              className={errores['clinica.nombre'] ? inputErrorClase : inputClase}
              value={clinica.nombre}
              onChange={(e) =>
                actualizar({ clinica: { ...clinica, nombre: e.target.value } })
              }
              autoComplete="organization"
            />
          </Campo>
          <Campo etiqueta="Nombre corto" error={errores['clinica.nombreCorto']}>
            <input
              className={errores['clinica.nombreCorto'] ? inputErrorClase : inputClase}
              value={clinica.nombreCorto}
              onChange={(e) =>
                actualizar({ clinica: { ...clinica, nombreCorto: e.target.value } })
              }
            />
          </Campo>
          <div className="sm:col-span-2">
            <Campo etiqueta="Dirección completa" error={errores['clinica.direccion']}>
              <input
                className={errores['clinica.direccion'] ? inputErrorClase : inputClase}
                value={clinica.direccion}
                onChange={(e) =>
                  actualizar({ clinica: { ...clinica, direccion: e.target.value } })
                }
                autoComplete="street-address"
              />
            </Campo>
          </div>
          <div className="sm:col-span-2">
            <Campo
              etiqueta="Dirección corta para mensajes"
              error={errores['clinica.direccionCorta']}
              ayuda="Es la que va en recordatorios y mensajes de WhatsApp."
            >
              <input
                className={errores['clinica.direccionCorta'] ? inputErrorClase : inputClase}
                value={clinica.direccionCorta}
                onChange={(e) =>
                  actualizar({ clinica: { ...clinica, direccionCorta: e.target.value } })
                }
              />
            </Campo>
          </div>
          <Campo
            etiqueta="Teléfono"
            error={errores['clinica.telefono']}
            ayuda={
              !errores['clinica.telefono']
                ? `Se mostrará como ${formatearTelefonoMx(clinica.telefono)}.`
                : undefined
            }
          >
            <input
              className={errores['clinica.telefono'] ? inputErrorClase : inputClase}
              value={clinica.telefono}
              onChange={(e) =>
                actualizar({ clinica: { ...clinica, telefono: e.target.value } })
              }
              inputMode="tel"
              autoComplete="tel"
              placeholder="55 7958 0706"
            />
          </Campo>
          <Campo
            etiqueta="WhatsApp"
            error={errores['clinica.whatsapp']}
            ayuda={
              !errores['clinica.whatsapp']
                ? `Se mostrará como ${formatearTelefonoMx(clinica.whatsapp)}.`
                : undefined
            }
          >
            <input
              className={errores['clinica.whatsapp'] ? inputErrorClase : inputClase}
              value={clinica.whatsapp}
              onChange={(e) =>
                actualizar({ clinica: { ...clinica, whatsapp: e.target.value } })
              }
              inputMode="tel"
              placeholder="55 7958 0706"
            />
          </Campo>
          <label className="flex items-center gap-3 text-base font-medium text-slate-800 cursor-pointer min-h-[48px] sm:col-span-2">
            <input
              type="checkbox"
              checked={clinica.urgencias24h}
              onChange={(e) =>
                actualizar({ clinica: { ...clinica, urgencias24h: e.target.checked } })
              }
              className="w-6 h-6 shrink-0"
            />
            Urgencias las 24 horas, todos los días
          </label>
          {clinica.urgencias24h && (
            <div className="sm:col-span-2">
              <Campo etiqueta="Texto de urgencias" error={errores['clinica.textoUrgencias']}>
                <input
                  className={errores['clinica.textoUrgencias'] ? inputErrorClase : inputClase}
                  value={clinica.textoUrgencias}
                  onChange={(e) =>
                    actualizar({ clinica: { ...clinica, textoUrgencias: e.target.value } })
                  }
                />
              </Campo>
            </div>
          )}
        </div>
      </Seccion>

      <Seccion
        titulo="Horario y citas"
        descripcion="Días y horas de consulta, y cuánto dura cada cita."
        icono={<Clock className="w-6 h-6" />}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Campo etiqueta="Hora de apertura" error={errores['horario.horaApertura']}>
            <input
              type="time"
              className={errores['horario.horaApertura'] ? inputErrorClase : inputClase}
              value={horario.horaApertura}
              onChange={(e) =>
                actualizar({ horario: { ...horario, horaApertura: e.target.value } })
              }
            />
          </Campo>
          <Campo etiqueta="Hora de cierre" error={errores['horario.horaCierre']}>
            <input
              type="time"
              className={errores['horario.horaCierre'] ? inputErrorClase : inputClase}
              value={horario.horaCierre}
              onChange={(e) =>
                actualizar({ horario: { ...horario, horaCierre: e.target.value } })
              }
            />
          </Campo>
          <div className="sm:col-span-2">
            <span className={etiquetaClase}>Días de consulta</span>
            <div className="flex flex-wrap gap-2">
              {DIAS_ORDEN.map((dia) => {
                const activo = horario.diasConsulta.includes(dia);
                return (
                  <button
                    key={dia}
                    type="button"
                    aria-pressed={activo}
                    onClick={() => {
                      const dias = activo
                        ? horario.diasConsulta.filter((d) => d !== dia)
                        : [...horario.diasConsulta, dia].sort((a, b) => a - b);
                      actualizar({ horario: { ...horario, diasConsulta: dias } });
                    }}
                    className={`min-h-[48px] min-w-[64px] px-4 rounded-xl text-base font-semibold cursor-pointer border ${
                      activo
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {etiquetaDiaCorta(dia)}
                  </button>
                );
              })}
            </div>
            {errores['horario.diasConsulta'] && (
              <p className={errorClase} role="alert">
                {errores['horario.diasConsulta']}
              </p>
            )}
            <p className={ayudaClase}>
              Horario de consulta: {textoHorarioConsulta(formulario)}. Las urgencias de 24
              horas no usan estos horarios.
            </p>
          </div>
          <Campo
            etiqueta="Duración de la cita (minutos)"
            error={errores['horario.duracionCitaMinutos']}
          >
            <input
              className={errores['horario.duracionCitaMinutos'] ? inputErrorClase : inputClase}
              value={valorNumero(horario.duracionCitaMinutos)}
              onChange={(e) =>
                actualizar({
                  horario: {
                    ...horario,
                    duracionCitaMinutos: numeroDesdeInput(e.target.value)
                  }
                })
              }
              inputMode="numeric"
              placeholder="60"
            />
          </Campo>
          <Campo
            etiqueta="Paso entre horarios (minutos)"
            error={errores['horario.pasoHuecosMinutos']}
            ayuda="Cada cuánto se ofrecen horarios en la agenda, por ejemplo cada 30 minutos."
          >
            <input
              className={errores['horario.pasoHuecosMinutos'] ? inputErrorClase : inputClase}
              value={valorNumero(horario.pasoHuecosMinutos)}
              onChange={(e) =>
                actualizar({
                  horario: { ...horario, pasoHuecosMinutos: numeroDesdeInput(e.target.value) }
                })
              }
              inputMode="numeric"
              placeholder="30"
            />
          </Campo>
        </div>
      </Seccion>

      <Seccion
        titulo="Recordatorios"
        descripcion="Cuánto antes de la cita se prepara el recordatorio por WhatsApp."
        icono={<Bell className="w-6 h-6" />}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Campo
            etiqueta="Ventana de recordatorios (minutos antes)"
            error={errores['recordatorios.ventanaMinutos']}
            ayuda={
              isFinite(ventanaHoras)
                ? `Equivale a ${ventanaHoras % 1 === 0 ? ventanaHoras : ventanaHoras.toFixed(1)} horas antes de la cita.`
                : undefined
            }
          >
            <input
              className={errores['recordatorios.ventanaMinutos'] ? inputErrorClase : inputClase}
              value={valorNumero(recordatorios.ventanaMinutos)}
              onChange={(e) =>
                actualizar({
                  recordatorios: { ventanaMinutos: numeroDesdeInput(e.target.value) }
                })
              }
              inputMode="numeric"
              placeholder="120"
            />
          </Campo>
        </div>
      </Seccion>

      <Seccion
        titulo="Plantillas rápidas de WhatsApp"
        descripcion="Mensajes listos para insertar en el chat. Estos sí se usan de inmediato en este dispositivo."
        icono={<MessageCircle className="w-6 h-6" />}
      >
        <div className="flex flex-col gap-4">
          {/* Estado de conexión: solo lectura, misma fuente que chats y
              recordatorios. Conectarlo es en servidor, no desde aquí. */}
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4" role="status">
            <p className="font-semibold text-amber-900">{obtenerEstadoWhatsApp().titulo}</p>
            <p className="text-sm text-amber-900 mt-1">{obtenerEstadoWhatsApp().descripcion}</p>
          </div>
          {whatsapp.plantillas.map((plantilla, i) => (
            <div
              key={plantilla.id}
              className="rounded-2xl border border-slate-200 bg-slate-50 p-4"
            >
              <div className="grid grid-cols-1 gap-3">
                <Campo
                  etiqueta={`Título de la plantilla ${i + 1}`}
                  error={errores[`whatsapp.plantillas.${i}.titulo`]}
                >
                  <input
                    className={
                      errores[`whatsapp.plantillas.${i}.titulo`] ? inputErrorClase : inputClase
                    }
                    value={plantilla.titulo}
                    onChange={(e) => {
                      const plantillas = whatsapp.plantillas.map((p, j) =>
                        j === i ? { ...p, titulo: e.target.value } : p
                      );
                      actualizar({ whatsapp: { plantillas } });
                    }}
                  />
                </Campo>
                <Campo
                  etiqueta={`Texto de la plantilla ${i + 1}`}
                  error={errores[`whatsapp.plantillas.${i}.texto`]}
                >
                  <textarea
                    className={`${
                      errores[`whatsapp.plantillas.${i}.texto`] ? inputErrorClase : inputClase
                    } min-h-[96px]`}
                    value={plantilla.texto}
                    onChange={(e) => {
                      const plantillas = whatsapp.plantillas.map((p, j) =>
                        j === i ? { ...p, texto: e.target.value } : p
                      );
                      actualizar({ whatsapp: { plantillas } });
                    }}
                    rows={3}
                  />
                </Campo>
                <button
                  type="button"
                  disabled={whatsapp.plantillas.length <= 1}
                  onClick={() => {
                    const plantillas = whatsapp.plantillas.filter((_, j) => j !== i);
                    actualizar({ whatsapp: { plantillas } });
                  }}
                  className="self-start min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 hover:bg-red-50 text-red-700 font-semibold text-base cursor-pointer disabled:opacity-50 flex items-center gap-2"
                >
                  <Trash2 className="w-5 h-5" aria-hidden="true" />
                  Quitar plantilla
                </button>
              </div>
            </div>
          ))}
          {errores['whatsapp.plantillas'] && (
            <p className={errorClase} role="alert">
              {errores['whatsapp.plantillas']}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              const plantillas = [
                ...whatsapp.plantillas,
                {
                  id: `plantilla-${Date.now()}`,
                  titulo: 'Nueva plantilla',
                  texto: '¡Hola! Te escribimos de Salud Animal…'
                }
              ];
              actualizar({ whatsapp: { plantillas } });
            }}
            className="self-start min-h-[48px] px-5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-base cursor-pointer flex items-center gap-2"
          >
            <Plus className="w-5 h-5" aria-hidden="true" />
            Agregar plantilla
          </button>
        </div>
      </Seccion>

      <Seccion
        titulo="Antifraude (provisional)"
        descripcion="Umbrales para marcar eventos sospechosos en el reporte de trabajadores."
        icono={<ShieldAlert className="w-6 h-6" />}
      >
        <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl p-3 text-base mb-4">
          Estos umbrales son <strong>provisionales</strong>: todavía no están confirmados.
          Cambiarlos aquí no los convierte en decisión cerrada.
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Campo
            etiqueta="Monto alto (pesos)"
            error={errores['antifraude.umbralMontoAltoMxn']}
            ayuda="Desde este monto, un «Borrar y cerrar» se marca sospechoso."
          >
            <input
              className={errores['antifraude.umbralMontoAltoMxn'] ? inputErrorClase : inputClase}
              value={valorNumero(antifraude.umbralMontoAltoMxn)}
              onChange={(e) =>
                actualizar({
                  antifraude: {
                    ...antifraude,
                    umbralMontoAltoMxn: numeroDesdeInput(e.target.value)
                  }
                })
              }
              inputMode="decimal"
              placeholder="1000"
            />
          </Campo>
          <Campo
            etiqueta="Cancelaciones por semana"
            error={errores['antifraude.umbralCancelacionesSemana']}
            ayuda="Desde este número de cancelaciones en la semana se marca al trabajador."
          >
            <input
              className={
                errores['antifraude.umbralCancelacionesSemana'] ? inputErrorClase : inputClase
              }
              value={valorNumero(antifraude.umbralCancelacionesSemana)}
              onChange={(e) =>
                actualizar({
                  antifraude: {
                    ...antifraude,
                    umbralCancelacionesSemana: numeroDesdeInput(e.target.value)
                  }
                })
              }
              inputMode="numeric"
              placeholder="3"
            />
          </Campo>
          <Campo
            etiqueta="Diferencia de corte de caja (pesos)"
            error={errores['antifraude.umbralDiferenciaCorteMxn']}
            ayuda="Desde esta diferencia entre lo contado y lo esperado, el corte se marca sospechoso."
          >
            <input
              className={
                errores['antifraude.umbralDiferenciaCorteMxn'] ? inputErrorClase : inputClase
              }
              value={valorNumero(antifraude.umbralDiferenciaCorteMxn)}
              onChange={(e) =>
                actualizar({
                  antifraude: {
                    ...antifraude,
                    umbralDiferenciaCorteMxn: numeroDesdeInput(e.target.value)
                  }
                })
              }
              inputMode="decimal"
              placeholder="1000"
            />
          </Campo>
        </div>
      </Seccion>

      <div className="flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          onClick={guardar}
          className="flex-1 min-h-[56px] px-6 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-base cursor-pointer flex items-center justify-center gap-2"
        >
          <Save className="w-5 h-5" aria-hidden="true" />
          Guardar en este dispositivo
        </button>
        <button
          type="button"
          onClick={descartarCambios}
          disabled={!hayCambios}
          className="min-h-[56px] px-6 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-base cursor-pointer disabled:opacity-50"
        >
          Descartar cambios
        </button>
        <button
          type="button"
          onClick={restablecer}
          className={`min-h-[56px] px-6 rounded-2xl font-semibold text-base cursor-pointer flex items-center justify-center gap-2 ${
            confirmandoRestablecer
              ? 'bg-red-600 hover:bg-red-700 text-white'
              : 'bg-white border border-slate-300 hover:bg-slate-100 text-slate-800'
          }`}
        >
          <RotateCcw className="w-5 h-5" aria-hidden="true" />
          {confirmandoRestablecer
            ? 'Toca otra vez para restablecer'
            : 'Restablecer valores por defecto'}
        </button>
      </div>
      <p className="text-sm text-slate-500">
        Restablecer borra el borrador de este dispositivo y vuelve a los valores por defecto
        de la clínica. No borra nada del servidor.
      </p>
    </div>
  );
};

export default AjustesView;
