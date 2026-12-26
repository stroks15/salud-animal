# Instalar la app, varios equipos y seguridad de sesión

Fecha: 2026-12-26. Alcance: React `salud-animal` (independiente del vanilla).

## 1) Instalar desde cualquier navegador, adaptada al equipo

Ya existía: `public/manifest.webmanifest`, `public/sw.js` (solo cachea
estáticos del mismo origen; nunca Supabase ni APIs) y registro del service
worker en producción en `src/main.tsx`.

Hueco encontrado: el manifest y el `apple-touch-icon` apuntan a
`/icons/icon-192.png` y `/icons/icon-512.png`, que **no existen** en
`public/`; sin iconos válidos Chrome/Android no ofrece instalar.

Se agrega:

- `src/domain/services/pwaService.ts`: detecta Android/iOS/escritorio,
  si ya está instalada y qué acción toca (aviso nativo o pasos).
- `src/components/Common/InstalarAppButton.tsx`: botón «Instalar app en
  este equipo» en el menú. Android/Chrome/Edge usan el aviso nativo
  (`beforeinstallprompt`); iPhone/iPad muestran los pasos de Safari
  (Compartir → Añadir a pantalla de inicio), porque iOS no ofrece aviso
  automático en ningún navegador. Si ya está instalada, lo dice.
- `public/icons/icon-maskable.svg`: icono adaptable (maskable).
- Pendiente de integración: generar `icon-192.png`/`icon-512.png` (PNG
  binarios; la subida por conector es de texto) o apuntar el manifest al
  SVG. Chrome acepta SVG en el manifest; iOS usa el PNG de
  `apple-touch-icon` o, si falta, una captura de la página.

Instalar no cambia login ni datos: es la misma página con icono y
pantalla completa. Sin conexión solo abre la cáscara cacheada; los datos
de la clínica nunca se cachean y requieren conexión y sesión.

## 2) Varios equipos / ubicaciones con sincronización inmediata

Sí: la misma cuenta puede abrirse en 2 o más equipos a la vez; todos leen
y escriben la misma base en Supabase. No hay límite de equipos en el
código actual.

Ya existía: Realtime en las 22 tablas principales + sondeo de respaldo
cada 30 s + refresco al recuperar foco/visibilidad/conexión, pospuesto si
se está editando un formulario (`src/App.tsx`,
`src/domain/services/syncService.ts`). Alertas internas con su propio
canal. Hospitalización/laboratorio refresca cada 30 s y al enfocar.

Se mejora (integración pendiente):

- Añadir las 9 tablas de la 0010 a `TABLAS_SINCRONIZACION` en el
  frontend y publicarlas en Realtime con la migración 0011 propuesta
  (sin aplicar): hospitalización, lotes, laboratorio y devoluciones se
  verán al instante en los demás equipos, no solo cada 30 s.
- Caja/POS abierta: refrescar su estado interno (turno, cuentas, pagos,
  retiros) ante cambios Realtime/sondeo sin pisar formularios en edición;
  hoy una Caja ya abierta puede requerir reingresar para ver lo de otro
  equipo.
- «Inmediata» honesto: Realtime suele tardar menos de 1 s; si el canal
  cae, el respaldo es el sondeo de 30 s y el refresco al volver a la
  pestaña. Sin conexión no se sincroniza nada hasta que vuelva la red.

## 3) Si comparten la clave o hay mal uso desde otro lugar

Ya existía: roles reales en `app_metadata` con RLS en servidor (el
frontend no manda), gestión de usuarios solo maestro con auditoría
(`salud_animal_auditoria_usuarios`), auditoría clínica/POS antifraude y
cierre de sesión que también cierra Supabase Auth.

Se agrega en el frontend:

- `SeguridadSesion`: cierre automático por inactividad configurable
  (nunca/5/10/15/30/60 min, por defecto 15) con aviso 60 s antes;
  muestra el equipo/navegador de la sesión y si antes entró otra persona
  en ese equipo; aviso de no compartir la clave.

Requiere servidor (migración 0011 propuesta, sin aplicar):

- Registro de sesiones/dispositivos por usuario, alerta a admin/maestro
  cuando una cuenta entra desde un equipo nuevo y revocación de
  sesiones desde la página.
- Sin geolocalización ni bloqueos inventados: el servidor no puede
  distinguir a la persona real de quien usa su clave compartida; solo
  puede detectar equipo nuevo, avisar, revocar y auditar. La defensa
  real: claves no compartidas, cambio de clave ante sospecha y revisión
  de auditoría.

## Qué necesita el sí de Edgar para producción

1. Aplicar la migración 0011 (Realtime 0010 + sesiones/dispositivos).
   Antes de ejecutarla, verificar columnas reales de
   `salud_animal_alertas_internas` contra el insert de alerta.
2. Subir los iconos PNG 192/512 (binarios) o aceptar manifest con SVG.
3. Fusionar el PR de esta fase y probar instalación y sincronización
   con dos equipos reales.
