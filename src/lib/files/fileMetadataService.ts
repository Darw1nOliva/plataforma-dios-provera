
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../../amplify/data/resource';
import type {
  FileFolderItem,
  FileListFilters,
  FileListPage,
  FileOperationResult,
  FileReferenceItem,
  FileVisibility,
  StoredFileItem,
} from './types';

let cachedClient: ReturnType<typeof generateClient<Schema>> | null = null;

export function getFilesDataClient() {
  if (!cachedClient) {
    cachedClient = generateClient<Schema>();
  }
  return cachedClient;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeStoredFile(raw: Partial<StoredFileItem>): StoredFileItem {
  const references = Array.isArray(raw.references) ? raw.references : [];
  return {
    fileId: String(raw.fileId ?? ''),
    churchId: String(raw.churchId ?? 'MAIN'),
    folderId: String(raw.folderId ?? 'ROOT'),
    folderPath: String(raw.folderPath ?? '/'),
    storageKey: String(raw.storageKey ?? ''),
    originalName: String(raw.originalName ?? 'archivo'),
    displayName: String(raw.displayName ?? raw.originalName ?? 'archivo'),
    extension: String(raw.extension ?? ''),
    mimeType: String(raw.mimeType ?? 'application/octet-stream'),
    category: (raw.category as StoredFileItem['category']) ?? 'IMAGE',
    sizeBytes: Number(raw.sizeBytes ?? 0),
    checksumSha256: raw.checksumSha256 ?? null,
    visibility: (raw.visibility as FileVisibility) ?? 'PRIVATE',
    status: (raw.status as StoredFileItem['status']) ?? 'ACTIVE',
    version: Number(raw.version ?? 1),
    uploadedByUserId: String(raw.uploadedByUserId ?? ''),
    uploadedByEmail: String(raw.uploadedByEmail ?? ''),
    updatedByUserId: raw.updatedByUserId ?? null,
    uploadedAt: String(raw.uploadedAt ?? new Date().toISOString()),
    updatedAt: String(raw.updatedAt ?? raw.uploadedAt ?? new Date().toISOString()),
    referenceCount: typeof raw.referenceCount === 'number' ? raw.referenceCount : references.length,
    references,
  };
}

export function extractGraphQLErrorMessage(
  errors: Array<{ message?: string }> | undefined,
  fallback: string
): string {
  if (!errors || errors.length === 0) return fallback;
  const first = errors.find((e) => typeof e?.message === 'string' && e.message.trim().length > 0);
  return first?.message?.trim() ?? fallback;
}

// ============================================================================
// CARPETAS Y SUBCARPETAS
// ============================================================================

export async function listFileFolders(): Promise<FileOperationResult<FileFolderItem[]>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.queries.listFileFolders({ authMode: 'userPool' });

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudieron cargar las carpetas.'),
      data: [],
    };
  }

  if (!data.ok) {
    return { ok: false, message: data.message, data: [] };
  }

  const folders = safeJsonParse<FileFolderItem[]>(data.foldersJson, []);
  return {
    ok: true,
    message: data.message,
    data: folders,
  };
}

export async function createFileFolder(params: {
  name: string;
  parentFolderId?: string;
}): Promise<FileOperationResult<FileFolderItem>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.createFileFolder(
    {
      name: params.name.trim(),
      parentFolderId: params.parentFolderId,
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo crear la carpeta.'),
    };
  }

  if (!data.ok) {
    return { ok: false, message: data.message };
  }

  const parsed = safeJsonParse<FileFolderItem | undefined>(data.folderJson, undefined);
  return {
    ok: true,
    message: data.message,
    data: parsed,
  };
}

export async function renameFileFolder(params: {
  folderId: string;
  name: string;
}): Promise<FileOperationResult<{ folderId: string }>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.renameFileFolder(
    {
      folderId: params.folderId,
      name: params.name.trim(),
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo renombrar la carpeta.'),
    };
  }

  return {
    ok: Boolean(data.ok),
    message: data.message,
    data: data.folderId ? { folderId: data.folderId } : undefined,
  };
}

export async function deleteFileFolder(
  folderId: string
): Promise<FileOperationResult<{ folderId: string }>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.deleteFileFolder(
    { folderId },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo eliminar la carpeta.'),
    };
  }

  return {
    ok: Boolean(data.ok),
    message: data.message,
    data: data.folderId ? { folderId: data.folderId } : undefined,
  };
}

// ============================================================================
// LISTADO PAGINADO Y CONSULTA DE METADATOS
// ============================================================================

