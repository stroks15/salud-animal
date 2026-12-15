/**
 * Edge Function: webhook de Evolution API (messages.upsert) para el bot
 * de WhatsApp de la Clínica Veterinaria Salud Animal.
 *
 * Desplegar SIN verificación JWT de Supabase (la autenticación es el
 * secreto compartido x-webhook-secret):
 *   supabase functions deploy evolution-webhook --no-verify-jwt
 *
 * Variables de entorno (secretos de la función, nunca en el frontend):
 *   EVOLUTION_WEBHOOK_SECRET, EVOLUTION_API_URL, EVOLUTION_API_KEY,
 *   EVOLUTION_INSTANCE, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   BOT_ALERT_PHONE (opcional): WhatsApp del personal para alertas de urgencia.
 *
 * Ver docs/BOT-WHATSAPP-SERVIDOR.md para el contrato RPC (migración 0006).
 */

import {
  actionFailedReply,
  callRpc,
  createBotSession,
  enqueueOutbox,
  extractDateFromText,
  extractSession,
  isSundayIso,
  looksLikeSlotConflict,
  normalizeCitas,
  normalizeDisponibilidad,
  parseEvolutionWebhookMessages,
  parseStaffCommand,
  phoneFromRemoteJid,
  processServerMessage,
  safeEqual,
  sendEvolutionText,
  slotConflictResult,
  todayInClinicZone,
  type BotContext,
  type BotResult,
  type BotSession,
  type EvolutionConfig,
  type EvolutionMessage,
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

async function registrarUrgencia(
  rpc: RpcClientConfig,
  evolution: EvolutionConfig,
  telefono: string,
  mensaje: string,
  messageId: string,
  palabras: string[]
): Promise<void> {
  // Alerta interna en base de datos (tabla de alertas de la migración 0006).
  try {
    await callRpc(rpc, 'salud_animal_bot_registrar_urgencia', {
      p_telefono: telefono,
      p_mensaje: mensaje,
      p_idempotency_key: messageId,
    });
  } catch (err) {
    console.error('registrar_urgencia falló', err);
  }
  // Aviso inmediato al personal por WhatsApp, si hay número configurado.
  const alertPhone = env('BOT_ALERT_PHONE').replace(/\D/g, '');
  if (!alertPhone) return;
  const texto =
    `🚨 URGENCIA por WhatsApp\nCliente: ${telefono}\n` +
    `Mensaje: "${mensaje}"\nPalabras detectadas: ${palabras.join(', ') || '—'}\n` +
    'El bot ya le pidió llamar al 55 7958 0706 y venir a la clínica.';
  try {
    await sendEvolutionText(evolution, alertPhone, texto);
  } catch (err) {
    console.error('alerta de urgencia por WhatsApp falló; se encola', err);
    try {
      await enqueueOutbox(rpc, {
        tipo: 'mensaje',
        telefono: alertPhone,
        mensaje: texto,
        dedupeKey: `urgencia:${messageId}`,
      });
    } catch (enqueueErr) {
      console.error('encolar alerta de urgencia falló', enqueueErr);
    }
  }
}

async function ejecutarAccion(
  rpc: RpcClientConfig,
  telefono: string,
  messageId: string,
  sessionPrevia: BotSession,
  resultado: BotResult,
  ctx: BotContext
): Promise<BotResult> {
  const action = resultado.action;
  try {
    switch (action.type) {
      case 'ninguna':
        return resultado;
      case 'agendar':
        await callRpc(rpc, 'salud_animal_bot_agendar', {
          p_veterinario: 'Veterinaria',
          p_fecha: action.fecha,
          p_hora: action.hora,
          p_tutor_nombre: action.tutorNombre,
          p_tutor_telefono: telefono,
          p_mascota_nombre: action.mascotaNombre,
          p_especie: action.especie,
          p_raza: action.raza,
          p_motivo: action.motivo,
          p_notas: null,
          p_paciente_id: null,
          // La reclamación del mensaje ya evita reprocesar el mismo "sí";
          // la clave protege además contra reintentos de la RPC.
          p_idempotency_key: sessionPrevia.idempotencyKey ?? `bot:${messageId}`,
        });
        return resultado;
      case 'cancelar':
        await callRpc(rpc, 'salud_animal_bot_cancelar', {
          p_turno_id: action.citaId,
          p_folio: null,
          p_telefono: telefono,
          p_motivo: 'Cancelada por WhatsApp',
          p_forzar: false,
        });
        return resultado;
      case 'reagendar':
        await callRpc(rpc, 'salud_animal_bot_reagendar', {
          p_turno_id: action.citaId,
          p_folio: null,
          p_telefono: telefono,
          p_nueva_fecha: action.fecha,
          p_nueva_hora: action.hora,
          p_veterinario: null,
          p_forzar: false,
        });
        return resultado;
      case 'confirmar_recordatorio':
        await callRpc(rpc, 'salud_animal_bot_confirmar_cita', {
          p_cita_id: action.citaId,
          p_telefono: telefono,
        });
        return resultado;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`acción ${action.type} falló`, err);
    if (
      (action.type === 'agendar' || action.type === 'reagendar') &&
      looksLikeSlotConflict(message)
    ) {
      // Horario ocupado entre la consulta y el agendamiento: ofrecer libres.
      let freeSlots = ctx.freeSlots;
      try {
        const raw = await callRpc(rpc, 'salud_animal_disponibilidad_publica', {
          p_fecha: action.fecha,
        });
        freeSlots = normalizeDisponibilidad(raw);
      } catch (dispErr) {
        console.error('disponibilidad tras conflicto falló', dispErr);
      }
      return slotConflictResult(sessionPrevia, {
        ...ctx,
        freeSlots,
        freeSlotsDate: action.fecha,
      });
    }
    return { ...resultado, reply: actionFailedReply(), session: createBotSession() };
  }
}

interface ClaimMensaje {
  claimed?: boolean;
  mensaje_id?: string;
  claim_token?: string;
}

async function reclamarMensaje(
  rpc: RpcClientConfig,
  messageId: string,
  telefono: string,
  tipo: string
): Promise<ClaimMensaje> {
  return callRpc<ClaimMensaje>(rpc, 'salud_animal_bot_claim_mensaje', {
    p_proveedor: 'whatsapp',
    p_mensaje_externo_id: messageId,
    p_telefono: telefono,
    p_tipo: tipo,
    p_payload_hash: null,
    p_lease_seg: 120,
  });
}

async function completarMensaje(
  rpc: RpcClientConfig,
  claim: ClaimMensaje,
  resultado: string,
  error?: string
): Promise<void> {
  if (!claim.mensaje_id || !claim.claim_token) return;
  try {
    await callRpc(rpc, 'salud_animal_bot_completar_mensaje', {
      p_mensaje_id: claim.mensaje_id,
      p_claim_token: claim.claim_token,
      p_resultado: { resultado },
      p_error: error ?? null,
    });
  } catch (err) {
    console.error('completar mensaje falló', err);
  }
}

async function procesarMensaje(
  rpc: RpcClientConfig,
  evolution: EvolutionConfig,
  msg: EvolutionMessage
): Promise<string> {
  const telefono = phoneFromRemoteJid(msg.remoteJid);
  if (!telefono) return 'ignorado_grupo_o_invalido';

  const messageId =
    msg.messageId || `${msg.remoteJid}:${msg.timestamp}:${msg.text.slice(0, 80)}`;

  // Mensajes propios (fromMe): solo comandos de pausa del personal.
  if (msg.fromMe) {
    const comando = parseStaffCommand(msg.text);
    if (!comando) return 'ignorado_propio';
    const claim = await reclamarMensaje(rpc, messageId, telefono, 'comando_personal');
    if (!claim.claimed) return 'duplicado';
    try {
      if (comando.type === 'pausar') {
        await callRpc(rpc, 'salud_animal_bot_pausar_sesion', {
          p_telefono: telefono,
          p_minutos: comando.minutes,
          p_motivo: 'Atención humana por WhatsApp',
          p_pausada_por: 'personal_whatsapp',
        });
      } else {
        await callRpc(rpc, 'salud_animal_bot_reanudar_sesion', {
          p_telefono: telefono,
        });
      }
      const resultado = comando.type === 'pausar' ? 'pausado_por_personal' : 'reanudado_por_personal';
      await completarMensaje(rpc, claim, resultado);
      return resultado;
    } catch (err) {
      await completarMensaje(rpc, claim, 'error', err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  // Idempotencia: Evolution puede reenviar el mismo webhook.
  const claim = await reclamarMensaje(rpc, messageId, telefono, 'texto');
  if (!claim.claimed) return 'duplicado';

  let sesionClaim: ReturnType<typeof extractSession> | null = null;
  try {
    const sesionRaw = await callRpc(rpc, 'salud_animal_bot_claim_sesion', {
      p_telefono: telefono,
      p_canal: 'whatsapp',
      p_lease_seg: 120,
    });
    sesionClaim = extractSession(sesionRaw);
    const { session, pausada } = sesionClaim;

    const today = todayInClinicZone();

    let citas: BotContext['citas'] = [];
    try {
      citas = normalizeCitas(
        await callRpc(rpc, 'salud_animal_bot_consultar_por_telefono', {
          p_telefono: telefono,
          p_solo_futuras: true,
          p_limite: 10,
        })
      );
    } catch (err) {
      console.error('consultar citas por teléfono falló; se sigue sin citas', err);
    }

    const fechaCandidata = extractDateFromText(msg.text, today) ?? session.fecha;
    let freeSlots: string[] | null = null;
    let freeSlotsDate: string | undefined;
    if (fechaCandidata && fechaCandidata >= today && !isSundayIso(fechaCandidata)) {
      try {
        freeSlots = normalizeDisponibilidad(
          await callRpc(rpc, 'salud_animal_disponibilidad_publica', {
            p_fecha: fechaCandidata,
          })
        );
        freeSlotsDate = fechaCandidata;
      } catch (err) {
        console.error('disponibilidad falló; la RPC de agendar validará', err);
      }
    }

    const ctx: BotContext = { today, citas, freeSlots, freeSlotsDate };
    const resultado = processServerMessage(msg.text, session, ctx);

    // Urgencia: alerta siempre, aunque el chat esté pausado (atiende personal).
    if (resultado.isUrgent) {
      await registrarUrgencia(
        rpc,
        evolution,
        telefono,
        msg.text,
        messageId,
        resultado.matchedKeywords
      );
    }

    if (pausada || !sesionClaim.claimed) {
      // El personal atiende este chat o otro worker tiene la sesión:
      // el bot no responde ni avanza el flujo.
      const salida = resultado.isUrgent
        ? 'urgencia_en_pausa'
        : pausada
          ? 'pausado'
          : 'sesion_ocupada';
      await completarMensaje(rpc, claim, salida);
      return salida;
    }

    const final = await ejecutarAccion(rpc, telefono, messageId, session, resultado, ctx);

    if (sesionClaim.sesionId && sesionClaim.claimToken) {
      await callRpc(rpc, 'salud_animal_bot_actualizar_sesion', {
        p_sesion_id: sesionClaim.sesionId,
        p_claim_token: sesionClaim.claimToken,
        p_paso: final.session.step,
        p_contexto: final.session,
        p_estado: 'activa',
        p_liberar: true,
      });
    }

    let salida = 'respondido';
    try {
      await sendEvolutionText(evolution, telefono, final.reply);
    } catch (err) {
      console.error('envío de respuesta falló; se encola en outbox', err);
      await enqueueOutbox(rpc, {
        tipo: 'mensaje',
        telefono,
        mensaje: final.reply,
        dedupeKey: `respuesta:${messageId}`,
      });
      salida = 'encolado';
    }
    await completarMensaje(rpc, claim, salida);
    return salida;
  } catch (err) {
    // Liberar la sesión si quedó reclamada para no bloquear el chat 2 min.
    if (sesionClaim?.claimed && sesionClaim.sesionId && sesionClaim.claimToken) {
      try {
        await callRpc(rpc, 'salud_animal_bot_actualizar_sesion', {
          p_sesion_id: sesionClaim.sesionId,
          p_claim_token: sesionClaim.claimToken,
          p_paso: sesionClaim.session.step,
          p_contexto: sesionClaim.session,
          p_estado: 'activa',
          p_liberar: true,
        });
      } catch {
        // El lease vence solo; no tapar el error original.
      }
    }
    await completarMensaje(
      rpc,
      claim,
      'error',
      err instanceof Error ? err.message : String(err)
    );
    throw err;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json({ ok: false, error: 'Método no permitido' }, 405);

  const webhookSecret = env('EVOLUTION_WEBHOOK_SECRET');
  const supabaseUrl = env('SUPABASE_URL');
  const serviceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const evolution: EvolutionConfig = {
    apiUrl: env('EVOLUTION_API_URL'),
    apiKey: env('EVOLUTION_API_KEY'),
    instance: env('EVOLUTION_INSTANCE'),
  };
  if (!webhookSecret || !supabaseUrl || !serviceRoleKey || !evolution.apiUrl || !evolution.apiKey || !evolution.instance) {
    console.error('faltan variables de entorno del webhook');
    return json({ ok: false, error: 'Configuración incompleta' }, 500);
  }

  const recibido = req.headers.get('x-webhook-secret') ?? '';
  if (!safeEqual(recibido, webhookSecret)) {
    return json({ ok: false, error: 'No autorizado' }, 401);
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, error: 'JSON inválido' }, 400);
  }

  const mensajes = parseEvolutionWebhookMessages(payload);
  if (!mensajes.length) return json({ ok: true, procesados: 0, detalle: 'sin_mensaje_texto' });

  const rpc: RpcClientConfig = { supabaseUrl, serviceRoleKey };
  const resultados: string[] = [];
  for (const msg of mensajes) {
    try {
      resultados.push(await procesarMensaje(rpc, evolution, msg));
    } catch (err) {
      // 200 igualmente: reintentar el webhook reprocesaría mensajes ya
      // reclamados y la idempotencia los descartaría sin responder.
      console.error('error procesando mensaje', err);
      resultados.push('error');
    }
  }
  return json({ ok: true, procesados: mensajes.length, resultados });
});
