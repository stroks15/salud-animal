import { SupplierBill, SupplierBillItem } from '../types';

export const INVOICE_WEBHOOK_URL = import.meta.env.VITE_WEBHOOK_URL || 'https://bots.apsol-consultora.com.ar/webhook/0ca257f9-31f1-4639-ba17-b096d1c95a66';
export const INVOICE_WEBHOOK_SECRET = import.meta.env.VITE_WEBHOOK_SECRET || '';

export interface SendInvoiceWebhookInput {
  bill: Omit<SupplierBill, 'id'> | SupplierBill;
  file?: File | null;
  customWebhookUrl?: string;
}

export interface WebhookResult {
  success: boolean;
  data?: any;
  error?: string;
}

export async function sendInvoiceWebhook(input: SendInvoiceWebhookInput): Promise<WebhookResult> {
  const url = input.customWebhookUrl || INVOICE_WEBHOOK_URL;
  const webhookSecret = INVOICE_WEBHOOK_SECRET;

  try {
    let body: BodyInit;
    let headers: Record<string, string> = {};

    if (webhookSecret) {
      headers['Authorization'] = `Bearer ${webhookSecret}`;
    }

    if (input.file) {
      const formData = new FormData();
      formData.append('file', input.file, input.file.name);
      formData.append('supplierName', input.bill.supplierName || '');
      formData.append('cuit', input.bill.cuit || '');
      formData.append('razonSocial', input.bill.razonSocial || '');
      formData.append('documentType', input.bill.documentType || '');
      formData.append('invoiceNumber', input.bill.invoiceNumber || '');
      formData.append('date', input.bill.date || '');
      formData.append('subtotal', String(input.bill.subtotal || 0));
      formData.append('taxAmount', String(input.bill.taxAmount || 0));
      formData.append('perceptions', String(input.bill.perceptions || 0));
      formData.append('currency', input.bill.currency || 'AR$ (Pesos)');
      formData.append('amount', String(input.bill.amount || 0));
      formData.append('status', input.bill.status || 'pending');

      body = formData;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({
        event: 'invoice_created',
        timestamp: new Date().toISOString(),
        bill: input.bill
      });
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      keepalive: true
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      
      // If endpoint indicates POST is not registered and GET is expected, fallback to GET with query params
      if (text.includes('GET request') || response.status === 404) {
        const queryParams = new URLSearchParams({
          supplierName: input.bill.supplierName || '',
          cuit: input.bill.cuit || '',
          razonSocial: input.bill.razonSocial || '',
          documentType: input.bill.documentType || '',
          invoiceNumber: input.bill.invoiceNumber || '',
          date: input.bill.date || '',
          subtotal: String(input.bill.subtotal || 0),
          taxAmount: String(input.bill.taxAmount || 0),
          perceptions: String(input.bill.perceptions || 0),
          currency: input.bill.currency || 'AR$ (Pesos)',
          amount: String(input.bill.amount || 0),
          status: input.bill.status || 'pending',
          fileName: input.file ? input.file.name : ''
        });

        const getUrl = `${url}${url.includes('?') ? '&' : '?'}${queryParams.toString()}`;
        const getHeaders: Record<string, string> = {};
        if (webhookSecret) {
          getHeaders['Authorization'] = `Bearer ${webhookSecret}`;
        }
        const getResponse = await fetch(getUrl, {
          method: 'GET',
          headers: getHeaders,
          keepalive: true
        });


        let getResponseData: any;
        const getContentType = getResponse.headers && typeof getResponse.headers.get === 'function' ? getResponse.headers.get('content-type') : null;
        if (getContentType && getContentType.includes('application/json')) {
          getResponseData = await getResponse.json().catch(() => null);
        } else {
          getResponseData = await getResponse.text().catch(() => null);
        }

        return {
          success: getResponse.ok || getResponse.status < 500, // n8n workflow triggers even if respond node is unconfigured
          data: getResponseData
        };
      }

      return {
        success: false,
        error: `HTTP Error ${response.status}: ${text || response.statusText}`
      };
    }

    let responseData: any;
    const contentType = response.headers && typeof response.headers.get === 'function' ? response.headers.get('content-type') : null;
    if (contentType && contentType.includes('application/json')) {
      responseData = await response.json().catch(() => null);
    } else {
      responseData = await response.text().catch(() => null);
    }

    return {
      success: true,
      data: responseData
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Falló la conexión con el servidor del Webhook'
    };
  }
}

