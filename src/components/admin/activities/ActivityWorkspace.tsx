'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  DepartmentalGovernancePolicy,
  normalizeDepartmentSlug,
  type GovernanceActorContext,
} from '@/lib/governance/departmentalGovernancePolicy';
import {
  ACTIVITY_TYPES,
  computeRetentionRate,
  createEmptyActivitySections,
  parseActivitySectionsSafe,
  sanitizeHttpsUrl,
  type ActivityGlobalAnalyticsResponse,
  type ActivityInstitutionalSnapshot,
  type ActivityReportRecord,
  type ActivityReportSections,
  type ObjectiveFulfillmentOption,
} from '@/lib/activities/types';
import {
  APP_CURRENCY,
  formatHondurasDateTime,
  formatMoney,
  getCurrencyMeta,
} from '@/lib/security/formatters';
import { EntityFileField } from '@/components/shared/EntityFileField';
import {
  GovernanceLevelBadge,
  RevisionStatusBadge,
} from '@/components/admin/governance/ReportGovernanceBadges';
import { StepUpPublishDialog } from '@/components/admin/governance/StepUpPublishDialog';
import { ReportVersionHistoryModal } from '@/components/admin/governance/ReportVersionHistoryModal';
import {
  DraftSuggestionsPanel,
  type DraftSuggestionItem,
} from '@/components/admin/governance/DraftSuggestionsPanel';
import { RevisionRequestModal } from '@/components/admin/governance/RevisionRequestModal';
import { ActivityPrintSheet } from '@/components/admin/activities/ActivityPrintSheet';

interface MinistryOption {
  id: string;
  slug: string;
  name: string;
}

interface BoardMemberEntry {
  userId: string;
  fullName: string;
  email: string;
  positionTitle: string;
  baseRole: string;
}

interface BoardTermSummary {
  ministrySlug: string;
  status: string;
  members: BoardMemberEntry[];
}

interface ChurchIdentityInfo {
  churchName: string;
  churchCity: string;
  logoUrl: string | null;
  defaultCurrencyCode: string;
  pastorLeaderName: string;
  pastorLeaderRoleTitle: string;
}

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const SECTION_STEPS = [
  { id: 1, label: '01. Identificación', required: true },
  { id: 2, label: '02. Propósito', required: true },
  { id: 3, label: '03. Desarrollo', required: true },
  { id: 4, label: '04. Asistencia e Impacto', required: true },
  { id: 5, label: '05. Resultados', required: true },
  { id: 6, label: '06. Economía', required: false },
  { id: 7, label: '07. Evidencias', required: false },
  { id: 8, label: '08. Seguimiento', required: false },
  { id: 9, label: '09. Declaración', required: true },
] as const;

function sanitizeIntInput(raw: string): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizeMoneyInput(raw: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100) / 100;
}

function pickBoardMemberByKeywords(
  members: BoardMemberEntry[],
  keywords: string[]
): BoardMemberEntry | null {
  for (const m of members) {
    const title = m.positionTitle.toLowerCase();
    if (keywords.some((kw) => title.includes(kw))) {
      return m;
    }
  }
  return null;
}

