import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { assertActiveUserProfile, type VerifiedUserProfile } from './actor-guard';
import { verifyStepUpAuth } from './step-up';
import {
  DepartmentalGovernancePolicy,
  normalizeDepartmentSlug,
  type GovernanceActorContext,
  type GovernanceDomain,
  type GovernanceReportTarget,
  type ReportGovernanceLevel,
  type ReportRevisionStatus,
} from '../../../src/lib/governance/departmentalGovernancePolicy';

export const governanceDdb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export interface GovernanceRuntimeEnv {
  domain: GovernanceDomain;
  reportTable: string;
  suggestionTable: string;
  auditEventTable: string;
  userProfileTable: string;
  securityAuditTable: string;
  fileReferenceTable?: string;
}

export interface AppSyncLambdaEvent {
  info?: {
    fieldName?: string;
  };
  arguments?: {
    action?: string;
    paramsJson?: string | null;
    payloadJson?: string | null;
  };
  identity?: {
    sub?: string;
    claims?: Record<string, unknown>;
  };
  request?: {
    headers?: Record<string, string | undefined>;
  };
}

export class GovernanceHttpError extends Error {
  constructor(
    public statusCode: number,
    message: string
  ) {
    super(message);
  }
}

export interface EventIdentity {
  sub: string;
  email?: string;
  authTimeSeconds: number;
  sourceIp?: string;
  groups: string[];
}

