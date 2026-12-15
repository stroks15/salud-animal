# POS y control antifraude — Adaptación al sistema React

> Adaptación del Prompt Maestro de la Clínica Veterinaria Salud Animal
> (`~/workspace/user/files/Prompt_maestro_de_la_cl_nica_0_9rid.md`) al
> sistema **React** (`stroks15/salud-animal`, https://salud-animal.vercel.app/,
> proyecto Supabase **"nextli"**).
>
> El Prompt Maestro fue escrito para el sistema **vanilla**
> (`stroks15/clinica-veterinaria-salud-animal`, proyecto `yfoemsuaerloshvubtpf`).
> **Nada de este PR se copió literal del vanilla**: todo se tradujo a las
> tablas, tipos y convenciones reales del React. Las migraciones vanilla
> 0001/0002/0003 **NO se aplican aquí**; su equivalente es
> `docs/migracion-0005-pos-antifraude-react.sql`.

---

## 1. Auditoría: qué YA existía en React y qué faltaba

### Ya existía (se preserva, no se toca)

| Área | Estado en React (main `f4806b9`) |
|---|---|
| Cobros / facturación | `CobrosView` (factura/recibo/ticket, IVA, descuento %, terminal MP con folio opcional, comprobantes, historial), `billingService.processCheckout`, `StoreBillingView` (importada en `App.tsx` pero no renderizada) |
| Catálogo | `ServiceCatalogItem` (`salud_animal_catalogo_servicios`) y `Product` (`salud_animal_productos`), precios editables en Inventario |
| Finanzas | `FinanceView` (P&L mensual, desglose por método, CSV) con `financeService` |
| Pagos a proveedores | `paymentService` (parciales) — **solo para facturas de proveedor, no para cuentas de pacientes** |
| Consulta | `NewConsultationView` (notas en un solo bloque de texto, receta opcional, adjuntos), `PrescriptionModal` (PDF A4 vertical, WhatsApp) |
| Agenda | `MedicalAppointment` con `source: 'whatsapp' \| 'pagina'` y `whatsappPhone` (solo en memoria; no se persistían) |
| Auth / RBAC | Login local/demo + Supabase Auth; roles `Administrador` / `Veterinario` / `Recepcion`; `rbacService` por módulo |
| Supabase | 15 tablas `salud_animal_*` + 12 vistas, RLS desactivado, anon key |

### Faltaba del Prompt Maestro (lo que implementa este PR)

- Cuentas/tickets POS ligadas a paciente con cargos automáticos; pagos
  mixtos y parciales por cuenta; descuentos/cortesías con motivo;
  inmutabilidad de cargos/pagos (hoy las notas clínicas **se pueden borrar**
  con `handleDeleteClinicalNote`).
- Turnos de caja, apertura con fondo, cierre ciego, retiros y cambio de
  turno; una sola caja física.
- Motivo de cancelación de más de 15 caracteres con contador en vivo y
  botón grande **"Borrar y cerrar"** que nunca borra (snapshot inalterable,
  mensaje neutro, solo visible para admin).
- Reporte de trabajadores (solo admin), reporte semanal, export CSV,
  marcado de sospechosos.
- Consulta: recuadros de síntomas y recomendaciones (no existían),
  próxima cita REAL vinculada (no fecha suelta), autocompletado de
  medicamentos en dos grupos, copiloto local sin costo con aviso de
  validación siempre visible.
- Receta auto-llenada con síntomas/diagnóstico/recomendaciones/próxima
  cita, veterinario que atendió (nombre + cédula dinámicos), formato
  media carta apaisada del PDF oficial.
- Vademécum de medicamentos, perfiles de trabajador, auditoría
  append-only con hash encadenado, RLS en tablas nuevas.

---

## 2. Mapeo vanilla → React de tablas

