import { defineFunction } from '@aws-amplify/backend';

export const financeAdmin = defineFunction({
  name: 'finance-admin',
  entry: './handler.ts',
  resourceGroupName: 'data',
  runtime: 24,
  timeoutSeconds: 30,
  memoryMB: 512,
});