export function parseJsonObject(raw?: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function toReportTarget(item: Record<string, unknown>): GovernanceReportTarget {
  const rawLevel = String(item.governanceLevel ?? 'DRAFT');
  const governanceLevel: ReportGovernanceLevel =
    rawLevel === 'IN_REVIEW' || rawLevel === 'VALIDATED' || rawLevel === 'PUBLISHED'
      ? rawLevel
      : 'DRAFT';

  const rawRev = String(item.revisionRequestStatus ?? 'NONE');
  const revisionRequestStatus: ReportRevisionStatus =
    rawRev === 'PENDING' || rawRev === 'APPROVED' || rawRev === 'REJECTED'
      ? rawRev
      : 'NONE';

  return {
    departmentId: item.departmentId ? String(item.departmentId) : null,
    departmentSlug: String(item.departmentSlug ?? ''),
    governanceLevel,
    revisionRequestStatus,
    isLatestInGroup: Boolean(item.isLatestInGroup),
  };
}

export function extractEventIdentity(event: AppSyncLambdaEvent): EventIdentity {
  const claims = event.identity?.claims ?? {};
  const sub = String(event.identity?.sub ?? claims.sub ?? '').trim();
  if (!sub) {
    throw new GovernanceHttpError(401, 'Sesión no autenticada.');
  }
  const rawGroups = claims['cognito:groups'];
  const groups = Array.isArray(rawGroups)
    ? rawGroups.map(String)
    : typeof rawGroups === 'string'
      ? rawGroups.split(',').map((g) => g.trim())
      : [];

  const forwarded = event.request?.headers?.['x-forwarded-for'];
  const sourceIp = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;

  return {
    sub,
    email: typeof claims.email === 'string' ? claims.email.toLowerCase() : undefined,
    authTimeSeconds: Number(claims.auth_time ?? 0),
    sourceIp,
    groups,
  };
}

export async function resolveGovernanceActor(
  env: GovernanceRuntimeEnv,
  identity: EventIdentity
): Promise<GovernanceActorContext & { churchId: string; email: string }> {
  let profile: VerifiedUserProfile | null = null;
  try {
    profile = await assertActiveUserProfile(governanceDdb, env.userProfileTable, identity.sub);
  } catch (err) {
    throw new GovernanceHttpError(403, err instanceof Error ? err.message : 'Acceso denegado.');
  }

  if (!profile) {
    if (identity.groups.includes('SA')) {
      return {
        userId: identity.sub,
        churchId: 'MAIN_CHURCH',
        email: identity.email ?? 'sa@iglesia.local',
        fullName: 'Super Administrador',
        baseRole: 'SA',
        departmentId: null,
        canFinance: false,
        canActivities: false,
        canGeneralTreasury: false,
        status: 'ACTIVE',
      };
    }
    throw new GovernanceHttpError(403, 'Perfil institucional no encontrado.');
  }

  return {
    userId: profile.userId,
    churchId: profile.churchId || 'MAIN_CHURCH',
    email: profile.email || identity.email || '',
    fullName: profile.fullName,
    baseRole: profile.baseRole,
    departmentId: profile.departmentId ?? null,
    canFinance: profile.canFinance,
    canActivities: profile.canActivities,
    canGeneralTreasury: profile.canGeneralTreasury,
    status: profile.status,
  };
}

export function computeCanonicalSha256(payload: Record<string, unknown>): string {
  const sortedKeys = Object.keys(payload).sort();
  const canonical: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    canonical[key] = payload[key];
  }
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export async function appendReportAuditAndSecurityLog(params: {
  env: GovernanceRuntimeEnv;
  actor: GovernanceActorContext & { churchId: string; email: string };
  identity: EventIdentity;
  reportId: string;
  reportGroupId: string;
  departmentSlug: string;
  versionNumber: number;
  action: string;
  details: string;
  outcome?: 'SUCCESS' | 'REJECTED' | 'BLOCKED';
}): Promise<void> {
  const now = new Date().toISOString();
  const { env, actor, identity } = params;

  await governanceDdb.send(
    new PutCommand({
      TableName: env.auditEventTable,
      Item: {
        id: crypto.randomUUID(),
        churchId: actor.churchId,
        reportId: params.reportId,
        reportType: env.domain,
        reportGroupId: params.reportGroupId,
        departmentSlug: params.departmentSlug,
        versionNumber: params.versionNumber,
        action: params.action,
        actorUserId: actor.userId,
        actorName: actor.fullName,
        actorRole: actor.baseRole,
        details: params.details,
        createdAt: now,
      },
    })
  );

  if (env.securityAuditTable) {
    await governanceDdb.send(
      new PutCommand({
        TableName: env.securityAuditTable,
        Item: {
          id: crypto.randomUUID(),
          timestamp: now,
          actorUserId: actor.userId,
          actorEmail: actor.email || 'sin-correo@iglesia.local',
          actorRole: actor.baseRole,
          action: `${env.domain}_${params.action}`,
          targetResource: `${params.departmentSlug}/${params.reportId}@v${params.versionNumber}`,
          method: 'LAMBDA_GOVERNANCE',
          outcome: params.outcome ?? 'SUCCESS',
          ipAddress: identity.sourceIp ?? null,
          details: params.details,
        },
      })
    );
  }
}

export async function syncProtectedFileReferences(params: {
  env: GovernanceRuntimeEnv;
  actor: GovernanceActorContext & { churchId: string };
  entityId: string;
  entityLabel: string;
  fileIds: string[];
}): Promise<void> {
  if (!params.env.fileReferenceTable) return;
  const uniqueIds = Array.from(new Set(params.fileIds.filter((id) => Boolean(id && id.trim()))));
  const now = new Date().toISOString();
  const moduleName = params.env.domain === 'FINANCE' ? 'FINANZAS_DEPTO' : 'ACTIVIDADES_DEPTO';

  for (const fileId of uniqueIds) {
    const entityKey = `${moduleName}#${params.entityId}`;
    const referenceId = `${entityKey}#${fileId}`;
    await governanceDdb.send(
      new PutCommand({
        TableName: params.env.fileReferenceTable,
        Item: {
          referenceId,
          churchId: params.actor.churchId,
          fileId,
          entityKey,
          module: moduleName,
          entityType: params.env.domain,
          entityId: params.entityId,
          fieldName: 'EVIDENCE_ATTACHMENT',
          entityLabel: params.entityLabel,
          createdByUserId: params.actor.userId,
          linkedAt: now,
        },
      })
    );
  }
}

const INTERNAL_REVISION_KEYS = new Set([
  'revisionReason',
  'revisionReviewNote',
  'revisionRequestedByUserId',
  'revisionReviewedByUserId',
]);

function sanitizePublishedItem(item: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(item)) {
    if (!INTERNAL_REVISION_KEYS.has(key)) {
      clean[key] = val;
    }
  }
  return clean;
}

