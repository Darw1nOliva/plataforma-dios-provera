import type {
  ReportGovernanceLevel,
  ReportRevisionStatus,
} from '@/lib/governance/departmentalGovernancePolicy';

export const ACTIVITY_TYPES = [
  'Culto especial',
  'Campaña evangelística',
  'Jornada de oración',
  'Retiro espiritual',
  'Congreso o conferencia',
  'Taller o capacitación',
  'Actividad juvenil',
  'Actividad infantil',
  'Bautismos',
  'Santa Cena',
  'Actividad misionera',
  'Ayuda comunitaria',
  'Convivio o actividad recreativa',
  'Otro',
] as const;

export type ActivityTypeOption = (typeof ACTIVITY_TYPES)[number];
export type ObjectiveFulfillmentOption = 'SI' | 'PARCIALMENTE' | 'NO' | '';

export interface ActivityEvidenceFileRef {
  fileId: string;
  displayName?: string;
}

export interface ActivityVideoLink {
  title: string;
  url: string;
}

export interface ActivitySection1Identification {
  activityName: string;
  activityType: string;
  activityDate: string; // YYYY-MM-DD (fecha real del evento)
  responsibleName: string;
  location: string;
  municipality: string;
}

export interface ActivitySection2Purpose {
  generalObjectiveAndPurpose: string;
}

export interface ActivitySection3Development {
  executionSummary: string;
  preacherOrSpeaker: string;
  themeOrMotto: string;
  biblicalReference: string;
}

export interface ActivitySection4AttendanceImpact {
  // Bloque A: Asistencia y composición aproximada
  totalAttendance: number;
  adultsCount: number;
  youthCount: number;
  teensCount: number;
  childrenCount: number;

  // Bloque B: Frutos y Retención a la fecha del informe
  newVisitorsCount: number;
  retainedVisitorsCount: number;
  newConvertsCount: number;
  retainedConvertsCount: number;
  reconciliationsCount: number;
  retainedReconciliationsCount: number;

  // Bloque C: Otros indicadores espirituales
  prayerRequestsCount: number;
  baptizedCount: number;
}

export interface ActivitySection5Results {
  mainAchievements: string;
  objectiveFulfilled: ObjectiveFulfillmentOption;
  communityImpact: string;
  testimonies: string;
  difficultiesFound: string;
  recommendations: string;
}

export interface ActivitySection6Economics {
  hasBudget: boolean;
  currencyCode: string;
  approvedBudget: number;
  incomeContributions: number;
  executedExpense: number;
  donationsReceived: number;
  expenseDetails: string;
  economicNotes: string;
}

export interface ActivitySection7Evidence {
  hasEvidence: boolean;
  photos: ActivityEvidenceFileRef[];
  videoLinks: ActivityVideoLink[];
  supportingDocuments: ActivityEvidenceFileRef[];
  attendanceListFile: ActivityEvidenceFileRef | null;
  programFile: ActivityEvidenceFileRef | null;
  evidenceResponsible: string;
  evidenceDate: string;
  evidenceDescription: string;
  mediaUsageAuthorized: boolean;
}

export interface ActivitySection8PastoralFollowUp {
  requiresPastoralFollowUp: boolean;
  followUpAction: string;
  responsibleName: string;
  plannedDate: string;
  pastoralRecommendations: string;
  completed: boolean;
}

export interface ActivitySection9Declaration {
  additionalObservations: string;
  submittedByName: string;
  submittedByRoleTitle: string;
  truthfulnessDeclaration: boolean;
}

/** Copia histórica congelada al validar para que cambios futuros del CMS/directiva no alteren el documento */
export interface ActivityInstitutionalSnapshot {
  capturedAt: string;
  churchName: string;
  churchCity: string;
  logoUrl?: string | null;
  departmentName: string;
  coordinatorName: string;
  coordinatorRoleTitle: string;
  secretaryTreasurerName: string;
  secretaryTreasurerRoleTitle: string;
  pastorLeaderName: string;
  pastorLeaderRoleTitle: string;
}

export interface ActivityReportSections {
  section1: ActivitySection1Identification;
  section2: ActivitySection2Purpose;
  section3: ActivitySection3Development;
  section4: ActivitySection4AttendanceImpact;
  section5: ActivitySection5Results;
  section6: ActivitySection6Economics;
  section7: ActivitySection7Evidence;
  section8: ActivitySection8PastoralFollowUp;
  section9: ActivitySection9Declaration;
  institutionalSnapshot?: ActivityInstitutionalSnapshot | null;
  archivedDraft?: boolean;
}

