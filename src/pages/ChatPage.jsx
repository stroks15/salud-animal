import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { 
  Wifi, 
  WifiOff, 
  QrCode, 
  LogOut, 
  Search, 
  Send, 
  Mic, 
  Square, 
  Paperclip, 
  Image as ImageIcon, 
  FileText, 
  Check, 
  CheckCheck, 
  Clock, 
  User, 
  RefreshCw, 
  Play, 
  Pause, 
  X, 
  ChevronDown, 
  Sparkles, 
  Filter, 
  Phone, 
  Download, 
  AlertTriangle,
  Bot,
  MessageSquare,
  Volume2,
  FileCheck,
  CheckCircle2,
  AlertCircle,
  MoreVertical,
  Settings,
  Smartphone,
  ArrowLeft
} from 'lucide-react';

import { evolutionService } from '../services/evolutionService';
import {
  loadBotConfig,
  saveBotConfig,
  processBotMessage,
  createBotSession,
  DEFAULT_BOT_CONFIG,
} from '../domain/services/whatsappBotService';
import {
  findUpcomingAppointmentForPhone,
  hasReminderForAppointment,
} from '../domain/services/reminderService';
import { normalizeMxPhone } from '../domain/services/whatsappSyncService';
import { construirEnlaceWaMe, obtenerEstadoWhatsApp, TEXTO_WHATSAPP_WEB_MANUAL, URL_WHATSAPP_WEB } from '../domain/services/whatsappEstadoService';
import { cargarAjustesClinica } from '../domain/services/ajustesService';
import { formatChatTimestamp, extractMessageContent, resolveChatDisplayName, extractPhoneFromChat, getChatAvatarUrl } from '../utils/chatFormat';
import { findClientForPhone, normalizePhoneForMatching } from '../utils/phoneMatcher';

// Plantillas rápidas de WhatsApp: viven en la fuente única de ajustes
// (src/config/ajustesClinica.ts, español mexicano) y se leen del borrador
// local vigente de este dispositivo cada vez que se abre el menú, para
// que lo editado en Ajustes se vea sin recargar la página.
function obtenerPlantillasRapidas() {
  return cargarAjustesClinica().ajustes.whatsapp.plantillas.map((plantilla) => ({
    title: plantilla.titulo,
    text: plantilla.texto
  }));
}

// Estilo de fondo característico de WhatsApp Web (Fondo de garabatos/papel tapiz)
const WHATSAPP_WALLPAPER_STYLE = {
  backgroundColor: '#efeae2',
  backgroundImage: `url("data:image/svg+xml,%3Csvg width='120' height='120' viewBox='0 0 120 120' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%2000000' fill-opacity='0.045'%3E%3Cpath d='M20 25a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm45 50a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm40-35a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM35 95a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm50 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10z'/%3E%3Cpath d='M10 65a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm70-40a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-15 65a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'/%3E%3C/g%3E%3C/svg%3E")`,
};

// Datos de demostración cuando la API no está configurada o no devuelve chats
const DEMO_CHATS = [
  {
    id: '5493425123456@s.whatsapp.net',
    remoteJid: '5493425123456@s.whatsapp.net',
    pushName: 'Carlos Gómez',
    profilePicUrl: null,
    unreadCount: 2,
    lastMessage: {
      key: { remoteJid: '5493425123456@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Hola Dr., quería consultar por la vacuna de Firulais para esta semana.' },
      messageTimestamp: Math.floor(Date.now() / 1000) - 300
    }
  },
  {
    id: '5493425987654@s.whatsapp.net',
    remoteJid: '5493425987654@s.whatsapp.net',
    pushName: 'María Fernández',
    profilePicUrl: null,
    unreadCount: 0,
    lastMessage: {
      key: { remoteJid: '5493425987654@s.whatsapp.net', fromMe: true },
      message: { conversation: 'Perfecto María, el turno para el baño de Lola quedó agendado a las 16hs.' },
      messageTimestamp: Math.floor(Date.now() / 1000) - 7200
    }
  }
];

// --- Persistencia local del bot de WhatsApp y de los chats urgentes ---
const BOT_PROCESSED_STORAGE_KEY = 'salud_animal_whatsapp_bot_processed';
const URGENT_CHATS_STORAGE_KEY = 'salud_animal_whatsapp_urgent_chats';

