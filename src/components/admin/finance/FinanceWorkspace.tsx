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
  type ReportGovernanceLevel,
  type ReportRevisionStatus,
} from '@/lib/governance/departmentalGovernancePolicy';
import {
  APP_CURRENCY,
  formatHondurasDateTime,
  formatMoney,
  getCurrencyMeta,
  LATAM_CURRENCIES,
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

interface MinistryOption {
  id: string;
  slug: string;
  name: string;
}

interface ChurchBrandingConfig {
  churchName: string;
  countryLabel: string;
  defaultCurrencyCode: string;
}

interface FinanceLedgerEntry {
  entryId: string;
  date: string;
  type: 'INCOME' | 'EXPENSE' | 'ADJUSTMENT';
  adjustmentDirection?: 'INCREASE' | 'DECREASE' | null;
  referenceEntryId?: string | null;
  category: string;
  subCategory?: string;
  concept: string;
  partyName: string;
  paymentMethod: 'EFECTIVO' | 'TRANSFERENCIA' | 'DEPOSITO' | 'CHEQUE';
  receiptNumber?: string;
  amountHnl: number;
  status: 'DRAFT' | 'VALIDATED';
  attachmentFileId?: string | null;
  attachmentName?: string | null;
  notes?: string;
  createdBy: string;
  createdAt: string;
  validatedBy?: string | null;
  validatedAt?: string | null;
}

interface FinanceReportRecord {
  id: string;
  churchId: string;
  departmentId: string;
  departmentSlug: string;
  departmentName: string;
  periodYear: number;
  periodMonth: number;
  periodLabel: string;
  reportCode: string;
  reportGroupId: string;
  versionNumber: number;
  isLatestInGroup: boolean;
  governanceLevel: ReportGovernanceLevel;
  currencyCode: string;
  openingBalanceHnl: number;
  totalIncomeHnl: number;
  totalExpenseHnl: number;
  closingBalanceHnl: number;
  draftEntriesCount: number;
  entriesJson: string;
  generalNotes?: string | null;
  integrityHash?: string | null;
  createdByName: string;
  createdAt: string;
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

const INCOME_CATEGORIES = [
  'Ofrendas de culto departamental',
  'Aportes de miembros',
  'Actividades pro-fondos',
  'Asignación de Tesorería General',
  'Donaciones específicas',
  'Otros ingresos',
];

const EXPENSE_CATEGORIES = [
  'Materiales y papelería',
  'Alimentación y hospitalidad',
  'Transporte y logística',
  'Ayuda social / benevolencia',
  'Equipo e insumos de ministerio',
  'Eventos y retiros',
  'Otros egresos',
];

/** Categorías cuyos nombres individuales se protegen al publicar en Nivel 3 */
const CONFIDENTIAL_PII_CATEGORIES = new Set([
  'Ayuda social / benevolencia',
  'Aportes de miembros',
  'Donaciones específicas',
]);

/** Parsea entriesJson de forma segura evitando excepciones no controladas en renderizado */
function parseLedgerEntriesSafe(rawJson?: string | null): FinanceLedgerEntry[] {
  if (!rawJson) return [];
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return Array.isArray(parsed) ? (parsed as FinanceLedgerEntry[]) : [];
  } catch {
    return [];
  }
}

/** Valida y redondea importes monetarios estrictamente positivos a 2 decimales */
function sanitizePositiveMoney(raw: string): number | null {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric * 100) / 100;
  return rounded > 0 ? rounded : null;
}

/** Valida saldo inicial (permite 0.00 o mayor) */
function sanitizeNonNegativeMoney(raw: string): number | null {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric * 100) / 100;
  return rounded >= 0 ? rounded : null;
}

/** Enmascara datos personales (PII) en informes publicados a Nivel 3 */
function getSafePartyName(entry: FinanceLedgerEntry, maskConfidential: boolean): string {
  if (!maskConfidential) return entry.partyName;
  if (CONFIDENTIAL_PII_CATEGORIES.has(entry.category)) {
    return 'Registro confidencial (Protección de datos)';
  }
  return entry.partyName;
}

