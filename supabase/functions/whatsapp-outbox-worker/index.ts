/**
 * Edge Function: worker de la bandeja de salida de WhatsApp
 * (recordatorios de cita y respuestas del bot que no salieron).
 *
 * Desplegar SIN verificación JWT de Supabase (la autenticación es
 * WORKER_SECRET) y llamarla por cron cada 1–5 minutos:
 *   supabase functions deploy whatsapp-outbox-worker --no-verify-jwt
 *
 * Autenticación: header x-worker-secret: <WORKER_SECRET>
 *             o Authorization: Bearer <WORKER_SECRET>
 * Cuerpo opcional: { "limite": 20 } (1–100).
 *
 * Variables: WORKER_SECRET, EVOLUTION_API_URL, EVOLUTION_API_KEY,
 * EVOLUTION_INSTANCE, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Sin duplicados: salud_animal_claim_recordatorios crea/reclama los
 * recordatorios y salud_animal_claim_outbox reclama el resto con lease
 * (FOR UPDATE SKIP LOCKED). Cada fila se cierra con
 * salud_animal_completar_outbox usando su claim_token; reminder_sent_at
 * se marca solo cuando el recordatorio realmente se envió.
 * Ver docs/BOT-WHATSAPP-SERVIDOR.md.
 */

import {
  callRpc,
  normalizeOutboxRows,
  safeEqual,
  sendEvolutionText,
  type EvolutionConfig,
  type RpcClientConfig,
} from '../_shared/whatsappBotServer.ts';

function env(name: string): string {
  return Deno.env.get(name) ?? '';
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json({ ok: false, error: 'Método no permitido' }, 405);

  const workerSecret = env('WORKER_SECRET');
  const supabaseUrl = env('SUPABASE_URL');
  const serviceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const evolution: EvolutionConfig = {
    apiUrl: env('EVOLUTION_API_URL'),
    apiKey: env('EVOLUTION_API_KEY'),
    instance: env('EVOLUTION_INSTANCE'),
  };
  if (!workerSecret || !supabaseUrl || !serviceRoleKey || !evolution.apiUrl || !evolution.apiKey || !evolution.instance) {
    console.error('faltan variables de entorno del worker');
    return json({ ok: false, error: 'Configuración incompleta' }, 500);
  }

  const headerSecret = req.headers.get('x-worker-secret') ?? '';
  const auth = req.headers.get('authorization') ?? '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (!safeEqual(headerSecret, workerSecret) && !safeEqual(bearer, workerSecret)) {
    return json({ ok: false, error: 'No autorizado' }, 401);
  }

  let limite = 20;
  try {
    const body = (await req.json()) as { limite?: unknown };
    const parsed = Number(body?.limite);
    if (Number.isFinite(parsed) && parsed > 0) {
      limite = Math.min(Math.max(Math.floor(parsed), 1), 100);
    }
  } catch {
    // Sin cuerpo: se usa el límite por defecto.
  }

  const rpc: RpcClientConfig = { supabaseUrl, serviceRoleKey };

  // 1. Recordatorios: la RPC los crea si faltan (dedupe por cita+inicio)
  //    y devuelve las filas ya reclamadas para este worker.
  let filasRecordatorios;
  try {
    filasRecordatorios = normalizeOutboxRows(
      await callRpc(rpc, 'salud_animal_claim_recordatorios', {
        p_limite: limite,
        p_anticipacion_horas: 24,
        p_lease_seg: 120,
      })
    );
  } catch (err) {
    console.error('claim_recordatorios falló', err);
    return json({ ok: false, error: 'No se pudieron reclamar recordatorios' }, 502);
  }

  // 2. Resto de la bandeja: confirmaciones, cancelaciones, respuestas del
  //    bot que no salieron, etc.
  let filasOutbox;
  try {
    filasOutbox = normalizeOutboxRows(
      await callRpc(rpc, 'salud_animal_claim_outbox', {
        p_limite: limite,
        p_lease_seg: 120,
        p_tipos: null,
      })
    );
  } catch (err) {
    console.error('claim_outbox falló', err);
    return json({ ok: false, error: 'No se pudo reclamar la bandeja de salida' }, 502);
  }

  const vistas = new Set<string>();
  const unicas = [...filasRecordatorios, ...filasOutbox].filter((f) => {
    if (vistas.has(f.id)) return false;
    vistas.add(f.id);
    return true;
  });

  let enviados = 0;
  let fallidos = 0;
  for (const fila of unicas) {
    try {
      await sendEvolutionText(evolution, fila.telefono, fila.mensaje);
      await callRpc(rpc, 'salud_animal_completar_outbox', {
        p_outbox_id: fila.id,
        p_claim_token: fila.claimToken ?? null,
        p_exito: true,
        p_proveedor_mensaje_id: null,
        p_error: null,
      });
      enviados++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`envío outbox ${fila.id} falló`, err);
      fallidos++;
      try {
        // La RPC programa el reintento con espera creciente.
        await callRpc(rpc, 'salud_animal_completar_outbox', {
          p_outbox_id: fila.id,
          p_claim_token: fila.claimToken ?? null,
          p_exito: false,
          p_proveedor_mensaje_id: null,
          p_error: message.slice(0, 500),
        });
      } catch (marcarErr) {
        console.error(`marcar fallido ${fila.id} falló`, marcarErr);
      }
    }
  }

  return json({
    ok: true,
    recordatorios: filasRecordatorios.length,
    reclamados: unicas.length,
    enviados,
    fallidos,
  });
});
