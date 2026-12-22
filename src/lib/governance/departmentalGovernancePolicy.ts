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

export interface GovernanceReportTarget {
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

function isSameDepartment(actor: GovernanceActorContext, departmentSlug: string): boolean {
  const actorSlug = normalizeDepartmentSlug(actor.departmentId);
  const targetSlug = normalizeDepartmentSlug(departmentSlug);
  return Boolean(actorSlug && targetSlug && actorSlug === targetSlug);
}

function hasDomainCapability(actor: GovernanceActorContext, domain: GovernanceDomain): boolean {
  return domain === 'FINANCE' ? actor.canFinance : actor.canActivities;
}

export const DepartmentalGovernancePolicy = {
  /** Acceso al Contenedor Departamental (Niveles 1 y 2) */
  canAccessDepartmentContainer(actor: GovernanceActorContext, departmentSlug: string): boolean {
    if (actor.status === 'DISABLED') return false;
    // SA, ADM y AUD (solo lectura global) pueden consultar cualquier contenedor departamental
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM' || actor.baseRole === 'AUD') {
      return true;
    }
    // MIEM nunca accede a contenedores departamentales (solo Nivel 3)
    if (actor.baseRole === 'MIEM') return false;
    if (!isSameDepartment(actor, departmentSlug)) return false;

    return actor.baseRole === 'LIDER' || actor.baseRole === 'OP';
  },

  /** Crear o editar Borrador (Nivel 1: DRAFT antes de validar) */
  canEditDraft(
    actor: GovernanceActorContext,
    departmentSlug: string,
    domain: GovernanceDomain,
    report?: GovernanceReportTarget
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report && (report.governanceLevel === 'VALIDATED' || report.governanceLevel === 'PUBLISHED')) {
      return false;
    }
    if (actor.baseRole === 'SA') return !report || report.governanceLevel === 'DRAFT';

    // Módulo 4 (Actividades): ADM, LIDER (de su depto) y OP ✦ ACT pueden crear y editar borradores
    if (domain === 'ACTIVITY') {
      if (actor.baseRole === 'ADM') {
        return !report || report.governanceLevel === 'DRAFT';
      }
      if (actor.baseRole === 'LIDER' && isSameDepartment(actor, departmentSlug)) {
        return !report || report.governanceLevel === 'DRAFT';
      }
    }

    // OP autorizado en su departamento edita en DRAFT (tanto en FINANCE como en ACTIVITY)
    if (
      actor.baseRole === 'OP' &&
      isSameDepartment(actor, departmentSlug) &&
      hasDomainCapability(actor, domain)
    ) {
      return !report || report.governanceLevel === 'DRAFT';
    }
    return false;
  },

  /** Enviar el borrador comprobado a revisión del LIDER / ADM */
  canSendToReview(
    actor: GovernanceActorContext,
    report: GovernanceReportTarget,
    domain: GovernanceDomain
  ): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'DRAFT') return false;
    if (actor.baseRole === 'SA') return true;

    if (domain === 'ACTIVITY') {
      if (actor.baseRole === 'ADM') return true;
      if (actor.baseRole === 'LIDER' && isSameDepartment(actor, report.departmentSlug)) return true;
    }

    return (
      actor.baseRole === 'OP' &&
      isSameDepartment(actor, report.departmentSlug) &&
      hasDomainCapability(actor, domain)
    );
  },

  /** Agregar comentarios o sugerencias al borrador / informe en revisión */
  canCommentOrSuggest(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'DRAFT' && report.governanceLevel !== 'IN_REVIEW') {
      return false;
    }
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report.departmentSlug);
  },

  /** Devolver informe en revisión a Borrador (DRAFT) para aplicar ajustes */
  canReturnToDraft(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'IN_REVIEW') return false;
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report.departmentSlug);
  },

  /**
   * Validar hacia Nivel 2 (o Validar y Publicar por LIDER de ese depto. / ADM / SA).
   * Nota: OP y AUD nunca validan ni publican.
   */
  canValidateReport(actor: GovernanceActorContext, report: GovernanceReportTarget): boolean {
    if (actor.status === 'DISABLED') return false;
    if (report.governanceLevel !== 'DRAFT' && report.governanceLevel !== 'IN_REVIEW') {
      return false;
    }
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM') return true;
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report.departmentSlug);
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

    if (domain === 'ACTIVITY' && (actor.baseRole === 'ADM' || actor.baseRole === 'SA')) {
      return true;
    }

    if (!isSameDepartment(actor, report.departmentSlug)) return false;

    if (actor.baseRole === 'LIDER') return true;
    if (actor.baseRole === 'OP' && hasDomainCapability(actor, domain)) return true;
    return false;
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
    return actor.baseRole === 'LIDER' && isSameDepartment(actor, report.departmentSlug);
  },

  /** Visibilidad del enlace amarillo «Ver versiones anteriores...» y consulta de historial */
  canViewPreviousVersions(actor: GovernanceActorContext, departmentSlug: string): boolean {
    if (actor.status === 'DISABLED') return false;
    if (actor.baseRole === 'SA' || actor.baseRole === 'ADM' || actor.baseRole === 'AUD') {
      return true;
    }
    if (actor.baseRole === 'MIEM') return false;
    if (!isSameDepartment(actor, departmentSlug)) return false;

    return actor.baseRole === 'LIDER' || actor.baseRole === 'OP';
  },
};