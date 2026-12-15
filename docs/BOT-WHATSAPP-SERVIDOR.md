# Bot de WhatsApp en servidor — Clínica Veterinaria Salud Animal

Bot 24/7 sin abrir la app: Evolution API manda cada mensaje entrante a una
Edge Function de Supabase, que responde con la misma lógica de conversación
del frontend (agendar, cancelar, reagendar, recordatorios, urgencias e
información), y un worker por cron envía los recordatorios y reintenta los
mensajes que no salieron.

> Estado: código en el repo, detrás de despliegue manual. **No funciona hasta aplicar la
> migración 0006** (tablas + RPC) y desplegar las funciones con sus secretos.
> Nada de esto se ha aplicado a producción todavía.

## Archivos

| Archivo | Qué es |
|---|---|
| `supabase/functions/evolution-webhook/index.ts` | Recibe `messages.upsert` de Evolution, valida secreto, procesa y responde. |
| `supabase/functions/whatsapp-outbox-worker/index.ts` | Reclama recordatorios + outbox y envía por Evolution (cron). |
| `supabase/functions/_shared/whatsappBotServer.ts` | Lógica pura compartida (sin Deno ni red): máquina de estados, urgencias, fechas, normalización RPC y clientes con `fetch` inyectable. |
| `src/domain/services/whatsappBotServer.test.ts` | 27 tests Vitest de la lógica pura. |
| `docs/BOT-WHATSAPP-SERVIDOR.md` | Este documento. |

## Cómo fluye un mensaje

1. Evolution hace POST al webhook con header `x-webhook-secret`.
2. La función valida el secreto (comparación en tiempo constante), parsea
   `messages.upsert` (texto `conversation` o `extendedTextMessage`; ignora
   grupos e imágenes/audios sin texto) y normaliza el teléfono a formato MX
   `52` + 10 dígitos.
3. **Idempotencia:** `salud_animal_bot_claim_mensaje` reclama el
   `messageId`; si Evolution reenvía el webhook, el duplicado se descarta.
4. Reclama la sesión (`salud_animal_bot_claim_sesion`). Si el chat está
   **pausado** por el personal, el bot no responde (pero una urgencia sí
   genera alerta).
5. Consulta citas del teléfono y disponibilidad de la fecha en curso, y la
   lógica pura decide respuesta + acción:
   - **Urgencia** (sangrando, no respira, convulsión, atropellado, ayuda…):
     responde pidiendo llamar al **55 7958 0706** y venir a la clínica,
     registra la alerta (`salud_animal_bot_registrar_urgencia`) y avisa
     por WhatsApp a `BOT_ALERT_PHONE` si está configurado.
   - **Agendar:** nombre → mascota → especie/raza → motivo → fecha → hora →
     confirmación. Valida lunes a sábado 08:00–19:00 y horarios libres
     según `salud_animal_disponibilidad_publica`; al confirmar llama
     `salud_animal_bot_agendar` con clave de idempotencia. Si el
     horario se ocupó entre la consulta y el agendamiento, ofrece los
     horarios libres restantes en vez de prometer la cita.
   - **Cancelar / reagendar:** lista las citas próximas del teléfono y el
     cliente elige por número o nombre de mascota, con confirmación.
   - **Recordatorio:** `CONFIRMAR`, `CANCELAR` o `REAGENDAR` exactos actúan
     sobre la cita próxima más cercana. ("Sí" a secas no confirma un
     recordatorio: en servidor no se sabe a qué responde.)
   - **Información:** horarios, ubicación, servicios, precios, formas de
     pago y disponibilidad.
6. Guarda la sesión (`salud_animal_bot_actualizar_sesion`) y completa el mensaje (`salud_animal_bot_completar_mensaje`) y envía la respuesta
   por Evolution (`POST /message/sendText/{instancia}`). Si el envío falla,
   la respuesta se encola en `salud_animal_outbox_whatsapp` vía `salud_animal_encolar_whatsapp` con
   `dedupe_key = respuesta:{messageId}` para que el worker la reintente sin
   duplicarla.

El worker (cron cada 1–5 min):

