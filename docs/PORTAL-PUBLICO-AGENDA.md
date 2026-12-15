# Portal público, agenda única y alertas — Salud Animal

Estado: **PR #5 y PR #6 fusionados en `main` y desplegados en Vercel**
(merge del PR #6 `7d50aa1`, despliegue Ready verificado el 2026-12-15),
pero **portal y bot todavía no activos para clientes**. El portal sigue
detrás de `VITE_PUBLIC_BOOKING_ENABLED=false` hasta aplicar la migración
0006, cerrar RLS/`anon`, verificar usuarios reales y probar con citas de
ejemplo. No activar en producción sin aprobación de Edgar.

## Qué incluye

- `/agendar`: página pública sin login. Solo ve disponibilidad; agenda con
  confirmación automática, cliente provisional y folio.
- `/cita/<token>`: consultar, cancelar o reagendar con token + teléfono.
  El token en claro solo se devuelve al agendar; en base de datos va su
  hash SHA-256.
- Agenda única `salud_animal_turnos_clinica` para portal, veterinario y
  WhatsApp. Consulta de 60 minutos, lunes a sábado 08:00–19:00, último
  inicio 18:00, horizonte de 30 días, zona `America/Mexico_City`.
- Cancelar/reagendar en línea hasta 2 horas antes.
- Anti-solape real por intervalos en PostgreSQL (exclusion constraint),
  global para la única agenda médica, no solo fecha+hora exactas.
- Cliente nuevo provisional: no se vincula automáticamente por nombre o
  teléfono. Recepción verifica y vincula la ficha para evitar duplicados.
- Peluquería sigue separada de la agenda médica.
- Urgencia: crea alerta interna crítica inmediata y pide llamar al
  55 7958 0706; no promete un hueco normal.
- Panel interno de alertas persistentes en Clínica → Calendario, con
  Realtime y polling de respaldo. La agenda también se recarga por
  Realtime/polling cuando portal o WhatsApp crean/mueven citas.
- Flujo cita → **Iniciar consulta** → guardar consulta vinculada
  (`cita_id`) → receta/próxima cita/POS existentes. Al guardar, la cita
  atendida pasa a completada.
- Bot de WhatsApp fuera del navegador: ver
  `docs/BOT-WHATSAPP-SERVIDOR.md`.

## Archivos principales

| Archivo | Qué es |
|---|---|
| `src/components/Public/PublicBookingPage.tsx` | `/agendar` |
| `src/components/Public/PublicAppointmentManagePage.tsx` | `/cita/<token>` |
| `src/domain/services/publicBookingService.ts` | Validación y RPC públicas |
| `src/components/Alerts/InternalAlertsPanel.tsx` | Alertas del personal |
| `src/domain/services/internalAlertsService.ts` | Alertas + Realtime/polling |
| `docs/migracion-0006-portal-agenda-whatsapp.sql` | Migración 0006, **no aplicada** |
| `supabase/functions/evolution-webhook/` | Webhook Evolution |
| `supabase/functions/whatsapp-outbox-worker/` | Recordatorios/outbox |
| `vercel.json` | Rewrites de `/agendar` y `/cita/:token` |

## Orden seguro de activación (requiere a Edgar)

1. Hecho: PR #5 (integración PR #3 + PR #4) y PR #6 (portal/bot)
   fusionados en ese orden y desplegados; `/agendar` responde apagado.
2. Confirmar que la migración 0005 ya está aplicada y verificada en el
   proyecto Supabase correcto (`nextli`) antes de tocar la 0006.
3. Respaldo/branch de Supabase y ventana de baja actividad.
4. Revisar antes de aplicar la 0006:
   - estados y `source` legados en turnos;
   - solapes activos existentes (la migración aborta con detalle si hay);
   - dependencias de vistas;
   - que todo el personal tenga usuario real de Supabase Auth con rol en
     `app_metadata.role` (`admin`, `veterinario`, `recepcion`, etc.).
     Nunca usar `user_metadata.role` para permisos.
   - lecturas actuales con anon key o URLs públicas del bucket
     `veterinaria-archivos`: la 0006 cierra `anon` y vuelve privado el
     bucket; el frontend guarda rutas del bucket y genera signed URLs al abrir comprobantes/adjuntos; las URL públicas anteriores se resuelven a su ruta y se firman.
5. Aplicar `docs/migracion-0006-portal-agenda-whatsapp.sql` en producción
   solo con aprobación explícita. Revisar las verificaciones del final:
   solapes = 0, `anon` sin grants directos y solo RPC públicas, RLS activo.
6. Aplicar `docs/migracion-0007-gestion-usuarios-maestro.sql` (auditoría
   sin contraseñas + Realtime de tablas principales) y desplegar la Edge
   Function de usuarios con verificación JWT activada:
   `supabase functions deploy gestionar-usuarios`.
   Solo `app_metadata.role='maestro'` (Dexterh4ck) puede listar, crear,
   cambiar correo/contraseña/rol, activar/desactivar o eliminar usuarios
   desde la página; Carlos `admin` no puede. La función usa
   `SUPABASE_SERVICE_ROLE_KEY` solo en servidor.
7. Crear/verificar primero todos los usuarios reales (Carlos `admin`,
   Luis `admin`, Veterinario `veterinario`, Dexterh4ck `maestro` con
   correo real `dexterh4ck@gmail.com`; Carlos/Luis/Veterinario conservan
   `@salud-animal.mx`) y probar
   su acceso, incluida la gestión desde la cuenta maestra. Solo después
   poner en Vercel `VITE_DEMO_LOGIN=false` —con el demo apagado no
   autentican cuentas locales ni sesiones guardadas sin Supabase Auth y
   rol válido— y recién entonces `VITE_PUBLIC_BOOKING_ENABLED=true`.
8. Desplegar Edge Functions del bot/worker, configurar secretos de
   servidor, conectar WhatsApp por QR, webhook y cron. Ver
   `docs/BOT-WHATSAPP-SERVIDOR.md`.
9. Al activar el bot en servidor: poner
   `VITE_WHATSAPP_SERVER_BOT_ENABLED=true` para apagar el bot del
   navegador, retirar `VITE_EVOLUTION_API_KEY` del frontend y rotar la
   clave de Evolution que haya estado en el navegador.
10. Probar con citas de ejemplo: agendar, ver alerta, iniciar consulta,
   guardar consulta/receta/PDF, cancelar/reagendar con token, urgencia,
   WhatsApp y recordatorio. Solo después abrir el enlace a clientes.

## Sincronización en línea

La app recarga datos principales (pacientes/tutores, agenda médica y de
peluquería, consultas, cobros/recibos, inventario/productos, vacunas,
proveedores/gastos/pagos y alertas) por Realtime cuando las tablas están
en la publicación `supabase_realtime`, con polling cada 30 s y refresco al
recuperar foco/visibilidad/conexión. Si hay un formulario en edición, el
refresco se pospone hasta salir del campo. El encabezado muestra estado
en línea/sincronizando/sin conexión/error y hora de última sincronización.

## Seguridad

- `anon` solo ejecuta RPC públicas `SECURITY DEFINER` con `search_path`
  fijo; no lee tablas ni vistas `salud_animal_*`.
- Disponibilidad pública no expone pacientes ni tutores.
- Rate limit público por teléfono/acción, honeypot y aceptación de
  privacidad en el formulario.
- Idempotencia al agendar y en mensajes/outbox del bot para no duplicar.
- Secretos de Evolution/Supabase service role solo en Edge Functions,
  nunca en variables `VITE_*` ni en el repo.