/** Ids `remoteJid:msgId` ya procesados por el bot (sessionStorage: no se re-responde al recargar). */
function readProcessedBotIds() {
  try {
    const raw = sessionStorage.getItem(BOT_PROCESSED_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function persistProcessedBotIds(set) {
  try {
    const arr = Array.from(set).slice(-500);
    sessionStorage.setItem(BOT_PROCESSED_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // sessionStorage no disponible o lleno: el bot sigue funcionando en memoria.
  }
}

/** Mapa remoteJid -> { reason, at } de chats marcados como urgentes. */
function readUrgentChats() {
  try {
    const raw = localStorage.getItem(URGENT_CHATS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistUrgentChats(map) {
  try {
    localStorage.setItem(URGENT_CHATS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // localStorage no disponible: la marca vive solo en memoria.
  }
}

/** Fecha local actual en formato YYYY-MM-DD (para el contexto del bot). */
function getLocalToday() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function cloneBotConfig(config) {
  try {
    return JSON.parse(JSON.stringify(config || DEFAULT_BOT_CONFIG));
  } catch {
    return { ...(config || DEFAULT_BOT_CONFIG), messages: { ...((config || {}).messages || {}) } };
  }
}

// Campos editables de mensajes del bot. `altKeys` cubre variantes de nombre
// por si el motor del bot usa otra clave canónica: al guardar se escribe en
// la clave que ya exista en la configuración (o en la principal si no hay ninguna).
const BOT_MESSAGE_FIELDS = [
  { key: 'greeting', altKeys: ['welcome'], label: 'Saludo / Bienvenida', placeholder: 'Hola, gracias por escribir a Salud Animal...' },
  { key: 'askPet', altKeys: ['askPetName'], label: 'Preguntar mascota', placeholder: '¿Cómo se llama tu mascota?' },
  { key: 'askReason', altKeys: ['askMotive'], label: 'Preguntar motivo', placeholder: '¿Cuál es el motivo de la cita?' },
  { key: 'askDate', altKeys: [], label: 'Preguntar fecha', placeholder: '¿Para qué fecha quieres la cita?' },
  { key: 'askTime', altKeys: [], label: 'Preguntar hora', placeholder: '¿A qué hora te acomoda?' },
  { key: 'busySlot', altKeys: ['slotBusy'], label: 'Horario ocupado', placeholder: 'Ese horario ya está ocupado...' },
  { key: 'confirmation', altKeys: ['confirmBooking'], label: 'Confirmación de cita', placeholder: '¿Confirmas la cita para...?' },
  { key: 'bookingCreated', altKeys: ['appointmentCreated'], label: 'Cita creada', placeholder: '¡Listo! Tu cita quedó agendada...' },
  { key: 'urgent', altKeys: ['urgency'], label: 'Mensaje de urgencia', placeholder: 'Entendemos que es una urgencia...' },
  { key: 'hours', altKeys: ['openingHours'], label: 'Horarios de atención', placeholder: 'Nuestro horario de atención es...' },
  { key: 'services', altKeys: [], label: 'Servicios', placeholder: 'Estos son nuestros servicios...' },
  { key: 'prices', altKeys: [], label: 'Precios', placeholder: 'Nuestros precios son...' },
  { key: 'location', altKeys: ['address'], label: 'Ubicación', placeholder: 'Nos encontramos en...' },
  { key: 'defaultReply', altKeys: ['fallback', 'default'], label: 'Respuesta por defecto', placeholder: 'Gracias por tu mensaje...' },
  { key: 'unknownPet', altKeys: [], label: 'Mascota no registrada', placeholder: 'No encontré a tu mascota en nuestros registros...' },
];

function getBotMessage(config, field) {
  const messages = config?.messages || {};
  if (typeof messages[field.key] === 'string') return messages[field.key];
  for (const alt of field.altKeys || []) {
    if (typeof messages[alt] === 'string') return messages[alt];
  }
  return '';
}

function resolveBotMessageKey(config, field) {
  const messages = config?.messages || {};
  if (field.key in messages) return field.key;
  for (const alt of field.altKeys || []) {
    if (alt in messages) return alt;
  }
  return field.key;
}

function getBotUrgencyKeywords(config) {
  const list = config?.urgencyKeywords ?? config?.urgentKeywords ?? [];
  return Array.isArray(list) ? list : [];
}

function resolveBotKeywordsKey(config) {
  if (config && 'urgencyKeywords' in config) return 'urgencyKeywords';
  if (config && 'urgentKeywords' in config) return 'urgentKeywords';
  return 'urgencyKeywords';
}

/**
 * @param {{ patientsList?: any[], onOpenPatientProfile?: (client: any) => void, medicalAppointments?: import('../domain/types').MedicalAppointment[], vaccineDoses?: import('../domain/types').VaccineDosis[], onBotBookingComplete?: ((booking: any, chat: any) => void) | null, onBotUrgentDetected?: ((chat: any, matchedKeywords: string[]) => void) | null, onBotAppointmentUpdate?: ((action: { type: 'cancel' | 'reschedule' | 'confirm', appointmentId: string, date?: string, time?: string }) => void) | null, canConfigureBot?: boolean, readOnly?: boolean }} props
 */
export const ChatPage = ({ patientsList = /** @type {any[]} */ ([]), onOpenPatientProfile, medicalAppointments = /** @type {import('../domain/types').MedicalAppointment[]} */ ([]), vaccineDoses = /** @type {import('../domain/types').VaccineDosis[]} */ ([]), onBotBookingComplete = null, onBotUrgentDetected = null, onBotAppointmentUpdate = null, canConfigureBot = false, readOnly = false }) => {
  // Estado de configuración y conexión
  const [config, setConfig] = useState(() => evolutionService.getConfig());
  // Estado de WhatsApp en lenguaje para el personal (servidor / navegador
  // legado / bandeja de salida). Sin envío automático no hay aviso de
  // desarrollo ni pantalla QR muerta: se explica qué sí funciona.
  const estadoWhatsApp = useMemo(() => obtenerEstadoWhatsApp(), []);
  const enlaceWhatsAppClinica = construirEnlaceWaMe(
    cargarAjustesClinica().ajustes.clinica.whatsapp
  );
  const [connectionState, setConnectionState] = useState(() => {
    return sessionStorage.getItem('whatsapp_conn_state') || 'connecting';
  }); // 'open' | 'connecting' | 'close' | 'not_found'
  const [isLoadingState, setIsLoadingState] = useState(false);
  
  // Modal de QR
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrBase64, setQrBase64] = useState('');
  const [qrCountdown, setQrCountdown] = useState(30);
  const [isLoadingQr, setIsLoadingQr] = useState(false);

  // Modal de confirmación de logout
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  // Chats y Conversación Seleccionada
  const [chats, setChats] = useState([]);
  const [isLoadingChats, setIsLoadingChats] = useState(false);
  const [selectedChat, setSelectedChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);

  // Filtros y Búsqueda
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('todos'); // 'todos' | 'clientes' | 'no_leidos' | 'urgentes'

  // Bot de WhatsApp: configuración, sesiones por chat y mensajes ya procesados
  const [botConfig, setBotConfig] = useState(() => {
    try {
      return loadBotConfig() || DEFAULT_BOT_CONFIG;
    } catch (err) {
      console.warn('No se pudo cargar la configuración del bot:', err);
      return DEFAULT_BOT_CONFIG;
    }
  });
  const botSessionsRef = useRef(new Map());
  const processedBotMessagesRef = useRef(new Set(readProcessedBotIds()));
  const botProcessingRef = useRef(false);

  // Chats marcados como urgentes (localStorage: remoteJid -> { reason, at })
  const [urgentChats, setUrgentChats] = useState(() => readUrgentChats());

  // Modal de configuración del bot (solo Administrador)
  const [showBotConfigModal, setShowBotConfigModal] = useState(false);
  const [botConfigDraft, setBotConfigDraft] = useState(null);
  const [botConfigSavedMsg, setBotConfigSavedMsg] = useState('');

  // Input de Mensaje
  const [messageText, setMessageText] = useState('');
  const [showTemplatesDropdown, setShowTemplatesDropdown] = useState(false);
  const [isSending, setIsSending] = useState(false);

  // Grabadora de Nota de Voz
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);

  // Adjuntos de Medios
  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);

  // Lightbox para imágenes, avatares y caché de multimedia (imágenes, notas de voz, pdfs)
  const [lightboxImage, setLightboxImage] = useState(null);
  const [avatarErrors, setAvatarErrors] = useState({});
  const [mediaCache, setMediaCache] = useState({});

  const handleAvatarError = useCallback((id) => {
    if (!id) return;
    setAvatarErrors(prev => ({ ...prev, [id]: true }));
  }, []);

  const loadMediaForMessage = useCallback(async (msg) => {
    const msgId = typeof msg === 'string' ? msg : (msg?.key?.id || msg?.id);
    if (!msgId) return;

    setMediaCache(prev => {
      if (prev[msgId]?.loading || prev[msgId]?.base64) return prev;
      return { ...prev, [msgId]: { loading: true } };
    });

    const msgObj = typeof msg === 'object' ? msg : messages.find(m => (m.key?.id || m.id) === msgId);
    const isAudioMsg = !!(msgObj?.message?.audioMessage || msgObj?.messageType === 'audioMessage');
    const isDocMsg = !!(msgObj?.message?.documentMessage || msgObj?.messageType === 'documentMessage');
    const isImageMsg = !!(msgObj?.message?.imageMessage || msgObj?.messageType === 'imageMessage');

    const defaultMime = isAudioMsg ? 'audio/ogg' : (isDocMsg ? 'application/pdf' : 'image/jpeg');

    try {
      const inlineBase64 = msgObj?.message?.imageMessage?.base64 ||
        msgObj?.message?.audioMessage?.base64 ||
        msgObj?.message?.documentMessage?.base64;

      if (inlineBase64) {
        const formatted = inlineBase64.startsWith('data:') ? inlineBase64 : `data:${defaultMime};base64,${inlineBase64}`;
        setMediaCache(prev => ({
          ...prev,
          [msgId]: { base64: formatted, mimetype: defaultMime, loading: false, error: false }
        }));
        return;
      }

      const res = await evolutionService.getBase64FromMediaMessage(msgObj || msgId);
      let rawB64 = res?.base64 || res?.media || res?.base64Data || '';
      const mime = (res?.mimetype && res.mimetype !== 'application/octet-stream') ? res.mimetype : defaultMime;

      let finalBase64 = rawB64;
      if (finalBase64 && !finalBase64.startsWith('data:')) {
        finalBase64 = `data:${mime};base64,${finalBase64}`;
      }

      if (!finalBase64 && isImageMsg && msgObj?.message?.imageMessage?.jpegThumbnail) {
        finalBase64 = `data:image/jpeg;base64,${msgObj.message.imageMessage.jpegThumbnail}`;
      }

      setMediaCache(prev => ({
        ...prev,
        [msgId]: { base64: finalBase64, mimetype: mime, loading: false, error: !finalBase64 }
      }));
    } catch (err) {
      console.warn('Error cargando multimedia para mensaje:', msgId, err);
      let fallbackB64 = '';
      if (isImageMsg && msgObj?.message?.imageMessage?.jpegThumbnail) {
        fallbackB64 = `data:image/jpeg;base64,${msgObj.message.imageMessage.jpegThumbnail}`;
      }
      setMediaCache(prev => ({
        ...prev,
        [msgId]: { base64: fallbackB64, mimetype: defaultMime, loading: false, error: !fallbackB64 }
      }));
    }
  }, [messages]);

  useEffect(() => {
    messages.forEach(msg => {
      const isMedia = !!(
        msg.message?.imageMessage || 
        msg.message?.audioMessage || 
        msg.message?.documentMessage ||
        msg.messageType === 'imageMessage' || 
        msg.messageType === 'audioMessage' ||
        msg.messageType === 'documentMessage'
      );
      const msgId = msg.key?.id || msg.id;
      if (isMedia && msgId && !mediaCache[msgId]) {
        loadMediaForMessage(msg);
      }
    });
  }, [messages, loadMediaForMessage, mediaCache]);

  // Ref para auto-scroll del chat
  const messagesEndRef = useRef(null);

  // 1. Verificar Estado de Conexión
  const checkConnection = useCallback(async () => {
    if (!config.configured) {
      setConnectionState('close');
      sessionStorage.setItem('whatsapp_conn_state', 'close');
      return;
    }
    setIsLoadingState(true);
    try {
      const state = await evolutionService.getConnectionState();
      setConnectionState(state);
      sessionStorage.setItem('whatsapp_conn_state', state);
      if (state !== 'open') {
        setChats([]);
        setSelectedChat(null);
        setMessages([]);
      }
    } catch (err) {
      console.warn('Error verificando estado de conexión:', err);
      setConnectionState('close');
      sessionStorage.setItem('whatsapp_conn_state', 'close');
      setChats([]);
      setSelectedChat(null);
      setMessages([]);
    } finally {
      setIsLoadingState(false);
    }
  }, [config.configured]);

  useEffect(() => {
    checkConnection();
    const interval = setInterval(checkConnection, 15000);
    return () => clearInterval(interval);
  }, [checkConnection]);

  // 2. Cargar Chats Reales de la API únicamente cuando la conexión está abierta
  const loadChats = useCallback(async () => {
    if (connectionState !== 'open' || !config.configured) {
      setChats([]);
      setSelectedChat(null);
      setMessages([]);
      return;
    }
    setIsLoadingChats(true);
    try {
      const response = await evolutionService.fetchChats();
      const chatList = Array.isArray(response) ? response : (response?.chats || response?.data || []);
      setChats(chatList);
    } catch (err) {
      console.warn('No se pudieron obtener chats de Evolution API:', err);
      setChats([]);
    } finally {
      setIsLoadingChats(false);
    }
  }, [config.configured, connectionState]);

  useEffect(() => {
    loadChats();
    if (connectionState !== 'open') return;
    const interval = setInterval(() => {
      loadChats();
      processUnreadChatsRef.current?.();
    }, 5000);
    return () => clearInterval(interval);
  }, [loadChats, connectionState]);

  // 3. Cargar Mensajes del Chat Seleccionado
  const loadMessagesForChat = useCallback(async (remoteJid, altJid = null) => {
    if (!remoteJid || connectionState !== 'open' || !config.configured) {
      setMessages([]);
      return;
    }
    try {
      const msgList = await evolutionService.fetchMessages(remoteJid, 1, 50, altJid);
      const sorted = Array.isArray(msgList) ? msgList : [];
      setMessages(sorted);
      evolutionService.markAsRead(remoteJid).catch(() => {});
      if (altJid) {
        evolutionService.markAsRead(altJid).catch(() => {});
      }
    } catch (err) {
      console.warn('Error fetching messages:', err);
    }
  }, [config.configured, connectionState]);

  const getJidsForChat = useCallback((chat) => {
    if (!chat) return { primaryJid: null, altJid: null };
    const primaryJid = chat.remoteJid || chat.id;
    let altJid = chat.lastMessage?.key?.remoteJidAlt || chat.remoteJidAlt || null;

    if (!altJid && primaryJid?.endsWith('@lid')) {
      const cleanNum = extractPhoneFromChat(chat);
      if (cleanNum) {
        altJid = `${cleanNum}@s.whatsapp.net`;
      }
    } else if (!altJid && primaryJid?.endsWith('@s.whatsapp.net')) {
      const cleanNum = extractPhoneFromChat(chat);
      if (cleanNum) {
        const matchingLidChat = chats.find(c => 
          c.remoteJid?.endsWith('@lid') && 
          (extractPhoneFromChat(c) === cleanNum || c.lastMessage?.key?.remoteJidAlt?.includes(cleanNum))
        );
        if (matchingLidChat?.remoteJid) {
          altJid = matchingLidChat.remoteJid;
        }
      }
    }
    return { primaryJid, altJid };
  }, [chats]);

  // --- Motor del bot de WhatsApp ---
  const markChatUrgent = useCallback((remoteJid, reason) => {
    if (!remoteJid) return;
    setUrgentChats(prev => {
      const next = {
        ...prev,
        [remoteJid]: { reason: reason || 'Urgencia detectada por el bot', at: new Date().toISOString() },
      };
      persistUrgentChats(next);
      return next;
    });
  }, []);

  const unmarkChatUrgent = useCallback((remoteJid) => {
    if (!remoteJid) return;
    setUrgentChats(prev => {
      if (!prev[remoteJid]) return prev;
      const next = { ...prev };
      delete next[remoteJid];
      persistUrgentChats(next);
      return next;
    });
  }, []);

  /**
   * Revisa los chats con mensajes no leídos y deja que el bot responda los
   * mensajes entrantes nuevos. Nunca responde a mensajes propios (fromMe) ni
   * a mensajes ya procesados. Un fallo del bot nunca rompe la bandeja.
   */
  const processUnreadChats = useCallback(async () => {
    if (botProcessingRef.current) return;
    // Con el bot en servidor activo, el navegador solo muestra chats:
    // responder también aquí duplicaría mensajes y citas.
    if (import.meta.env.VITE_WHATSAPP_SERVER_BOT_ENABLED === 'true') return;
    if (!botConfig?.enabled) return;
    if (connectionState !== 'open' || !config.configured) return;
    const unreadChats = chats.filter(c => (c.unreadCount || 0) > 0).slice(0, 5);
    if (unreadChats.length === 0) return;

    botProcessingRef.current = true;
    try {
      for (const chat of unreadChats) {
        const remoteJid = chat.remoteJid || chat.id;
        if (!remoteJid) continue;
        try {
          const { primaryJid, altJid } = getJidsForChat(chat);
          const fetched = await evolutionService.fetchMessages(primaryJid, 1, 10, altJid);
          const incoming = (Array.isArray(fetched) ? fetched : [])
            .filter(m => !m.key?.fromMe)
            .sort((a, b) => (a.messageTimestamp || 0) - (b.messageTimestamp || 0));

          for (const msg of incoming) {
            const msgId = msg.key?.id || msg.id;
            if (!msgId) continue;
            const processedKey = `${remoteJid}:${msgId}`;
            if (processedBotMessagesRef.current.has(processedKey)) continue;

            const text = extractMessageContent(msg.message);
            if (!text || !text.trim()) {
              // Mensaje sin texto (imagen, audio o documento): el bot no lo
              // procesa, pero se marca para no revisarlo en cada ciclo.
              processedBotMessagesRef.current.add(processedKey);
              persistProcessedBotIds(processedBotMessagesRef.current);
              continue;
            }

            try {
              const session = botSessionsRef.current.get(remoteJid) || createBotSession();
              // Contexto del bot: teléfono del remitente (para cancelar /
              // reprogramar sus citas), dosis registradas (para el esquema
              // de vacunas) y la cita recordada que pueda estar respondiendo.
              const senderPhone = normalizeMxPhone(extractPhoneFromChat(chat)) || undefined;
              const upcomingForPhone = senderPhone
                ? findUpcomingAppointmentForPhone(medicalAppointments, patientsList, senderPhone)
                : null;
              const pendingReminderAppointment =
                upcomingForPhone && hasReminderForAppointment(upcomingForPhone.id)
                  ? upcomingForPhone
                  : undefined;
              const result = processBotMessage(text, session, {
                config: botConfig,
                appointments: medicalAppointments,
                patients: patientsList,
                today: getLocalToday(),
                senderPhone,
                vaccineDoses,
                pendingReminderAppointment,
              });
              const nextSession = result?.session || session;
              if (result?.completedBooking) {
                // Cita completada: la conversación vuelve a empezar limpia.
                botSessionsRef.current.delete(remoteJid);
              } else {
                botSessionsRef.current.set(remoteJid, nextSession);
              }

              if (result?.isUrgent) {
                const keywords = Array.isArray(result.matchedKeywords) ? result.matchedKeywords : [];
                markChatUrgent(
                  remoteJid,
                  keywords.length > 0
                    ? `Palabras detectadas: ${keywords.join(', ')}`
                    : 'Urgencia detectada por el bot'
                );
                if (onBotUrgentDetected) onBotUrgentDetected(chat, keywords);
              }

              // Acciones del bot sobre citas (cancelar, reprogramar o
              // confirmar como respuesta a un recordatorio).
              if (onBotAppointmentUpdate) {
                if (result?.cancelledAppointmentId) {
                  onBotAppointmentUpdate({ type: 'cancel', appointmentId: result.cancelledAppointmentId });
                } else if (result?.rescheduledAppointment) {
                  onBotAppointmentUpdate({
                    type: 'reschedule',
                    appointmentId: result.rescheduledAppointment.id,
                    date: result.rescheduledAppointment.date,
                    time: result.rescheduledAppointment.time,
                  });
                } else if (result?.confirmedAppointmentId) {
                  onBotAppointmentUpdate({ type: 'confirm', appointmentId: result.confirmedAppointmentId });
                }
              }

              if (result?.reply) {
                try {
                  const cleanNumber = extractPhoneFromChat(chat) || chat.rawNum || remoteJid.replace(/\D/g, '');
                  const target = remoteJid.endsWith('@g.us') ? remoteJid : (cleanNumber || remoteJid);
                  await evolutionService.sendTextMessage(target, result.reply);
                } catch (sendErr) {
                  console.warn('El bot no pudo enviar la respuesta:', sendErr);
                }
              }

              if (result?.completedBooking && onBotBookingComplete) {
                onBotBookingComplete(result.completedBooking, chat);
              }
            } catch (botErr) {
              console.warn('Error del bot procesando mensaje:', botErr);
            } finally {
              // Se marca como procesado aunque falle, para no re-responder
              // el mismo mensaje en cada ciclo de polling.
              processedBotMessagesRef.current.add(processedKey);
              persistProcessedBotIds(processedBotMessagesRef.current);
            }
          }
        } catch (chatErr) {
          console.warn('Error del bot revisando chat:', remoteJid, chatErr);
        }
      }
    } finally {
      botProcessingRef.current = false;
    }
  }, [botConfig, chats, config.configured, connectionState, getJidsForChat, markChatUrgent, medicalAppointments, patientsList, vaccineDoses, onBotBookingComplete, onBotUrgentDetected, onBotAppointmentUpdate]);

  // Ref con la última versión del motor del bot: los intervalos de polling
  // existentes lo invocan sin reiniciarse cuando cambia su identidad.
  const processUnreadChatsRef = useRef(null);
  processUnreadChatsRef.current = processUnreadChats;

  const openBotConfigModal = () => {
    try {
      const fresh = loadBotConfig() || DEFAULT_BOT_CONFIG;
      setBotConfig(fresh);
      setBotConfigDraft(cloneBotConfig(fresh));
    } catch (err) {
      console.warn('No se pudo cargar la configuración del bot:', err);
      setBotConfigDraft(cloneBotConfig(botConfig));
    }
    setBotConfigSavedMsg('');
    setShowBotConfigModal(true);
  };

  const handleSaveBotConfig = () => {
    if (!botConfigDraft) return;
    try {
      saveBotConfig(botConfigDraft);
      setBotConfig(botConfigDraft);
      setBotConfigSavedMsg('Configuración del bot guardada correctamente.');
    } catch (err) {
      console.error('Error guardando la configuración del bot:', err);
      setBotConfigSavedMsg('No se pudo guardar la configuración. Inténtalo de nuevo.');
    }
  };

  useEffect(() => {
    if (!selectedChat) return;
    const { primaryJid, altJid } = getJidsForChat(selectedChat);

    setIsLoadingMessages(true);
    loadMessagesForChat(primaryJid, altJid).finally(() => setIsLoadingMessages(false));

    const pollInterval = setInterval(() => {
      loadMessagesForChat(primaryJid, altJid);
      processUnreadChatsRef.current?.();
    }, 4000);

    return () => clearInterval(pollInterval);
  }, [selectedChat, loadMessagesForChat, getJidsForChat]);

  // Auto-scroll al final del chat
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // 4. Generar / Obtener Código QR y Cuenta Regresiva
  const handleGenerateQr = useCallback(async (openModal = false) => {
    if (openModal) {
      setShowQrModal(true);
    }
    setIsLoadingQr(true);
    try {
      const qrData = await evolutionService.getQrCode();
      if (qrData?.base64) {
        setQrBase64(qrData.base64);
        setQrCountdown(30);
      } else {
        console.warn('Evolution API no devolvió una imagen base64:', qrData);
        // Si no hay base64, verificar si la conexión se completó
        checkConnection();
      }
    } catch (err) {
      console.error('Error generando QR desde Evolution API:', err);
    } finally {
      setIsLoadingQr(false);
    }
  }, [checkConnection]);

  // Cancelar generación / proceso de QR
  const handleCancelQr = () => {
    setQrBase64('');
    setQrCountdown(0);
    setIsLoadingQr(false);
    setShowQrModal(false);
  };

  // Reintento / temporizador de refresco cuando hay un QR cargado o en el modal
  useEffect(() => {
    let timer;
    if ((qrBase64 || showQrModal) && qrCountdown > 0) {
      timer = setInterval(() => setQrCountdown(prev => prev - 1), 1000);
    } else if ((qrBase64 || showQrModal) && qrCountdown === 0) {
      handleGenerateQr(showQrModal);
    }
    return () => clearInterval(timer);
  }, [qrBase64, showQrModal, qrCountdown, handleGenerateQr]);

  // 5. Logout
  const handleLogout = async () => {
    try {
      await evolutionService.logoutInstance();
      setConnectionState('close');
      sessionStorage.setItem('whatsapp_conn_state', 'close');
      setShowLogoutModal(false);
    } catch (err) {
      console.error('Error al cerrar sesión:', err);
    }
  };

  // 6. Envío de Mensaje de Texto
  const handleSendMessage = async (e) => {
    if (e) e.preventDefault();
    if (readOnly) return;
    if (!messageText.trim() || !selectedChat || isSending) return;

    const textToSend = messageText.trim();
    setMessageText('');
    setIsSending(true);

    const { primaryJid, altJid } = getJidsForChat(selectedChat);
    const cleanNumber = extractPhoneFromChat(selectedChat) || selectedChat.rawNum || (primaryJid.endsWith('@g.us') ? primaryJid : primaryJid.replace(/\D/g, ''));
    const targetToSend = primaryJid.endsWith('@g.us') ? primaryJid : (cleanNumber || primaryJid);

    // Optimistic UI insert
    const tempMsg = {
      key: { id: 'temp-' + Date.now(), fromMe: true, remoteJid: primaryJid },
      message: { conversation: textToSend },
      messageTimestamp: Math.floor(Date.now() / 1000),
      status: 'PENDING'
    };
    setMessages(prev => [...prev, tempMsg]);

    try {
      if (config.configured) {
        await evolutionService.sendTextMessage(targetToSend, textToSend);
        loadMessagesForChat(primaryJid, altJid);
      }
    } catch (err) {
      console.error('Error enviando mensaje:', err);
      const msg = typeof err?.message === 'string' ? err.message : (typeof err === 'string' ? err : JSON.stringify(err?.message || err));
      alert('Error enviando mensaje: ' + msg);
    } finally {
      setIsSending(false);
    }
  };

  // 7. Grabación de Nota de Voz
  const startRecording = async () => {
    if (readOnly) return;
    if (!navigator?.mediaDevices?.getUserMedia) {
      alert('El acceso al micrófono no está disponible en este navegador o requiere conexión segura (HTTPS).');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/ogg; codecs=opus' });
        
        // Convert blob to Base64
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = async () => {
          const base64Audio = reader.result.split(',')[1];
          if (selectedChat && base64Audio) {
            const { primaryJid, altJid } = getJidsForChat(selectedChat);
            const cleanNumber = extractPhoneFromChat(selectedChat) || selectedChat.rawNum || (primaryJid.endsWith('@g.us') ? primaryJid : primaryJid.replace(/\D/g, ''));
            const targetToSend = primaryJid.endsWith('@g.us') ? primaryJid : (cleanNumber || primaryJid);
            try {
              setIsSending(true);
              if (config.configured) {
                await evolutionService.sendAudioMessage(targetToSend, base64Audio);
                loadMessagesForChat(primaryJid, altJid);
              }
            } catch (err) {
              console.error('Error enviando nota de voz:', err);
              alert('Error enviando nota de voz: ' + err.message);
            } finally {
              setIsSending(false);
            }
          }
        };
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingTime(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(prev => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('No se pudo acceder al micrófono:', err);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        alert('Permiso de micrófono denegado. Habilita el acceso al micrófono en la barra de dirección de tu navegador.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        alert('No se detectó ningún micrófono conectado al equipo.');
      } else {
        alert('No se pudo acceder al micrófono: ' + (err.message || 'Error de hardware o permisos.'));
      }
    }
  };

  const stopRecording = (shouldSend = true) => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      if (!shouldSend) {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } else {
        mediaRecorderRef.current.stop();
      }
    }
  };

  // 8. Envío de Archivos / Medios
  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (readOnly) return;
    if (!file || !selectedChat) return;

    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onloadend = async () => {
      const base64Media = reader.result.split(',')[1];
      const { primaryJid, altJid } = getJidsForChat(selectedChat);
      const cleanNumber = extractPhoneFromChat(selectedChat) || selectedChat.rawNum || (primaryJid.endsWith('@g.us') ? primaryJid : primaryJid.replace(/\D/g, ''));
      const targetToSend = primaryJid.endsWith('@g.us') ? primaryJid : (cleanNumber || primaryJid);
      const isImage = file.type.startsWith('image/');
      const mediatype = isImage ? 'image' : 'document';

      try {
        setIsSending(true);
        if (config.configured) {
          await evolutionService.sendMediaMessage(targetToSend, base64Media, mediatype, file.name, file.name);
          loadMessagesForChat(primaryJid, altJid);
        }
      } catch (err) {
        console.error('Error enviando archivo:', err);
        const msg = typeof err?.message === 'string' ? err.message : (typeof err === 'string' ? err : JSON.stringify(err?.message || err));
        alert('Error al enviar archivo: ' + msg);
      } finally {
        setIsSending(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
  };

  // 9. Filtrado de Chats y Match con Clientes SALUD ANIMAL
  const processedChats = useMemo(() => {
    return chats.map(chat => {
      const cleanPhone = extractPhoneFromChat(chat);
      const clientMatch = cleanPhone ? findClientForPhone(cleanPhone, patientsList) : null;
      const displayName = resolveChatDisplayName(chat, patientsList);
      
      return {
        ...chat,
        rawNum: cleanPhone || (chat.remoteJid || chat.id || '').split('@')[0],
        displayName,
        isClient: !!clientMatch,
        clientData: clientMatch,
        isUrgent: !!urgentChats[chat.remoteJid || chat.id]
      };
    });
  }, [chats, patientsList, urgentChats]);

  const filteredChats = useMemo(() => {
    return processedChats.filter(chat => {
      const q = searchQuery.toLowerCase();
      const matchesSearch = 
        chat.displayName.toLowerCase().includes(q) || 
        chat.rawNum.includes(q);

      if (!matchesSearch) return false;

      if (activeFilter === 'clientes') return chat.isClient;
      if (activeFilter === 'no_leidos') return (chat.unreadCount || 0) > 0;
      if (activeFilter === 'urgentes') return chat.isUrgent;
      return true;
    });
  }, [processedChats, searchQuery, activeFilter]);

  // Formateador de segundos a mm:ss
  const formatTimeSeconds = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Chat seleccionado: marca de urgente y conteo de urgentes para el filtro
  const selectedChatJid = selectedChat?.remoteJid || selectedChat?.id || null;
  const selectedChatUrgent = selectedChatJid ? urgentChats[selectedChatJid] : null;
  const urgentChatsCount = Object.keys(urgentChats).length;

  return (
    <div className="flex flex-col h-full w-full bg-slate-100 font-sans overflow-hidden text-slate-800">
      {/* --------------------------------------------------------------------- */}
      {/* BARRA SUPERIOR - ESTADO Y CONFIGURACIÓN DE EVOLUTION API              */}
      {/* --------------------------------------------------------------------- */}
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between shadow-xs z-10">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-emerald-50 rounded-xl text-emerald-600 border border-emerald-200">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-semibold text-slate-900 text-base leading-tight">Mensajería WhatsApp</h1>
            <p className="text-xs text-slate-500 font-normal">Integración WhatsApp Web</p>
          </div>
        </div>

        {/* Indicador de Estado e Interacciones */}
        <div className="flex items-center gap-3">
          {/* Badge de Estado */}
          <div className={`px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-2 border transition-all ${
            connectionState === 'open'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : connectionState === 'connecting'
              ? 'bg-amber-50 text-amber-700 border-amber-200'
              : 'bg-rose-50 text-rose-700 border-rose-200'
          }`}>
            {connectionState === 'open' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <Wifi className="w-3.5 h-3.5" />
                <span>Conectado</span>
              </>
            ) : connectionState === 'connecting' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Conectando</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                <WifiOff className="w-3.5 h-3.5" />
                <span>{estadoWhatsApp.modo === 'bandeja' ? 'Bandeja de salida' : estadoWhatsApp.modo === 'servidor' ? 'En servidor' : 'Desconectado'}</span>
              </>
            )}
          </div>

          {/* Configuración del bot (solo Administrador) */}
          {canConfigureBot && (
            <button
              type="button"
              onClick={openBotConfigModal}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-full text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition-all cursor-pointer"
              title="Configurar bot de WhatsApp"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>Bot</span>
              <span
                className={`w-2 h-2 rounded-full ${import.meta.env.VITE_WHATSAPP_SERVER_BOT_ENABLED === 'true' || botConfig?.enabled ? 'bg-emerald-500' : 'bg-slate-400'}`}
                title={import.meta.env.VITE_WHATSAPP_SERVER_BOT_ENABLED === 'true' ? 'Bot en servidor activado (24/7)' : botConfig?.enabled ? 'Bot del navegador activado' : 'Bot desactivado'}
              />
            </button>
          )}
        </div>
      </header>

      {estadoWhatsApp.modo !== 'navegador' && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-3 text-sm text-amber-900 flex flex-wrap items-center gap-2">
          <span>
            <strong className="font-semibold">{estadoWhatsApp.titulo}.</strong>{' '}
            {estadoWhatsApp.descripcion}
          </span>
          <a
            className="font-semibold text-emerald-700 underline"
            href={enlaceWhatsAppClinica}
            target="_blank"
            rel="noreferrer"
          >
            Abrir WhatsApp de la clínica
          </a>
          <a
            className="font-semibold text-emerald-700 underline"
            href={URL_WHATSAPP_WEB}
            target="_blank"
            rel="noopener noreferrer"
          >
            Abrir WhatsApp Web
          </a>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* CUERPO PRINCIPAL */}
      {/* --------------------------------------------------------------------- */}
      <div className="flex-1 flex overflow-hidden">
        {isLoadingState ? (
          <div className="flex-1 flex items-center justify-center bg-slate-50">
            <div className="flex flex-col items-center gap-4">
              <RefreshCw className="w-10 h-10 animate-spin text-emerald-600" />
              <div className="text-center">
                <h3 className="font-semibold text-slate-800 text-lg">Verificando conexión...</h3>
                <p className="text-sm text-slate-500 font-normal mt-1">Conectando con el servicio de WhatsApp</p>
              </div>
            </div>
          </div>
        ) : estadoWhatsApp.modo !== 'navegador' ? (
          /* SIN ENVÍO AUTOMÁTICO EN ESTE NAVEGADOR: qué sí funciona */
          <div className="flex-1 flex flex-col items-center justify-center p-6 md:p-12 bg-slate-100/70 overflow-y-auto">
            <div className="bg-white rounded-[2.5rem] p-8 md:p-12 max-w-3xl w-full shadow-2xl border border-slate-200/80 text-left my-auto">
              <div className="flex items-center gap-4 mb-6">
                <div className="p-4 bg-emerald-100 text-emerald-700 rounded-3xl shrink-0">
                  <MessageSquare className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-xl md:text-2xl font-semibold text-slate-900">{estadoWhatsApp.titulo}</h2>
                  <p className="text-sm text-slate-500 font-normal">{estadoWhatsApp.descripcion}</p>
                </div>
              </div>
              <ul className="space-y-3 text-sm md:text-base text-slate-700 leading-relaxed list-disc pl-6">
                <li>Los recordatorios de citas, avisos de cirugía y recordatorios de vacunas se siguen generando y quedan en <strong className="font-semibold text-slate-900">Recordatorios → Bandeja de salida</strong>, listos para enviarse por wa.me con el mensaje prellenado o copiarse.</li>
                <li>Agenda, caja y recetas funcionan igual; ningún mensaje se marca como enviado hasta que salga de verdad.</li>
                <li>Para el envío automático 24/7 falta conectar el servidor de WhatsApp con el número de la clínica por QR; eso lo activa el administrador y aquí aparecerá como conectado en servidor.</li>
              </ul>
              <div className="mt-8 flex flex-col sm:flex-row gap-3">
                <a
                  className="inline-flex items-center justify-center gap-2 w-full sm:w-80 py-4 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-2xl text-sm md:text-base font-semibold transition-all shadow-lg"
                  href={enlaceWhatsAppClinica}
                  target="_blank"
                  rel="noreferrer"
                >
                  Abrir WhatsApp de la clínica
                </a>
                <a
                  className="inline-flex items-center justify-center gap-2 w-full sm:w-80 py-4 bg-white hover:bg-emerald-50 active:bg-emerald-100 text-emerald-700 border-2 border-emerald-600 rounded-2xl text-sm md:text-base font-semibold transition-all shadow-lg"
                  href={URL_WHATSAPP_WEB}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir WhatsApp Web
                </a>
              </div>
              <p className="mt-4 text-sm text-slate-500">{TEXTO_WHATSAPP_WEB_MANUAL}</p>
            </div>
          </div>
        ) : connectionState !== 'open' ? (
          /* PANTALLA DE VINCULACIÓN AMPLIADA (SIN INTERFAZ DE CHAT LATERAL) */
          <div className="flex-1 flex flex-col items-center justify-center p-6 md:p-12 bg-slate-100/70 overflow-y-auto">
            <div className="bg-white rounded-[2.5rem] p-8 md:p-12 max-w-4xl md:max-w-5xl w-full shadow-2xl border border-slate-200/80 text-left my-auto">
              <div className="flex items-center gap-4 mb-8 pb-6 border-b border-slate-100">
                <div className="p-4 bg-emerald-100 text-emerald-700 rounded-3xl shrink-0">
                  <QrCode className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-xl md:text-2xl font-semibold text-slate-900">Vincular WhatsApp con Salud Animal</h2>
                  <p className="text-sm text-slate-500 font-normal">Sincroniza tu cuenta de WhatsApp para gestionar las conversaciones con tutores</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
                {/* Columna Izquierda: Instructivo en Español Ampliado */}
                <div className="md:col-span-7 flex flex-col justify-between">
                  <div>
                    <h3 className="text-lg md:text-xl font-semibold text-slate-800 mb-6 tracking-tight">
                      Para usar WhatsApp en Salud Animal:
                    </h3>

                    <ol className="space-y-5 text-sm md:text-base text-slate-700 font-normal leading-relaxed">
                      <li className="flex items-start gap-3">
                        <span className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-semibold text-sm shrink-0 mt-0.5">1</span>
                        <span className="pt-0.5">Abre <strong className="font-semibold text-slate-900">WhatsApp</strong> en tu teléfono</span>
                      </li>
                      <li className="flex items-start gap-3">
                        <span className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-semibold text-sm shrink-0 mt-0.5">2</span>
                        <span className="pt-0.5">
                          Toca <strong className="font-semibold text-slate-900">Menú</strong> <MoreVertical className="w-4 h-4 inline text-slate-500 mx-0.5" /> o <strong className="font-semibold text-slate-900">Ajustes</strong> <Settings className="w-4 h-4 inline text-slate-500 mx-0.5" /> y selecciona <strong className="font-semibold text-slate-900">Dispositivos vinculados</strong>
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <span className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-semibold text-sm shrink-0 mt-0.5">3</span>
                        <span className="pt-0.5">Apunta tu teléfono a esta pantalla para capturar el código</span>
                      </li>
                    </ol>
                  </div>

                  {/* BOTÓN Generar QR Y Cancelar ABAJO DEL INSTRUCTIVO */}
                  <div className="mt-8 flex flex-col items-start gap-3.5">
                    <button
                      onClick={() => handleGenerateQr(false)}
                      disabled={isLoadingQr || !config.configured}
                      className="w-full sm:w-72 md:w-80 py-4 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-2xl text-sm md:text-base font-semibold transition-all cursor-pointer flex items-center justify-center gap-3 shadow-lg hover:shadow-xl hover:scale-[1.01] active:scale-100 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-5 h-5 ${isLoadingQr ? 'animate-spin' : ''}`} />
                      <span>{qrBase64 ? 'Regenerar Código QR' : 'Generar QR'}</span>
                    </button>

                    {(qrBase64 || isLoadingQr) && (
                      <button
                        onClick={handleCancelQr}
                        className="w-full sm:w-72 md:w-80 py-4 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 rounded-2xl text-sm md:text-base font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 border border-slate-300 shadow-xs animate-in fade-in"
                      >
                        <X className="w-5 h-5 text-slate-500" />
                        <span>Cancelar</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Columna Derecha: Código QR Ampliado */}
                <div className="md:col-span-5 flex flex-col items-center justify-center">
                  <div className="bg-white border-2 border-slate-100 rounded-[2.5rem] p-6 shadow-xl flex flex-col items-center justify-center min-h-[300px] w-full max-w-[300px]">
                    {isLoadingQr ? (
                      <div className="flex flex-col items-center gap-3 text-sm text-slate-500 p-6 text-center">
                        <RefreshCw className="w-10 h-10 animate-spin text-emerald-600" />
                        <span className="font-semibold">Obteniendo código QR de WhatsApp...</span>
                      </div>
                    ) : qrBase64 ? (
                      <div className="flex flex-col items-center">
                        <img
                          src={qrBase64.startsWith('data:') ? qrBase64 : `data:image/png;base64,${qrBase64}`}
                          alt="Código QR de WhatsApp"
                          className="w-56 h-56 md:w-60 md:h-60 rounded-2xl object-contain border border-slate-100 p-1 shadow-xs"
                        />
                        <div className="mt-4 flex items-center gap-2 text-xs md:text-sm text-slate-600 font-medium">
                          <Clock className="w-4 h-4 text-emerald-600" />
                          <span>Actualiza en:</span>
                          <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-lg">
                            {qrCountdown}s
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-4 text-slate-400 p-6 text-center">
                        <div className="p-4 bg-slate-50 text-slate-400 rounded-3xl border border-slate-200">
                          <QrCode className="w-14 h-14" />
                        </div>
                        <p className="text-xs md:text-sm text-slate-500 font-medium leading-relaxed">
                          Haz clic en el botón <strong className="text-emerald-600 font-semibold">"Generar QR"</strong> para solicitar el código de conexión.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* INTERFAZ COMPLETA DE CHAT CUANDO CONEXIÓN === 'open' */
          <>
            {/* PANEL LATERAL IZQUIERDO: LISTA DE CHATS */}
            <aside className={`w-full md:w-80 lg:w-96 bg-white border-r border-slate-200 flex-col h-full shrink-0 ${selectedChat ? 'hidden md:flex' : 'flex'}`}>
              {/* Buscador de Contactos */}
              <div className="p-3 border-b border-slate-100 flex flex-col gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar por nombre o teléfono..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-slate-100 border-none rounded-xl pl-9 pr-4 py-2 text-xs text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-500/50"
                  />
                </div>

                {/* Filtros Rápidos */}
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    onClick={() => setActiveFilter('todos')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      activeFilter === 'todos'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    onClick={() => setActiveFilter('clientes')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      activeFilter === 'clientes'
                        ? 'bg-purple-100 text-purple-800'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Clientes
                  </button>
                  <button
                    onClick={() => setActiveFilter('no_leidos')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      activeFilter === 'no_leidos'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    No leídos
                  </button>
                  <button
                    onClick={() => setActiveFilter('urgentes')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      activeFilter === 'urgentes'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Urgentes{urgentChatsCount > 0 ? ` (${urgentChatsCount})` : ''}
                  </button>
                </div>
              </div>

              {/* Lista de Conversaciones */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {isLoadingChats ? (
                  <div className="p-8 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                    <RefreshCw className="w-5 h-5 animate-spin text-emerald-600" />
                    <span>Cargando chats de WhatsApp...</span>
                  </div>
                ) : filteredChats.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No se encontraron chats que coincidan con la búsqueda.
                  </div>
                ) : (
                  filteredChats.map(chat => {
                    const isSelected = selectedChat?.id === chat.id || selectedChat?.remoteJid === chat.remoteJid;
                    const lastMsgContent = extractMessageContent(chat.lastMessage?.message);
                    const timeStr = formatChatTimestamp(chat.lastMessage?.messageTimestamp);
                    const initials = chat.displayName.substring(0, 2).toUpperCase();
                    const avatarUrl = getChatAvatarUrl(chat);
                    const chatId = chat.id || chat.remoteJid;
                    const hasAvatar = avatarUrl && !avatarErrors[chatId];

                    return (
                      <div
                        key={chatId}
                        onClick={() => setSelectedChat(chat)}
                        className={`p-3.5 flex items-center gap-3 cursor-pointer transition-colors relative ${
                          isSelected
                            ? 'bg-emerald-50/80 border-l-4 border-emerald-600'
                            : chat.isUrgent
                            ? 'bg-rose-50/60 hover:bg-rose-50 border-l-4 border-rose-500'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center font-bold text-slate-600 text-xs shrink-0 shadow-xs overflow-hidden border border-slate-200 relative">
                          {hasAvatar ? (
                            <img
                              src={avatarUrl}
                              alt={chat.displayName}
                              onError={() => handleAvatarError(chatId)}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            initials
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-xs text-slate-800 truncate">
                              {chat.displayName}
                            </span>
                            {chat.isUrgent && (
                              <span className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[9px] font-bold shrink-0">
                                URGENTE
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 shrink-0">{timeStr}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {lastMsgContent}
                          </p>
                        </div>
                        {chat.unreadCount > 0 && (
                          <span className="w-4 h-4 bg-emerald-600 text-white rounded-full text-[10px] font-bold flex items-center justify-center">
                            {chat.unreadCount}
                          </span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* ÁREA PRINCIPAL DERECHA: CONVERSACIÓN SELECCIONADA */}
            <main className={`flex-1 flex-col bg-[#efeae2] h-full overflow-hidden ${selectedChat ? 'flex' : 'hidden md:flex'}`}>
              {selectedChat ? (
                <>
                  {/* Header Chat Seleccionado */}
                  <header className="bg-[#f0f2f5] border-b border-slate-200 px-6 py-3 flex items-center justify-between shadow-xs z-10">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedChat(null)}
                        className="md:hidden -ml-2 p-2 rounded-full text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
                        title="Volver a la lista de chats"
                      >
                        <ArrowLeft className="w-5 h-5" />
                      </button>
                      {(() => {
                        const selectedAvatarUrl = getChatAvatarUrl(selectedChat);
                        const selectedChatId = selectedChat.id || selectedChat.remoteJid;
                        const hasSelectedAvatar = selectedAvatarUrl && !avatarErrors[selectedChatId];
                        return (
                          <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden border border-slate-200 relative">
                            {hasSelectedAvatar ? (
                              <img
                                src={selectedAvatarUrl}
                                alt={selectedChat.displayName}
                                onError={() => handleAvatarError(selectedChatId)}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{selectedChat.displayName.substring(0, 2).toUpperCase()}</span>
                            )}
                          </div>
                        );
                      })()}
                      <div>
                        <h2 className="font-bold text-slate-800 text-xs md:text-sm">
                          {selectedChat.displayName}
                        </h2>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {selectedChat.rawNum}
                        </span>
                      </div>
                    </div>
                  </header>

                  {/* Banner de chat urgente */}
                  {selectedChatUrgent && (
                    <div className="bg-rose-50 border-b border-rose-200 px-6 py-2 flex items-center justify-between gap-3 z-10">
                      <div className="flex items-center gap-2 text-rose-700 text-xs font-semibold min-w-0">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          Chat marcado como urgente{selectedChatUrgent.reason ? `: ${selectedChatUrgent.reason}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectedChatJid && unmarkChatUrgent(selectedChatJid)}
                        className="px-2.5 py-1 bg-white text-rose-700 border border-rose-300 rounded-lg text-[11px] font-semibold hover:bg-rose-100 transition-all cursor-pointer shrink-0"
                      >
                        Quitar marca de urgente
                      </button>
                    </div>
                  )}

                  {/* Lista de Mensajes con Fondo Característico de WhatsApp */}
                  <div 
                    className="flex-1 overflow-y-auto p-6 space-y-3"
                    style={WHATSAPP_WALLPAPER_STYLE}
                  >
                    {isLoadingMessages ? (
                      <div className="flex items-center justify-center h-full text-xs text-slate-500 gap-2 bg-white/70 backdrop-blur-xs py-3 px-6 rounded-full w-max mx-auto shadow-xs">
                        <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
                        <span>Cargando mensajes...</span>
                      </div>
                    ) : messages.length === 0 ? (
                      <div className="text-center py-4 text-xs text-slate-600 bg-amber-50/90 border border-amber-200/80 rounded-xl max-w-md mx-auto shadow-xs px-4">
                        No hay mensajes registrados en esta conversación.
                      </div>
                    ) : (
                      messages.map((msg, idx) => {
                        const isFromMe = msg.key?.fromMe;
                        const text = extractMessageContent(msg.message);
                        const time = formatChatTimestamp(msg.messageTimestamp);
                        const msgId = msg.key?.id || msg.id;

                        const isImage = !!(msg.message?.imageMessage || msg.messageType === 'imageMessage');
                        const isAudio = !!(msg.message?.audioMessage || msg.messageType === 'audioMessage');
                        const isDoc = !!(msg.message?.documentMessage || msg.messageType === 'documentMessage');
                        const mediaData = msgId ? mediaCache[msgId] : null;
                        const caption = msg.message?.imageMessage?.caption || msg.message?.documentMessage?.caption || '';

                        return (
                          <div
                            key={msgId || idx}
                            className={`flex flex-col ${isFromMe ? 'items-end' : 'items-start'}`}
                          >
                            <div
                              className={`max-w-[85%] md:max-w-[70%] rounded-xl px-3.5 py-2 text-xs shadow-xs relative ${
                                isFromMe
                                  ? 'bg-[#d9fdd3] text-slate-900 rounded-tr-xs border border-emerald-200/50'
                                  : 'bg-white text-slate-900 rounded-tl-xs border border-slate-200/70'
                              }`}
                            >
                              {/* RENDERIZADO DE IMAGEN */}
                              {isImage && (
                                <div className="mb-1 rounded-lg overflow-hidden max-w-xs">
                                  {mediaData?.loading ? (
                                    <div className="flex items-center gap-2 p-4 text-xs text-slate-500 bg-slate-100/80 rounded-lg animate-pulse">
                                      <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
                                      <span>Cargando imagen...</span>
                                    </div>
                                  ) : mediaData?.base64 ? (
                                    <img
                                      src={mediaData.base64}
                                      alt="Imagen enviada"
                                      onClick={() => setLightboxImage(mediaData.base64)}
                                      className="rounded-lg max-h-72 w-full object-cover cursor-pointer hover:opacity-95 transition-opacity border border-slate-200/50 shadow-2xs"
                                    />
                                  ) : (
                                    <div className="flex items-center gap-2 p-2.5 text-xs text-slate-500 bg-slate-100 rounded-lg">
                                      <ImageIcon className="w-4 h-4 text-slate-400" />
                                      <span>📷 Imagen</span>
                                    </div>
                                  )}
                                  {caption && <p className="mt-1.5 text-xs whitespace-pre-wrap">{caption}</p>}
                                </div>
                              )}

                              {/* RENDERIZADO DE AUDIO / NOTA DE VOZ */}
                              {isAudio && (
                                <div className="my-1 min-w-[240px] max-w-xs">
                                  {mediaData?.loading ? (
                                    <div className="flex items-center gap-2 p-2.5 text-xs text-slate-500 bg-slate-100/80 rounded-lg animate-pulse">
                                      <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
                                      <span>Cargando nota de voz...</span>
                                    </div>
                                  ) : mediaData?.base64 ? (
                                    <div className="flex flex-col gap-1">
                                      <audio 
                                        controls 
                                        controlsList="nodownload" 
                                        src={mediaData.base64} 
                                        className="w-full h-9 rounded-lg"
                                      />
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-2 p-2 text-xs text-slate-500 bg-slate-100 rounded-lg">
                                      <Volume2 className="w-4 h-4 text-emerald-600" />
                                      <span>🎵 Audio de voz</span>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* RENDERIZADO DE DOCUMENTO */}
                              {isDoc && (
                                <div className="mb-1">
                                  {mediaData?.base64 ? (
                                    <a
                                      href={mediaData.base64}
                                      download={msg.message?.documentMessage?.fileName || 'documento.pdf'}
                                      className="flex items-center gap-2.5 p-2.5 bg-slate-100/90 hover:bg-slate-200 rounded-xl transition-colors text-slate-800 text-xs font-medium border border-slate-200/80"
                                    >
                                      <FileText className="w-5 h-5 text-emerald-600 shrink-0" />
                                      <span className="truncate flex-1">{msg.message?.documentMessage?.fileName || 'Descargar archivo'}</span>
                                      <Download className="w-4 h-4 text-slate-500 shrink-0" />
                                    </a>
                                  ) : (
                                    <div className="flex items-center gap-2 p-2 text-xs text-slate-600 bg-slate-100 rounded-lg">
                                      <FileText className="w-4 h-4 text-slate-500" />
                                      <span>📄 {msg.message?.documentMessage?.fileName || 'Documento'}</span>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* RENDERIZADO DE TEXTO REGULAR */}
                              {!isImage && !isAudio && !isDoc && (
                                <p className="whitespace-pre-wrap leading-relaxed text-[13px]">{text}</p>
                              )}

                              <div
                                className={`text-[10px] mt-1 text-right flex items-center justify-end gap-1 ${
                                  isFromMe ? 'text-slate-500' : 'text-slate-400'
                                }`}
                              >
                                <span>{time}</span>
                                {isFromMe && <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  {/* Zona de Entrada de Mensaje */}
                  <div className="p-3.5 bg-[#f0f2f5] border-t border-slate-200">
                    {/* Aviso de solo lectura (rol Veterinario) */}
                    {readOnly && (
                      <div className="mb-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 font-medium flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Solo lectura: tu rol no permite enviar mensajes desde esta bandeja.</span>
                      </div>
                    )}
                    {/* Dropdown de Plantillas */}
                    {showTemplatesDropdown && (
                      <div className="mb-3 p-3 bg-purple-50 border border-purple-200 rounded-2xl animate-in fade-in">
                        <div className="flex items-center justify-between mb-2 pb-2 border-b border-purple-200">
                          <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                            Plantillas Predefinidas de Salud Animal
                          </span>
                          <button onClick={() => setShowTemplatesDropdown(false)} className="text-slate-400 hover:text-slate-600">
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                          {obtenerPlantillasRapidas().map((tpl, i) => (
                            <div
                              key={i}
                              onClick={() => {
                                setMessageText(tpl.text);
                                setShowTemplatesDropdown(false);
                              }}
                              className="p-2.5 bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 rounded-xl cursor-pointer transition-all"
                            >
                              <div className="font-semibold text-xs text-slate-800">{tpl.title}</div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">{tpl.text}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Zona de Grabación Activa */}
                    {isRecording ? (
                      <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 flex items-center justify-between text-rose-800 animate-pulse">
                        <div className="flex items-center gap-3">
                          <Mic className="w-5 h-5 text-rose-600 animate-bounce" />
                          <span className="font-bold text-xs">Grabando nota de voz PTT...</span>
                          <span className="font-mono text-xs font-semibold bg-rose-200 px-2 py-0.5 rounded-full">
                            {formatTimeSeconds(recordingTime)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => stopRecording(false)}
                            className="px-3 py-1.5 bg-white text-rose-600 border border-rose-300 rounded-xl text-xs font-semibold hover:bg-rose-100 transition-all cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            onClick={() => stopRecording(true)}
                            className="px-3 py-1.5 bg-rose-600 text-white rounded-xl text-xs font-semibold hover:bg-rose-700 transition-all cursor-pointer flex items-center gap-1"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Enviar Audio</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* Formulario Normal de Entrada */
                      <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                        {/* Botón Plantillas */}
                        <button
                          type="button"
                          onClick={() => setShowTemplatesDropdown(prev => !prev)}
                          disabled={readOnly}
                          className="p-2.5 bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-xl transition-all border border-purple-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          title="Insertar plantilla de mensaje"
                        >
                          <Sparkles className="w-4 h-4" />
                        </button>

                        {/* Botón Adjuntos (Imagen / Archivo) */}
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={readOnly}
                          className="p-2.5 bg-slate-200/80 hover:bg-slate-300 text-slate-700 rounded-xl transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          title="Adjuntar imagen o PDF"
                        >
                          <Paperclip className="w-4 h-4" />
                        </button>
                        <input
                          type="file"
                          ref={fileInputRef}
                          onChange={handleFileSelect}
                          accept="image/*,application/pdf"
                          className="hidden"
                        />

                        {/* Input de Texto */}
                        <input
                          type="text"
                          placeholder={readOnly ? 'Solo lectura' : 'Escribe un mensaje de WhatsApp...'}
                          value={messageText}
                          onChange={(e) => setMessageText(e.target.value)}
                          disabled={readOnly}
                          className="flex-1 bg-white border border-slate-200/80 rounded-xl px-4 py-2.5 text-xs text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-500/50 font-normal shadow-2xs disabled:bg-slate-100 disabled:text-slate-400"
                        />

                        {/* Botón Grabadora o Envío */}
                        {messageText.trim() ? (
                          <button
                            type="submit"
                            disabled={readOnly || isSending}
                            className="p-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all cursor-pointer disabled:opacity-50 shadow-xs"
                          >
                            <Send className="w-4 h-4" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={startRecording}
                            disabled={readOnly}
                            className="p-2.5 bg-slate-200/80 hover:bg-rose-100 text-slate-700 hover:text-rose-600 rounded-xl transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Grabar nota de voz"
                          >
                            <Mic className="w-4 h-4" />
                          </button>
                        )}
                      </form>
                    )}
                  </div>
                </>
              ) : (
                /* Estado Vacío con Fondo Característico de WhatsApp */
                <div 
                  className="flex-1 flex flex-col items-center justify-center p-8 text-center"
                  style={WHATSAPP_WALLPAPER_STYLE}
                >
                  <div className="bg-white/90 backdrop-blur-sm border border-slate-200/90 rounded-3xl p-8 max-w-md shadow-xl flex flex-col items-center">
                    <div className="p-4 bg-emerald-50 text-emerald-600 rounded-full mb-4 border border-emerald-200 shadow-xs">
                      <MessageSquare className="w-12 h-12" />
                    </div>
                    <h3 className="font-bold text-slate-800 text-base mb-1.5">WhatsApp Web para Salud Animal</h3>
                    <p className="text-xs text-slate-600 leading-relaxed mb-4">
                      Selecciona una conversación del panel de la izquierda para ver el historial de mensajes o chatear directamente con los tutores de tus pacientes.
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-medium bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Mensajería en tiempo real</span>
                    </div>
                  </div>
                </div>
              )}
            </main>
          </>
        )}
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* MODAL: ESCANEAR CÓDIGO QR PARA CONECTAR INSTANCIA                    */}
      {/* --------------------------------------------------------------------- */}
      {showQrModal && (
        <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-[2.5rem] p-8 md:p-12 max-w-4xl md:max-w-5xl w-full shadow-2xl border border-slate-100 relative text-left">
            <button
              onClick={() => setShowQrModal(false)}
              className="absolute right-6 top-6 text-slate-400 hover:text-slate-600 p-2 rounded-full hover:bg-slate-100 transition-colors"
            >
              <X className="w-6 h-6" />
            </button>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
              {/* Columna Izquierda: Instructivo en Español Ampliado */}
              <div className="md:col-span-7 flex flex-col justify-between">
                <div>
                  <h2 className="text-xl md:text-2xl font-bold text-slate-900 mb-6 tracking-tight">
                    Para usar WhatsApp en Salud Animal:
                  </h2>

                  <ol className="space-y-5 text-sm md:text-base text-slate-700 font-normal leading-relaxed">
                    <li className="flex items-start gap-3">
                      <span className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-sm shrink-0 mt-0.5">1</span>
                      <span className="pt-0.5">Abre <strong className="font-semibold text-slate-900">WhatsApp</strong> en tu teléfono</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <span className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-sm shrink-0 mt-0.5">2</span>
                      <span className="pt-0.5">
                        Toca <strong className="font-semibold text-slate-900">Menú</strong> <MoreVertical className="w-4 h-4 inline text-slate-500 mx-0.5" /> o <strong className="font-semibold text-slate-900">Ajustes</strong> <Settings className="w-4 h-4 inline text-slate-500 mx-0.5" /> y selecciona <strong className="font-semibold text-slate-900">Dispositivos vinculados</strong>
                      </span>
                    </li>
                    <li className="flex items-start gap-3">
                      <span className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-sm shrink-0 mt-0.5">3</span>
                      <span className="pt-0.5">Apunta tu teléfono a esta pantalla para capturar el código</span>
                    </li>
                  </ol>
                </div>

                  {/* BOTÓN "Generar QR" Y Cancelar ABAJO DEL INSTRUCTIVO */}
                  <div className="mt-8 flex flex-col items-start gap-3.5">
                    <button
                      onClick={() => handleGenerateQr(true)}
                      disabled={isLoadingQr}
                      className="w-full sm:w-72 md:w-80 py-4 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-2xl text-sm md:text-base font-bold transition-all cursor-pointer flex items-center justify-center gap-3 shadow-lg hover:shadow-xl hover:scale-[1.01] active:scale-100 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-5 h-5 ${isLoadingQr ? 'animate-spin' : ''}`} />
                      <span>{qrBase64 ? 'Regenerar Código QR' : 'Generar QR'}</span>
                    </button>

                    {(qrBase64 || isLoadingQr) && (
                      <button
                        onClick={handleCancelQr}
                        className="w-full sm:w-72 md:w-80 py-4 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 rounded-2xl text-sm md:text-base font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 border border-slate-300 shadow-xs animate-in fade-in"
                      >
                        <X className="w-5 h-5 text-slate-500" />
                        <span>Cancelar</span>
                      </button>
                    )}
                  </div>
              </div>

              {/* Columna Derecha: Código QR Ampliado */}
              <div className="md:col-span-5 flex flex-col items-center justify-center">
                <div className="bg-white border-2 border-slate-100 rounded-[2.5rem] p-6 shadow-xl flex flex-col items-center justify-center min-h-[300px] w-full max-w-[300px]">
                  {isLoadingQr ? (
                    <div className="flex flex-col items-center gap-3 text-sm text-slate-500 p-6 text-center">
                      <RefreshCw className="w-10 h-10 animate-spin text-emerald-600" />
                      <span className="font-semibold">Obteniendo código QR de WhatsApp...</span>
                    </div>
                  ) : qrBase64 ? (
                    <div className="flex flex-col items-center">
                      <img
                        src={qrBase64.startsWith('data:') ? qrBase64 : `data:image/png;base64,${qrBase64}`}
                        alt="Código QR de WhatsApp"
                        className="w-56 h-56 md:w-60 md:h-60 rounded-2xl object-contain border border-slate-100 p-1 shadow-xs"
                      />
                      <div className="mt-4 flex items-center gap-2 text-xs md:text-sm text-slate-600 font-medium">
                        <Clock className="w-4 h-4 text-emerald-600" />
                        <span>Actualiza en:</span>
                        <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-lg">
                          {qrCountdown}s
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-4 text-slate-400 p-6 text-center">
                      <div className="p-4 bg-slate-50 text-slate-400 rounded-3xl border border-slate-200">
                        <QrCode className="w-14 h-14" />
                      </div>
                      <p className="text-xs md:text-sm text-slate-500 font-medium leading-relaxed">
                        Haz clic en el botón <strong className="text-emerald-600 font-semibold">"Generar QR"</strong> para solicitar el código de conexión.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* MODAL: CONFIRMACIÓN DE CERRAR SESIÓN                                 */}
      {/* --------------------------------------------------------------------- */}
      {showLogoutModal && (
        <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl border border-slate-100 text-center">
            <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-3">
              <LogOut className="w-6 h-6" />
            </div>

            <h2 className="font-bold text-slate-900 text-base mb-1">¿Cerrar sesión de WhatsApp?</h2>
            <p className="text-xs text-slate-500 mb-5">
              Se desvinculará tu cuenta de WhatsApp y deberás volver a escanear el código QR para enviar mensajes.
            </p>

            <div className="flex items-center gap-3">
              <button
                onClick={() => setShowLogoutModal(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-all cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleLogout}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer"
              >
                Cerrar Sesión
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* MODAL: CONFIGURACIÓN DEL BOT DE WHATSAPP (solo Administrador)        */}
      {/* --------------------------------------------------------------------- */}
      {showBotConfigModal && botConfigDraft && (
        <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full shadow-2xl border border-slate-100 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Bot className="w-5 h-5 text-emerald-600" />
                Configuración del bot de WhatsApp
              </h2>
              <button
                onClick={() => setShowBotConfigModal(false)}
                className="text-slate-400 hover:text-slate-600 p-2 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              El bot responde automáticamente a los mensajes nuevos de los tutores: agenda citas, informa horarios, servicios y precios, y detecta urgencias.
            </p>

            <div className="flex-1 overflow-y-auto space-y-4 pr-1">
              {/* Activar / desactivar */}
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!botConfigDraft.enabled}
                  onChange={(e) => setBotConfigDraft(prev => ({ ...prev, enabled: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-600"
                />
                Bot activado
              </label>

              {/* Palabras clave de urgencia */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Palabras clave de urgencia (separadas por comas)
                </label>
                <input
                  type="text"
                  value={getBotUrgencyKeywords(botConfigDraft).join(', ')}
                  onChange={(e) => {
                    const list = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                    setBotConfigDraft(prev => ({ ...prev, [resolveBotKeywordsKey(prev)]: list }));
                  }}
                  placeholder="urgencia, sangra, no respira, convulsión, envenenado"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
              </div>

              {/* Mensajes del bot */}
              <div>
                <h3 className="text-xs font-bold text-slate-700 mb-2">Mensajes del bot</h3>
                <div className="space-y-3">
                  {BOT_MESSAGE_FIELDS.map(field => (
                    <div key={field.key}>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{field.label}</label>
                      <textarea
                        rows={2}
                        value={getBotMessage(botConfigDraft, field)}
                        onChange={(e) => {
                          const key = resolveBotMessageKey(botConfigDraft, field);
                          setBotConfigDraft(prev => ({
                            ...prev,
                            messages: { ...(prev?.messages || {}), [key]: e.target.value },
                          }));
                        }}
                        placeholder={field.placeholder}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-500/50 resize-y"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {botConfigSavedMsg && (
              <p className="mt-3 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-medium">
                {botConfigSavedMsg}
              </p>
            )}

            <div className="flex items-center gap-3 mt-4 pt-4 border-t border-slate-100">
              <button
                onClick={() => setShowBotConfigModal(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-all cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleSaveBotConfig}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer"
              >
                Guardar configuración
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox de Imagen */}
      {lightboxImage && (
        <div
          className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <img src={lightboxImage} alt="Ampliación" className="max-w-full max-h-full rounded-2xl object-contain" />
        </div>
      )}
    </div>
  );
};
