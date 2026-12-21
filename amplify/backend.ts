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
import { fileManager } from './functions/file-manager/resource';

const backend = defineBackend({
  auth,
  data,
  storage,
  cloudflareMailer,
  imageSanitizer,
  authSecurity,
  userAdmin,
  cmsAdmin,
  fileManager,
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

// Tablas compartidas (cero tablas duplicadas)
const userProfileTable = backend.data.resources.tables['UserProfile'];
const auditLogTable = backend.data.resources.tables['SecurityAuditLog'];
const newsEventTable = backend.data.resources.tables['NewsEvent'];
const ministryTable = backend.data.resources.tables['Ministry'];
const siteSettingsTable = backend.data.resources.tables['SiteSettings'];
const fileFolderTable = backend.data.resources.tables['FileFolder'];
const storedFileTable = backend.data.resources.tables['StoredFile'];
const fileReferenceTable = backend.data.resources.tables['FileReference'];

const appBaseUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://addiosproveera.org').replace(/\/$/, '');

// 5. Permisos mínimos estrictos para la Lambda auth-security (Módulo 1)
userProfileTable.grantReadWriteData(backend.authSecurity.resources.lambda);
auditLogTable.grantWriteData(backend.authSecurity.resources.lambda);

backend.authSecurity.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
backend.authSecurity.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.authSecurity.addEnvironment('AUDIT_LOG_TABLE', auditLogTable.tableName);
backend.authSecurity.addEnvironment('TURNSTILE_SECRET_KEY', process.env.TURNSTILE_SECRET_KEY ?? '');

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
backend.userAdmin.addEnvironment('APP_BASE_URL', appBaseUrl);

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

// 7. Permisos mínimos estrictos para la Lambda cms-admin (Módulo 3)
userProfileTable.grantReadData(backend.cmsAdmin.resources.lambda);
ministryTable.grantReadData(backend.cmsAdmin.resources.lambda);
newsEventTable.grantReadWriteData(backend.cmsAdmin.resources.lambda);
siteSettingsTable.grantReadWriteData(backend.cmsAdmin.resources.lambda);
storedFileTable.grantReadData(backend.cmsAdmin.resources.lambda);
auditLogTable.grantWriteData(backend.cmsAdmin.resources.lambda);

backend.cmsAdmin.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.cmsAdmin.addEnvironment('NEWS_EVENT_TABLE', newsEventTable.tableName);
backend.cmsAdmin.addEnvironment('MINISTRY_TABLE', ministryTable.tableName);
backend.cmsAdmin.addEnvironment('SITE_SETTINGS_TABLE', siteSettingsTable.tableName);
backend.cmsAdmin.addEnvironment('STORED_FILE_TABLE', storedFileTable.tableName);
backend.cmsAdmin.addEnvironment('AUDIT_LOG_TABLE', auditLogTable.tableName);

// 8. Permisos mínimos estrictos para la Lambda file-manager (Administrador de Archivos)
// Incluye acceso explícito a todos los índices secundarios globales (/index/*)
const mediaBucket = backend.storage.resources.bucket;

userProfileTable.grantReadData(backend.fileManager.resources.lambda);
fileFolderTable.grantReadWriteData(backend.fileManager.resources.lambda);
storedFileTable.grantReadWriteData(backend.fileManager.resources.lambda);
fileReferenceTable.grantReadWriteData(backend.fileManager.resources.lambda);
auditLogTable.grantWriteData(backend.fileManager.resources.lambda);

backend.fileManager.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'dynamodb:Query',
      'dynamodb:Scan',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
      'dynamodb:DeleteItem',
    ],
    resources: [
      fileFolderTable.tableArn,
      `${fileFolderTable.tableArn}/index/*`,
      storedFileTable.tableArn,
      `${storedFileTable.tableArn}/index/*`,
      fileReferenceTable.tableArn,
      `${fileReferenceTable.tableArn}/index/*`,
    ],
  })
);

mediaBucket.grantReadWrite(backend.fileManager.resources.lambda);
mediaBucket.grantDelete(backend.fileManager.resources.lambda);

backend.fileManager.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.fileManager.addEnvironment('FILE_FOLDER_TABLE', fileFolderTable.tableName);
backend.fileManager.addEnvironment('STORED_FILE_TABLE', storedFileTable.tableName);
backend.fileManager.addEnvironment('FILE_REFERENCE_TABLE', fileReferenceTable.tableName);
backend.fileManager.addEnvironment('AUDIT_LOG_TABLE', auditLogTable.tableName);
backend.fileManager.addEnvironment('STORAGE_BUCKET_NAME', mediaBucket.bucketName);