export function FinanceWorkspace() {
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

  const [churchConfig, setChurchConfig] = useState<ChurchBrandingConfig>({
    churchName: 'Iglesia Cristiana · Administración Congregacional',
    countryLabel: 'Latinoamérica',
    defaultCurrencyCode: APP_CURRENCY,
  });

  const [departments, setDepartments] = useState<MinistryOption[]>([]);
  const [selectedDeptSlug, setSelectedDeptSlug] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'CONTAINER' | 'PUBLISHED_L3'>('CONTAINER');

  const nowDate = useMemo(() => new Date(), []);
  const [selectedYear, setSelectedYear] = useState<number>(nowDate.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(nowDate.getMonth() + 1);
  const [openingBalanceInput, setOpeningBalanceInput] = useState<string>('0');
  const [newPeriodCurrencyCode, setNewPeriodCurrencyCode] = useState<string>(APP_CURRENCY);

  const [containerReports, setContainerReports] = useState<FinanceReportRecord[]>([]);
  const [publishedReports, setPublishedReports] = useState<FinanceReportRecord[]>([]);
  const [suggestionsState, setSuggestionsState] = useState<{
    reportId: string;
    items: DraftSuggestionItem[];
  }>({ reportId: '', items: [] });

  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filtros de tabla
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'INCOME' | 'EXPENSE' | 'ADJUSTMENT'>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Modal Nuevo / Editar Borrador
  const [entryModalOpen, setEntryModalOpen] = useState<boolean>(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [entryDate, setEntryDate] = useState<string>(nowDate.toISOString().slice(0, 10));
  const [entryType, setEntryType] = useState<'INCOME' | 'EXPENSE'>('INCOME');
  const [entryCategory, setEntryCategory] = useState<string>(INCOME_CATEGORIES[0]);
  const [entryConcept, setEntryConcept] = useState<string>('');
  const [entryPartyName, setEntryPartyName] = useState<string>('');
  const [entryPaymentMethod, setEntryPaymentMethod] =
    useState<FinanceLedgerEntry['paymentMethod']>('EFECTIVO');
  const [entryReceiptNumber, setEntryReceiptNumber] = useState<string>('');
  const [entryAmountHnl, setEntryAmountHnl] = useState<string>('');
  const [entryNotes, setEntryNotes] = useState<string>('');
  const [entryFileId, setEntryFileId] = useState<string>('');
  const [entryValidateNow, setEntryValidateNow] = useState<boolean>(false);

  // Confirmación explícita antes de eliminar un asiento en borrador
  const [deleteTargetEntry, setDeleteTargetEntry] = useState<FinanceLedgerEntry | null>(null);

  // Modal Nota de Ajuste Contable
  const [adjustmentTarget, setAdjustmentTarget] = useState<FinanceLedgerEntry | null>(null);
  const [adjDirection, setAdjDirection] = useState<'INCREASE' | 'DECREASE'>('INCREASE');
  const [adjAmountHnl, setAdjAmountHnl] = useState<string>('');
  const [adjJustification, setAdjJustification] = useState<string>('');
  const [adjFileId, setAdjFileId] = useState<string>('');

  // Modales transversales de gobernanza
  const [stepUpDialog, setStepUpDialog] = useState<{
    open: boolean;
    mode: 'PUBLISH' | 'HIDE';
    directValidateAndPublish?: boolean;
  }>({ open: false, mode: 'PUBLISH' });
  const [historyModalOpen, setHistoryModalOpen] = useState<boolean>(false);
  const [revisionModalMode, setRevisionModalMode] = useState<'REQUEST' | 'RESOLVE' | null>(null);

  // Vista Previa de Informe Oficial Imprimible
  const [selectedPublishedPreview, setSelectedPublishedPreview] =
    useState<FinanceReportRecord | null>(null);

  // Cargar configuración institucional (SiteSettings) y catálogo de ministerios/departamentos
  useEffect(() => {
    if (!actor) return;
    let active = true;

    const loadInitialCatalogs = async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const [ministryRes, settingsRes] = await Promise.all([
          client.models.Ministry.list({ limit: 100 }),
          client.models.SiteSettings.list({ limit: 1 }),
        ]);
        if (!active) return;

        const rawSettings = (settingsRes.data?.[0] ?? {}) as Record<string, unknown>;
        const resolvedName =
          typeof rawSettings.churchName === 'string' && rawSettings.churchName.trim()
            ? rawSettings.churchName.trim()
            : typeof rawSettings.siteName === 'string' && rawSettings.siteName.trim()
              ? rawSettings.siteName.trim()
              : 'Iglesia Cristiana · Administración Congregacional';
        const resolvedCountry =
          typeof rawSettings.country === 'string' && rawSettings.country.trim()
            ? rawSettings.country.trim()
            : typeof rawSettings.cityCountry === 'string' && rawSettings.cityCountry.trim()
              ? rawSettings.cityCountry.trim()
              : 'Latinoamérica';
        const resolvedCurrency =
          typeof rawSettings.currencyCode === 'string' && rawSettings.currencyCode.trim()
            ? rawSettings.currencyCode.trim().toUpperCase()
            : APP_CURRENCY;

        setChurchConfig({
          churchName: resolvedName,
          countryLabel: resolvedCountry,
          defaultCurrencyCode: resolvedCurrency,
        });
        setNewPeriodCurrencyCode(resolvedCurrency);

        const list: MinistryOption[] = (ministryRes.data ?? [])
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

    void loadInitialCatalogs();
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

  const loadReportsData = useCallback(
    async (isCancelled?: () => boolean) => {
      if (!actor) return;
      setLoading(true);
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });

        const pubPromise = client.queries.financeGovernanceQuery({
          action: 'LIST_PUBLISHED_L3',
          paramsJson: JSON.stringify({}),
        });

        const contPromise =
          selectedDeptSlug &&
          DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, selectedDeptRef)
            ? client.queries.financeGovernanceQuery({
                action: 'LIST_CONTAINER_REPORTS',
                paramsJson: JSON.stringify({
                  departmentId: selectedDeptObj?.id ?? undefined,
                  departmentSlug: selectedDeptSlug,
                }),
              })
            : Promise.resolve(null);

        const [pubRes, contRes] = await Promise.all([pubPromise, contPromise]);
        if (isCancelled?.()) return;

        if (pubRes.data?.ok && pubRes.data.dataJson) {
          const parsedPub = JSON.parse(pubRes.data.dataJson) as { items?: FinanceReportRecord[] };
          setPublishedReports(Array.isArray(parsedPub.items) ? parsedPub.items : []);
        }

        if (contRes?.data?.ok && contRes.data.dataJson) {
          const parsedCont = JSON.parse(contRes.data.dataJson) as {
            items?: FinanceReportRecord[];
          };
          setContainerReports(Array.isArray(parsedCont.items) ? parsedCont.items : []);
        } else {
          setContainerReports([]);
        }
      } catch (err) {
        if (isCancelled?.()) return;
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Error al cargar informes financieros.',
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
        void loadReportsData(() => cancelled);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadReportsData]);

  const activePeriodReport = useMemo(() => {
    return (
      containerReports.find(
        (r) => Number(r.periodYear) === selectedYear && Number(r.periodMonth) === selectedMonth
      ) ?? null
    );
  }, [containerReports, selectedYear, selectedMonth]);

  const activeCurrencyCode =
    activePeriodReport?.currencyCode || churchConfig.defaultCurrencyCode || APP_CURRENCY;
  const activeCurrencyMeta = getCurrencyMeta(activeCurrencyCode);

  useEffect(() => {
    if (!activePeriodReport || !selectedDeptSlug) {
      return;
    }
    let active = true;
    const targetReportId = activePeriodReport.id;
    const targetGroupId = activePeriodReport.reportGroupId;

    const loadSuggestions = async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const res = await client.queries.financeGovernanceQuery({
          action: 'LIST_SUGGESTIONS_AND_AUDIT',
          paramsJson: JSON.stringify({
            departmentId: selectedDeptObj?.id ?? undefined,
            departmentSlug: selectedDeptSlug,
            reportId: targetReportId,
            reportGroupId: targetGroupId,
          }),
        });
        if (!active) return;
        if (res.data?.ok && res.data.dataJson) {
          const parsed = JSON.parse(res.data.dataJson) as {
            suggestions?: DraftSuggestionItem[];
          };
          setSuggestionsState({
            reportId: targetReportId,
            items: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
          });
        }
      } catch {
        if (active) {
          setSuggestionsState({ reportId: targetReportId, items: [] });
        }
      }
    };

    void loadSuggestions();
    return () => {
      active = false;
    };
  }, [activePeriodReport, selectedDeptSlug, selectedDeptObj]);

  const suggestions = useMemo(() => {
    if (!activePeriodReport || suggestionsState.reportId !== activePeriodReport.id) {
      return [];
    }
    return suggestionsState.items;
  }, [activePeriodReport, suggestionsState]);

  const parsedEntries: FinanceLedgerEntry[] = useMemo(() => {
    return parseLedgerEntriesSafe(activePeriodReport?.entriesJson);
  }, [activePeriodReport]);

  const filteredEntries = useMemo(() => {
    return parsedEntries.filter((e) => {
      if (typeFilter !== 'ALL' && e.type !== typeFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay =
          `${e.concept} ${e.category} ${e.partyName} ${e.receiptNumber ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [parsedEntries, typeFilter, searchTerm]);

  const activeTarget = useMemo(() => {
    if (!activePeriodReport) return undefined;
    return {
      departmentId: activePeriodReport.departmentId ?? selectedDeptObj?.id ?? null,
      departmentSlug: activePeriodReport.departmentSlug,
      governanceLevel: activePeriodReport.governanceLevel,
      revisionRequestStatus: activePeriodReport.revisionRequestStatus,
      isLatestInGroup: activePeriodReport.isLatestInGroup,
    };
  }, [activePeriodReport, selectedDeptObj]);

  const reportToPrint =
    activeTab === 'PUBLISHED_L3' && selectedPublishedPreview
      ? selectedPublishedPreview
      : activePeriodReport;

  const printCurrencyCode =
    reportToPrint?.currencyCode || churchConfig.defaultCurrencyCode || APP_CURRENCY;

  const printEntries = useMemo(
    () => parseLedgerEntriesSafe(reportToPrint?.entriesJson),
    [reportToPrint]
  );

  const canCreatePeriod = Boolean(
    actor &&
      selectedDeptSlug &&
      DepartmentalGovernancePolicy.canEditDraft(actor, selectedDeptRef, 'FINANCE')
  );
  const canEditCurrentReport = Boolean(
    actor &&
      selectedDeptSlug &&
      activeTarget &&
      DepartmentalGovernancePolicy.canEditDraft(actor, selectedDeptRef, 'FINANCE', activeTarget)
  );
  const canSendToReview = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canSendToReview(actor, activeTarget, 'FINANCE')
  );
  const canComment = Boolean(
    actor && activeTarget && DepartmentalGovernancePolicy.canCommentOrSuggest(actor, activeTarget)
  );
  const canReturnToDraft = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canReturnToDraft(actor, activeTarget, 'FINANCE')
  );
  const canValidate = Boolean(
    actor && activeTarget && DepartmentalGovernancePolicy.canValidateReport(actor, activeTarget)
  );
  const canRequestRevision = Boolean(
    actor &&
      activeTarget &&
      DepartmentalGovernancePolicy.canRequestRevision(actor, activeTarget, 'FINANCE')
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

  const selectedDeptName = selectedDeptObj?.name || selectedDeptSlug;

  const runFinanceMutation = async (action: string, payload: Record<string, unknown>) => {
    if (busyAction) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const res = await client.mutations.financeGovernanceMutation({
        action,
        payloadJson: JSON.stringify(payload),
      });
      if (!res.data?.ok) {
        throw new Error(res.data?.message || 'La operación financiera no pudo completarse.');
      }
      setFeedback({ type: 'ok', text: res.data.message || 'Operación ejecutada.' });
      await loadReportsData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error inesperado.';
      setFeedback({ type: 'err', text: msg });
      throw err;
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenPeriod = async () => {
    if (!selectedDeptSlug) return;
    const openingBalance = sanitizeNonNegativeMoney(openingBalanceInput);
    if (openingBalance === null) {
      setFeedback({
        type: 'err',
        text: 'El saldo inicial debe ser un número válido mayor o igual a 0.00.',
      });
      return;
    }
    if (selectedYear < 2020 || selectedYear > 2100 || selectedMonth < 1 || selectedMonth > 12) {
      setFeedback({
        type: 'err',
        text: 'El año o mes contable seleccionado está fuera del rango permitido.',
      });
      return;
    }
    await runFinanceMutation('CREATE_OR_GET_PERIOD', {
      departmentId: selectedDeptObj?.id ?? selectedDeptSlug,
      departmentSlug: selectedDeptSlug,
      departmentName: selectedDeptName,
      periodYear: selectedYear,
      periodMonth: selectedMonth,
      periodLabel: `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`,
      currencyCode: newPeriodCurrencyCode,
      openingBalanceHnl: openingBalance,
    });
  };

  const openNewEntryModal = () => {
    setEditingEntryId(null);
    setEntryDate(new Date().toISOString().slice(0, 10));
    setEntryType('INCOME');
    setEntryCategory(INCOME_CATEGORIES[0]);
    setEntryConcept('');
    setEntryPartyName('');
    setEntryPaymentMethod('EFECTIVO');
    setEntryReceiptNumber('');
    setEntryAmountHnl('');
    setEntryNotes('');
    setEntryFileId('');
    setEntryValidateNow(false);
    setEntryModalOpen(true);
  };

  const openEditDraftModal = (entry: FinanceLedgerEntry) => {
    setEditingEntryId(entry.entryId);
    setEntryDate(entry.date);
    setEntryType(entry.type === 'EXPENSE' ? 'EXPENSE' : 'INCOME');
    setEntryCategory(entry.category);
    setEntryConcept(entry.concept);
    setEntryPartyName(entry.partyName);
    setEntryPaymentMethod(entry.paymentMethod);
    setEntryReceiptNumber(entry.receiptNumber ?? '');
    setEntryAmountHnl(String(entry.amountHnl));
    setEntryNotes(entry.notes ?? '');
    setEntryFileId(entry.attachmentFileId ?? '');
    setEntryValidateNow(false);
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePeriodReport) return;

    const validAmount = sanitizePositiveMoney(entryAmountHnl);
    if (validAmount === null) {
      setFeedback({
        type: 'err',
        text: 'El monto del movimiento debe ser un valor numérico mayor a 0.00.',
      });
      return;
    }

    const sanitizedFileId = entryFileId.trim();

    await runFinanceMutation('UPSERT_ENTRY', {
      reportId: activePeriodReport.id,
      entry: {
        entryId: editingEntryId,
        date: entryDate,
        type: entryType,
        category: entryCategory,
        concept: entryConcept.trim(),
        partyName: entryPartyName.trim(),
        paymentMethod: entryPaymentMethod,
        receiptNumber: entryReceiptNumber.trim(),
        amountHnl: validAmount,
        notes: entryNotes.trim(),
        attachmentFileId: sanitizedFileId || null,
        validateImmediately: entryValidateNow,
      },
    });
    setEntryModalOpen(false);
  };

  const handleConfirmDeleteDraft = async () => {
    if (!activePeriodReport || !deleteTargetEntry) return;
    await runFinanceMutation('DELETE_DRAFT_ENTRY', {
      reportId: activePeriodReport.id,
      entryId: deleteTargetEntry.entryId,
    });
    setDeleteTargetEntry(null);
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePeriodReport || !adjustmentTarget) return;

    const validAmount = sanitizePositiveMoney(adjAmountHnl);
    if (validAmount === null) {
      setFeedback({
        type: 'err',
        text: 'El monto de la nota de ajuste debe ser mayor a 0.00.',
      });
      return;
    }

    const trimmedJustification = adjJustification.trim();
    if (trimmedJustification.length < 15) {
      setFeedback({
        type: 'err',
        text: 'La justificación contable debe contener al menos 15 caracteres.',
      });
      return;
    }

    const sanitizedAdjFileId = adjFileId.trim();

    await runFinanceMutation('CREATE_ADJUSTMENT', {
      reportId: activePeriodReport.id,
      referenceEntryId: adjustmentTarget.entryId,
      direction: adjDirection,
      amountHnl: validAmount,
      justification: trimmedJustification,
      attachmentFileId: sanitizedAdjFileId || null,
    });
    setAdjustmentTarget(null);
    setAdjAmountHnl('');
    setAdjJustification('');
    setAdjFileId('');
  };

  if (!actor) return null;

  const canSelectAnyDepartment = actor.baseRole === 'SA' || actor.baseRole === 'ADM';

  const isPrintingLevel3 =
    activeTab === 'PUBLISHED_L3' || reportToPrint?.governanceLevel === 'PUBLISHED';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Encabezado Institucional y Selector de Vistas */}
      <div className="no-print editorial-card-static rounded-3xl p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-accent">
              Módulo 3 · Contabilidad Departamental ({activeCurrencyMeta.label})
            </p>
            <h1 className="mt-1 text-2xl font-bold text-crema">Finanzas Departamentales</h1>
            <p className="mt-1 text-xs text-warm">
              Gobernanza en 3 niveles: Borrador operativo (OP), Validación inmutable (Líder /
              ADM) y Publicación en Portal Interno.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canAccessSelectedContainer && (
              <button
                type="button"
                onClick={() => {
                  setSelectedPublishedPreview(null);
                  setActiveTab('CONTAINER');
                }}
                className={`rounded-2xl px-4 py-2 text-xs font-semibold transition ${
                  activeTab === 'CONTAINER'
                    ? 'bg-accent text-stone-950'
                    : 'border border-stone-700 text-warm hover:bg-stone-800'
                }`}
              >
                Administración del Departamento
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('PUBLISHED_L3')}
              className={`rounded-2xl px-4 py-2 text-xs font-semibold transition ${
                activeTab === 'PUBLISHED_L3'
                  ? 'bg-accent text-stone-950'
                  : 'border border-stone-700 text-warm hover:bg-stone-800'
              }`}
            >
              Informes Financieros Publicados (Todas las áreas)
            </button>
          </div>
        </div>

        {/* Barra de Filtros de Departamento y Período */}
        {activeTab === 'CONTAINER' && canAccessSelectedContainer && (
          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-stone-800 pt-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-stone-400 mb-1">
                Departamento / Ministerio
              </label>
              {canSelectAnyDepartment ? (
                <select
                  value={selectedDeptSlug}
                  onChange={(e) => setSelectedDeptSlug(e.target.value)}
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

            <div>
              <label className="block text-[11px] font-medium text-stone-400 mb-1">Año</label>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="admin-input w-full text-xs"
              >
                {[2024, 2025, 2026, 2027].map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-stone-400 mb-1">
                Mes Contable
              </label>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="admin-input w-full text-xs"
              >
                {MONTH_NAMES.map((mName, idx) => (
                  <option key={mName} value={idx + 1}>
                    {mName}
                  </option>
                ))}
              </select>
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
      {/* VISTA PRINCIPAL A: ADMINISTRACIÓN DEL DEPARTAMENTO (NIVELES 1 Y 2)    */}
      {/* ===================================================================== */}
      {activeTab === 'CONTAINER' && canAccessSelectedContainer && (
        <>
          {loading ? (
            <div className="editorial-card-static rounded-3xl p-10 text-center text-xs text-warm">
              Cargando libro financiero departamental...
            </div>
          ) : !activePeriodReport ? (
            <div className="editorial-card-static rounded-3xl p-8 text-center space-y-4">
              <p className="text-sm font-semibold text-crema">
                No existe informe enviado o apertura contable visible para {selectedDeptName} —{' '}
                {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
              </p>
              {canCreatePeriod ? (
                <div className="mx-auto max-w-lg space-y-3">
                  <p className="text-xs text-warm">
                    Como Operativo Financiero autorizado (✦ FIN), puede iniciar el borrador del
                    período seleccionando la moneda y el saldo inicial:
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <select
                      value={newPeriodCurrencyCode}
                      onChange={(e) => setNewPeriodCurrencyCode(e.target.value)}
                      className="admin-input text-xs"
                    >
                      {LATAM_CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} ({c.symbol})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={openingBalanceInput}
                      onChange={(e) => setOpeningBalanceInput(e.target.value)}
                      placeholder={`Saldo inicial (${getCurrencyMeta(newPeriodCurrencyCode).symbol} 0.00)`}
                      className="admin-input text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleOpenPeriod()}
                      disabled={busyAction}
                      className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                    >
                      {busyAction ? 'Abriendo...' : 'Abrir período'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-stone-400">
                  El Operativo Financiero (OP ✦ FIN) aún no ha enviado este período a revisión
                  (los borradores en preparación son privados del Operativo creador).
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Cabecera del Período + Control de Gobernanza + Enlace Amarillo Historial */}
              <div className="no-print editorial-card-static rounded-3xl p-6 space-y-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-accent">
                        {activePeriodReport.reportCode}
                      </span>
                      <span className="rounded-md border border-stone-700 bg-stone-900 px-2 py-0.5 font-mono text-[10px] text-warm">
                        {activeCurrencyCode}
                      </span>
                      <GovernanceLevelBadge level={activePeriodReport.governanceLevel} />
                      <RevisionStatusBadge status={activePeriodReport.revisionRequestStatus} />
                    </div>
                    <h2 className="text-lg font-bold text-crema">
                      {activePeriodReport.departmentName} · {activePeriodReport.periodLabel}
                    </h2>
                    <p className="text-[11px] text-stone-400">
                      Iniciado por {activePeriodReport.createdByName}
                      {activePeriodReport.validatedByName &&
                        ` · Validado por ${activePeriodReport.validatedByName} (${activePeriodReport.validatedByRole}) el ${formatHondurasDateTime(activePeriodReport.validatedAt ?? '')}`}
                    </p>
                    {activePeriodReport.integrityHash && (
                      <p className="font-mono text-[10px] text-emerald-400/90 break-all">
                        Sello SHA-256: {activePeriodReport.integrityHash}
                      </p>
                    )}

                    {/* Enlace Amarillo Obligatorio: visible solo para SA, ADM y miembros/auditores de este depto */}
                    {canSeeVersionHistory && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setHistoryModalOpen(true)}
                          className="text-amber-400 text-[11px] hover:underline font-medium"
                        >
                          Ver versiones anteriores...
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Botonera de Acciones según Rol y Nivel de Gobernanza */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="rounded-xl border border-stone-700 px-3.5 py-2 text-xs font-medium text-warm hover:bg-stone-800"
                    >
                      Imprimir / PDF Carta
                    </button>

                    {canEditCurrentReport && (
                      <button
                        type="button"
                        onClick={openNewEntryModal}
                        disabled={busyAction}
                        className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                      >
                        + Nuevo Movimiento
                      </button>
                    )}

                    {canSendToReview && (
                      <button
                        type="button"
                        onClick={() =>
                          void runFinanceMutation('SEND_TO_REVIEW', {
                            reportId: activePeriodReport.id,
                          })
                        }
                        disabled={busyAction}
                        className="rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        Enviar a revisión del Líder
                      </button>
                    )}

                    {canReturnToDraft && (
                      <button
                        type="button"
                        onClick={() =>
                          void runFinanceMutation('RETURN_TO_DRAFT', {
                            reportId: activePeriodReport.id,
                          })
                        }
                        disabled={busyAction}
                        className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        {actor.baseRole === 'OP'
                          ? 'Retirar de revisión (volver a borrador)'
                          : 'Devolver a borrador'}
                      </button>
                    )}

                    {canValidate && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void runFinanceMutation('VALIDATE_L2', {
                              reportId: activePeriodReport.id,
                            })
                          }
                          disabled={busyAction || activePeriodReport.draftEntriesCount > 0}
                          title={
                            activePeriodReport.draftEntriesCount > 0
                              ? 'Valide todos los movimientos en borrador antes del cierre'
                              : 'Validar y congelar en Nivel 2'
                          }
                          className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                        >
                          Validar (Nivel 2)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (actor.baseRole === 'ADM' || actor.baseRole === 'SA') {
                              setStepUpDialog({
                                open: true,
                                mode: 'PUBLISH',
                                directValidateAndPublish: true,
                              });
                            } else {
                              void runFinanceMutation('VALIDATE_AND_PUBLISH', {
                                reportId: activePeriodReport.id,
                              });
                            }
                          }}
                          disabled={busyAction || activePeriodReport.draftEntriesCount > 0}
                          className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-40"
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
                              activePeriodReport.governanceLevel === 'PUBLISHED'
                                ? 'HIDE'
                                : 'PUBLISH',
                            directValidateAndPublish: false,
                          })
                        }
                        className="rounded-xl border border-purple-400/40 bg-purple-500/15 px-3.5 py-2 text-xs font-semibold text-purple-200 hover:bg-purple-500/25 disabled:opacity-50"
                      >
                        {activePeriodReport.governanceLevel === 'PUBLISHED'
                          ? 'Ocultar de Nivel 3'
                          : 'Publicar en Portal Interno'}
                      </button>
                    )}

                    {canRequestRevision && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setRevisionModalMode('REQUEST')}
                        className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        Solicitar revisión por error
                      </button>
                    )}

                    {canResolveRevision && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setRevisionModalMode('RESOLVE')}
                        className="rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                      >
                        Dictaminar revisión pendiente
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Tarjetas KPI en Moneda Configurada */}
              <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Saldo Inicial</p>
                  <p className="mt-1 text-lg font-bold text-crema">
                    {formatMoney(activePeriodReport.openingBalanceHnl, activeCurrencyCode)}
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Ingresos Validados</p>
                  <p className="mt-1 text-lg font-bold text-emerald-300">
                    {formatMoney(activePeriodReport.totalIncomeHnl, activeCurrencyCode)}
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Egresos Validados</p>
                  <p className="mt-1 text-lg font-bold text-rose-300">
                    {formatMoney(activePeriodReport.totalExpenseHnl, activeCurrencyCode)}
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Saldo Final en Caja/Banco</p>
                  <p className="mt-1 text-lg font-bold text-amber-300">
                    {formatMoney(activePeriodReport.closingBalanceHnl, activeCurrencyCode)}
                  </p>
                </div>
                <div className="editorial-card-static rounded-2xl p-4">
                  <p className="text-[11px] text-stone-400">Asientos en Borrador</p>
                  <p className="mt-1 text-lg font-bold text-sky-300">
                    {activePeriodReport.draftEntriesCount}
                  </p>
                </div>
              </div>

              {/* Panel de Observaciones / Sugerencias al Borrador */}
              {(activePeriodReport.governanceLevel === 'DRAFT' ||
                activePeriodReport.governanceLevel === 'IN_REVIEW' ||
                suggestions.length > 0) && (
                <DraftSuggestionsPanel
                  suggestions={suggestions}
                  canAddSuggestion={canComment}
                  canResolveSuggestion={canEditCurrentReport}
                  onAddSuggestion={async (comment) => {
                    await runFinanceMutation('ADD_SUGGESTION', {
                      reportId: activePeriodReport.id,
                      comment,
                    });
                  }}
                  onResolveSuggestion={async (suggestionId) => {
                    await runFinanceMutation('RESOLVE_SUGGESTION', { suggestionId });
                  }}
                />
              )}

              {/* Libro Mayor de Movimientos y Notas de Ajuste */}
              <div className="no-print editorial-card-static rounded-3xl p-6 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h3 className="text-sm font-semibold text-crema">
                    Movimientos Contables del Período ({filteredEntries.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={typeFilter}
                      onChange={(e) =>
                        setTypeFilter(
                          e.target.value as 'ALL' | 'INCOME' | 'EXPENSE' | 'ADJUSTMENT'
                        )
                      }
                      className="admin-input text-xs"
                    >
                      <option value="ALL">Todos los tipos</option>
                      <option value="INCOME">Solo Ingresos</option>
                      <option value="EXPENSE">Solo Egresos</option>
                      <option value="ADJUSTMENT">Notas de Ajuste</option>
                    </select>
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Buscar concepto, recibo o persona..."
                      className="admin-input text-xs"
                    />
                  </div>
                </div>

                {filteredEntries.length === 0 ? (
                  <p className="py-8 text-center text-xs text-stone-400">
                    No hay movimientos registrados con los filtros seleccionados.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-800 text-[11px] text-stone-400">
                          <th className="pb-2.5 pr-3">Fecha</th>
                          <th className="pb-2.5 pr-3">Tipo</th>
                          <th className="pb-2.5 pr-3">Categoría y Concepto</th>
                          <th className="pb-2.5 pr-3">Medio / Recibo</th>
                          <th className="pb-2.5 pr-3 text-right">
                            Monto ({activeCurrencyCode})
                          </th>
                          <th className="pb-2.5 pr-3">Estado</th>
                          {canEditCurrentReport && <th className="pb-2.5 text-right">Acciones</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/70">
                        {filteredEntries.map((entry) => {
                          const isPositive =
                            entry.type === 'INCOME' ||
                            (entry.type === 'ADJUSTMENT' &&
                              entry.adjustmentDirection === 'INCREASE');

                          return (
                            <tr key={entry.entryId} className="align-top">
                              <td className="py-3 pr-3 whitespace-nowrap text-warm">
                                {entry.date}
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap">
                                {entry.type === 'INCOME' && (
                                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                    INGRESO
                                  </span>
                                )}
                                {entry.type === 'EXPENSE' && (
                                  <span className="rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                                    EGRESO
                                  </span>
                                )}
                                {entry.type === 'ADJUSTMENT' && (
                                  <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                                    AJUSTE ({entry.adjustmentDirection === 'INCREASE' ? '+' : '-'})
                                  </span>
                                )}
                              </td>
                              <td className="py-3 pr-3">
                                <p className="font-medium text-crema">{entry.concept}</p>
                                <p className="text-[11px] text-stone-400">
                                  {entry.category} · {entry.partyName}
                                </p>
                              </td>
                              <td className="py-3 pr-3 text-warm">
                                <p>{entry.paymentMethod}</p>
                                {entry.receiptNumber && (
                                  <p className="font-mono text-[10px] text-stone-400">
                                    Ref: {entry.receiptNumber}
                                  </p>
                                )}
                              </td>
                              <td
                                className={`py-3 pr-3 text-right font-mono font-semibold whitespace-nowrap ${
                                  isPositive ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {isPositive ? '+' : '-'}{' '}
                                {formatMoney(entry.amountHnl, activeCurrencyCode)}
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap">
                                {entry.status === 'DRAFT' ? (
                                  <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
                                    Borrador
                                  </span>
                                ) : (
                                  <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                                    Validado
                                  </span>
                                )}
                              </td>
                              {canEditCurrentReport && (
                                <td className="py-3 text-right whitespace-nowrap space-x-1.5">
                                  {entry.status === 'DRAFT' ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() => openEditDraftModal(entry)}
                                        className="rounded-lg border border-stone-700 px-2 py-1 text-[11px] text-warm hover:bg-stone-800 disabled:opacity-40"
                                      >
                                        Editar
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() =>
                                          void runFinanceMutation('VALIDATE_ENTRY', {
                                            reportId: activePeriodReport.id,
                                            entryId: entry.entryId,
                                          })
                                        }
                                        className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                                      >
                                        Validar
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() => setDeleteTargetEntry(entry)}
                                        className="rounded-lg border border-rose-400/30 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/15 disabled:opacity-40"
                                      >
                                        Eliminar
                                      </button>
                                    </>
                                  ) : (
                                    entry.type !== 'ADJUSTMENT' && (
                                      <button
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() => setAdjustmentTarget(entry)}
                                        className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
                                      >
                                        Nota de ajuste
                                      </button>
                                    )
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ===================================================================== */}
      {/* VISTA PRINCIPAL B: INFORMES PUBLICADOS EN PORTAL INTERNO (NIVEL 3)    */}
      {/* ===================================================================== */}
      {activeTab === 'PUBLISHED_L3' && (
        <div className="no-print editorial-card-static rounded-3xl p-6 space-y-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-300">
              Nivel 3 · Portal Interno Congregacional (Solo Lectura)
            </p>
            <h2 className="mt-1 text-lg font-bold text-crema">
              Informes Financieros Oficiales Publicados
            </h2>
            <p className="mt-1 text-xs text-warm">
              Cierres mensuales validados y autorizados para consulta transparente de la
              membresía (identidades individuales sensibles protegidas).
            </p>
          </div>

          {publishedReports.length === 0 ? (
            <p className="py-10 text-center text-xs text-stone-400">
              Aún no hay informes financieros publicados en el Portal Interno.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {publishedReports.map((rep) => {
                const repCurrency = rep.currencyCode || churchConfig.defaultCurrencyCode;
                return (
                  <div
                    key={rep.id}
                    className="rounded-2xl border border-stone-800 bg-stone-900/60 p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] text-accent">
                          {rep.reportCode} · {repCurrency}
                        </span>
                        <h3 className="text-base font-bold text-crema">{rep.departmentName}</h3>
                        <p className="text-xs text-warm">{rep.periodLabel}</p>
                      </div>
                      <GovernanceLevelBadge level="PUBLISHED" />
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="rounded-xl bg-stone-950/60 p-2.5">
                        <span className="block text-[10px] text-stone-400">Ingresos</span>
                        <strong className="text-emerald-300">
                          {formatMoney(rep.totalIncomeHnl, repCurrency)}
                        </strong>
                      </div>
                      <div className="rounded-xl bg-stone-950/60 p-2.5">
                        <span className="block text-[10px] text-stone-400">Egresos</span>
                        <strong className="text-rose-300">
                          {formatMoney(rep.totalExpenseHnl, repCurrency)}
                        </strong>
                      </div>
                      <div className="rounded-xl bg-stone-950/60 p-2.5">
                        <span className="block text-[10px] text-stone-400">Saldo Final</span>
                        <strong className="text-amber-300">
                          {formatMoney(rep.closingBalanceHnl, repCurrency)}
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1 text-[11px] text-stone-400">
                      <span>Validado por {rep.validatedByName || 'Líder / ADM'}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPublishedPreview(rep);
                          window.setTimeout(() => window.print(), 100);
                        }}
                        className="rounded-xl border border-stone-700 px-3 py-1.5 text-xs font-medium text-crema hover:bg-stone-800"
                      >
                        Imprimir / PDF Oficial
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* HOJA OFICIAL IMPRIMIBLE TAMAÑO CARTA (DINÁMICA MULTI-IGLESIA LATAM)   */}
      {/* ===================================================================== */}
      {reportToPrint && (
        <div className="hidden print:block bg-white text-black p-6 space-y-5">
          <div className="border-b-2 border-black pb-3 flex justify-between items-start">
            <div>
              <p className="text-xs uppercase tracking-widest font-bold">
                {churchConfig.churchName} · {churchConfig.countryLabel}
              </p>
              <h1 className="text-xl font-bold mt-1">
                Informe Financiero Departamental — {reportToPrint.departmentName}
              </h1>
              <p className="text-xs mt-0.5">
                Período: {reportToPrint.periodLabel} · Código: {reportToPrint.reportCode}
              </p>
            </div>
            <div className="text-right text-xs">
              <p>Estado: {reportToPrint.governanceLevel}</p>
              <p>Moneda: {getCurrencyMeta(printCurrencyCode).label}</p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3 text-xs border border-black p-3">
            <div>
              <span className="block text-[10px] uppercase">Saldo Inicial</span>
              <strong>{formatMoney(reportToPrint.openingBalanceHnl, printCurrencyCode)}</strong>
            </div>
            <div>
              <span className="block text-[10px] uppercase">Total Ingresos</span>
              <strong>{formatMoney(reportToPrint.totalIncomeHnl, printCurrencyCode)}</strong>
            </div>
            <div>
              <span className="block text-[10px] uppercase">Total Egresos</span>
              <strong>{formatMoney(reportToPrint.totalExpenseHnl, printCurrencyCode)}</strong>
            </div>
            <div>
              <span className="block text-[10px] uppercase">Saldo Final</span>
              <strong>{formatMoney(reportToPrint.closingBalanceHnl, printCurrencyCode)}</strong>
            </div>
          </div>

          <table className="w-full text-left text-[11px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black bg-stone-100">
                <th className="p-1.5 border-r border-black">Fecha</th>
                <th className="p-1.5 border-r border-black">Tipo</th>
                <th className="p-1.5 border-r border-black">Concepto / Categoría</th>
                <th className="p-1.5 border-r border-black">Origen / Beneficiario</th>
                <th className="p-1.5 border-r border-black">Ref.</th>
                <th className="p-1.5 text-right">Monto ({printCurrencyCode})</th>
              </tr>
            </thead>
            <tbody>
              {printEntries.map((item) => (
                <tr key={item.entryId} className="border-b border-black">
                  <td className="p-1.5 border-r border-black">{item.date}</td>
                  <td className="p-1.5 border-r border-black">{item.type}</td>
                  <td className="p-1.5 border-r border-black">
                    {item.concept} ({item.category})
                  </td>
                  <td className="p-1.5 border-r border-black">
                    {getSafePartyName(item, isPrintingLevel3)}
                  </td>
                  <td className="p-1.5 border-r border-black">{item.receiptNumber || '—'}</td>
                  <td className="p-1.5 text-right">
                    {formatMoney(item.amountHnl, printCurrencyCode)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="pt-8 grid grid-cols-2 gap-8 text-xs">
            <div className="border-t border-black pt-2">
              <p className="font-semibold">Elaborado por: {reportToPrint.createdByName}</p>
              <p>Operativo Financiero Departamental</p>
            </div>
            <div className="border-t border-black pt-2">
              <p className="font-semibold">
                Validado por: {reportToPrint.validatedByName || 'Pendiente de validación'}
              </p>
              <p>Líder de Departamento / Administración</p>
            </div>
          </div>

          {reportToPrint.integrityHash && (
            <p className="font-mono text-[9px] pt-2">
              Huella Criptográfica Inmutable (SHA-256): {reportToPrint.integrityHash}
            </p>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: NUEVO MOVIMIENTO / EDITAR BORRADOR                             */}
      {/* ===================================================================== */}
      {entryModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="editorial-card-static max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-crema">
              {editingEntryId ? 'Editar movimiento en Borrador' : 'Registrar movimiento financiero'}
            </h3>
            <form onSubmit={(e) => void handleSaveEntry(e)} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-stone-400 mb-1">Tipo de asiento *</label>
                  <select
                    value={entryType}
                    onChange={(e) => {
                      const nextType = e.target.value as 'INCOME' | 'EXPENSE';
                      setEntryType(nextType);
                      setEntryCategory(
                        nextType === 'INCOME' ? INCOME_CATEGORIES[0] : EXPENSE_CATEGORIES[0]
                      );
                    }}
                    className="admin-input w-full"
                  >
                    <option value="INCOME">Ingreso (+)</option>
                    <option value="EXPENSE">Egreso (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="admin-input w-full"
                  />
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">
                    Monto ({activeCurrencyMeta.symbol} {activeCurrencyCode}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={entryAmountHnl}
                    onChange={(e) => setEntryAmountHnl(e.target.value)}
                    placeholder="0.00"
                    className="admin-input w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-stone-400 mb-1">Categoría contable *</label>
                  <select
                    value={entryCategory}
                    onChange={(e) => setEntryCategory(e.target.value)}
                    className="admin-input w-full"
                  >
                    {(entryType === 'INCOME' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">
                    {entryType === 'INCOME'
                      ? 'Origen / Persona que entrega *'
                      : 'Beneficiario / Proveedor *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={entryPartyName}
                    onChange={(e) => setEntryPartyName(e.target.value)}
                    placeholder="Nombre completo o comercio"
                    className="admin-input w-full"
                  />
                </div>
              </div>

              <div>
                <label className="block text-stone-400 mb-1">Concepto / Descripción *</label>
                <input
                  type="text"
                  required
                  value={entryConcept}
                  onChange={(e) => setEntryConcept(e.target.value)}
                  placeholder="Detalle claro del movimiento contable..."
                  className="admin-input w-full"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-stone-400 mb-1">Medio de pago</label>
                  <select
                    value={entryPaymentMethod}
                    onChange={(e) =>
                      setEntryPaymentMethod(
                        e.target.value as FinanceLedgerEntry['paymentMethod']
                      )
                    }
                    className="admin-input w-full"
                  >
                    <option value="EFECTIVO">Efectivo</option>
                    <option value="TRANSFERENCIA">Transferencia bancaria</option>
                    <option value="DEPOSITO">Depósito</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">N.° de recibo / comprobante</label>
                  <input
                    type="text"
                    value={entryReceiptNumber}
                    onChange={(e) => setEntryReceiptNumber(e.target.value)}
                    placeholder="Ej. REC-0045"
                    className="admin-input w-full"
                  />
                </div>
              </div>

              <EntityFileField
                label="Comprobante / Recibo escaneado (protegido en FileReference)"
                helperText="Resguardo privado (imagen o PDF): accesible únicamente para el departamento y auditoría."
                value={{ fileId: entryFileId || null }}
                onChange={(selection) => setEntryFileId(selection.fileId ?? '')}
                allowedCategories={['IMAGE', 'PDF']}
                defaultUploadVisibility="PRIVATE"
                allowExternalUrl={false}
              />

              <label className="flex items-center gap-2 text-warm pt-1">
                <input
                  type="checkbox"
                  checked={entryValidateNow}
                  onChange={(e) => setEntryValidateNow(e.target.checked)}
                />
                <span>
                  Confirmar asiento inmediatamente (sumará a los totales del período y requerirá
                  Nota de Ajuste para corregirse)
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setEntryModalOpen(false)}
                  className="rounded-xl border border-stone-700 px-4 py-2 text-warm hover:bg-stone-800 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="rounded-xl bg-accent px-4 py-2 font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                >
                  {busyAction ? 'Guardando...' : 'Guardar movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: CONFIRMACIÓN DE ELIMINACIÓN DE BORRADOR                        */}
      {/* ===================================================================== */}
      {deleteTargetEntry && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="editorial-card-static w-full max-w-md rounded-3xl p-6 shadow-2xl space-y-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
              Confirmación de Acción Destructiva
            </p>
            <h3 className="text-lg font-bold text-crema">Eliminar asiento en Borrador</h3>
            <p className="text-xs text-warm leading-relaxed">
              ¿Confirma que desea eliminar permanentemente el borrador{' '}
              <strong className="text-crema">{deleteTargetEntry.concept}</strong> por{' '}
              <strong className="text-rose-300">
                {formatMoney(deleteTargetEntry.amountHnl, activeCurrencyCode)}
              </strong>
              ? Esta acción no se puede deshacer.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setDeleteTargetEntry(null)}
                className="rounded-xl border border-stone-700 px-4 py-2 text-xs text-warm hover:bg-stone-800 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleConfirmDeleteDraft()}
                className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {busyAction ? 'Eliminando...' : 'Sí, eliminar borrador'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: NOTA DE AJUSTE CONTABLE (SIN SOBRESCRITURA)                    */}
      {/* ===================================================================== */}
      {adjustmentTarget && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="editorial-card-static w-full max-w-lg rounded-3xl p-6 shadow-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Integridad Contable · Asiento Compensatorio
            </p>
            <h3 className="mt-1 text-lg font-bold text-crema">Registrar Nota de Ajuste</h3>
            <p className="mt-1 text-xs text-warm">
              Asiento de referencia: <strong>{adjustmentTarget.concept}</strong> (
              {formatMoney(adjustmentTarget.amountHnl, activeCurrencyCode)})
            </p>

            <form onSubmit={(e) => void handleCreateAdjustment(e)} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-stone-400 mb-1">Efecto en saldo *</label>
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as 'INCREASE' | 'DECREASE')}
                    className="admin-input w-full"
                  >
                    <option value="INCREASE">Incrementar saldo (+)</option>
                    <option value="DECREASE">Disminuir saldo (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">
                    Monto del ajuste ({activeCurrencyMeta.symbol}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={adjAmountHnl}
                    onChange={(e) => setAdjAmountHnl(e.target.value)}
                    className="admin-input w-full"
                  />
                </div>
              </div>

              <div>
                <label className="block text-stone-400 mb-1">
                  Justificación contable obligatoria (mín. 15 caracteres) *
                </label>
                <textarea
                  rows={3}
                  required
                  value={adjJustification}
                  onChange={(e) => setAdjJustification(e.target.value)}
                  placeholder="Explique la diferencia detectada y el documento de respaldo..."
                  className="admin-input w-full"
                />
              </div>

              <EntityFileField
                label="Respaldo documental del ajuste (opcional)"
                helperText="Resguardo privado (imagen o PDF) vinculado al asiento compensatorio."
                value={{ fileId: adjFileId || null }}
                onChange={(selection) => setAdjFileId(selection.fileId ?? '')}
                allowedCategories={['IMAGE', 'PDF']}
                defaultUploadVisibility="PRIVATE"
                allowExternalUrl={false}
              />

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setAdjustmentTarget(null)}
                  className="rounded-xl border border-stone-700 px-4 py-2 text-warm hover:bg-stone-800 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="rounded-xl bg-amber-400 px-4 py-2 font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
                >
                  {busyAction ? 'Registrando...' : 'Registrar Nota de Ajuste'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODALES TRANSVERSALES DE GOBERNANZA                                   */}
      {/* ===================================================================== */}
      {activePeriodReport && (
        <>
          <StepUpPublishDialog
            open={stepUpDialog.open}
            reportId={activePeriodReport.id}
            reportTitle={`${activePeriodReport.reportCode} · ${activePeriodReport.departmentName}`}
            actionMode={stepUpDialog.mode}
            onClose={() => setStepUpDialog((prev) => ({ ...prev, open: false }))}
            onConfirm={async (stepUpCode) => {
              if (stepUpDialog.directValidateAndPublish) {
                await runFinanceMutation('VALIDATE_AND_PUBLISH', {
                  reportId: activePeriodReport.id,
                  stepUpCode,
                });
              } else {
                await runFinanceMutation('TOGGLE_PUBLISH_L3', {
                  reportId: activePeriodReport.id,
                  publish: stepUpDialog.mode === 'PUBLISH',
                  stepUpCode,
                });
              }
            }}
          />

          <ReportVersionHistoryModal
            open={historyModalOpen}
            domain="FINANCE"
            departmentSlug={activePeriodReport.departmentSlug}
            reportGroupId={activePeriodReport.reportGroupId}
            currentReportCode={activePeriodReport.reportCode}
            defaultCurrencyCode={activeCurrencyCode}
            onClose={() => setHistoryModalOpen(false)}
          />

          <RevisionRequestModal
            open={revisionModalMode !== null}
            mode={revisionModalMode ?? 'REQUEST'}
            reportCode={activePeriodReport.reportCode}
            existingReason={activePeriodReport.revisionReason}
            requestedByName={activePeriodReport.revisionRequestedByName}
            onClose={() => setRevisionModalMode(null)}
            onRequestSubmit={async (reason) => {
              await runFinanceMutation('REQUEST_REVISION', {
                reportId: activePeriodReport.id,
                reason,
              });
            }}
            onResolveSubmit={async (approved, reviewNote) => {
              await runFinanceMutation('RESOLVE_REVISION', {
                reportId: activePeriodReport.id,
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