1. Valida `WORKER_SECRET` (`x-worker-secret` o `Authorization: Bearer …`).
2. `salud_animal_claim_recordatorios(p_limite, 24, 120)` crea si faltan y
   reclama los recordatorios de las próximas 24 h (dedupe por cita+inicio).
3. `salud_animal_claim_outbox(p_limite, 120, null)` reclama el resto de la
   bandeja. Cada envío se cierra con `salud_animal_completar_outbox`
   usando su `claim_token`; `reminder_sent_at` se marca solo si el
   recordatorio realmente se envió.

## Pausa manual por el personal

Desde el WhatsApp de la clínica, dentro del chat del cliente:

- `#pausar` — el bot deja de responder en ese chat 60 minutos.
- `#pausar 120` — pausa 120 minutos (máximo 1440).
- `#reanudar` — el bot vuelve a responder.

Solo funciona con mensajes `fromMe` (el número de la clínica); un cliente no
puede pausar su propio chat. El resto de mensajes propios se ignoran. La
pausa también puede hacerse desde la app llamando
`salud_animal_bot_pausar_sesion(p_telefono, p_minutos, p_motivo, p_pausada_por)`
y `salud_animal_bot_reanudar_sesion(p_telefono)` (solo `service_role`).

## Contrato de base de datos (migración 0006, aún no aplicada)

Tablas: `salud_animal_bot_sesiones` (telefono/telefono_norm, canal, estado,
paso, contexto jsonb, pausa_hasta, claim_token/lease),
`salud_animal_bot_mensajes_procesados` (proveedor + mensaje_externo_id únicos,
estado, claim_token/lease, resultado), `salud_animal_outbox_whatsapp`
(turno_id/alerta_id, telefono, tipo, plantilla, payload jsonb con `texto`,
estado, dedupe_key único, intentos, claim_token/lease) y
`salud_animal_alertas_internas`.

RPC del bot/worker (solo `service_role`):

| RPC | Uso |
|---|---|
| `salud_animal_bot_claim_mensaje(p_proveedor, p_mensaje_externo_id, p_telefono, p_tipo, p_payload_hash, p_lease_seg)` | Idempotencia del webhook; devuelve `{claimed, mensaje_id, claim_token}` |
| `salud_animal_bot_completar_mensaje(p_mensaje_id, p_claim_token, p_resultado, p_error)` | Cierra el mensaje reclamado |
| `salud_animal_bot_claim_sesion(p_telefono, p_canal, p_lease_seg)` | Sesión + pausa; devuelve `{claimed, pausada, sesion_id, claim_token, paso, contexto}` |
| `salud_animal_bot_actualizar_sesion(p_sesion_id, p_claim_token, p_paso, p_contexto, p_estado, p_liberar)` | Persiste el flujo y libera la sesión |
| `salud_animal_bot_pausar_sesion(...)` / `salud_animal_bot_reanudar_sesion(p_telefono)` | `#pausar` / `#reanudar` |
| `salud_animal_disponibilidad_publica(p_fecha)` | Horarios `[{hora, disponible}]` de la agenda única |
| `salud_animal_bot_agendar(p_veterinario, p_fecha, p_hora, p_tutor_nombre, p_tutor_telefono, p_mascota_nombre, p_especie, p_raza, p_motivo, p_notas, p_paciente_id, p_idempotency_key)` | Agenda provisional con confirmación automática; error `HORARIO_OCUPADO` si choca |
| `salud_animal_bot_consultar_por_telefono(p_telefono, p_solo_futuras, p_limite)` | Citas próximas del teléfono |
| `salud_animal_bot_cancelar(p_turno_id, p_folio, p_telefono, p_motivo, p_forzar)` | Cancelar verificando teléfono y anticipación |
| `salud_animal_bot_reagendar(p_turno_id, p_folio, p_telefono, p_nueva_fecha, p_nueva_hora, p_veterinario, p_forzar)` | Reagendar verificando teléfono, anticipación y solape |
| `salud_animal_bot_confirmar_cita(p_cita_id, p_telefono)` | Respuesta `CONFIRMAR` al recordatorio |
| `salud_animal_bot_registrar_urgencia(p_telefono, p_mensaje, p_idempotency_key)` | Alerta crítica persistente sin prometer hueco |
| `salud_animal_encolar_whatsapp(...)` | Encola respuestas/alertas sin duplicar por `dedupe_key` |
| `salud_animal_claim_recordatorios(p_limite, p_anticipacion_horas, p_lease_seg)` | Crea/reclama recordatorios |
| `salud_animal_claim_outbox(p_limite, p_lease_seg, p_tipos)` | Reclama la bandeja con lease |
| `salud_animal_completar_outbox(p_outbox_id, p_claim_token, p_exito, p_proveedor_mensaje_id, p_error)` | Marca enviado o programa reintento |