export interface ActivityReportRecord {
  id: string;
  churchId: string;
  departmentId: string;
  departmentSlug: string;
  departmentName: string;
  periodYear: number;
  periodMonth: number;
  activityDate: string;
  activityTitle: string;
  activityType: string;
  reportCode: string;
  reportGroupId: string;
  versionNumber: number;
  previousVersionId?: string | null;
  isLatestInGroup: boolean;
  governanceLevel: ReportGovernanceLevel;
  totalAttendance: number;
  newConvertsCount: number;
  reconciliationsCount: number;
  baptizedCount: number;
  totalExpensesHnl: number;
  pendingFollowUpsCount: number;
  sectionsJson: string;
  integrityHash?: string | null;
  createdByUserId: string;
  createdByName: string;
  createdByRole: string;
  createdAt: string;
  updatedAt: string;
  submittedForReviewByName?: string | null;
  submittedForReviewAt?: string | null;
  validatedByName?: string | null;
  validatedByRole?: string | null;
  validatedAt?: string | null;
  publishedByName?: string | null;
  publishedAt?: string | null;
  revisionRequestStatus: ReportRevisionStatus;
  revisionRequestedByName?: string | null;
  revisionReason?: string | null;
  revisionReviewedByName?: string | null;
  revisionReviewNote?: string | null;
}

export interface ActivityGlobalMetricsTotals {
  reportsCount: number;
  totalAttendance: number;
  adultsCount: number;
  youthCount: number;
  teensCount: number;
  childrenCount: number;
  newVisitorsCount: number;
  retainedVisitorsCount: number;
  visitorRetentionRate: number;
  newConvertsCount: number;
  retainedConvertsCount: number;
  convertRetentionRate: number;
  reconciliationsCount: number;
  retainedReconciliationsCount: number;
  reconciliationRetentionRate: number;
  prayerRequestsCount: number;
  baptizedCount: number;
}

export interface ActivityDepartmentBreakdownRow extends ActivityGlobalMetricsTotals {
  departmentSlug: string;
  departmentName: string;
}

export interface ActivityGlobalAnalyticsResponse {
  totals: ActivityGlobalMetricsTotals;
  byDepartment: ActivityDepartmentBreakdownRow[];
}

export function clampText(val: unknown, maxLen: number): string {
  const s = String(val ?? '');
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

/** Valida estrictamente que una URL use protocolo https:// (previene javascript:, data:, etc.) */
export function sanitizeHttpsUrl(val: unknown, maxLen: number = 500): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createEmptyActivitySections(
  currencyCode: string = 'HNL',
  submittedByName: string = '',
  submittedByRoleTitle: string = ''
): ActivityReportSections {
  return {
    section1: {
      activityName: '',
      activityType: '',
      activityDate: '',
      responsibleName: '',
      location: '',
      municipality: '',
    },
    section2: {
      generalObjectiveAndPurpose: '',
    },
    section3: {
      executionSummary: '',
      preacherOrSpeaker: '',
      themeOrMotto: '',
      biblicalReference: '',
    },
    section4: {
      totalAttendance: 0,
      adultsCount: 0,
      youthCount: 0,
      teensCount: 0,
      childrenCount: 0,
      newVisitorsCount: 0,
      retainedVisitorsCount: 0,
      newConvertsCount: 0,
      retainedConvertsCount: 0,
      reconciliationsCount: 0,
      retainedReconciliationsCount: 0,
      prayerRequestsCount: 0,
      baptizedCount: 0,
    },
    section5: {
      mainAchievements: '',
      objectiveFulfilled: '',
      communityImpact: '',
      testimonies: '',
      difficultiesFound: '',
      recommendations: '',
    },
    section6: {
      hasBudget: false,
      currencyCode,
      approvedBudget: 0,
      incomeContributions: 0,
      executedExpense: 0,
      donationsReceived: 0,
      expenseDetails: '',
      economicNotes: '',
    },
    section7: {
      hasEvidence: false,
      photos: [],
      videoLinks: [],
      supportingDocuments: [],
      attendanceListFile: null,
      programFile: null,
      evidenceResponsible: '',
      evidenceDate: '',
      evidenceDescription: '',
      mediaUsageAuthorized: false,
    },
    section8: {
      requiresPastoralFollowUp: false,
      followUpAction: '',
      responsibleName: '',
      plannedDate: '',
      pastoralRecommendations: '',
      completed: false,
    },
    section9: {
      additionalObservations: '',
      submittedByName,
      submittedByRoleTitle,
      truthfulnessDeclaration: false,
    },
    institutionalSnapshot: null,
    archivedDraft: false,
  };
}

function asNonNegativeInt(val: unknown): number {
  const n = Math.floor(Number(val ?? 0));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1_000_000) : 0;
}