| Vanilla (Prompt Maestro) | React (nextli) | Nota |
|---|---|---|
| `clientes` | `salud_animal_tutores` | Ya existía |
| `mascotas` | `salud_animal_pacientes` | Ya existía |
| `citas` | `salud_animal_turnos_clinica` (+ `turnos_peluqueria`) | Ya existía; la migración 0005 añade `origen` y `whatsapp_phone` |
| `expedientes_medicos` | `salud_animal_consultas_clinicas` | Ya existía; la migración 0005 añade `sintomas`, `recomendaciones`, `proxima_cita_id` |
| `medicamentos` (JSONB en expedientes) | `salud_animal_pos_medicamentos` (nueva) | No existía tabla; el histórico en React es texto libre en `prescription`, no JSONB: no hay migración automática de histórico |
| `conceptos` | `salud_animal_pos_conceptos` (nueva) | Sembrada DESDE el catálogo React existente (ver §3) |
| `cuentas`, `cargos_cuenta`, `pagos_cuenta`, `descuentos_cuenta`, `movimientos_cuenta` | `salud_animal_pos_cuentas`, `salud_animal_pos_cargos_cuenta`, `salud_animal_pos_pagos_cuenta`, `salud_animal_pos_descuentos_cuenta`, `salud_animal_pos_movimientos_cuenta` (nuevas) | Prefijo `salud_animal_pos_*`; PK `VARCHAR(50)` como el resto del esquema React (no UUID) |
| `turnos_caja`, `cortes_caja`, `retiros_caja`, `cambios_turno` | `salud_animal_pos_turnos_caja`, `salud_animal_pos_cortes_caja`, `salud_animal_pos_retiros_caja`, `salud_animal_pos_cambios_turno` (nuevas) | Una sola caja: índice único parcial en la migración |
| `auditoria_eventos`, `registros_borrado`, `respaldos` | `salud_animal_pos_auditoria_eventos`, `salud_animal_pos_registros_borrado`, `salud_animal_pos_respaldos` (nuevas) | Hash SHA-256 con pgcrypto; RLS solo admin |
| `perfiles_trabajador` | `salud_animal_pos_perfiles_trabajador` (nueva) | `user_key TEXT` (usuario/correo del login React), no UUID |
| `servicios` | `salud_animal_catalogo_servicios` | Ya existía |
| `recibos` / `detalle_recibos` | `salud_animal_recibos` / `salud_animal_detalle_recibos` | Ya existían; NO se sustituyen: el POS crea cuentas y el comprobante fiscal sigue por `CobrosView` |

---

## 3. Qué se adaptó y qué NO se aplicó literalmente (y por qué)

### Adaptado

- **POS/caja** (`src/domain/posTypes.ts`, `posService.ts`, `posSupabase.ts`,
  `src/components/Billing/CajaView.tsx`): catálogo desde los servicios y
  productos que ya existen; cuentas ligadas a paciente con cargo automático
  de consulta al abrirse; pagos efectivo/terminal sin folio (últimos 4
  opcionales)/transferencia con referencia; mixtos y parciales; descuentos
  y cortesías con motivo; reversa/ajuste como única corrección; apertura
  con fondo; cierre ciego (contado primero, esperado y diferencia después);
  retiros y cambio de turno con doble confirmación.
- **Cancelación** (`CancelarConMotivoModal.tsx`): motivo con contador en
  vivo, "Aceptar" solo con más de 15 caracteres, botón grande "Borrar y
  cerrar" que guarda el snapshot y muestra "Registro cerrado".
- **Consulta** (`NewConsultationView.tsx` + `ConsultaCopilotoPanel.tsx`):
  recuadros de síntomas y recomendaciones; autocompletado en dos grupos con
  separador "Otras coincidencias"; copiloto local con las mismas 18
  presentaciones del vanilla, rangos de laboratorio y reglas; próxima cita
  real con horarios libres validados contra la agenda.
- **Receta** (`PrescriptionModal.tsx`): auto-llenado con síntomas,
  recomendaciones y próxima cita; banda azul, "RECETA", pie azul con
  teléfono/dirección/cédula; PDF en media carta apaisada (215,9 × 139,7 mm);
  nombre y cédula del veterinario que atendió (con la referencia del PDF
  oficial, MVZ. Efrén Chávez 1566897, solo si el veterinario no tiene
  cédula registrada).
