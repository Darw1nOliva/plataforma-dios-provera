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
  domain: 'FINANCE',
  reportTable: process.env.DEPARTMENT_FINANCE_REPORT_TABLE ?? '',
  suggestionTable: process.env.REPORT_DRAFT_SUGGESTION_TABLE ?? '',
  auditEventTable: process.env.REPORT_AUDIT_EVENT_TABLE ?? '',
  userProfileTable: process.env.USER_PROFILE_TABLE ?? '',
  securityAuditTable: process.env.SECURITY_AUDIT_TABLE ?? '',
  fileReferenceTable: process.env.FILE_REFERENCE_TABLE ?? '',
};

interface FinanceLedgerEntry {
  id: string;
  date: string;
  type: 'INCOME' | 'EXPENSE' | 'ADJUSTMENT';
  category: string;
  description: string;
  reference?: string | null;
  amountHnl: number;
  signedDeltaHnl: number;
  isVerified: boolean;
  isAdjustment?: boolean;
  adjustsEntryId?: string | null;
  adjustmentReason?: string | null;
  evidenceFileIds?: string[];
  immutable?: boolean;
  lockedFromVersion?: number;
  createdByUserId: string;
  createdByName: string;
  updatedAt: string;
}

function roundHnl(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function parseEntries(raw: unknown): FinanceLedgerEntry[] {
  try {
    const parsed: unknown = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? (parsed as FinanceLedgerEntry[]) : [];
  } catch {
    return [];
  }
}

function recalculateLedgerTotals(openingBalanceHnl: number, entries: FinanceLedgerEntry[]) {
  let totalIncome = 0;
  let totalExpense = 0;

  for (const e of entries) {
    if (e.type === 'INCOME') {
      totalIncome += Math.abs(Number(e.amountHnl ?? 0));
    } else if (e.type === 'EXPENSE') {
      totalExpense += Math.abs(Number(e.amountHnl ?? 0));
    } else if (e.type === 'ADJUSTMENT') {
      const delta = Number(e.signedDeltaHnl ?? e.amountHnl ?? 0);
      if (delta >= 0) {
        totalIncome += delta;
      } else {
        totalExpense += Math.abs(delta);
      }
    }
  }

  const cleanOpening = roundHnl(openingBalanceHnl);
  const cleanIncome = roundHnl(totalIncome);
  const cleanExpense = roundHnl(totalExpense);
  const closingBalanceHnl = roundHnl(cleanOpening + cleanIncome - cleanExpense);

  return {
    openingBalanceHnl: cleanOpening,
    totalIncomeHnl: cleanIncome,
    totalExpenseHnl: cleanExpense,
    closingBalanceHnl,
    draftEntriesCount: entries.filter((e) => !e.immutable).length,
  };
}

function buildFinanceHashInput(report: Record<string, unknown>): Record<string, unknown> {
  return {
    reportId: String(report.id ?? ''),
    reportGroupId: String(report.reportGroupId ?? ''),
    versionNumber: Number(report.versionNumber ?? 1),
    departmentId: String(report.departmentId ?? ''),
    departmentSlug: String(report.departmentSlug ?? ''),
    periodYear: Number(report.periodYear ?? 0),
    periodMonth: Number(report.periodMonth ?? 0),
    currencyCode: String(report.currencyCode ?? 'HNL'),
    openingBalanceHnl: roundHnl(Number(report.openingBalanceHnl ?? 0)),
    totalIncomeHnl: roundHnl(Number(report.totalIncomeHnl ?? 0)),
    totalExpenseHnl: roundHnl(Number(report.totalExpenseHnl ?? 0)),
    closingBalanceHnl: roundHnl(Number(report.closingBalanceHnl ?? 0)),
    entriesJson: String(report.entriesJson ?? '[]'),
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
    if (fieldName === 'financeGovernanceQuery') {
      const queryParams = parseJsonObject(event.arguments?.paramsJson);

      if (action === 'LIST_CONTAINER_FINANCE') {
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
          throw new GovernanceHttpError(403, 'Sin acceso a las finanzas de este departamento.');
        }

        if (!departmentSlug) {
          throw new GovernanceHttpError(400, 'departmentSlug es obligatorio para consultar períodos.');
        }

        const res = await governanceDdb.send(
          new QueryCommand({
            TableName: ENV.reportTable,
            IndexName: 'financeByDeptPeriod',
            KeyConditionExpression: 'departmentSlug = :slug',
            ExpressionAttributeValues: { ':slug': departmentSlug },
            ScanIndexForward: false,
          })
        );

        const canSeeDrafts = DepartmentalGovernancePolicy.canViewDraft(
          actor,
          { departmentId, departmentSlug },
          'FINANCE'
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
          message: 'Períodos financieros cargados.',
        };
      }

      const sharedQueryResult = await handleSharedGovernanceQuery({
        env: ENV,
        actor,
        action,
        queryParams,
        churchGovernanceIndex: 'financeByChurchGovernance',
      });

      if (sharedQueryResult) {
        return {
          ok: true,
          dataJson: JSON.stringify(sharedQueryResult),
          message: 'Consulta ejecutada correctamente.',
        };
      }

      throw new GovernanceHttpError(400, `Consulta financiera no soportada: ${action}`);
    }

    // =========================================================
    // MUTACIONES (MUTATION)
    // =========================================================
    const payload = parseJsonObject(event.arguments?.payloadJson);
    const now = new Date().toISOString();

    if (action === 'CREATE_OR_GET_PERIOD') {
      const departmentId = String(payload.departmentId ?? '').trim();
      const departmentSlug = normalizeDepartmentSlug(
        typeof payload.departmentSlug === 'string' ? payload.departmentSlug : ''
      );
      const departmentName = String(payload.departmentName ?? '').trim();
      const periodYear = Number(payload.periodYear ?? 0);
      const periodMonth = Number(payload.periodMonth ?? 0);

      if (!departmentId || !departmentSlug || !departmentName) {
        throw new GovernanceHttpError(
          400,
          'departmentId, departmentSlug y departmentName son obligatorios.'
        );
      }
      if (periodYear < 2020 || periodYear > 2100 || periodMonth < 1 || periodMonth > 12) {
        throw new GovernanceHttpError(400, 'Período contable inválido (año/mes).');
      }

      if (
        !DepartmentalGovernancePolicy.canEditDraft(
          actor,
          { departmentId, departmentSlug },
          'FINANCE'
        )
      ) {
        throw new GovernanceHttpError(
          403,
          'Solo el Operativo con permiso ✦ FIN de este departamento puede abrir períodos contables.'
        );
      }

      const existingRes = await governanceDdb.send(
        new QueryCommand({
          TableName: ENV.reportTable,
          IndexName: 'financeByDeptPeriod',
          KeyConditionExpression:
            'departmentSlug = :slug AND periodYear = :yr',
          ExpressionAttributeValues: {
            ':slug': departmentSlug,
            ':yr': periodYear,
          },
        })
      );

      const existingPeriod = (existingRes.Items ?? []).find(
        (item) =>
          item.churchId === actor.churchId &&
          Number(item.periodMonth) === periodMonth &&
          item.isLatestInGroup === true
      );

      if (existingPeriod) {
        return {
          ok: true,
          dataJson: JSON.stringify({ existing: true, report: existingPeriod }),
          message: 'El período seleccionado ya existe.',
        };
      }

      const reportId = crypto.randomUUID();
      const reportGroupId = crypto.randomUUID();
      const monthStr = String(periodMonth).padStart(2, '0');
      const periodLabel =
        typeof payload.periodLabel === 'string' && payload.periodLabel.trim()
          ? payload.periodLabel.trim().slice(0, 60)
          : `${periodYear}-${monthStr}`;
      const reportCode = `FIN-${departmentSlug.toUpperCase().slice(0, 10)}-${periodYear}${monthStr}-V1`;
      const openingBalanceHnl = roundHnl(Number(payload.openingBalanceHnl ?? 0));

      const item: Record<string, unknown> = {
        id: reportId,
        churchId: actor.churchId,
        departmentId,
        departmentSlug,
        departmentName,
        periodYear,
        periodMonth,
        periodLabel,
        reportCode,
        reportGroupId,
        versionNumber: 1,
        previousVersionId: null,
        isLatestInGroup: true,
        governanceLevel: 'DRAFT',
        currencyCode: 'HNL',
        openingBalanceHnl,
        totalIncomeHnl: 0,
        totalExpenseHnl: 0,
        closingBalanceHnl: openingBalanceHnl,
        draftEntriesCount: 0,
        entriesJson: '[]',
        generalNotes: payload.generalNotes ? String(payload.generalNotes).trim().slice(0, 1500) : null,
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

      await appendReportAuditAndSecurityLog({
        env: ENV,
        actor,
        identity,
        reportId,
        reportGroupId,
        departmentSlug,
        versionNumber: 1,
        action: 'PERIOD_DRAFT_CREATED',
        details: `Período ${periodLabel} creado en Borrador por ${actor.fullName}.`,
      });

      return {
        ok: true,
        dataJson: JSON.stringify({ existing: false, report: item }),
        message: 'Borrador financiero creado correctamente.',
      };
    }

    if (action === 'UPSERT_ENTRY') {
      const reportId = String(payload.reportId ?? '').trim();
      const rawEntry = (payload.entry ?? {}) as Record<string, unknown>;
      if (!reportId) {
        throw new GovernanceHttpError(400, 'reportId es obligatorio.');
      }

      const reportRes = await governanceDdb.send(
        new GetCommand({ TableName: ENV.reportTable, Key: { id: reportId } })
      );
      const report = reportRes.Item;
      if (!report || report.churchId !== actor.churchId) {
        throw new GovernanceHttpError(404, 'Informe financiero no encontrado.');
      }

      const target = toReportTarget(report);
      if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, 'FINANCE', target)) {
        throw new GovernanceHttpError(
          403,
          'Solo el Operativo con ✦ FIN puede modificar asientos mientras el informe está en Borrador.'
        );
      }

      const entries = parseEntries(report.entriesJson);
      const versionNumber = Number(report.versionNumber ?? 1);
      const requestedId = typeof rawEntry.id === 'string' ? rawEntry.id.trim() : '';
      const existingIdx = requestedId ? entries.findIndex((e) => e.id === requestedId) : -1;

      if (existingIdx >= 0 && (entries[existingIdx].immutable || entries[existingIdx].lockedFromVersion)) {
        throw new GovernanceHttpError(
          403,
          'Los asientos validados en versiones anteriores son inmutables. Registre un contra-asiento de ajuste.'
        );
      }

      const rawType = String(rawEntry.type ?? 'INCOME').toUpperCase();
      const entryType: FinanceLedgerEntry['type'] =
        rawType === 'EXPENSE' || rawType === 'ADJUSTMENT' ? rawType : 'INCOME';

      if (versionNumber > 1 && entryType !== 'ADJUSTMENT' && !rawEntry.isAdjustment) {
        throw new GovernanceHttpError(
          400,
          'En versiones posteriores a una revisión aprobada solo se permiten contra-asientos de ajuste.'
        );
      }

      const adjustmentReason = rawEntry.adjustmentReason
        ? String(rawEntry.adjustmentReason).trim().slice(0, 600)
        : null;
      if (versionNumber > 1 && (!adjustmentReason || adjustmentReason.length < 8)) {
        throw new GovernanceHttpError(
          400,
          'Todo contra-asiento contable requiere un motivo detallado (mínimo 8 caracteres).'
        );
      }

      const date = String(rawEntry.date ?? '').trim();
      const category = String(rawEntry.category ?? '').trim().slice(0, 80);
      const description = String(rawEntry.description ?? '').trim().slice(0, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || category.length < 2 || description.length < 3) {
        throw new GovernanceHttpError(400, 'Fecha, categoría y descripción del asiento son obligatorias.');
      }

      const rawAmount = Number(rawEntry.amountHnl ?? 0);
      if (!Number.isFinite(rawAmount) || rawAmount === 0) {
        throw new GovernanceHttpError(400, 'El monto en Lempiras (HNL) debe ser distinto de cero.');
      }

      const signedDeltaHnl =
        entryType === 'INCOME'
          ? Math.abs(roundHnl(rawAmount))
          : entryType === 'EXPENSE'
            ? -Math.abs(roundHnl(rawAmount))
            : roundHnl(Number(rawEntry.signedDeltaHnl ?? rawAmount));

      const evidenceFileIds = Array.isArray(rawEntry.evidenceFileIds)
        ? rawEntry.evidenceFileIds.map(String).filter(Boolean)
        : [];

      const entryId = existingIdx >= 0 ? entries[existingIdx].id : crypto.randomUUID();
      const nextEntry: FinanceLedgerEntry = {
        id: entryId,
        date,
        type: versionNumber > 1 ? 'ADJUSTMENT' : entryType,
        category,
        description,
        reference: rawEntry.reference ? String(rawEntry.reference).trim().slice(0, 80) : null,
        amountHnl: Math.abs(roundHnl(signedDeltaHnl)),
        signedDeltaHnl,
        isVerified: existingIdx >= 0 ? Boolean(entries[existingIdx].isVerified) : false,
        isAdjustment: versionNumber > 1 || entryType === 'ADJUSTMENT' || Boolean(rawEntry.isAdjustment),
        adjustsEntryId: rawEntry.adjustsEntryId ? String(rawEntry.adjustsEntryId).trim() : null,
        adjustmentReason,
        evidenceFileIds,
        immutable: false,
        createdByUserId:
          existingIdx >= 0 ? entries[existingIdx].createdByUserId : actor.userId,
        createdByName:
          existingIdx >= 0 ? entries[existingIdx].createdByName : actor.fullName,
        updatedAt: now,
      };

      const nextEntries = [...entries];
      if (existingIdx >= 0) {
        nextEntries[existingIdx] = nextEntry;
      } else {
        nextEntries.push(nextEntry);
      }

      const totals = recalculateLedgerTotals(Number(report.openingBalanceHnl ?? 0), nextEntries);
      const nextEntriesJson = JSON.stringify(nextEntries);

      await governanceDdb.send(
        new UpdateCommand({
          TableName: ENV.reportTable,
          Key: { id: reportId },
          ConditionExpression: 'governanceLevel = :draft',
          UpdateExpression: `
            SET entriesJson = :entries,
                totalIncomeHnl = :inc,
                totalExpenseHnl = :exp,
                closingBalanceHnl = :close,
                draftEntriesCount = :cnt,
                updatedAt = :now
          `,
          ExpressionAttributeValues: {
            ':draft': 'DRAFT',
            ':entries': nextEntriesJson,
            ':inc': totals.totalIncomeHnl,
            ':exp': totals.totalExpenseHnl,
            ':close': totals.closingBalanceHnl,
            ':cnt': totals.draftEntriesCount,
            ':now': now,
          },
        })
      );

      if (evidenceFileIds.length > 0) {
        await syncProtectedFileReferences({
          env: ENV,
          actor,
          entityId: reportId,
          entityLabel: `${String(report.departmentName)} · ${String(report.periodLabel)}`,
          fileIds: evidenceFileIds,
        });
      }

      await appendReportAuditAndSecurityLog({
        env: ENV,
        actor,
        identity,
        reportId,
        reportGroupId: String(report.reportGroupId ?? ''),
        departmentSlug: target.departmentSlug,
        versionNumber,
        action: nextEntry.isAdjustment ? 'ADJUSTMENT_ENTRY_RECORDED' : 'DRAFT_ENTRY_SAVED',
        details: `${nextEntry.isAdjustment ? 'Contra-asiento' : 'Asiento'} (${nextEntry.type}) L. ${nextEntry.amountHnl.toFixed(2)} — ${nextEntry.description}`,
      });

      return {
        ok: true,
        dataJson: JSON.stringify({
          entry: nextEntry,
          entries: nextEntries,
          totals,
        }),
        message: 'Movimiento contable guardado en el borrador.',
      };
    }

    if (action === 'DELETE_DRAFT_ENTRY') {
      const reportId = String(payload.reportId ?? '').trim();
      const entryId = String(payload.entryId ?? '').trim();
      if (!reportId || !entryId) {
        throw new GovernanceHttpError(400, 'reportId y entryId son obligatorios.');
      }

      const reportRes = await governanceDdb.send(
        new GetCommand({ TableName: ENV.reportTable, Key: { id: reportId } })
      );
      const report = reportRes.Item;
      if (!report || report.churchId !== actor.churchId) {
        throw new GovernanceHttpError(404, 'Informe financiero no encontrado.');
      }

      const target = toReportTarget(report);
      if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, 'FINANCE', target)) {
        throw new GovernanceHttpError(403, 'No tiene permisos para eliminar asientos en este borrador.');
      }

      const entries = parseEntries(report.entriesJson);
      const found = entries.find((e) => e.id === entryId);
      if (!found) {
        throw new GovernanceHttpError(404, 'El asiento especificado no existe.');
      }
      if (found.immutable || found.lockedFromVersion) {
        throw new GovernanceHttpError(
          403,
          'No se pueden eliminar asientos validados de versiones anteriores. Utilice un contra-asiento.'
        );
      }

      const nextEntries = entries.filter((e) => e.id !== entryId);
      const totals = recalculateLedgerTotals(Number(report.openingBalanceHnl ?? 0), nextEntries);

      await governanceDdb.send(
        new UpdateCommand({
          TableName: ENV.reportTable,
          Key: { id: reportId },
          ConditionExpression: 'governanceLevel = :draft',
          UpdateExpression: `
            SET entriesJson = :entries,
                totalIncomeHnl = :inc,
                totalExpenseHnl = :exp,
                closingBalanceHnl = :close,
                draftEntriesCount = :cnt,
                updatedAt = :now
          `,
          ExpressionAttributeValues: {
            ':draft': 'DRAFT',
            ':entries': JSON.stringify(nextEntries),
            ':inc': totals.totalIncomeHnl,
            ':exp': totals.totalExpenseHnl,
            ':close': totals.closingBalanceHnl,
            ':cnt': totals.draftEntriesCount,
            ':now': now,
          },
        })
      );

      await appendReportAuditAndSecurityLog({
        env: ENV,
        actor,
        identity,
        reportId,
        reportGroupId: String(report.reportGroupId ?? ''),
        departmentSlug: target.departmentSlug,
        versionNumber: Number(report.versionNumber ?? 1),
        action: 'DRAFT_ENTRY_DELETED',
        details: `Asiento eliminado del borrador: ${found.description} (L. ${found.amountHnl.toFixed(2)}).`,
      });

      return {
        ok: true,
        dataJson: JSON.stringify({ entries: nextEntries, totals }),
        message: 'Asiento eliminado del borrador.',
      };
    }

    if (action === 'VALIDATE_ENTRY') {
      const reportId = String(payload.reportId ?? '').trim();
      const entryId = String(payload.entryId ?? '').trim();
      const verified = Boolean(payload.verified);
      if (!reportId || !entryId) {
        throw new GovernanceHttpError(400, 'reportId y entryId son obligatorios.');
      }

      const reportRes = await governanceDdb.send(
        new GetCommand({ TableName: ENV.reportTable, Key: { id: reportId } })
      );
      const report = reportRes.Item;
      if (!report || report.churchId !== actor.churchId) {
        throw new GovernanceHttpError(404, 'Informe financiero no encontrado.');
      }

      const target = toReportTarget(report);
      if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, 'FINANCE', target)) {
        throw new GovernanceHttpError(403, 'Solo el Operativo con ✦ FIN puede comprobar asientos.');
      }

      const entries = parseEntries(report.entriesJson);
      const idx = entries.findIndex((e) => e.id === entryId);
      if (idx < 0) {
        throw new GovernanceHttpError(404, 'Asiento no encontrado.');
      }

      entries[idx] = { ...entries[idx], isVerified: verified, updatedAt: now };

      await governanceDdb.send(
        new UpdateCommand({
          TableName: ENV.reportTable,
          Key: { id: reportId },
          ConditionExpression: 'governanceLevel = :draft',
          UpdateExpression: 'SET entriesJson = :entries, updatedAt = :now',
          ExpressionAttributeValues: {
            ':draft': 'DRAFT',
            ':entries': JSON.stringify(entries),
            ':now': now,
          },
        })
      );

      return {
        ok: true,
        dataJson: JSON.stringify({ entries }),
        message: verified ? 'Asiento comprobado.' : 'Comprobación retirada.',
      };
    }

    if (action === 'UPDATE_DRAFT_META') {
      const reportId = String(payload.reportId ?? '').trim();
      const reportRes = await governanceDdb.send(
        new GetCommand({ TableName: ENV.reportTable, Key: { id: reportId } })
      );
      const report = reportRes.Item;
      if (!report || report.churchId !== actor.churchId) {
        throw new GovernanceHttpError(404, 'Informe financiero no encontrado.');
      }

      const target = toReportTarget(report);
      if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, 'FINANCE', target)) {
        throw new GovernanceHttpError(403, 'Sin permisos para editar este borrador.');
      }

      const versionNumber = Number(report.versionNumber ?? 1);
      const nextOpening =
        versionNumber === 1 && payload.openingBalanceHnl !== undefined
          ? roundHnl(Number(payload.openingBalanceHnl))
          : roundHnl(Number(report.openingBalanceHnl ?? 0));

      const entries = parseEntries(report.entriesJson);
      const totals = recalculateLedgerTotals(nextOpening, entries);
      const generalNotes =
        payload.generalNotes !== undefined
          ? String(payload.generalNotes ?? '').trim().slice(0, 1500) || null
          : (report.generalNotes ?? null);

      await governanceDdb.send(
        new UpdateCommand({
          TableName: ENV.reportTable,
          Key: { id: reportId },
          ConditionExpression: 'governanceLevel = :draft',
          UpdateExpression: `
            SET openingBalanceHnl = :open,
                closingBalanceHnl = :close,
                generalNotes = :notes,
                updatedAt = :now
          `,
          ExpressionAttributeValues: {
            ':draft': 'DRAFT',
            ':open': totals.openingBalanceHnl,
            ':close': totals.closingBalanceHnl,
            ':notes': generalNotes,
            ':now': now,
          },
        })
      );

      return {
        ok: true,
        dataJson: JSON.stringify({ totals, generalNotes }),
        message: 'Datos generales del borrador actualizados.',
      };
    }

    const lifecycleResult = await handleSharedGovernanceLifecycle({
      env: ENV,
      actor,
      identity,
      action,
      payload,
      buildHashInput: buildFinanceHashInput,
      onBeforeSendToReview: (report) => {
        const entries = parseEntries(report.entriesJson);
        if (entries.length === 0) {
          throw new GovernanceHttpError(
            400,
            'Debe registrar al menos un asiento contable antes de enviar el informe a revisión.'
          );
        }
      },
    });

    if (lifecycleResult) {
      return {
        ok: true,
        dataJson: JSON.stringify(lifecycleResult),
        message: 'Operación de gobernanza financiera ejecutada.',
      };
    }

    throw new GovernanceHttpError(400, `Mutación financiera no soportada: ${action}`);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Error interno en el módulo de finanzas departamentales.';
    return {
      ok: false,
      dataJson: null,
      message,
    };
  }
};