import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { authSecurity } from '../functions/auth-security/resource';
import { userAdmin } from '../functions/user-admin/resource';

const schema = a.schema({
  // Perfil institucional y permisos transversales v2.0 verificados en servidor
  // Zero Trust: toda creación/modificación ocurre exclusivamente vía Lambdas autorizadas
  UserProfile: a
    .model({
      userId: a.id().required(),
      email: a.email().required(),
      fullName: a.string().required(),
      baseRole: a.enum(['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM']),
      departmentId: a.string(),
      canFinance: a.boolean().default(false),
      canActivities: a.boolean().default(false),
      canMedia: a.boolean().default(false),
      canGeneralTreasury: a.boolean().default(false),
      status: a.enum(['ACTIVE', 'FIRST_LOGIN', 'DISABLED']),
      mfaConfiguredAt: a.datetime(),
      backupCodesHashes: a.string().array(),
      webauthnEnabled: a.boolean().default(false),
      lastLoginAt: a.datetime(),
      auditExpiryDate: a.date(),
    })
    .identifier(['userId'])
    .authorization((allow) => [
      allow.ownerDefinedIn('userId').to(['read']),
      allow.groups(['SA', 'ADM', 'AUD']).to(['read']),
    ]),

  // Bitácora Global de Ciberseguridad (INMUTABLE: sin update ni delete para nadie)
  SecurityAuditLog: a
    .model({
      timestamp: a.datetime().required(),
      actorUserId: a.string().required(),
      actorEmail: a.string().required(),
      actorRole: a.string().required(),
      action: a.string().required(),
      targetResource: a.string(),
      method: a.string().required(),
      outcome: a.enum(['SUCCESS', 'REJECTED', 'BLOCKED', 'FAILED']),
      ipAddress: a.string(),
      details: a.string(),
    })
    .authorization((allow) => [
      allow.groups(['SA', 'ADM', 'AUD']).to(['read']),
    ]),

  // Configuración Global del Sitio (Moneda HNL, Zona Horaria, Identidad Pública)
  SiteSettings: a
    .model({
      settingKey: a.id().required(),
      churchName: a.string().required(),
      city: a.string().required(),
      currencyCode: a.string().default('HNL'),
      currencySymbol: a.string().default('L.'),
      timezone: a.string().default('America/Tegucigalpa'),
      logoKey: a.string(),
      motto: a.string(),
      welcomeTitle: a.string(),
      paypalEnabled: a.boolean().default(false),
      updatedBy: a.string(),
      updatedAt: a.datetime(),
    })
    .identifier(['settingKey'])
    .authorization((allow) => [
      allow.guest().to(['read']),
      allow.authenticated().to(['read']),
      allow.groups(['SA', 'ADM']).to(['create', 'update']),
    ]),

  // =========================================================
  // MUTACIONES DE SEGURIDAD — MÓDULO 1 (RESPALDADAS POR LAMBDA)
  // =========================================================
  BackupCodesPayload: a.customType({
    codes: a.string().array().required(),
    remainingCount: a.integer().required(),
    generatedAt: a.datetime().required(),
  }),

  MfaRecoveryResult: a.customType({
    ok: a.boolean().required(),
    remainingCount: a.integer(),
    message: a.string().required(),
  }),

  AuditEventResult: a.customType({
    ok: a.boolean().required(),
  }),

  generateBackupCodes: a
    .mutation()
    .returns(a.ref('BackupCodesPayload'))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(authSecurity)),

  recoverMfaWithBackupCode: a
    .mutation()
    .arguments({
      email: a.string().required(),
      backupCode: a.string().required(),
    })
    .returns(a.ref('MfaRecoveryResult'))
    .authorization((allow) => [allow.guest()])
    .handler(a.handler.function(authSecurity)),

  logAuthEvent: a
    .mutation()
    .arguments({
      action: a.string().required(),
      details: a.string(),
    })
    .returns(a.ref('AuditEventResult'))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(authSecurity)),

  // =========================================================
  // MUTACIONES DE GESTIÓN DE USUARIOS — MÓDULO 2 (ZERO TRUST)
  // =========================================================
  StepUpChallengeResult: a.customType({
    ok: a.boolean().required(),
    expiresAt: a.datetime(),
    maskedEmail: a.string(),
    message: a.string().required(),
  }),

  AdminUserActionResult: a.customType({
    ok: a.boolean().required(),
    userId: a.string(),
    email: a.string(),
    baseRole: a.string(),
    mailSent: a.boolean(),
    temporaryPassword: a.string(),
    message: a.string().required(),
  }),

  requestAdminStepUpCode: a
    .mutation()
    .arguments({
      action: a.string().required(),
      targetUserId: a.string(),
    })
    .returns(a.ref('StepUpChallengeResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(userAdmin)),

  adminCreateUser: a
    .mutation()
    .arguments({
      email: a.string().required(),
      fullName: a.string().required(),
      baseRole: a.string().required(),
      departmentId: a.string(),
      temporaryPassword: a.string(),
      canFinance: a.boolean(),
      canActivities: a.boolean(),
      canMedia: a.boolean(),
      canGeneralTreasury: a.boolean(),
      auditExpiryDate: a.string(),
      stepUpCode: a.string(),
    })
    .returns(a.ref('AdminUserActionResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(userAdmin)),

  adminUpdateUser: a
    .mutation()
    .arguments({
      targetUserId: a.id().required(),
      fullName: a.string().required(),
      baseRole: a.string().required(),
      departmentId: a.string(),
      canFinance: a.boolean(),
      canActivities: a.boolean(),
      canMedia: a.boolean(),
      canGeneralTreasury: a.boolean(),
      auditExpiryDate: a.string(),
      reason: a.string(),
      stepUpCode: a.string(),
    })
    .returns(a.ref('AdminUserActionResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(userAdmin)),

  adminSetUserStatus: a
    .mutation()
    .arguments({
      targetUserId: a.id().required(),
      enabled: a.boolean().required(),
      reason: a.string().required(),
      stepUpCode: a.string(),
    })
    .returns(a.ref('AdminUserActionResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(userAdmin)),

  adminResetUserMfa: a
    .mutation()
    .arguments({
      targetUserId: a.id().required(),
      reason: a.string().required(),
      stepUpCode: a.string(),
    })
    .returns(a.ref('AdminUserActionResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(userAdmin)),

  adminResetUserPassword: a
    .mutation()
    .arguments({
      targetUserId: a.id().required(),
      temporaryPassword: a.string(),
      reason: a.string(),
      stepUpCode: a.string(),
    })
    .returns(a.ref('AdminUserActionResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(userAdmin)),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
    apiKeyAuthorizationMode: {
      expiresInDays: 30,
    },
  },
});