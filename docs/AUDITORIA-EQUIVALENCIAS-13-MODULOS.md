# Auditoría de equivalencias — 13 módulos del prompt de Edgar

Clínica Veterinaria Salud Animal · React `salud-animal` (base con Tablero de hoy)
Fecha de la auditoría: 2026-12-21 · Método: `grep` sobre el código real de `src/`
(sin contar archivos `*.test.*`) + revisión de las migraciones `docs/migracion-0005…0009`.
No se ejecutó nada contra producción; esto es solo lectura de código.

**Cómo leer la tabla**

- **Ya existe**: hay vista + servicio + persistencia reales en el código.
- **Parcial**: existe una parte usable, pero falta una pieza que el módulo
  completo de un sistema comercial sí trae.
- **Falta**: no hay modelo ni pantalla; lo que aparece en el código es solo
  texto, una categoría o una nota de «queda como propuesta».
- **Riesgo**: qué puede salir mal si se da por hecho o si se construye encima
  sin corregir antes.

| # | Módulo | Estado | Evidencia en el código real | Qué falta / Riesgo |
|---|--------|--------|------------------------------|--------------------|
| 1 | Tablero | **Ya existe** | `src/components/Dashboard/TableroDiarioView.tsx` (81 líneas) + `src/domain/services/tableroDiarioService.ts` (`resumirTableroDiario`). Tarjetas: citas de hoy, vacunas por atender, inventario en alerta, cuentas abiertas con adeudo, balance de hoy, alertas internas/cirugía; agenda de hoy debajo. Es la pantalla `inicio` en `App.tsx`. | Riesgo bajo: resume datos que la app ya cargó en el cliente; si una carga falla lo dice (p. ej. cuentas «No se pudieron leer de Caja»), no inventa cifras. La propia vista declara que lote/hospitalización/laboratorio/CFDI «no se simulan aquí». |
| 2 | Pacientes | **Ya existe** | `PatientProfileView.tsx` (1,790 líneas), `NewPatientModal.tsx`, `TutoresView.tsx`, `patientService.ts`, `tutorService.ts`, `SearchablePatientSelect.tsx`. Ficha con tutor, historial y evolución de peso, estado de cirugía con aviso WhatsApp, vacunas del paciente. Tablas `salud_animal_pacientes` / `salud_animal_tutores`. | Riesgo: la PK real es `uuid` (ver nota de tipos abajo); ids locales tipo `patient-…` no pueden viajar como FK. Sin expediente en PDF completo ni fusión de duplicados. |
| 3 | Agenda | **Ya existe** | `AgendaView.tsx` (1,520 líneas), `agendaService.ts`, `availabilityService.ts`. Agenda médica y de peluquería separadas, cambiar turno/cancelar con modal, exportación CSV de ambas agendas, anti-solape en BD (0005/0006), recordatorios. | Riesgo: una sola agenda médica global (anti-solape sin importar veterinario, decisión documentada en 0006); si algún día hay 2 veterinarios en paralelo, hay que rehacer esa regla. |
| 4 | Consulta | **Parcial** | `NewConsultationView.tsx` (600 líneas) + `ConsultaCopilotoPanel.tsx` + `copilotoService.ts` (autopredicciones en síntomas/recomendaciones/medicamento, rangos de hemograma de referencia). Campos: síntomas, notas/anamnesis/diagnóstico en texto, recomendaciones, próxima cita vinculada (`proxima_cita_id`), adjuntos (estudios/radiografías), receta al guardar. | Falta estructura SOAP/signos vitales como campos (temperatura, FC, FR van dentro del texto libre), diagnósticos codificados y plantillas por especie. Riesgo: el copiloto sugiere, no diagnostica (lo dice el propio código); no presentarlo como IA clínica validada. |
| 5 | Recetas PDF | **Ya existe** | `PrescriptionModal.tsx` (311 líneas): PDF automático con `html2pdf.js` en formato media carta apaisada (215.9×139.7 mm, como el PDF oficial), descarga al guardar la consulta y envío por enlace `wa.me` con el texto de la receta. Veterinario y cédula desde `salud_animal_pos_perfiles_trabajador` (0005). | Riesgo: si el veterinario no tiene cédula en su perfil, cae a la cédula de referencia del PDF oficial y lo advierte en pantalla; hay que registrar la cédula real de cada quien. El PDF se genera en el navegador (html2canvas): fidelidad depende del dispositivo. |
| 6 | POS / Caja | **Ya existe** | `CobrosView.tsx` (962), `CajaView.tsx` (1,404), `ConceptosPreciosView.tsx`, `ReporteTrabajadoresView.tsx`, `posService.ts`, `posSupabase.ts`. Turnos con fondo, cuentas por paciente, cargos, pagos mixtos/parciales, descuentos con motivo, reversa de cargos, retiros, cambio de turno con doble confirmación y corte ciego (fondo + efectivo − retiros). Migraciones 0005 + 0008 aplicadas. | Falta: devoluciones/reembolsos como flujo propio (hoy la reversa solo cubre cargos no cobrados de cuenta abierta; `posService.ts` lo dice explícito) y CFDI con PAC (no hay nada de timbrado en `src/`). Riesgo: umbrales antifraude provisionales sin confirmar por Edgar. |
| 7 | Inventario | **Parcial** | `StockControlView.tsx` (1,868 líneas), `inventoryService.ts`, `LowStockAlertModal.tsx`. Productos y servicios, stock y stock mínimo con alertas (entra al tablero), precios/costo, ajuste masivo por inflación, exportación CSV. Tabla `salud_animal_productos` (`nombre, categoria, precio_venta, costo, stock, stock_minimo`). | Falta todo el nivel lote: caducidad, FEFO, fracciones (ml/tableta), mermas y devolución al lote. `stock` es un entero agregado: no sabe de qué lote salió nada. La migración 0010 propuesta cubre este hueco sin aplicar. |
| 8 | Vacunas | **Ya existe** | `VaccinesView.tsx` (1,031 líneas), `vaccineService.ts`, `vaccineScheduleService.ts` (esquema: al día/próximos/vencidos/faltantes), registro de dosis con lote (`batch`), recordatorio por WhatsApp desde la vista. Tablas `salud_animal_vacunas_catalogo` / `salud_animal_dosis_vacunas`. | Riesgo: el lote de la dosis es texto libre, no descuenta inventario ni valida caducidad del frasco; con la 0010 podría ligarse a `lotes_inventario`. El recordatorio depende del estado de WhatsApp (módulo 11). |
| 9 | Hospitalización | **Falta** | `grep` de `hospitaliz\|internamiento\|medicaci` en `src/` solo devuelve 2 archivos: la nota del tablero («hospitalización con medicación programada… queda como propuesta separada, no se simulan aquí») y una nota del copiloto («Fluidoterapia IV… Requiere hospitalización»). No hay tabla, vista ni servicio. Lo más cercano es el estado de cirugía/recuperación del paciente. | Falta completo: internamientos, jaulas, órdenes de medicación con horario, registro de aplicaciones, cargos a la cuenta del POS. Cubierto como propuesta en la migración 0010 (sin aplicar); falta además toda la pantalla. |
| 10 | Laboratorio | **Falta** (estructurado) | Las menciones reales son: adjuntos de estudios en la consulta, categoría «laboratorio» en inventario/conceptos POS (`conceptosPosService.ts` detecta laboratorio/hemograma para clasificar el cargo) y rangos de referencia de hemograma en el copiloto. No hay órdenes ni resultados como datos. | Falta: orden de estudio, estado de la muestra, resultados por parámetro con rango y bandera (alto/bajo/crítico), entrega al tutor. Hoy el resultado vive como archivo adjunto o texto. Propuesta en la migración 0010. |
| 11 | WhatsApp | **Parcial** | `ChatPage.jsx` (1,925 líneas, bandeja estilo WhatsApp), `BotSimulatorView.tsx`, `RemindersView.tsx`, `whatsappBotService.ts`, `whatsappEstadoService.ts`, `reminderService.ts`, outbox y bot en 0004/0006. Enlaces manuales `wa.me` y botón de WhatsApp Web funcionando hoy. | Falta la conexión automática: sin servidor Evolution permanente + QR del teléfono de la clínica + secretos, no envía ni recibe solo; la app lo dice honesto («WhatsApp automático aún no conectado», nada se marca enviado hasta que salga). Riesgo: no venderlo como bot activo; el simulador no es el canal real. |
| 12 | Portal del tutor | **Parcial** | `PublicBookingPage.tsx` (952 líneas) en `/agendar` y `PublicAppointmentManagePage.tsx` en `/cita/…`, cargadas aparte sin montar el panel (`src/main.tsx`), `publicBookingService.ts` con feature flag `VITE_PUBLIC_BOOKING_ENABLED`, RPC públicas y token con hash en 0006, cliente provisional sin vincular paciente. | Es portal de **citas**, no portal del tutor completo: no hay cuenta del tutor, ni ver historial/recetas/resultados/vacunas de su mascota. Riesgo: está apagado por flag hasta que Edgar decida encenderlo; encenderlo exige verificar RPC y roles en producción antes. |
| 13 | Reportes | **Parcial** | `FinanceView.tsx` (289 líneas: pérdidas/ganancias por mes, cobros por método, gastos por categoría, cuentas por pagar), `ReporteTrabajadoresView.tsx`, exportación CSV (`src/utils/csvExport.ts`) en agenda, finanzas, inventario y trabajadores. | Falta: reportes clínicos (consultas por veterinario, vacunas aplicadas, hospitalización/laboratorio cuando existan), reporte de ventas por producto/concepto con rango libre y cualquier salida a PDF/Excel formateado. Riesgo: los CSV salen de datos cargados en el cliente; para cifras fiscales no sustituyen CFDI ni contabilidad. |

