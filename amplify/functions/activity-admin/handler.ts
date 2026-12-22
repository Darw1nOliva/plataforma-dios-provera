import crypto from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  appendReportAuditAndSecurityLog,
  extractEventIdentity,
  governanceDdb,
  GovernanceHttpError,
  handleSharedGovernanceLifecycle,
  handleSharedGovernanceQuery,
  parseJsonObject,
  resolveGovernanceActor,
  syncProtectedFileReferences,
  toReportTarget,
  type AppSyncLambdaEvent,
  type GovernanceRuntimeEnv,
} from '../_shared/governance-engine';
import {
  DepartmentalGovernancePolicy,
  normalizeDepartmentSlug,
} from '../../../src/lib/governance/departmentalGovernancePolicy';
import {
  clampText,
  computeRetentionRate,
  parseActivitySectionsSafe,
  sanitizeHttpsUrl,
  type ActivityDepartmentBreakdownRow,
  type ActivityGlobalMetricsTotals,
  type ActivityReportSections,
} from '../../../src/lib/activities/types';

const MAX_SECTIONS_JSON_BYTES = 120_000;

function getEnv(): GovernanceRuntimeEnv {
  return {
    domain: 'ACTIVITY',
    reportTable: process.env.ACTIVITY_REPORT_TABLE ?? '',
    suggestionTable: process.env.SUGGESTION_TABLE ?? '',
    auditEventTable: process.env.AUDIT_EVENT_TABLE ?? '',
    userProfileTable: process.env.USER_PROFILE_TABLE ?? '',
    securityAuditTable: process.env.SECURITY_AUDIT_TABLE ?? '',
    fileReferenceTable: process.env.FILE_REFERENCE_TABLE ?? '',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function collectEvidenceFileIds(sections: ActivityReportSections): string[] {
  const ids: string[] = [];
  for (const photo of sections.section7.photos) {
    if (photo.fileId) ids.push(photo.fileId);
  }
  for (const doc of sections.section7.supportingDocuments) {
    if (doc.fileId) ids.push(doc.fileId);
  }
  if (sections.section7.attendanceListFile?.fileId) {
    ids.push(sections.section7.attendanceListFile.fileId);
  }
  if (sections.section7.programFile?.fileId) {
    ids.push(sections.section7.programFile.fileId);
  }
  return ids;
}

function validateAndComputeKpis(sections: ActivityReportSections) {
  const s4 = sections.section4;

  // Reglas de consistencia de retención (no puede exceder lo registrado)
  if (s4.retainedVisitorsCount > s4.newVisitorsCount) {
    throw new GovernanceHttpError(
      400,
      'Sección 4: Las visitas que siguen asistiendo no pueden superar las visitas nuevas registradas.'
    );
  }
  if (s4.retainedConvertsCount > s4.newConvertsCount) {
    throw new GovernanceHttpError(
      400,
      'Sección 4: Los nuevos aceptos que siguen asistiendo no pueden superar los nuevos aceptos registrados.'
    );
  }
  if (s4.retainedReconciliationsCount > s4.reconciliationsCount) {
    throw new GovernanceHttpError(
      400,
      'Sección 4: Los reconcilios que siguen asistiendo no pueden superar los reconcilios registrados.'
    );
  }

  const ageBreakdownSum =
    s4.adultsCount + s4.youthCount + s4.teensCount + s4.childrenCount;
  const totalAttendance = s4.totalAttendance > 0 ? s4.totalAttendance : ageBreakdownSum;

  const totalExpensesHnl = sections.section6.hasBudget
    ? Math.round(sections.section6.executedExpense * 100) / 100
    : 0;

  const pendingFollowUpsCount =
    sections.section8.requiresPastoralFollowUp && !sections.section8.completed ? 1 : 0;

  return {
    totalAttendance,
    newConvertsCount: s4.newConvertsCount,
    reconciliationsCount: s4.reconciliationsCount,
    baptizedCount: s4.baptizedCount,
    totalExpensesHnl,
    pendingFollowUpsCount,
  };
}

/**
 * SEC-04: Sanitización estricta en servidor para Nivel 3.
 * Oculta economía (Sec. 6), seguimiento pastoral (Sec. 8), dificultades/recomendaciones internas (Sec. 5),
 * observaciones internas (Sec. 9), lista nominativa y evidencias sin autorización de uso.
 */
function sanitizePublishedActivityRecord(
  item: Record<string, unknown>
): Record<string, unknown> {
  const sections = parseActivitySectionsSafe(
    typeof item.sectionsJson === 'string' ? item.sectionsJson : '{}'
  );

  const authorized = sections.section7.mediaUsageAuthorized;

  const sanitizedSections: ActivityReportSections = {
    ...sections,
    section5: {
      ...sections.section5,
      difficultiesFound: '',
      recommendations: '',
    },
    section6: {
      hasBudget: false,
      currencyCode: sections.section6.currencyCode,
      approvedBudget: 0,
      incomeContributions: 0,
      executedExpense: 0,
      donationsReceived: 0,
      expenseDetails: '',
      economicNotes: '',
    },
    section7: {
      hasEvidence: authorized && sections.section7.hasEvidence,
      photos: authorized ? sections.section7.photos : [],
      videoLinks: authorized ? sections.section7.videoLinks : [],
      supportingDocuments: [],
      attendanceListFile: null,
      programFile: authorized ? sections.section7.programFile : null,
      evidenceResponsible: '',
      evidenceDate: sections.section7.evidenceDate,
      evidenceDescription: authorized ? sections.section7.evidenceDescription : '',
      mediaUsageAuthorized: authorized,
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
      ...sections.section9,
      additionalObservations: '',
    },
  };

  return {
    ...item,
    totalExpensesHnl: 0,
    pendingFollowUpsCount: 0,
    sectionsJson: JSON.stringify(sanitizedSections),
  };
}

function createEmptyTotals(): ActivityGlobalMetricsTotals {
  return {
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
    prayerRequestsCount: 0,
    baptizedCount: 0,
  };
}

function finalizeRates(t: ActivityGlobalMetricsTotals): ActivityGlobalMetricsTotals {
  return {
    ...t,
    visitorRetentionRate: computeRetentionRate(t.retainedVisitorsCount, t.newVisitorsCount),
    convertRetentionRate: computeRetentionRate(t.retainedConvertsCount, t.newConvertsCount),
    reconciliationRetentionRate: computeRetentionRate(
      t.retainedReconciliationsCount,
      t.reconciliationsCount
    ),
  };
}

function assertNotArchivedDraft(report: Record<string, unknown>): ActivityReportSections {
  const sections = parseActivitySectionsSafe(
    typeof report.sectionsJson === 'string' ? report.sectionsJson : '{}'
  );
  if (sections.archivedDraft) {
    throw new GovernanceHttpError(
      400,
      'Este borrador está archivado. Reactívelo antes de enviarlo a revisión o validarlo.'
    );
  }
  return sections;
}

export const handler = async (event: AppSyncLambdaEvent) => {
  const env = getEnv();
  try {
    const identity = extractEventIdentity(event);
    const actor = await resolveGovernanceActor(env, identity);
    const fieldName = String(event.info?.fieldName ?? '');
    const args = event.arguments ?? {};
    const action = String(args.action ?? '');

    if (fieldName === 'activityGovernanceQuery') {
      const params = parseJsonObject(args.paramsJson);
      const shared = await handleSharedGovernanceQuery({
        env,
        actor,
        action,
        queryParams: params,
        churchGovernanceIndex: 'activityByChurchGovernance',
        sanitizePublishedItemExtra: sanitizePublishedActivityRecord,
      });
      if (shared) {
        return { ok: true, dataJson: JSON.stringify(shared), message: 'OK' };
      }

      if (action === 'LIST_CONTAINER_ACTIVITIES') {
        const departmentSlug = normalizeDepartmentSlug(
          typeof params.departmentSlug === 'string' ? params.departmentSlug : ''
        );
        if (!DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, departmentSlug)) {
          throw new GovernanceHttpError(403, 'Sin acceso a este contenedor departamental.');
        }

        const res = await governanceDdb.send(
          new QueryCommand({
            TableName: env.reportTable,
            IndexName: 'activityByDeptDate',
            KeyConditionExpression: 'departmentSlug = :slug',
            ExpressionAttributeValues: { ':slug': departmentSlug },
            ScanIndexForward: false,
          })
        );

        const items = (res.Items ?? []).filter(
          (r) => r.churchId === actor.churchId && r.isLatestInGroup === true
        );
        return { ok: true, dataJson: JSON.stringify({ items }), message: 'OK' };
      }

      if (action === 'GET_GLOBAL_ANALYTICS') {
        const res = await governanceDdb.send(
          new QueryCommand({
            TableName: env.reportTable,
            IndexName: 'activityByChurchGovernance',
            KeyConditionExpression: 'churchId = :cid AND governanceLevel = :lvl',
            ExpressionAttributeValues: {
              ':cid': actor.churchId,
              ':lvl': 'PUBLISHED',
            },
          })
        );

        const filterYear = Number(params.year ?? 0) || null;
        const filterMonth = Number(params.month ?? 0) || null;
        const filterActivityType =
          typeof params.activityType === 'string' ? params.activityType.trim().slice(0, 100) : '';
        const filterSearch =
          typeof params.search === 'string'
            ? params.search.trim().toLowerCase().slice(0, 120)
            : '';
        const filterDepartments = Array.isArray(params.departmentSlugs)
          ? new Set(
              params.departmentSlugs
                .slice(0, 50)
                .map((d) => normalizeDepartmentSlug(String(d)))
                .filter(Boolean)
            )
          : null;

        const filteredItems = (res.Items ?? [])
          .filter((item) => item.isLatestInGroup === true)
          .filter((item) => {
            if (filterYear && Number(item.periodYear) !== filterYear) return false;
            if (filterMonth && Number(item.periodMonth) !== filterMonth) return false;
            if (filterActivityType && String(item.activityType ?? '') !== filterActivityType) {
              return false;
            }
            if (
              filterDepartments &&
              filterDepartments.size > 0 &&
              !filterDepartments.has(normalizeDepartmentSlug(String(item.departmentSlug ?? '')))
            ) {
              return false;
            }
            if (filterSearch) {
              const hay = `${String(item.activityTitle ?? '')} ${String(item.departmentName ?? '')} ${String(item.reportCode ?? '')}`.toLowerCase();
              if (!hay.includes(filterSearch)) return false;
            }
            return true;
          });

        const totals = createEmptyTotals();
        const deptMap = new Map<string, ActivityDepartmentBreakdownRow>();

        for (const item of filteredItems) {
          const s4 = parseActivitySectionsSafe(
            typeof item.sectionsJson === 'string' ? item.sectionsJson : '{}'
          ).section4;
          const attendance = Number(item.totalAttendance ?? 0) || s4.totalAttendance;

          const slug = String(item.departmentSlug ?? '');
          const name = String(item.departmentName ?? slug);
          const row = deptMap.get(slug) ?? {
            departmentSlug: slug,
            departmentName: name,
            ...createEmptyTotals(),
          };

          const accumulate = (target: ActivityGlobalMetricsTotals) => {
            target.reportsCount += 1;
            target.totalAttendance += attendance;
            target.adultsCount += s4.adultsCount;
            target.youthCount += s4.youthCount;
            target.teensCount += s4.teensCount;
            target.childrenCount += s4.childrenCount;
            target.newVisitorsCount += s4.newVisitorsCount;
            target.retainedVisitorsCount += s4.retainedVisitorsCount;
            target.newConvertsCount += s4.newConvertsCount;
            target.retainedConvertsCount += s4.retainedConvertsCount;
            target.reconciliationsCount += s4.reconciliationsCount;
            target.retainedReconciliationsCount += s4.retainedReconciliationsCount;
            target.prayerRequestsCount += s4.prayerRequestsCount;
            target.baptizedCount += s4.baptizedCount;
          };

          accumulate(totals);
          accumulate(row);
          deptMap.set(slug, row);
        }

        const byDepartment = Array.from(deptMap.values())
          .map((row) => ({ ...row, ...finalizeRates(row) }))
          .sort((a, b) => b.totalAttendance - a.totalAttendance);

        // SEC-07: Devolver solo agregados (totals + byDepartment) sin payload redundante de items
        return {
          ok: true,
          dataJson: JSON.stringify({
            totals: finalizeRates(totals),
            byDepartment,
          }),
          message: 'OK',
        };
      }

      throw new GovernanceHttpError(400, `Consulta de actividades no soportada: ${action}`);
    }

    if (fieldName === 'activityGovernanceMutation') {
      const payload = parseJsonObject(args.payloadJson);

      const sharedResult = await handleSharedGovernanceLifecycle({
        env,
        actor,
        identity,
        action,
        payload,
        buildHashInput: (r) => ({
          reportGroupId: r.reportGroupId,
          versionNumber: r.versionNumber,
          departmentSlug: r.departmentSlug,
          activityDate: r.activityDate,
          activityTitle: r.activityTitle,
          totalAttendance: r.totalAttendance,
          totalExpensesHnl: r.totalExpensesHnl,
          sectionsJson: r.sectionsJson,
        }),
        onBeforeSendToReview: (r) => {
          // SEC-05: Impedir envío a revisión de borradores archivados
          assertNotArchivedDraft(r);
        },
        onBeforeValidate: (r) => {
          // SEC-05: Impedir validación de borradores archivados
          const sections = assertNotArchivedDraft(r);
          if (
            !sections.section1.activityName.trim() ||
            !sections.section1.activityType.trim() ||
            !sections.section1.activityDate.trim() ||
            !sections.section1.responsibleName.trim() ||
            !sections.section1.location.trim()
          ) {
            throw new GovernanceHttpError(
              400,
              'Sección 1 incompleta: complete nombre, tipo, fecha, responsable y lugar.'
            );
          }
          if (!sections.section2.generalObjectiveAndPurpose.trim()) {
            throw new GovernanceHttpError(
              400,
              'Sección 2 incompleta: registre el objetivo general y propósito espiritual.'
            );
          }
          if (!sections.section3.executionSummary.trim()) {
            throw new GovernanceHttpError(
              400,
              'Sección 3 incompleta: registre el resumen del desarrollo ejecutado.'
            );
          }
          if (!sections.section5.mainAchievements.trim()) {
            throw new GovernanceHttpError(
              400,
              'Sección 5 incompleta: registre los principales logros y frutos.'
            );
          }
          validateAndComputeKpis(sections);
          if (!sections.section9.truthfulnessDeclaration) {
            throw new GovernanceHttpError(
              400,
              'Debe aceptar la Declaración de Veracidad (Sección 9) antes de validar.'
            );
          }
        },
        prepareValidatedSectionsJson: (r, p) => {
          if (!isRecord(p.institutionalSnapshot)) return null;
          const sections = parseActivitySectionsSafe(
            typeof r.sectionsJson === 'string' ? r.sectionsJson : '{}'
          );
          const snap = p.institutionalSnapshot;
          // SEC-03: Sanitizar campos, fijar departmentName desde servidor y validar logoUrl https://
          sections.institutionalSnapshot = {
            capturedAt: new Date().toISOString(),
            churchName: clampText(snap.churchName, 200),
            churchCity: clampText(snap.churchCity, 160),
            logoUrl: sanitizeHttpsUrl(snap.logoUrl),
            departmentName: clampText(r.departmentName ?? r.departmentSlug, 160),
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
          };
          sections.archivedDraft = false;
          return JSON.stringify(sections);
        },
      });

      if (sharedResult) {
        return { ok: true, dataJson: JSON.stringify(sharedResult), message: 'Operación completada.' };
      }

      if (action === 'SET_DRAFT_ARCHIVED') {
        const reportId = String(payload.reportId ?? '');
        const archived = Boolean(payload.archived);
        const existingRes = await governanceDdb.send(
          new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
        );
        const existing = existingRes.Item;
        if (!existing || existing.churchId !== actor.churchId) {
          throw new GovernanceHttpError(404, 'Informe de actividad no encontrado.');
        }
        const target = toReportTarget(existing);
        if (
          !DepartmentalGovernancePolicy.canEditDraft(
            actor,
            target.departmentSlug,
            'ACTIVITY',
            target
          )
        ) {
          throw new GovernanceHttpError(
            403,
            'Solo se pueden archivar o reactivar informes en estado Borrador.'
          );
        }

        const sections = parseActivitySectionsSafe(
          typeof existing.sectionsJson === 'string' ? existing.sectionsJson : '{}'
        );
        sections.archivedDraft = archived;
        const now = new Date().toISOString();

        // SEC-02: ConditionExpression atómica para impedir modificar informes ya validados (anti-TOCTOU)
        await governanceDdb.send(
          new UpdateCommand({
            TableName: env.reportTable,
            Key: { id: String(existing.id) },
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
          env,
          actor,
          identity,
          reportId: String(existing.id),
          reportGroupId: String(existing.reportGroupId ?? ''),
          departmentSlug: target.departmentSlug,
          versionNumber: Number(existing.versionNumber ?? 1),
          action: archived ? 'DRAFT_ARCHIVED' : 'DRAFT_RESTORED',
          details: archived
            ? `Borrador archivado por ${actor.fullName} (${actor.baseRole}).`
            : `Borrador reactivado por ${actor.fullName} (${actor.baseRole}).`,
        });

        return {
          ok: true,
          dataJson: JSON.stringify({ reportId: String(existing.id), archivedDraft: archived }),
          message: archived ? 'Borrador archivado.' : 'Borrador reactivado.',
        };
      }

      if (action === 'SAVE_ACTIVITY_DRAFT') {
        const now = new Date().toISOString();
        const rawSections = isRecord(payload.sections) ? payload.sections : {};
        const sections = parseActivitySectionsSafe(JSON.stringify(rawSections));
        // Evitar que el cliente inyecte snapshot institucional prematuro en borrador
        sections.institutionalSnapshot = null;

        const serializedSections = JSON.stringify(sections);
        if (Buffer.byteLength(serializedSections, 'utf8') > MAX_SECTIONS_JSON_BYTES) {
          throw new GovernanceHttpError(
            400,
            'El contenido del informe excede el tamaño máximo permitido (120 KB).'
          );
        }

        const s1 = sections.section1;
        const rawDept =
          typeof payload.departmentSlug === 'string' ? payload.departmentSlug : '';
        const departmentSlug = normalizeDepartmentSlug(rawDept);

        if (!departmentSlug || !s1.activityName.trim() || !s1.activityDate.trim()) {
          throw new GovernanceHttpError(
            400,
            'Sección 1 incompleta: departamento, nombre de la actividad y fecha son obligatorios.'
          );
        }

        const kpis = validateAndComputeKpis(sections);
        const activityDate = s1.activityDate.trim();
        const periodYear = Number(activityDate.slice(0, 4)) || new Date().getFullYear();
        const periodMonth = Number(activityDate.slice(5, 7)) || 1;
        const evidenceFileIds = collectEvidenceFileIds(sections);
        const existingReportId = typeof payload.reportId === 'string' ? payload.reportId : '';

        if (existingReportId) {
          const existingRes = await governanceDdb.send(
            new GetCommand({ TableName: env.reportTable, Key: { id: existingReportId } })
          );
          const existing = existingRes.Item;
          if (!existing || existing.churchId !== actor.churchId) {
            throw new GovernanceHttpError(404, 'Informe de actividad no encontrado.');
          }
          const target = toReportTarget(existing);
          if (
            !DepartmentalGovernancePolicy.canEditDraft(
              actor,
              target.departmentSlug,
              'ACTIVITY',
              target
            )
          ) {
            throw new GovernanceHttpError(
              403,
              'El informe está validado/cerrado o no tiene permisos de edición.'
            );
          }

          // SEC-02: ConditionExpression atómica para proteger la inmutabilidad SHA-256
          await governanceDdb.send(
            new UpdateCommand({
              TableName: env.reportTable,
              Key: { id: String(existing.id) },
              ConditionExpression: 'governanceLevel = :draft',
              UpdateExpression: `
                SET activityDate = :adate,
                    periodYear = :yr,
                    periodMonth = :mo,
                    activityTitle = :title,
                    activityType = :atype,
                    totalAttendance = :att,
                    newConvertsCount = :nc,
                    reconciliationsCount = :rec,
                    baptizedCount = :bap,
                    totalExpensesHnl = :exp,
                    pendingFollowUpsCount = :pfu,
                    sectionsJson = :sec,
                    updatedAt = :now
              `,
              ExpressionAttributeValues: {
                ':draft': 'DRAFT',
                ':adate': activityDate,
                ':yr': periodYear,
                ':mo': periodMonth,
                ':title': s1.activityName.trim(),
                ':atype': s1.activityType.trim() || 'Culto especial',
                ':att': kpis.totalAttendance,
                ':nc': kpis.newConvertsCount,
                ':rec': kpis.reconciliationsCount,
                ':bap': kpis.baptizedCount,
                ':exp': kpis.totalExpensesHnl,
                ':pfu': kpis.pendingFollowUpsCount,
                ':sec': serializedSections,
                ':now': now,
              },
            })
          );

          if (evidenceFileIds.length > 0) {
            await syncProtectedFileReferences({
              env,
              actor,
              entityId: String(existing.id),
              entityLabel: `${String(existing.reportCode ?? '')} · ${s1.activityName.trim()}`,
              fileIds: evidenceFileIds,
            });
          }

          return {
            ok: true,
            dataJson: JSON.stringify({ reportId: String(existing.id), ...kpis }),
            message: 'Borrador de actividad actualizado.',
          };
        }

        if (!DepartmentalGovernancePolicy.canEditDraft(actor, departmentSlug, 'ACTIVITY')) {
          throw new GovernanceHttpError(
            403,
            'No tiene autorización para crear informes en este departamento.'
          );
        }

        const reportId = crypto.randomUUID();
        const reportGroupId = crypto.randomUUID();
        const deptPrefix = departmentSlug.slice(0, 4).toUpperCase();
        const shortRand = reportId.slice(0, 4).toUpperCase();
        const reportCode = `ACT-${deptPrefix}-${periodYear}-${shortRand}-V1`;
        const safeDepartmentName =
          clampText(payload.departmentName, 160).trim() || departmentSlug;

        const newItem = {
          id: reportId,
          churchId: actor.churchId,
          departmentId: clampText(payload.departmentId ?? departmentSlug, 128),
          departmentSlug,
          departmentName: safeDepartmentName,
          periodYear,
          periodMonth,
          activityDate,
          activityTitle: s1.activityName.trim(),
          activityType: s1.activityType.trim() || 'Culto especial',
          reportCode,
          reportGroupId,
          versionNumber: 1,
          previousVersionId: null,
          isLatestInGroup: true,
          governanceLevel: 'DRAFT',
          ...kpis,
          sectionsJson: serializedSections,
          createdByUserId: actor.userId,
          createdByName: actor.fullName,
          createdByRole: actor.baseRole,
          createdAt: now,
          updatedAt: now,
          revisionRequestStatus: 'NONE',
        };

        await governanceDdb.send(new PutCommand({ TableName: env.reportTable, Item: newItem }));

        if (evidenceFileIds.length > 0) {
          await syncProtectedFileReferences({
            env,
            actor,
            entityId: reportId,
            entityLabel: `${reportCode} · ${s1.activityName.trim()}`,
            fileIds: evidenceFileIds,
          });
        }

        await appendReportAuditAndSecurityLog({
          env,
          actor,
          identity,
          reportId,
          reportGroupId,
          departmentSlug,
          versionNumber: 1,
          action: 'ACTIVITY_DRAFT_CREATED',
          details: `Informe de actividad ${reportCode} creado en Borrador.`,
        });

        return {
          ok: true,
          dataJson: JSON.stringify({ reportId, reportCode, ...kpis }),
          message: 'Informe guardado en Borrador.',
        };
      }

      throw new GovernanceHttpError(400, `Mutación de actividades no soportada: ${action}`);
    }

    throw new GovernanceHttpError(400, 'Operación GraphQL desconocida.');
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      return {
        ok: false,
        dataJson: null,
        message: 'Conflicto de estado: el informe ya fue enviado o validado por otro usuario.',
      };
    }
    const message = err instanceof Error ? err.message : 'Error interno en módulo de actividades.';
    return { ok: false, dataJson: null, message };
  }
};