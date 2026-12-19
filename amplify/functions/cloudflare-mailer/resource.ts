import { defineFunction, secret } from '@aws-amplify/backend';

export const cloudflareMailer = defineFunction({
  name: 'cloudflare-mailer',
  entry: './handler.ts',
  runtime: 24,
  timeoutSeconds: 15,
  environment: {
    CLOUDFLARE_ACCOUNT_ID: secret('CLOUDFLARE_ACCOUNT_ID'),
    CLOUDFLARE_EMAIL_API_TOKEN: secret('CLOUDFLARE_EMAIL_API_TOKEN'),
    MAIL_FROM_ADDRESS: 'notificaciones@addiosproveera.org',
    MAIL_FROM_NAME: 'Iglesia Dios Proveerá',
  },
});