export function ActivityWorkspace() {
  const { session } = useAuth();
  const searchParams = useSearchParams();
  const requestedDeptParam = searchParams.get('dept');

  const actor: GovernanceActorContext | null = useMemo(() => {
    if (!session) return null;
    return {
      userId: session.userId,
      fullName: session.fullName,
      baseRole: session.baseRole,
      departmentId: session.departmentId,
      canFinance: session.capabilities.finance,
      canActivities: session.capabilities.activities,
      canGeneralTreasury: session.capabilities.generalTreasury,
      status: 'ACTIVE',
    };
  }, [session]);

  const [churchInfo, setChurchInfo] = useState<ChurchIdentityInfo>({
    churchName: 'Iglesia Cristiana · Administración Congregacional',
    churchCity: '',
    logoUrl: null,
    defaultCurrencyCode: APP_CURRENCY,
    pastorLeaderName: '',
    pastorLeaderRoleTitle: 'Pastor / Líder',
  });

  const [departments, setDepartments] = useState<MinistryOption[]>([]);
  const [activeBoardsBySlug, setActiveBoardsBySlug] = useState<Record<string, BoardTermSummary>>(
    {}
  );
  const [selectedDeptSlug, setSelectedDeptSlug] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'CONTAINER' | 'PUBLISHED_L3' | 'ANALYTICS'>(
    'CONTAINER'
  );

  // Datos de contenedor, Nivel 3 y analítica global
  const [containerReports, setContainerReports] = useState<ActivityReportRecord[]>([]);
  const [publishedReports, setPublishedReports] = useState<ActivityReportRecord[]>([]);
  const [analyticsData, setAnalyticsData] = useState<ActivityGlobalAnalyticsResponse | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [showArchivedDrafts, setShowArchivedDrafts] = useState<boolean>(false);

  // Filtros del Tablero Global
  const nowYear = useMemo(() => new Date().getFullYear(), []);
  const [analyticsYear, setAnalyticsYear] = useState<number>(0); // 0 = Todos
  const [analyticsMonth, setAnalyticsMonth] = useState<number>(0); // 0 = Todos
  const [analyticsType, setAnalyticsType] = useState<string>('');
  const [analyticsSearch, setAnalyticsSearch] = useState<string>('');
  const [analyticsSelectedDepts, setAnalyticsSelectedDepts] = useState<string[]>([]);

  // Editor de las 9 secciones
  const [isEditingForm, setIsEditingForm] = useState<boolean>(false);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [activeSectionStep, setActiveSectionStep] = useState<number>(1);
  const [formSections, setFormSections] = useState<ActivityReportSections>(() =>
    createEmptyActivitySections(APP_CURRENCY)
  );
  const [newVideoTitle, setNewVideoTitle] = useState<string>('');
  const [newVideoUrl, setNewVideoUrl] = useState<string>('');

  // Sugerencias y estados operativos
  const [suggestionsState, setSuggestionsState] = useState<{
    reportId: string;
    items: DraftSuggestionItem[];
  }>({ reportId: '', items: [] });
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modales de gobernanza y vista previa de impresión
  const [stepUpDialog, setStepUpDialog] = useState<{
    open: boolean;
    mode: 'PUBLISH' | 'HIDE';
    directValidateAndPublish?: boolean;
  }>({ open: false, mode: 'PUBLISH' });
  const [historyModalOpen, setHistoryModalOpen] = useState<boolean>(false);
  const [revisionModalMode, setRevisionModalMode] = useState<'REQUEST' | 'RESOLVE' | null>(null);
  const [previewModalReport, setPreviewModalReport] = useState<{
    report: ActivityReportRecord;
    isLevel3: boolean;
  } | null>(null);

  // Cargar catálogos institucionales (SEC-07: omitir MinistryBoardTerm para rol MIEM)
  useEffect(() => {
    if (!actor) return;
    let active = true;

    const loadInstitutionalData = async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const shouldLoadBoards = actor.baseRole !== 'MIEM';

        const [minRes, settingsRes, boardRes, leaderRes] = await Promise.all([
          client.models.Ministry.list({ limit: 100 }),
          client.models.SiteSettings.list({ limit: 1 }),
          shouldLoadBoards
            ? client.models.MinistryBoardTerm.list({ limit: 200 })
            : Promise.resolve({ data: [] }),
          client.models.LeadershipMember.list({ limit: 100 }),
        ]);
        if (!active) return;

        const rawSettings = (settingsRes.data?.[0] ?? {}) as Record<string, unknown>;
        const churchName =
          typeof rawSettings.churchName === 'string' && rawSettings.churchName.trim()
            ? rawSettings.churchName.trim()
            : 'Iglesia Cristiana · Administración Congregacional';
        const churchCity =
          typeof rawSettings.city === 'string' ? rawSettings.city.trim() : '';
        const logoUrl = sanitizeHttpsUrl(rawSettings.logoUrl);
        const defaultCurrencyCode =
          typeof rawSettings.currencyCode === 'string' && rawSettings.currencyCode.trim()
            ? rawSettings.currencyCode.trim().toUpperCase()
            : APP_CURRENCY;

        const publishedLeaders = (leaderRes.data ?? [])
          .filter((l) => l.status !== 'ARCHIVED')
          .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
        const mainPastor =
          publishedLeaders.find((l) => l.category === 'PASTOR_PRINCIPAL') ??
          publishedLeaders[0] ??
          null;

        setChurchInfo({
          churchName,
          churchCity,
          logoUrl,
          defaultCurrencyCode,
          pastorLeaderName: mainPastor?.fullName ?? '',
          pastorLeaderRoleTitle: mainPastor?.roleTitle || 'Pastor / Líder',
        });

        const boardsMap: Record<string, BoardTermSummary> = {};
        for (const term of boardRes.data ?? []) {
          if (term.status !== 'ACTIVE') continue;
          const slug = normalizeDepartmentSlug(term.ministrySlug);
          if (!slug) continue;
          let members: BoardMemberEntry[] = [];
          try {
            const parsed: unknown = JSON.parse(term.membersJson);
            if (Array.isArray(parsed)) members = parsed as BoardMemberEntry[];
          } catch {
            members = [];
          }
          boardsMap[slug] = { ministrySlug: slug, status: term.status, members };
        }
        setActiveBoardsBySlug(boardsMap);

        const list: MinistryOption[] = (minRes.data ?? [])
          .filter((m) => Boolean(m.slug && m.name) && m.status !== 'ARCHIVED')
          .map((m) => ({
            id: String(m.id),
            slug: normalizeDepartmentSlug(m.slug),
            name: String(m.name),
          }));

        setDepartments(list);

        if (actor.baseRole === 'AUD' || actor.baseRole === 'MIEM') {
          setSelectedDeptSlug('');
          setActiveTab('PUBLISHED_L3');
          return;
        }

        const requestedClean = (requestedDeptParam ?? '').trim();
        const requestedMatch = requestedClean
          ? list.find(
              (d) =>
                d.id === requestedClean ||
                d.slug === normalizeDepartmentSlug(requestedClean)
            )
          : undefined;

        if (
          requestedMatch &&
          DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, {
            departmentId: requestedMatch.id,
            departmentSlug: requestedMatch.slug,
          })
        ) {
          setSelectedDeptSlug(requestedMatch.slug);
          setActiveTab('CONTAINER');
          return;
        }

        if (actor.departmentId) {
          const actorDeptClean = actor.departmentId.trim();
          const ownMatch = list.find(
            (d) =>
              d.id === actorDeptClean || d.slug === normalizeDepartmentSlug(actorDeptClean)
          );
          if (
            ownMatch &&
            DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, {
              departmentId: ownMatch.id,
              departmentSlug: ownMatch.slug,
            })
          ) {
            setSelectedDeptSlug(ownMatch.slug);
            setActiveTab('CONTAINER');
            return;
          }
        }

        if ((actor.baseRole === 'SA' || actor.baseRole === 'ADM') && list.length > 0) {
          setSelectedDeptSlug(list[0].slug);
          setActiveTab('CONTAINER');
          return;
        }

        setActiveTab('PUBLISHED_L3');
      } catch {
        setActiveTab('PUBLISHED_L3');
      }
    };

    void loadInstitutionalData();
    return () => {
      active = false;
    };
  }, [actor, requestedDeptParam]);

  const selectedDeptObj = useMemo(
    () => departments.find((d) => d.slug === selectedDeptSlug) ?? null,
    [departments, selectedDeptSlug]
  );

  const selectedDeptRef = useMemo(
    () => ({
      departmentId: selectedDeptObj?.id ?? null,
      departmentSlug: selectedDeptSlug,
    }),
    [selectedDeptObj, selectedDeptSlug]
  );

  const canAccessSelectedContainer = useMemo(() => {
    if (!actor || !selectedDeptSlug) return false;
    return DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, selectedDeptRef);
  }, [actor, selectedDeptSlug, selectedDeptRef]);

  const loadActivitiesData = useCallback(
    async (isCancelled?: () => boolean) => {
      if (!actor) return;
      setLoading(true);
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });

        const pubPromise = client.queries.activityGovernanceQuery({
          action: 'LIST_PUBLISHED_L3',
          paramsJson: JSON.stringify({}),
        });

        const contPromise =
          selectedDeptSlug &&
          DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, selectedDeptRef)
            ? client.queries.activityGovernanceQuery({
                action: 'LIST_CONTAINER_ACTIVITIES',
                paramsJson: JSON.stringify({
                  departmentId: selectedDeptObj?.id ?? undefined,
                  departmentSlug: selectedDeptSlug,
                }),
              })
            : Promise.resolve(null);

        const [pubRes, contRes] = await Promise.all([pubPromise, contPromise]);
        if (isCancelled?.()) return;

        if (pubRes.data?.ok && pubRes.data.dataJson) {
          const parsedPub = JSON.parse(pubRes.data.dataJson) as {
            items?: ActivityReportRecord[];
          };
          setPublishedReports(Array.isArray(parsedPub.items) ? parsedPub.items : []);
        }

        if (contRes?.data?.ok && contRes.data.dataJson) {
          const parsedCont = JSON.parse(contRes.data.dataJson) as {
            items?: ActivityReportRecord[];
          };
          const items = Array.isArray(parsedCont.items) ? parsedCont.items : [];
          setContainerReports(items);
          setSelectedReportId((prev) =>
            prev && items.some((x) => x.id === prev) ? prev : (items[0]?.id ?? null)
          );
        } else {
          setContainerReports([]);
          setSelectedReportId(null);
        }
      } catch (err) {
        if (isCancelled?.()) return;
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Error al cargar informes de actividades.',
        });
      } finally {
        if (!isCancelled?.()) {
          setLoading(false);
        }
      }
    },
    [actor, selectedDeptSlug, selectedDeptObj, selectedDeptRef]
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadActivitiesData(() => cancelled);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadActivitiesData]);

  // Cargar consolidado global con filtros activos
  const loadGlobalAnalytics = useCallback(
    async (isCancelled?: () => boolean) => {
      if (!actor) return;
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const res = await client.queries.activityGovernanceQuery({
          action: 'GET_GLOBAL_ANALYTICS',
          paramsJson: JSON.stringify({
            year: analyticsYear || undefined,
            month: analyticsMonth || undefined,
            activityType: analyticsType || undefined,
            search: analyticsSearch.trim() || undefined,
            departmentSlugs:
              analyticsSelectedDepts.length > 0 ? analyticsSelectedDepts : undefined,
          }),
        });
        if (isCancelled?.()) return;
        if (res.data?.ok && res.data.dataJson) {
          const parsed = JSON.parse(res.data.dataJson) as ActivityGlobalAnalyticsResponse;
          setAnalyticsData(parsed);
        }
      } catch {
        if (!isCancelled?.()) {
          setAnalyticsData(null);
        }
      }
    },
    [actor, analyticsYear, analyticsMonth, analyticsType, analyticsSearch, analyticsSelectedDepts]
  );

  useEffect(() => {
    if (activeTab !== 'ANALYTICS') return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadGlobalAnalytics(() => cancelled);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, loadGlobalAnalytics]);

  const visibleContainerReports = useMemo(() => {
    return containerReports.filter((rep) => {
      const sec = parseActivitySectionsSafe(rep.sectionsJson, churchInfo.defaultCurrencyCode);
      const isArchived = Boolean(sec.archivedDraft) && rep.governanceLevel === 'DRAFT';
      return showArchivedDrafts ? isArchived : !isArchived;
    });
  }, [containerReports, showArchivedDrafts, churchInfo.defaultCurrencyCode]);

  const selectedReport = useMemo(() => {
    return containerReports.find((r) => r.id === selectedReportId) ?? null;
  }, [containerReports, selectedReportId]);

  // Cargar sugerencias del informe seleccionado
  useEffect(() => {
    if (!selectedReport || !selectedDeptSlug) return;
    let active = true;
    const targetId = selectedReport.id;
    const targetGroupId = selectedReport.reportGroupId;

    const loadSuggestions = async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const res = await client.queries.activityGovernanceQuery({
          action: 'LIST_SUGGESTIONS_AND_AUDIT',
          paramsJson: JSON.stringify({
            departmentId: selectedDeptObj?.id ?? undefined,
            departmentSlug: selectedDeptSlug,
            reportId: targetId,
            reportGroupId: targetGroupId,
          }),
        });
        if (!active) return;
        if (res.data?.ok && res.data.dataJson) {
          const parsed = JSON.parse(res.data.dataJson) as {
            suggestions?: DraftSuggestionItem[];
          };
          setSuggestionsState({
            reportId: targetId,
            items: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
          });
        }
      } catch {
        if (active) setSuggestionsState({ reportId: targetId, items: [] });
      }
    };

    void loadSuggestions();
    return () => {
      active = false;
    };
  }, [selectedReport, selectedDeptSlug, selectedDeptObj]);

  const suggestions = useMemo(() => {
    if (!selectedReport || suggestionsState.reportId !== selectedReport.id) return [];
    return suggestionsState.items;
  }, [selectedReport, suggestionsState]);

  const buildInstitutionalSnapshotForDept = useCallback(
    (deptSlug: string, deptName: string): ActivityInstitutionalSnapshot => {
      const board = activeBoardsBySlug[normalizeDepartmentSlug(deptSlug)];
      const members = board?.members ?? [];

      const coordinator =
        pickBoardMemberByKeywords(members, [
          'coordinador',
          'presidente',
          'director',
          'líder',
          'lider',
        ]) ??
        members[0] ??
        null;
      const secretaryTreasurer =
        pickBoardMemberByKeywords(members, ['secretari', 'tesorer']) ??
        members.find((m) => m.userId !== coordinator?.userId) ??
        null;

      return {
        capturedAt: new Date().toISOString(),
        churchName: churchInfo.churchName,
        churchCity: churchInfo.churchCity,
        logoUrl: churchInfo.logoUrl,
        departmentName: deptName,
        coordinatorName: coordinator?.fullName ?? '',
        coordinatorRoleTitle: coordinator?.positionTitle || 'Coordinador(a) / Presidente',
        secretaryTreasurerName: secretaryTreasurer?.fullName ?? '',
        secretaryTreasurerRoleTitle:
          secretaryTreasurer?.positionTitle || 'Secretario(a) / Tesorero(a)',
        pastorLeaderName: churchInfo.pastorLeaderName,
        pastorLeaderRoleTitle: churchInfo.pastorLeaderRoleTitle,
      };
    },
    [activeBoardsBySlug, churchInfo]
  );

  const selectedDeptName = selectedDeptObj?.name || selectedDeptSlug;

  const liveSnapshot = useMemo(
    () => buildInstitutionalSnapshotForDept(selectedDeptSlug, selectedDeptName),
    [buildInstitutionalSnapshotForDept, selectedDeptSlug, selectedDeptName]
  );

  const missingSignatories = useMemo(() => {
    const missing: string[] = [];
    if (!liveSnapshot.coordinatorName) missing.push('Coordinador(a) / Presidente');
    if (!liveSnapshot.secretaryTreasurerName) missing.push('Secretario(a) / Tesorero(a)');
    if (!liveSnapshot.pastorLeaderName) missing.push('Pastor / Líder');
    return missing;
  }, [liveSnapshot]);

  const activeTarget = useMemo(() => {
    if (!selectedReport) return undefined;
    return {
      departmentId: selectedReport.departmentId ?? selectedDeptObj?.id ?? null,
      departmentSlug: selectedReport.departmentSlug,
      governanceLevel: selectedReport.governanceLevel,
      revisionRequestStatus: selectedReport.revisionRequestStatus,
      isLatestInGroup: selectedReport.isLatestInGroup,
    };
  }, [selectedReport, selectedDeptObj]);

  const canCreateNewActivity = Boolean(
    actor &&
      selectedDeptSlug &&
      DepartmentalGovernancePolicy.canEditDraft(actor, selectedDeptRef, 'ACTIVITY')
  );
  const canEditSelected = Boolean(
    actor &&
      selectedDeptSlug &&
      activeTarget &&
      DepartmentalGovernancePolicy.canEditDraft(actor, selectedDeptRef, 'ACTIVITY', activeTarget)
  );
  const canSendToReview = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canSendToReview(actor, activeTarget, 'ACTIVITY')
  );
  const canComment = Boolean(
    actor && activeTarget && DepartmentalGovernancePolicy.canCommentOrSuggest(actor, activeTarget)
  );
  const canReturnToDraft = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canReturnToDraft(actor, activeTarget, 'ACTIVITY')
  );
  const canValidate = Boolean(
    actor && activeTarget && DepartmentalGovernancePolicy.canValidateReport(actor, activeTarget)
  );
  const canRequestRevision = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canRequestRevision(actor, activeTarget, 'ACTIVITY')
  );
  const canResolveRevision = Boolean(
    actor && activeTarget && DepartmentalGovernancePolicy.canResolveRevision(actor, activeTarget)
  );
  const canPublishOrHide = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canPublishOrHideLevel3(actor, activeTarget)
  );
  const canSeeVersionHistory = Boolean(
    actor &&
      selectedDeptSlug &&
      DepartmentalGovernancePolicy.canViewPreviousVersions(actor, selectedDeptRef)
  );

  const runActivityMutation = async (action: string, payload: Record<string, unknown>) => {
    if (busyAction) return null;
    setBusyAction(true);
    setFeedback(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const res = await client.mutations.activityGovernanceMutation({
        action,
        payloadJson: JSON.stringify(payload),
      });
      if (!res.data?.ok) {
        throw new Error(res.data?.message || 'La operación de actividades no pudo completarse.');
      }
      setFeedback({ type: 'ok', text: res.data.message || 'Operación ejecutada.' });
      await loadActivitiesData();
      return res.data.dataJson ? (JSON.parse(res.data.dataJson) as Record<string, unknown>) : null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error inesperado.';
      setFeedback({ type: 'err', text: msg });
      throw err;
    } finally {
      setBusyAction(false);
    }
  };

  const openNewReportForm = () => {
    if (!actor) return;
    const board = activeBoardsBySlug[normalizeDepartmentSlug(selectedDeptSlug)];
    const ownBoardEntry = board?.members.find((m) => m.userId === actor.userId);
    const empty = createEmptyActivitySections(
      churchInfo.defaultCurrencyCode,
      actor.fullName,
      ownBoardEntry?.positionTitle || actor.baseRole
    );
    setEditingReportId(null);
    setFormSections(empty);
    setActiveSectionStep(1);
    setIsEditingForm(true);
    setFeedback(null);
  };

  const openEditReportForm = (rep: ActivityReportRecord) => {
    const parsed = parseActivitySectionsSafe(rep.sectionsJson, churchInfo.defaultCurrencyCode);
    setEditingReportId(rep.id);
    setFormSections(parsed);
    setActiveSectionStep(1);
    setIsEditingForm(true);
    setFeedback(null);
  };

  const handleSaveDraftForm = async (alsoSendToReview: boolean) => {
    if (!selectedDeptSlug) return;
    const s1 = formSections.section1;
    if (!s1.activityName.trim() || !s1.activityDate.trim()) {
      setFeedback({
        type: 'err',
        text: 'Sección 01: Complete al menos el nombre de la actividad y la fecha real del evento.',
      });
      setActiveSectionStep(1);
      return;
    }

    const s4 = formSections.section4;
    if (
      s4.retainedVisitorsCount > s4.newVisitorsCount ||
      s4.retainedConvertsCount > s4.newConvertsCount ||
      s4.retainedReconciliationsCount > s4.reconciliationsCount
    ) {
      setFeedback({
        type: 'err',
        text: 'Sección 04: Las personas que siguen asistiendo no pueden superar el número registrado en el evento.',
      });
      setActiveSectionStep(4);
      return;
    }

    if (alsoSendToReview) {
      if (!s1.activityType.trim() || !s1.responsibleName.trim() || !s1.location.trim()) {
        setFeedback({
          type: 'err',
          text: 'Sección 01: Complete tipo de actividad, responsable y lugar antes de enviar.',
        });
        setActiveSectionStep(1);
        return;
      }
      if (!formSections.section2.generalObjectiveAndPurpose.trim()) {
        setFeedback({
          type: 'err',
          text: 'Sección 02: El objetivo general y propósito espiritual es obligatorio.',
        });
        setActiveSectionStep(2);
        return;
      }
      if (!formSections.section3.executionSummary.trim()) {
        setFeedback({
          type: 'err',
          text: 'Sección 03: El resumen del desarrollo ejecutado es obligatorio.',
        });
        setActiveSectionStep(3);
        return;
      }
      if (!formSections.section5.mainAchievements.trim()) {
        setFeedback({
          type: 'err',
          text: 'Sección 05: Registre los principales logros y frutos antes de enviar.',
        });
        setActiveSectionStep(5);
        return;
      }
      if (!formSections.section9.truthfulnessDeclaration) {
        setFeedback({
          type: 'err',
          text: 'Sección 09: Debe marcar la Declaración de Veracidad antes de enviar a revisión.',
        });
        setActiveSectionStep(9);
        return;
      }
    }

    const saved = await runActivityMutation('SAVE_ACTIVITY_DRAFT', {
      reportId: editingReportId ?? undefined,
      departmentId: selectedDeptObj?.id ?? selectedDeptSlug,
      departmentSlug: selectedDeptSlug,
      departmentName: selectedDeptName,
      sections: formSections,
    });

    const targetId =
      typeof saved?.reportId === 'string' ? saved.reportId : (editingReportId ?? '');

    if (alsoSendToReview && targetId) {
      await runActivityMutation('SEND_TO_REVIEW', { reportId: targetId });
    }

    if (targetId) {
      setSelectedReportId(targetId);
    }
    setIsEditingForm(false);
  };

  const formAgeSum =
    formSections.section4.adultsCount +
    formSections.section4.youthCount +
    formSections.section4.teensCount +
    formSections.section4.childrenCount;

  const formNetBalance =
    Math.round(
      (formSections.section6.incomeContributions +
        formSections.section6.donationsReceived -
        formSections.section6.executedExpense) *
        100
    ) / 100;

  const requiredCompletionCount = useMemo(() => {
    let count = 0;
    const s1 = formSections.section1;
    if (
      s1.activityName.trim() &&
      s1.activityType.trim() &&
      s1.activityDate.trim() &&
      s1.responsibleName.trim() &&
      s1.location.trim()
    ) {
      count += 1;
    }
    if (formSections.section2.generalObjectiveAndPurpose.trim()) count += 1;
    if (formSections.section3.executionSummary.trim()) count += 1;
    if (formSections.section4.totalAttendance >= 0 && s1.activityName.trim()) count += 1;
    if (formSections.section5.mainAchievements.trim()) count += 1;
    if (formSections.section9.truthfulnessDeclaration) count += 1;
    return count;
  }, [formSections]);

  if (!actor) return null;

  const canSelectAnyDepartment = actor.baseRole === 'SA' || actor.baseRole === 'ADM';
  const currencyMeta = getCurrencyMeta(
    formSections.section6.currencyCode || churchInfo.defaultCurrencyCode
  );

  const reportForPrint = previewModalReport?.report ?? selectedReport;
  const printIsLevel3 =
    previewModalReport?.isLevel3 ??
    (activeTab === 'PUBLISHED_L3' || selectedReport?.governanceLevel === 'PUBLISHED');

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* ===================================================================== */}
      {/* CABECERA PRINCIPAL Y SELECTOR DE VISTAS                               */}
      {/* ===================================================================== */}
      <div className="no-print editorial-card-static rounded-3xl p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-accent">
              Módulo 4 · Informes de Actividades y Seguimiento (9 Secciones · ✦ ACT)
            </p>
            <h1 className="mt-1 text-2xl font-bold text-crema">
              Informes de Actividades y Crecimiento
            </h1>
            <p className="mt-1 text-xs text-warm">
              Registro editorial en 9 secciones, validación inmutable con sello SHA-256, impresión
              oficial Carta y consolidado global de asistencia y retención.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canAccessSelectedContainer && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('CONTAINER');
                  setIsEditingForm(false);
                }}
                className={`rounded-2xl px-4 py-2 text-xs font-semibold transition ${
                  activeTab === 'CONTAINER'
                    ? 'bg-accent text-stone-950'
                    : 'border border-stone-700 text-warm hover:bg-stone-800'
                }`}
              >
                Gestión del Departamento
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('PUBLISHED_L3');
                setIsEditingForm(false);
              }}
              className={`rounded-2xl px-4 py-2 text-xs font-semibold transition ${
                activeTab === 'PUBLISHED_L3'
                  ? 'bg-accent text-stone-950'
                  : 'border border-stone-700 text-warm hover:bg-stone-800'
              }`}
            >
              Informes Publicados (Nivel 3)
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('ANALYTICS');
                setIsEditingForm(false);
              }}
              className={`rounded-2xl px-4 py-2 text-xs font-semibold transition ${
                activeTab === 'ANALYTICS'
                  ? 'bg-accent text-stone-950'
                  : 'border border-stone-700 text-warm hover:bg-stone-800'
              }`}
            >
              Consolidado Global e Impacto
            </button>
          </div>
        </div>

        {activeTab === 'CONTAINER' && canAccessSelectedContainer && (
          <div className="mt-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-t border-stone-800 pt-4">
            <div className="w-full sm:max-w-md">
              <label className="block text-[11px] font-medium text-stone-400 mb-1">
                Departamento / Ministerio
              </label>
              {canSelectAnyDepartment ? (
                <select
                  value={selectedDeptSlug}
                  onChange={(e) => {
                    setSelectedDeptSlug(e.target.value);
                    setIsEditingForm(false);
                  }}
                  className="admin-input w-full text-xs"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.slug}>
                      {d.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="admin-input flex items-center justify-between text-xs text-crema">
                  <span>{selectedDeptName}</span>
                  <span className="text-[10px] text-amber-300">Contenedor asignado</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canCreateNewActivity && (
                <button
                  type="button"
                  onClick={() => setShowArchivedDrafts((v) => !v)}
                  className={`rounded-xl border px-3 py-2 text-xs transition ${
                    showArchivedDrafts
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                      : 'border-stone-700 text-warm hover:bg-stone-800'
                  }`}
                >
                  {showArchivedDrafts ? 'Viendo borradores archivados' : 'Ver borradores archivados'}
                </button>
              )}

              {canCreateNewActivity && !isEditingForm && (
                <button
                  type="button"
                  onClick={openNewReportForm}
                  disabled={busyAction}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                >
                  + Nuevo Informe de Actividad
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`no-print rounded-2xl border px-4 py-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* ===================================================================== */}
      {/* VISTA 1: GESTIÓN DEL DEPARTAMENTO (FORMULARIO 9 SECCIONES + DETALLE)  */}
      {/* ===================================================================== */}
      {activeTab === 'CONTAINER' && canAccessSelectedContainer && (
        <div className="no-print space-y-6">
          {isEditingForm ? (
            <div className="editorial-card-static rounded-3xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-800 pb-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                    {editingReportId ? 'Editando Borrador' : 'Nuevo Informe'} · {selectedDeptName}
                  </p>
                  <h2 className="text-lg font-bold text-crema">
                    Formulario Institucional de Actividad (9 Secciones)
                  </h2>
                  <p className="text-xs text-warm mt-0.5">
                    Secciones obligatorias completadas:{' '}
                    <strong>{requiredCompletionCount} / 6</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditingForm(false)}
                  className="rounded-xl border border-stone-700 px-3.5 py-2 text-xs text-warm hover:bg-stone-800"
                >
                  Cancelar y volver
                </button>
              </div>

              {/* Stepper de 9 secciones */}
              <div className="flex flex-wrap gap-1.5">
                {SECTION_STEPS.map((step) => (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveSectionStep(step.id)}
                    className={`rounded-xl px-3 py-1.5 text-[11px] font-medium transition border ${
                      activeSectionStep === step.id
                        ? 'bg-accent text-stone-950 border-accent font-semibold'
                        : 'border-stone-700 text-warm hover:bg-stone-800'
                    }`}
                  >
                    {step.label}
                    {step.required ? ' *' : ''}
                  </button>
                ))}
              </div>

              {/* SECCIÓN 01: IDENTIFICACIÓN */}
              {activeSectionStep === 1 && (
                <div className="space-y-4 text-xs">
                  <h3 className="text-base font-bold text-crema">
                    01. Identificación de la actividad
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-stone-400 mb-1">
                        Nombre de la actividad *
                      </label>
                      <input
                        type="text"
                        maxLength={200}
                        value={formSections.section1.activityName}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section1: { ...prev.section1, activityName: e.target.value },
                          }))
                        }
                        placeholder="Ej. Campaña Evangelística de Verano"
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Tipo de actividad *</label>
                      <select
                        value={formSections.section1.activityType}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section1: { ...prev.section1, activityType: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      >
                        <option value="">Seleccione un tipo...</option>
                        {ACTIVITY_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">
                        Fecha real de realización *
                      </label>
                      <input
                        type="date"
                        value={formSections.section1.activityDate}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section1: { ...prev.section1, activityDate: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Responsable *</label>
                      <input
                        type="text"
                        maxLength={160}
                        value={formSections.section1.responsibleName}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section1: { ...prev.section1, responsibleName: e.target.value },
                          }))
                        }
                        placeholder="Nombre del responsable de la actividad"
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Lugar de realización *</label>
                      <input
                        type="text"
                        maxLength={200}
                        value={formSections.section1.location}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section1: { ...prev.section1, location: e.target.value },
                          }))
                        }
                        placeholder="Templo central, cancha comunal, casa hogar..."
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Municipio / Comunidad</label>
                      <input
                        type="text"
                        maxLength={160}
                        value={formSections.section1.municipality}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section1: { ...prev.section1, municipality: e.target.value },
                          }))
                        }
                        placeholder="Comunidad donde ocurrió el evento"
                        className="admin-input w-full"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SECCIÓN 02: PROPÓSITO ESPIRITUAL */}
              {activeSectionStep === 2 && (
                <div className="space-y-3 text-xs">
                  <h3 className="text-base font-bold text-crema">02. Propósito espiritual</h3>
                  <div>
                    <label className="block text-stone-400 mb-1">
                      Objetivo general y propósito espiritual *
                    </label>
                    <textarea
                      rows={5}
                      maxLength={3000}
                      value={formSections.section2.generalObjectiveAndPurpose}
                      onChange={(e) =>
                        setFormSections((prev) => ({
                          ...prev,
                          section2: { generalObjectiveAndPurpose: e.target.value },
                        }))
                      }
                      placeholder="Describa el propósito espiritual y el objetivo principal buscado con esta actividad..."
                      className="admin-input w-full"
                    />
                  </div>
                </div>
              )}

              {/* SECCIÓN 03: DESARROLLO DE LA ACTIVIDAD */}
              {activeSectionStep === 3 && (
                <div className="space-y-4 text-xs">
                  <h3 className="text-base font-bold text-crema">
                    03. Desarrollo de la actividad
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-stone-400 mb-1">Predicador / Expositor</label>
                      <input
                        type="text"
                        maxLength={160}
                        value={formSections.section3.preacherOrSpeaker}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section3: { ...prev.section3, preacherOrSpeaker: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Lema o tema</label>
                      <input
                        type="text"
                        maxLength={200}
                        value={formSections.section3.themeOrMotto}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section3: { ...prev.section3, themeOrMotto: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Referencia bíblica</label>
                      <input
                        type="text"
                        maxLength={160}
                        value={formSections.section3.biblicalReference}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section3: { ...prev.section3, biblicalReference: e.target.value },
                          }))
                        }
                        placeholder="Ej. Mateo 28:19-20"
                        className="admin-input w-full"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-stone-400 mb-1">
                      Resumen del desarrollo ejecutado *
                    </label>
                    <textarea
                      rows={5}
                      maxLength={4000}
                      value={formSections.section3.executionSummary}
                      onChange={(e) =>
                        setFormSections((prev) => ({
                          ...prev,
                          section3: { ...prev.section3, executionSummary: e.target.value },
                        }))
                      }
                      placeholder="Resuma el desarrollo, dinámica y momentos clave de la actividad..."
                      className="admin-input w-full"
                    />
                  </div>
                </div>
              )}

              {/* SECCIÓN 04: ASISTENCIA, IMPACTO Y PERMANENCIA */}
              {activeSectionStep === 4 && (
                <div className="space-y-5 text-xs">
                  <h3 className="text-base font-bold text-crema">
                    04. Asistencia, Impacto y Permanencia Congregacional
                  </h3>

                  {/* Bloque A: Asistencia y composición aproximada */}
                  <div className="rounded-2xl border border-stone-800 bg-stone-900/50 p-4 space-y-3">
                    <p className="font-semibold text-oroclaro">
                      A. Asistencia y composición aproximada
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      <div>
                        <label className="block text-stone-300 font-semibold mb-1">
                          Asistencia total *
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={formSections.section4.totalAttendance}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section4: {
                                ...prev.section4,
                                totalAttendance: sanitizeIntInput(e.target.value),
                              },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-stone-400 mb-1">Adultos (aprox.)</label>
                        <input
                          type="number"
                          min="0"
                          value={formSections.section4.adultsCount}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section4: {
                                ...prev.section4,
                                adultsCount: sanitizeIntInput(e.target.value),
                              },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-stone-400 mb-1">Jóvenes (aprox.)</label>
                        <input
                          type="number"
                          min="0"
                          value={formSections.section4.youthCount}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section4: {
                                ...prev.section4,
                                youthCount: sanitizeIntInput(e.target.value),
                              },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-stone-400 mb-1">Adolescentes (aprox.)</label>
                        <input
                          type="number"
                          min="0"
                          value={formSections.section4.teensCount}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section4: {
                                ...prev.section4,
                                teensCount: sanitizeIntInput(e.target.value),
                              },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-stone-400 mb-1">Niños(as) (aprox.)</label>
                        <input
                          type="number"
                          min="0"
                          value={formSections.section4.childrenCount}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section4: {
                                ...prev.section4,
                                childrenCount: sanitizeIntInput(e.target.value),
                              },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                    </div>
                    <p
                      className={`text-[11px] ${
                        formAgeSum > formSections.section4.totalAttendance &&
                        formSections.section4.totalAttendance > 0
                          ? 'text-amber-300 font-medium'
                          : 'text-stone-400'
                      }`}
                    >
                      Desglose aproximado sumado: <strong>{formAgeSum}</strong> de{' '}
                      <strong>{formSections.section4.totalAttendance}</strong> asistentes totales.
                      {formAgeSum > formSections.section4.totalAttendance &&
                        formSections.section4.totalAttendance > 0 &&
                        ' (Aviso: el desglose supera la asistencia total indicada.)'}
                    </p>
                  </div>

                  {/* Bloque B: Matriz de Frutos y Permanencia a la fecha del informe */}
                  <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-3">
                    <div>
                      <p className="font-semibold text-emerald-300">
                        B. Frutos y Permanencia (a la fecha de este informe)
                      </p>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        Mide cuántas personas registradas en la actividad continúan congregándose
                        hasta hoy. <strong>Reconcilios:</strong> personas que fueron cristianas, se
                        apartaron y regresaron a la iglesia.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Visitas nuevas */}
                      <div className="rounded-xl border border-stone-800 bg-stone-950/60 p-3 space-y-2">
                        <p className="font-semibold text-crema">Visitas nuevas</p>
                        <div>
                          <label className="block text-[11px] text-stone-400 mb-1">
                            Total visitas en el evento
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={formSections.section4.newVisitorsCount}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section4: {
                                  ...prev.section4,
                                  newVisitorsCount: sanitizeIntInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-emerald-300 mb-1">
                            ¿Cuántas siguen asistiendo hoy?
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={formSections.section4.newVisitorsCount}
                            value={formSections.section4.retainedVisitorsCount}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section4: {
                                  ...prev.section4,
                                  retainedVisitorsCount: sanitizeIntInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <p className="text-[11px] text-stone-400">
                          Permanencia:{' '}
                          <strong className="text-emerald-300">
                            {computeRetentionRate(
                              formSections.section4.retainedVisitorsCount,
                              formSections.section4.newVisitorsCount
                            )}
                            %
                          </strong>
                        </p>
                      </div>

                      {/* Nuevos aceptos */}
                      <div className="rounded-xl border border-stone-800 bg-stone-950/60 p-3 space-y-2">
                        <p className="font-semibold text-crema">Nuevos aceptos (frutos)</p>
                        <div>
                          <label className="block text-[11px] text-stone-400 mb-1">
                            Total nuevos aceptos en el evento
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={formSections.section4.newConvertsCount}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section4: {
                                  ...prev.section4,
                                  newConvertsCount: sanitizeIntInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-emerald-300 mb-1">
                            ¿Cuántos siguen asistiendo hoy?
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={formSections.section4.newConvertsCount}
                            value={formSections.section4.retainedConvertsCount}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section4: {
                                  ...prev.section4,
                                  retainedConvertsCount: sanitizeIntInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <p className="text-[11px] text-stone-400">
                          Permanencia:{' '}
                          <strong className="text-emerald-300">
                            {computeRetentionRate(
                              formSections.section4.retainedConvertsCount,
                              formSections.section4.newConvertsCount
                            )}
                            %
                          </strong>
                        </p>
                      </div>

                      {/* Reconcilios */}
                      <div className="rounded-xl border border-stone-800 bg-stone-950/60 p-3 space-y-2">
                        <p className="font-semibold text-crema">Reconcilios</p>
                        <div>
                          <label className="block text-[11px] text-stone-400 mb-1">
                            Total reconcilios en el evento
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={formSections.section4.reconciliationsCount}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section4: {
                                  ...prev.section4,
                                  reconciliationsCount: sanitizeIntInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-emerald-300 mb-1">
                            ¿Cuántos siguen asistiendo hoy?
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={formSections.section4.reconciliationsCount}
                            value={formSections.section4.retainedReconciliationsCount}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section4: {
                                  ...prev.section4,
                                  retainedReconciliationsCount: sanitizeIntInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <p className="text-[11px] text-stone-400">
                          Permanencia:{' '}
                          <strong className="text-emerald-300">
                            {computeRetentionRate(
                              formSections.section4.retainedReconciliationsCount,
                              formSections.section4.reconciliationsCount
                            )}
                            %
                          </strong>
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Bloque C: Otros indicadores */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-stone-400 mb-1">Peticiones de oración</label>
                      <input
                        type="number"
                        min="0"
                        value={formSections.section4.prayerRequestsCount}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section4: {
                              ...prev.section4,
                              prayerRequestsCount: sanitizeIntInput(e.target.value),
                            },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Bautizados</label>
                      <input
                        type="number"
                        min="0"
                        value={formSections.section4.baptizedCount}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section4: {
                              ...prev.section4,
                              baptizedCount: sanitizeIntInput(e.target.value),
                            },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SECCIÓN 05: RESULTADOS Y LOGROS */}
              {activeSectionStep === 5 && (
                <div className="space-y-4 text-xs">
                  <h3 className="text-base font-bold text-crema">05. Resultados y logros</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-stone-400 mb-1">
                        Principales logros y frutos *
                      </label>
                      <textarea
                        rows={3}
                        maxLength={3000}
                        value={formSections.section5.mainAchievements}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section5: { ...prev.section5, mainAchievements: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">¿Se cumplió el objetivo?</label>
                      <select
                        value={formSections.section5.objectiveFulfilled}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section5: {
                              ...prev.section5,
                              objectiveFulfilled: e.target.value as ObjectiveFulfillmentOption,
                            },
                          }))
                        }
                        className="admin-input w-full"
                      >
                        <option value="">Seleccione...</option>
                        <option value="SI">Sí</option>
                        <option value="PARCIALMENTE">Parcialmente</option>
                        <option value="NO">No</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Impacto comunitario</label>
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={formSections.section5.communityImpact}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section5: { ...prev.section5, communityImpact: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Testimonios</label>
                      <textarea
                        rows={3}
                        maxLength={3000}
                        value={formSections.section5.testimonies}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section5: { ...prev.section5, testimonies: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">
                        Dificultades encontradas (uso interno)
                      </label>
                      <textarea
                        rows={3}
                        maxLength={2000}
                        value={formSections.section5.difficultiesFound}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section5: { ...prev.section5, difficultiesFound: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-stone-400 mb-1">
                        Recomendaciones y mejoras (uso interno)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={formSections.section5.recommendations}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section5: { ...prev.section5, recommendations: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SECCIÓN 06: RESUMEN ECONÓMICO (OPCIONAL · SOLO ADMINISTRATIVO) */}
              {activeSectionStep === 6 && (
                <div className="space-y-4 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-crema">
                        06. Resumen económico (Solo uso administrativo)
                      </h3>
                      <p className="text-[11px] text-stone-400">
                        Esta sección se oculta automáticamente al publicar el informe en Nivel 3.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 text-crema font-medium">
                      <input
                        type="checkbox"
                        checked={formSections.section6.hasBudget}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section6: { ...prev.section6, hasBudget: e.target.checked },
                          }))
                        }
                      />
                      ¿La actividad tuvo presupuesto o gastos?
                    </label>
                  </div>

                  {formSections.section6.hasBudget && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-stone-400 mb-1">
                            Presupuesto aprobado ({currencyMeta.symbol})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={formSections.section6.approvedBudget}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section6: {
                                  ...prev.section6,
                                  approvedBudget: sanitizeMoneyInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-stone-400 mb-1">
                            Ingresos / aportaciones ({currencyMeta.symbol})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={formSections.section6.incomeContributions}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section6: {
                                  ...prev.section6,
                                  incomeContributions: sanitizeMoneyInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-stone-400 mb-1">
                            Gasto ejecutado ({currencyMeta.symbol})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={formSections.section6.executedExpense}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section6: {
                                  ...prev.section6,
                                  executedExpense: sanitizeMoneyInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-stone-400 mb-1">
                            Donaciones recibidas ({currencyMeta.symbol})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={formSections.section6.donationsReceived}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section6: {
                                  ...prev.section6,
                                  donationsReceived: sanitizeMoneyInput(e.target.value),
                                },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                      </div>

                      <div className="rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-2.5 flex items-center justify-between">
                        <span className="text-stone-400">
                          Balance neto estimado (Ingresos + Donaciones - Gasto):
                        </span>
                        <strong
                          className={
                            formNetBalance >= 0 ? 'text-emerald-300' : 'text-rose-300'
                          }
                        >
                          {formatMoney(formNetBalance, currencyMeta.code)}
                        </strong>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-stone-400 mb-1">Detalle de gastos</label>
                          <textarea
                            rows={3}
                            maxLength={3000}
                            value={formSections.section6.expenseDetails}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section6: { ...prev.section6, expenseDetails: e.target.value },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-stone-400 mb-1">
                            Observaciones económicas
                          </label>
                          <textarea
                            rows={3}
                            maxLength={2000}
                            value={formSections.section6.economicNotes}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section6: { ...prev.section6, economicNotes: e.target.value },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SECCIÓN 07: EVIDENCIAS Y DOCUMENTACIÓN (PRIVADAS POR DEFECTO) */}
              {activeSectionStep === 7 && (
                <div className="space-y-4 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-crema">
                        07. Evidencias y documentación
                      </h3>
                      <p className="text-[11px] text-stone-400">
                        Archivos resguardados de forma privada (IMAGE / PDF). Respeta autorización
                        de imagen, especialmente cuando aparezcan menores.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 text-crema font-medium">
                      <input
                        type="checkbox"
                        checked={formSections.section7.hasEvidence}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section7: { ...prev.section7, hasEvidence: e.target.checked },
                          }))
                        }
                      />
                      ¿Se cuenta con evidencias?
                    </label>
                  </div>

                  {formSections.section7.hasEvidence && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <EntityFileField
                          label="Fotografía principal / evidencia gráfica"
                          helperText="Resguardo privado en FileReference (imagen o PDF)."
                          value={{ fileId: formSections.section7.photos[0]?.fileId ?? null }}
                          onChange={(sel) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section7: {
                                ...prev.section7,
                                photos: sel.fileId ? [{ fileId: sel.fileId }] : [],
                              },
                            }))
                          }
                          allowedCategories={['IMAGE', 'PDF']}
                          defaultUploadVisibility="PRIVATE"
                          allowExternalUrl={false}
                        />

                        <EntityFileField
                          label="Documento de respaldo / Acta"
                          helperText="Documento oficial privado del departamento."
                          value={{
                            fileId: formSections.section7.supportingDocuments[0]?.fileId ?? null,
                          }}
                          onChange={(sel) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section7: {
                                ...prev.section7,
                                supportingDocuments: sel.fileId ? [{ fileId: sel.fileId }] : [],
                              },
                            }))
                          }
                          allowedCategories={['IMAGE', 'PDF']}
                          defaultUploadVisibility="PRIVATE"
                          allowExternalUrl={false}
                        />

                        <EntityFileField
                          label="Lista de asistencia (siempre privada)"
                          helperText="Nunca se expone en Nivel 3 ni en el PDF público."
                          value={{
                            fileId: formSections.section7.attendanceListFile?.fileId ?? null,
                          }}
                          onChange={(sel) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section7: {
                                ...prev.section7,
                                attendanceListFile: sel.fileId ? { fileId: sel.fileId } : null,
                              },
                            }))
                          }
                          allowedCategories={['IMAGE', 'PDF']}
                          defaultUploadVisibility="PRIVATE"
                          allowExternalUrl={false}
                        />

                        <EntityFileField
                          label="Programa de la actividad"
                          helperText="Orden del culto, agenda o brochure en PDF o imagen."
                          value={{ fileId: formSections.section7.programFile?.fileId ?? null }}
                          onChange={(sel) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section7: {
                                ...prev.section7,
                                programFile: sel.fileId ? { fileId: sel.fileId } : null,
                              },
                            }))
                          }
                          allowedCategories={['IMAGE', 'PDF']}
                          defaultUploadVisibility="PRIVATE"
                          allowExternalUrl={false}
                        />
                      </div>

                      {/* Enlaces de video autorizados (SEC-06: solo https://) */}
                      <div className="rounded-2xl border border-stone-800 bg-stone-900/40 p-4 space-y-3">
                        <p className="font-semibold text-warm">
                          Enlaces de videos autorizados (solo URLs seguras https://)
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            maxLength={160}
                            value={newVideoTitle}
                            onChange={(e) => setNewVideoTitle(e.target.value)}
                            placeholder="Título del video"
                            className="admin-input"
                          />
                          <input
                            type="url"
                            maxLength={500}
                            value={newVideoUrl}
                            onChange={(e) => setNewVideoUrl(e.target.value)}
                            placeholder="https://..."
                            className="admin-input"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const safeUrl = sanitizeHttpsUrl(newVideoUrl);
                              if (!safeUrl) {
                                setFeedback({
                                  type: 'err',
                                  text: 'Ingrese una URL válida que comience con https://.',
                                });
                                return;
                              }
                              setFeedback(null);
                              setFormSections((prev) => ({
                                ...prev,
                                section7: {
                                  ...prev.section7,
                                  videoLinks: [
                                    ...prev.section7.videoLinks.slice(0, 9),
                                    {
                                      title: newVideoTitle.trim() || 'Video de la actividad',
                                      url: safeUrl,
                                    },
                                  ],
                                },
                              }));
                              setNewVideoTitle('');
                              setNewVideoUrl('');
                            }}
                            className="rounded-xl border border-stone-700 px-3 py-2 text-warm hover:bg-stone-800"
                          >
                            + Añadir enlace
                          </button>
                        </div>
                        {formSections.section7.videoLinks.length > 0 && (
                          <ul className="space-y-1.5">
                            {formSections.section7.videoLinks.map((v, idx) => (
                              <li
                                key={`${v.url}-${idx}`}
                                className="flex items-center justify-between gap-2 rounded-lg bg-stone-950/60 px-3 py-1.5"
                              >
                                <span className="truncate text-warm">
                                  {v.title} — <span className="text-stone-400">{v.url}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFormSections((prev) => ({
                                      ...prev,
                                      section7: {
                                        ...prev.section7,
                                        videoLinks: prev.section7.videoLinks.filter(
                                          (_, i) => i !== idx
                                        ),
                                      },
                                    }))
                                  }
                                  className="text-rose-300 hover:underline shrink-0"
                                >
                                  Quitar
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-stone-400 mb-1">
                            Responsable de evidencias
                          </label>
                          <input
                            type="text"
                            maxLength={160}
                            value={formSections.section7.evidenceResponsible}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section7: { ...prev.section7, evidenceResponsible: e.target.value },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-stone-400 mb-1">Fecha de evidencias</label>
                          <input
                            type="date"
                            value={formSections.section7.evidenceDate}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section7: { ...prev.section7, evidenceDate: e.target.value },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-stone-400 mb-1">
                            Descripción de las evidencias
                          </label>
                          <textarea
                            rows={2}
                            maxLength={2000}
                            value={formSections.section7.evidenceDescription}
                            onChange={(e) =>
                              setFormSections((prev) => ({
                                ...prev,
                                section7: { ...prev.section7, evidenceDescription: e.target.value },
                              }))
                            }
                            className="admin-input w-full"
                          />
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-warm">
                        <input
                          type="checkbox"
                          checked={formSections.section7.mediaUsageAuthorized}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section7: {
                                ...prev.section7,
                                mediaUsageAuthorized: e.target.checked,
                              },
                            }))
                          }
                        />
                        <span>
                          Confirmo autorización institucional para utilizar fotografías y videos
                          (respetando protección de menores)
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* SECCIÓN 08: SEGUIMIENTO PASTORAL (CONFIDENCIAL) */}
              {activeSectionStep === 8 && (
                <div className="space-y-4 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-crema">
                        08. Seguimiento pastoral (Confidencial · Interno)
                      </h3>
                      <p className="text-[11px] text-stone-400">
                        Estos datos nunca se muestran en la vista publicada de Nivel 3.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 text-crema font-medium">
                      <input
                        type="checkbox"
                        checked={formSections.section8.requiresPastoralFollowUp}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section8: {
                              ...prev.section8,
                              requiresPastoralFollowUp: e.target.checked,
                            },
                          }))
                        }
                      />
                      ¿Requiere seguimiento pastoral?
                    </label>
                  </div>

                  {formSections.section8.requiresPastoralFollowUp && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-stone-400 mb-1">Responsable</label>
                        <input
                          type="text"
                          maxLength={160}
                          value={formSections.section8.responsibleName}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section8: { ...prev.section8, responsibleName: e.target.value },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-stone-400 mb-1">Fecha prevista</label>
                        <input
                          type="date"
                          value={formSections.section8.plannedDate}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section8: { ...prev.section8, plannedDate: e.target.value },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-stone-400 mb-1">Acción de seguimiento</label>
                        <textarea
                          rows={3}
                          maxLength={2000}
                          value={formSections.section8.followUpAction}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section8: { ...prev.section8, followUpAction: e.target.value },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-stone-400 mb-1">
                          Recomendaciones pastorales
                        </label>
                        <textarea
                          rows={3}
                          maxLength={2000}
                          value={formSections.section8.pastoralRecommendations}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section8: {
                                ...prev.section8,
                                pastoralRecommendations: e.target.value,
                              },
                            }))
                          }
                          className="admin-input w-full"
                        />
                      </div>
                      <label className="sm:col-span-2 flex items-center gap-2 text-warm">
                        <input
                          type="checkbox"
                          checked={formSections.section8.completed}
                          onChange={(e) =>
                            setFormSections((prev) => ({
                              ...prev,
                              section8: { ...prev.section8, completed: e.target.checked },
                            }))
                          }
                        />
                        Seguimiento marcado como completado
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* SECCIÓN 09: DECLARACIÓN Y ENVÍO */}
              {activeSectionStep === 9 && (
                <div className="space-y-4 text-xs">
                  <h3 className="text-base font-bold text-crema">09. Declaración y envío</h3>

                  {missingSignatories.length > 0 && (
                    <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-amber-200">
                      <strong>Aviso para firmas del documento definitivo:</strong> No se encontró
                      asignación activa en la directiva/liderazgo para:{' '}
                      {missingSignatories.join(', ')}. Puede guardar el borrador y completar la
                      directiva en CMS antes de imprimir la versión final.
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-stone-400 mb-1">Presentado por</label>
                      <input
                        type="text"
                        readOnly
                        value={formSections.section9.submittedByName || actor.fullName}
                        className="admin-input w-full opacity-80"
                      />
                    </div>
                    <div>
                      <label className="block text-stone-400 mb-1">Cargo</label>
                      <input
                        type="text"
                        maxLength={160}
                        value={formSections.section9.submittedByRoleTitle}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section9: { ...prev.section9, submittedByRoleTitle: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-stone-400 mb-1">
                        Observaciones adicionales
                      </label>
                      <textarea
                        rows={3}
                        maxLength={2000}
                        value={formSections.section9.additionalObservations}
                        onChange={(e) =>
                          setFormSections((prev) => ({
                            ...prev,
                            section9: { ...prev.section9, additionalObservations: e.target.value },
                          }))
                        }
                        className="admin-input w-full"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 rounded-xl border border-stone-700 bg-stone-900/60 p-3.5 text-crema">
                    <input
                      type="checkbox"
                      checked={formSections.section9.truthfulnessDeclaration}
                      onChange={(e) =>
                        setFormSections((prev) => ({
                          ...prev,
                          section9: {
                            ...prev.section9,
                            truthfulnessDeclaration: e.target.checked,
                          },
                        }))
                      }
                      className="mt-0.5"
                    />
                    <span>
                      <strong>Declaración de veracidad *:</strong> Declaro que los datos de
                      asistencia, impacto, permanencia y desarrollo registrados en este informe son
                      verídicos y reflejan fielmente la actividad ejecutada por el departamento.
                    </span>
                  </label>
                </div>
              )}

              {/* Barra inferior de navegación y guardado */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={activeSectionStep <= 1}
                    onClick={() => setActiveSectionStep((s) => Math.max(1, s - 1))}
                    className="rounded-xl border border-stone-700 px-3.5 py-2 text-xs text-warm hover:bg-stone-800 disabled:opacity-40"
                  >
                    ← Anterior
                  </button>
                  <button
                    type="button"
                    disabled={activeSectionStep >= 9}
                    onClick={() => setActiveSectionStep((s) => Math.min(9, s + 1))}
                    className="rounded-xl border border-stone-700 px-3.5 py-2 text-xs text-warm hover:bg-stone-800 disabled:opacity-40"
                  >
                    Siguiente →
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleSaveDraftForm(false)}
                    className="rounded-xl border border-stone-700 px-4 py-2 text-xs font-semibold text-crema hover:bg-stone-800 disabled:opacity-50"
                  >
                    {busyAction ? 'Guardando...' : 'Guardar Borrador'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleSaveDraftForm(true)}
                    className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                  >
                    {busyAction ? 'Enviando...' : 'Guardar y Enviar a Revisión'}
                  </button>
                </div>
              </div>
            </div>
          ) : loading ? (
            <div className="editorial-card-static rounded-3xl p-10 text-center text-xs text-warm">
              Cargando informes de actividades del departamento...
            </div>
          ) : visibleContainerReports.length === 0 ? (
            <div className="editorial-card-static rounded-3xl p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-crema">
                {showArchivedDrafts
                  ? 'No hay borradores archivados en este departamento.'
                  : `Aún no hay informes de actividades registrados para ${selectedDeptName}.`}
              </p>
              {canCreateNewActivity && !showArchivedDrafts && (
                <button
                  type="button"
                  onClick={openNewReportForm}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90"
                >
                  + Crear primer informe de actividad
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Lista lateral de informes del departamento */}
              <aside className="lg:col-span-4 space-y-2.5">
                {visibleContainerReports.map((rep) => {
                  const isSel = rep.id === selectedReport?.id;
                  const sec = parseActivitySectionsSafe(
                    rep.sectionsJson,
                    churchInfo.defaultCurrencyCode
                  );
                  return (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => setSelectedReportId(rep.id)}
                      className={`w-full text-left rounded-2xl border p-4 transition space-y-1.5 ${
                        isSel
                          ? 'border-accent bg-accent-soft'
                          : 'border-stone-800 bg-stone-900/50 hover:bg-stone-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-accent">{rep.reportCode}</span>
                        <GovernanceLevelBadge level={rep.governanceLevel} />
                      </div>
                      <p className="text-sm font-bold text-crema line-clamp-1">
                        {rep.activityTitle}
                      </p>
                      <p className="text-[11px] text-stone-400">
                        {rep.activityDate} · {rep.activityType}
                      </p>
                      <div className="flex flex-wrap gap-2 text-[10px] text-warm pt-0.5">
                        <span>Asist.: {rep.totalAttendance}</span>
                        <span>· Visitas: {sec.section4.newVisitorsCount}</span>
                        <span>· Aceptos: {rep.newConvertsCount}</span>
                      </div>
                    </button>
                  );
                })}
              </aside>

              {/* Panel de detalle, KPIs, gobernanza y acciones del informe seleccionado */}
              {selectedReport && (
                <div className="lg:col-span-8 space-y-5">
                  {(() => {
                    const sec = parseActivitySectionsSafe(
                      selectedReport.sectionsJson,
                      churchInfo.defaultCurrencyCode
                    );
                    const isArchivedDraft =
                      Boolean(sec.archivedDraft) && selectedReport.governanceLevel === 'DRAFT';

                    return (
                      <>
                        <div className="editorial-card-static rounded-3xl p-6 space-y-4">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-accent">
                                  {selectedReport.reportCode}
                                </span>
                                <GovernanceLevelBadge level={selectedReport.governanceLevel} />
                                <RevisionStatusBadge
                                  status={selectedReport.revisionRequestStatus}
                                />
                                {isArchivedDraft && (
                                  <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">
                                    Borrador Archivado
                                  </span>
                                )}
                              </div>
                              <h2 className="text-xl font-bold text-crema">
                                {selectedReport.activityTitle}
                              </h2>
                              <p className="text-xs text-warm">
                                {selectedReport.activityType} · Evento: {selectedReport.activityDate}{' '}
                                · {sec.section1.location || 'Sin ubicación'}
                                {sec.section1.municipality ? `, ${sec.section1.municipality}` : ''}
                              </p>
                              <p className="text-[11px] text-stone-400">
                                Creado por {selectedReport.createdByName}
                                {selectedReport.validatedByName &&
                                  ` · Validado por ${selectedReport.validatedByName} (${selectedReport.validatedByRole}) el ${formatHondurasDateTime(selectedReport.validatedAt ?? '')}`}
                              </p>
                              {selectedReport.integrityHash && (
                                <p className="font-mono text-[10px] text-emerald-400/90 break-all">
                                  Sello SHA-256: {selectedReport.integrityHash}
                                </p>
                              )}
                              {canSeeVersionHistory && (
                                <button
                                  type="button"
                                  onClick={() => setHistoryModalOpen(true)}
                                  className="text-amber-400 text-[11px] hover:underline font-medium"
                                >
                                  Ver versiones anteriores...
                                </button>
                              )}
                            </div>

                            {/* Acciones de Gobernanza */}
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewModalReport({
                                    report: selectedReport,
                                    isLevel3: false,
                                  })
                                }
                                className="rounded-xl border border-stone-700 px-3 py-1.5 text-xs font-medium text-warm hover:bg-stone-800"
                              >
                                Vista Previa / PDF Carta
                              </button>

                              {canEditSelected && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditReportForm(selectedReport)}
                                    className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:opacity-90"
                                  >
                                    Editar Borrador
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() =>
                                      void runActivityMutation('SET_DRAFT_ARCHIVED', {
                                        reportId: selectedReport.id,
                                        archived: !isArchivedDraft,
                                      })
                                    }
                                    className="rounded-xl border border-stone-700 px-3 py-1.5 text-xs text-warm hover:bg-stone-800 disabled:opacity-40"
                                  >
                                    {isArchivedDraft ? 'Reactivar borrador' : 'Archivar borrador'}
                                  </button>
                                </>
                              )}

                              {canSendToReview && !isArchivedDraft && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runActivityMutation('SEND_TO_REVIEW', {
                                      reportId: selectedReport.id,
                                    })
                                  }
                                  className="rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                                >
                                  Enviar a revisión
                                </button>
                              )}

                              {canReturnToDraft && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runActivityMutation('RETURN_TO_DRAFT', {
                                      reportId: selectedReport.id,
                                    })
                                  }
                                  className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
                                >
                                  {actor.baseRole === 'OP'
                                    ? 'Retirar de revisión (volver a borrador)'
                                    : 'Devolver a borrador'}
                                </button>
                              )}

                              {canValidate && !isArchivedDraft && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() =>
                                      void runActivityMutation('VALIDATE_L2', {
                                        reportId: selectedReport.id,
                                        institutionalSnapshot: liveSnapshot,
                                      })
                                    }
                                    className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                                  >
                                    Validar (Nivel 2)
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() =>
                                      setStepUpDialog({
                                        open: true,
                                        mode: 'PUBLISH',
                                        directValidateAndPublish: true,
                                      })
                                    }
                                    className="rounded-xl bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-40"
                                  >
                                    Validar y Publicar
                                  </button>
                                </>
                              )}

                              {canPublishOrHide && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() =>
                                    setStepUpDialog({
                                      open: true,
                                      mode:
                                        selectedReport.governanceLevel === 'PUBLISHED'
                                          ? 'HIDE'
                                          : 'PUBLISH',
                                      directValidateAndPublish: false,
                                    })
                                  }
                                  className="rounded-xl border border-purple-400/40 bg-purple-500/15 px-3 py-1.5 text-xs font-semibold text-purple-200 hover:bg-purple-500/25 disabled:opacity-40"
                                >
                                  {selectedReport.governanceLevel === 'PUBLISHED'
                                    ? 'Quitar de vista pública'
                                    : 'Publicar (Nivel 3)'}
                                </button>
                              )}

                              {canRequestRevision && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => setRevisionModalMode('REQUEST')}
                                  className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                                >
                                  Solicitar revisión (nueva versión)
                                </button>
                              )}

                              {canResolveRevision && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => setRevisionModalMode('RESOLVE')}
                                  className="rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-40"
                                >
                                  Dictaminar revisión
                                </button>
                              )}
                            </div>
                          </div>

                          {/* KPIs de Asistencia y Permanencia del informe seleccionado */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                            <div className="rounded-2xl bg-stone-950/60 border border-stone-800 p-3">
                              <p className="text-[10px] text-stone-400">Asistencia Total</p>
                              <p className="text-lg font-bold text-crema">
                                {selectedReport.totalAttendance}
                              </p>
                              <p className="text-[10px] text-stone-400">
                                Ad: {sec.section4.adultsCount} · Jóv: {sec.section4.youthCount} ·
                                Niñ: {sec.section4.childrenCount}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-stone-950/60 border border-stone-800 p-3">
                              <p className="text-[10px] text-stone-400">Visitas Nuevas / Hoy</p>
                              <p className="text-lg font-bold text-sky-300">
                                {sec.section4.newVisitorsCount} /{' '}
                                {sec.section4.retainedVisitorsCount}
                              </p>
                              <p className="text-[10px] text-stone-400">
                                Permanencia:{' '}
                                {computeRetentionRate(
                                  sec.section4.retainedVisitorsCount,
                                  sec.section4.newVisitorsCount
                                )}
                                %
                              </p>
                            </div>
                            <div className="rounded-2xl bg-stone-950/60 border border-stone-800 p-3">
                              <p className="text-[10px] text-stone-400">Nuevos Aceptos / Hoy</p>
                              <p className="text-lg font-bold text-emerald-300">
                                {sec.section4.newConvertsCount} /{' '}
                                {sec.section4.retainedConvertsCount}
                              </p>
                              <p className="text-[10px] text-stone-400">
                                Permanencia:{' '}
                                {computeRetentionRate(
                                  sec.section4.retainedConvertsCount,
                                  sec.section4.newConvertsCount
                                )}
                                %
                              </p>
                            </div>
                            <div className="rounded-2xl bg-stone-950/60 border border-stone-800 p-3">
                              <p className="text-[10px] text-stone-400">Reconcilios / Hoy</p>
                              <p className="text-lg font-bold text-amber-300">
                                {sec.section4.reconciliationsCount} /{' '}
                                {sec.section4.retainedReconciliationsCount}
                              </p>
                              <p className="text-[10px] text-stone-400">
                                Permanencia:{' '}
                                {computeRetentionRate(
                                  sec.section4.retainedReconciliationsCount,
                                  sec.section4.reconciliationsCount
                                )}
                                %
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Sugerencias al borrador / revisión */}
                        {(selectedReport.governanceLevel === 'DRAFT' ||
                          selectedReport.governanceLevel === 'IN_REVIEW' ||
                          suggestions.length > 0) && (
                          <DraftSuggestionsPanel
                            suggestions={suggestions}
                            canAddSuggestion={canComment}
                            canResolveSuggestion={canEditSelected}
                            onAddSuggestion={async (comment) => {
                              await runActivityMutation('ADD_SUGGESTION', {
                                reportId: selectedReport.id,
                                comment,
                              });
                            }}
                            onResolveSuggestion={async (suggestionId) => {
                              await runActivityMutation('RESOLVE_SUGGESTION', { suggestionId });
                            }}
                          />
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* VISTA 2: INFORMES PUBLICADOS EN PORTAL INTERNO (NIVEL 3)              */}
      {/* ===================================================================== */}
      {activeTab === 'PUBLISHED_L3' && (
        <div className="no-print editorial-card-static rounded-3xl p-6 space-y-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-300">
              Nivel 3 · Portal Interno Congregacional (Validado e Inmutable)
            </p>
            <h2 className="mt-1 text-lg font-bold text-crema">
              Informes Oficiales de Actividades Publicados
            </h2>
            <p className="mt-1 text-xs text-warm">
              Presentación autorizada sin datos económicos internos, seguimiento pastoral ni listas
              nominativas.
            </p>
          </div>

          {publishedReports.length === 0 ? (
            <p className="py-10 text-center text-xs text-stone-400">
              Aún no hay informes de actividades publicados en Nivel 3.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {publishedReports.map((rep) => {
                const sec = parseActivitySectionsSafe(
                  rep.sectionsJson,
                  churchInfo.defaultCurrencyCode
                );
                return (
                  <article
                    key={rep.id}
                    className="rounded-2xl border border-stone-800 bg-stone-900/60 p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] text-accent">{rep.reportCode}</span>
                        <h3 className="text-base font-bold text-crema">{rep.activityTitle}</h3>
                        <p className="text-xs text-warm">
                          {rep.departmentName} · {rep.activityType} · {rep.activityDate}
                        </p>
                      </div>
                      <GovernanceLevelBadge level="PUBLISHED" />
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-xs">
                      <div className="rounded-xl bg-stone-950/60 p-2 text-center">
                        <span className="block text-[10px] text-stone-400">Asistencia</span>
                        <strong className="text-crema">{rep.totalAttendance}</strong>
                      </div>
                      <div className="rounded-xl bg-stone-950/60 p-2 text-center">
                        <span className="block text-[10px] text-stone-400">Visitas (Hoy)</span>
                        <strong className="text-sky-300">
                          {sec.section4.newVisitorsCount} ({sec.section4.retainedVisitorsCount})
                        </strong>
                      </div>
                      <div className="rounded-xl bg-stone-950/60 p-2 text-center">
                        <span className="block text-[10px] text-stone-400">Aceptos (Hoy)</span>
                        <strong className="text-emerald-300">
                          {sec.section4.newConvertsCount} ({sec.section4.retainedConvertsCount})
                        </strong>
                      </div>
                      <div className="rounded-xl bg-stone-950/60 p-2 text-center">
                        <span className="block text-[10px] text-stone-400">Reconc. (Hoy)</span>
                        <strong className="text-amber-300">
                          {sec.section4.reconciliationsCount} (
                          {sec.section4.retainedReconciliationsCount})
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1 text-[11px] text-stone-400">
                      <span>Validado por {rep.validatedByName || 'Líder / ADM'}</span>
                      <button
                        type="button"
                        onClick={() => setPreviewModalReport({ report: rep, isLevel3: true })}
                        className="rounded-xl border border-stone-700 px-3 py-1.5 text-xs font-medium text-crema hover:bg-stone-800"
                      >
                        Ver / Imprimir Oficial
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* VISTA 3: CONSOLIDADO GLOBAL E IMPACTO (FILTROS + TABLA RETENCIÓN)     */}
      {/* ===================================================================== */}
      {activeTab === 'ANALYTICS' && (
        <div className="no-print space-y-6">
          <div className="editorial-card-static rounded-3xl p-6 space-y-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                Inteligencia Congregacional · Datos de Informes Publicados
              </p>
              <h2 className="mt-1 text-lg font-bold text-crema">
                Consolidado Global de Asistencia, Frutos y Permanencia
              </h2>
              <p className="mt-1 text-xs text-warm">
                Filtra por año, mes, tipo de actividad, uno o varios departamentos o búsqueda
                específica para medir el crecimiento real de la iglesia.
              </p>
            </div>

            {/* Filtros */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-stone-400 mb-1">Año</label>
                <select
                  value={analyticsYear}
                  onChange={(e) => setAnalyticsYear(Number(e.target.value))}
                  className="admin-input w-full"
                >
                  <option value={0}>Todos los años</option>
                  {[nowYear - 2, nowYear - 1, nowYear, nowYear + 1].map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-stone-400 mb-1">Mes</label>
                <select
                  value={analyticsMonth}
                  onChange={(e) => setAnalyticsMonth(Number(e.target.value))}
                  className="admin-input w-full"
                >
                  <option value={0}>Todos los meses</option>
                  {MONTH_NAMES.map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-stone-400 mb-1">Tipo de actividad</label>
                <select
                  value={analyticsType}
                  onChange={(e) => setAnalyticsType(e.target.value)}
                  className="admin-input w-full"
                >
                  <option value="">Todos los tipos</option>
                  {ACTIVITY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-stone-400 mb-1">Actividad específica / código</label>
                <input
                  type="text"
                  maxLength={120}
                  value={analyticsSearch}
                  onChange={(e) => setAnalyticsSearch(e.target.value)}
                  placeholder="Buscar por nombre..."
                  className="admin-input w-full"
                />
              </div>
            </div>

            {/* Filtro multi-departamento por chips */}
            {departments.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] text-stone-400">
                  Departamentos incluidos (vacío = General / Todos):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAnalyticsSelectedDepts([])}
                    className={`rounded-full px-3 py-1 text-[11px] border transition ${
                      analyticsSelectedDepts.length === 0
                        ? 'bg-accent text-stone-950 border-accent font-semibold'
                        : 'border-stone-700 text-warm hover:bg-stone-800'
                    }`}
                  >
                    Todos (General)
                  </button>
                  {departments.map((d) => {
                    const selected = analyticsSelectedDepts.includes(d.slug);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() =>
                          setAnalyticsSelectedDepts((prev) =>
                            prev.includes(d.slug)
                              ? prev.filter((x) => x !== d.slug)
                              : [...prev, d.slug]
                          )
                        }
                        className={`rounded-full px-3 py-1 text-[11px] border transition ${
                          selected
                            ? 'bg-accent-soft text-accent border-accent font-semibold'
                            : 'border-stone-700 text-warm hover:bg-stone-800'
                        }`}
                      >
                        {d.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Tarjetas Resumen Global */}
          {analyticsData && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Asistencia Acumulada</p>
                  <p className="mt-1 text-2xl font-bold text-crema">
                    {analyticsData.totals.totalAttendance}
                  </p>
                  <p className="text-[10px] text-stone-400 mt-0.5">
                    En {analyticsData.totals.reportsCount} informe(s) publicado(s)
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Visitas Nuevas (Siguen Hoy)</p>
                  <p className="mt-1 text-2xl font-bold text-sky-300">
                    {analyticsData.totals.newVisitorsCount}{' '}
                    <span className="text-sm font-medium">
                      ({analyticsData.totals.retainedVisitorsCount})
                    </span>
                  </p>
                  <p className="text-[10px] text-sky-200 mt-0.5">
                    Permanencia: {analyticsData.totals.visitorRetentionRate}%
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Nuevos Aceptos (Siguen Hoy)</p>
                  <p className="mt-1 text-2xl font-bold text-emerald-300">
                    {analyticsData.totals.newConvertsCount}{' '}
                    <span className="text-sm font-medium">
                      ({analyticsData.totals.retainedConvertsCount})
                    </span>
                  </p>
                  <p className="text-[10px] text-emerald-200 mt-0.5">
                    Permanencia: {analyticsData.totals.convertRetentionRate}%
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Reconcilios (Siguen Hoy)</p>
                  <p className="mt-1 text-2xl font-bold text-amber-300">
                    {analyticsData.totals.reconciliationsCount}{' '}
                    <span className="text-sm font-medium">
                      ({analyticsData.totals.retainedReconciliationsCount})
                    </span>
                  </p>
                  <p className="text-[10px] text-amber-200 mt-0.5">
                    Permanencia: {analyticsData.totals.reconciliationRetentionRate}%
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Composición Aproximada</p>
                  <p className="mt-1 text-xs text-crema space-y-0.5">
                    <span className="block">Adultos: {analyticsData.totals.adultsCount}</span>
                    <span className="block">
                      Jóvenes / Adol.: {analyticsData.totals.youthCount} /{' '}
                      {analyticsData.totals.teensCount}
                    </span>
                    <span className="block">Niños(as): {analyticsData.totals.childrenCount}</span>
                  </p>
                </div>
              </div>

              {/* Tabla Global por Departamento */}
              <div className="editorial-card-static rounded-3xl p-6 space-y-4">
                <h3 className="text-sm font-semibold text-crema">
                  Tabla Consolidada por Departamento (Asistencia, Frutos y Permanencia)
                </h3>
                {analyticsData.byDepartment.length === 0 ? (
                  <p className="py-6 text-center text-xs text-stone-400">
                    No existen informes publicados que coincidan con los filtros seleccionados.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-800 text-[11px] text-stone-400">
                          <th className="pb-2.5 pr-3">Departamento</th>
                          <th className="pb-2.5 pr-3 text-right">Informes</th>
                          <th className="pb-2.5 pr-3 text-right">Asistencia</th>
                          <th className="pb-2.5 pr-3 text-right">Ad / Jóv / Niñ</th>
                          <th className="pb-2.5 pr-3 text-right">Visitas (Hoy · %)</th>
                          <th className="pb-2.5 pr-3 text-right">Aceptos (Hoy · %)</th>
                          <th className="pb-2.5 pr-3 text-right">Reconcilios (Hoy · %)</th>
                          <th className="pb-2.5 text-right">Bautizados</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/70">
                        {analyticsData.byDepartment.map((row) => (
                          <tr key={row.departmentSlug}>
                            <td className="py-3 pr-3 font-semibold text-crema">
                              {row.departmentName}
                            </td>
                            <td className="py-3 pr-3 text-right text-warm">{row.reportsCount}</td>
                            <td className="py-3 pr-3 text-right font-semibold text-crema">
                              {row.totalAttendance}
                            </td>
                            <td className="py-3 pr-3 text-right text-stone-400">
                              {row.adultsCount} / {row.youthCount} / {row.childrenCount}
                            </td>
                            <td className="py-3 pr-3 text-right text-sky-300">
                              {row.newVisitorsCount} ({row.retainedVisitorsCount} ·{' '}
                              {row.visitorRetentionRate}%)
                            </td>
                            <td className="py-3 pr-3 text-right text-emerald-300">
                              {row.newConvertsCount} ({row.retainedConvertsCount} ·{' '}
                              {row.convertRetentionRate}%)
                            </td>
                            <td className="py-3 pr-3 text-right text-amber-300">
                              {row.reconciliationsCount} ({row.retainedReconciliationsCount} ·{' '}
                              {row.reconciliationRetentionRate}%)
                            </td>
                            <td className="py-3 text-right font-semibold text-crema">
                              {row.baptizedCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL DE VISTA PREVIA OFICIAL CARTA (ANTES DE IMPRIMIR / GUARDAR PDF) */}
      {/* ===================================================================== */}
      {previewModalReport && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="editorial-card-static max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-3xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 pb-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                  Vista Previa Oficial · Tamaño Carta (8.5 × 11 in)
                </p>
                <p className="text-xs text-warm">{previewModalReport.report.reportCode}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90"
                >
                  Imprimir / Guardar PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModalReport(null)}
                  className="rounded-xl border border-stone-700 px-3.5 py-2 text-xs text-warm hover:bg-stone-800"
                >
                  Cerrar
                </button>
              </div>
            </div>

            <ActivityPrintSheet
              report={previewModalReport.report}
              liveSnapshot={buildInstitutionalSnapshotForDept(
                previewModalReport.report.departmentSlug,
                previewModalReport.report.departmentName
              )}
              isLevel3View={previewModalReport.isLevel3}
              defaultCurrencyCode={churchInfo.defaultCurrencyCode}
              previewMode
            />
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* HOJA OFICIAL IMPRIMIBLE (@media print)                                */}
      {/* ===================================================================== */}
      {reportForPrint && (
        <ActivityPrintSheet
          report={reportForPrint}
          liveSnapshot={buildInstitutionalSnapshotForDept(
            reportForPrint.departmentSlug,
            reportForPrint.departmentName
          )}
          isLevel3View={printIsLevel3}
          defaultCurrencyCode={churchInfo.defaultCurrencyCode}
          previewMode={false}
        />
      )}

      {/* ===================================================================== */}
      {/* MODALES TRANSVERSALES DE GOBERNANZA                                   */}
      {/* ===================================================================== */}
      {selectedReport && (
        <>
          <StepUpPublishDialog
            open={stepUpDialog.open}
            reportId={selectedReport.id}
            reportTitle={`${selectedReport.reportCode} · ${selectedReport.activityTitle}`}
            actionMode={stepUpDialog.mode}
            onClose={() => setStepUpDialog((prev) => ({ ...prev, open: false }))}
            onConfirm={async (stepUpCode) => {
              if (stepUpDialog.directValidateAndPublish) {
                await runActivityMutation('VALIDATE_AND_PUBLISH', {
                  reportId: selectedReport.id,
                  stepUpCode,
                  institutionalSnapshot: liveSnapshot,
                });
              } else {
                await runActivityMutation('TOGGLE_PUBLISH_L3', {
                  reportId: selectedReport.id,
                  publish: stepUpDialog.mode === 'PUBLISH',
                  stepUpCode,
                });
              }
            }}
          />

          <ReportVersionHistoryModal
            open={historyModalOpen}
            domain="ACTIVITY"
            departmentSlug={selectedReport.departmentSlug}
            reportGroupId={selectedReport.reportGroupId}
            currentReportCode={selectedReport.reportCode}
            defaultCurrencyCode={churchInfo.defaultCurrencyCode}
            onClose={() => setHistoryModalOpen(false)}
          />

          <RevisionRequestModal
            open={revisionModalMode !== null}
            mode={revisionModalMode ?? 'REQUEST'}
            reportCode={selectedReport.reportCode}
            existingReason={selectedReport.revisionReason}
            requestedByName={selectedReport.revisionRequestedByName}
            onClose={() => setRevisionModalMode(null)}
            onRequestSubmit={async (reason) => {
              await runActivityMutation('REQUEST_REVISION', {
                reportId: selectedReport.id,
                reason,
              });
            }}
            onResolveSubmit={async (approved, reviewNote) => {
              await runActivityMutation('RESOLVE_REVISION', {
                reportId: selectedReport.id,
                approved,
                reviewNote,
              });
            }}
          />
        </>
      )}
    </div>
  );
}