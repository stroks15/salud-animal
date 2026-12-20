# WhatsApp: estado actual y cómo conectar el envío automático

## Estado hoy (2026-12-20)

**WhatsApp automático aún no conectado.** No es un error de la página ni
bloquea agenda, caja o recetas:

- Los recordatorios de citas (2 horas antes), avisos de cirugía y
  recordatorios de vacunas se generan igual y quedan en
  **Recordatorios → Bandeja de salida**, listos para enviarse por
  **wa.me** con el mensaje prellenado o copiarse.
- Ningún mensaje se marca como enviado hasta que sale de verdad.
- La pantalla de chats explica este estado en vez de mostrar un aviso
  de desarrollo o una vinculación QR que no puede avanzar.

El estado se calcula en un solo lugar
(`src/domain/services/whatsappEstadoService.ts`) y lo muestran chats,
recordatorios y Ajustes (solo lectura):

| Modo | Qué significa |
| --- | --- |
| `bandeja` | Sin envío automático: bandeja de salida + wa.me. Es el estado actual. |
| `servidor` | Bot y envíos en servidor 24/7. Es la meta. |
| `navegador` | Legado: esta pantalla habla directo con Evolution usando variables `VITE_EVOLUTION_*`. La clave queda visible en el navegador; no usar en producción. |

## Qué NO hacer

- **No poner la clave de Evolution en el frontend**: nada de
  `VITE_EVOLUTION_API_KEY` (ni URL/instancia) en Vercel. Todo lo que
  empieza con `VITE_` se publica en el navegador de cualquiera.
- No pedir ni pegar claves por chat. Las claves se ponen directo en
  Supabase (secretos de Edge Functions) y en el servidor Evolution.

## Para conectar el bot 24/7 (paso físico de Edgar)

Ya existen en el repo las Edge Functions `evolution-webhook` y
`whatsapp-outbox-worker` (ver `docs/BOT-WHATSAPP-SERVIDOR.md`). Falta:

1. **Servidor Evolution corriendo de forma permanente** (hospedaje a
   decisión de Edgar) con una instancia para la clínica.
2. **Escanear el QR** de esa instancia con el WhatsApp del número de la
   clínica (55 7958 0706), igual que vincular WhatsApp Web. Esto solo
   puede hacerlo quien tiene el teléfono de la clínica.
3. Poner los secretos **en Supabase** (Edge Functions → Secrets), nunca
   en Vercel ni en el repo. Solo nombres, valores los pone Edgar ahí:
   - `EVOLUTION_API_URL`
   - `EVOLUTION_API_KEY`
   - `EVOLUTION_INSTANCE`
   - `EVOLUTION_WEBHOOK_SECRET`
4. Apuntar el webhook de Evolution a la Edge Function
   `evolution-webhook` con el header `x-webhook-secret`, según
   `docs/BOT-WHATSAPP-SERVIDOR.md`.
5. Ya verificado el envío real desde servidor, poner en Vercel
   `VITE_WHATSAPP_SERVER_BOT_ENABLED=true` (no es un secreto: solo
   anuncia «ya está en servidor» y apaga el bot del navegador para no
   responder dos veces) y retirar cualquier `VITE_EVOLUTION_*` que
   existiera, rotando esa clave.

Hasta completar esos pasos, el estado honesto es `bandeja` y la app lo
dice así.
