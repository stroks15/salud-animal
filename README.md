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
Usuarios demo, contraseña **`SaludAnimal123`**:

| Usuario | Rol |
|---|---|
| Carlos (`carlos@salud-animal.mx`) | Administrador (todo, incluido Finanzas) |
| Luis (`luis@salud-animal.mx`) | Recepción (pacientes, peluquería, inventario, cobros, finanzas, WhatsApp, proveedores) |
| Veterinario (`veterinario@salud-animal.mx`) | Veterinario (pacientes, clínica, cobros, WhatsApp) |

Para uso real, desactiva el demo con `VITE_DEMO_LOGIN=false` y conecta
Supabase Auth (abajo).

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
3. Crea los usuarios en Supabase Auth con `user_metadata.role` en
   `Administrador`, `Veterinario` o `Recepcion`.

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
