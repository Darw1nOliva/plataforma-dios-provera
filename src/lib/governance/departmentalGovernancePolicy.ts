export type GovernanceBaseRole = 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';
export type GovernanceDomain = 'FINANCE' | 'ACTIVITY';
export type ReportGovernanceLevel = 'DRAFT' | 'IN_REVIEW' | 'VALIDATED' | 'PUBLISHED';
export type ReportRevisionStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface GovernanceActorContext {
  userId: string;
  fullName: string;
  baseRole: GovernanceBaseRole;
  departmentId?: string | null;
  canFinance: boolean;
  canActivities: boolean;
  canGeneralTreasury: boolean;
  status: 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED';
}

export interface GovernanceDepartmentRef {
  departmentId?: string | null;
  departmentSlug?: string | null;
}

export interface GovernanceReportTarget extends GovernanceDepartmentRef {
  departmentSlug: string;
  governanceLevel: ReportGovernanceLevel;
  revisionRequestStatus: ReportRevisionStatus;
  isLatestInGroup: boolean;
}

export function normalizeDepartmentSlug(value?: string | null): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isSameDepartment(
  actor: GovernanceActorContext,
  target: string | GovernanceDepartmentRef
): boolean {
  const actorDept = (actor.departmentId ?? '').trim();
  if (!actorDept) return false;

  if (typeof target === 'string') {
    const cleanTarget = target.trim();
    if (!cleanTarget) return false;
    if (actorDept === cleanTarget) return true;
    const actorSlug = normalizeDepartmentSlug(actorDept);
    const targetSlug = normalizeDepartmentSlug(cleanTarget);
    return Boolean(actorSlug && targetSlug && actorSlug === targetSlug);
  }

  const targetId = (target.departmentId ?? '').trim();
  if (targetId && actorDept === targetId) {
    return true;
  }

  const targetSlug = normalizeDepartmentSlug(target.departmentSlug);
  const actorSlug = normalizeDepartmentSlug(actorDept);
  return Boolean(actorSlug && targetSlug && actorSlug === targetSlug);
}

function hasDomainCapability(actor: GovernanceActorContext, domain: GovernanceDomain): boolean {
  return domain === 'FINANCE' ? actor.canFinance : actor.canActivities;
}

export const DepartmentalGovernancePolicy = {
  /** Acceso al Contenedor Departamental (Niveles 1 y 2; AUD y MIEM solo ven Nivel 3) */
  canAccessDepartmentContainer(
    actor: GovernanceActorContext,
    target: string | GovernanceDepartmentRef
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (actor.baseRole === 'AUD' || actor.baseRole === 'MIEM') return false;
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    if (!isSameDepartment(actor, target)) return false;

    return actor.baseRole === 'LIDER' || actor.baseRole === 'OP';
  },

  /** Visibilidad de Borradores (DRAFT): invisible para LIDER, ADM, SA, AUD y MIEM */
  canViewDraft(
    actor: GovernanceActorContext,
    target: string | GovernanceDepartmentRef,
    domain: GovernanceDomain
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    return (
      actor.baseRole === 'OP' &&
      isSameDepartment(actor, target) &&
      hasDomainCapability(actor, domain)
    );
  },

  /** Crear o editar Borrador (Nivel 1: exclusivo de OP autorizado del departamento) */
  canEditDraft(
    actor: GovernanceActorContext,
    target: string | GovernanceDepartmentRef,
    domain: GovernanceDomain,
    report?: GovernanceReportTarget
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report && report.governanceLevel !== 'DRAFT') {
      return false;
    }
    return (
      actor.baseRole === 'OP' &&
      isSameDepartment(actor, target) &&
      hasDomainCapability(actor, domain)
    );
  },

  /** Enviar el borrador comprobado a revisión del LIDER / ADM */
  canSendToReview(
    actor: GovernanceActorContext,
    report: GovernanceReportTarget,
    domain: GovernanceDomain
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'DRAFT') return false;

    return (
      actor.baseRole === 'OP' &&
      isSameDepartment(actor, report) &&
      hasDomainCapability(actor, domain)
    );
  },

  /** Agregar comentarios o sugerencias al informe en revisión (IN_REVIEW) */
  canCommentOrSuggest(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'IN_REVIEW') {
      return false;
    }
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report);
  },

  /** Devolver informe en revisión (IN_REVIEW) a Borrador (DRAFT): LIDER, ADM, SA y el OP del depto */
  canReturnToDraft(
    actor: GovernanceActorContext,
    report: GovernanceReportTarget,
    domain?: GovernanceDomain
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'IN_REVIEW') return false;
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    if (!isSameDepartment(actor, report)) return false;

    if (actor.baseRole === 'LIDER') return true;
    if (actor.baseRole === 'OP') {
      return domain ? hasDomainCapability(actor, domain) : actor.canFinance || actor.canActivities;
    }
    return false;
  },

  /**
   * Validar hacia Nivel 2 o Validar y Publicar hacia Nivel 3.
   * Exige estrictamente estado IN_REVIEW; OP y AUD nunca validan ni publican.
   */
  canValidateReport(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'IN_REVIEW') {
      return false;
    }
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report);
  },

  /** Solicitar revisión por error sobre un informe Validado (Nivel 2) o Publicado (Nivel 3) */
  canRequestRevision(
    actor: GovernanceActorContext,
    report: GovernanceReportTarget,
    domain: GovernanceDomain
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (!report.isLatestInGroup) return false;
    if (report.governanceLevel !== 'VALIDATED' && report.governanceLevel !== 'PUBLISHED') {
      return false;
    }
    if (report.revisionRequestStatus === 'PENDING') return false;
    if (!isSameDepartment(actor, report)) return false;

    // En Finanzas, únicamente el OP (✦ FIN) solicita revisión para registrar contra-asientos en vN+1
    if (domain === 'FINANCE') {
      return actor.baseRole === 'OP' && actor.canFinance;
    }

    // En Actividades, el OP (✦ ACT) o el LIDER del departamento pueden solicitar revisión
    if (actor.baseRole === 'LIDER') return true;
    return actor.baseRole === 'OP' && actor.canActivities;
  },

  /** Aprobar o rechazar solicitud de revisión (ADM / SA: congela vN y clona vN+1 en DRAFT) */
  canResolveRevision(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.revisionRequestStatus !== 'PENDING') return false;
    return actor.baseRole === 'ADM' || actor.baseRole === 'SA';
  },

  /** Publicar u ocultar hacia/desde Nivel 3 (ADM / SA / LIDER en su propio depto. con Step-Up) */
  canPublishOrHideLevel3(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (!report.isLatestInGroup) return false;
    if (report.governanceLevel !== 'VALIDATED' && report.governanceLevel !== 'PUBLISHED') {
      return false;
    }
    if (actor.baseRole === 'ADM' || actor.baseRole === 'SA') return true;
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report);
  },

  /** Visibilidad del enlace amarillo «Ver versiones anteriores...» y consulta de historial */
  canViewPreviousVersions(
    actor: GovernanceActorContext,
    target: string | GovernanceDepartmentRef
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (actor.baseRole === 'AUD' || actor.baseRole === 'MIEM') return false;
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    if (!isSameDepartment(actor, target)) return false;

    return actor.baseRole === 'LIDER' || actor.baseRole === 'OP';
  },
};