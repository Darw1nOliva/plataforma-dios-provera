
export type FileCategory = 'IMAGE' | 'PDF' | 'CSV';

export type FileVisibility = 'PRIVATE' | 'PUBLIC_PORTAL';

export type StoredFileStatus = 'PENDING_UPLOAD' | 'ACTIVE' | 'ARCHIVED';

export type AllowedFileExtension = 'svg' | 'jpg' | 'jpeg' | 'webp' | 'png' | 'pdf' | 'csv';

export type FileUsageFilter = 'ALL' | 'IN_USE' | 'UNUSED';

export type FileAccessDisposition = 'PREVIEW' | 'DOWNLOAD';

export type FileAssociationModule =
  | 'CMS_IDENTITY'
  | 'CMS_LEADERSHIP'
  | 'MINISTRY'
  | 'EVENT'
  | 'NEWS_NOTICE'
  | 'CANVA_RESOURCE'
  | 'CMS_OTHER';

export const ROOT_FOLDER_ID = 'ROOT';

export interface FileFolderItem {
  folderId: string;
  churchId: string;
  name: string;
  slug: string;
  parentFolderId: string;
  path: string;
  createdByUserId: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface FileReferenceItem {
  referenceId: string;
  churchId: string;
  fileId: string;
  entityKey: string;
  module: FileAssociationModule | string;
  entityType: string;
  entityId: string;
  fieldName: string;
  entityLabel: string;
  createdByUserId: string;
  linkedAt: string;
}

export interface StoredFileItem {
  fileId: string;
  churchId: string;
  folderId: string;
  folderPath: string;
  storageKey: string;
  originalName: string;
  displayName: string;
  extension: AllowedFileExtension | string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  checksumSha256?: string | null;
  visibility: FileVisibility;
  status: StoredFileStatus;
  version: number;
  uploadedByUserId: string;
  uploadedByEmail: string;
  updatedByUserId?: string | null;
  uploadedAt: string;
  updatedAt: string;
  referenceCount: number;
  references: FileReferenceItem[];
}

export interface FileListFilters {
  folderId?: string;
  category?: FileCategory | 'ALL';
  extension?: AllowedFileExtension | 'ALL';
  visibility?: FileVisibility | 'ALL';
  usageFilter?: FileUsageFilter;
  search?: string;
  limit?: number;
  nextToken?: string | null;
}

export interface FileListPage {
  items: StoredFileItem[];
  nextToken: string | null;
  totalReturned: number;
}

export interface FileAccessUrlPayload {
  fileId: string;
  url: string;
  storageKey?: string | null;
  mimeType?: string | null;
  displayName?: string | null;
  version?: number | null;
  expiresAt?: string | null;
}

export type FileUploadStage =
  | 'QUEUED'
  | 'VALIDATING'
  | 'INIT'
  | 'UPLOADING'
  | 'FINALIZING'
  | 'DONE'
  | 'ERROR';

export interface FileUploadProgressEvent {
  fileName: string;
  stage: FileUploadStage;
  progress: number;
  message?: string;
  error?: string;
  file?: StoredFileItem;
}

export interface BatchUploadResult {
  succeeded: StoredFileItem[];
  failed: Array<{ fileName: string; error: string }>;
}

export interface FileOperationResult<T = unknown> {
  ok: boolean;
  message: string;
  data?: T;
  references?: FileReferenceItem[];
}

export interface FileAuthActor {
  userId?: string | null;
  churchId?: string | null;
  baseRole?: 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM' | string | null;
  departmentId?: string | null;
  canMedia?: boolean | null;
  status?: 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED' | string | null;
}

export interface FilePermissions {
  /** Acceso al panel principal /admin/archivos (SA, ADM, MED, AUD en lectura). */
  canAccessFileManager: boolean;
  /** Consultar la biblioteca en selectores integrados (SA, ADM, MED, LIDER, AUD). */
  canViewLibrary: boolean;
  /** Subir archivos nuevos (SA, ADM, MED, LIDER). */
  canUploadFiles: boolean;
  /** Crear carpetas y subcarpetas (SA, ADM, MED). */
  canCreateFolders: boolean;
  /** Renombrar o eliminar carpetas vacías (solo SA y ADM). */
  canManageFolders: boolean;
  /** Editar metadatos, mover carpeta, cambiar visibilidad o reemplazar archivo original (solo SA y ADM). */
  canManageOriginalFiles: boolean;
  /** Eliminar archivos originales desde /admin/archivos (solo SA y ADM). */
  canDeleteOriginalFiles: boolean;
  /** Quitar o cambiar la referencia de un archivo en formularios CMS sin tocar el original. */
  canUnlinkEntityFile: boolean;
  /** Solicitar URLs firmadas temporales para vista previa y descarga de archivos privados. */
  canDownloadPrivateFiles: boolean;
  /** Indica perfil de auditoría estrictamente solo lectura. */
  isReadOnlyAudit: boolean;
}

