export type BaseRole = 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';

export interface UserSecurityContext {
  userId: string;
  email: string;
  fullName: string;
  baseRole: BaseRole;
  departmentId?: string | null;
  departmentArchived?: boolean;
  capabilities: {
    finance: boolean;         // ✦ FIN
    activities: boolean;      // ✦ ACT
    media: boolean;           // ✦ MED
    generalTreasury: boolean; // ✦ TES-G
  };
  isDiagnosticViewOnly?: boolean;
}

export interface RolePermissions {
  canAccessUsersModule: boolean;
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
  sessionTimeoutMinutes: number;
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
    canManageCMS: !isReadOnlyLock && (isSA || isADM),
    canManageMinistries: !isReadOnlyLock && (isSA || isADM),
    canManageProjects: !isReadOnlyLock && (isSA || isADM),
    canManageNews: !isReadOnlyLock && (isSA || isADM || (deptWritable && (isLider || ctx.capabilities.media))),
    canManageCanva: !isReadOnlyLock && (isSA || isADM || (deptWritable && ctx.capabilities.media)),

    // Finanzas con Segregación de Funciones (SoD)
    canCreateFinanceDraft: deptWritable && isOP && ctx.capabilities.finance,
    canValidateOrPublishFinance: !isReadOnlyLock && (isADM || (deptWritable && isLider)),
    canViewAllDepartmentsFinance: isSA || isADM || isAUD,
    canViewDetailedFinanceLedger: isSA || isADM || isAUD || isLider || (isOP && ctx.capabilities.finance),
    canManageDonationInbox: deptWritable && (isOP || isLider) && ctx.capabilities.generalTreasury,

    // Informes de actividades (9 secciones)
    canCreateActivity: deptWritable && (isLider || (isOP && ctx.capabilities.activities)),
    canApproveActivity: !isReadOnlyLock && (isSA || isADM),

    // Soft-Delete / Archivado inmutable
    canArchiveRecords: !isReadOnlyLock && (isSA || isADM),

    // Caducidad por inactividad
    sessionTimeoutMinutes: isSA || isADM ? 15 : 30,
  };
}
