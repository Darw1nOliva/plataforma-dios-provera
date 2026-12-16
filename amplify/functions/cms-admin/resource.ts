import { defineFunction } from '@aws-amplify/backend';

// Lambda dedicada para mutaciones CMS verificadas en servidor (Módulo 3 — Sección 2.6)
export const cmsAdmin = defineFunction({
  name: 'cms-admin',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 20,
  memoryMB: 256,
  resourceGroupName: 'data',
});