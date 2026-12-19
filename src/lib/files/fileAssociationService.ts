
import { extractGraphQLErrorMessage, getFilesDataClient } from './fileMetadataService';
import type { FileAssociationModule, FileOperationResult } from './types';

export const FILE_MODULE_LABELS: Record<FileAssociationModule, string> = {
  CMS_IDENTITY: 'Identidad Institucional (CMS 2.1)',
  CMS_LEADERSHIP: 'Liderazgo (CMS 2.3)',
  MINISTRY: 'Ministerios y Directiva (CMS 2.4)',
  EVENT: 'Próximos Eventos (CMS 2.6)',
  NEWS_NOTICE: 'Noticias y Avisos (CMS 2.6)',
  CANVA_RESOURCE: 'Recursos Canva (CMS 2.6)',
  CMS_OTHER: 'Otro Módulo CMS',
};

export function getFileModuleLabel(moduleName: string): string {
  if (moduleName in FILE_MODULE_LABELS) {
    return FILE_MODULE_LABELS[moduleName as FileAssociationModule];
  }
  return moduleName;
}

export interface SyncEntityFileReferenceInput {
  module: FileAssociationModule;
  entityType: string;
  entityId: string;
  fieldName: string;
  entityLabel?: string;
  /** Pasar `null` o `''` para desvincular la referencia sin afectar el archivo original. */
  fileId?: string | null;
}

/**
 * Registra, reemplaza o desvincula la asociación entre un registro del CMS y un `StoredFile`.
 * Esta operación NUNCA modifica ni elimina el archivo original en S3 ni en DynamoDB.
 */
export async function syncEntityFileReference(
  params: SyncEntityFileReferenceInput
): Promise<FileOperationResult<{ fileId: string | null }>> {
  const client = getFilesDataClient();
  const cleanFileId = params.fileId?.trim() || undefined;

  const { data, errors } = await client.mutations.syncEntityFileReference(
    {
      module: params.module,
      entityType: params.entityType,
      entityId: params.entityId,
      fieldName: params.fieldName,
      entityLabel: params.entityLabel,
      fileId: cleanFileId,
    },
    { authMode: 'userPool' }
  );

  if (errors?.length || !data) {
    return {
      ok: false,
      message: extractGraphQLErrorMessage(
        errors,
        'No se pudo actualizar la asociación del archivo.'
      ),
    };
  }

  return {
    ok: Boolean(data.ok),
    message: data.message,
    data: { fileId: data.fileId ?? null },
  };
}

/**
 * Desvincula explícitamente un archivo de un campo de formulario (por ejemplo,
 * botón "Quitar imagen" en Ministerios y Directiva). Preserva intacto el archivo original.
 */
export async function unlinkEntityFileReference(
  params: Omit<SyncEntityFileReferenceInput, 'fileId'>
): Promise<FileOperationResult<{ fileId: string | null }>> {
  return syncEntityFileReference({
    ...params,
    fileId: null,
  });
}