function asNonNegativeMoney(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.round(n * 100) / 100, 100_000_000);
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function parseSingleFileRef(raw: unknown): ActivityEvidenceFileRef | null {
  const rec = asRecord(raw);
  const fileId = typeof rec.fileId === 'string' ? rec.fileId.trim().slice(0, 128) : '';
  if (!fileId) return null;
  const ref: ActivityEvidenceFileRef = { fileId };
  if (typeof rec.displayName === 'string' && rec.displayName.trim()) {
    ref.displayName = rec.displayName.trim().slice(0, 200);
  }
  return ref;
}

function parseFileRefArray(raw: unknown, maxItems: number = 10): ActivityEvidenceFileRef[] {
  if (!Array.isArray(raw)) return [];
  const result: ActivityEvidenceFileRef[] = [];
  for (const it of raw) {
    if (result.length >= maxItems) break;
    const ref = parseSingleFileRef(it);
    if (ref) result.push(ref);
  }
  return result;
}

function parseVideoLinks(raw: unknown, maxItems: number = 10): ActivityVideoLink[] {
  if (!Array.isArray(raw)) return [];
  const result: ActivityVideoLink[] = [];
  for (const it of raw) {
    if (result.length >= maxItems) break;
    const rec = asRecord(it);
    const safeUrl = sanitizeHttpsUrl(rec.url);
    if (!safeUrl) continue;
    result.push({
      title:
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim().slice(0, 160)
          : 'Video autorizado',
      url: safeUrl,
    });
  }
  return result;
}

