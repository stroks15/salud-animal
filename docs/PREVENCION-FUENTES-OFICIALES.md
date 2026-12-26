# Catálogo de prevención — Clínica Veterinaria Salud Animal (México)

Investigación de fuentes oficiales para codificar en TypeScript. Fecha de consulta: 2026-12-26.
Todo en español. Esto es un catálogo de referencia clínica, **no sustituye** el criterio del médico
veterinario ni la etiqueta del producto registrado en México (verificar registro/disponibilidad local,
sobre todo influenza canina, Lyme y productos de conejo/hurón).

## Fuentes oficiales consultadas

| Sigla | Documento | URL |
|---|---|---|
| WSAVA 2024 | Squires et al., *2024 guidelines for the vaccination of dogs and cats*, J Small Anim Pract 2024 (DOI 10.1111/jsap.13718) | https://onlinelibrary.wiley.com/doi/10.1111/jsap.13718 |
| AAHA Canina 2022 (+act. 2024) | 2022 AAHA Canine Vaccination Guidelines; actualización 2024: leptospirosis pasa a core | https://www.aaha.org/resources/2022-aaha-canine-vaccination-guidelines/recommendations-for-core-and-noncore-canine-vaccines/ |
| AAHA Canina Tabla 2 | Core and Noncore Vaccines for Dogs (PDF) | https://www.aaha.org/wp-content/uploads/globalassets/02-guidelines/2022-aaha-canine-vaccination-guidelines/resources/2022-aaha-core-and-noncore-vaccines-for-dogs.pdf |
| AAHA/AAFP Felina 2020 | 2020 AAHA/AAFP Feline Vaccination Guidelines | https://www.aaha.org/resources/2020-aahaaafp-feline-vaccination-guidelines/ |
| AAHA/AAFP Felina tabla | Feline Vaccination Schedule for General Practice (PDF) | https://www.aaha.org/wp-content/uploads/globalassets/02-guidelines/feline-vaccination-guidlines/feline-vaccine-table.pdf |
| AAFP Retrovirus 2020 | 2020 AAFP Feline Retrovirus Testing and Management Guidelines (FeLV/FIV) | https://pmc.ncbi.nlm.nih.gov:443/articles/PMC11135720/ |
| AVMA | Vaccinations (para propietarios; principios core/no-core, plan individualizado) | https://www.avma.org/resources-tools/pet-owners/petcare/vaccinations |
| CAPC | General Guidelines for Dogs and Cats (parásitos internos/externos, gusano del corazón) | https://capcvet.org/guidelines/general-guidelines |
| ESCCAP | Guideline 01: Worm Control in Dogs and Cats, 7.ª ed., junio 2025 | https://www.esccap.org/uploads/docs/ag51r456_0778_ESCCAP_GL1__English_2026_v23.pdf |
| NOM-011-SSA2-2011 (México) | Prevención y control de la rabia humana y en perros y gatos (DOF) | https://dof.gob.mx/nota_detalle.php%3Fcodigo%3D5223519%26fecha%3D08/12/2011 |
| AFA (hurones) | American Ferret Association, Vaccination Policy for Domestic Ferrets | http://Ferret.org/pdfs/health/VaccinationPolicy.pdf |

## Reglas clave que afectan el catálogo en México

1. **Rabia en México manda la NOM, no el esquema de EE. UU.** NOM-011-SSA2-2011: vacunar perros y
   gatos **desde el primer mes de edad** (~4 semanas), **revacunar a los 3 meses** (~12 semanas) y
   **después cada año de por vida** desde la última aplicación. Por eso en la tabla la rabia va
   anual, aunque AAHA/WSAVA admitan productos de 3 años donde la ley lo permita.
2. **Core universal perro (WSAVA 2024):** moquillo (CDV), adenovirus (CAV) y parvovirus (CPV-2).
   **Core universal gato:** panleucopenia (FPV), calicivirus (FCV) y herpesvirus-1 (FHV-1) = triple felina/FVRCP.
