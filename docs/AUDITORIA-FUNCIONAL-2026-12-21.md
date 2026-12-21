# Auditoría funcional — 2026-12-21 (main c1cc65c)

| Módulo | Estado | Nota |
|---|---|---|
| Login/roles | Parcial | Sesión real por app_metadata; demo sigue encendido por defecto hasta crear Luis/Veterinario y apagarlo (decisión de Edgar, no se tocó). |
| Tablero de hoy | Funciona | Citas, vacunas, stock/caducidad, cuentas, balance, alertas. |
| Pacientes/tutores | Funciona | Ficha, historial, vacunas, cobros. |
| Agenda interna | Parcial | Anti-solape en cliente + base 0006; insert fallido puede dejar cita fantasma local. Portal sincronizado por RPC pero apagado. |
| Portal /agendar | Apagado | No activar sin sí; misma tabla que interna. |
| Consulta/copiloto | Funciona | Diferenciales automáticos, autopredicción, dosis validada, dictado editable. Corregido meloxicam gato mg/kg y retirada semilla paracetamol. |
| Receta PDF | Funciona | Atención rápida descarga sola; consulta nueva ofrece PDF; reimpresión desde historial. Corregido: sin cédula ya no imprime cédula ajena. |
| POS/caja | Parcial | Cuenta/cargo/pago mixto/cierre; optimista sin rollback ante rechazo RPC. Corregido corte ciego sin «Volver», NaN y descuento ≤ saldo. |
| Conceptos/precios | Parcial | Admin/maestro; Caja puede no reflejar desactivado/precio solo-concepto. |
| Inventario/lotes/FEFO/escáner | Funciona | 0010 aplicada; escáner con fallback manual. |
| Vacunas/carnet | Funciona | Vencidas/próximas y carnet PDF. |
| Hospitalización/lab/devoluciones | Funciona | Pantallas PR21 sobre 0010; tomas omitidas requieren RPC nueva. |
| WhatsApp | Parcial | Manual/bandeja honesta; automático sin conectar (Evolution/QR). |
| Usuarios maestro | Parcial | Función desplegada difiere del repo; falta crear Luis/Veterinario y verificar app_metadata. |
| Ajustes | Parcial | 0009 sin aplicar: borrador local. |
| Sincronización | Parcial | Realtime + polling 30 s + foco; vistas POS abiertas pueden requerir reingresar. |
| CFDI | Falta | Requiere PAC contratado. |

## Correcciones en este PR
Meloxicam felino 0.1 mg/kg (antes mg totales), semilla paracetamol retirada, receta sin cédula ajena, corte ciego inmutable tras revelar, montos NaN rechazados y descuento limitado al saldo pendiente.

## Pendientes que requieren decisión/prueba de Edgar
Crear Luis/Veterinario y apagar demo; prueba caja en vivo; activar portal/bot; aplicar 0009; PAC CFDI; RPC tomas omitidas; rollback optimista POS/agenda y Caja desde pos_conceptos (siguiente fase).
