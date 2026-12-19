import { defineFunction } from '@aws-amplify/backend';

/**
 * Lambda central Zero Trust del Administrador de Archivos.
 * - `resourceGroupName: 'data'` evita dependencias circulares entre los stacks `data` y `storage`.
 * - `runtime: 24` alinea el despliegue con el runtime LTS vigente en AWS Lambda.
 * - `memoryMB: 1024` y `timeoutSeconds: 30` aseguran margen suficiente para sanitización Sharp/SVG/PDF.
 */
export const fileManager = defineFunction({
  name: 'file-manager',
  entry: './handler.ts',
  runtime: 24,
  resourceGroupName: 'data',
  timeoutSeconds: 30,
  memoryMB: 1024,
});


