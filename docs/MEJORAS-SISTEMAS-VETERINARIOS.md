# Mejoras desde sistemas veterinarios comerciales

Referencias revisadas: Sami Vet, QVET, ezyVet, Vetspire, Shepherd, Provet, Digitail, IDEXX Neo e Instinct. Skills locales de clínica ya auditadas: Supabase, Supabase Postgres, React y diseño web; mandan las reglas locales.

## Equivalencias

| Función comercial | Estado en Salud Animal | Siguiente paso |
|---|---|---|
| Tablero diario / negocio | **Nuevo en este PR**: citas hoy, vacunas, stock, cuentas abiertas/adeudo, balance hoy, alertas/cirugía | Resumen nocturno por correo/WhatsApp cuando canal esté conectado |
| Hospitalización y medicación | Solo estado de cirugía | Migración propuesta abajo; no simular sin esquema |
| POS cuentas/abonos | Ya existe | Devoluciones con reingreso y nota de crédito |
| Inventario stock mínimo | Ya existe y entra al tablero | Lotes/caducidad/FEFO/fracciones con migración |
| Laboratorio rangos/evolución | Adjuntos e interpretación parcial | Captura estructurada por analito |
| Recordatorios WhatsApp | Bandeja/wa.me y bot en código | Evolution/API oficial y QR |
| App/portal dueño | Agenda pública `/agendar` apagada | Portal autenticado/PWA |
| CFDI 4.0 | No existe timbrado | PAC, CSD, cancelación, complemento de pago |

## Propuesta de migración separada (sin aplicar)

1. Hospitalización: internamientos, jaula/cama, ingreso/alta, órdenes de medicación por horario, aplicaciones, signos vitales, evolución y cargos ligados a cuenta POS.
2. Inventario: lotes por producto, caducidad, FEFO, unidad compra/dispensación, fracciones ml/tableta, mermas y devolución al lote.
3. Laboratorio: órdenes, analitos, valor/unidad/rango por especie, estado y serie histórica.
4. Devoluciones: registro ligado a venta/cuenta, reingreso stock, reembolso/saldo a favor y nota de crédito.
5. CFDI: datos fiscales, PAC, XML/PDF, cancelación, egreso y complemento de pago.

Ninguna migración de producción ni clave externa se aplicó en este paquete.
