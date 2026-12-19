
import type { FileAuthActor, FilePermissions } from './types';

const EMPTY_PERMISSIONS: FilePermissions = {
  canAccessFileManager: false,
  canViewLibrary: false,
  canUploadFiles: false,
  canCreateFolders: false,
  canManageFolders: false,
  canManageOriginalFiles: false,
  canDeleteOriginalFiles: false,
  canUnlinkEntityFile: false,
  canDownloadPrivateFiles: false,
  isReadOnlyAudit: false,
};

/**
 * Resuelve los permisos granulares del Administrador de Archivos alineados
 * con la matriz RBAC + ABAC v2.0 y verificados de nuevo en la Lambda `file-manager`.
 *
 * Reglas clave:
 * - Acceso al módulo `/admin/archivos`: SA, ADM, MED (`canMedia === true`) y AUD (solo lectura).
 * - Gestión y eliminación de archivos originales: EXCLUSIVO de SA y ADM.
 * - Desvinculación de referencias en formularios CMS: SA, ADM, MED y LIDER (nunca borra el original).
 */
export function resolveFilePermissions(actor?: FileAuthActor | null): FilePermissions {
  if (!actor) return EMPTY_PERMISSIONS;

  const isActive = !actor.status || actor.status === 'ACTIVE';
  if (!isActive) return EMPTY_PERMISSIONS;

  const role = String(actor.baseRole ?? '').toUpperCase();
  const isSA = role === 'SA';
  const isADM = role === 'ADM';
  const isCentralAdmin = isSA || isADM;
  const isLider = role === 'LIDER';
  const isAud = role === 'AUD';
  const hasMediaCap = Boolean(actor.canMedia);

  const canAccessFileManager = isCentralAdmin || hasMediaCap || isAud;
  const canViewLibrary = canAccessFileManager || isLider;
  const canUploadFiles = isCentralAdmin || hasMediaCap || isLider;
  const canCreateFolders = isCentralAdmin || hasMediaCap;
  const canManageFolders = isCentralAdmin;
  const canManageOriginalFiles = isCentralAdmin;
  const canDeleteOriginalFiles = isCentralAdmin;
  const canUnlinkEntityFile = isCentralAdmin || hasMediaCap || isLider;
  const canDownloadPrivateFiles = canViewLibrary;
  const isReadOnlyAudit = isAud && !isCentralAdmin && !hasMediaCap;

  return {
    canAccessFileManager,
    canViewLibrary,
    canUploadFiles,
    canCreateFolders,
    canManageFolders,
    canManageOriginalFiles,
    canDeleteOriginalFiles,
    canUnlinkEntityFile,
    canDownloadPrivateFiles,
    isReadOnlyAudit,
  };
}

export function canAccessFileManager(actor?: FileAuthActor | null): boolean {
  return resolveFilePermissions(actor).canAccessFileManager;
}

export function canManageOriginalFiles(actor?: FileAuthActor | null): boolean {
  return resolveFilePermissions(actor).canManageOriginalFiles;
}

export function canDeleteOriginalFiles(actor?: FileAuthActor | null): boolean {
  return resolveFilePermissions(actor).canDeleteOriginalFiles;
}

export function canUploadToFileManager(actor?: FileAuthActor | null): boolean {
  return resolveFilePermissions(actor).canUploadFiles;
}

export function assertFilePermission(
  actor: FileAuthActor | null | undefined,
  permission: keyof Omit<FilePermissions, 'isReadOnlyAudit'>,
  fallbackMessage?: string
): { allowed: boolean; message: string } {
  const perms = resolveFilePermissions(actor);
  if (perms[permission]) {
    return { allowed: true, message: 'OK' };
  }
  return {
    allowed: false,
    message:
      fallbackMessage ??
      'No cuentas con permisos suficientes para ejecutar esta operación sobre los archivos.',
  };
}

