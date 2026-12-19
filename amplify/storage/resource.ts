import { defineStorage } from '@aws-amplify/backend';
import { imageSanitizer } from '../functions/image-sanitizer/resource';

/**
 * Bucket S3 único institucional (`iglesiaMediaBucket`).
 *
 * Política Zero Trust y Privado por Defecto:
 * - `quarantine/*`: zona heredada para flujo de sanitización automática por trigger S3.
 * - `media-clean/*`: activos públicos heredados; ahora incluye permiso `read` explícito
 *   para todos los grupos de Cognito (corrige 403 AccessDenied en Identity Pool).
 * - `public-media/*`: archivos explícitamente marcados como `PUBLIC_PORTAL` por el
 *   Administrador de Archivos (solo lectura para visitantes y usuarios; escritura/borrado
 *   exclusivamente vía Lambda `file-manager`).
 * - `private/*` y `staging-uploads/*`: SIN permisos directos IAM para clientes/grupos;
 *   todo acceso requiere URL firmada emitida por `file-manager` tras verificar rol y `churchId`.
 */
export const storage = defineStorage({
  name: 'iglesiaMediaBucket',
  access: (allow) => ({
    'quarantine/*': [
      allow.groups(['SA', 'ADM', 'LIDER', 'OP']).to(['write']),
      allow.resource(imageSanitizer).to(['read', 'delete']),
    ],
    'media-clean/*': [
      allow.guest.to(['read']),
      allow.authenticated.to(['read']),
      allow.groups(['SA', 'ADM']).to(['read', 'delete']),
      allow.groups(['LIDER', 'OP', 'AUD', 'MIEM']).to(['read']),
      allow.resource(imageSanitizer).to(['write']),
    ],
    'public-media/*': [
      allow.guest.to(['read']),
      allow.authenticated.to(['read']),
      allow.groups(['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM']).to(['read']),
    ],
  }),
  triggers: {
    onUpload: imageSanitizer,
  },
});