3. **Core condicional:** rabia donde es endémica/obligatoria (México: sí); **leptospirosis** donde es
   endémica, se conocen serogrupos y hay vacuna adecuada (WSAVA 2024) — AAHA la reclasificó a **core
   para todos los perros en su actualización 2024**; **FeLV** core en gatos <1 año y en adultos con
   acceso al exterior o que conviven con gatos con acceso al exterior, donde FeLV es endémica (WSAVA),
   y core <1 año / no-core >1 año según riesgo (AAHA/AAFP 2020).
4. **Serie inicial cachorro/gatito:** iniciar a las **6–8 semanas**, repetir **cada 2–4 semanas hasta
   las 16 semanas o más** (anticuerpos maternos interfieren; la última dosis debe caer ≥16 semanas).
   WSAVA 2024: **refuerzo a las 26 semanas o poco después** (sustituye esperar a los 12–16 meses);
   AAHA canina dice refuerzo **dentro del año** siguiente a la serie inicial. En el código se usa
   26 semanas (WSAVA, más reciente) y se deja nota de la variante AAHA.
5. **Adulto core viral:** no más seguido que **cada 3 años** (WSAVA/AAHA), salvo FCV/FHV en gatos de
   alto riesgo (hasta anual). La revisión anual sigue siendo recomendable aunque no toque vacuna core;
   en México la visita anual coincide con rabia (y leptospirosis/Bordetella si aplican).
6. **No-core = según estilo de vida/geografía/riesgo** (AVMA, AAHA, WSAVA): Bordetella, influenza
   canina, Lyme, Chlamydia felis, Bordetella felina. Su inmunidad dura ~1 año: refuerzo anual.
7. **FIV: no hay vacuna comercial en EE. UU./Canadá** (AAFP 2020); existe solo en pocos países,
   protección variable y hace positivos los tests de anticuerpos. **No codificarla como vacuna de
   rutina en México**; prevención = test, castración, interior, evitar peleas. Lo mismo aplica a
   no recomendar de rutina coronavirus canino, Giardia ni Microsporum (WSAVA: no recomendadas).
8. **Parásitos (CAPC ideal):** control **todo el año** de amplio espectro (gusano del corazón,
   intestinales zoonóticos, pulgas y garrapatas). Cachorros/gatitos: antihelmíntico desde las
   **2 semanas**, cada 2 semanas hasta iniciar el control mensual regular. Si no hay control
   continuo: cada 2 semanas hasta los 2 meses, mensual hasta los 6 meses y trimestral después;
   adultos 4 veces/año + coproparasitoscópico 2–4 veces/año.
9. **ESCCAP (riesgo):** 1–3 desparasitaciones/año **no** protegen suficiente. Interior estricto:
   1–2/año; perro con salidas/contacto: 4/año; caza/crudo/presa/caracoles o gato que sale/caza:
   4–12/año; riesgo desconocido: **al menos 4/año** o copro con la misma frecuencia. ESCCAP inicia
   cachorro a las 2 semanas y gatito a las **3 semanas**, cada 2 semanas hasta 2 semanas tras el
   destete y luego mensual hasta los 6 meses si persiste el riesgo (discrepancia menor con CAPC en
   gatitos: 2 vs 3 semanas; en código se deja 2 por CAPC y nota ESCCAP).

## Consideraciones raza / tamaño (sin inventar protocolos por raza)

- **Ninguna guía oficial (WSAVA/AAHA/AVMA) establece esquemas ni dosis distintas por raza.** La dosis
  vacunal es la de la etiqueta, **no se ajusta por peso**: no dar media dosis a perros miniatura
  (riesgo de falla vacunal); WSAVA 2024 y AAHA lo dicen expresamente.
- Sí hay evidencia de **más eventos adversos en perros pequeños** (estudios JAVMA con >1 millón y
  >4.5 millones de perros): riesgo mayor en <10 kg y máximo en ≤5 kg, y aumenta con **cada vacuna
  extra en la misma visita**. Razas con tasas más altas en esos estudios (observación, no protocolo):
  Dachshund, Pug, Boston Terrier, Bulldog Francés, Boxer, Chihuahua, Pinscher Miniatura.