- **Migración** (`docs/migracion-0005-pos-antifraude-react.sql`): 15 tablas
  nuevas con prefijo, RLS, triggers de inmutabilidad, hash encadenado,
  recálculo de cuenta, pago sin exceder saldo, anti-solapamiento de agenda,
  9 RPC `SECURITY DEFINER`, 2 vistas nuevas y actualización de las vistas
  de consultas y turnos. **ESCRITA, NO APLICADA.**
- **Reporte de trabajadores** (`ReporteTrabajadoresView.tsx`): historial
  por trabajador, filtros, resumen semanal, CSV, sospechosos. La
  exportación a PDF queda como seguimiento (ver §6).

### NO aplicado literalmente

- **`pos.js` / `consulta-mejoras.js` / `receta-print.js` vanilla**: son
  JavaScript para `admin.html`/`admin.js`, que no existen en React. Su
  lógica se reescribió en TypeScript (`posService.ts`,
  `copilotoService.ts`, componentes React). No se copió código vanilla.
- **Migraciones vanilla 0000–0003**: sus tablas (`clientes`, `citas`,
  `expedientes_medicos`, `conceptos` sin prefijo…) no existen en nextli.
  Aplicarlas tal cual rompería el esquema. Su equivalente es la 0005.
- **Semilla de conceptos en 0.00 para todo (P5)**: en React el catálogo
  YA tiene precios. La 0005 conserva los precios existentes y pone 0.00
  solo a los conceptos sin precio (y a los dos genéricos nuevos).
- **IDs UUID**: el esquema React usa `VARCHAR(50)` con ids generados en
  la app (`'srv-1'`, `'note-…'`). Las tablas POS siguen esa convención.
- **Usuarios por UUID de Auth**: el login React actual es local/demo sin
  UUID estable; los campos de usuario son `TEXT` (usuario/correo). Cuando
  se fusione la PR #3 (login usuario+contraseña con Supabase Auth), los
  `user_key` se podrán migrar a UUID de Auth.
- **RLS con anon key**: las políticas nuevas exigen sesión de Supabase
  Auth (`auth.role() = 'authenticated'`). Mientras la app entre con la
  anon key sin sesión, las escrituras POS son rechazadas y el frontend
  trabaja en modo local con aviso visible. No se desactivó RLS ni se
  abrieron las tablas nuevas a `anon` para no dejar la auditoría expuesta.

---

## 4. Decisiones P1–P12

| # | Estado |
|---|---|
| P1 Maestro invisible para Luis | **Resuelto en código (parcial)**: `MAESTRO_USERNAME = 'Dexterh4ck'`, `isMasterUsername`, `puedeVerUsuario`, `filtrarUsuariosVisibles` en `rbacService.ts`. **Falta aplicar el filtro** en `listLocalUsers()` / `UsersView` y el rechazo en `updateLocalUser` / `deleteLocalUser` / `changeLocalUserPassword` — no se hizo en este PR para no tocar los mismos archivos que la PR #3 abierta (login usuario+contraseña). Ver §6. |
| P2 Turnos sin horario fijo | Aplicada: el turno es un evento (botón de cambio de turno). |
| P3 Una sola caja física | Aplicada: sin `caja_id`; índice único parcial de un turno abierto; todos pueden cortar/retirar (la auditoría registra quién). |
| P4 Quién descuenta/cierra/retira | Aplicada: todos los roles; motivo obligatorio en descuentos; auditoría registra quién. |
| P5 Lista de precios | Aplicada con la adaptación del §3 (se conservan precios existentes; 0.00 solo sin precio). |
| P6 Cambio de turno con cuentas abiertas | **PENDIENTE** (Edgar). El cambio de turno hoy no cierra cuentas abiertas; la vista lo advierte. |
| P7 Umbral "monto alto" y cancelaciones/semana | **PENDIENTE** (Edgar). Provisional documentado: `UMBRAL_MONTO_ALTO_MXN = 1000` y 3 cancelaciones/semana. |
| P8 Folio de terminal | Aplicada: sin folio; últimos 4 opcionales. |
| P9 Respaldo: bucket y quién restaura | **PENDIENTE** (Edgar). La tabla `salud_animal_pos_respaldos` existe; la función programada (exportar a Storage privado + borrar lo anterior a 60 días) se crea cuando responda. |
| P10 Turno nocturno / urgencias 24 h | **PENDIENTE** (Edgar). |
| P11 Cortesía vs descuento | **PENDIENTE** (Edgar). Hoy ambos existen como tipos distintos con motivo obligatorio; la diferencia de regla entre ambos no está definida. |
| P12 Existencias de medicamentos | **PENDIENTE** (Edgar). El vademécum no descuenta existencias todavía; el trigger de existencia no negativa no se incluyó por eso. |

