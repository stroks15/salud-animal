/**
 * Servicio para operaciones con Evolution API (WhatsApp)
 */
// Sin credenciales por defecto: se configuran solo por variables de entorno (ver .env.example)
const DEFAULT_API_URL = '';
const DEFAULT_API_KEY = '';
const DEFAULT_INSTANCE = '';

const getEnv = () => {
  const serverBotEnabled = import.meta.env.VITE_WHATSAPP_SERVER_BOT_ENABLED === 'true';
  const apiUrl = import.meta.env.VITE_EVOLUTION_API_URL || DEFAULT_API_URL;
  const apiKey = import.meta.env.VITE_EVOLUTION_API_KEY || DEFAULT_API_KEY;
  const instance = import.meta.env.VITE_EVOLUTION_INSTANCE || DEFAULT_INSTANCE;
  return {
    apiUrl,
    apiKey,
    instance,
    serverBotEnabled,
    // Con bot en servidor, el navegador no debe usar ni necesitar la clave
    // de Evolution: la mensajería real vive en Edge Functions.
    configured: !serverBotEnabled && Boolean(apiUrl && apiKey && instance),
  };
};

function safeStringifyError(errorJson, errorText, status, statusText) {
  if (!errorJson) return errorText || `Error ${status}: ${statusText}`;

  const candidate = 
    errorJson.message ||
    errorJson.response?.message ||
    errorJson.response?.data?.message ||
    errorJson.response?.data ||
    errorJson.data?.message ||
    errorJson.error ||
    errorJson.reason;

  if (!candidate) {
    return typeof errorJson === 'object' ? JSON.stringify(errorJson) : String(errorJson);
  }

  if (typeof candidate === 'string') return candidate;
  if (Array.isArray(candidate)) {
    return candidate.map(c => typeof c === 'object' ? JSON.stringify(c) : String(c)).join(', ');
  }
  if (typeof candidate === 'object') {
    return JSON.stringify(candidate);
  }
  return String(candidate);
}

async function apiRequest(method, path, body = null) {
  const { apiUrl, apiKey, serverBotEnabled } = getEnv();
  if (serverBotEnabled) {
    throw new Error('El bot de WhatsApp está en servidor; el navegador no envía mensajes por Evolution.');
  }
  if (!apiUrl || !apiKey) {
    throw new Error('Faltan configurar las credenciales del servidor de mensajería.');
  }
  const cleanUrl = apiUrl.replace(/\/$/, '');
  const url = `${cleanUrl}${path}`;
  const headers = {
    apikey: apiKey,
    'Content-Type': 'application/json',
  };
  const options = { method, headers };
  if (body) options.body = JSON.stringify(body);
  const response = await fetch(url, options);
  if (!response.ok) {
    const errorText = await response.text();
    let errorJson;
    try { errorJson = JSON.parse(errorText); } catch (_) {}
    const messageStr = safeStringifyError(errorJson, errorText, response.status, response.statusText);
    throw new Error(messageStr);
  }
  return response.json();
}

let resolvedInstanceName = null;

async function getInstanceName() {
  const { instance } = getEnv();
  if (resolvedInstanceName) return resolvedInstanceName;
  if (instance && instance !== 'DEFAULT') {
    resolvedInstanceName = instance;
    return resolvedInstanceName;
  }

  try {
    const list = await apiRequest('GET', '/instance/fetchInstances');
    const instancesList = Array.isArray(list) ? list : (list?.value || []);
    if (instancesList.length > 0 && instancesList[0]?.name) {
      resolvedInstanceName = instancesList[0].name;
      return resolvedInstanceName;
    }
  } catch (err) {
    console.warn('Error resolviendo instancia activa:', err);
  }

  resolvedInstanceName = instance || '';
  return resolvedInstanceName;
}