## Variables de entorno (secretos de Edge Functions)

Nunca en el frontend ni en el repo. Se configuran con
`supabase secrets set NOMBRE=valor` (o en el panel: Edge Functions → Secrets).

| Variable | Para qué |
|---|---|
| `EVOLUTION_WEBHOOK_SECRET` | Secreto compartido que Evolution manda en `x-webhook-secret`. Inventarlo largo y aleatorio. |
| `EVOLUTION_API_URL` | URL base del servidor Evolution (sin barra final). |
| `EVOLUTION_API_KEY` | API key global/de instancia de Evolution. |
| `EVOLUTION_INSTANCE` | Nombre de la instancia vinculada al WhatsApp de la clínica. |
| `WORKER_SECRET` | Secreto para llamar al worker desde el cron. |
| `BOT_ALERT_PHONE` | (Opcional) WhatsApp del personal para alertas de urgencia, dígitos con 52. |
| `SUPABASE_URL` | La inyecta Supabase automáticamente. |
| `SUPABASE_SERVICE_ROLE_KEY` | La inyecta Supabase automáticamente. Solo servidor: jamás en el navegador. |

## Despliegue

Requisitos previos: migración 0006 aplicada, servidor Evolution API
accesible por HTTPS y CLI de Supabase enlazado al proyecto.

```bash
# 1. Secretos
supabase secrets set EVOLUTION_WEBHOOK_SECRET="…" EVOLUTION_API_URL="https://…" \
  EVOLUTION_API_KEY="…" EVOLUTION_INSTANCE="…" WORKER_SECRET="…" \
  BOT_ALERT_PHONE="52…"

# 2. Funciones (sin JWT de Supabase: autentican sus propios secretos)
supabase functions deploy evolution-webhook --no-verify-jwt
supabase functions deploy whatsapp-outbox-worker --no-verify-jwt
```

URLs resultantes:

- Webhook: `https://<proyecto>.supabase.co/functions/v1/evolution-webhook`
- Worker: `https://<proyecto>.supabase.co/functions/v1/whatsapp-outbox-worker`

### Webhook en Evolution

En la instancia de la clínica, configurar el webhook con:

- URL: la del webhook de arriba.
- Evento: solo `messages.upsert` (en Evolution suele llamarse
  `MESSAGES_UPSERT`).
- Header personalizado: `x-webhook-secret: <EVOLUTION_WEBHOOK_SECRET>`
  (Evolution permite headers del webhook según la versión; si la versión
  instalada no los soporta, poner un proxy mínimo que añada el header —
  **no** bajar la validación ni meter el secreto en la URL).

### Vincular el WhatsApp (QR)

1. Crear la instancia en Evolution con el nombre de `EVOLUTION_INSTANCE`.
2. Pedir el QR (`GET /instance/connect/{instancia}` con header `apikey`, o
   desde el panel de Evolution) y escanearlo desde el teléfono de la
   clínica: WhatsApp → Ajustes → Dispositivos vinculados → Vincular un
   dispositivo.
3. Verificar estado `open` (`GET /instance/connectionState/{instancia}`).
4. Mandar un «hola» desde otro teléfono y revisar logs de la función.

Ojo: es un número real de WhatsApp vinculado como dispositivo; si el
teléfono se queda sin batería/sesión por mucho tiempo, WhatsApp puede
desvincularlo y hay que repetir el QR.

### Cron del worker

Opción A — `pg_cron` + `pg_net` en Supabase (cada 2 minutos):