- Medida práctica respaldada por AAHA: en perros pequeños o con antecedente de reacción, **reducir el
  número de vacunas por visita** (p. ej. diferir la no-core ~2 semanas tras la core) si no retrasa la
  protección ni la rabia obligatoria; observar tras vacunar. Espaciar por sistema sin criterio puede
  bajar cumplimiento: decidir caso por caso.
- **Antiparasitarios sí van por peso** (banda de peso de la etiqueta del producto); en gatos **nunca**
  productos con piretroides/permetrina de perro (tóxicos para gatos, ESCCAP). Collie/pastores y
  mutación MDR1: usar solo productos/ dosis de etiqueta y verificar principios activos sensibles con
  el veterinario (precaución de producto, no cambio de calendario).
- Tamaño/raza **no** cambia edad de inicio ni intervalos del catálogo; sí puede cambiar la *decisión*
  no-core por estilo de vida (p. ej. perro que va a guardería/pensión, caza, nada en agua estancada).

## Tabla estructurada (lista para codificar)

Campos: `especie, nombre, tipo, edadInicioSemanas, refuerzo, frecuencia, riesgo, fuente`.
`tipo`: core | core-condicional | no-core | no-recomendada | desparasitacion-interna |
desparasitacion-externa | preventivo | prueba. `edadInicioSemanas: null` = según etiqueta/riesgo.

