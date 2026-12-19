
import { getUrl } from 'aws-amplify/storage';
import { extractGraphQLErrorMessage, getFilesDataClient } from './fileMetadataService';
import { isValidHttpsExternalUrl, isValidLegacyStorageKey } from './fileValidation';
import type {
  FileAccessDisposition,
  FileAccessUrlPayload,
  FileOperationResult,
} from './types';

interface CachedUrlEntry {
  payload: FileAccessUrlPayload;
  expiresAtMs: number;
}

const signedUrlCache = new Map<string, CachedUrlEntry>();
const CACHE_SAFETY_BUFFER_MS = 60_000; // Renovar 60s antes de caducar
const DEFAULT_TTL_MS = 10 * 60_000;

function cacheKey(scope: 'AUTH' | 'PUBLIC' | 'STORAGE', id: string, disposition = 'PREVIEW'): string {
  return `${scope}:${disposition}:${id}`;
}

export function invalidateFileUrlCache(fileId?: string): void {
  if (!fileId) {
    signedUrlCache.clear();
    return;
  }
  for (const key of Array.from(signedUrlCache.keys())) {
    if (key.endsWith(`:${fileId}`)) {
      signedUrlCache.delete(key);
    }
  }
}

export function buildPersistentFileRef(fileId: string): string {
  return `file://${fileId.trim()}`;
}

export function extractFileIdFromRef(rawRef: string | null | undefined): string | null {
  if (!rawRef) return null;
  const trimmed = rawRef.trim();
  if (!trimmed.startsWith('file://')) return null;
  const id = trimmed.slice('file://'.length).trim();
  return id.length > 0 ? id : null;
}

/**
 * Genera bajo demanda una URL firmada temporal para usuarios autenticados autorizados.
 * Soporta tanto archivos privados (`private/*`) como públicos (`public-media/*`).
 */
export async function getSignedFileAccessUrl(
  fileId: string,
  disposition: FileAccessDisposition = 'PREVIEW',
  options?: { bypassCache?: boolean }
): Promise<FileOperationResult<FileAccessUrlPayload>> {
  const cleanId = fileId.trim();
  if (!cleanId) {
    return { ok: false, message: 'Identificador de archivo inválido.' };
  }

  const key = cacheKey('AUTH', cleanId, disposition);
  if (!options?.bypassCache && disposition === 'PREVIEW') {
    const cached = signedUrlCache.get(key);
    if (cached && cached.expiresAtMs - CACHE_SAFETY_BUFFER_MS > Date.now()) {
      return { ok: true, message: 'URL en caché temporal.', data: cached.payload };
    }
  }

  const client = getFilesDataClient();
  const { data, errors } = await client.queries.getFileAccessUrl(
    { fileId: cleanId, disposition },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo obtener acceso al archivo.'),
    };
  }

  if (!data.ok || !data.url) {
    return { ok: false, message: data.message || 'Acceso denegado al archivo.' };
  }

  const payload: FileAccessUrlPayload = {
    fileId: data.fileId ?? cleanId,
    url: data.url,
    storageKey: data.storageKey ?? null,
    mimeType: data.mimeType ?? null,
    displayName: data.displayName ?? null,
    version: data.version ?? null,
    expiresAt: data.expiresAt ?? null,
  };

  if (disposition === 'PREVIEW') {
    const parsedExpiry = payload.expiresAt ? Date.parse(payload.expiresAt) : NaN;
    signedUrlCache.set(key, {
      payload,
      expiresAtMs: Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + DEFAULT_TTL_MS,
    });
  }

  return {
    ok: true,
    message: data.message,
    data: payload,
  };
}

/**
 * Resuelve un `fileId` marcado como `PUBLIC_PORTAL` para el portal público.
 * Nunca expone archivos privados (`PRIVATE`).
 */
export async function resolvePublicFileUrl(
  fileId: string,
  authMode: 'apiKey' | 'userPool' | 'identityPool' = 'apiKey'
): Promise<string | null> {
  const cleanId = fileId.trim();
  if (!cleanId) return null;

  const key = cacheKey('PUBLIC', cleanId);
  const cached = signedUrlCache.get(key);
  if (cached && cached.expiresAtMs - CACHE_SAFETY_BUFFER_MS > Date.now()) {
    return cached.payload.url;
  }

  try {
    const client = getFilesDataClient();
    const { data, errors } = await client.queries.resolvePublicFile(
      { fileId: cleanId },
      { authMode }
    );
    if (errors?.length || !data?.ok || !data.url) {
      return null;
    }

    const parsedExpiry = data.expiresAt ? Date.parse(data.expiresAt) : NaN;
    signedUrlCache.set(key, {
      payload: {
        fileId: data.fileId ?? cleanId,
        url: data.url,
        storageKey: data.storageKey ?? null,
        mimeType: data.mimeType ?? null,
        displayName: data.displayName ?? null,
        version: data.version ?? null,
        expiresAt: data.expiresAt ?? null,
      },
      expiresAtMs: Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + DEFAULT_TTL_MS,
    });

    return data.url;
  } catch {
    return null;
  }
}

/**
 * Resolución unificada y retrocompatible para cualquier entidad del CMS o portal público:
 * 1) Prioriza `fileId` administrado por el Administrador de Archivos.
 * 2) Luego `storageKey` heredada (`media-clean/*` o `public-media/*`).
 * 3) Por último `externalUrl` validada anti-SSRF (`https://`).
 */
export async function resolveEntityMediaUrl(params: {
  fileId?: string | null;
  storageKey?: string | null;
  externalUrl?: string | null;
  preferAuthenticated?: boolean;
}): Promise<string | null> {
  const fileId = params.fileId?.trim() || extractFileIdFromRef(params.externalUrl);

  if (fileId) {
    if (params.preferAuthenticated) {
      const authRes = await getSignedFileAccessUrl(fileId, 'PREVIEW');
      if (authRes.ok && authRes.data?.url) {
        return authRes.data.url;
      }
    }
    const pubUrl = await resolvePublicFileUrl(
      fileId,
      params.preferAuthenticated ? 'userPool' : 'apiKey'
    );
    if (pubUrl) return pubUrl;
  }

  const key = params.storageKey?.trim();
  if (key && isValidLegacyStorageKey(key)) {
    const sKey = cacheKey('STORAGE', key);
    const cached = signedUrlCache.get(sKey);
    if (cached && cached.expiresAtMs - CACHE_SAFETY_BUFFER_MS > Date.now()) {
      return cached.payload.url;
    }
    try {
      const { url } = await getUrl({
        path: key,
        options: { expiresIn: 3600, validateObjectExistence: false },
      });
      const resolved = url.toString();
      signedUrlCache.set(sKey, {
        payload: { fileId: key, url: resolved, storageKey: key },
        expiresAtMs: Date.now() + 50 * 60_000,
      });
      return resolved;
    } catch {
      // Continuar hacia fallback externo si existe
    }
  }

  const external = params.externalUrl?.trim();
  if (external && isValidHttpsExternalUrl(external)) {
    return external;
  }

  return null;
}

export async function copyToClipboardSafe(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