function lockFinanceEntriesForNextVersion(rawEntriesJson: unknown, currentVersion: number): string {
  try {
    const parsed: unknown = JSON.parse(String(rawEntriesJson ?? '[]'));
    if (!Array.isArray(parsed)) return '[]';
    const locked = parsed.map((entry) => {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        return {
          ...rec,
          immutable: true,
          lockedFromVersion: Number(rec.lockedFromVersion ?? currentVersion),
        };
      }
      return entry;
    });
    return JSON.stringify(locked);
  } catch {
    return String(rawEntriesJson ?? '[]');
  }
}

export async function handleSharedGovernanceLifecycle(params: {
  env: GovernanceRuntimeEnv;
  actor: GovernanceActorContext & { churchId: string; email: string };
  identity: EventIdentity;
  action: string;
  payload: Record<string, unknown>;
  buildHashInput: (report: Record<string, unknown>) => Record<string, unknown>;
  onBeforeSendToReview?: (report: Record<string, unknown>) => void;
  onBeforeValidate?: (report: Record<string, unknown>) => void;
  prepareValidatedSectionsJson?: (
    report: Record<string, unknown>,
    payload: Record<string, unknown>
  ) => string | null;
}): Promise<Record<string, unknown> | null> {
  const { env, actor, identity, action, payload } = params;
  const now = new Date().toISOString();

  if (action === 'ADD_SUGGESTION') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canCommentOrSuggest(actor, target)) {
      throw new GovernanceHttpError(403, 'No tiene permisos para agregar sugerencias a este informe.');
    }
    const comment = String(payload.comment ?? '').trim().slice(0, 1500);
    if (comment.length < 3) {
      throw new GovernanceHttpError(400, 'La sugerencia debe contener al menos 3 caracteres.');
    }

    const suggestionId = crypto.randomUUID();
    const reportGroupId = String(report.reportGroupId ?? '');
    const versionNumber = Number(report.versionNumber ?? 1);

    await governanceDdb.send(
      new PutCommand({
        TableName: env.suggestionTable,
        Item: {
          id: suggestionId,
          reportId: String(report.id),
          reportType: env.domain,
          reportGroupId,
          departmentSlug: target.departmentSlug,
          authorUserId: actor.userId,
          authorName: actor.fullName,
          authorRole: actor.baseRole,
          comment,
          resolved: false,
          createdAt: now,
        },
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: String(report.id),
      reportGroupId,
      departmentSlug: target.departmentSlug,
      versionNumber,
      action: 'SUGGESTION_ADDED',
      details: `Sugerencia registrada por ${actor.fullName} (${actor.baseRole}).`,
    });

    return { suggestionId };
  }

  if (action === 'RESOLVE_SUGGESTION') {
    const suggestionId = String(payload.suggestionId ?? '');
    const sugRes = await governanceDdb.send(
      new GetCommand({ TableName: env.suggestionTable, Key: { id: suggestionId } })
    );
    const suggestion = sugRes.Item;
    if (!suggestion) {
      throw new GovernanceHttpError(404, 'Sugerencia no encontrada.');
    }

    const parentReportId = String(suggestion.reportId ?? '');
    const parentRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: parentReportId } })
    );
    const parentReport = parentRes.Item;
    if (!parentReport || parentReport.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe asociado a la sugerencia no encontrado.');
    }
    const target = toReportTarget(parentReport);
    if (!DepartmentalGovernancePolicy.canEditDraft(actor, target, env.domain, target)) {
      throw new GovernanceHttpError(
        403,
        'No tiene autorización para marcar sugerencias como atendidas en este informe.'
      );
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.suggestionTable,
        Key: { id: String(suggestion.id) },
        UpdateExpression: 'SET resolved = :t, resolvedByName = :by, resolvedAt = :now',
        ExpressionAttributeValues: {
          ':t': true,
          ':by': actor.fullName,
          ':now': now,
        },
      })
    );
    return { suggestionId: String(suggestion.id), resolved: true };
  }

  if (action === 'SEND_TO_REVIEW') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canSendToReview(actor, target, env.domain)) {
      throw new GovernanceHttpError(
        403,
        'Solo el Operativo autorizado del departamento puede enviar el borrador a revisión.'
      );
    }

    if (params.onBeforeSendToReview) {
      params.onBeforeSendToReview(report);
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: String(report.id) },
        ConditionExpression: 'governanceLevel = :draft',
        UpdateExpression: `
          SET governanceLevel = :inReview,
              submittedForReviewByUserId = :uid,
              submittedForReviewByName = :uname,
              submittedForReviewAt = :now,
              updatedAt = :now
        `,
        ExpressionAttributeValues: {
          ':draft': 'DRAFT',
          ':inReview': 'IN_REVIEW',
          ':uid': actor.userId,
          ':uname': actor.fullName,
          ':now': now,
        },
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: String(report.id),
      reportGroupId: String(report.reportGroupId ?? ''),
      departmentSlug: target.departmentSlug,
      versionNumber: Number(report.versionNumber ?? 1),
      action: 'SENT_TO_REVIEW',
      details: `Enviado a revisión del Líder/Administración por ${actor.fullName}.`,
    });

    return { reportId: String(report.id), governanceLevel: 'IN_REVIEW' };
  }

  if (action === 'RETURN_TO_DRAFT') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canReturnToDraft(actor, target, env.domain)) {
      throw new GovernanceHttpError(403, 'No tiene permisos para devolver este informe a borrador.');
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: String(report.id) },
        ConditionExpression: 'governanceLevel = :inReview',
        UpdateExpression: 'SET governanceLevel = :draft, updatedAt = :now',
        ExpressionAttributeValues: {
          ':inReview': 'IN_REVIEW',
          ':draft': 'DRAFT',
          ':now': now,
        },
      })
    );

    const detailMsg =
      actor.baseRole === 'OP'
        ? `Retirado de revisión y devuelto a borrador por su creador ${actor.fullName} (OP).`
        : `Devuelto a borrador con observaciones por ${actor.fullName} (${actor.baseRole}).`;

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: String(report.id),
      reportGroupId: String(report.reportGroupId ?? ''),
      departmentSlug: target.departmentSlug,
      versionNumber: Number(report.versionNumber ?? 1),
      action: 'RETURNED_TO_DRAFT',
      details: detailMsg,
    });

    return { reportId: String(report.id), governanceLevel: 'DRAFT' };
  }

  if (action === 'VALIDATE_AND_PUBLISH' || action === 'VALIDATE_L2') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canValidateReport(actor, target)) {
      throw new GovernanceHttpError(
        403,
        'Solo un informe enviado a revisión (IN_REVIEW) puede ser validado por el Líder del departamento o Administración.'
      );
    }

    if (params.onBeforeValidate) {
      params.onBeforeValidate(report);
    }

    const alsoPublishLevel3 = action === 'VALIDATE_AND_PUBLISH';
    if (alsoPublishLevel3) {
      const stepUp = await verifyStepUpAuth({
        ddb: governanceDdb,
        userProfileTable: env.userProfileTable,
        actorUserId: actor.userId,
        authTimeSeconds: identity.authTimeSeconds,
        action: 'PUBLISH_REPORT_PORTAL',
        targetResourceId: String(report.id),
        stepUpCode: typeof payload.stepUpCode === 'string' ? payload.stepUpCode : undefined,
      });
      if (!stepUp.ok) {
        throw new GovernanceHttpError(401, stepUp.errorMessage ?? 'Verificación Step-Up requerida.');
      }
    }

    const preparedSectionsJson = params.prepareValidatedSectionsJson
      ? params.prepareValidatedSectionsJson(report, payload)
      : null;

    const reportForHash =
      preparedSectionsJson !== null
        ? { ...report, sectionsJson: preparedSectionsJson }
        : report;

    const integrityHash = computeCanonicalSha256(params.buildHashInput(reportForHash));
    const targetLevel = alsoPublishLevel3 ? 'PUBLISHED' : 'VALIDATED';

    const sectionsClause = preparedSectionsJson !== null ? ', sectionsJson = :secJson' : '';
    const expressionValues: Record<string, unknown> = {
      ':inReview': 'IN_REVIEW',
      ':targetLvl': targetLevel,
      ':hash': integrityHash,
      ':uid': actor.userId,
      ':uname': actor.fullName,
      ':urole': actor.baseRole,
      ':now': now,
    };
    if (preparedSectionsJson !== null) {
      expressionValues[':secJson'] = preparedSectionsJson;
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: String(report.id) },
        ConditionExpression: 'governanceLevel = :inReview',
        UpdateExpression: alsoPublishLevel3
          ? `
            SET governanceLevel = :targetLvl,
                integrityHash = :hash,
                validatedByUserId = :uid,
                validatedByName = :uname,
                validatedByRole = :urole,
                validatedAt = :now,
                publishedByUserId = :uid,
                publishedByName = :uname,
                publishedAt = :now,
                updatedAt = :now${sectionsClause}
          `
          : `
            SET governanceLevel = :targetLvl,
                integrityHash = :hash,
                validatedByUserId = :uid,
                validatedByName = :uname,
                validatedByRole = :urole,
                validatedAt = :now,
                updatedAt = :now${sectionsClause}
          `,
        ExpressionAttributeValues: expressionValues,
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: String(report.id),
      reportGroupId: String(report.reportGroupId ?? ''),
      departmentSlug: target.departmentSlug,
      versionNumber: Number(report.versionNumber ?? 1),
      action: targetLevel,
      details: `Informe congelado en ${targetLevel} por ${actor.fullName} (${actor.baseRole}). SHA-256: ${integrityHash.slice(0, 16)}...`,
    });

    return { reportId: String(report.id), governanceLevel: targetLevel, integrityHash };
  }

  if (action === 'REQUEST_REVISION') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canRequestRevision(actor, target, env.domain)) {
      throw new GovernanceHttpError(403, 'No puede solicitar revisión por error para este informe.');
    }
    const reason = String(payload.reason ?? '').trim().slice(0, 1500);
    if (reason.length < 10) {
      throw new GovernanceHttpError(400, 'Debe detallar el motivo del error (mínimo 10 caracteres).');
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: String(report.id) },
        UpdateExpression: `
          SET revisionRequestStatus = :pending,
              revisionRequestedByUserId = :uid,
              revisionRequestedByName = :uname,
              revisionRequestedAt = :now,
              revisionReason = :reason,
              updatedAt = :now
        `,
        ExpressionAttributeValues: {
          ':pending': 'PENDING',
          ':uid': actor.userId,
          ':uname': actor.fullName,
          ':now': now,
          ':reason': reason,
        },
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: String(report.id),
      reportGroupId: String(report.reportGroupId ?? ''),
      departmentSlug: target.departmentSlug,
      versionNumber: Number(report.versionNumber ?? 1),
      action: 'REVISION_REQUESTED',
      details: `Solicitud de revisión por error: ${reason}`,
    });

    return { reportId: String(report.id), revisionRequestStatus: 'PENDING' };
  }

  if (action === 'RESOLVE_REVISION') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canResolveRevision(actor, target)) {
      throw new GovernanceHttpError(403, 'Solo ADM o SA pueden aprobar o rechazar revisiones.');
    }

    const approved = Boolean(payload.approved);
    const reviewNote = String(payload.reviewNote ?? '').trim().slice(0, 1500);
    const currentVersion = Number(report.versionNumber ?? 1);
    const reportGroupId = String(report.reportGroupId ?? '');

    if (!approved) {
      await governanceDdb.send(
        new UpdateCommand({
          TableName: env.reportTable,
          Key: { id: String(report.id) },
          UpdateExpression: `
            SET revisionRequestStatus = :rejected,
                revisionReviewedByUserId = :uid,
                revisionReviewedByName = :uname,
                revisionReviewedAt = :now,
                revisionReviewNote = :note,
                updatedAt = :now
          `,
          ExpressionAttributeValues: {
            ':rejected': 'REJECTED',
            ':uid': actor.userId,
            ':uname': actor.fullName,
            ':now': now,
            ':note': reviewNote || 'Solicitud rechazada por Administración.',
          },
        })
      );

      await appendReportAuditAndSecurityLog({
        env,
        actor,
        identity,
        reportId: String(report.id),
        reportGroupId,
        departmentSlug: target.departmentSlug,
        versionNumber: currentVersion,
        action: 'REVISION_REJECTED',
        details: `Revisión rechazada por ${actor.fullName}: ${reviewNote}`,
      });

      return { approved: false };
    }

    const nextVersionId = crypto.randomUUID();
    const nextVersionNumber = currentVersion + 1;
    const baseCode = String(report.reportCode ?? '').replace(/-V\d+$/i, '');

    const clonedDraft: Record<string, unknown> = {
      ...report,
      id: nextVersionId,
      reportCode: `${baseCode}-V${nextVersionNumber}`,
      versionNumber: nextVersionNumber,
      previousVersionId: String(report.id),
      isLatestInGroup: true,
      governanceLevel: 'DRAFT',
      integrityHash: null,
      submittedForReviewByUserId: null,
      submittedForReviewByName: null,
      submittedForReviewAt: null,
      validatedByUserId: null,
      validatedByName: null,
      validatedByRole: null,
      validatedAt: null,
      publishedByUserId: null,
      publishedByName: null,
      publishedAt: null,
      revisionRequestStatus: 'NONE',
      revisionRequestedByUserId: null,
      revisionRequestedByName: null,
      revisionRequestedAt: null,
      revisionReason: null,
      revisionReviewedByUserId: null,
      revisionReviewedByName: null,
      revisionReviewedAt: null,
      revisionReviewNote: null,
      createdAt: now,
      updatedAt: now,
    };

    if (env.domain === 'FINANCE') {
      clonedDraft.entriesJson = lockFinanceEntriesForNextVersion(report.entriesJson, currentVersion);
      clonedDraft.draftEntriesCount = 0;
    }

    await governanceDdb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: env.reportTable,
              Key: { id: String(report.id) },
              ConditionExpression: 'revisionRequestStatus = :pending',
              UpdateExpression: `
                SET isLatestInGroup = :falseVal,
                    revisionRequestStatus = :approved,
                    revisionReviewedByUserId = :uid,
                    revisionReviewedByName = :uname,
                    revisionReviewedAt = :now,
                    revisionReviewNote = :note,
                    updatedAt = :now
              `,
              ExpressionAttributeValues: {
                ':pending': 'PENDING',
                ':falseVal': false,
                ':approved': 'APPROVED',
                ':uid': actor.userId,
                ':uname': actor.fullName,
                ':now': now,
                ':note': reviewNote || 'Aprobado para nueva versión corregida.',
              },
            },
          },
          {
            Put: {
              TableName: env.reportTable,
              Item: clonedDraft,
            },
          },
        ],
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: nextVersionId,
      reportGroupId,
      departmentSlug: target.departmentSlug,
      versionNumber: nextVersionNumber,
      action: 'REVISION_APPROVED_CLONED',
      details: `v${currentVersion} congelada; creada copia v${nextVersionNumber} en Borrador por ${actor.fullName}.`,
    });

    return { approved: true, newDraftId: nextVersionId, versionNumber: nextVersionNumber };
  }

  if (action === 'TOGGLE_PUBLISH_L3') {
    const reportId = String(payload.reportId ?? '');
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    const target = toReportTarget(report);
    if (!DepartmentalGovernancePolicy.canPublishOrHideLevel3(actor, target)) {
      throw new GovernanceHttpError(403, 'No tiene permisos para publicar u ocultar este informe.');
    }

    const publish = Boolean(payload.publish);
    const stepUpAction = publish ? 'PUBLISH_REPORT_PORTAL' : 'HIDE_REPORT_PORTAL';
    const stepUp = await verifyStepUpAuth({
      ddb: governanceDdb,
      userProfileTable: env.userProfileTable,
      actorUserId: actor.userId,
      authTimeSeconds: identity.authTimeSeconds,
      action: stepUpAction,
      targetResourceId: String(report.id),
      stepUpCode: typeof payload.stepUpCode === 'string' ? payload.stepUpCode : undefined,
    });
    if (!stepUp.ok) {
      throw new GovernanceHttpError(401, stepUp.errorMessage ?? 'Verificación Step-Up requerida.');
    }

    const targetLevel = publish ? 'PUBLISHED' : 'VALIDATED';

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: String(report.id) },
        UpdateExpression: publish
          ? 'SET governanceLevel = :lvl, publishedByUserId = :uid, publishedByName = :uname, publishedAt = :now, updatedAt = :now'
          : 'SET governanceLevel = :lvl, updatedAt = :now REMOVE publishedByUserId, publishedByName, publishedAt',
        ExpressionAttributeValues: publish
          ? { ':lvl': targetLevel, ':uid': actor.userId, ':uname': actor.fullName, ':now': now }
          : { ':lvl': targetLevel, ':now': now },
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: String(report.id),
      reportGroupId: String(report.reportGroupId ?? ''),
      departmentSlug: target.departmentSlug,
      versionNumber: Number(report.versionNumber ?? 1),
      action: publish ? 'PUBLISHED_L3' : 'UNPUBLISHED_L3',
      details: publish
        ? `Publicado en Portal Interno (Nivel 3) por ${actor.fullName} (${stepUp.method}).`
        : `Ocultado de Portal Interno (regresado a Nivel 2) por ${actor.fullName} (${stepUp.method}).`,
    });

    return { reportId: String(report.id), governanceLevel: targetLevel };
  }

  return null;
}

