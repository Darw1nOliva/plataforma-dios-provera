import { getProperties, getUrl, uploadData } from 'aws-amplify/storage';



const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB estricto



export type MediaFolder = 'branding' | 'leadership' | 'ministries';



function isBlockedInternalHost(hostname: string): boolean {

  const host = hostname.toLowerCase();

  if (

    host === 'localhost' ||

    host.endsWith('.local') ||

    host.endsWith('.internal') ||

    host === '0.0.0.0' ||

    host === '127.0.0.1' ||

    host === '::1' ||

    host === '169.254.169.254'

  ) {

    return true;

  }



  // Bloqueo de rangos privados IPv4 RFC1918 / link-local

  if (/^10\./.test(host)) return true;

  if (/^192\.168\./.test(host)) return true;

  if (/^169\.254\./.test(host)) return true;

  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;

  return false;

}



export function isValidHttpsUrl(rawUrl: string): boolean {

  const trimmed = rawUrl.trim();

  if (!trimmed || trimmed.length > 512) return false;

  try {

    const parsed = new URL(trimmed);

    if (parsed.protocol !== 'https:') return false;

    if (parsed.username || parsed.password) return false;

    if (!parsed.hostname.includes('.')) return false;

    if (isBlockedInternalHost(parsed.hostname)) return false;

    return true;

  } catch {

    return false;

  }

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



/**

 * Verifica mediante HeadObject (`getProperties`, permiso `read` en `media-clean/*`)

 * que la imagen sanitizada exista, evitando llamadas `list()` (`?list-type=2`) que disparan 403.

 */

async function objectExistsInCleanStorage(cleanKey: string): Promise<boolean> {

  try {

    const props = await getProperties({ path: cleanKey });

    return (props.size ?? 1) > 0;

  } catch {

    return false;

  }

}



/**

 * Sube una imagen a `quarantine/<folder>/<uuid>.<ext>`, verifica mediante `getProperties()`

 * que la Lambda `image-sanitizer` haya generado `media-clean/<folder>/<uuid>.webp`,

 * y retorna la ruta limpia verificada.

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

 * Resuelve la URL visualizable de un recurso (prioriza clave S3 `media-clean/*` verificada y cae a URL `https://`).

 */

export async function resolveMediaUrl(params: {

  key?: string | null;

  url?: string | null;

}): Promise<string | null> {

  const cleanKey = params.key?.trim();

  if (cleanKey && cleanKey.startsWith('media-clean/')) {

    try {

      const exists = await objectExistsInCleanStorage(cleanKey);

      if (exists) {

        const signed = await getUrl({

          path: cleanKey,

          options: {

            expiresIn: 3600,

          },

        });

        return signed.url.toString();

      }

    } catch {

      // Fallback a URL externa validada si existe

    }

  }



  const externalUrl = params.url?.trim();

  if (externalUrl && isValidHttpsUrl(externalUrl)) {

    return externalUrl;

  }



  return null;

}