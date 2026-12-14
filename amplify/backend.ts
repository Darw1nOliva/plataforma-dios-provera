import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import { cloudflareMailer } from './functions/cloudflare-mailer/resource';
import { imageSanitizer } from './functions/image-sanitizer/resource';

const backend = defineBackend({
  auth,
  data,
  storage,
  cloudflareMailer,
  imageSanitizer,
});

// Endurecimiento de Amazon Cognito (Normativa NIST SP 800-63B / OWASP ASVS)
const { cfnUserPool, cfnUserPoolClient } = backend.auth.resources.cfnResources;

// 1. Prohibir auto-registro público: solo SA o ADM pueden crear cuentas
cfnUserPool.adminCreateUserConfig = {
  allowAdminCreateUserOnly: true,
};

// 2. Política robusta de contraseñas
cfnUserPool.policies = {
  passwordPolicy: {
    minimumLength: 12,
    requireLowercase: true,
    requireUppercase: true,
    requireNumbers: true,
    requireSymbols: true,
    temporaryPasswordValidityDays: 3,
  },
};

// 3. Evitar enumeración de correos en errores de inicio de sesión
cfnUserPoolClient.preventUserExistenceErrors = 'ENABLED';

// 4. Tokens de vida corta (sesión reforzada)
cfnUserPoolClient.accessTokenValidity = 30;
cfnUserPoolClient.idTokenValidity = 30;
cfnUserPoolClient.refreshTokenValidity = 7;
cfnUserPoolClient.tokenValidityUnits = {
  accessToken: 'minutes',
  idToken: 'minutes',
  refreshToken: 'days',
};