/** Parseo defensivo de sectionsJson con límites estrictos de longitud y validación de URLs */
export function parseActivitySectionsSafe(
  rawJson?: string | null,
  fallbackCurrency: string = 'HNL'
): ActivityReportSections {
  const empty = createEmptyActivitySections(fallbackCurrency);
  if (!rawJson) return empty;
  try {
    const parsed = asRecord(JSON.parse(rawJson));
    const s1 = asRecord(parsed.section1);
    const s2 = asRecord(parsed.section2);
    const s3 = asRecord(parsed.section3);
    const s4 = asRecord(parsed.section4);
    const s5 = asRecord(parsed.section5);
    const s6 = asRecord(parsed.section6);
    const s7 = asRecord(parsed.section7);
    const s8 = asRecord(parsed.section8);
    const s9 = asRecord(parsed.section9);
    const snap = parsed.institutionalSnapshot ? asRecord(parsed.institutionalSnapshot) : null;

    const rawFulfilled = String(s5.objectiveFulfilled ?? '');
    const objectiveFulfilled: ObjectiveFulfillmentOption =
      rawFulfilled === 'SI' || rawFulfilled === 'PARCIALMENTE' || rawFulfilled === 'NO'
        ? rawFulfilled
        : '';

    return {
      section1: {
        activityName: clampText(s1.activityName, 200),
        activityType: clampText(s1.activityType, 100),
        activityDate: clampText(s1.activityDate, 20),
        responsibleName: clampText(s1.responsibleName, 160),
        location: clampText(s1.location, 200),
        municipality: clampText(s1.municipality, 160),
      },
      section2: {
        generalObjectiveAndPurpose: clampText(s2.generalObjectiveAndPurpose, 3000),
      },
      section3: {
        executionSummary: clampText(s3.executionSummary, 4000),
        preacherOrSpeaker: clampText(s3.preacherOrSpeaker, 160),
        themeOrMotto: clampText(s3.themeOrMotto, 200),
        biblicalReference: clampText(s3.biblicalReference, 160),
      },
      section4: {
        totalAttendance: asNonNegativeInt(s4.totalAttendance),
        adultsCount: asNonNegativeInt(s4.adultsCount),
        youthCount: asNonNegativeInt(s4.youthCount),
        teensCount: asNonNegativeInt(s4.teensCount),
        childrenCount: asNonNegativeInt(s4.childrenCount),
        newVisitorsCount: asNonNegativeInt(s4.newVisitorsCount),
        retainedVisitorsCount: asNonNegativeInt(s4.retainedVisitorsCount),
        newConvertsCount: asNonNegativeInt(s4.newConvertsCount),
        retainedConvertsCount: asNonNegativeInt(s4.retainedConvertsCount),
        reconciliationsCount: asNonNegativeInt(s4.reconciliationsCount),
        retainedReconciliationsCount: asNonNegativeInt(s4.retainedReconciliationsCount),
        prayerRequestsCount: asNonNegativeInt(s4.prayerRequestsCount),
        baptizedCount: asNonNegativeInt(s4.baptizedCount),
      },
      section5: {
        mainAchievements: clampText(s5.mainAchievements, 3000),
        objectiveFulfilled,
        communityImpact: clampText(s5.communityImpact, 2000),
        testimonies: clampText(s5.testimonies, 3000),
        difficultiesFound: clampText(s5.difficultiesFound, 2000),
        recommendations: clampText(s5.recommendations, 2000),
      },
      section6: {
        hasBudget: Boolean(s6.hasBudget),
        currencyCode:
          typeof s6.currencyCode === 'string' && s6.currencyCode.trim()
            ? s6.currencyCode.trim().toUpperCase().slice(0, 6)
            : fallbackCurrency,
        approvedBudget: asNonNegativeMoney(s6.approvedBudget),
        incomeContributions: asNonNegativeMoney(s6.incomeContributions),
        executedExpense: asNonNegativeMoney(s6.executedExpense),
        donationsReceived: asNonNegativeMoney(s6.donationsReceived),
        expenseDetails: clampText(s6.expenseDetails, 3000),
        economicNotes: clampText(s6.economicNotes, 2000),
      },
      section7: {
        hasEvidence: Boolean(s7.hasEvidence),
        photos: parseFileRefArray(s7.photos, 10),
        videoLinks: parseVideoLinks(s7.videoLinks, 10),
        supportingDocuments: parseFileRefArray(s7.supportingDocuments, 10),
        attendanceListFile: parseSingleFileRef(s7.attendanceListFile),
        programFile: parseSingleFileRef(s7.programFile),
        evidenceResponsible: clampText(s7.evidenceResponsible, 160),
        evidenceDate: clampText(s7.evidenceDate, 20),
        evidenceDescription: clampText(s7.evidenceDescription, 2000),
        mediaUsageAuthorized: Boolean(s7.mediaUsageAuthorized),
      },
      section8: {
        requiresPastoralFollowUp: Boolean(s8.requiresPastoralFollowUp),
        followUpAction: clampText(s8.followUpAction, 2000),
        responsibleName: clampText(s8.responsibleName, 160),
        plannedDate: clampText(s8.plannedDate, 20),
        pastoralRecommendations: clampText(s8.pastoralRecommendations, 2000),
        completed: Boolean(s8.completed),
      },
      section9: {
        additionalObservations: clampText(s9.additionalObservations, 2000),
        submittedByName: clampText(s9.submittedByName, 160),
        submittedByRoleTitle: clampText(s9.submittedByRoleTitle, 160),
        truthfulnessDeclaration: Boolean(s9.truthfulnessDeclaration),
      },
      institutionalSnapshot: snap
        ? {
            capturedAt: clampText(snap.capturedAt, 40),
            churchName: clampText(snap.churchName, 200),
            churchCity: clampText(snap.churchCity, 160),
            logoUrl: sanitizeHttpsUrl(snap.logoUrl),
            departmentName: clampText(snap.departmentName, 160),
            coordinatorName: clampText(snap.coordinatorName, 160),
            coordinatorRoleTitle: clampText(
              snap.coordinatorRoleTitle || 'Coordinador(a) / Presidente',
              120
            ),
            secretaryTreasurerName: clampText(snap.secretaryTreasurerName, 160),
            secretaryTreasurerRoleTitle: clampText(
              snap.secretaryTreasurerRoleTitle || 'Secretario(a) / Tesorero(a)',
              120
            ),
            pastorLeaderName: clampText(snap.pastorLeaderName, 160),
            pastorLeaderRoleTitle: clampText(
              snap.pastorLeaderRoleTitle || 'Pastor / Líder',
              120
            ),
          }
        : null,
      archivedDraft: Boolean(parsed.archivedDraft),
    };
  } catch {
    return empty;
  }
}

export function computeRetentionRate(retained: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const clamped = Math.min(Math.max(0, retained), total);
  return Math.round((clamped / total) * 1000) / 10; // 1 decimal (ej. 64.5%)
}