---

## 5. Migración 0005: cómo aplicarla (en el proyecto "nextli")

1. En el panel de Supabase del proyecto **nextli**, correr primero la
   consulta de solapamientos del §15.1 de la migración. Debe dar 0; si
   hay citas solapadas, resolverlas antes (el trigger anti-solapamiento
   rechazaría actualizarlas).
2. Ejecutar `docs/migracion-0005-pos-antifraude-react.sql` completo en
   el SQL Editor, en una sola transacción.
3. Correr las consultas de verificación del §15 (conteos, columnas nuevas,
   inmutabilidad, hash encadenado).
4. **No aplicar** en los proyectos vanilla (`yfoemsuaerloshvubtpf`) ni en
   el viejo (`yxjyqpnvgtkdaaukackt`): este archivo es solo para nextli.
5. Después de aplicarla, el POS deja de mostrar el aviso de "modo local"
   solo cuando la app entra con sesión de Supabase Auth (PR #3); con la
   anon key sin sesión, las escrituras seguirán rechazadas por RLS.

---

## 6. Seguimientos (no incluidos en este PR, documentados con precisión)

1. **`App.tsx` — 6 líneas**: `handleSaveFullConsultation` debería
   aceptar `sintomas`, `recomendaciones` y `proximaCitaId` en su `data` y
   copiarlos al construir `newNote`, y crear la cita de seguimiento con
   `insertMedicalAppointmentToSupabase` antes de guardar. Hoy
   `NewConsultationView` persiste esos campos con
   `actualizarConsultaClinicaReciente` (busca la consulta más reciente
   del paciente, con 4 reintentos): funciona, pero es un mecanismo de
   transición. No se tocó `App.tsx` en este PR por su tamaño y porque no
   se pudo correr el build aquí (ver §7).
2. **`supabaseService.ts` — persistir el origen de la cita**: la
   migración añade `origen` y `whatsapp_phone` a
   `salud_animal_turnos_clinica`, pero `insertMedicalAppointmentToSupabase`
   y `updateMedicalAppointmentInSupabase` no los envían todavía (la app
   guarda `source`/`whatsappPhone` solo en memoria). Son ~10 líneas en
   esas dos funciones + incluirlas en `fetchMedicalAppointmentsFromSupabase`.
3. **P1 — aplicar el filtro maestro** en `listLocalUsers()` y `UsersView`
   con `filtrarUsuariosVisibles`, y rechazar cambios sobre la cuenta
   maestra en `updateLocalUser`, `deleteLocalUser` y
   `changeLocalUserPassword` cuando quien actúa no es el maestro. Hacerlo
   DESPUÉS de fusionar la PR #3 para no chocar con ella.
4. **Exportación a PDF del reporte de trabajadores**: hoy solo CSV
   (reutiliza `utils/csvExport`). El PDF puede hacerse con `html2pdf.js`,
   ya dependencia del proyecto.
5. **Fase 5 — pruebas**: motivo de 15 vs 16 caracteres, trabajador sin
   permiso en el reporte, intento de editar auditoría (trigger), corte
   con diferencia, pago que excede saldo, "Borrar y cerrar" con snapshot
   completo, cambio de turno con cuentas abiertas (cuando responda P6).
   Las pruebas unitarias de la lógica pura ya están en
   `posService.test.ts` y `copilotoService.test.ts`.
6. **Proveedor de IA y presupuesto mensual (LLM opcional)**: pendiente de
   Edgar. El copiloto funciona sin costo con la base local.
7. **Versión limpia del PDF de receta**: el PDF entregado trae una mancha
   blanca difuminada bajo "24 HRS"; pedir a Edgar la versión limpia si la
   tiene.
8. **`StoreBillingView` sin uso**: está importada en `App.tsx` pero
   ningún módulo la renderiza. No se tocó en este PR; valorar si se
   elimina o se reutiliza como tienda dentro de Caja.

---

## 7. Verificación (estado real)

- **Build (`npm run build`) y tests (`npm test`) NO se corrieron en este
  entorno.** El checkout local del repo falló un control de riesgo de
  ejecución del entorno, por lo que no se ejecutó ningún comando de git,
  npm, tsc ni vitest dentro del contenido clonado. Antes de fusionar:
  correr `npm run build` y `npm test` en local o en CI y confirmar en
  verde. El repo no tiene GitHub Actions, así que la verificación es
  manual.
- **Verificado sin ejecutar código**:
  - `diff` de cada archivo modificado contra `main` (`f4806b9`): solo
    aparecen los cambios intencionales de este PR; ningún archivo
    existente perdió líneas salvo las sustituciones documentadas
    (encabezado de la receta, formato del PDF, consolidación del reseteo
    del formulario de consulta).
  - Revisión manual de tipos contra el `tsconfig` (`strict`, sin
    `noUncheckedIndexedAccess`, sin `noUnusedLocals`): las importaciones
    y los tipos nuevos cuadran con los archivos que ya existen
    (`supabaseService`, `agendaService`, `csvExport`, `config/clinic`).
  - Las pruebas nuevas (`posService.test.ts`, `copilotoService.test.ts`)
    cubren las reglas críticas (motivo 15 vs 16, cierre ciego, saldo,
    descuentos, borrado, doble confirmación, autocompletado, copiloto);
    deben correrse con `npm test` antes del merge.
  - La migración SQL es sintaxis PL/pgSQL estándar (pgcrypto, triggers,
    RPC `SECURITY DEFINER`); no se aplicó en ningún proyecto Supabase.

---

## 8. Archivos del PR

**Nuevos**

- `docs/migracion-0005-pos-antifraude-react.sql`
- `docs/POS-ANTIFRAUDE-REACT.md` (este archivo)
- `src/domain/posTypes.ts`
- `src/domain/services/posService.ts`
- `src/domain/services/posSupabase.ts`
- `src/domain/services/copilotoService.ts`
- `src/domain/services/posService.test.ts`
- `src/domain/services/copilotoService.test.ts`
- `src/components/Billing/CajaView.tsx`
- `src/components/Billing/CancelarConMotivoModal.tsx`
- `src/components/Billing/ReporteTrabajadoresView.tsx`
- `src/components/Patient/ConsultaCopilotoPanel.tsx`

**Modificados**

- `src/domain/types.ts` — `ClinicalNote`: `sintomas`, `recomendaciones`, `proximaCitaId`.
- `src/domain/services/rbacService.ts` — helpers P1 (maestro invisible).
- `src/components/Navigation/submodulesConfig.ts` — submódulos `caja-pos` y `reporte-trabajadores` en Cobros.
- `src/components/Billing/CobrosView.tsx` — ramas para los dos submódulos nuevos.
- `src/components/Patient/NewConsultationView.tsx` — síntomas, recomendaciones, copiloto, próxima cita, cargo POS automático.
- `src/components/Patient/PrescriptionModal.tsx` — auto-llenado, banda azul, media carta apaisada.

**No tocados**: `App.tsx`, `main`, PR #3 (`mejora-profesional-login-bot-agenda`),
ninguna migración en Supabase, ninguna contraseña.