| especie | nombre | tipo | edadInicioSemanas | refuerzo | frecuencia | riesgo | fuente |
|---|---|---|---:|---|---|---|---|
| perro | Moquillo + Adenovirus + Parvovirus (CDV/CAV/CPV-2, combinada ± parainfluenza) | core | 6 | Serie cada 2–4 sem hasta ≥16 sem (mín. 3 dosis 6–16 sem AAHA); refuerzo a las 26 sem (WSAVA) o dentro del año (AAHA) | Cada 3 años en adulto | Todos los perros, cualquier estilo de vida | WSAVA 2024 / AAHA 2022 |
| perro | Rabia | core | 4 | Revacunar a los 3 meses (~12 sem) | Anual de por vida (NOM México) | Obligatoria; zoonosis mortal | NOM-011-SSA2-2011 / WSAVA |
| perro | Leptospirosis 4 serovares | core-condicional | 12 | 2 dosis 2–4 sem aparte; refuerzo dentro del año | Anual | Endémica/zoonótica; agua, roedores, fauna; AAHA 2024: core todos | AAHA 2024 / WSAVA 2024 |
| perro | Bordetella bronchiseptica intranasal/oral (± parainfluenza) | no-core | 3 | Dosis única (edad según producto, 3–8 sem) | Anual; valorar 6 meses si riesgo alto/pensión | Pensión, guardería, adiestramiento, exposiciones | AAHA 2022 / WSAVA 2024 |
| perro | Bordetella bronchiseptica parenteral | no-core | 8 | 2 dosis 2–4 sem aparte | Anual | Igual que arriba, si no se usa vía mucosa | AAHA 2022 / WSAVA 2024 |
| perro | Influenza canina H3N8/H3N2 | no-core | 6 | 2 dosis 2–4 sem aparte; refuerzo dentro del año | Anual | Convivencia densa, pensión, viajes; verificar disponibilidad en México | AAHA 2022 / WSAVA 2024 |
| perro | Lyme (Borrelia burgdorferi) | no-core | 8 | 2 dosis 2–4 sem aparte; refuerzo dentro del año | Anual, antes de temporada de garrapatas | Solo zonas endémicas/viaje; baja prioridad en Nezahualcóyotl/CDMX | AAHA 2022 / WSAVA 2024 |
| perro | Coronavirus canino / Giardia / Microsporum | no-recomendada | null | — | No de rutina | Evidencia insuficiente (WSAVA) | WSAVA 2024 |
| gato | Triple felina FVRCP (FPV + FHV-1 + FCV) | core | 6 | Cada 2–4 sem hasta 16–20 sem; refuerzo a los 6 meses (26 sem) | Cada 3 años; FCV/FHV hasta anual si alto riesgo | Todos los gatos, incluso interior | WSAVA 2024 / AAHA-AAFP 2020 |
| gato | Rabia | core | 4 | Revacunar a los 3 meses (~12 sem) | Anual de por vida (NOM México) | Obligatoria; zoonosis mortal | NOM-011-SSA2-2011 / WSAVA |
| gato | Leucemia felina FeLV (<1 año) | core | 8 | 2 dosis 3–4 sem aparte, tras test negativo; refuerzo a los 12 meses | Ver fila adulto | Todos los gatitos/<1 año | AAHA-AAFP 2020 / WSAVA 2024 |
| gato | Leucemia felina FeLV (adulto >1 año) | no-core | 52 | Si nunca se vacunó: 2 dosis 3–4 sem aparte | Anual si exposición regular; cada 2–3 años si exposición menor; suspender si interior sin contacto | Sale, convive con gatos que salen o FeLV+/desconocidos | AAHA-AAFP 2020 / WSAVA 2024 |
| gato | Chlamydia felis | no-core | 8 | 2 dosis 3–4 sem aparte (según etiqueta) | Anual mientras dure el riesgo | Hogares/refugios multigato con enfermedad confirmada | AAHA-AAFP 2020 |
| gato | Bordetella bronchiseptica felina (intranasal) | no-core | 8 | Dosis única según etiqueta | Anual mientras dure el riesgo | Alta densidad: refugio/criadero | AAHA-AAFP 2020 |
| gato | FIV (inmunodeficiencia felina) | no-recomendada | null | — | No de rutina; sin vacuna comercial en Norteamérica | Prevención: test, interior, castración, evitar peleas | AAFP Retrovirus 2020 |
| perro | Desparasitación interna cachorro | desparasitacion-interna | 2 | Cada 2 sem hasta control mensual regular; sin control continuo: cada 2 sem hasta 2 meses, mensual hasta 6 meses | Trimestral después si no hay preventivo mensual | Toxocara/Ancylostoma zoonóticos; madre y camada a la vez | CAPC / ESCCAP 2025 |
| gato | Desparasitación interna gatito | desparasitacion-interna | 2 | Cada 2 sem hasta control mensual regular (ESCCAP: iniciar 3 sem); sin control: mensual hasta 6 meses | Trimestral después si no hay preventivo mensual | Toxocara cati, Dipylidium vía pulgas | CAPC / ESCCAP 2025 |
| perro | Desparasitación interna adulto | desparasitacion-interna | 26 | — | Ideal: preventivo amplio mensual todo el año; mínimo ESCCAP/CAPC según riesgo: interior 1–2/año, salidas 4/año, caza/crudo 4–12/año, desconocido ≥4/año | Según salidas, caza, dieta cruda, niños <5–6 años o inmunocomprometidos en casa (valorar mensual) | CAPC / ESCCAP 2025 |
| gato | Desparasitación interna adulto | desparasitacion-interna | 26 | — | Interior estricto 1–2/año; sale/caza 4–12/año; desconocido ≥4/año; o preventivo mensual todo el año | Exterior/caza = riesgo alto | CAPC / ESCCAP 2025 |
| perro | Pulgas y garrapatas (externa) | desparasitacion-externa | 8 | Según etiqueta del producto (edad/peso mínimo) | Todo el año, intervalo de etiqueta (mensual o trimestral según producto) | Ehrlichia/Anaplasma/Rickettsia según zona; todo el año en clima templado/cálido | CAPC |
| gato | Pulgas y garrapatas (externa) | desparasitacion-externa | 8 | Según etiqueta; nunca permetrina/piretroides de perro | Todo el año, intervalo de etiqueta | Incluso interior (pulgas entran con personas/perros) | CAPC / ESCCAP 2025 |
| perro | Gusano del corazón (Dirofilaria immitis) preventivo | preventivo | 8 | Iniciar a más tardar a las 8 sem; test anual en perros | Mensual todo el año (o inyectable según etiqueta) | Zonas con mosquitos/endémicas y viajes; CAPC: todos, todo el año | CAPC |
| gato | Gusano del corazón preventivo | preventivo | 8 | Test antes de iniciar y después según criterio | Mensual todo el año si riesgo/zona endémica | Sin tratamiento adulticida aprobado en gatos: prevención clave | CAPC |
| perro | Coproparasitoscópico | prueba | 6 | — | ≥4 veces el primer año; adulto ≥2/año (2–4/año sin control continuo) | Vigilancia aunque desparasite | CAPC |
| gato | Coproparasitoscópico | prueba | 6 | — | ≥4 veces el primer año; adulto ≥2/año (2–4/año sin control continuo) | Vigilancia aunque desparasite | CAPC |
| huron | Moquillo (CDV, vacuna licenciada para hurón) | core | 8 | Serie 8, 11 y 14 sem (3 dosis cada 3 sem); adulto sin historial: 2 dosis 3 sem aparte | Anual | Casi 100 % mortal en hurones; solo monovalente licenciada | AFA |
| huron | Rabia (hurón) | core | 12 | Dosis a las 12 sem | Anual (según ley/etiqueta) | Requerida en muchas jurisdicciones; verificar en México | AFA |
| conejo | Enfermedad hemorrágica viral RHDV2 (EHVC2) | core-condicional | 5 | Según producto autorizado (1 dosis o 2 según etiqueta) | Anual | Presente en México desde 2020; disponibilidad según SENASICA/Pronabive, confirmar con veterinario | SENASICA (vía literatura 2020–2023) |
| conejo | Mixomatosis | no-core | 5 | Según producto | Anual donde circule | No de rutina en México; solo si el veterinario lo indica | Literatura clínica; verificar disponibilidad |

