export type BaseRole = 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';

export const BASE_ROLE_META: Record<
  BaseRole,
  { label: string; shortLabel: string; description: string; requiresDepartment: boolean }
> = {
  SA: {
    label: 'Super Administrador',
    shortLabel: 'SA',
    description: 'Seguridad, sistema, recuperación MFA, auditoría y gestión de administradores.',
    requiresDepartment: false,
  },
  ADM: {
    label: 'Administrador Institucional',
    shortLabel: 'ADM',
    description:
      'Pastor / Cuerpo Oficial: CMS, ministerios, proyectos, cierres globales y gestión de usuarios operativos.',
    requiresDepartment: false,
  },
  LIDER: {
    label: 'Líder de Ministerio',
    shortLabel: 'LIDER',
    description:
      'Revisa, comenta, valida y publica informes financieros y de actividades de su departamento, además de noticias.',
    requiresDepartment: true,
  },
  OP: {
    label: 'Operativo Departamental',
    shortLabel: 'OP',
    description:
      'Opera dentro de su departamento según capacidades transversales asignadas y envía borradores a revisión.',
    requiresDepartment: true,
  },
  AUD: {
    label: 'Auditor de Informes (Solo Lectura)',
    shortLabel: 'AUD',
    description:
      'Consulta en modo solo lectura de los informes financieros y de actividades publicados por departamento en Nivel 3; sin acceso a bitácoras de seguridad, perfiles ni borradores internos.',
    requiresDepartment: false,
  },
  MIEM: {
    label: 'Miembro Autorizado',
    shortLabel: 'MIEM',
    description:
      'Lectura de informes oficiales publicados en Nivel 3; sin acceso a borradores ni libros internos.',
    requiresDepartment: false,
  },
};

export interface UserSecurityContext {
  userId: string;
  email: string;
  fullName: string;
  baseRole: BaseRole;
  departmentId?: string | null;
  departmentArchived?: boolean;
  capabilities: {
    finance: boolean; // ✦ FIN
    activities: boolean; // ✦ ACT
    media: boolean; // ✦ MED
    generalTreasury: boolean; // ✦ TES-G
  };
  isDiagnosticViewOnly?: boolean;
}

export interface RolePermissions {
  canAccessUsersModule: boolean;
  canViewAuditLog: boolean;
  canResetUserMfa: boolean;
  canManageCMS: boolean;
  canManageMinistries: boolean;
  canManageProjects: boolean;
  canManageNews: boolean;
  canManageCanva: boolean;
  canCreateFinanceDraft: boolean;
  canValidateOrPublishFinance: boolean;
  canViewAllDepartmentsFinance: boolean;
  canViewDetailedFinanceLedger: boolean;
  canManageDonationInbox: boolean;
  canCreateActivity: boolean;
  canApproveActivity: boolean;
  canArchiveRecords: boolean;
  // Permisos granulares del Administrador de Archivos (aditivos)
  canAccessFileManager: boolean;
  canUploadFiles: boolean;
  canManageOriginalFiles: boolean;
  canDeleteOriginalFiles: boolean;
  // Permisos de Gobernanza en 3 Niveles — Módulos 3 y 4 (aditivos)
  canAccessFinanceWorkspace: boolean;
  canAccessActivitiesWorkspace: boolean;
  canSendFinanceToReview: boolean;
  canSendActivityToReview: boolean;
  canValidateOrPublishActivity: boolean;
  canCommentDepartmentReports: boolean;
  canRequestReportRevision: boolean;
  canResolveReportRevision: boolean;
  canPublishReportsLevel3: boolean;
  canViewAllDepartmentsActivities: boolean;
  sessionTimeoutMinutes: number;
}

export function canManageTargetRole(actorRole: BaseRole, targetRole: BaseRole): boolean {
  if (actorRole === 'SA') return true;
  if (actorRole === 'ADM') {
    return targetRole !== 'SA' && targetRole !== 'ADM';
  }
  return false;
}

export function getAssignableRoles(actorRole: BaseRole): BaseRole[] {
  if (actorRole === 'SA') {
    return ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'];
  }
  if (actorRole === 'ADM') {
    return ['LIDER', 'OP', 'AUD', 'MIEM'];
  }
  return [];
}

