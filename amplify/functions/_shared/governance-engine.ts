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

export function extractEventIdentity(event: any): EventIdentity {
  const claims = event?.identity?.claims ?? {};
  const sub = String(event?.identity?.sub ?? claims.sub ?? '').trim();
  if (!sub) {
    throw new GovernanceHttpError(401, 'Sesión no autenticada.');
  }
  const rawGroups = claims['cognito:groups'];
  const groups = Array.isArray(rawGroups)
    ? rawGroups.map(String)
    : typeof rawGroups === 'string'
      ? rawGroups.split(',').map((g) => g.trim())
      : [];

  return {
    sub,
    email: typeof claims.email === 'string' ? claims.email.toLowerCase() : undefined,
    authTimeSeconds: Number(claims.auth_time ?? 0),
    sourceIp: event?.request?.headers?.['x-forwarded-for']?.split(',')[0]?.trim(),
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
        canFinance: true,
        canActivities: true,
        canGeneralTreasury: true,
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

export async function handleSharedGovernanceLifecycle(params: {
  env: GovernanceRuntimeEnv;
  actor: GovernanceActorContext & { churchId: string; email: string };
  identity: EventIdentity;
  action: string;
  payload: Record<string, any>;
  buildHashInput: (report: Record<string, any>) => Record<string, unknown>;
  onBeforeValidate?: (report: Record<string, any>) => void;
}): Promise<Record<string, unknown> | null> {
  const { env, actor, identity, action, payload } = params;
  const now = new Date().toISOString();

  if (action === 'ADD_SUGGESTION') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canCommentOrSuggest(actor, report as any)) {
      throw new GovernanceHttpError(403, 'No tiene permisos para agregar sugerencias a este informe.');
    }
    const comment = String(payload.comment ?? '').trim();
    if (comment.length < 3) {
      throw new GovernanceHttpError(400, 'La sugerencia debe contener al menos 3 caracteres.');
    }

    const suggestionId = crypto.randomUUID();
    await governanceDdb.send(
      new PutCommand({
        TableName: env.suggestionTable,
        Item: {
          id: suggestionId,
          reportId: report.id,
          reportType: env.domain,
          reportGroupId: report.reportGroupId,
          departmentSlug: report.departmentSlug,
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
      reportId: report.id,
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: report.versionNumber,
      action: 'SUGGESTION_ADDED',
      details: `Sugerencia registrada por ${actor.fullName} (${actor.baseRole}).`,
    });

    return { suggestionId };
  }

if (action === 'RESOLVE_SUGGESTION') {
    const sugRes = await governanceDdb.send(
      new GetCommand({ TableName: env.suggestionTable, Key: { id: payload.suggestionId } })
    );
    const suggestion = sugRes.Item;
    if (!suggestion) {
      throw new GovernanceHttpError(404, 'Sugerencia no encontrada.');
    }
    if (!DepartmentalGovernancePolicy.canEditDraft(actor, suggestion.departmentSlug, env.domain)) {
      throw new GovernanceHttpError(403, 'Solo el OP autorizado del departamento puede marcar sugerencias como atendidas.');
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.suggestionTable,
        Key: { id: suggestion.id },
        UpdateExpression: 'SET resolved = :t, resolvedByName = :by, resolvedAt = :now',
        ExpressionAttributeValues: {
          ':t': true,
          ':by': actor.fullName,
          ':now': now,
        },
      })
    );
    return { suggestionId: suggestion.id, resolved: true };
  }

  if (action === 'SEND_TO_REVIEW') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canSendToReview(actor, report as any, env.domain)) {
      throw new GovernanceHttpError(403, 'Solo el OP autorizado de este departamento puede enviar a revisión.');
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: report.id },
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
      reportId: report.id,
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: report.versionNumber,
      action: 'SENT_TO_REVIEW',
      details: `Enviado a revisión del Líder/Administración por ${actor.fullName}.`,
    });

    return { reportId: report.id, governanceLevel: 'IN_REVIEW' };
  }

  if (action === 'RETURN_TO_DRAFT') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canReturnToDraft(actor, report as any)) {
      throw new GovernanceHttpError(403, 'No tiene permisos para devolver este informe a borrador.');
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: report.id },
        ConditionExpression: 'governanceLevel = :inReview',
        UpdateExpression: 'SET governanceLevel = :draft, updatedAt = :now',
        ExpressionAttributeValues: {
          ':inReview': 'IN_REVIEW',
          ':draft': 'DRAFT',
          ':now': now,
        },
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: report.id,
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: report.versionNumber,
      action: 'RETURNED_TO_DRAFT',
      details: `Devuelto a borrador con observaciones por ${actor.fullName} (${actor.baseRole}).`,
    });

    return { reportId: report.id, governanceLevel: 'DRAFT' };
  }

  if (action === 'VALIDATE_AND_PUBLISH' || action === 'VALIDATE_L2') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canValidateReport(actor, report as any)) {
      throw new GovernanceHttpError(
        403,
        'Solo el Líder del departamento o Administración (ADM/SA) puede validar y publicar.'
      );
    }

    if (params.onBeforeValidate) {
      params.onBeforeValidate(report);
    }

    // ADM y SA exigen Step-Up cuando publican directamente en Nivel 3
    const alsoPublishLevel3 = action === 'VALIDATE_AND_PUBLISH';
    if (alsoPublishLevel3 && (actor.baseRole === 'ADM' || actor.baseRole === 'SA')) {
      const stepUp = await verifyStepUpAuth({
        ddb: governanceDdb,
        userProfileTable: env.userProfileTable,
        actorUserId: actor.userId,
        authTimeSeconds: identity.authTimeSeconds,
        action: 'PUBLISH_REPORT_L3',
        targetResourceId: report.id,
        stepUpCode: payload.stepUpCode,
      });
      if (!stepUp.ok) {
        throw new GovernanceHttpError(401, stepUp.errorMessage ?? 'Verificación Step-Up requerida.');
      }
    }

    const integrityHash = computeCanonicalSha256(params.buildHashInput(report));
    const targetLevel = alsoPublishLevel3 ? 'PUBLISHED' : 'VALIDATED';

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: report.id },
        ConditionExpression: 'governanceLevel = :draft OR governanceLevel = :inReview',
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
                updatedAt = :now
          `
          : `
            SET governanceLevel = :targetLvl,
                integrityHash = :hash,
                validatedByUserId = :uid,
                validatedByName = :uname,
                validatedByRole = :urole,
                validatedAt = :now,
                updatedAt = :now
          `,
        ExpressionAttributeValues: {
          ':draft': 'DRAFT',
          ':inReview': 'IN_REVIEW',
          ':targetLvl': targetLevel,
          ':hash': integrityHash,
          ':uid': actor.userId,
          ':uname': actor.fullName,
          ':urole': actor.baseRole,
          ':now': now,
        },
      })
    );

    await appendReportAuditAndSecurityLog({
      env,
      actor,
      identity,
      reportId: report.id,
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: report.versionNumber,
      action: targetLevel,
      details: `Informe congelado en ${targetLevel} por ${actor.fullName} (${actor.baseRole}). SHA-256: ${integrityHash.slice(0, 16)}...`,
    });

    return { reportId: report.id, governanceLevel: targetLevel, integrityHash };
  }

  if (action === 'REQUEST_REVISION') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canRequestRevision(actor, report as any, env.domain)) {
      throw new GovernanceHttpError(403, 'No puede solicitar revisión por error para este informe.');
    }
    const reason = String(payload.reason ?? '').trim();
    if (reason.length < 10) {
      throw new GovernanceHttpError(400, 'Debe detallar el motivo del error (mínimo 10 caracteres).');
    }

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: report.id },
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
      reportId: report.id,
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: report.versionNumber,
      action: 'REVISION_REQUESTED',
      details: `Solicitud de revisión por error: ${reason}`,
    });

    return { reportId: report.id, revisionRequestStatus: 'PENDING' };
  }

  if (action === 'RESOLVE_REVISION') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canResolveRevision(actor, report as any)) {
      throw new GovernanceHttpError(403, 'Solo ADM o SA pueden aprobar o rechazar revisiones.');
    }

    const approved = Boolean(payload.approved);
    const reviewNote = String(payload.reviewNote ?? '').trim();

    if (!approved) {
      await governanceDdb.send(
        new UpdateCommand({
          TableName: env.reportTable,
          Key: { id: report.id },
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
        reportId: report.id,
        reportGroupId: report.reportGroupId,
        departmentSlug: report.departmentSlug,
        versionNumber: report.versionNumber,
        action: 'REVISION_REJECTED',
        details: `Revisión rechazada por ${actor.fullName}: ${reviewNote}`,
      });

      return { approved: false };
    }

    // Clonación transaccional: conserva vN congelado y crea v(N+1) completo en DRAFT
    const nextVersionId = crypto.randomUUID();
    const nextVersionNumber = Number(report.versionNumber) + 1;
    const baseCode = String(report.reportCode ?? '').replace(/-V\d+$/i, '');

    const clonedDraft = {
      ...report,
      id: nextVersionId,
      reportCode: `${baseCode}-V${nextVersionNumber}`,
      versionNumber: nextVersionNumber,
      previousVersionId: report.id,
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

    await governanceDdb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: env.reportTable,
              Key: { id: report.id },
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
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: nextVersionNumber,
      action: 'REVISION_APPROVED_CLONED',
      details: `v${report.versionNumber} congelada; creada copia v${nextVersionNumber} en Borrador por ${actor.fullName}.`,
    });

    return { approved: true, newDraftId: nextVersionId, versionNumber: nextVersionNumber };
  }

  if (action === 'TOGGLE_PUBLISH_L3') {
    const reportRes = await governanceDdb.send(
      new GetCommand({ TableName: env.reportTable, Key: { id: payload.reportId } })
    );
    const report = reportRes.Item;
    if (!report || report.churchId !== actor.churchId) {
      throw new GovernanceHttpError(404, 'Informe no encontrado.');
    }
    if (!DepartmentalGovernancePolicy.canPublishOrHideLevel3(actor, report as any)) {
      throw new GovernanceHttpError(403, 'No tiene permisos para publicar u ocultar este informe.');
    }

    const stepUp = await verifyStepUpAuth({
      ddb: governanceDdb,
      userProfileTable: env.userProfileTable,
      actorUserId: actor.userId,
      authTimeSeconds: identity.authTimeSeconds,
      action: 'PUBLISH_REPORT_L3',
      targetResourceId: report.id,
      stepUpCode: payload.stepUpCode,
    });
    if (!stepUp.ok) {
      throw new GovernanceHttpError(401, stepUp.errorMessage ?? 'Verificación Step-Up requerida.');
    }

    const publish = Boolean(payload.publish);
    const targetLevel = publish ? 'PUBLISHED' : 'VALIDATED';

    await governanceDdb.send(
      new UpdateCommand({
        TableName: env.reportTable,
        Key: { id: report.id },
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
      reportId: report.id,
      reportGroupId: report.reportGroupId,
      departmentSlug: report.departmentSlug,
      versionNumber: report.versionNumber,
      action: publish ? 'PUBLISHED_L3' : 'UNPUBLISHED_L3',
      details: publish
        ? `Publicado en Portal Interno (Nivel 3) por ${actor.fullName} (${stepUp.method}).`
        : `Ocultado de Portal Interno (regresado a Nivel 2) por ${actor.fullName} (${stepUp.method}).`,
    });

    return { reportId: report.id, governanceLevel: targetLevel };
  }

  return null;
}

export async function handleSharedGovernanceQuery(params: {
  env: GovernanceRuntimeEnv;
  actor: GovernanceActorContext & { churchId: string };
  action: string;
  queryParams: Record<string, any>;
  churchGovernanceIndex: string;
}): Promise<Record<string, unknown> | null> {
  const { env, actor, action, queryParams } = params;

  if (action === 'LIST_SUGGESTIONS_AND_AUDIT') {
    const departmentSlug = normalizeDepartmentSlug(queryParams.departmentSlug);
    if (!DepartmentalGovernancePolicy.canAccessDepartmentContainer(actor, departmentSlug)) {
      throw new GovernanceHttpError(403, 'Sin acceso a este contenedor departamental.');
    }

    const [sugRes, audRes] = await Promise.all([
      governanceDdb.send(
        new QueryCommand({
          TableName: env.suggestionTable,
          IndexName: 'suggestionsByReport',
          KeyConditionExpression: 'reportId = :rid',
          ExpressionAttributeValues: { ':rid': String(queryParams.reportId ?? '') },
        })
      ),
      governanceDdb.send(
        new QueryCommand({
          TableName: env.auditEventTable,
          IndexName: 'auditByReportGroup',
          KeyConditionExpression: 'reportGroupId = :gid',
          ExpressionAttributeValues: { ':gid': String(queryParams.reportGroupId ?? '') },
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
    const departmentSlug = normalizeDepartmentSlug(queryParams.departmentSlug);
    const reportGroupId = String(queryParams.reportGroupId ?? '').trim();
    if (!departmentSlug || !reportGroupId) {
      throw new GovernanceHttpError(400, 'departmentSlug y reportGroupId son obligatorios.');
    }

    if (!DepartmentalGovernancePolicy.canViewPreviousVersions(actor, departmentSlug)) {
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

    const previousVersions = (res.Items ?? []).filter(
      (item) =>
        item.churchId === actor.churchId &&
        normalizeDepartmentSlug(item.departmentSlug) === departmentSlug &&
        !item.isLatestInGroup
    );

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

    // Saneamiento Zero Trust: nunca expone borradores ni notas internas de revisión en Nivel 3
    const sanitized = (res.Items ?? [])
      .filter((item) => item.isLatestInGroup === true)
      .map(
        ({
          revisionReason: _rr,
          revisionReviewNote: _rn,
          revisionRequestedByUserId: _ru,
          revisionReviewedByUserId: _rv,
          ...cleanItem
        }) => cleanItem
      );

    return { items: sanitized };
  }

  return null;
}