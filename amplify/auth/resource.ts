import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: 'CODE',
      verificationEmailSubject: 'Iglesia Dios Proveerá — Código de verificación',
      verificationEmailBody: (createCode) =>
        `Tu código de verificación de seguridad es: ${createCode()}. Este código expira en pocos minutos. No lo compartas con nadie.`,
    },
  },
  // Doble factor obligatorio para el 100% de los usuarios mediante App Autenticadora (TOTP)
  multifactor: {
    mode: 'REQUIRED',
    totp: true,
    sms: false,
  },
  // 6 Roles Base de la Matriz v2.0
  groups: ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'],
  userAttributes: {
    fullname: {
      mutable: true,
      required: true,
    },
  },
});