export function resolvePermissions(ctx: UserSecurityContext): RolePermissions {
  const isReadOnlyLock = Boolean(ctx.isDiagnosticViewOnly);
  const deptWritable = !isReadOnlyLock && !ctx.departmentArchived;

  const isSA = ctx.baseRole === 'SA';
  const isADM = ctx.baseRole === 'ADM';
  const isLider = ctx.baseRole === 'LIDER';
  const isOP = ctx.baseRole === 'OP';
  const isAUD = ctx.baseRole === 'AUD';

  return {
    canAccessUsersModule: isSA || isADM,
    canViewAuditLog: isSA,
    canResetUserMfa: !isReadOnlyLock && (isSA || isADM),
    canManageCMS: !isReadOnlyLock && (isSA || isADM),
    canManageMinistries: !isReadOnlyLock && (isSA || isADM),
    canManageProjects: !isReadOnlyLock && (isSA || isADM),
    canManageNews:
      !isReadOnlyLock && (isSA || isADM || (deptWritable && (isLider || ctx.capabilities.media))),
    canManageCanva: !isReadOnlyLock && (isSA || isADM || (deptWritable && ctx.capabilities.media)),

    // Finanzas con Segregación de Funciones (SoD) — AUD solo consulta Nivel 3 publicado
    canCreateFinanceDraft: deptWritable && isOP && ctx.capabilities.finance,
    canValidateOrPublishFinance: !isReadOnlyLock && (isSA || isADM || (deptWritable && isLider)),
    canViewAllDepartmentsFinance: isSA || isADM || isAUD,
    canViewDetailedFinanceLedger:
      isSA || isADM || isLider || (isOP && ctx.capabilities.finance),
    canManageDonationInbox: deptWritable && (isOP || isLider) && ctx.capabilities.generalTreasury,

    // Informes de actividades (9 secciones · ✦ ACT)
    // SA, ADM, LIDER (de su depto) y OP ✦ ACT pueden crear/editar borradores; LIDER, ADM y SA validan/publican
    canCreateActivity:
      !isReadOnlyLock &&
      (isSA || isADM || (deptWritable && (isLider || (isOP && ctx.capabilities.activities)))),
    canApproveActivity: !isReadOnlyLock && (isSA || isADM || (deptWritable && isLider)),

    // Soft-Delete / Archivado inmutable
    canArchiveRecords: !isReadOnlyLock && (isSA || isADM),

    // Administrador de Archivos Centralizado (SA, ADM y capacidades MED; sin acceso para AUD)
    canAccessFileManager: isSA || isADM || ctx.capabilities.media,
    canUploadFiles:
      !isReadOnlyLock &&
      (isSA || isADM || (deptWritable && (isLider || ctx.capabilities.media))),
    canManageOriginalFiles: !isReadOnlyLock && (isSA || isADM),
    canDeleteOriginalFiles: !isReadOnlyLock && (isSA || isADM),

    // Gobernanza en 3 Niveles — Módulos 3 (Finanzas) y 4 (Actividades)
    // Todos los usuarios autenticados acceden a Nivel 3 (Publicados); Niveles 1 y 2 se aíslan por departamento
    canAccessFinanceWorkspace: true,
    canAccessActivitiesWorkspace: true,
    canSendFinanceToReview: deptWritable && isOP && ctx.capabilities.finance,
    canSendActivityToReview:
      !isReadOnlyLock &&
      (isSA || isADM || (deptWritable && (isLider || (isOP && ctx.capabilities.activities)))),
    canValidateOrPublishActivity: !isReadOnlyLock && (isSA || isADM || (deptWritable && isLider)),
    canCommentDepartmentReports: !isReadOnlyLock && (isSA || isADM || (deptWritable && isLider)),
    canRequestReportRevision:
      (!isReadOnlyLock && (isSA || isADM)) ||
      (deptWritable &&
        (isLider || (isOP && (ctx.capabilities.finance || ctx.capabilities.activities)))),
    canResolveReportRevision: !isReadOnlyLock && (isSA || isADM),
    canPublishReportsLevel3: !isReadOnlyLock && (isSA || isADM || (deptWritable && isLider)),
    canViewAllDepartmentsActivities: isSA || isADM || isAUD,

    // Caducidad por inactividad
    sessionTimeoutMinutes: isSA || isADM ? 15 : 30,
  };
}