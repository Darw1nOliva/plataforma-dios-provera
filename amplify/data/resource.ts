import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { authSecurity } from '../functions/auth-security/resource';
import { userAdmin } from '../functions/user-admin/resource';
import { cmsAdmin } from '../functions/cms-admin/resource';
import { fileManager } from '../functions/file-manager/resource';

const schema = a.schema({
  // Perfil institucional y permisos transversales v2.0 verificados en servidor
  // Zero Trust: toda creación/modificación ocurre exclusivamente vía Lambdas autorizadas
  UserProfile: a
    .model({
      userId: a.id().required(),
      churchId: a.string(),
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
  // MÓDULO ADMINISTRADOR DE ARCHIVOS (ZERO TRUST + AISLAMIENTO POR IGLESIA)
  // Toda lectura/escritura ocurre exclusivamente a través de la Lambda `fileManager`.
  // `disableOperations` suprime los campos CRUD autogenerados en GraphQL sin afectar
  // la creación de las tablas DynamoDB ni sus índices secundarios.
  // =========================================================
  FileFolder: a
    .model({
      folderId: a.id().required(),
      churchId: a.string().required(),
      name: a.string().required(),
      slug: a.string().required(),
      parentFolderId: a.string().required(),
      path: a.string().required(),
      createdByUserId: a.string().required(),
      createdByEmail: a.string().required(),
    })
    .identifier(['folderId'])
    .secondaryIndexes((index) => [
      index('churchId').sortKeys(['path']).name('foldersByChurchPath'),
    ])
    .disableOperations(['queries', 'mutations', 'subscriptions'])
    .authorization((allow) => [
      allow.groups(['SA', 'ADM', 'AUD']).to(['read']),
    ]),

  StoredFile: a
    .model({
      fileId: a.id().required(),
      churchId: a.string().required(),
      folderId: a.string().required(),
      folderPath: a.string().required(),
      storageKey: a.string().required(),
      stagingKey: a.string(),
      originalName: a.string().required(),
      displayName: a.string().required(),
      extension: a.string().required(),
      mimeType: a.string().required(),
      category: a.enum(['IMAGE', 'PDF', 'CSV']),
      sizeBytes: a.integer().required(),
      checksumSha256: a.string(),
      visibility: a.enum(['PRIVATE', 'PUBLIC_PORTAL']),
      status: a.enum(['PENDING_UPLOAD', 'ACTIVE', 'ARCHIVED']),
      version: a.integer().required(),
      uploadedByUserId: a.string().required(),
      uploadedByEmail: a.string().required(),
      updatedByUserId: a.string(),
      uploadedAt: a.datetime().required(),
    })
    .identifier(['fileId'])
    .secondaryIndexes((index) => [
      index('churchId').sortKeys(['uploadedAt']).name('filesByChurchCreatedAt'),
      index('folderId').sortKeys(['uploadedAt']).name('filesByFolderCreatedAt'),
    ])
    .disableOperations(['queries', 'mutations', 'subscriptions'])
    .authorization((allow) => [
      allow.groups(['SA', 'ADM', 'AUD']).to(['read']),
    ]),

  FileReference: a
    .model({
      referenceId: a.id().required(),
      churchId: a.string().required(),
      fileId: a.string().required(),
      entityKey: a.string().required(),
      module: a.string().required(),
      entityType: a.string().required(),
      entityId: a.string().required(),
      fieldName: a.string().required(),
      entityLabel: a.string().required(),
      createdByUserId: a.string().required(),
      linkedAt: a.datetime().required(),
    })
    .identifier(['referenceId'])
    .secondaryIndexes((index) => [
      index('fileId').sortKeys(['linkedAt']).name('referencesByFileId'),
      index('entityKey').sortKeys(['fieldName']).name('referencesByEntityKey'),
      index('churchId').sortKeys(['linkedAt']).name('referencesByChurchId'),
    ])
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
      logoFileId: a.string(),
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
      photoFileId: a.string(),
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
      coverFileId: a.string(),
      coverKey: a.string(),
      coverUrl: a.string(),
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

  // 2.6 Menú de Noticias, Próximos Eventos, Avisos y Recursos Canva
  // Zero Trust: solo lectura en GraphQL; toda publicación/edición pasa por cmsAdmin
  NewsEvent: a
    .model({
      title: a.string().required(),
      category: a.string().required(),
      eventDate: a.date(),
      ministryId: a.string(),
      ministryName: a.string(),
      summary: a.string().required(),
      imageFileId: a.string(),
      imageKey: a.string(),
      imageUrl: a.string(),
      attachmentFileId: a.string(),
      canvaUrl: a.string(),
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
  // OPERACIONES ADMINISTRADOR DE ARCHIVOS (RESPALDADAS POR `fileManager`)
  // =========================================================
  FileFolderListResult: a.customType({
    ok: a.boolean().required(),
    foldersJson: a.string(),
    message: a.string().required(),
  }),

  FileFolderMutationResult: a.customType({
    ok: a.boolean().required(),
    folderId: a.string(),
    folderJson: a.string(),
    message: a.string().required(),
  }),

  FileUploadInitResult: a.customType({
    ok: a.boolean().required(),
    fileId: a.string(),
    uploadUrl: a.string(),
    contentType: a.string(),
    expiresAt: a.datetime(),
    message: a.string().required(),
  }),

  FileMutationResult: a.customType({
    ok: a.boolean().required(),
    fileId: a.string(),
    fileJson: a.string(),
    referencesJson: a.string(),
    message: a.string().required(),
  }),

  FileListResult: a.customType({
    ok: a.boolean().required(),
    itemsJson: a.string(),
    nextToken: a.string(),
    totalReturned: a.integer(),
    message: a.string().required(),
  }),

  FileAccessUrlResult: a.customType({
    ok: a.boolean().required(),
    fileId: a.string(),
    url: a.string(),
    storageKey: a.string(),
    mimeType: a.string(),
    displayName: a.string(),
    version: a.integer(),
    expiresAt: a.datetime(),
    message: a.string().required(),
  }),

  listFileFolders: a
    .query()
    .returns(a.ref('FileFolderListResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP', 'AUD'])])
    .handler(a.handler.function(fileManager)),

  listStoredFiles: a
    .query()
    .arguments({
      folderId: a.string(),
      category: a.string(),
      extension: a.string(),
      visibility: a.string(),
      usageFilter: a.string(),
      search: a.string(),
      limit: a.integer(),
      nextToken: a.string(),
    })
    .returns(a.ref('FileListResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP', 'AUD'])])
    .handler(a.handler.function(fileManager)),

  getFileAccessUrl: a
    .query()
    .arguments({
      fileId: a.id().required(),
      disposition: a.string(),
    })
    .returns(a.ref('FileAccessUrlResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP', 'AUD'])])
    .handler(a.handler.function(fileManager)),

  resolvePublicFile: a
    .query()
    .arguments({
      fileId: a.id().required(),
    })
    .returns(a.ref('FileAccessUrlResult'))
    .authorization((allow) => [allow.publicApiKey(), allow.guest(), allow.authenticated()])
    .handler(a.handler.function(fileManager)),

  createFileFolder: a
    .mutation()
    .arguments({
      name: a.string().required(),
      parentFolderId: a.string(),
    })
    .returns(a.ref('FileFolderMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP'])])
    .handler(a.handler.function(fileManager)),

  renameFileFolder: a
    .mutation()
    .arguments({
      folderId: a.id().required(),
      name: a.string().required(),
    })
    .returns(a.ref('FileFolderMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(fileManager)),

  deleteFileFolder: a
    .mutation()
    .arguments({
      folderId: a.id().required(),
    })
    .returns(a.ref('FileFolderMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(fileManager)),

  initFileUpload: a
    .mutation()
    .arguments({
      originalName: a.string().required(),
      displayName: a.string(),
      mimeType: a.string(),
      sizeBytes: a.integer().required(),
      folderId: a.string(),
      visibility: a.string(),
    })
    .returns(a.ref('FileUploadInitResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP'])])
    .handler(a.handler.function(fileManager)),

  finalizeFileUpload: a
    .mutation()
    .arguments({
      fileId: a.id().required(),
    })
    .returns(a.ref('FileMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP'])])
    .handler(a.handler.function(fileManager)),

  initFileReplace: a
    .mutation()
    .arguments({
      fileId: a.id().required(),
      originalName: a.string().required(),
      mimeType: a.string(),
      sizeBytes: a.integer().required(),
    })
    .returns(a.ref('FileUploadInitResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(fileManager)),

  finalizeFileReplace: a
    .mutation()
    .arguments({
      fileId: a.id().required(),
      originalName: a.string().required(),
    })
    .returns(a.ref('FileMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(fileManager)),

  updateFileMetadata: a
    .mutation()
    .arguments({
      fileId: a.id().required(),
      displayName: a.string(),
      folderId: a.string(),
      visibility: a.string(),
    })
    .returns(a.ref('FileMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(fileManager)),

  deleteStoredFile: a
    .mutation()
    .arguments({
      fileId: a.id().required(),
    })
    .returns(a.ref('FileMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM'])])
    .handler(a.handler.function(fileManager)),

  syncEntityFileReference: a
    .mutation()
    .arguments({
      module: a.string().required(),
      entityType: a.string().required(),
      entityId: a.string().required(),
      fieldName: a.string().required(),
      entityLabel: a.string(),
      fileId: a.string(),
    })
    .returns(a.ref('FileMutationResult'))
    .authorization((allow) => [allow.groups(['SA', 'ADM', 'LIDER', 'OP'])])
    .handler(a.handler.function(fileManager)),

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
      logoFileId: a.string(),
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
      imageFileId: a.string(),
      imageKey: a.string(),
      imageUrl: a.string(),
      attachmentFileId: a.string(),
      canvaUrl: a.string(),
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

  removeNewsEvent: a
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