export async function listStoredFiles(
  filters: FileListFilters = {}
): Promise<FileOperationResult<FileListPage>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.queries.listStoredFiles(
    {
      folderId: filters.folderId && filters.folderId !== 'ALL' ? filters.folderId : undefined,
      category: filters.category && filters.category !== 'ALL' ? filters.category : undefined,
      extension: filters.extension && filters.extension !== 'ALL' ? filters.extension : undefined,
      visibility:
        filters.visibility && filters.visibility !== 'ALL' ? filters.visibility : undefined,
      usageFilter:
        filters.usageFilter && filters.usageFilter !== 'ALL' ? filters.usageFilter : undefined,
      search: filters.search?.trim() || undefined,
      limit: filters.limit ?? 24,
      nextToken: filters.nextToken ?? undefined,
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudieron consultar los archivos.'),
      data: { items: [], nextToken: null, totalReturned: 0 },
    };
  }

  if (!data.ok) {
    return {
      ok: false,
      message: data.message,
      data: { items: [], nextToken: null, totalReturned: 0 },
    };
  }

  const rawItems = safeJsonParse<Array<Partial<StoredFileItem>>>(data.itemsJson, []);
  const items = rawItems.map(normalizeStoredFile);

  return {
    ok: true,
    message: data.message,
    data: {
      items,
      nextToken: data.nextToken ?? null,
      totalReturned: data.totalReturned ?? items.length,
    },
  };
}

// ============================================================================
// CICLO DE VIDA DE METADATOS (CARGA, REEMPLAZO, EDICIÓN Y BORRADO)
// ============================================================================

export async function initFileUploadSession(params: {
  originalName: string;
  displayName?: string;
  mimeType: string;
  sizeBytes: number;
  folderId?: string;
  visibility?: FileVisibility;
}): Promise<
  FileOperationResult<{
    fileId: string;
    uploadUrl: string;
    contentType: string;
    expiresAt?: string | null;
  }>
> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.initFileUpload(
    {
      originalName: params.originalName,
      displayName: params.displayName,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      folderId: params.folderId,
      visibility: params.visibility ?? 'PRIVATE',
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo iniciar la carga del archivo.'),
    };
  }

  if (!data.ok || !data.fileId || !data.uploadUrl) {
    return { ok: false, message: data.message || 'Canal de carga rechazado por el servidor.' };
  }

  return {
    ok: true,
    message: data.message,
    data: {
      fileId: data.fileId,
      uploadUrl: data.uploadUrl,
      contentType: data.contentType ?? params.mimeType,
      expiresAt: data.expiresAt ?? null,
    },
  };
}

export async function finalizeFileUploadSession(
  fileId: string
): Promise<FileOperationResult<StoredFileItem>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.finalizeFileUpload(
    { fileId },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo verificar el archivo subido.'),
    };
  }

  if (!data.ok) {
    return { ok: false, message: data.message };
  }

  const parsed = safeJsonParse<Partial<StoredFileItem> | null>(data.fileJson, null);
  return {
    ok: true,
    message: data.message,
    data: parsed ? normalizeStoredFile(parsed) : undefined,
  };
}

export async function initFileReplaceSession(params: {
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<
  FileOperationResult<{
    fileId: string;
    uploadUrl: string;
    contentType: string;
    expiresAt?: string | null;
  }>
> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.initFileReplace(
    {
      fileId: params.fileId,
      originalName: params.originalName,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo iniciar el reemplazo del archivo.'),
    };
  }

  if (!data.ok || !data.fileId || !data.uploadUrl) {
    return { ok: false, message: data.message || 'Reemplazo rechazado por el servidor.' };
  }

  return {
    ok: true,
    message: data.message,
    data: {
      fileId: data.fileId,
      uploadUrl: data.uploadUrl,
      contentType: data.contentType ?? params.mimeType,
      expiresAt: data.expiresAt ?? null,
    },
  };
}

export async function finalizeFileReplaceSession(params: {
  fileId: string;
  originalName: string;
}): Promise<FileOperationResult<StoredFileItem>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.finalizeFileReplace(
    {
      fileId: params.fileId,
      originalName: params.originalName,
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo confirmar el reemplazo del archivo.'),
    };
  }

  if (!data.ok) {
    return { ok: false, message: data.message };
  }

  const parsed = safeJsonParse<Partial<StoredFileItem> | null>(data.fileJson, null);
  return {
    ok: true,
    message: data.message,
    data: parsed ? normalizeStoredFile(parsed) : undefined,
  };
}

export async function updateFileMetadata(params: {
  fileId: string;
  displayName?: string;
  folderId?: string;
  visibility?: FileVisibility;
}): Promise<FileOperationResult<StoredFileItem>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.updateFileMetadata(
    {
      fileId: params.fileId,
      displayName: params.displayName,
      folderId: params.folderId,
      visibility: params.visibility,
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudieron actualizar los metadatos.'),
    };
  }

  if (!data.ok) {
    return { ok: false, message: data.message };
  }

  const parsed = safeJsonParse<Partial<StoredFileItem> | null>(data.fileJson, null);
  return {
    ok: true,
    message: data.message,
    data: parsed ? normalizeStoredFile(parsed) : undefined,
  };
}

export async function deleteStoredFile(
  fileId: string
): Promise<FileOperationResult<{ fileId: string }>> {
  const client = getFilesDataClient();
  const { data, errors } = await client.mutations.deleteStoredFile(
    { fileId },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(errors, 'No se pudo eliminar el archivo.'),
    };
  }

  const references = safeJsonParse<FileReferenceItem[]>(data.referencesJson, []);
  return {
    ok: Boolean(data.ok),
    message: data.message,
    data: data.fileId ? { fileId: data.fileId } : undefined,
    references: references.length > 0 ? references : undefined,
  };
}