export const evolutionService = {
  getConfig: () => getEnv(),
  async getConnectionState() {
    try {
      const instance = await getInstanceName();
      if (!instance) return 'close';
      const data = await apiRequest('GET', `/instance/connectionState/${encodeURIComponent(instance)}`);
      return data?.instance?.state || data?.connectionState?.state || 'close';
    } catch (err) {
      if (err.message?.toLowerCase().includes('not found')) return 'not_found';
      return 'close';
    }
  },
  async getConnectionStateFull() {
    const instance = await getInstanceName();
    return await apiRequest('GET', `/instance/connectionState/${encodeURIComponent(instance)}`);
  },
  async getQrCode() {
    const instance = await getInstanceName();
    const data = await apiRequest('GET', `/instance/connect/${encodeURIComponent(instance)}`);
    
    let rawBase64 = data?.base64 || 
                    data?.code?.base64 || 
                    data?.qrcode?.base64 || 
                    (typeof data?.qrcode === 'string' ? data.qrcode : '') ||
                    (typeof data?.code === 'string' && data.code.includes('base64') ? data.code : '');

    if (!rawBase64 && typeof data === 'object' && data !== null) {
      for (const val of Object.values(data)) {
        if (typeof val === 'string' && (val.startsWith('data:image') || val.length > 200)) {
          rawBase64 = val;
          break;
        } else if (val && typeof val === 'object') {
          for (const subVal of Object.values(val)) {
            if (typeof subVal === 'string' && (subVal.startsWith('data:image') || subVal.length > 200)) {
              rawBase64 = subVal;
              break;
            }
          }
        }
      }
    }

    let finalBase64 = rawBase64 || '';
    if (finalBase64 && !finalBase64.startsWith('data:')) {
      finalBase64 = `data:image/png;base64,${finalBase64}`;
    }

    return {
      base64: finalBase64,
      code: data?.code || data?.qrcode?.code || data?.pairingCode || '',
      raw: data
    };
  },
  async logoutInstance() {
    const instance = await getInstanceName();
    return await apiRequest('DELETE', `/instance/logout/${encodeURIComponent(instance)}`);
  },
  async fetchChats() {
    const instance = await getInstanceName();
    return await apiRequest('POST', `/chat/findChats/${encodeURIComponent(instance)}`, {});
  },
  /**
   * @param {string} remoteJid
   * @param {number} [page=1]
   * @param {number} [limit=50]
   * @param {string|null} [altJid=null]
   */
  async fetchMessages(remoteJid, page = 1, limit = 50, altJid = null) {
    const instance = await getInstanceName();
    const fetchForJid = async (jid) => {
      if (!jid) return [];
      try {
        const res = await apiRequest('POST', `/chat/findMessages/${encodeURIComponent(instance)}`, {
          where: { key: { remoteJid: jid } },
          limit,
          page,
        });
        return Array.isArray(res) ? res : (res?.messages?.records || res?.records || res?.data || []);
      } catch (err) {
        console.warn(`Error fetching messages for JID ${jid}:`, err);
        return [];
      }
    };

    if (altJid && altJid !== remoteJid) {
      const [list1, list2] = await Promise.all([
        fetchForJid(remoteJid),
        fetchForJid(altJid)
      ]);
      const map = new Map();
      [...list1, ...list2].forEach(m => {
        const id = m.key?.id || m.id;
        if (id && !map.has(id)) {
          map.set(id, m);
        }
      });
      return Array.from(map.values()).sort((a, b) => (a.messageTimestamp || 0) - (b.messageTimestamp || 0));
    }

    const list = await fetchForJid(remoteJid);
    return list.sort((a, b) => (a.messageTimestamp || 0) - (b.messageTimestamp || 0));
  },
  async sendTextMessage(number, text) {
    const instance = await getInstanceName();
    const cleanNum = String(number).endsWith('@g.us') ? number : String(number).replace(/\D/g, '');
    return await apiRequest('POST', `/message/sendText/${encodeURIComponent(instance)}`, {
      number: cleanNum,
      text,
    });
  },
  async sendMediaMessage(number, mediaBase64, mediatype, fileName, caption = '') {
    const instance = await getInstanceName();
    const cleanNum = String(number).endsWith('@g.us') ? number : String(number).replace(/\D/g, '');
    const formattedMedia = mediaBase64.startsWith('data:') ? mediaBase64 : `data:${mediatype === 'image' ? 'image/png' : 'application/pdf'};base64,${mediaBase64}`;
    return await apiRequest('POST', `/message/sendMedia/${encodeURIComponent(instance)}`, {
      number: cleanNum,
      mediaMessage: {
        mediatype,
        caption,
        media: formattedMedia,
        fileName,
      },
      media: formattedMedia,
      mediatype,
      caption,
      fileName,
    });
  },
  async sendAudioMessage(number, audioBase64) {
    const instance = await getInstanceName();
    const cleanNum = String(number).endsWith('@g.us') ? number : String(number).replace(/\D/g, '');
    const formattedAudio = audioBase64.startsWith('data:') ? audioBase64 : `data:audio/ogg;codecs=opus;base64,${audioBase64}`;
    return await apiRequest('POST', `/message/sendWhatsAppAudio/${encodeURIComponent(instance)}`, {
      number: cleanNum,
      audio: formattedAudio,
      audioMessage: { audio: formattedAudio },
    });
  },
  async markAsRead(remoteJid) {
    const instance = await getInstanceName();
    return await apiRequest('POST', `/chat/markMessageAsRead/${encodeURIComponent(instance)}`, {
      readMessages: [{ remoteJid }],
    });
  },
  async getBase64FromMediaMessage(messageKeyOrId) {
    const instance = await getInstanceName();
    let keyObj = {};
    if (typeof messageKeyOrId === 'string') {
      keyObj = { id: messageKeyOrId };
    } else if (messageKeyOrId?.key) {
      keyObj = messageKeyOrId.key;
    } else if (messageKeyOrId?.id) {
      keyObj = { id: messageKeyOrId.id };
    }
    return await apiRequest('POST', `/chat/getBase64FromMediaMessage/${encodeURIComponent(instance)}`, {
      message: { key: keyObj },
      convertToMp4: false,
    });
  },
};
