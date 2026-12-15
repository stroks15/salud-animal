# Salud Animal — Sistema de gestión para clínica veterinaria

Sistema de gestión para la **Clínica Veterinaria Salud Animal** de Ciudad
Nezahualcóyotl, Estado de México: pacientes, historia clínica, vacunas,
agenda médica y de peluquería, inventario, cobros, proveedores, WhatsApp y
**Finanzas** (ganancias, pagos y pérdidas).

- **Clínica:** José Bernardo Couto 226, México segunda sección, 57620 Cdad.
  Nezahualcóyotl, Méx. · Tel. **55 7958 0706** · Urgencias **24 horas**,
  todos los días · Valoración 4.7 (32 reseñas en Google Maps)
- **Maps:** https://maps.app.goo.gl/WHg2VspmeGKHDkxG7
- **WhatsApp:** https://wa.me/525579580706
- **Facebook:** https://www.facebook.com/profile.php?id=100092341173625

## Finanzas: ganancias, pagos y pérdidas

El módulo **Finanzas** (menú lateral) muestra, con filtro por mes:

- **Ingresos:** todos los cobros registrados (efectivo, tarjeta, transferencia).
- **Egresos:** gastos directos + pagos a proveedores.
- **Utilidad o pérdida neta** y su margen sobre ingresos.
- **Pérdidas y ganancias por mes**, cobros por método de pago, gastos por
  categoría y **cuentas por pagar** (facturas pendientes con su restante).

Los cobros se registran en **Cobros**, los gastos y las facturas de
proveedores en **Proveedores**. Todo en pesos mexicanos (MXN) y con IVA 16%
solo en facturas.

## Acceso demo (sin backend)

La app funciona sin configurar nada, con datos ficticios de demostración.
El acceso es **solo con usuario y contraseña** (sin correo): los usuarios
demo son `carlos`, `luis` y `veterinario`, contraseña **`SaludAnimal123`**:

| Usuario | Rol |
|---|---|
| carlos | Administrador (todo, incluido Finanzas) |
| luis | Recepción (pacientes, peluquería, inventario, cobros, finanzas, WhatsApp, proveedores) |
| veterinario | Veterinario (pacientes, clínica, cobros, WhatsApp) |

El correo de cada cuenta sigue existiendo por dentro para resolver
Supabase Auth, pero **nunca se pide ni se muestra en la pantalla de acceso**.
Carlos, Luis y Veterinario usan correo interno `@salud-animal.mx`; la cuenta
maestra real de Dexterh4ck usa `dexterh4ck@gmail.com`. Para uso real, crea primero los usuarios reales de Supabase Auth, pruébalos y solo después desactiva el demo con `VITE_DEMO_LOGIN=false` (abajo).

## Cómo correrlo

```bash
npm install
npm run dev      # http://localhost:5180
npm run build    # verificación de producción
npm test         # pruebas unitarias (Vitest)
```

## Conectar Supabase (opcional, para datos reales)

1. Crea un proyecto en Supabase y corre el script en
   `docs/esquema-supabase-salud-animal.sql` en el SQL Editor (crea las 15
   tablas `salud_animal_*`, las 12 vistas, el bucket de Storage y los datos
   semilla ficticios). El documento viejo
   `docs/esquema-tablas-y-vistas-sql.md` es el esquema argentino original y
   está obsoleto: no lo uses.
