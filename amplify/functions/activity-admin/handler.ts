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

function collectEvidenceFileIds(sections: Record<string, unknown>): string[] {
  const s7 = isRecord(sections.section7) ? sections.section7 : {};
  const ids: string[] = [];

  for (const listKey of ['photos', 'videos', 'otherDocuments']) {
    const list = s7[listKey];
    if (Array.isArray(list)) {
      for (const item of list) {
        if (isRecord(item) && typeof item.fileId === 'string' && item.fileId.trim()) {
          ids.push(item.fileId.trim());
        }
      }
    }
  }

  for (const singleKey of ['attendanceListFile', 'programFile']) {
    const single = s7[singleKey];
    if (isRecord(single) && typeof single.fileId === 'string' && single.fileId.trim()) {
      ids.push(single.fileId.trim());
    }
  }

  return ids;
}

function computeActivityKpis(sections: Record<string, unknown>) {
  const s4 = isRecord(sections.section4) ? sections.section4 : {};
  const s6 = isRecord(sections.section6) ? sections.section6 : {};
  const s8 = isRecord(sections.section8) ? sections.section8 : {};

  const totalAttendance =
    Number(s4.adultsCount ?? 0) +
    Number(s4.youthCount ?? 0) +
    Number(s4.teensCount ?? 0) +
    Number(s4.childrenCount ?? 0) +
    Number(s4.specialGuestsCount ?? 0) +
    Number(s4.volunteersCount ?? 0);

  const expenseItems = Array.isArray(s6.expenseItems) ? s6.expenseItems : [];
  const totalExpensesHnl = Boolean(s6.hasEconomicMovement)
    ? Math.round(
        expenseItems.reduce<number>((acc, it) => {
          const amt = isRecord(it) ? Number(it.amountHnl ?? 0) : 0;
          return acc + amt;
        }, 0) * 100
      ) / 100
    : 0;

  const followUpItems = Array.isArray(s8.followUpItems) ? s8.followUpItems : [];
  const pendingFollowUpsCount = Boolean(s8.requiresPastoralFollowUp)
    ? followUpItems.filter((f) => !(isRecord(f) && f.status === 'COMPLETADO')).length
    : 0;

  return {
    totalAttendance,
    newConvertsCount: Number(s4.newConvertsCount ?? 0),
    reconciliationsCount: Number(s4.reconciliationsCount ?? 0),
    baptizedCount: Number(s4.baptizedCount ?? 0),
    totalExpensesHnl,
    pendingFollowUpsCount,
  };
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
        onBeforeValidate: (r) => {
          const sections = parseJsonObject(
            typeof r.sectionsJson === 'string' ? r.sectionsJson : '{}'
          );
          const s9 = isRecord(sections.section9) ? sections.section9 : {};
          if (!Boolean(s9.truthfulnessDeclaration)) {
            throw new GovernanceHttpError(
              400,
              'Debe aceptar la Declaración de Veracidad (Sección 9) antes de validar.'
            );
          }
        },
      });

      if (sharedResult) {
        return { ok: true, dataJson: JSON.stringify(sharedResult), message: 'Operación completada.' };
      }

      if (action === 'SAVE_ACTIVITY_DRAFT') {
        const now = new Date().toISOString();
        const sections = isRecord(payload.sections) ? payload.sections : {};
        const s1 = isRecord(sections.section1) ? sections.section1 : {};
        const rawDept =
          typeof payload.departmentSlug === 'string'
            ? payload.departmentSlug
            : typeof s1.departmentSlug === 'string'
              ? s1.departmentSlug
              : '';
        const departmentSlug = normalizeDepartmentSlug(rawDept);

        if (!departmentSlug || !String(s1.activityName ?? '').trim() || !s1.activityDate) {
          throw new GovernanceHttpError(
            400,
            'Sección 1 incompleta: nombre de actividad, departamento y fecha son obligatorios.'
          );
        }

        const kpis = computeActivityKpis(sections);
        const activityDate = String(s1.activityDate);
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
            throw new GovernanceHttpError(403, 'El informe está cerrado o no tiene permisos de edición.');
          }

          await governanceDdb.send(
            new UpdateCommand({
              TableName: env.reportTable,
              Key: { id: String(existing.id) },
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
                ':adate': activityDate,
                ':yr': periodYear,
                ':mo': periodMonth,
                ':title': String(s1.activityName).trim(),
                ':atype': String(s1.activityType ?? 'Culto especial'),
                ':att': kpis.totalAttendance,
                ':nc': kpis.newConvertsCount,
                ':rec': kpis.reconciliationsCount,
                ':bap': kpis.baptizedCount,
                ':exp': kpis.totalExpensesHnl,
                ':pfu': kpis.pendingFollowUpsCount,
                ':sec': JSON.stringify(sections),
                ':now': now,
              },
            })
          );

          if (evidenceFileIds.length > 0) {
            await syncProtectedFileReferences({
              env,
              actor,
              entityId: String(existing.id),
              entityLabel: `${String(existing.reportCode ?? '')} · ${String(s1.activityName)}`,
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
          throw new GovernanceHttpError(403, 'Solo el OP con capacidad ✦ ACT puede crear informes.');
        }

        const reportId = crypto.randomUUID();
        const reportGroupId = crypto.randomUUID();
        const deptPrefix = departmentSlug.slice(0, 4).toUpperCase();
        const shortRand = reportId.slice(0, 4).toUpperCase();
        const reportCode = `ACT-${deptPrefix}-${periodYear}-${shortRand}-V1`;

        const newItem = {
          id: reportId,
          churchId: actor.churchId,
          departmentId: String(payload.departmentId ?? departmentSlug),
          departmentSlug,
          departmentName: String(payload.departmentName ?? s1.departmentName ?? departmentSlug),
          periodYear,
          periodMonth,
          activityDate,
          activityTitle: String(s1.activityName).trim(),
          activityType: String(s1.activityType ?? 'Culto especial'),
          reportCode,
          reportGroupId,
          versionNumber: 1,
          previousVersionId: null,
          isLatestInGroup: true,
          governanceLevel: 'DRAFT',
          ...kpis,
          sectionsJson: JSON.stringify(sections),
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
            entityLabel: `${reportCode} · ${String(s1.activityName)}`,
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
    const message = err instanceof Error ? err.message : 'Error interno en módulo de actividades.';
    return { ok: false, dataJson: null, message };
  }
};