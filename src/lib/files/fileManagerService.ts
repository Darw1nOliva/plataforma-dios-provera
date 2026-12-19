
import {
  createFileFolder,
  deleteFileFolder,
  deleteStoredFile,
  finalizeFileReplaceSession,
  finalizeFileUploadSession,
  initFileReplaceSession,
  initFileUploadSession,
  listFileFolders,
  listStoredFiles,
  renameFileFolder,
  updateFileMetadata,
} from './fileMetadataService';
import {
  fetchProtectedCsvText,
  fetchProtectedFileAsBlob,
  triggerBrowserDownload,
  uploadFileToPresignedUrl,
} from './physicalStorageService';
import {
  buildPersistentFileRef,
  copyToClipboardSafe,
  getSignedFileAccessUrl,
  invalidateFileUrlCache,
  resolveEntityMediaUrl,
  resolvePublicFileUrl,
} from './fileUrlService';
import {
  getFileModuleLabel,
  syncEntityFileReference,
  unlinkEntityFileReference,
} from './fileAssociationService';
import { validateFileForUpload } from './fileValidation';
import type {
  BatchUploadResult,
  FileCategory,
  FileOperationResult,
  FileUploadProgressEvent,
  FileVisibility,
  StoredFileItem,
} from './types';

export interface UploadSingleFileParams {
  file: File;
  displayName?: string;
  folderId?: string;
  visibility?: FileVisibility;
  allowedCategories?: FileCategory[];
  onProgress?: (event: FileUploadProgressEvent) => void;
  signal?: AbortSignal;
}

/**
 * Flujo completo y seguro de carga de un archivo:
 * 1) Validación en cliente (formato, tamaño, MIME).
 * 2) Solicitud de canal presignado temporal a Lambda `file-manager` (staging).
 * 3) Transferencia directa a S3 con progreso real (0-100%).
 * 4) Verificación binaria / sanitización en servidor y activación en DynamoDB.
 */
