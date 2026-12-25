import crypto from 'node:crypto';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  DepartmentalGovernancePolicy,
  normalizeDepartmentSlug,
} from '../../../src/lib/governance/departmentalGovernancePolicy';
import {
  GovernanceHttpError,
  appendReportAuditAndSecurityLog,
  extractEventIdentity,
  governanceDdb,
  handleSharedGovernanceLifecycle,
  handleSharedGovernanceQuery,
  parseJsonObject,
  resolveGovernanceActor,
  syncProtectedFileReferences,
  toReportTarget,
  type AppSyncLambdaEvent,
  type GovernanceRuntimeEnv,
} from '../_shared/governance-engine';

const ENV: GovernanceRuntimeEnv = {
  domain: 'ACTIVITY',
  reportTable: process.env.DEPARTMENT_ACTIVITY_REPORT_TABLE ?? '',
  suggestionTable: process.env.REPORT_DRAFT_SUGGESTION_TABLE ?? '',
  auditEventTable: process.env.REPORT_AUDIT_EVENT_TABLE ?? '',
  userProfileTable: process.env.USER_PROFILE_TABLE ?? '',
  securityAuditTable: process.env.SECURITY_AUDIT_TABLE ?? '',
  fileReferenceTable: process.env.FILE_REFERENCE_TABLE ?? '',
};

function sanitizeNonNegInt(value: unknown): number {
  const n = Math.floor(Number(value ?? 0));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizeNonNegMoney(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100) / 100;
}

function computeRetentionPercent(retained: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((Math.min(retained, total) / total) * 1000) / 10;
}

