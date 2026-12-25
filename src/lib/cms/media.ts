import { getProperties, getUrl, uploadData } from 'aws-amplify/storage';
import { resolveEntityMediaUrl } from '@/lib/files/fileUrlService';
import { isValidHttpsExternalUrl } from '@/lib/files/fileValidation';

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB estricto
const STATIC_IMAGE_PATH_REGEX = /^\/[a-zA-Z0-9._/-]+\.(png|jpe?g|webp|svg|ico)$/i;

export type MediaFolder = 'branding' | 'leadership' | 'ministries';

/**
 * Reutiliza la validación anti-SSRF endurecida (IPv4 privadas, metadata cloud e IPv6 interno)
 * definida en `src/lib/files/fileValidation.ts`.
 */
export function isValidHttpsUrl(rawUrl: string): boolean {
  return isValidHttpsExternalUrl(rawUrl);
}

/**
 * Valida y normaliza rutas de activos estáticos del repositorio (`public/logo.png` -> `/logo.png`),
 * bloqueando path traversal (`..`), redirecciones protocol-relative (`//`) y extensiones no gráficas.
 */
export function normalizeSafeStaticImagePath(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('/') && !/^public\//i.test(trimmed)) {
    return null;
  }
  const normalized = /^\/?public\//i.test(trimmed)
    ? `/${trimmed.replace(/^\/?public\//i, '')}`
    : trimmed;

  if (
    normalized.startsWith('//') ||
    normalized.includes('//') ||
    normalized.includes('..') ||
    !STATIC_IMAGE_PATH_REGEX.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

export function buildWhatsappHref(rawPhone: string, message?: string): string | null {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  const fullDigits = digits.length === 8 ? `504${digits}` : digits;
  const cleanMessage = message?.trim().slice(0, 300);
  const encodedText = cleanMessage ? `?text=${encodeURIComponent(cleanMessage)}` : '';
  return `https://wa.me/${fullDigits}${encodedText}`;
}

function extensionFromMime(mime: string): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function generateUuid(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function objectExistsInCleanStorage(cleanKey: string): Promise<boolean> {
  try {
    const props = await getProperties({ path: cleanKey });
    return (props.size ?? 1) > 0;
  } catch {
    return false;
  }
}

/**
 * Compatibilidad heredada para módulos aún no migrados al Administrador de Archivos.
 */
export async function uploadSanitizedImage(
  file: File,
  folder: MediaFolder
): Promise<{ cleanKey: string; previewUrl: string }> {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error(
      'Formato no permitido. Solo se aceptan imágenes auténticas JPEG, PNG o WebP (SVG bloqueado).'
    );
  }

  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    throw new Error('La imagen debe pesar más de 0 bytes y como máximo 5 MB.');
  }

  const uuid = generateUuid();
  const ext = extensionFromMime(file.type);
  const quarantinePath = `quarantine/${folder}/${uuid}.${ext}`;
  const cleanKey = `media-clean/${folder}/${uuid}.webp`;

  await uploadData({
    path: quarantinePath,
    data: file,
    options: {
      contentType: file.type,
    },
  }).result;

  const maxAttempts = 12;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await waitMs(attempt === 0 ? 1100 : 1200);
    const ready = await objectExistsInCleanStorage(cleanKey);
    if (ready) {
      const signed = await getUrl({
        path: cleanKey,
        options: {
          expiresIn: 3600,
        },
      });
      return {
        cleanKey,
        previewUrl: signed.url.toString(),
      };
    }
  }

  throw new Error(
    'La imagen fue enviada a cuarentena, pero no superó la verificación de seguridad o tardó demasiado en sanitizarse. Verifica que sea una foto JPEG, PNG o WebP válida.'
  );
}

/**
 * Resolución unificada y retrocompatible:
 * 1) `fileId` del Administrador de Archivos.
 * 2) `key` heredada (`media-clean/*` o `public-media/*`).
 * 3) Activo estático local (`/logo.png`) o `url` externa validada anti-SSRF (`https://`).
 */
export async function resolveMediaUrl(params: {
  fileId?: string | null;
  key?: string | null;
  url?: string | null;
  preferAuthenticated?: boolean;
}): Promise<string | null> {
  if (!params.fileId && !params.key && params.url) {
    const safeStatic = normalizeSafeStaticImagePath(params.url);
    if (safeStatic) {
      return safeStatic;
    }
  }

  return resolveEntityMediaUrl({
    fileId: params.fileId ?? null,
    storageKey: params.key ?? null,
    externalUrl: params.url ?? null,
    preferAuthenticated: params.preferAuthenticated ?? false,
  });
}