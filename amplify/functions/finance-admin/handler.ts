import crypto from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  appendReportAuditAndSecurityLog,
  extractEventIdentity,
  governanceDdb,
  GovernanceHttpError,
  handleSharedGovernanceLifecycle,
  handleSharedGovernanceQuery,
  resolveGovernanceActor,
  syncProtectedFileReferences,
  type GovernanceRuntimeEnv,
} from '../_shared/governance-engine';
import {
  DepartmentalGovernancePolicy,
  normalizeDepartmentSlug,
} from '../../../src/lib/governance/departmentalGovernancePolicy';

function getEnv(): GovernanceRuntimeEnv {
  return {
    domain: 'FINANCE',
    reportTable: process.env.FINANCE_REPORT_TABLE ?? '',
    suggestionTable: process.env.SUGGESTION_TABLE ?? '',
    auditEventTable: process.env.AUDIT_EVENT_TABLE ?? '',
    userProfileTable: process.env.USER_PROFILE_TABLE ?? '',
    securityAuditTable: process.env.SECURITY_AUDIT_TABLE ?? '',
    fileReferenceTable: process.env.FILE_REFERENCE_TABLE ?? '',
  };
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

function recalculatePeriodTotals(openingBalanceHnl: number, entries: FinanceLedgerEntry[]) {
  let totalIncomeHnl = 0;
  let totalExpenseHnl = 0;
  let draftEntriesCount = 0;

  for (const e of entries) {
    if (e.status === 'DRAFT') {
      draftEntriesCount += 1;
      continue;
    }
    const amt = Math.round(Number(e.amountHnl || 0) * 100) / 100;
    if (e.type === 'INCOME') {
      totalIncomeHnl += amt;
    } else if (e.type === 'EXPENSE') {
      totalExpenseHnl += amt;
    } else if (e.type === 'ADJUSTMENT') {
      if (e.adjustmentDirection === 'INCREASE') totalIncomeHnl += amt;
      if (e.adjustmentDirection === 'DECREASE') totalExpenseHnl += amt;
    }
  }

  totalIncomeHnl = Math.round(totalIncomeHnl * 100) / 100;
  totalExpenseHnl = Math.round(totalExpenseHnl * 100) / 100;
  const closingBalanceHnl =
    Math.round((Number(openingBalanceHnl || 0) + totalIncomeHnl - totalExpenseHnl) * 100) / 100;

  return { totalIncomeHnl, totalExpenseHnl, closingBalanceHnl, draftEntriesCount };
}

export const handler = async (event: any) => {
  const env = getEnv();
  try {
    const identity = extractEventIdentity(event);
    const actor = await resolveGovernanceActor(env, identity);
    const fieldName = String(event?.info?.fieldName ?? '');
    const args = event?.arguments ?? {};
    const action = String(args.action ?? '');

    if (fieldName === 'financeGovernanceQuery') {
      const params = args.paramsJson ? JSON.parse(args.paramsJson) : {};
      const shared = await handleSharedGovernanceQuery({
        env,
        actor,
        action,
        queryParams: params,
        churchGovernanceIndex: 'financeByChurchGovernance',
      });
      if (shared) {
        return { ok: true, dataJson: JSON.stringify(shared), message: 'OK' };
      }

      if (action === 'LIST_CONTAINER_REPORTS') {
        const departmentSlug = normalizeDepartmentSlug(params.departmentSlug);
        if (!DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, departmentSlug)) {
          throw new GovernanceHttpError(403, 'Sin acceso a este contenedor departamental.');
        }

        const res = await governanceDdb.send(
          new QueryCommand({
            TableName: env.reportTable,
            IndexName: 'financeByDeptPeriod',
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

      throw new GovernanceHttpError(400, `Consulta financiera no soportada: ${action}`);
    }

    if (fieldName === 'financeGovernanceMutation') {
      const payload = JSON.parse(args.payloadJson);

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
          periodYear: r.periodYear,
          periodMonth: r.periodMonth,
          openingBalanceHnl: r.openingBalanceHnl,
          totalIncomeHnl: r.totalIncomeHnl,
          totalExpenseHnl: r.totalExpenseHnl,
          closingBalanceHnl: r.closingBalanceHnl,
          entriesJson: r.entriesJson,
        }),
        onBeforeValidate: (r) => {
          if (Number(r.draftEntriesCount ?? 0) > 0) {
            throw new GovernanceHttpError(
              400,
              'No puede validar el cierre mensual mientras existan movimientos en estado Borrador.'
            );
          }
        },
      });

      if (sharedResult) {
        return { ok: true, dataJson: JSON.stringify(sharedResult), message: 'Operación completada.' };
      }

      const now = new Date().toISOString();

      if (action === 'CREATE_OR_GET_PERIOD') {
        const departmentSlug = normalizeDepartmentSlug(payload.departmentSlug);
        if (!DepartmentalGovernancePolicy.canEditDraft(actor, departmentSlug, 'FINANCE')) {
          throw new GovernanceHttpError(403, 'Solo el OP con capacidad ✦ FIN puede abrir períodos.');
        }

        const periodYear = Number(payload.periodYear);
        const periodMonth = Number(payload.periodMonth);

        const existingRes = await governanceDdb.send(
          new QueryCommand({
            TableName: env.reportTable,
            IndexName: 'financeByDeptPeriod',
            KeyConditionExpression: 'departmentSlug = :slug AND periodYear = :yr',
            ExpressionAttributeValues: { ':slug': departmentSlug, ':yr': periodYear },
          })
        );

    const existing = (existingRes.Items ?? []).find(
          (i) =>
            i.churchId === actor.churchId &&
            i.periodMonth === periodMonth &&
            i.isLatestInGroup === true
        );

        const reportId = crypto.randomUUID();
        const reportGroupId = crypto.randomUUID();
        const deptPrefix = departmentSlug.slice(0, 4).toUpperCase();
        const monthPad = String(periodMonth).padStart(2, '0');
        const reportCode = `FIN-${deptPrefix}-${periodYear}-${monthPad}-V1`;

        const newReport = {
          id: reportId,
          churchId: actor.churchId,
          departmentId: String(payload.departmentId || departmentSlug),
          departmentSlug,
          departmentName: String(payload.departmentName || departmentSlug),
          periodYear,
          periodMonth,
          periodLabel: String(payload.periodLabel || `${monthPad}/${periodYear}`),
          reportCode,
          reportGroupId,
          versionNumber: 1,
          previousVersionId: null,
          isLatestInGroup: true,
          governanceLevel: 'DRAFT',
          currencyCode: 'HNL',
          openingBalanceHnl: Math.round(Number(payload.openingBalanceHnl || 0) * 100) / 100,
          totalIncomeHnl: 0,
          totalExpenseHnl: 0,
          closingBalanceHnl: Math.round(Number(payload.openingBalanceHnl || 0) * 100) / 100,
          draftEntriesCount: 0,
          entriesJson: JSON.stringify([]),
          generalNotes: '',
          createdByUserId: actor.userId,
          createdByName: actor.fullName,
          createdByRole: actor.baseRole,
          createdAt: now,
          updatedAt: now,
          revisionRequestStatus: 'NONE',
        };

        await governanceDdb.send(new PutCommand({ TableName: env.reportTable, Item: newReport }));

        await appendReportAuditAndSecurityLog({
          env,
          actor,
          identity,
          reportId,
          reportGroupId,
          departmentSlug,
          versionNumber: 1,
          action: 'PERIOD_CREATED',
          details: `Período financiero ${reportCode} iniciado en Borrador.`,
        });

        return { ok: true, dataJson: JSON.stringify({ report: newReport }), message: 'Período creado.' };
      }

      if (
        action === 'UPSERT_ENTRY' ||
        action === 'VALIDATE_ENTRY' ||
        action === 'DELETE_DRAFT_ENTRY' ||
        action === 'CREATE_ADJUSTMENT'
      ) {
        const reportRes = await governanceDdb.send(
          new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
        );
        const report = reportRes.Item;
        if (!report || report.churchId !== actor.churchId) {
          throw new GovernanceHttpError(404, 'Período financiero no encontrado.');
        }
        if (!DepartmentalGovernancePolicy.canEditDraft(actor, report.departmentSlug, 'FINANCE', report as any)) {
          throw new GovernanceHttpError(403, 'El período está cerrado o no tiene permisos de edición.');
        }

        let entries: FinanceLedgerEntry[] = [];
        try {
          entries = JSON.parse(report.entriesJson || '[]');
        } catch {
          entries = [];
        }

        const attachedFileIds: string[] = [];

        if (action === 'UPSERT_ENTRY') {
          const e = payload.entry;
          const amountHnl = Math.round(Number(e.amountHnl || 0) * 100) / 100;
          if (amountHnl <= 0) {
            throw new GovernanceHttpError(400, 'El monto en Lempiras debe ser mayor a L. 0.00.');
          }
          const idx = entries.findIndex((x) => x.entryId === e.entryId);
          if (idx >= 0 && entries[idx].status === 'VALIDATED') {
            throw new GovernanceHttpError(
              403,
              'Un movimiento validado es inmutable. Registre una Nota de Ajuste Contable.'
            );
          }

          const record: FinanceLedgerEntry = {
            entryId: idx >= 0 ? entries[idx].entryId : crypto.randomUUID(),
            date: String(e.date),
            type: e.type === 'EXPENSE' ? 'EXPENSE' : 'INCOME',
            category: String(e.category),
            subCategory: e.subCategory ? String(e.subCategory) : undefined,
            concept: String(e.concept).trim(),
            partyName: String(e.partyName).trim(),
            paymentMethod: e.paymentMethod || 'EFECTIVO',
            receiptNumber: e.receiptNumber ? String(e.receiptNumber).trim() : undefined,
            amountHnl,
            status: e.validateImmediately ? 'VALIDATED' : 'DRAFT',
            attachmentFileId: e.attachmentFileId || null,
            attachmentName: e.attachmentName || null,
            notes: e.notes ? String(e.notes).trim() : undefined,
            createdBy: idx >= 0 ? entries[idx].createdBy : actor.fullName,
            createdAt: idx >= 0 ? entries[idx].createdAt : now,
            validatedBy: e.validateImmediately ? actor.fullName : null,
            validatedAt: e.validateImmediately ? now : null,
          };

          if (record.attachmentFileId) attachedFileIds.push(record.attachmentFileId);
          if (idx >= 0) entries[idx] = record;
          else entries.push(record);
        } else if (action === 'VALIDATE_ENTRY') {
          const idx = entries.findIndex((x) => x.entryId === payload.entryId);
          if (idx < 0) throw new GovernanceHttpError(404, 'Asiento no encontrado.');
          entries[idx] = {
            ...entries[idx],
            status: 'VALIDATED',
            validatedBy: actor.fullName,
            validatedAt: now,
          };
        } else if (action === 'DELETE_DRAFT_ENTRY') {
          const idx = entries.findIndex((x) => x.entryId === payload.entryId);
          if (idx < 0) throw new GovernanceHttpError(404, 'Asiento no encontrado.');
          if (entries[idx].status !== 'DRAFT') {
            throw new GovernanceHttpError(403, 'Solo pueden eliminarse movimientos en Borrador.');
          }
          entries.splice(idx, 1);
        } else if (action === 'CREATE_ADJUSTMENT') {
          const original = entries.find((x) => x.entryId === payload.referenceEntryId);
          if (!original || original.status !== 'VALIDATED') {
            throw new GovernanceHttpError(400, 'El ajuste debe referenciar un movimiento ya validado.');
          }
          const amountHnl = Math.round(Number(payload.amountHnl || 0) * 100) / 100;
          const justification = String(payload.justification ?? '').trim();
          if (amountHnl <= 0 || justification.length < 15) {
            throw new GovernanceHttpError(400, 'Monto positivo y justificación contable obligatoria.');
          }

          const adjRecord: FinanceLedgerEntry = {
            entryId: crypto.randomUUID(),
            date: String(payload.date || now.slice(0, 10)),
            type: 'ADJUSTMENT',
            adjustmentDirection: payload.direction === 'DECREASE' ? 'DECREASE' : 'INCREASE',
            referenceEntryId: original.entryId,
            category: original.category,
            concept: `Ajuste sobre [${original.concept}]: ${justification}`,
            partyName: original.partyName,
            paymentMethod: original.paymentMethod,
            receiptNumber: payload.receiptNumber ? String(payload.receiptNumber) : original.receiptNumber,
            amountHnl,
            status: 'VALIDATED',
            attachmentFileId: payload.attachmentFileId || null,
            attachmentName: payload.attachmentName || null,
            notes: justification,
            createdBy: actor.fullName,
            createdAt: now,
            validatedBy: actor.fullName,
            validatedAt: now,
          };

          if (adjRecord.attachmentFileId) attachedFileIds.push(adjRecord.attachmentFileId);
          entries.push(adjRecord);
        }

        const totals = recalculatePeriodTotals(Number(report.openingBalanceHnl || 0), entries);

        await governanceDdb.send(
          new UpdateCommand({
            TableName: env.reportTable,
            Key: { id: report.id },
            UpdateExpression: `
              SET entriesJson = :entries,
                  totalIncomeHnl = :inc,
                  totalExpenseHnl = :exp,
                  closingBalanceHnl = :cls,
                  draftEntriesCount = :drf,
                  updatedAt = :now
            `,
            ExpressionAttributeValues: {
              ':entries': JSON.stringify(entries),
              ':inc': totals.totalIncomeHnl,
              ':exp': totals.totalExpenseHnl,
              ':cls': totals.closingBalanceHnl,
              ':drf': totals.draftEntriesCount,
              ':now': now,
            },
          })
        );

        if (attachedFileIds.length > 0) {
          await syncProtectedFileReferences({
            env,
            actor,
            entityId: report.id,
            entityLabel: `${report.reportCode} · ${report.departmentName}`,
            fileIds: attachedFileIds,
          });
        }

        return {
          ok: true,
          dataJson: JSON.stringify({ entries, ...totals }),
          message: 'Libro departamental actualizado.',
        };
      }

      throw new GovernanceHttpError(400, `Mutación financiera no soportada: ${action}`);
    }

    throw new GovernanceHttpError(400, 'Operación GraphQL desconocida.');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error interno en módulo financiero.';
    return { ok: false, dataJson: null, message };
  }
};