function parseSectionsRecord(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  try {
    const parsed: unknown = JSON.parse(String(raw ?? '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function extractActivitySummaryFromSections(sections: Record<string, unknown>) {
  const s1 = (sections.section1 ?? {}) as Record<string, unknown>;
  const s4 = (sections.section4 ?? {}) as Record<string, unknown>;
  const s6 = (sections.section6 ?? {}) as Record<string, unknown>;
  const s7 = (sections.section7 ?? {}) as Record<string, unknown>;
  const s8 = (sections.section8 ?? {}) as Record<string, unknown>;

  const activityTitle = String(s1.activityName ?? '').trim().slice(0, 200);
  const activityType = String(s1.activityType ?? 'ACTIVIDAD_MINISTERIAL')
    .trim()
    .slice(0, 100);
  const activityDate = String(s1.activityDate ?? '').trim();

  const totalAttendance = sanitizeNonNegInt(s4.totalAttendance);
  const newConvertsCount = sanitizeNonNegInt(s4.newConvertsCount);
  const reconciliationsCount = sanitizeNonNegInt(s4.reconciliationsCount);
  const baptizedCount = sanitizeNonNegInt(s4.baptizedCount);
  const totalExpensesHnl = Boolean(s6.hasBudget) ? sanitizeNonNegMoney(s6.executedExpense) : 0;
  const pendingFollowUpsCount =
    Boolean(s8.requiresPastoralFollowUp) && !Boolean(s8.completed) ? 1 : 0;

  const evidenceFileIds: string[] = [];
  if (Array.isArray(s7.photos)) {
    for (const p of s7.photos) {
      if (p && typeof p === 'object' && typeof (p as Record<string, unknown>).fileId === 'string') {
        evidenceFileIds.push(String((p as Record<string, unknown>).fileId));
      }
    }
  }
  if (Array.isArray(s7.supportingDocuments)) {
    for (const d of s7.supportingDocuments) {
      if (d && typeof d === 'object' && typeof (d as Record<string, unknown>).fileId === 'string') {
        evidenceFileIds.push(String((d as Record<string, unknown>).fileId));
      }
    }
  }
  if (s7.attendanceListFile && typeof s7.attendanceListFile === 'object') {
    const fid = (s7.attendanceListFile as Record<string, unknown>).fileId;
    if (typeof fid === 'string' && fid) evidenceFileIds.push(fid);
  }
  if (s7.programFile && typeof s7.programFile === 'object') {
    const fid = (s7.programFile as Record<string, unknown>).fileId;
    if (typeof fid === 'string' && fid) evidenceFileIds.push(fid);
  }

  return {
    activityTitle,
    activityType,
    activityDate,
    totalAttendance,
    newConvertsCount,
    reconciliationsCount,
    baptizedCount,
    totalExpensesHnl,
    pendingFollowUpsCount,
    evidenceFileIds,
  };
}

function sanitizeActivityForLevel3(item: Record<string, unknown>): Record<string, unknown> {
  const sections = parseSectionsRecord(item.sectionsJson);
  const s5 = (sections.section5 ?? {}) as Record<string, unknown>;
  const s6 = (sections.section6 ?? {}) as Record<string, unknown>;
  const s7 = (sections.section7 ?? {}) as Record<string, unknown>;

  const sanitizedSections: Record<string, unknown> = {
    ...sections,
    section5: {
      ...s5,
      difficultiesFound: '',
      recommendations: '',
    },
    section6: {
      hasBudget: false,
      currencyCode: String(s6.currencyCode ?? 'HNL'),
      approvedBudget: 0,
      incomeContributions: 0,
      executedExpense: 0,
      donationsReceived: 0,
      expenseDetails: '',
      economicNotes: '',
    },
    section7: {
      ...s7,
      attendanceListFile: null,
    },
    section8: {
      requiresPastoralFollowUp: false,
      responsibleName: '',
      plannedDate: '',
      followUpAction: '',
      pastoralRecommendations: '',
      completed: false,
    },
  };

  return {
    ...item,
    totalExpensesHnl: 0,
    pendingFollowUpsCount: 0,
    sectionsJson: JSON.stringify(sanitizedSections),
  };
}

function buildActivityHashInput(report: Record<string, unknown>): Record<string, unknown> {
  return {
    reportId: String(report.id ?? ''),
    reportGroupId: String(report.reportGroupId ?? ''),
    versionNumber: Number(report.versionNumber ?? 1),
    departmentId: String(report.departmentId ?? ''),
    departmentSlug: String(report.departmentSlug ?? ''),
    periodYear: Number(report.periodYear ?? 0),
    periodMonth: Number(report.periodMonth ?? 0),
    activityDate: String(report.activityDate ?? ''),
    activityTitle: String(report.activityTitle ?? ''),
    activityType: String(report.activityType ?? ''),
    totalAttendance: Number(report.totalAttendance ?? 0),
    newConvertsCount: Number(report.newConvertsCount ?? 0),
    reconciliationsCount: Number(report.reconciliationsCount ?? 0),
    baptizedCount: Number(report.baptizedCount ?? 0),
    totalExpensesHnl: Number(report.totalExpensesHnl ?? 0),
    pendingFollowUpsCount: Number(report.pendingFollowUpsCount ?? 0),
    sectionsJson: String(report.sectionsJson ?? '{}'),
  };
}

export const handler = async (event: AppSyncLambdaEvent) => {
  try {
    const fieldName = event.info?.fieldName ?? '';
    const action = String(event.arguments?.action ?? '').trim();
    if (!action) {
      throw new GovernanceHttpError(400, 'Acción requerida.');
    }

    const identity = extractEventIdentity(event);
    const actor = await resolveGovernanceActor(ENV, identity);

    // =========================================================
    // CONSULTAS (QUERY)
    // =========================================================
    if (fieldName === 'activityGovernanceQuery') {
      const queryParams = parseJsonObject(event.arguments?.paramsJson);

      if (action === 'LIST_CONTAINER_ACTIVITIES') {
        const departmentId =
          typeof queryParams.departmentId === 'string' ? queryParams.departmentId.trim() : null;
        const departmentSlug = normalizeDepartmentSlug(
          typeof queryParams.departmentSlug === 'string' ? queryParams.departmentSlug : ''
        );

        if (!departmentSlug && !departmentId) {
          throw new GovernanceHttpError(400, 'departmentId o departmentSlug es obligatorio.');
        }

        if (
          !DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, {
            departmentId,
            departmentSlug,
          })
        ) {
          throw new GovernanceHttpError(
            403,
            'Sin acceso a los informes de actividades de este departamento.'
          );
        }

        if (!departmentSlug) {
          throw new GovernanceHttpError(400, 'departmentSlug es obligatorio para listar actividades.');
        }

        const res = await governanceDdb.send(
          new QueryCommand({
            TableName: ENV.reportTable,
            IndexName: 'activityByDeptDate',
            KeyConditionExpression: 'departmentSlug = :slug',
            ExpressionAttributeValues: { ':slug': departmentSlug },
            ScanIndexForward: false,
          })
        );

        const canSeeDrafts = DepartmentalGovernancePolicy.canViewDraft(
          actor,
          { departmentId, departmentSlug },
          'ACTIVITY'
        );

        const items = (res.Items ?? []).filter((item) => {
          if (item.churchId !== actor.churchId || item.isLatestInGroup !== true) return false;
          if (departmentId && item.departmentId && String(item.departmentId) !== departmentId) {
            return false;
          }
          if (!canSeeDrafts && String(item.governanceLevel ?? 'DRAFT') === 'DRAFT') {
            return false;
          }
          return true;
        });

        return {
          ok: true,
          dataJson: JSON.stringify({ items }),
          message: 'Informes de actividades cargados.',
        };
      }

      if (action === 'GET_GLOBAL_ANALYTICS') {
        const filterYear = Number(queryParams.year ?? 0);
        const filterMonth = Number(queryParams.month ?? 0);
        const filterType =
          typeof queryParams.activityType === 'string' ? queryParams.activityType.trim() : '';
        const filterSearch =
          typeof queryParams.search === 'string' ? queryParams.search.trim().toLowerCase() : '';
        const filterDepts = Array.isArray(queryParams.departmentSlugs)
          ? new Set(queryParams.departmentSlugs.map((s) => normalizeDepartmentSlug(String(s))))
          : null;

        const res = await governanceDdb.send(
          new QueryCommand({
            TableName: ENV.reportTable,
            IndexName: 'activityByChurchGovernance',
            KeyConditionExpression: 'churchId = :cid AND governanceLevel = :lvl',
            ExpressionAttributeValues: {
              ':cid': actor.churchId,
              ':lvl': 'PUBLISHED',
            },
          })
        );

        const filtered = (res.Items ?? []).filter((item) => {
          if (item.isLatestInGroup !== true) return false;
          if (filterYear > 0 && Number(item.periodYear ?? 0) !== filterYear) return false;
          if (filterMonth > 0 && Number(item.periodMonth ?? 0) !== filterMonth) return false;
          if (filterType && String(item.activityType ?? '') !== filterType) return false;

          const slug = normalizeDepartmentSlug(String(item.departmentSlug ?? ''));
          if (filterDepts && filterDepts.size > 0 && !filterDepts.has(slug)) return false;

          if (filterSearch) {
            const title = String(item.activityTitle ?? '').toLowerCase();
            const code = String(item.reportCode ?? '').toLowerCase();
            const deptName = String(item.departmentName ?? '').toLowerCase();
            if (
              !title.includes(filterSearch) &&
              !code.includes(filterSearch) &&
              !deptName.includes(filterSearch)
            ) {
              return false;
            }
          }
          return true;
        });

        const totals = {
          reportsCount: 0,
          totalAttendance: 0,
          adultsCount: 0,
          youthCount: 0,
          teensCount: 0,
          childrenCount: 0,
          newVisitorsCount: 0,
          retainedVisitorsCount: 0,
          visitorRetentionRate: 0,
          newConvertsCount: 0,
          retainedConvertsCount: 0,
          convertRetentionRate: 0,
          reconciliationsCount: 0,
          retainedReconciliationsCount: 0,
          reconciliationRetentionRate: 0,
          baptizedCount: 0,
        };

        const byDeptMap = new Map<
          string,
          typeof totals & { departmentSlug: string; departmentName: string }
        >();

        for (const item of filtered) {
          const sections = parseSectionsRecord(item.sectionsJson);
          const s4 = (sections.section4 ?? {}) as Record<string, unknown>;

          const slug = normalizeDepartmentSlug(String(item.departmentSlug ?? 'general'));
          const deptName = String(item.departmentName ?? slug);

          const att = sanitizeNonNegInt(item.totalAttendance ?? s4.totalAttendance);
          const adults = sanitizeNonNegInt(s4.adultsCount);
          const youth = sanitizeNonNegInt(s4.youthCount);
          const teens = sanitizeNonNegInt(s4.teensCount);
          const children = sanitizeNonNegInt(s4.childrenCount);
          const newVis = sanitizeNonNegInt(s4.newVisitorsCount);
          const retVis = sanitizeNonNegInt(s4.retainedVisitorsCount);
          const newConv = sanitizeNonNegInt(item.newConvertsCount ?? s4.newConvertsCount);
          const retConv = sanitizeNonNegInt(s4.retainedConvertsCount);
          const recon = sanitizeNonNegInt(item.reconciliationsCount ?? s4.reconciliationsCount);
          const retRecon = sanitizeNonNegInt(s4.retainedReconciliationsCount);
          const bap = sanitizeNonNegInt(item.baptizedCount ?? s4.baptizedCount);

          totals.reportsCount += 1;
          totals.totalAttendance += att;
          totals.adultsCount += adults;
          totals.youthCount += youth;
          totals.teensCount += teens;
          totals.childrenCount += children;
          totals.newVisitorsCount += newVis;
          totals.retainedVisitorsCount += retVis;
          totals.newConvertsCount += newConv;
          totals.retainedConvertsCount += retConv;
          totals.reconciliationsCount += recon;
          totals.retainedReconciliationsCount += retRecon;
          totals.baptizedCount += bap;

          let deptRow = byDeptMap.get(slug);
          if (!deptRow) {
            deptRow = {
              departmentSlug: slug,
              departmentName: deptName,
              reportsCount: 0,
              totalAttendance: 0,
              adultsCount: 0,
              youthCount: 0,
              teensCount: 0,
              childrenCount: 0,
              newVisitorsCount: 0,
              retainedVisitorsCount: 0,
              visitorRetentionRate: 0,
              newConvertsCount: 0,
              retainedConvertsCount: 0,
              convertRetentionRate: 0,
              reconciliationsCount: 0,
              retainedReconciliationsCount: 0,
              reconciliationRetentionRate: 0,
              baptizedCount: 0,
            };
            byDeptMap.set(slug, deptRow);
          }

          deptRow.reportsCount += 1;
          deptRow.totalAttendance += att;
          deptRow.adultsCount += adults;
          deptRow.youthCount += youth;
          deptRow.teensCount += teens;
          deptRow.childrenCount += children;
          deptRow.newVisitorsCount += newVis;
          deptRow.retainedVisitorsCount += retVis;
          deptRow.newConvertsCount += newConv;
          deptRow.retainedConvertsCount += retConv;
          deptRow.reconciliationsCount += recon;
          deptRow.retainedReconciliationsCount += retRecon;
          deptRow.baptizedCount += bap;
        }

        totals.visitorRetentionRate = computeRetentionPercent(
          totals.retainedVisitorsCount,
          totals.newVisitorsCount
        );
        totals.convertRetentionRate = computeRetentionPercent(
          totals.retainedConvertsCount,
          totals.newConvertsCount
        );
        totals.reconciliationRetentionRate = computeRetentionPercent(
          totals.retainedReconciliationsCount,
          totals.reconciliationsCount
        );

        const byDepartment = Array.from(byDeptMap.values())
          .map((row) => ({
            ...row,
            visitorRetentionRate: computeRetentionPercent(
              row.retainedVisitorsCount,
              row.newVisitorsCount
            ),
            convertRetentionRate: computeRetentionPercent(
              row.retainedConvertsCount,
              row.newConvertsCount
            ),
            reconciliationRetentionRate: computeRetentionPercent(
              row.retainedReconciliationsCount,
              row.reconciliationsCount
            ),
          }))
          .sort((a, b) => b.totalAttendance - a.totalAttendance);

        return {
          ok: true,
          dataJson: JSON.stringify({ totals, byDepartment }),
          message: 'Consolidado global calculado.',
        };
      }

      const sharedQueryResult = await handleSharedGovernanceQuery({
        env: ENV,
        actor,
        action,
        queryParams,
        churchGovernanceIndex: 'activityByChurchGovernance',
        sanitizePublishedItemExtra: sanitizeActivityForLevel3,
      });

      if (sharedQueryResult) {
        return {
          ok: true,
          dataJson: JSON.stringify(sharedQueryResult),
          message: 'Consulta ejecutada correctamente.',
        };
      }

      throw new GovernanceHttpError(400, `Consulta de actividades no soportada: ${action}`);
    }

    // =========================================================
    // MUTACIONES (MUTATION)
    // =========================================================
    const payload = parseJsonObject(event.arguments?.payloadJson);
    const now = new Date().toISOString();

    if (action === 'SAVE_ACTIVITY_DRAFT') {
      const existingReportId =
        typeof payload.reportId === 'string' && payload.reportId.trim()
          ? payload.reportId.trim()
          : null;

      const departmentId = String(payload.departmentId ?? '').trim();
      const departmentSlug = normalizeDepartmentSlug(
        typeof payload.departmentSlug === 'string' ? payload.departmentSlug : ''
      );
      const departmentName = String(payload.departmentName ?? '').trim();

      if (!departmentId || !departmentSlug || !departmentName) {
        throw new GovernanceHttpError(
          400,
          'departmentId, departmentSlug y departmentName son obligatorios.'
        );
      }

      const sectionsObj =
        payload.sections && typeof payload.sections === 'object'
          ? parseSectionsRecord(payload.sections)
          : parseSectionsRecord(payload.sectionsJson);

      const extracted = extractActivitySummaryFromSections(sectionsObj);
      const activityDate = extracted.activityDate || String(payload.activityDate ?? '').trim();
      const activityTitle =
        extracted.activityTitle || String(payload.activityTitle ?? '').trim().slice(0, 200);
      const activityType =
        extracted.activityType ||
        String(payload.activityType ?? 'ACTIVIDAD_MINISTERIAL').trim().slice(0, 100);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(activityDate)) {
        throw new GovernanceHttpError(400, 'La fecha de la actividad debe tener formato YYYY-MM-DD.');
      }
      if (activityTitle.length < 3) {
        throw new GovernanceHttpError(400, 'El nombre de la actividad debe tener al menos 3 caracteres.');
      }

      const [yrStr, moStr] = activityDate.split('-');
      const periodYear = Number(yrStr);
      const periodMonth = Number(moStr);
      const sectionsJson = JSON.stringify(sectionsObj);

      if (existingReportId) {
        const existingRes = await governanceDdb.send(
          new GetCommand({ TableName: ENV.reportTable, Key: { id: existingReportId } })
        );
        const existing = existingRes.Item;
        if (!existing || existing.churchId !== actor.churchId) {
          throw new GovernanceHttpError(404, 'Borrador de actividad no encontrado.');
        }

        const target = toReportTarget(existing);
        if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, 'ACTIVITY', target)) {
          throw new GovernanceHttpError(
            403,
            'Solo el Operativo con permiso ✦ ACT puede editar este borrador.'
          );
        }

        await governanceDdb.send(
          new UpdateCommand({
            TableName: ENV.reportTable,
            Key: { id: existingReportId },
            ConditionExpression: 'governanceLevel = :draft',
            UpdateExpression: `
              SET periodYear = :yr,
                  periodMonth = :mo,
                  activityDate = :adate,
                  activityTitle = :atitle,
                  activityType = :atype,
                  totalAttendance = :att,
                  newConvertsCount = :conv,
                  reconciliationsCount = :rec,
                  baptizedCount = :bap,
                  totalExpensesHnl = :exp,
                  pendingFollowUpsCount = :fol,
                  sectionsJson = :sec,
                  updatedAt = :now
            `,
            ExpressionAttributeValues: {
              ':draft': 'DRAFT',
              ':yr': periodYear,
              ':mo': periodMonth,
              ':adate': activityDate,
              ':atitle': activityTitle,
              ':atype': activityType,
              ':att': extracted.totalAttendance,
              ':conv': extracted.newConvertsCount,
              ':rec': extracted.reconciliationsCount,
              ':bap': extracted.baptizedCount,
              ':exp': extracted.totalExpensesHnl,
              ':fol': extracted.pendingFollowUpsCount,
              ':sec': sectionsJson,
              ':now': now,
            },
          })
        );

        if (extracted.evidenceFileIds.length > 0) {
          await syncProtectedFileReferences({
            env: ENV,
            actor,
            entityId: existingReportId,
            entityLabel: `${departmentName} · ${activityTitle}`,
            fileIds: extracted.evidenceFileIds,
          });
        }

        await appendReportAuditAndSecurityLog({
          env: ENV,
          actor,
          identity,
          reportId: existingReportId,
          reportGroupId: String(existing.reportGroupId ?? ''),
          departmentSlug: target.departmentSlug,
          versionNumber: Number(existing.versionNumber ?? 1),
          action: 'ACTIVITY_DRAFT_UPDATED',
          details: `Borrador de actividad actualizado: "${activityTitle}" (${activityDate}).`,
        });

        return {
          ok: true,
          dataJson: JSON.stringify({
            reportId: existingReportId,
            report: {
              ...existing,
              periodYear,
              periodMonth,
              activityDate,
              activityTitle,
              activityType,
              totalAttendance: extracted.totalAttendance,
              newConvertsCount: extracted.newConvertsCount,
              reconciliationsCount: extracted.reconciliationsCount,
              baptizedCount: extracted.baptizedCount,
              totalExpensesHnl: extracted.totalExpensesHnl,
              pendingFollowUpsCount: extracted.pendingFollowUpsCount,
              sectionsJson,
              updatedAt: now,
            },
          }),
          message: 'Borrador de actividad actualizado.',
        };
      }

      if (
        !DepartmentalGovernancePolicy.canEditDraft(
          actor,
          { departmentId, departmentSlug },
          'ACTIVITY'
        )
      ) {
        throw new GovernanceHttpError(
          403,
          'Solo el Operativo con permiso ✦ ACT de este departamento puede crear informes de actividades.'
        );
      }

      const reportId = crypto.randomUUID();
      const reportGroupId = crypto.randomUUID();
      const compactDate = activityDate.replace(/-/g, '');
      const reportCode = `ACT-${departmentSlug.toUpperCase().slice(0, 10)}-${compactDate}-${reportId.slice(0, 4).toUpperCase()}-V1`;

      const item: Record<string, unknown> = {
        id: reportId,
        churchId: actor.churchId,
        departmentId,
        departmentSlug,
        departmentName,
        periodYear,
        periodMonth,
        activityDate,
        activityTitle,
        activityType,
        reportCode,
        reportGroupId,
        versionNumber: 1,
        previousVersionId: null,
        isLatestInGroup: true,
        governanceLevel: 'DRAFT',
        totalAttendance: extracted.totalAttendance,
        newConvertsCount: extracted.newConvertsCount,
        reconciliationsCount: extracted.reconciliationsCount,
        baptizedCount: extracted.baptizedCount,
        totalExpensesHnl: extracted.totalExpensesHnl,
        pendingFollowUpsCount: extracted.pendingFollowUpsCount,
        sectionsJson,
        integrityHash: null,
        createdByUserId: actor.userId,
        createdByName: actor.fullName,
        createdByRole: actor.baseRole,
        createdAt: now,
        updatedAt: now,
        revisionRequestStatus: 'NONE',
      };

      await governanceDdb.send(
        new PutCommand({
          TableName: ENV.reportTable,
          Item: item,
          ConditionExpression: 'attribute_not_exists(id)',
        })
      );

      if (extracted.evidenceFileIds.length > 0) {
        await syncProtectedFileReferences({
          env: ENV,
          actor,
          entityId: reportId,
          entityLabel: `${departmentName} · ${activityTitle}`,
          fileIds: extracted.evidenceFileIds,
        });
      }

      await appendReportAuditAndSecurityLog({
        env: ENV,
        actor,
        identity,
        reportId,
        reportGroupId,
        departmentSlug,
        versionNumber: 1,
        action: 'ACTIVITY_DRAFT_CREATED',
        details: `Borrador de actividad creado: "${activityTitle}" (${activityDate}) por ${actor.fullName}.`,
      });

      return {
        ok: true,
        dataJson: JSON.stringify({ reportId, report: item }),
        message: 'Borrador de actividad guardado correctamente.',
      };
    }

    if (action === 'SET_DRAFT_ARCHIVED') {
      const reportId = String(payload.reportId ?? '').trim();
      const archived = Boolean(payload.archived);
      if (!reportId) {
        throw new GovernanceHttpError(400, 'reportId es obligatorio.');
      }

      const existingRes = await governanceDdb.send(
        new GetCommand({ TableName: ENV.reportTable, Key: { id: reportId } })
      );
      const existing = existingRes.Item;
      if (!existing || existing.churchId !== actor.churchId) {
        throw new GovernanceHttpError(404, 'Borrador no encontrado.');
      }

      const target = toReportTarget(existing);
      if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, 'ACTIVITY', target)) {
        throw new GovernanceHttpError(
          403,
          'Solo el Operativo con permiso ✦ ACT puede archivar o reactivar este borrador.'
        );
      }

      const sections = parseSectionsRecord(existing.sectionsJson);
      sections.archivedDraft = archived;

      await governanceDdb.send(
        new UpdateCommand({
          TableName: ENV.reportTable,
          Key: { id: reportId },
          ConditionExpression: 'governanceLevel = :draft',
          UpdateExpression: 'SET sectionsJson = :sec, updatedAt = :now',
          ExpressionAttributeValues: {
            ':draft': 'DRAFT',
            ':sec': JSON.stringify(sections),
            ':now': now,
          },
        })
      );

      await appendReportAuditAndSecurityLog({
        env: ENV,
        actor,
        identity,
        reportId,
        reportGroupId: String(existing.reportGroupId ?? ''),
        departmentSlug: target.departmentSlug,
        versionNumber: Number(existing.versionNumber ?? 1),
        action: archived ? 'ACTIVITY_DRAFT_ARCHIVED' : 'ACTIVITY_DRAFT_UNARCHIVED',
        details: archived
          ? `Borrador archivado por ${actor.fullName}.`
          : `Borrador reactivado por ${actor.fullName}.`,
      });

      return {
        ok: true,
        dataJson: JSON.stringify({ reportId, archived }),
        message: archived ? 'Borrador archivado.' : 'Borrador reactivado.',
      };
    }

    if (action === 'DELETE_ACTIVITY_DRAFT') {
      const reportId = String(payload.reportId ?? '').trim();
      if (!reportId) {
        throw new GovernanceHttpError(400, 'reportId es obligatorio.');
      }

      const existingRes = await governanceDdb.send(
        new GetCommand({ TableName: ENV.reportTable, Key: { id: reportId } })
      );
      const existing = existingRes.Item;
      if (!existing || existing.churchId !== actor.churchId) {
        throw new GovernanceHttpError(404, 'Borrador no encontrado.');
      }

      const target = toReportTarget(existing);
      if (
        Number(existing.versionNumber ?? 1) !== 1 ||
        !DepartmentalGovernancePolicy.canEditDraft(actor, target, 'ACTIVITY', target)
      ) {
        throw new GovernanceHttpError(
          403,
          'Solo se pueden eliminar borradores iniciales (v1) en estado DRAFT por su Operativo creador.'
        );
      }

      await governanceDdb.send(
        new DeleteCommand({
          TableName: ENV.reportTable,
          Key: { id: reportId },
          ConditionExpression: 'governanceLevel = :draft',
          ExpressionAttributeValues: { ':draft': 'DRAFT' },
        })
      );

      await appendReportAuditAndSecurityLog({
        env: ENV,
        actor,
        identity,
        reportId,
        reportGroupId: String(existing.reportGroupId ?? ''),
        departmentSlug: target.departmentSlug,
        versionNumber: 1,
        action: 'ACTIVITY_DRAFT_DELETED',
        details: `Borrador inicial eliminado: "${String(existing.activityTitle ?? '')}".`,
      });

      return {
        ok: true,
        dataJson: JSON.stringify({ deletedId: reportId }),
        message: 'Borrador de actividad eliminado.',
      };
    }

    const lifecycleResult = await handleSharedGovernanceLifecycle({
      env: ENV,
      actor,
      identity,
      action,
      payload,
      buildHashInput: buildActivityHashInput,
      onBeforeSendToReview: (report) => {
        if (!String(report.activityTitle ?? '').trim() || !String(report.activityDate ?? '').trim()) {
          throw new GovernanceHttpError(
            400,
            'Complete la fecha y el nombre de la actividad antes de enviarla a revisión.'
          );
        }
      },
      prepareValidatedSectionsJson: (report, mutPayload) => {
        if (
          mutPayload.institutionalSnapshot &&
          typeof mutPayload.institutionalSnapshot === 'object' &&
          !Array.isArray(mutPayload.institutionalSnapshot)
        ) {
          const sections = parseSectionsRecord(report.sectionsJson);
          sections.institutionalSnapshot = mutPayload.institutionalSnapshot;
          return JSON.stringify(sections);
        }
        return null;
      },
    });

    if (lifecycleResult) {
      return {
        ok: true,
        dataJson: JSON.stringify(lifecycleResult),
        message: 'Operación de gobernanza de actividades ejecutada.',
      };
    }

    throw new GovernanceHttpError(400, `Mutación de actividades no soportada: ${action}`);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Error interno en el módulo de actividades departamentales.';
    return {
      ok: false,
      dataJson: null,
      message,
    };
  }
};