export function parseN8nInvoiceResponse(data: any): Partial<SupplierBill> {
  if (!data) return {};

  let payload = data;
  if (Array.isArray(data) && data.length > 0) {
    payload = data[0];
  }

  payload = payload.data || payload.body || payload.json || payload;
  if (Array.isArray(payload) && payload.length > 0) {
    payload = payload[0];
  }

  if (typeof payload !== 'object' || !payload) return {};

  // Document Type mapping
  let documentType: string | undefined = undefined;
  if (payload.tipo_factura) {
    const rawType = String(payload.tipo_factura).trim();
    if (rawType.startsWith('Factura')) {
      documentType = rawType;
    } else {
      documentType = `Factura ${rawType.toUpperCase()}`;
    }
  } else if (payload.documentType) {
    documentType = payload.documentType;
  }

  // Invoice Number formatting (punto_venta + numero_factura)
  let invoiceNumber: string | undefined = undefined;
  if (payload.numero_factura !== undefined && payload.numero_factura !== null) {
    const pv = payload.punto_venta !== undefined && payload.punto_venta !== null ? String(payload.punto_venta).padStart(4, '0') : '0001';
    const num = String(payload.numero_factura).padStart(8, '0');
    invoiceNumber = `${pv}-${num}`;
  } else if (payload.invoiceNumber || payload.nro_factura) {
    invoiceNumber = String(payload.invoiceNumber || payload.nro_factura);
  }

  // Currency mapping
  let currency: string | undefined = undefined;
  if (payload.moneda) {
    const rawCurr = String(payload.moneda).toUpperCase();
    if (rawCurr.includes('MXN') || rawCurr.includes('PESO')) {
      currency = 'AR$ (Pesos)';
    } else if (rawCurr.includes('USD') || rawCurr.includes('DOLAR')) {
      currency = 'USD (Dólares)';
    } else {
      currency = payload.moneda;
    }
  } else if (payload.currency) {
    currency = payload.currency;
  }

  // Numeric helpers
  const parseNum = (val: any): number | undefined => {
    if (val === undefined || val === null) return undefined;
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    return isNaN(num) ? undefined : num;
  };

  const extractedSupplier = payload['Razon social'] || payload.supplierName || payload.proveedor || payload.nombre_proveedor || payload.razon_social || payload.razonSocial || undefined;
  const extractedCuit = payload['Cuit proveedor'] || payload.cuit || payload.cuit_proveedor || payload.cuitProveedor || undefined;
  const extractedRazonSocial = payload['Razon social'] || payload.razon_social || payload.razonSocial || extractedSupplier;

  const rawItems = payload.items || payload.productos || payload.line_items || payload.detalles || payload.items_factura;
  let items: SupplierBillItem[] | undefined = undefined;

  if (Array.isArray(rawItems)) {
    items = rawItems.map((raw: any, idx: number) => {
      const productName = raw.productName || raw.nombre || raw.descripcion || raw.producto || raw.desc || `Producto ${idx + 1}`;
      const quantity = parseNum(raw.quantity ?? raw.cantidad ?? raw.cant) ?? 1;
      const unitCost = parseNum(raw.unitCost ?? raw.precio_unitario ?? raw.precioUnitario ?? raw.costo_unitario ?? raw.costo) ?? 0;
      const subtotal = parseNum(raw.subtotal ?? raw.total) ?? (quantity * unitCost);
      const updateCatalogPrice = raw.updateCatalogPrice !== undefined ? Boolean(raw.updateCatalogPrice) : true;

      return {
        id: raw.id || `bill-item-${idx + 1}-${Date.now()}`,
        productId: raw.productId || raw.product_id || undefined,
        productName,
        quantity,
        unitCost,
        subtotal,
        updateCatalogPrice
      };
    });
  }

  return {
    supplierName: extractedSupplier,
    cuit: extractedCuit,
    razonSocial: extractedRazonSocial,
    documentType,
    invoiceNumber,
    date: payload.fecha_emision || payload.date || payload.fecha || undefined,
    paymentDate: payload.fecha_vencimiento || payload.fecha_pago || payload.paymentDate || undefined,
    subtotal: parseNum(payload.importe_sin_iva ?? payload.subtotal),
    taxAmount: parseNum(payload.iva ?? payload.taxAmount ?? payload.tax_amount),
    perceptions: parseNum(payload.percepciones ?? payload.perceptions),
    currency,
    amount: parseNum(payload.importe ?? payload.totalAmount ?? payload.amount ?? payload.total),
    items
  };
}

/**
 * Mensaje de WhatsApp normalizado desde un webhook de Evolution API.
 */
export interface EvolutionWebhookMessage {
  /** JID del chat (ej. "525512345678@s.whatsapp.net"). */
  remoteJid: string;
  /** true si el mensaje lo envió la propia clínica. */
  fromMe: boolean;
  /** Texto del mensaje. */
  text: string;
  /** Timestamp del mensaje (segundos o milisegundos, tal como lo envía Evolution). */
  timestamp: number;
  /** Id del mensaje en WhatsApp. */
  messageId: string;
}

/**
 * Normaliza el payload de un webhook de Evolution API (evento
 * messages.upsert) a un mensaje de texto. Devuelve null si el payload no
 * trae un mensaje de texto válido (sin remoteJid, sin texto, o con otro
 * tipo de contenido como imagen/audio sin texto).
 *
 * Forma esperada del payload:
 * {
 *   event: 'messages.upsert',
 *   data: {
 *     key: { remoteJid, fromMe, id },
 *     message: { conversation } | { extendedTextMessage: { text } },
 *     messageTimestamp
 *   }
 * }
 */
export function parseEvolutionWebhookMessage(payload: any): EvolutionWebhookMessage | null {
  if (!payload || typeof payload !== 'object') return null;

  const data = payload.data ?? payload;
  if (!data || typeof data !== 'object') return null;

  const key = data.key;
  const message = data.message;
  if (!key || typeof key !== 'object' || !key.remoteJid) return null;
  if (!message || typeof message !== 'object') return null;

  let text: unknown = null;
  if (typeof message.conversation === 'string' && message.conversation.trim()) {
    text = message.conversation;
  } else if (
    message.extendedTextMessage &&
    typeof message.extendedTextMessage.text === 'string' &&
    message.extendedTextMessage.text.trim()
  ) {
    text = message.extendedTextMessage.text;
  }

  if (!text || typeof text !== 'string' || !text.trim()) return null;

  const rawTimestamp = data.messageTimestamp ?? data.timestamp ?? 0;
  const timestamp = Number(rawTimestamp);

  return {
    remoteJid: String(key.remoteJid),
    fromMe: Boolean(key.fromMe),
    text: text.trim(),
    timestamp: Number.isFinite(timestamp) ? timestamp : 0,
    messageId: String(key.id ?? ''),
  };
}
