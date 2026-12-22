import { defineFunction } from '@aws-amplify/backend';

export const financeAdmin = defineFunction({
  name: 'finance-admin',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 20,
});