## Resumen

- **Ya existe (6):** tablero, pacientes, agenda, recetas PDF, POS/caja, vacunas.
- **Parcial (5):** consulta (sin SOAP estructurado), inventario (sin lotes),
  WhatsApp (manual, automático sin conectar), portal (solo citas, apagado por
  flag), reportes (financieros + CSV, sin clínicos).
- **Falta (2):** hospitalización y laboratorio estructurado. Ambos, junto con
  lotes/FEFO y devoluciones, son el objeto de la propuesta
  `docs/migracion-0010-hospitalizacion-lotes-laboratorio-devoluciones.sql`
  (**sin aplicar**; espera el sí de Edgar y el trabajo de pantalla).
- **Fuera de los 13 pero mencionado en el código:** CFDI con PAC no existe;
  el tablero lo declara como propuesta separada.

## Nota de tipos para cualquier migración nueva (verificado en 0005/0006)

- Las tablas preexistentes `salud_animal_pacientes`, `salud_animal_tutores`,
  `salud_animal_productos`, `salud_animal_consultas_clinicas`,
  `salud_animal_catalogo_servicios` y `salud_animal_recibos` tienen **PK
  `uuid`** en la base real. El `docs/esquema-supabase-salud-animal.sql` del
  repo (`VARCHAR(50)` + columnas en inglés) está desactualizado y **no** debe
  usarse para escribir FK.
- Las tablas POS de la 0005 (`salud_animal_pos_cuentas`,
  `salud_animal_pos_cargos_cuenta`, `salud_animal_pos_conceptos`, …) tienen
  PK `varchar(50)` porque el frontend genera ids legibles; toda FK hacia el
  POS es `varchar(50)` y toda FK hacia tablas preexistentes es `uuid`.
- Roles: `public.salud_animal_es_personal()` y
  `public.salud_animal_es_admin()` (0006) leen `app_metadata.role`
  (maestro/admin/administrador/master/veterinario/recepcion/staff). Nunca
  `user_metadata`.
- `salud_animal_productos.stock` es entero agregado; cualquier modelo de
  lotes con fracciones debe decidir cómo se refleja ahí (la 0010 lo deja
  como espejo redondeado y lo documenta como riesgo).

*Nota de auditoría: al momento de revisar existía en el árbol de trabajo un
archivo sin versionar `src/domain/services/herramientasClinicas.ts` (dosis por
peso, estado de caducidad, ticket térmico) de otro frente en curso; no se
contó como módulo existente porque aún no está integrado ni fusionado.*
