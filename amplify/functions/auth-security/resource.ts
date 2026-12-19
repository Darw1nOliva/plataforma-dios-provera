import { defineFunction, secret } from '@aws-amplify/backend';

export const authSecurity = defineFunction({
  name: 'auth-security',
  entry: './handler.ts',
  runtime: 24,
  // Asignada al stack de data para evitar dependencias circulares con AppSync/DynamoDB
  resourceGroupName: 'data',
  timeoutSeconds: 20,
  memoryMB: 512,
  environment: {
    CLOUDFLARE_ACCOUNT_ID: secret('CLOUDFLARE_ACCOUNT_ID'),
    CLOUDFLARE_EMAIL_API_TOKEN: secret('CLOUDFLARE_EMAIL_API_TOKEN'),
    MAIL_FROM_ADDRESS: 'notificaciones@addiosproveera.org',
    MAIL_FROM_NAME: 'Iglesia Dios Proveerá — Seguridad',
  },
});
