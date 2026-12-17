import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

import { authSecurity } from '../functions/auth-security/resource';

import { userAdmin } from '../functions/user-admin/resource';

import { cmsAdmin } from '../functions/cms-admin/resource';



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



  // =========================================================

  // MÓDULO 3 — CMS INSTITUCIONAL Y PORTAL PÚBLICO (2.1 A 2.7)

  // =========================================================



  // 2.1 Identidad, Estilo Visual, Quiénes Somos (2.3) y Ubicación/Contactos (2.5)

  SiteSettings: a

    .model({

      settingKey: a.id().required(),

      churchName: a.string().required(),

      city: a.string().required(),

      currencyCode: a.string().default('HNL'),

      currencySymbol: a.string().default('L.'),

      timezone: a.string().default('America/Tegucigalpa'),

      logoKey: a.string(),

      logoUrl: a.string(),

      motto: a.string(),

      mottoMode: a.enum(['NATIONAL_AD', 'CUSTOM']),

      nationalMotto: a.string(),

      customMotto: a.string(),

      welcomeTitle: a.string(),

      welcomePhrase: a.string(),

      accentColor: a.enum(['GOLD', 'BLUE', 'CRIMSON', 'EMERALD', 'PURPLE', 'OCHRE']),

      churchNameFont: a.enum(['DEFAULT', 'DANCING_SCRIPT', 'GREAT_VIBES', 'CAVEAT']),

      appFont: a.enum(['DEFAULT', 'MERRIWEATHER', 'OPEN_SANS', 'INTER', 'LIBRE_BASKERVILLE']),



      // 2.3 Quiénes Somos (Visión, Misión e Historia)

      aboutSubtitle: a.string(),

      vision: a.string(),

      mission: a.string(),

      history: a.string(),



      // 2.5 Ubicación y Contactos

      address: a.string(),

      addressReference: a.string(),

      googleMapsUrl: a.string(),

      phone: a.string(),

      whatsapp: a.string(),

      whatsappMessage: a.string(),

      email: a.string(),

      facebookUrl: a.string(),

      youtubeUrl: a.string(),

      instagramUrl: a.string(),

      tiktokUrl: a.string(),



      // 2.6 Catálogo dinámico de categorías de noticias/eventos

      newsCategories: a.string().array(),



      // 2.7 Control de visibilidad futura de slots dinámicos

      paypalEnabled: a.boolean().default(false),

      projectsSectionVisible: a.boolean().default(false),

      donationsSectionVisible: a.boolean().default(false),



      updatedBy: a.string(),

      updatedAt: a.datetime(),

    })

    .identifier(['settingKey'])

    .authorization((allow) => [

      allow.publicApiKey().to(['read']),

      allow.guest().to(['read']),

      allow.authenticated().to(['read']),

      allow.groups(['SA', 'ADM']).to(['create', 'update']),

    ]),



  // 2.2 Horarios de Cultos y Reuniones Semanales

  WeeklySchedule: a

    .model({

      dayOfWeek: a.string().required(),

      timeLabel: a.string().required(),

      title: a.string().required(),

      location: a.string().required(),

      sortOrder: a.integer().required(),

      status: a.enum(['ACTIVE', 'ARCHIVED']),

      updatedBy: a.string(),

    })

    .authorization((allow) => [

      allow.publicApiKey().to(['read']),

      allow.guest().to(['read']),

      allow.authenticated().to(['read']),

      allow.groups(['SA', 'ADM']).to(['create', 'update', 'delete']),

    ]),



  // 2.3 Liderazgo (Pastor Principal, Cuerpo Oficial/Diáconos, Líderes)

  LeadershipMember: a

    .model({

      fullName: a.string().required(),

      roleTitle: a.string().required(),

      category: a.enum(['PASTOR_PRINCIPAL', 'CUERPO_OFICIAL', 'LIDERES']),

      bio: a.string(),

      photoKey: a.string(),

      photoUrl: a.string(),

      sortOrder: a.integer().required(),

      status: a.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']),

      updatedBy: a.string(),

    })

    .authorization((allow) => [

      allow.publicApiKey().to(['read']),

      allow.guest().to(['read']),

      allow.authenticated().to(['read']),

      allow.groups(['SA', 'ADM']).to(['create', 'update', 'delete']),

    ]),



  // 2.4 Ministerios y Departamentos Activos (Fuente Única de Verdad)

  Ministry: a

    .model({

      slug: a.string().required(),

      name: a.string().required(),

      shortDescription: a.string(),

      scheduleInfo: a.string(),

      coverKey: a.string(),

      sortOrder: a.integer().required(),

      status: a.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']),

      createdBy: a.string(),

      updatedBy: a.string(),

    })

    .authorization((allow) => [

      allow.publicApiKey().to(['read']),

      allow.guest().to(['read']),

      allow.authenticated().to(['read']),

      allow.groups(['SA', 'ADM']).to(['create', 'update']),

    ]),



  // 2.4 Directivas por Departamento con Vigencia por Período e Historial

  MinistryBoardTerm: a

    .model({

      ministryId: a.string().required(),

      ministrySlug: a.string().required(),

      ministryName: a.string().required(),

      periodLabel: a.string().required(),

      startDate: a.date().required(),

      endDate: a.date(),

      status: a.enum(['ACTIVE', 'HISTORICAL']),

      membersJson: a.string().required(),

      notes: a.string(),

      updatedBy: a.string(),

    })

    .authorization((allow) => [

      allow.authenticated().to(['read']),

      allow.groups(['SA', 'ADM']).to(['create', 'update']),

    ]),



  // 2.6 Menú de Noticias y Próximos Eventos

  // Zero Trust: solo lectura en GraphQL; toda publicación/edición pasa por cmsAdmin

  NewsEvent: a

    .model({

      title: a.string().required(),

      category: a.string().required(),

      eventDate: a.date(),

      ministryId: a.string(),

      ministryName: a.string(),

      summary: a.string().required(),

      isPinned: a.boolean().default(false),

      status: a.enum(['PUBLISHED', 'ARCHIVED']),

      authorUserId: a.string().required(),

      authorName: a.string().required(),

      authorRole: a.string().required(),

      publishedAt: a.datetime().required(),

    })

    .authorization((allow) => [

      allow.publicApiKey().to(['read']),

      allow.guest().to(['read']),

      allow.authenticated().to(['read']),

    ]),



  // =========================================================

  // MUTACIONES CMS VERIFICADAS EN SERVIDOR — MÓDULO 3 (2.1 Y 2.6)

  // =========================================================

  CmsActionResult: a.customType({

    ok: a.boolean().required(),

    itemId: a.string(),

    message: a.string().required(),

  }),



  saveSiteSettings: a

    .mutation()

    .arguments({

      churchName: a.string().required(),

      city: a.string().required(),

      logoKey: a.string(),

      logoUrl: a.string(),

      motto: a.string(),

      mottoMode: a.string(),

      nationalMotto: a.string(),

      customMotto: a.string(),

      welcomeTitle: a.string(),

      welcomePhrase: a.string(),

      accentColor: a.string(),

      churchNameFont: a.string(),

      appFont: a.string(),

    })

    .returns(a.ref('CmsActionResult'))

    .authorization((allow) => [allow.groups(['SA', 'ADM'])])

    .handler(a.handler.function(cmsAdmin)),



  publishNewsEvent: a

    .mutation()

    .arguments({

      title: a.string().required(),

      category: a.string().required(),

      eventDate: a.string(),

      ministryId: a.string(),

      summary: a.string().required(),

      isPinned: a.boolean(),

    })

    .returns(a.ref('CmsActionResult'))

    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP'])])

    .handler(a.handler.function(cmsAdmin)),



  updateNewsEventState: a

    .mutation()

    .arguments({

      newsId: a.id().required(),

      status: a.string(),

      isPinned: a.boolean(),

    })

    .returns(a.ref('CmsActionResult'))

    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP'])])

    .handler(a.handler.function(cmsAdmin)),



  deleteNewsEvent: a

    .mutation()

    .arguments({

      newsId: a.id().required(),

    })

    .returns(a.ref('CmsActionResult'))

    .authorization((allow) => [allow.groups(['SA', 'ADM'])])

    .handler(a.handler.function(cmsAdmin)),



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