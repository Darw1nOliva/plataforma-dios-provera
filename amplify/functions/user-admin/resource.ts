import { defineFunction, secret } from '@aws-amplify/backend';

const appBaseUrl =
  process.env.AWS_BRANCH === 'dev'
    ? 'https://dev.addiosproveera.org'
    : 'https://addiosproveera.org';

export const userAdmin = defineFunction({
  name: 'user-admin',
  entry: './handler.ts',
  runtime: 24,
  // Asignada al stack de data para evitar dependencias circulares con AppSync/DynamoDB
  resourceGroupName: 'data',
  timeoutSeconds: 25,
  memoryMB: 512,
  environment: {
    CLOUDFLARE_ACCOUNT_ID: secret('CLOUDFLARE_ACCOUNT_ID'),
    CLOUDFLARE_EMAIL_API_TOKEN: secret('CLOUDFLARE_EMAIL_API_TOKEN'),
    MAIL_FROM_ADDRESS: 'notificaciones@addiosproveera.org',
    MAIL_FROM_NAME: 'Iglesia Dios Proveerá — Administración',
    APP_BASE_URL: appBaseUrl,
  },
});