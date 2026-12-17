# Migración 0008 en partes para pegar en el SQL Editor

La migración completa `docs/migracion-0008-pos-rpc-faltantes.sql` tiene 914 líneas
(sha256 `d80e64bc48b5232f8991abb861ee9621ce3b341f12246d5bc8608a7db56c8ed9`).
Como el pegado completo se truncó, aquí está dividida en 4 partes. Al pegarlas en
orden, una tras otra en la **misma consulta** del SQL Editor de Supabase, se
reconstruye el archivo exacto (verificado por hash de la concatenación).

## Instrucción

1. Abre una consulta nueva en el SQL Editor del proyecto `nextli`.
2. Copia la parte 1 completa y pégala.
3. Sin borrar nada, pega la parte 2 al final, luego la parte 3 y luego la parte 4,
   siempre en la misma consulta y en ese orden.
4. Guarda como snippet **«12»** y **no presiones Run**.
5. Avisa para que se verifique que quedaron las 914 líneas antes de ejecutar.

Ninguna parte se ejecuta por separado.

## Partes

| Parte | Líneas del original | Primera línea | Última línea con contenido |
|---|---|---|---|
| `parte-1.sql` | 1–236 | `-- ============================================================================` | `$$;` (línea 235; la 236 es en blanco) |
| `parte-2.sql` | 237–445 | `create or replace function public.salud_animal_pos_reversar_cargo(` | `$$;` (línea 444; la 445 es en blanco) |
| `parte-3.sql` | 446–691 | `-- ============================================================================` | `$$;` (línea 690; la 691 es en blanco) |
| `parte-4.sql` | 692–914 | `-- ============================================================================` | `--        public.salud_animal_pos_exigir_rol_pos();` (línea 914) |

La segunda línea de la parte 1 es
`-- MIGRACIÓN 0008 · POS: RPC faltantes y endurecimiento — PROPUESTA, SIN APLICAR`.