Notas de codificación: edades de Bordetella/Chlamydia/Lyme/influenza varían por producto — guardar
`edadInicioSemanas` como mínimo orientativo y validar contra etiqueta del producto que use la clínica.
En adulto sin historial: perro core 2 dosis 2–4 sem aparte (AAHA >16 sem) y luego esquema adulto;
gato FVRCP 1–2 dosis 3–4 sem aparte según producto/historial.

## TypeScript listo para pegar

```ts
export type Especie = 'perro' | 'gato' | 'huron' | 'conejo';
export type TipoPrevencion =
  | 'core' | 'core-condicional' | 'no-core' | 'no-recomendada'
  | 'desparasitacion-interna' | 'desparasitacion-externa' | 'preventivo' | 'prueba';

export interface ItemPrevencion {
  id: string;
  especie: Especie;
  nombre: string;
  tipo: TipoPrevencion;
  edadInicioSemanas: number | null; // null = según etiqueta/riesgo
  refuerzo: string;
  frecuencia: string;
  riesgo: string;
  fuente: string; // URL oficial
}

const WSAVA = 'https://onlinelibrary.wiley.com/doi/10.1111/jsap.13718';
const AAHA_PERRO = 'https://www.aaha.org/resources/2022-aaha-canine-vaccination-guidelines/recommendations-for-core-and-noncore-canine-vaccines/';
const AAHA_GATO = 'https://www.aaha.org/resources/2020-aahaaafp-feline-vaccination-guidelines/';
const AAFP_RETRO = 'https://pmc.ncbi.nlm.nih.gov:443/articles/PMC11135720/';
const CAPC = 'https://capcvet.org/guidelines/general-guidelines';
const ESCCAP = 'https://www.esccap.org/uploads/docs/ag51r456_0778_ESCCAP_GL1__English_2026_v23.pdf';
const NOM_RABIA = 'https://dof.gob.mx/nota_detalle.php%3Fcodigo%3D5223519%26fecha%3D08/12/2011';
const AFA = 'http://Ferret.org/pdfs/health/VaccinationPolicy.pdf';

export const CATALOGO_PREVENCION: ItemPrevencion[] = [
  { id: 'perro-core-cdv-cav-cpv', especie: 'perro', nombre: 'Moquillo + Adenovirus + Parvovirus (CDV/CAV/CPV-2 ± parainfluenza)', tipo: 'core', edadInicioSemanas: 6, refuerzo: 'Serie cada 2–4 sem hasta ≥16 sem (mín. 3 dosis 6–16 sem); refuerzo a las 26 sem (WSAVA) o dentro del año (AAHA)', frecuencia: 'Cada 3 años en adulto', riesgo: 'Todos los perros', fuente: WSAVA },
  { id: 'perro-rabia', especie: 'perro', nombre: 'Rabia', tipo: 'core', edadInicioSemanas: 4, refuerzo: 'Revacunar a los 3 meses (~12 sem)', frecuencia: 'Anual de por vida (NOM México)', riesgo: 'Obligatoria; zoonosis mortal', fuente: NOM_RABIA },
  { id: 'perro-leptospirosis', especie: 'perro', nombre: 'Leptospirosis 4 serovares', tipo: 'core-condicional', edadInicioSemanas: 12, refuerzo: '2 dosis 2–4 sem aparte; refuerzo dentro del año', frecuencia: 'Anual', riesgo: 'Endémica/zoonótica; AAHA 2024 core para todos', fuente: AAHA_PERRO },
  { id: 'perro-bordetella-mucosa', especie: 'perro', nombre: 'Bordetella bronchiseptica intranasal/oral (± parainfluenza)', tipo: 'no-core', edadInicioSemanas: 3, refuerzo: 'Dosis única (edad 3–8 sem según producto)', frecuencia: 'Anual; valorar 6 meses si riesgo alto', riesgo: 'Pensión, guardería, adiestramiento, exposiciones', fuente: AAHA_PERRO },
  { id: 'perro-bordetella-parenteral', especie: 'perro', nombre: 'Bordetella bronchiseptica parenteral', tipo: 'no-core', edadInicioSemanas: 8, refuerzo: '2 dosis 2–4 sem aparte', frecuencia: 'Anual', riesgo: 'Convivencia con muchos perros', fuente: AAHA_PERRO },
  { id: 'perro-influenza', especie: 'perro', nombre: 'Influenza canina H3N8/H3N2', tipo: 'no-core', edadInicioSemanas: 6, refuerzo: '2 dosis 2–4 sem aparte; refuerzo dentro del año', frecuencia: 'Anual', riesgo: 'Convivencia densa/pensión/viajes; verificar disponibilidad en México', fuente: AAHA_PERRO },
  { id: 'perro-lyme', especie: 'perro', nombre: 'Lyme (Borrelia burgdorferi)', tipo: 'no-core', edadInicioSemanas: 8, refuerzo: '2 dosis 2–4 sem aparte; refuerzo dentro del año', frecuencia: 'Anual antes de temporada de garrapatas', riesgo: 'Solo zona endémica/viaje', fuente: AAHA_PERRO },
  { id: 'perro-no-recomendadas', especie: 'perro', nombre: 'Coronavirus canino / Giardia / Microsporum', tipo: 'no-recomendada', edadInicioSemanas: null, refuerzo: '—', frecuencia: 'No de rutina', riesgo: 'Evidencia insuficiente (WSAVA)', fuente: WSAVA },
  { id: 'gato-fvrcp', especie: 'gato', nombre: 'Triple felina FVRCP (FPV + FHV-1 + FCV)', tipo: 'core', edadInicioSemanas: 6, refuerzo: 'Cada 2–4 sem hasta 16–20 sem; refuerzo a los 6 meses (26 sem)', frecuencia: 'Cada 3 años; FCV/FHV hasta anual si alto riesgo', riesgo: 'Todos los gatos, incluso interior', fuente: WSAVA },
  { id: 'gato-rabia', especie: 'gato', nombre: 'Rabia', tipo: 'core', edadInicioSemanas: 4, refuerzo: 'Revacunar a los 3 meses (~12 sem)', frecuencia: 'Anual de por vida (NOM México)', riesgo: 'Obligatoria; zoonosis mortal', fuente: NOM_RABIA },
  { id: 'gato-felv-joven', especie: 'gato', nombre: 'Leucemia felina FeLV (<1 año)', tipo: 'core', edadInicioSemanas: 8, refuerzo: '2 dosis 3–4 sem aparte tras test negativo; refuerzo a los 12 meses', frecuencia: 'Ver adulto según riesgo', riesgo: 'Todos los gatitos/<1 año', fuente: AAHA_GATO },
  { id: 'gato-felv-adulto', especie: 'gato', nombre: 'Leucemia felina FeLV (adulto >1 año)', tipo: 'no-core', edadInicioSemanas: 52, refuerzo: 'Si nunca se vacunó: 2 dosis 3–4 sem aparte', frecuencia: 'Anual si exposición regular; cada 2–3 años si menor; suspender si interior sin contacto', riesgo: 'Sale o convive con gatos que salen/FeLV+/desconocidos', fuente: AAHA_GATO },
  { id: 'gato-chlamydia', especie: 'gato', nombre: 'Chlamydia felis', tipo: 'no-core', edadInicioSemanas: 8, refuerzo: '2 dosis 3–4 sem aparte según etiqueta', frecuencia: 'Anual mientras dure el riesgo', riesgo: 'Multigato con enfermedad confirmada', fuente: AAHA_GATO },
  { id: 'gato-bordetella', especie: 'gato', nombre: 'Bordetella bronchiseptica felina (intranasal)', tipo: 'no-core', edadInicioSemanas: 8, refuerzo: 'Dosis única según etiqueta', frecuencia: 'Anual mientras dure el riesgo', riesgo: 'Alta densidad: refugio/criadero', fuente: AAHA_GATO },
  { id: 'gato-fiv', especie: 'gato', nombre: 'FIV (inmunodeficiencia felina)', tipo: 'no-recomendada', edadInicioSemanas: null, refuerzo: '—', frecuencia: 'No de rutina; sin vacuna comercial en Norteamérica', riesgo: 'Prevención: test, interior, castración, evitar peleas', fuente: AAFP_RETRO },
  { id: 'perro-desparasitacion-cachorro', especie: 'perro', nombre: 'Desparasitación interna cachorro', tipo: 'desparasitacion-interna', edadInicioSemanas: 2, refuerzo: 'Cada 2 sem hasta control mensual; sin control: cada 2 sem hasta 2 meses, mensual hasta 6 meses', frecuencia: 'Trimestral después si no hay preventivo mensual', riesgo: 'Toxocara/Ancylostoma zoonóticos; tratar madre y camada', fuente: CAPC },
  { id: 'gato-desparasitacion-gatito', especie: 'gato', nombre: 'Desparasitación interna gatito', tipo: 'desparasitacion-interna', edadInicioSemanas: 2, refuerzo: 'Cada 2 sem hasta control mensual (ESCCAP inicia 3 sem); sin control: mensual hasta 6 meses', frecuencia: 'Trimestral después si no hay preventivo mensual', riesgo: 'Toxocara cati; Dipylidium vía pulgas', fuente: CAPC },
  { id: 'perro-desparasitacion-adulto', especie: 'perro', nombre: 'Desparasitación interna adulto', tipo: 'desparasitacion-interna', edadInicioSemanas: 26, refuerzo: '—', frecuencia: 'Ideal preventivo mensual todo el año; mínimo: interior 1–2/año, salidas 4/año, caza/crudo 4–12/año, desconocido ≥4/año', riesgo: 'Salidas, caza, dieta cruda, niños pequeños/inmunocomprometidos en casa', fuente: ESCCAP },
  { id: 'gato-desparasitacion-adulto', especie: 'gato', nombre: 'Desparasitación interna adulto', tipo: 'desparasitacion-interna', edadInicioSemanas: 26, refuerzo: '—', frecuencia: 'Interior 1–2/año; sale/caza 4–12/año; desconocido ≥4/año; o preventivo mensual todo el año', riesgo: 'Exterior/caza = riesgo alto', fuente: ESCCAP },
  { id: 'perro-externa', especie: 'perro', nombre: 'Pulgas y garrapatas', tipo: 'desparasitacion-externa', edadInicioSemanas: 8, refuerzo: 'Según etiqueta (edad/peso mínimo)', frecuencia: 'Todo el año, intervalo de etiqueta', riesgo: 'Enfermedades por garrapatas según zona', fuente: CAPC },
  { id: 'gato-externa', especie: 'gato', nombre: 'Pulgas y garrapatas', tipo: 'desparasitacion-externa', edadInicioSemanas: 8, refuerzo: 'Según etiqueta; nunca permetrina de perro', frecuencia: 'Todo el año, intervalo de etiqueta', riesgo: 'Incluso interior', fuente: CAPC },
  { id: 'perro-gusano-corazon', especie: 'perro', nombre: 'Gusano del corazón preventivo', tipo: 'preventivo', edadInicioSemanas: 8, refuerzo: 'Iniciar a más tardar a las 8 sem; test anual', frecuencia: 'Mensual todo el año', riesgo: 'Mosquitos/zona endémica/viajes; CAPC: todos todo el año', fuente: CAPC },
  { id: 'gato-gusano-corazon', especie: 'gato', nombre: 'Gusano del corazón preventivo', tipo: 'preventivo', edadInicioSemanas: 8, refuerzo: 'Test antes de iniciar y después según criterio', frecuencia: 'Mensual todo el año si riesgo/zona endémica', riesgo: 'Sin adulticida aprobado en gatos', fuente: CAPC },
  { id: 'perro-copro', especie: 'perro', nombre: 'Coproparasitoscópico', tipo: 'prueba', edadInicioSemanas: 6, refuerzo: '—', frecuencia: '≥4 veces primer año; adulto ≥2/año (2–4 sin control continuo)', riesgo: 'Vigilancia', fuente: CAPC },
  { id: 'gato-copro', especie: 'gato', nombre: 'Coproparasitoscópico', tipo: 'prueba', edadInicioSemanas: 6, refuerzo: '—', frecuencia: '≥4 veces primer año; adulto ≥2/año (2–4 sin control continuo)', riesgo: 'Vigilancia', fuente: CAPC },
  { id: 'huron-moquillo', especie: 'huron', nombre: 'Moquillo CDV (licenciada para hurón)', tipo: 'core', edadInicioSemanas: 8, refuerzo: 'Serie 8, 11 y 14 sem; adulto sin historial 2 dosis 3 sem aparte', frecuencia: 'Anual', riesgo: 'Casi 100 % mortal en hurones', fuente: AFA },
  { id: 'huron-rabia', especie: 'huron', nombre: 'Rabia (hurón)', tipo: 'core', edadInicioSemanas: 12, refuerzo: 'Dosis a las 12 sem', frecuencia: 'Anual según ley/etiqueta', riesgo: 'Verificar requisito en México', fuente: AFA },
  { id: 'conejo-rhdv2', especie: 'conejo', nombre: 'Enfermedad hemorrágica viral RHDV2', tipo: 'core-condicional', edadInicioSemanas: 5, refuerzo: 'Según producto autorizado', frecuencia: 'Anual', riesgo: 'Presente en México desde 2020; disponibilidad SENASICA/Pronabive', fuente: 'https://repositorio.xoc.uam.mx/jspui/handle/123456789/53930' },
  { id: 'conejo-mixomatosis', especie: 'conejo', nombre: 'Mixomatosis', tipo: 'no-core', edadInicioSemanas: 5, refuerzo: 'Según producto', frecuencia: 'Anual donde circule', riesgo: 'No de rutina en México', fuente: 'https://www.amipet.com.mx/especies/conejo' },
];
```

## Decisiones que debe confirmar la clínica antes de activar recordatorios

1. Refuerzo core a las **26 semanas (WSAVA)** vs dentro del año (AAHA): el catálogo usa 26 semanas.
2. Adulto core viral **cada 3 años** (evidencia) vs anual (práctica común en México): la rabia sí es
   anual por NOM; leptospirosis/Bordetella/influenza anuales si se aplican.
3. Leptospirosis como **core para todos** (AAHA 2024) o core-condicional por riesgo local.
4. Productos realmente disponibles/registrados en México para influenza, Lyme, hurón y conejo.
5. Desparasitación adulto: preventivo mensual todo el año (CAPC ideal) vs mínimo por riesgo (ESCCAP).