```sql
select cron.schedule(
  'whatsapp-outbox-worker',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://<proyecto>.supabase.co/functions/v1/whatsapp-outbox-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', '<WORKER_SECRET>'
    ),
    body := jsonb_build_object('limite', 20)
  );
  $$
);
```

Guardar el secreto en Vault y leerlo en el job en vez de escribirlo en el
SQL si el plan lo permite. Opción B: cron externo (GitHub Actions, cron-job
del servidor Evolution) haciendo el mismo POST con el header.

## Retirar la clave de Evolution del frontend

Hoy el frontend usa `VITE_EVOLUTION_API_KEY` (y URL/instancia) en el
navegador: **cualquiera que abra la app puede extraer esa clave** y enviar
mensajes como la clínica. Al activar el bot en servidor:

1. Quitar `VITE_EVOLUTION_API_KEY`, `VITE_EVOLUTION_API_URL` y
   `VITE_EVOLUTION_INSTANCE` de Vercel y del código que los lea
   (`src/services/evolutionService.js` y vistas de chat/recordatorios
   deben pasar a leer/escribir vía Supabase + outbox, o quedar en modo
   lectura con enlaces `wa.me`).
2. **Rotar la API key de Evolution** (la actual ya estuvo en el navegador;
   tratarla como comprometida) y poner la nueva solo en los secretos de
   las Edge Functions.
3. Rotar igual cualquier secreto que haya viajado como `VITE_*`.

## Rotación de claves

- `EVOLUTION_API_KEY`: generar nueva en Evolution → `supabase secrets set`
  → redesplegar no hace falta (los secretos se leen por invocación en
  funciones nuevas; si no aplica, redesplegar) → revocar la vieja.
- `EVOLUTION_WEBHOOK_SECRET`: cambiar en Evolution (header) y en secretos
  a la vez; durante el cambio los mensajes entrantes dan 401 y Evolution
  reintenta según su configuración.
- `WORKER_SECRET`: cambiar en el cron y en secretos a la vez.
- `SUPABASE_SERVICE_ROLE_KEY`: rotarla en el panel de Supabase invalida la
  anterior en todas partes; revisar qué más la usa antes.

## Pruebas

```bash
npm test -- src/domain/services/whatsappBotServer.test.ts
```

27 tests de la lógica pura (flujo completo de agendar, urgencias, pausa,
recordatorios, normalización RPC, clientes con fetch simulado). Las Edge
Functions en sí no tienen tests de integración: probarlas en un proyecto
Supabase de ensayo con una instancia Evolution de prueba antes de apuntar
el número real.

Nota de tipos: el test importa desde `supabase/functions/_shared/…`; si el
`tsconfig` del repo solo incluye `src`, Vitest igual lo ejecuta, pero
`tsc` del frontend no revisará el archivo compartido (Deno lo revisa al
desplegar). No importar ese archivo desde código del navegador: trae
clientes que esperan claves de servidor.

## Riesgos conocidos

- **Migración 0006 sin aplicar:** sin tablas/RPC, el webhook responde 500
  en la reclamación y no contesta a nadie. Aplicarla y probar RPC por RPC.
- **Firma de urgencia supuesta** y **RPC de confirmar inexistente** (ver
  arriba).
- Si el envío de la respuesta y el encolado en outbox fallan a la vez, el
  mensaje ya quedó reclamado: Evolution no lo reprocesará y ese cliente no
  recibe respuesta. Queda en logs de la función.
- Dos mensajes simultáneos del mismo cliente pueden leer la misma sesión y
  el último guardado pisa al otro (la reclamación evita duplicados del
  mismo mensaje, no carreras entre mensajes distintos). Aceptable para un
  chat humano; si se vuelve problema, bloquear por teléfono en la RPC de
  sesión.
- La disponibilidad se consulta antes de decidir; entre consulta y
  agendamiento puede ocuparse el horario: la RPC de agendar es la que
  manda y el bot ofrece alternativas, pero solo si su error menciona
  «ocupado»/conflicto.
- Evolution/WhatsApp no oficial: riesgo de bloqueo del número si se envía
  spam. Los recordatorios son a clientes con cita; no usar la outbox para
  publicidad masiva.