export async function handleSharedGovernanceQuery(params: {
  env: GovernanceRuntimeEnv;
  actor: GovernanceActorContext & { churchId: string };
  action: string;
  queryParams: Record<string, unknown>;
  churchGovernanceIndex: string;
  sanitizePublishedItemExtra?: (item: Record<string, unknown>) => Record<string, unknown>;
}): Promise<Record<string, unknown> | null> {
  const { env, actor, action, queryParams } = params;

  if (action === 'LIST_SUGGESTIONS_AND_AUDIT') {
    const departmentId =
      typeof queryParams.departmentId === 'string' ? queryParams.departmentId.trim() : null;
    const departmentSlug = normalizeDepartmentSlug(
      typeof queryParams.departmentSlug === 'string' ? queryParams.departmentSlug : ''
    );
    const reportId = String(queryParams.reportId ?? '').trim();
    if (!reportId) {
      throw new GovernanceHttpError(400, 'reportId es obligatorio.');
    }

    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }

    const target = toReportTarget(report);
    if (
      (departmentSlug && target.departmentSlug !== departmentSlug) ||
      (departmentId && target.departmentId && target.departmentId !== departmentId)
    ) {
      throw new GovernanceHttpError(403, 'Informe no pertenece a este departamento.');
    }

    if (!DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, target)) {
      throw new GovernanceHttpError(403, 'Sin acceso a este contenedor departamental.');
    }

    if (
      target.governanceLevel === 'DRAFT' &&
      !DepartmentalGovernancePolicy.canViewDraft(actor, target, env.domain)
    ) {
      throw new GovernanceHttpError(403, 'Los borradores no son visibles antes de su envío a revisión.');
    }

    const authoritativeGroupId = String(report.reportGroupId ?? '');

    const [sugRes, audRes] = await Promise.all([
      governanceDdb.send(
        new QueryCommand({
          TableName: env.suggestionTable,
          IndexName: 'suggestionsByReport',
          KeyConditionExpression: 'reportId = :rid',
          ExpressionAttributeValues: { ':rid': String(report.id) },
        })
      ),
      governanceDdb.send(
        new QueryCommand({
          TableName: env.auditEventTable,
          IndexName: 'auditByReportGroup',
          KeyConditionExpression: 'reportGroupId = :gid',
          ExpressionAttributeValues: { ':gid': authoritativeGroupId },
          ScanIndexForward: false,
        })
      ),
    ]);

    return {
      suggestions: sugRes.Items ?? [],
      auditEvents: audRes.Items ?? [],
    };
  }

  if (action === 'GET_PREVIOUS_VERSIONS') {
    const departmentId =
      typeof queryParams.departmentId === 'string' ? queryParams.departmentId.trim() : null;
    const departmentSlug = normalizeDepartmentSlug(
      typeof queryParams.departmentSlug === 'string' ? queryParams.departmentSlug : ''
    );
    const reportGroupId = String(queryParams.reportGroupId ?? '').trim();
    if (!reportGroupId) {
      throw new GovernanceHttpError(400, 'reportGroupId es obligatorio.');
    }

    if (
      !DepartmentalGovernancePolicy.canViewPreviousVersions(actor, {
        departmentId,
        departmentSlug,
      })
    ) {
      throw new GovernanceHttpError(
        403,
        '403 Forbidden: No tiene autorización para consultar versiones anteriores de este departamento.'
      );
    }

    const indexName =
      env.domain === 'FINANCE' ? 'financeByReportGroup' : 'activityByReportGroup';
    const res = await governanceDdb.send(
      new QueryCommand({
        TableName: env.reportTable,
        IndexName: indexName,
        KeyConditionExpression: 'reportGroupId = :gid',
        ExpressionAttributeValues: { ':gid': reportGroupId },
        ScanIndexForward: false,
      })
    );

    const previousVersions = (res.Items ?? []).filter((item) => {
      if (item.churchId !== actor.churchId || item.isLatestInGroup) return false;
      if (departmentSlug && normalizeDepartmentSlug(String(item.departmentSlug ?? '')) !== departmentSlug) {
        return false;
      }
      if (departmentId && item.departmentId && String(item.departmentId) !== departmentId) {
        return false;
      }
      return true;
    });

    return { items: previousVersions };
  }

  if (action === 'LIST_PUBLISHED_L3') {
    const res = await governanceDdb.send(
      new QueryCommand({
        TableName: env.reportTable,
        IndexName: params.churchGovernanceIndex,
        KeyConditionExpression: 'churchId = :cid AND governanceLevel = :lvl',
        ExpressionAttributeValues: {
          ':cid': actor.churchId,
          ':lvl': 'PUBLISHED',
        },
      })
    );

    const sanitized = (res.Items ?? [])
      .filter((item) => item.isLatestInGroup === true)
      .map((item) => {
        const baseClean = sanitizePublishedItem(item);
        return params.sanitizePublishedItemExtra
          ? params.sanitizePublishedItemExtra(baseClean)
          : baseClean;
      });

    return { items: sanitized };
  }

  return null;
}