import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

const schema = a.schema({
  // Perfil institucional y permisos transversales v2.0 verificados en servidor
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
      allow.groups(['SA', 'ADM']).to(['read', 'create', 'update']),
      allow.group('AUD').to(['read']),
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
