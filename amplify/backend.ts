import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import { cloudflareMailer } from './functions/cloudflare-mailer/resource';
import { imageSanitizer } from './functions/image-sanitizer/resource';
import { authSecurity } from './functions/auth-security/resource';
import { userAdmin } from './functions/user-admin/resource';
import { cmsAdmin } from './functions/cms-admin/resource';

const backend = defineBackend({
  auth,
  data,
  storage,
  cloudflareMailer,
  imageSanitizer,
  authSecurity,
  userAdmin,
  cmsAdmin,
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

// 5. Permisos mínimos estrictos para la Lambda auth-security (Módulo 1)
const userProfileTable = backend.data.resources.tables['UserProfile'];
const auditLogTable = backend.data.resources.tables['SecurityAuditLog'];

userProfileTable.grantReadWriteData(backend.authSecurity.resources.lambda);
auditLogTable.grantWriteData(backend.authSecurity.resources.lambda);

backend.authSecurity.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
backend.authSecurity.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.authSecurity.addEnvironment('AUDIT_LOG_TABLE', auditLogTable.tableName);

backend.authSecurity.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'cognito-idp:ListUsers',
      'cognito-idp:AdminSetUserMFAPreference',
      'cognito-idp:AdminUserGlobalSignOut',
    ],
    resources: [backend.auth.resources.userPool.userPoolArn],
  })
);

// 6. Permisos mínimos estrictos para la Lambda user-admin (Módulo 2)
userProfileTable.grantReadWriteData(backend.userAdmin.resources.lambda);
auditLogTable.grantWriteData(backend.userAdmin.resources.lambda);

backend.userAdmin.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
backend.userAdmin.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.userAdmin.addEnvironment('AUDIT_LOG_TABLE', auditLogTable.tableName);

backend.userAdmin.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'cognito-idp:ListUsers',
      'cognito-idp:ListUsersInGroup',
      'cognito-idp:AdminGetUser',
      'cognito-idp:AdminCreateUser',
      'cognito-idp:AdminUpdateUserAttributes',
      'cognito-idp:AdminListGroupsForUser',
      'cognito-idp:AdminAddUserToGroup',
      'cognito-idp:AdminRemoveUserFromGroup',
      'cognito-idp:AdminDisableUser',
      'cognito-idp:AdminEnableUser',
      'cognito-idp:AdminSetUserMFAPreference',
      'cognito-idp:AdminSetUserPassword',
      'cognito-idp:AdminUserGlobalSignOut',
    ],
    resources: [backend.auth.resources.userPool.userPoolArn],
  })
);

// 7. Permisos mínimos estrictos para la Lambda cms-admin (Módulo 3 — Sección 2.6)
const newsEventTable = backend.data.resources.tables['NewsEvent'];
const ministryTable = backend.data.resources.tables['Ministry'];
const siteSettingsTable = backend.data.resources.tables['SiteSettings'];

userProfileTable.grantReadData(backend.cmsAdmin.resources.lambda);
ministryTable.grantReadData(backend.cmsAdmin.resources.lambda);
newsEventTable.grantReadWriteData(backend.cmsAdmin.resources.lambda);
siteSettingsTable.grantReadWriteData(backend.cmsAdmin.resources.lambda);
auditLogTable.grantWriteData(backend.cmsAdmin.resources.lambda);

backend.cmsAdmin.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.cmsAdmin.addEnvironment('NEWS_EVENT_TABLE', newsEventTable.tableName);
backend.cmsAdmin.addEnvironment('MINISTRY_TABLE', ministryTable.tableName);
backend.cmsAdmin.addEnvironment('SITE_SETTINGS_TABLE', siteSettingsTable.tableName);
backend.cmsAdmin.addEnvironment('AUDIT_LOG_TABLE', auditLogTable.tableName);