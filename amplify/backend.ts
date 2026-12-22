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
import { financeAdmin } from './functions/finance-admin/resource';
import { activityAdmin } from './functions/activity-admin/resource';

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
  financeAdmin,
  activityAdmin,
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
const financeReportTable = backend.data.resources.tables['DepartmentFinanceReport'];
const activityReportTable = backend.data.resources.tables['DepartmentActivityReport'];
const suggestionTable = backend.data.resources.tables['ReportDraftSuggestion'];
const auditEventTable = backend.data.resources.tables['ReportAuditEvent'];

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

// 9. Permisos mínimos estrictos para la Lambda finance-admin (Módulo 3 — Finanzas Departamentales)
userProfileTable.grantReadData(backend.financeAdmin.resources.lambda);
financeReportTable.grantReadWriteData(backend.financeAdmin.resources.lambda);
suggestionTable.grantReadWriteData(backend.financeAdmin.resources.lambda);
auditEventTable.grantReadWriteData(backend.financeAdmin.resources.lambda);
fileReferenceTable.grantReadWriteData(backend.financeAdmin.resources.lambda);
auditLogTable.grantWriteData(backend.financeAdmin.resources.lambda);

backend.financeAdmin.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'dynamodb:Query',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ],
    resources: [
      financeReportTable.tableArn,
      `${financeReportTable.tableArn}/index/*`,
      suggestionTable.tableArn,
      `${suggestionTable.tableArn}/index/*`,
      auditEventTable.tableArn,
      `${auditEventTable.tableArn}/index/*`,
      fileReferenceTable.tableArn,
      `${fileReferenceTable.tableArn}/index/*`,
    ],
  })
);

backend.financeAdmin.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.financeAdmin.addEnvironment('FINANCE_REPORT_TABLE', financeReportTable.tableName);
backend.financeAdmin.addEnvironment('SUGGESTION_TABLE', suggestionTable.tableName);
backend.financeAdmin.addEnvironment('AUDIT_EVENT_TABLE', auditEventTable.tableName);
backend.financeAdmin.addEnvironment('FILE_REFERENCE_TABLE', fileReferenceTable.tableName);
backend.financeAdmin.addEnvironment('SECURITY_AUDIT_TABLE', auditLogTable.tableName);

// 10. Permisos mínimos estrictos para la Lambda activity-admin (Módulo 4 — Informes de Actividades)
userProfileTable.grantReadData(backend.activityAdmin.resources.lambda);
activityReportTable.grantReadWriteData(backend.activityAdmin.resources.lambda);
suggestionTable.grantReadWriteData(backend.activityAdmin.resources.lambda);
auditEventTable.grantReadWriteData(backend.activityAdmin.resources.lambda);
fileReferenceTable.grantReadWriteData(backend.activityAdmin.resources.lambda);
auditLogTable.grantWriteData(backend.activityAdmin.resources.lambda);

backend.activityAdmin.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'dynamodb:Query',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ],
    resources: [
      activityReportTable.tableArn,
      `${activityReportTable.tableArn}/index/*`,
      suggestionTable.tableArn,
      `${suggestionTable.tableArn}/index/*`,
      auditEventTable.tableArn,
      `${auditEventTable.tableArn}/index/*`,
      fileReferenceTable.tableArn,
      `${fileReferenceTable.tableArn}/index/*`,
    ],
  })
);

backend.activityAdmin.addEnvironment('USER_PROFILE_TABLE', userProfileTable.tableName);
backend.activityAdmin.addEnvironment('ACTIVITY_REPORT_TABLE', activityReportTable.tableName);
backend.activityAdmin.addEnvironment('SUGGESTION_TABLE', suggestionTable.tableName);
backend.activityAdmin.addEnvironment('AUDIT_EVENT_TABLE', auditEventTable.tableName);
backend.activityAdmin.addEnvironment('FILE_REFERENCE_TABLE', fileReferenceTable.tableName);
backend.activityAdmin.addEnvironment('SECURITY_AUDIT_TABLE', auditLogTable.tableName);