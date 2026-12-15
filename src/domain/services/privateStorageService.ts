import { supabase } from '../supabaseClient';

export const PRIVATE_FILES_BUCKET = 'veterinaria-archivos';
export const PRIVATE_FILE_SIGNED_URL_SECONDS = 60 * 60;

const KNOWN_FOLDERS = ['facturas/', 'comprobantes/', 'consultas/', 'recetas/'];

/**
 * Extrae la ruta interna del bucket desde:
 * - una ruta guardada (`consultas/archivo.pdf`),
 * - una URL pública anterior (`.../object/public/veterinaria-archivos/...`),
 * - una URL firmada/autenticada anterior.
 * Devuelve null para data/blob y URLs externas que no son del bucket.
 */
export function extractPrivateFilePath(value?: string | null): string | null {
  const clean = (value || '').trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('blob:')) return null;

  const bucketMarker = `/${PRIVATE_FILES_BUCKET}/`;
  const markerIndex = clean.indexOf(bucketMarker);
  if (markerIndex >= 0) {
    const rawPath = clean.slice(markerIndex + bucketMarker.length).split(/[?#]/)[0];
    try {
      return decodeURIComponent(rawPath);
    } catch {
      return rawPath;
    }
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) || clean.startsWith('//')) return null;
  const path = clean.replace(/^\/+/, '').split(/[?#]/)[0];
  if (KNOWN_FOLDERS.some((folder) => path.startsWith(folder))) {
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  }
  return null;
}

export function isPrivateFileReference(value?: string | null): boolean {
  return extractPrivateFilePath(value) !== null;
}

/**
 * Convierte una referencia guardada en una URL utilizable. Los archivos del
 * bucket privado se firman en el momento de abrirlos; no se guarda la URL
 * firmada porque caduca. data/blob y enlaces externos se conservan.
 */
export async function resolvePrivateFileUrl(
  value?: string | null,
  expiresInSeconds = PRIVATE_FILE_SIGNED_URL_SECONDS
): Promise<string | null> {
  const clean = (value || '').trim();
  if (!clean) return null;
  if (clean.startsWith('data:') || clean.startsWith('blob:')) return clean;

  const path = extractPrivateFilePath(clean);
  if (!path) return clean;

  const { data, error } = await supabase.storage
    .from(PRIVATE_FILES_BUCKET)
    .createSignedUrl(path, expiresInSeconds);
  if (error || !data?.signedUrl) {
    console.error('No se pudo firmar el archivo privado:', error);
    return null;
  }
  return data.signedUrl;
}

export async function uploadPrivateFile(
  folder: string,
  file: File | Blob,
  originalName: string
): Promise<{ name: string; path: string; signedUrl: string } | null> {
  try {
    const fileExt = originalName.split('.').pop() || 'pdf';
    const cleanFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${fileExt}`;
    const filePath = `${folder.replace(/^\/+|\/+$/g, '')}/${cleanFileName}`;

    const { data, error } = await supabase.storage
      .from(PRIVATE_FILES_BUCKET)
      .upload(filePath, file, { cacheControl: '3600', upsert: false });
    if (error || !data?.path) {
      console.error('Error subiendo archivo privado a Supabase Storage:', error);
      return null;
    }

    const signedUrl = await resolvePrivateFileUrl(data.path);
    if (!signedUrl) return null;
    return { name: originalName, path: data.path, signedUrl };
  } catch (err) {
    console.error('Excepción subiendo archivo privado a Supabase Storage:', err);
    return null;
  }
}

/** Abre un archivo privado resolviendo primero su URL firmada. */
export async function openPrivateFile(
  value?: string | null,
  downloadName?: string
): Promise<boolean> {
  const clean = (value || '').trim();
  if (!clean) return false;

  if (clean.startsWith('data:') || clean.startsWith('blob:')) {
    const link = document.createElement('a');
    link.href = clean;
    if (downloadName) link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  }

  // Abrir la pestaña dentro del gesto del usuario evita bloqueos de popup
  // mientras se espera la URL firmada.
  const popup = window.open('', '_blank');
  const url = await resolvePrivateFileUrl(clean);
  if (!url) {
    popup?.close();
    return false;
  }
  if (popup) {
    popup.opener = null;
    popup.location.href = url;
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return true;
}