export async function uploadSingleFile(
  params: UploadSingleFileParams
): Promise<FileOperationResult<StoredFileItem>> {
  const { file, displayName, folderId, visibility = 'PRIVATE', allowedCategories, onProgress, signal } =
    params;

  const fileName = file?.name || 'archivo';

  onProgress?.({
    fileName,
    stage: 'VALIDATING',
    progress: 5,
    message: 'Validando formato y tamaño...',
  });

  const validation = validateFileForUpload(file, { allowedCategories });
  if (!validation.ok) {
    onProgress?.({
      fileName,
      stage: 'ERROR',
      progress: 0,
      error: validation.message,
    });
    return { ok: false, message: validation.message };
  }

  onProgress?.({
    fileName: validation.sanitizedName,
    stage: 'INIT',
    progress: 12,
    message: 'Preparando canal cifrado de subida...',
  });

  const initRes = await initFileUploadSession({
    originalName: validation.sanitizedName,
    displayName: displayName?.trim() || validation.sanitizedName,
    mimeType: validation.canonicalMime,
    sizeBytes: file.size,
    folderId,
    visibility,
  });

  if (!initRes.ok || !initRes.data) {
    onProgress?.({
      fileName: validation.sanitizedName,
      stage: 'ERROR',
      progress: 0,
      error: initRes.message,
    });
    return { ok: false, message: initRes.message };
  }

  try {
    await uploadFileToPresignedUrl({
      uploadUrl: initRes.data.uploadUrl,
      file,
      contentType: initRes.data.contentType,
      signal,
      onProgress: (pct) => {
        // Mapea el 0-100% de S3 al rango 15%-85% del flujo total
        const mapped = 15 + Math.round(pct * 0.7);
        onProgress?.({
          fileName: validation.sanitizedName,
          stage: 'UPLOADING',
          progress: mapped,
          message: `Subiendo a almacenamiento seguro (${pct}%)...`,
        });
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error durante la carga a S3.';
    onProgress?.({
      fileName: validation.sanitizedName,
      stage: 'ERROR',
      progress: 0,
      error: message,
    });
    return { ok: false, message };
  }

  onProgress?.({
    fileName: validation.sanitizedName,
    stage: 'FINALIZING',
    progress: 90,
    message: 'Verificando firma real y sanitizando contenido...',
  });

  const finalRes = await finalizeFileUploadSession(initRes.data.fileId);
  if (!finalRes.ok || !finalRes.data) {
    onProgress?.({
      fileName: validation.sanitizedName,
      stage: 'ERROR',
      progress: 0,
      error: finalRes.message,
    });
    return { ok: false, message: finalRes.message };
  }

  onProgress?.({
    fileName: validation.sanitizedName,
    stage: 'DONE',
    progress: 100,
    message: 'Archivo guardado correctamente.',
    file: finalRes.data,
  });

  return finalRes;
}

export interface UploadMultipleFilesParams {
  files: File[];
  folderId?: string;
  visibility?: FileVisibility;
  allowedCategories?: FileCategory[];
  concurrency?: number;
  onFileProgress?: (index: number, event: FileUploadProgressEvent) => void;
  signal?: AbortSignal;
}

/**
 * Carga múltiple con cola concurrente controlada (por defecto 3 archivos en paralelo)
 * e informe de progreso independiente por archivo.
 */
export async function uploadMultipleFiles(
  params: UploadMultipleFilesParams
): Promise<BatchUploadResult> {
  const {
    files,
    folderId,
    visibility = 'PRIVATE',
    allowedCategories,
    concurrency = 3,
    onFileProgress,
    signal,
  } = params;

  const succeeded: StoredFileItem[] = [];
  const failed: Array<{ fileName: string; error: string }> = [];

  if (files.length === 0) {
    return { succeeded, failed };
  }

  files.forEach((f, idx) => {
    onFileProgress?.(idx, {
      fileName: f.name,
      stage: 'QUEUED',
      progress: 0,
      message: 'En cola...',
    });
  });

  let cursor = 0;
  const workerCount = Math.min(Math.max(concurrency, 1), files.length);

  const worker = async () => {
    while (cursor < files.length) {
      if (signal?.aborted) break;
      const currentIdx = cursor;
      cursor += 1;
      const file = files[currentIdx];

      const result = await uploadSingleFile({
        file,
        folderId,
        visibility,
        allowedCategories,
        signal,
        onProgress: (ev) => onFileProgress?.(currentIdx, ev),
      });

      if (result.ok && result.data) {
        succeeded.push(result.data);
      } else {
        failed.push({ fileName: file.name, error: result.message });
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { succeeded, failed };
}

/**
 * Reemplazo seguro del archivo físico (EXCLUSIVO SA y ADM):
 * conserva el mismo `fileId` y todas las asociaciones en los módulos del CMS.
 */
export async function replaceExistingFile(params: {
  existingFile: Pick<StoredFileItem, 'fileId' | 'category'>;
  newFile: File;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<FileOperationResult<StoredFileItem>> {
  const { existingFile, newFile, onProgress, signal } = params;

  const validation = validateFileForUpload(newFile, {
    expectedCategory: existingFile.category,
  });
  if (!validation.ok) {
    return { ok: false, message: validation.message };
  }

  onProgress?.(10);
  const initRes = await initFileReplaceSession({
    fileId: existingFile.fileId,
    originalName: validation.sanitizedName,
    mimeType: validation.canonicalMime,
    sizeBytes: newFile.size,
  });

  if (!initRes.ok || !initRes.data) {
    return { ok: false, message: initRes.message };
  }

  try {
    await uploadFileToPresignedUrl({
      uploadUrl: initRes.data.uploadUrl,
      file: newFile,
      contentType: initRes.data.contentType,
      signal,
      onProgress: (pct) => onProgress?.(15 + Math.round(pct * 0.7)),
    });
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Error al transferir el archivo de reemplazo.',
    };
  }

  onProgress?.(92);
  const finalRes = await finalizeFileReplaceSession({
    fileId: existingFile.fileId,
    originalName: validation.sanitizedName,
  });

  if (finalRes.ok) {
    invalidateFileUrlCache(existingFile.fileId);
    onProgress?.(100);
  }

  return finalRes;
}

/**
 * Descarga segura bajo demanda mediante URL firmada temporal.
 */
export async function downloadStoredFile(
  fileId: string,
  fallbackFileName?: string
): Promise<FileOperationResult<{ url: string; expiresAt?: string | null }>> {
  const accessRes = await getSignedFileAccessUrl(fileId, 'DOWNLOAD', { bypassCache: true });
  if (!accessRes.ok || !accessRes.data?.url) {
    return { ok: false, message: accessRes.message };
  }

  triggerBrowserDownload(accessRes.data.url, fallbackFileName ?? accessRes.data.displayName ?? undefined);
  return {
    ok: true,
    message: 'Descarga iniciada.',
    data: { url: accessRes.data.url, expiresAt: accessRes.data.expiresAt },
  };
}

/**
 * Carga un archivo protegido (PDF o imagen) como `blob:` seguro para el visor modal.
 * Recordar invocar `URL.revokeObjectURL(data.objectUrl)` al cerrar la vista previa.
 */
export async function loadProtectedFilePreviewBlob(
  fileId: string,
  signal?: AbortSignal
): Promise<FileOperationResult<{ objectUrl: string; contentType: string; displayName?: string | null }>> {
  const accessRes = await getSignedFileAccessUrl(fileId, 'PREVIEW');
  if (!accessRes.ok || !accessRes.data?.url) {
    return { ok: false, message: accessRes.message };
  }

  try {
    const { objectUrl, contentType } = await fetchProtectedFileAsBlob(accessRes.data.url, signal);
    return {
      ok: true,
      message: 'Vista previa lista.',
      data: {
        objectUrl,
        contentType,
        displayName: accessRes.data.displayName,
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'No se pudo cargar la vista previa.',
    };
  }
}

/**
 * Obtiene el contenido textual de un CSV protegido para su vista previa tabular.
 */
export async function loadProtectedCsvPreviewText(
  fileId: string,
  signal?: AbortSignal
): Promise<FileOperationResult<{ text: string; displayName?: string | null }>> {
  const accessRes = await getSignedFileAccessUrl(fileId, 'PREVIEW');
  if (!accessRes.ok || !accessRes.data?.url) {
    return { ok: false, message: accessRes.message };
  }

  try {
    const text = await fetchProtectedCsvText(accessRes.data.url, 2 * 1024 * 1024, signal);
    return {
      ok: true,
      message: 'CSV cargado para vista previa.',
      data: { text, displayName: accessRes.data.displayName },
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'No se pudo leer el archivo CSV.',
    };
  }
}

export {
  // Carpetas
  listFileFolders,
  createFileFolder,
  renameFileFolder,
  deleteFileFolder,
  // Metadatos y borrado
  listStoredFiles,
  updateFileMetadata,
  deleteStoredFile,
  // URLs y referencias
  getSignedFileAccessUrl,
  resolvePublicFileUrl,
  resolveEntityMediaUrl,
  buildPersistentFileRef,
  invalidateFileUrlCache,
  copyToClipboardSafe,
  // Asociaciones por módulo
  syncEntityFileReference,
  unlinkEntityFileReference,
  getFileModuleLabel,
};