2. Copia `.env.example` a `.env` y pon tus valores:
   `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.
3. Crea los usuarios en Supabase Auth y asigna el rol solo en
   `app_metadata.role`: `admin`/`administrador`/`maestro`,
   `veterinario` o `recepcion`. Solo `maestro` (Dexterh4ck) ve y usa Usuarios para crear/cambiar correos, contraseñas y roles desde la página, mediante la Edge Function `gestionar-usuarios` tras aplicar la migración 0007. Sin rol válido el acceso se deniega;
   `user_metadata.role` no concede permisos. Usuarios cortos aceptados:
   `carlos`, `luis` y `veterinario` (se resuelven a su correo interno
   `@salud-animal.mx`) y `dexterh4ck` (se resuelve a
   `dexterh4ck@gmail.com`). También se acepta el correo completo.

Sin estas variables la app usa los datos demo locales y no llama a ningún
servidor. El módulo de WhatsApp necesita además `VITE_EVOLUTION_API_URL`,
`VITE_EVOLUTION_API_KEY` y `VITE_EVOLUTION_INSTANCE`.

## Despliegue en Vercel

El proyecto es Vite + React. En Vercel, importa el repositorio
`stroks15/salud-animal` con el framework **Vite**; el comando de build es
`npm run build` y el directorio de salida `dist`. Sin variables de entorno
despliega en modo demo.

## Qué cambió respecto al proyecto original

El proyecto base era VETSOFT, un sistema argentino. Se adaptó a México:

- Marca, colores (azul del logo de la clínica) y datos de Salud Animal.
- Moneda MXN, IVA 16%, comprobantes **Factura / Recibo / Ticket** con folio
  fiscal interno. Se quitó AFIP (argentino) y el checkbox de emisión fiscal
  quedó apagado por defecto.
- Roles: Carlos (Administrador), Luis (Recepción) y Veterinario.
- Nuevo módulo **Finanzas**.
- Se quitaron todas las credenciales hardcodeadas: la URL y clave de
  Supabase de otro proyecto, y la URL y API key de Evolution (WhatsApp).
  Ahora todo va por variables de entorno.

## Privacidad: datos del proyecto original

El ZIP original traía los datos reales de otra clínica (cientos de tutores
con nombres, teléfonos y domicilios, y miles de historias clínicas). **Esos
datos no se publican**: se reemplazaron por 6 tutores y 7 pacientes
ficticios de demostración, y los archivos originales (Excel y el dataset)
quedaron fuera del repositorio. Tampoco se suben los `.env` ni `dist/`.

## Estructura

- `src/config/clinic.ts` — datos de la clínica y formato MXN.
- `src/components/Finance/` — módulo de Finanzas.
- `src/domain/services/financeService.ts` — cálculos (ingresos, egresos,
  utilidad, P&G mensual, cuentas por pagar) con pruebas.
- `src/data/` — datos demo ficticios (`importedVeterinaryData.ts`) y
  semillas de cobros, gastos, facturas y pagos (`mockData.ts`).
- `docs/` — documentación del sistema original (referencia).

## WhatsApp Web y bot

### Arquitectura real

- **Bandeja propia con Evolution API:** la app muestra los chats de WhatsApp
  del número de la clínica a través de Evolution API (v2 / Baileys).
  `web.whatsapp.com` **no se puede incrustar** en la app (WhatsApp lo bloquea),
  por eso la bandeja es propia y no un iframe de WhatsApp Web.
- **Bot de reglas en el cliente:** `whatsappBotService` responde
  automáticamente mientras la app está abierta. Intenciones: saludo,
  precios, servicios, horarios, ubicación, formas de pago (efectivo,
  tarjeta, transferencia, terminal de Mercado Pago), disponibilidad de
  horarios, agendar cita, cancelar cita, reprogramar cita, estado de una
  mascota en cirugía, vacunas pendientes y respuestas a recordatorios
  (CONFIRMAR / CANCELAR / REAGENDAR). Cuando la app está cerrada, el bot
  no responde.
- **Simulador del bot:** en el módulo **WhatsApp → Simulador del bot** se
  pueden correr 9 conversaciones simuladas completas (saludo y precios,
  agendar cita, consultar disponibilidad, urgencia, cancelar, reprogramar,
  mascota en cirugía, vacunas pendientes y responder a un recordatorio),
  además de un chat libre para escribir como cliente. Si una simulación
  agenda una cita, se puede crear de verdad en la agenda.
- **Disponibilidad y anti-doble-reserva:** el bot consulta los huecos
  libres del día (lunes a sábado 08:00–19:00, consultas de 60 minutos) y
  agenda en `salud_animal_turnos_clinica`. La agenda de la página también
  verifica el horario antes de guardar: si está ocupado, avisa y no crea
  la cita.
- **Recordatorios 2 horas antes:** el motor (`reminderService`) revisa al
  abrir la app y cada 5 minutos las citas de las próximas 2 horas y genera
  el mensaje al tutor con las opciones CONFIRMAR / CANCELAR / REAGENDAR;
  el bot entiende esas respuestas y actualiza la cita. Los mensajes quedan
  en la **bandeja de salida** (vista **WhatsApp → Recordatorios**), con su
  estado (pendiente / enviado / fallido). Si Evolution está configurado se
  envían solos; si no, se pueden copiar o abrir en WhatsApp (wa.me).
- **Estado de cirugía:** en la ficha del paciente, el veterinario o el
  administrador cambian el estado (En espera → En cirugía → En
  recuperación → Alta) y el sistema avisa al tutor por WhatsApp con el
  nuevo estado. El bot también responde "¿cómo está mi mascota?" con el
  estado actual.
- **Vacunas y desparasitación por especie y raza:** el esquema
  (`vaccineScheduleService`) compara las dosis registradas con el esquema
  de perro/gato (vacunas por edad e intervalos anuales, desparasitación
  cada 3 meses en adultos) y muestra el semáforo por paciente (Al día /
  Próximo / Vencido / Faltante) en **Pacientes → Control de vacunas**, con
  notas de raza (MDR1: sensibilidad a ivermectina; braquicefálicos: riesgo
  anestésico) y botón para enviar el recordatorio por WhatsApp.
- **Sincronización en ambos sentidos:**
  - **WhatsApp → Agenda:** cuando el bot completa una reserva, `App.tsx`
    crea la cita en la Agenda (`handleBotBookingComplete`) con origen
    `whatsapp` y estado confirmado; si detecta una urgencia, crea una cita
    urgente para hoy en el próximo hueco libre (`handleBotUrgentDetected`).
  - **Agenda → WhatsApp:** cuando una cita de origen `whatsapp` se confirma,
    se cancela o se reagenda desde la Agenda (o se elimina), la app avisa al
    tutor por WhatsApp con `notifyAppointmentChange`
    (`src/domain/services/whatsappSyncService.ts`). Solo se notifica a citas
    con origen `whatsapp`, para no spamear a tutores cuyas citas no se
    gestionaron por ese canal.
- **Webhook parseado:** `parseEvolutionWebhookMessage` en
  `src/domain/services/webhookService.ts` normaliza el payload de Evolution
  API (evento `messages.upsert`) a `{ remoteJid, fromMe, text, timestamp,
  messageId }`. Es la pieza que usaría un servidor para recibir mensajes en
  tiempo real (ver Pendientes).

### Cómo conectar el número

Variables de entorno (ver `.env.example`):

```env
VITE_EVOLUTION_API_URL=https://tu-servidor-evolution:8080
VITE_EVOLUTION_API_KEY=tu-api-key
VITE_EVOLUTION_INSTANCE=Salud Animal
```

Pasos:

1. Levanta (o contrata) un servidor con Evolution API v2 y crea la
   instancia `Salud Animal`.
2. Pon las tres variables en el `.env` y arranca la app.
3. En el módulo **WhatsApp**, pulsa **Generar QR** y escanea el código con
   el WhatsApp del número de la clínica (igual que al vincular WhatsApp Web).
4. Cuando el estado pase a **Conectado**, la bandeja muestra los chats y el
   bot empieza a responder mientras la app esté abierta.

### Qué se sincroniza en ambos sentidos

| Dirección | Qué |
|---|---|
| WhatsApp → Agenda | Reservas completadas por el bot (cita confirmada, origen `whatsapp`) |
| WhatsApp → Agenda | Urgencias detectadas (cita urgente hoy, o mañana 08:00 si no hay hueco) |
| Agenda → WhatsApp | Confirmación, cancelación y reagendado de citas de origen `whatsapp` |
| Agenda → WhatsApp | Eliminación de una cita de origen `whatsapp` (aviso de cancelación) |

### Pendientes

- **Bot 24/7 y recordatorios 24/7:** requieren un servidor Evolution
  corriendo de forma permanente y un webhook apuntando a un endpoint que use
  `parseEvolutionWebhookMessage` para procesar los mensajes entrantes. El
  hospedaje de ese servidor lo decide Edgar. Mientras tanto, el bot y los
  recordatorios solo funcionan con la app abierta, y los mensajes quedan en
  la bandeja de salida listos para enviar.
- **La app no envía mensajes si Evolution no está configurado:** sin
  `VITE_EVOLUTION_API_URL` y `VITE_EVOLUTION_API_KEY`, las notificaciones de
  cambio de cita se guardan en la bandeja de salida como pendientes (no
  bloquean la Agenda ni lanzan errores).
- **Migración 0004 pendiente de aplicar:** el archivo
  `docs/migracion-0004-bot-agenda-recordatorios.sql` agrega a Supabase las
  columnas `source`, `whatsapp_phone` y `reminder_sent_at` en
  `salud_animal_turnos_clinica`, y `surgery_status` /
  `surgery_status_updated_at` en `salud_animal_pacientes`, además de
  actualizar la vista de turnos. Se aplica a mano en el SQL Editor del
  proyecto "nextli". Hasta que se aplique, esos datos viven solo en la app.
