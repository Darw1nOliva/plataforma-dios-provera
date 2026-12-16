import crypto from 'node:crypto';
import type { AppSyncResolverEvent, AppSyncIdentityCognito } from 'aws-lambda';
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
  AdminListGroupsForUserCommand,
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminSetUserMFAPreferenceCommand,
  AdminSetUserPasswordCommand,
  AdminUserGlobalSignOutCommand,
  ListUsersCommand,
  ListUsersInGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { sendCloudflareEmail, type MailerResult } from '../cloudflare-mailer/handler';

const cognito = new CognitoIdentityProviderClient({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const USER_POOL_ID = process.env.USER_POOL_ID ?? '';
const USER_PROFILE_TABLE = process.env.USER_PROFILE_TABLE ?? '';
const AUDIT_LOG_TABLE = process.env.AUDIT_LOG_TABLE ?? '';
const APP_BASE_URL = (process.env.APP_BASE_URL ?? 'https://dev.addiosproveera.org').replace(/\/$/, '');

type BaseRole = 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';
const VALID_ROLES: readonly BaseRole[] = ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'];
const ELEVATED_ROLES: readonly BaseRole[] = ['SA', 'ADM'];

const STEP_UP_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const STEP_UP_MAX_ATTEMPTS = 3;
const FRESH_AUTH_STANDARD_SECONDS = 300; // 5 minutos para cambios de rol/estado/contraseña
const FRESH_AUTH_MFA_RESET_SECONDS = 120; // 2 minutos para reseteo MFA asistido

/**
 * Amplify Gen 2 (`a.handler.function`) envía `fieldName` en la raíz del evento,
 * mientras que resolvers AppSync clásicos usan `event.info.fieldName`.
 */
type AmplifyDataFunctionEvent = Partial<AppSyncResolverEvent<Record<string, unknown>>> & {
  fieldName?: string;
  typeName?: string;
  arguments?: Record<string, unknown>;
  identity?: AppSyncIdentityCognito | Record<string, unknown> | null;
};

function resolveFieldName(event: AmplifyDataFunctionEvent): string {
  return event?.fieldName ?? event?.info?.fieldName ?? '';
}

function formatMailErrorForAudit(res: MailerResult): string {
  const code = res.errorCode !== undefined ? `[${res.errorCode}] ` : '';
  return `${code}${res.errorMessage ?? 'error desconocido'}`.slice(0, 180);
}

interface StepUpChallengeRecord {
  hash: string;
  action: string;
  targetUserId: string;
  expiresAt: string;
  attempts: number;
}

interface ActorContext {
  userId: string;
  email: string;
  fullName: string;
  role: 'SA' | 'ADM';
  authTimeSeconds: number;
  sourceIp: string;
}

interface TargetCognitoUser {
  userId: string;
  username: string;
  email: string;
  fullName: string;
  enabled: boolean;
  userStatus: string;
  groups: string[];
  baseRole: BaseRole;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatHondurasNow(): string {
  return new Intl.DateTimeFormat('es-HN', {
    timeZone: 'America/Tegucigalpa',
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
  }).format(new Date());
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function isValidRole(value: string): value is BaseRole {
  return (VALID_ROLES as readonly string[]).includes(value);
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function isValidIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function validateTemporaryPasswordPolicy(pwd: string): string | null {
  if (pwd.length < 12 || pwd.length > 64) {
    return 'La contraseña temporal debe tener entre 12 y 64 caracteres.';
  }
  if (pwd.trim() !== pwd || /\s/.test(pwd)) {
    return 'La contraseña temporal no puede contener espacios.';
  }
  if (!/[A-Z]/.test(pwd)) {
    return 'La contraseña temporal debe incluir al menos una letra mayúscula (A-Z).';
  }
  if (!/[a-z]/.test(pwd)) {
    return 'La contraseña temporal debe incluir al menos una letra minúscula (a-z).';
  }
  if (!/\d/.test(pwd)) {
    return 'La contraseña temporal debe incluir al menos un número (0-9).';
  }
  if (!/[^A-Za-z0-9]/.test(pwd)) {
    return 'La contraseña temporal debe incluir al menos un símbolo (!@#$%^&*).';
  }
  return null;
}

function generateStrongTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+';
  const all = upper + lower + digits + symbols;

  const chars: string[] = [
    upper[crypto.randomInt(0, upper.length)],
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    digits[crypto.randomInt(0, digits.length)],
    symbols[crypto.randomInt(0, symbols.length)],
    symbols[crypto.randomInt(0, symbols.length)],
  ];

  while (chars.length < 16) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

function hashSecretCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(code.trim(), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecretCode(code: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(code.trim(), salt, 32);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

/**
 * Matriz de Roles v2.0 + Segregación de Funciones (SoD) en servidor.
 */
function sanitizeCapabilitiesForRole(
  baseRole: BaseRole,
  input: {
    canFinance?: unknown;
    canActivities?: unknown;
    canMedia?: unknown;
    canGeneralTreasury?: unknown;
  }
) {
  if (baseRole === 'OP') {
    return {
      canFinance: Boolean(input.canFinance),
      canActivities: Boolean(input.canActivities),
      canMedia: Boolean(input.canMedia),
      canGeneralTreasury: Boolean(input.canGeneralTreasury),
    };
  }
  if (baseRole === 'LIDER') {
    return {
      canFinance: false, // SoD: LIDER valida/publica, no crea borradores
      canActivities: false, // LIDER ya puede crear actividades por rol base
      canMedia: Boolean(input.canMedia),
      canGeneralTreasury: Boolean(input.canGeneralTreasury),
    };
  }
  return {
    canFinance: false,
    canActivities: false,
    canMedia: false,
    canGeneralTreasury: false,
  };
}

function assertHierarchyAllowed(actorRole: 'SA' | 'ADM', targetRole: BaseRole): boolean {
  if (actorRole === 'SA') return true;
  return !(ELEVATED_ROLES as readonly string[]).includes(targetRole);
}

async function writeAuditLog(entry: {
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetResource?: string;
  method: string;
  outcome: 'SUCCESS' | 'REJECTED' | 'BLOCKED' | 'FAILED';
  ipAddress?: string;
  details?: string;
}) {
  if (!AUDIT_LOG_TABLE) return;
  const now = new Date().toISOString();
  await ddb.send(
    new PutCommand({
      TableName: AUDIT_LOG_TABLE,
      Item: {
        id: crypto.randomUUID(),
        __typename: 'SecurityAuditLog',
        timestamp: now,
        createdAt: now,
        updatedAt: now,
        actorUserId: entry.actorUserId,
        actorEmail: entry.actorEmail,
        actorRole: entry.actorRole,
        action: entry.action,
        targetResource: entry.targetResource ?? 'USER_ADMIN',
        method: entry.method,
        outcome: entry.outcome,
        ipAddress: entry.ipAddress ?? '',
        details: (entry.details ?? '').slice(0, 600),
      },
    })
  );
}

async function resolveActor(
  event: AmplifyDataFunctionEvent
): Promise<ActorContext> {
  const identity = event.identity as AppSyncIdentityCognito | undefined;
  if (!identity || typeof identity.sub !== 'string') {
    throw new Error('Acceso denegado: se requiere una sesión autenticada.');
  }

  const groups = identity.groups ?? [];
  const role: 'SA' | 'ADM' | null = groups.includes('SA')
    ? 'SA'
    : groups.includes('ADM')
      ? 'ADM'
      : null;

  if (!role) {
    throw new Error('Acceso denegado: tu rol no tiene privilegios de administración de usuarios.');
  }

  const userId = identity.sub;
  let email = String(identity.claims?.email ?? '');
  let fullName = String(identity.claims?.name ?? 'Administrador');

  const listRes = await cognito.send(
    new ListUsersCommand({
      UserPoolId: USER_POOL_ID,
      Filter: `sub = "${userId.replace(/"/g, '')}"`,
      Limit: 1,
    })
  );
  const cognitoActor = listRes.Users?.[0];
  if (!cognitoActor || cognitoActor.Enabled === false) {
    throw new Error('Tu cuenta administrativa no está habilitada para realizar esta operación.');
  }

  const attrs = cognitoActor.Attributes ?? [];
  email = attrs.find((a) => a.Name === 'email')?.Value ?? email;
  fullName = attrs.find((a) => a.Name === 'name')?.Value ?? fullName;

  if (!email) {
    throw new Error('No se pudo verificar el correo institucional del administrador.');
  }

  const authTimeSeconds = Number(identity.claims?.auth_time ?? 0);
  const sourceIp = Array.isArray(identity.sourceIp) ? String(identity.sourceIp[0] ?? '') : '';

  return {
    userId,
    email: email.toLowerCase(),
    fullName,
    role,
    authTimeSeconds,
    sourceIp,
  };
}

async function resolveTargetUser(targetUserId: string): Promise<TargetCognitoUser | null> {
  const cleanId = targetUserId.trim();
  if (!cleanId) return null;

  const listRes = await cognito.send(
    new ListUsersCommand({
      UserPoolId: USER_POOL_ID,
      Filter: `sub = "${cleanId.replace(/"/g, '')}"`,
      Limit: 1,
    })
  );

  const found = listRes.Users?.[0];
  if (!found?.Username) return null;

  const getRes = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: USER_POOL_ID,
      Username: found.Username,
    })
  );

  const groupsRes = await cognito.send(
    new AdminListGroupsForUserCommand({
      UserPoolId: USER_POOL_ID,
      Username: found.Username,
    })
  );

  const groups = (groupsRes.Groups ?? [])
    .map((g) => g.GroupName)
    .filter((g): g is string => Boolean(g));

  const resolvedRole: BaseRole =
    VALID_ROLES.find((r) => groups.includes(r)) ?? 'MIEM';

  const attrs = getRes.UserAttributes ?? [];
  const email = (attrs.find((a) => a.Name === 'email')?.Value ?? '').toLowerCase();
  const fullName = attrs.find((a) => a.Name === 'name')?.Value ?? 'Usuario Institucional';

  return {
    userId: cleanId,
    username: found.Username,
    email,
    fullName,
    enabled: getRes.Enabled !== false,
    userStatus: getRes.UserStatus ?? 'UNKNOWN',
    groups,
    baseRole: resolvedRole,
  };
}

async function countEnabledSuperAdmins(): Promise<number> {
  let count = 0;
  let nextToken: string | undefined;

  do {
    const res = await cognito.send(
      new ListUsersInGroupCommand({
        UserPoolId: USER_POOL_ID,
        GroupName: 'SA',
        Limit: 60,
        NextToken: nextToken,
      })
    );
    for (const u of res.Users ?? []) {
      if (u.Enabled !== false) count += 1;
    }
    nextToken = res.NextToken;
  } while (nextToken);

  return count;
}

async function verifyStepUpAuth(params: {
  actor: ActorContext;
  action: string;
  targetUserId: string;
  stepUpCode?: string;
  maxFreshSeconds: number;
}): Promise<{ ok: boolean; method: string; errorMessage?: string }> {
  const { actor, action, targetUserId, stepUpCode, maxFreshSeconds } = params;
  const cleanCode = (stepUpCode ?? '').replace(/\D/g, '');

  if (cleanCode.length > 0) {
    if (cleanCode.length !== 6) {
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: 'El código de verificación Step-Up debe tener exactamente 6 dígitos.',
      };
    }

    const profileRes = await ddb.send(
      new GetCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: actor.userId },
      })
    );

    const challenge = profileRes.Item?._stepUpChallenge as StepUpChallengeRecord | undefined;
    if (!challenge) {
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: 'No hay un código Step-Up activo. Solicita un nuevo código de verificación.',
      };
    }

    if (Date.now() > Date.parse(challenge.expiresAt)) {
      await ddb.send(
        new UpdateCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId: actor.userId },
          UpdateExpression: 'REMOVE #ch SET updatedAt = :now',
          ExpressionAttributeNames: { '#ch': '_stepUpChallenge' },
          ExpressionAttributeValues: { ':now': new Date().toISOString() },
        })
      );
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: 'El código Step-Up expiró. Solicita un código nuevo para continuar.',
      };
    }

    if (
      challenge.action !== action ||
      (challenge.targetUserId && challenge.targetUserId !== targetUserId)
    ) {
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: 'El código Step-Up no corresponde a esta operación o usuario objetivo.',
      };
    }

    if (challenge.attempts >= STEP_UP_MAX_ATTEMPTS) {
      await ddb.send(
        new UpdateCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId: actor.userId },
          UpdateExpression: 'REMOVE #ch SET updatedAt = :now',
          ExpressionAttributeNames: { '#ch': '_stepUpChallenge' },
          ExpressionAttributeValues: { ':now': new Date().toISOString() },
        })
      );
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: 'Se alcanzó el límite de intentos del código Step-Up. Solicita uno nuevo.',
      };
    }

    const valid = verifySecretCode(cleanCode, challenge.hash);
    if (!valid) {
      const nextAttempts = challenge.attempts + 1;
      await ddb.send(
        new UpdateCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId: actor.userId },
          UpdateExpression: 'SET #ch.attempts = :att, updatedAt = :now',
          ExpressionAttributeNames: { '#ch': '_stepUpChallenge' },
          ExpressionAttributeValues: {
            ':att': nextAttempts,
            ':now': new Date().toISOString(),
          },
        })
      );
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: `Código Step-Up incorrecto (intento ${nextAttempts} de ${STEP_UP_MAX_ATTEMPTS}).`,
      };
    }

    try {
      await ddb.send(
        new UpdateCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId: actor.userId },
          UpdateExpression: 'REMOVE #ch SET updatedAt = :now',
          ConditionExpression: '#ch.#h = :expectedHash',
          ExpressionAttributeNames: { '#ch': '_stepUpChallenge', '#h': 'hash' },
          ExpressionAttributeValues: {
            ':expectedHash': challenge.hash,
            ':now': new Date().toISOString(),
          },
        })
      );
    } catch (condErr) {
      const errName = (condErr as { name?: string })?.name ?? '';
      if (errName === 'ConditionalCheckFailedException') {
        return {
          ok: false,
          method: 'STEP_UP_CODE',
          errorMessage: 'Este código Step-Up ya fue utilizado. Solicita uno nuevo.',
        };
      }
      throw condErr;
    }

    return { ok: true, method: 'SRP+TOTP+STEP_UP_OTP' };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (actor.authTimeSeconds > 0 && nowSeconds - actor.authTimeSeconds <= maxFreshSeconds) {
    return { ok: true, method: 'SRP+TOTP_FRESH' };
  }

  return {
    ok: false,
    method: 'STEP_UP_REQUIRED',
    errorMessage:
      'Se requiere verificación Step-Up para esta acción crítica. Solicita un código de 6 dígitos a tu correo institucional o vuelve a iniciar sesión con tu autenticador TOTP.',
  };
}

/**
 * Envío híbrido de invitación / contraseña temporal:
 * 1) Intenta correo institucional en español vía Cloudflare Email Service.
 * 2) Si Cloudflare rechaza el destinatario/envío, usa respaldo automático AWS Cognito (RESEND).
 */
async function deliverTemporaryCredentialEmail(params: {
  email: string;
  fullName: string;
  baseRole: BaseRole;
  departmentId?: string;
  temporaryPassword: string;
  cognitoUsername: string;
  actor: ActorContext;
  isPasswordReset: boolean;
}): Promise<{
  mailSent: boolean;
  mailProvider: 'CLOUDFLARE' | 'COGNITO_FALLBACK' | 'NONE';
  mailErrorCode?: number;
  deliveryAudit: string;
}> {
  const {
    email,
    fullName,
    baseRole,
    departmentId,
    temporaryPassword,
    cognitoUsername,
    actor,
    isPasswordReset,
  } = params;

  let mailSent = false;
  let mailProvider: 'CLOUDFLARE' | 'COGNITO_FALLBACK' | 'NONE' = 'NONE';
  let mailErrorCode: number | undefined;
  let mailErrorAudit = '';

  try {
    const loginUrl = `${APP_BASE_URL}/admin/login`;
    const subject = isPasswordReset
      ? 'Nueva Contraseña Temporal de Acceso — Iglesia Dios Proveerá'
      : 'Bienvenido a la Plataforma Institucional — Iglesia Dios Proveerá';
    const headline = isPasswordReset
      ? 'Restablecimiento de Contraseña Temporal'
      : 'Iglesia Dios Proveerá — Acceso Institucional';
    const introText = isPasswordReset
      ? `Se ha generado una nueva contraseña temporal para tu cuenta institucional (${baseRole}).`
      : `Se ha creado tu cuenta en la plataforma administrativa con el rol asignado ${baseRole}${departmentId ? ` (Ministerio/Depto: ${departmentId})` : ''}.`;

    const mailRes = await sendCloudflareEmail({
      to: email,
      subject,
      text: `Hola ${fullName}. ${introText} Ingresa en ${loginUrl} con tu correo (${email}) y tu contraseña temporal (vigente 3 días): ${temporaryPassword}. Al entrar deberás definir una contraseña nueva de al menos 12 caracteres y validar tu app autenticadora MFA TOTP.`,
      html: `
        <div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="color:#B61F2B;margin-top:0;">${escapeHtml(headline)}</h2>
          <p>Hola <strong>${escapeHtml(fullName)}</strong>,</p>
          <p>${escapeHtml(introText)}</p>
          <div style="background:#f9f6f1;border:1px solid #e6dfd5;border-radius:10px;padding:16px;margin:18px 0;">
            <p style="margin:0 0 8px;"><strong>Usuario:</strong> ${escapeHtml(email)}</p>
            <p style="margin:0 0 8px;"><strong>Contraseña temporal (válida 3 días):</strong></p>
            <div style="font-family:monospace;font-size:18px;font-weight:700;background:#181414;color:#FAF6F0;padding:10px 14px;border-radius:8px;letter-spacing:1px;">
              ${escapeHtml(temporaryPassword)}
            </div>
          </div>
          <p><strong>Pasos obligatorios al ingresar:</strong></p>
          <ol style="padding-left:20px;line-height:1.6;">
            <li>Ingresa en <a href="${escapeHtml(loginUrl)}" style="color:#B61F2B;">${escapeHtml(loginUrl)}</a>.</li>
            <li>Define tu contraseña definitiva (mínimo 12 caracteres: mayúscula, minúscula, número y símbolo).</li>
            <li>Completa la verificación o vinculación de tu app autenticadora (MFA TOTP).</li>
          </ol>
          <p style="font-size:12px;color:#666;margin-top:20px;">Gestionado por ${escapeHtml(actor.fullName)} (${escapeHtml(actor.role)}) el ${escapeHtml(formatHondurasNow())} (Hora Honduras).</p>
        </div>
      `,
    });

    if (mailRes.ok) {
      mailSent = true;
      mailProvider = 'CLOUDFLARE';
    } else {
      mailErrorCode = mailRes.errorCode;
      mailErrorAudit = formatMailErrorForAudit(mailRes);
      console.warn('[USER_ADMIN_MAIL_REJECTED]', {
        action: isPasswordReset ? 'USER_PASSWORD_RESET' : 'USER_CREATED',
        errorCode: mailRes.errorCode,
        errorMessage: mailRes.errorMessage,
      });
    }
  } catch (mailErr) {
    mailErrorAudit = mailErr instanceof Error ? mailErr.message.slice(0, 160) : 'excepción';
    console.warn('[USER_ADMIN_MAIL_WARNING] Error enviando correo:', mailErrorAudit);
  }

  let cognitoFallbackError = '';
  if (!mailSent) {
    try {
      await cognito.send(
        new AdminCreateUserCommand({
          UserPoolId: USER_POOL_ID,
          Username: cognitoUsername,
          TemporaryPassword: temporaryPassword,
          MessageAction: 'RESEND',
          DesiredDeliveryMediums: ['EMAIL'],
        })
      );
      mailSent = true;
      mailProvider = 'COGNITO_FALLBACK';
    } catch (fallbackErr) {
      cognitoFallbackError =
        fallbackErr instanceof Error ? fallbackErr.message.slice(0, 140) : 'error Cognito RESEND';
      console.error('[USER_ADMIN_COGNITO_FALLBACK_ERROR]', { error: cognitoFallbackError });
    }
  }

  const deliveryAudit =
    mailProvider === 'CLOUDFLARE'
      ? 'ENVIADO (Cloudflare)'
      : mailProvider === 'COGNITO_FALLBACK'
        ? `ENVIADO (Respaldo AWS Cognito; Cloudflare falló: ${mailErrorAudit || 'sin detalle'})`
        : `PENDIENTE (Cloudflare: ${mailErrorAudit || 'sin detalle'}; Cognito: ${cognitoFallbackError || 'sin detalle'})`;

  return {
    mailSent,
    mailProvider,
    mailErrorCode,
    deliveryAudit,
  };
}

export const handler = async (event: AmplifyDataFunctionEvent) => {
  const fieldName = resolveFieldName(event);

  if (!fieldName) {
    console.error('[USER_ADMIN_INVALID_EVENT]', JSON.stringify({ keys: Object.keys(event ?? {}) }));
    throw new Error('Invocación inválida: no se recibió el identificador de operación GraphQL.');
  }

  if (!USER_POOL_ID || !USER_PROFILE_TABLE) {
    throw new Error('Configuración incompleta en Lambda user-admin (USER_POOL_ID / USER_PROFILE_TABLE).');
  }

  const actor = await resolveActor(event);

  // =========================================================================
  // 1. SOLICITAR CÓDIGO STEP-UP DE 6 DÍGITOS (ENVIADO AL CORREO DEL ACTOR)
  // =========================================================================
  if (fieldName === 'requestAdminStepUpCode') {
    const action = String(event.arguments?.action ?? '').trim().toUpperCase();
    const targetUserId = String(event.arguments?.targetUserId ?? '').trim();

    const allowedActions = [
      'CREATE_ELEVATED_USER',
      'UPDATE_USER',
      'SET_USER_STATUS',
      'MFA_RESET',
      'SET_USER_PASSWORD',
    ];
    if (!allowedActions.includes(action)) {
      return {
        ok: false,
        message: 'Acción Step-Up no reconocida.',
      };
    }

    const plainCode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + STEP_UP_CODE_TTL_MS).toISOString();
    const now = new Date().toISOString();

    const challenge: StepUpChallengeRecord = {
      hash: hashSecretCode(plainCode),
      action,
      targetUserId,
      expiresAt,
      attempts: 0,
    };

    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: actor.userId },
        UpdateExpression:
          'SET #ch = :challenge, updatedAt = :now, createdAt = if_not_exists(createdAt, :now), email = :email, fullName = :fullName, baseRole = if_not_exists(baseRole, :role), #st = if_not_exists(#st, :active), #tn = if_not_exists(#tn, :tn)',
        ExpressionAttributeNames: {
          '#ch': '_stepUpChallenge',
          '#st': 'status',
          '#tn': '__typename',
        },
        ExpressionAttributeValues: {
          ':challenge': challenge,
          ':now': now,
          ':email': actor.email,
          ':fullName': actor.fullName,
          ':role': actor.role,
          ':active': 'ACTIVE',
          ':tn': 'UserProfile',
        },
      })
    );

    const actionLabels: Record<string, string> = {
      CREATE_ELEVATED_USER: 'Creación de usuario administrativo (SA/ADM)',
      UPDATE_USER: 'Modificación de rol o permisos de usuario',
      SET_USER_STATUS: 'Activación o suspensión de cuenta de usuario',
      MFA_RESET: 'Restablecimiento asistido de MFA TOTP',
      SET_USER_PASSWORD: 'Reenvío de invitación / restablecimiento de contraseña temporal',
    };

    const mailRes = await sendCloudflareEmail({
      to: actor.email,
      subject: `Código Step-Up (${plainCode}) — Iglesia Dios Proveerá`,
      text: `Hola ${actor.fullName}. Tu código de verificación Step-Up para "${actionLabels[action]}" es: ${plainCode}. Expira en 5 minutos (${formatHondurasNow()}). Si no solicitaste esta acción, cambia tu contraseña inmediatamente.`,
      html: `
        <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="color:#B61F2B;margin-top:0;">Verificación Step-Up — Iglesia Dios Proveerá</h2>
          <p>Hola <strong>${escapeHtml(actor.fullName)}</strong>,</p>
          <p>Has solicitado autorización reforzada para: <strong>${escapeHtml(actionLabels[action])}</strong>.</p>
          <div style="background:#181414;color:#FAF6F0;font-size:28px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px 24px;border-radius:10px;margin:20px 0;">
            ${plainCode}
          </div>
          <p style="font-size:13px;color:#555;">Este código es de un solo uso y expira en <strong>5 minutos</strong>. Fecha/Hora Honduras: ${escapeHtml(formatHondurasNow())}.</p>
          <p style="font-size:12px;color:#777;">Si no solicitaste esta autorización, ignora este mensaje y revisa la bitácora de seguridad inmediatamente.</p>
        </div>
      `,
    });

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ADMIN_STEP_UP_CODE_REQUESTED',
      targetResource: targetUserId ? `UserProfile:${targetUserId}` : 'USER_ADMIN',
      method: 'SRP+TOTP',
      outcome: mailRes.ok ? 'SUCCESS' : 'FAILED',
      ipAddress: actor.sourceIp,
      details: mailRes.ok
        ? `Código Step-Up emitido para acción ${action}.`
        : `Fallo al enviar correo Step-Up: ${formatMailErrorForAudit(mailRes)}`,
    });

    if (!mailRes.ok) {
      const planHint =
        mailRes.errorCode === 10208
          ? ' (Plan Cloudflare Free: tu correo debe estar verificado en Destination Addresses).'
          : '';
      return {
        ok: false,
        message: `No pudimos enviar el código Step-Up a tu correo${planHint} Revisa la Bitácora de Seguridad para el detalle técnico.`,
      };
    }

    return {
      ok: true,
      expiresAt,
      maskedEmail: maskEmail(actor.email),
      message: `Enviamos un código de 6 dígitos a ${maskEmail(actor.email)}. Expira en 5 minutos.`,
    };
  }

  // =========================================================================
  // 2. CREAR USUARIO INSTITUCIONAL (COGNITO + GRUPO + USERPROFILE + CORREO)
  // =========================================================================
  if (fieldName === 'adminCreateUser') {
    const email = String(event.arguments?.email ?? '').trim().toLowerCase();
    const fullName = String(event.arguments?.fullName ?? '').trim();
    const rawRole = String(event.arguments?.baseRole ?? '').trim().toUpperCase();
    const rawDept = String(event.arguments?.departmentId ?? '').trim();
    const customTempPassword = String(event.arguments?.temporaryPassword ?? '');
    const rawAuditExpiry = String(event.arguments?.auditExpiryDate ?? '').trim();
    const stepUpCode = String(event.arguments?.stepUpCode ?? '').trim();

    if (!isValidEmail(email)) {
      return { ok: false, message: 'Ingresa un correo electrónico institucional válido.' };
    }
    if (fullName.length < 3 || fullName.length > 120) {
      return { ok: false, message: 'El nombre completo debe tener entre 3 y 120 caracteres.' };
    }
    if (!isValidRole(rawRole)) {
      return { ok: false, message: 'El rol base seleccionado no es válido en la Matriz v2.0.' };
    }

    if (customTempPassword.length > 0) {
      const pwdPolicyErr = validateTemporaryPasswordPolicy(customTempPassword);
      if (pwdPolicyErr) {
        return { ok: false, message: pwdPolicyErr };
      }
    }

    const baseRole: BaseRole = rawRole;

    if (!assertHierarchyAllowed(actor.role, baseRole)) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_CREATE_DENIED',
        targetResource: `Email:${email}`,
        method: 'SRP+TOTP',
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: `Intento de ${actor.role} de crear cuenta con rol restringido ${baseRole}.`,
      });
      return {
        ok: false,
        message: 'Tu rol no tiene autorización para crear cuentas de Super Administrador o Administrador.',
      };
    }

    const requiresDepartment = baseRole === 'LIDER' || baseRole === 'OP';
    if (requiresDepartment && rawDept.length < 2) {
      return {
        ok: false,
        message: `El rol ${baseRole} requiere asignar un ministerio o departamento (departmentId).`,
      };
    }
    const departmentId = requiresDepartment ? rawDept.slice(0, 80) : undefined;

    let auditExpiryDate: string | undefined;
    if (baseRole === 'AUD' && rawAuditExpiry) {
      if (!isValidIsoDate(rawAuditExpiry)) {
        return { ok: false, message: 'La fecha de vigencia de auditoría debe tener formato AAAA-MM-DD.' };
      }
      auditExpiryDate = rawAuditExpiry;
    }

    let authMethod = 'SRP+TOTP';
    if ((ELEVATED_ROLES as readonly string[]).includes(baseRole)) {
      const stepUp = await verifyStepUpAuth({
        actor,
        action: 'CREATE_ELEVATED_USER',
        targetUserId: '',
        stepUpCode,
        maxFreshSeconds: FRESH_AUTH_STANDARD_SECONDS,
      });
      if (!stepUp.ok) {
        await writeAuditLog({
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'USER_CREATE_STEP_UP_REJECTED',
          targetResource: `Email:${email}`,
          method: stepUp.method,
          outcome: 'REJECTED',
          ipAddress: actor.sourceIp,
          details: stepUp.errorMessage ?? 'Step-Up rechazado al crear usuario elevado.',
        });
        return { ok: false, message: stepUp.errorMessage ?? 'Se requiere verificación Step-Up.' };
      }
      authMethod = stepUp.method;
    }

    const capabilities = sanitizeCapabilitiesForRole(baseRole, {
      canFinance: event.arguments?.canFinance,
      canActivities: event.arguments?.canActivities,
      canMedia: event.arguments?.canMedia,
      canGeneralTreasury: event.arguments?.canGeneralTreasury,
    });

    const temporaryPassword =
      customTempPassword.length > 0 ? customTempPassword : generateStrongTemporaryPassword();

    let createdUserId = '';
    let cognitoUsername = '';
    try {
      const createRes = await cognito.send(
        new AdminCreateUserCommand({
          UserPoolId: USER_POOL_ID,
          Username: email,
          TemporaryPassword: temporaryPassword,
          MessageAction: 'SUPPRESS',
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'name', Value: fullName },
          ],
        })
      );

      cognitoUsername = createRes.User?.Username ?? email;
      createdUserId =
        createRes.User?.Attributes?.find((a) => a.Name === 'sub')?.Value ?? '';

      if (!createdUserId) {
        throw new Error('Cognito no devolvió el identificador sub del usuario creado.');
      }

      await cognito.send(
        new AdminAddUserToGroupCommand({
          UserPoolId: USER_POOL_ID,
          Username: cognitoUsername,
          GroupName: baseRole,
        })
      );
    } catch (err) {
      const errName = (err as { name?: string })?.name ?? '';
      if (errName === 'UsernameExistsException') {
        return {
          ok: false,
          message: 'Ya existe una cuenta registrada con ese correo electrónico.',
        };
      }
      console.error('[USER_ADMIN_CREATE_ERROR]', err);
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_CREATE_FAILED',
        targetResource: `Email:${email}`,
        method: authMethod,
        outcome: 'FAILED',
        ipAddress: actor.sourceIp,
        details: `Error al crear usuario en Cognito: ${errName || 'Error interno'}`,
      });
      return {
        ok: false,
        message: 'No se pudo crear la cuenta en Amazon Cognito. Verifica los datos e intenta nuevamente.',
      };
    }

    const now = new Date().toISOString();
    const profileItem: Record<string, unknown> = {
      userId: createdUserId,
      __typename: 'UserProfile',
      email,
      fullName,
      baseRole,
      canFinance: capabilities.canFinance,
      canActivities: capabilities.canActivities,
      canMedia: capabilities.canMedia,
      canGeneralTreasury: capabilities.canGeneralTreasury,
      status: 'FIRST_LOGIN',
      webauthnEnabled: false,
      backupCodesHashes: [],
      createdAt: now,
      updatedAt: now,
    };

    if (departmentId) profileItem.departmentId = departmentId;
    if (auditExpiryDate) profileItem.auditExpiryDate = auditExpiryDate;

    await ddb.send(
      new PutCommand({
        TableName: USER_PROFILE_TABLE,
        Item: profileItem,
      })
    );

    const delivery = await deliverTemporaryCredentialEmail({
      email,
      fullName,
      baseRole,
      departmentId,
      temporaryPassword,
      cognitoUsername,
      actor,
      isPasswordReset: false,
    });

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_CREATED',
      targetResource: `UserProfile:${createdUserId}`,
      method: authMethod,
      outcome: 'SUCCESS',
      ipAddress: actor.sourceIp,
      details: `Cuenta creada para ${email} con rol ${baseRole}${departmentId ? ` (depto: ${departmentId})` : ''}. Correo bienvenida: ${delivery.deliveryAudit}.`,
    });

    let responseMessage = '';
    if (delivery.mailProvider === 'CLOUDFLARE') {
      responseMessage = `Usuario ${fullName} creado y correo de acceso temporal enviado a ${email} desde notificaciones@addiosproveera.org.`;
    } else if (delivery.mailProvider === 'COGNITO_FALLBACK') {
      responseMessage = `Usuario ${fullName} creado. AWS Cognito envió automáticamente la contraseña temporal a ${email} (no-reply@verificationemail.com).`;
    } else {
      const mailFailureHint =
        delivery.mailErrorCode === 10208
          ? ' Puedes copiar la contraseña temporal abajo para entregarla personalmente.'
          : ' Puedes copiar la contraseña temporal abajo o reenviarla luego desde su tarjeta.';
      responseMessage = `Usuario ${fullName} creado, pero no se pudo entregar el correo automáticamente.${mailFailureHint}`;
    }

    return {
      ok: true,
      userId: createdUserId,
      email,
      baseRole,
      mailSent: delivery.mailSent,
      temporaryPassword,
      message: responseMessage,
    };
  }

  // =========================================================================
  // 3. ACTUALIZAR USUARIO, ROL v2.0 Y CAPACIDADES TRANSVERSALES
  // =========================================================================
  if (fieldName === 'adminUpdateUser') {
    const targetUserId = String(event.arguments?.targetUserId ?? '').trim();
    const fullName = String(event.arguments?.fullName ?? '').trim();
    const rawRole = String(event.arguments?.baseRole ?? '').trim().toUpperCase();
    const rawDept = String(event.arguments?.departmentId ?? '').trim();
    const rawAuditExpiry = String(event.arguments?.auditExpiryDate ?? '').trim();
    const reason = String(event.arguments?.reason ?? '').trim();
    const stepUpCode = String(event.arguments?.stepUpCode ?? '').trim();

    if (!targetUserId) {
      return { ok: false, message: 'Usuario objetivo inválido.' };
    }
    if (fullName.length < 3 || fullName.length > 120) {
      return { ok: false, message: 'El nombre completo debe tener entre 3 y 120 caracteres.' };
    }
    if (!isValidRole(rawRole)) {
      return { ok: false, message: 'El rol base seleccionado no es válido.' };
    }

    const nextRole: BaseRole = rawRole;
    const target = await resolveTargetUser(targetUserId);
    if (!target) {
      return { ok: false, message: 'No se encontró la cuenta seleccionada en Amazon Cognito.' };
    }

    if (!assertHierarchyAllowed(actor.role, target.baseRole) || !assertHierarchyAllowed(actor.role, nextRole)) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_UPDATE_DENIED',
        targetResource: `UserProfile:${target.userId}`,
        method: 'SRP+TOTP',
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: `Intento de ${actor.role} de modificar usuario ${target.email} (${target.baseRole} -> ${nextRole}).`,
      });
      return {
        ok: false,
        message: 'No tienes autorización jerárquica para modificar esta cuenta o asignar ese rol.',
      };
    }

    const roleChanged = target.baseRole !== nextRole;

    if (target.userId === actor.userId && roleChanged) {
      return {
        ok: false,
        message: 'Por seguridad, no puedes cambiar tu propio rol base. Otro Super Administrador debe hacerlo.',
      };
    }

    if (target.baseRole === 'SA' && nextRole !== 'SA') {
      const saCount = await countEnabledSuperAdmins();
      if (saCount <= 1) {
        return {
          ok: false,
          message: 'Operación bloqueada: debe existir al menos un Super Administrador activo en la plataforma.',
        };
      }
    }

    const requiresDepartment = nextRole === 'LIDER' || nextRole === 'OP';
    if (requiresDepartment && rawDept.length < 2) {
      return {
        ok: false,
        message: `El rol ${nextRole} requiere asignar un ministerio o departamento.`,
      };
    }
    const departmentId = requiresDepartment ? rawDept.slice(0, 80) : null;

    let auditExpiryDate: string | null = null;
    if (nextRole === 'AUD' && rawAuditExpiry) {
      if (!isValidIsoDate(rawAuditExpiry)) {
        return { ok: false, message: 'La fecha de vigencia de auditoría debe tener formato AAAA-MM-DD.' };
      }
      auditExpiryDate = rawAuditExpiry;
    }

    const needsStepUp =
      roleChanged ||
      (ELEVATED_ROLES as readonly string[]).includes(target.baseRole) ||
      (ELEVATED_ROLES as readonly string[]).includes(nextRole);

    let authMethod = 'SRP+TOTP';
    if (needsStepUp) {
      const stepUp = await verifyStepUpAuth({
        actor,
        action: 'UPDATE_USER',
        targetUserId: target.userId,
        stepUpCode,
        maxFreshSeconds: FRESH_AUTH_STANDARD_SECONDS,
      });
      if (!stepUp.ok) {
        await writeAuditLog({
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'USER_UPDATE_STEP_UP_REJECTED',
          targetResource: `UserProfile:${target.userId}`,
          method: stepUp.method,
          outcome: 'REJECTED',
          ipAddress: actor.sourceIp,
          details: stepUp.errorMessage ?? 'Step-Up rechazado al actualizar usuario.',
        });
        return { ok: false, message: stepUp.errorMessage ?? 'Se requiere verificación Step-Up.' };
      }
      authMethod = stepUp.method;
    }

    const capabilities = sanitizeCapabilitiesForRole(nextRole, {
      canFinance: event.arguments?.canFinance,
      canActivities: event.arguments?.canActivities,
      canMedia: event.arguments?.canMedia,
      canGeneralTreasury: event.arguments?.canGeneralTreasury,
    });

    if (fullName !== target.fullName) {
      await cognito.send(
        new AdminUpdateUserAttributesCommand({
          UserPoolId: USER_POOL_ID,
          Username: target.username,
          UserAttributes: [{ Name: 'name', Value: fullName }],
        })
      );
    }

    if (roleChanged) {
      for (const oldGroup of target.groups) {
        if (oldGroup !== nextRole) {
          await cognito.send(
            new AdminRemoveUserFromGroupCommand({
              UserPoolId: USER_POOL_ID,
              Username: target.username,
              GroupName: oldGroup,
            })
          );
        }
      }
      if (!target.groups.includes(nextRole)) {
        await cognito.send(
          new AdminAddUserToGroupCommand({
            UserPoolId: USER_POOL_ID,
            Username: target.username,
            GroupName: nextRole,
          })
        );
      }
      await cognito.send(
        new AdminUserGlobalSignOutCommand({
          UserPoolId: USER_POOL_ID,
          Username: target.username,
        })
      );
    }

    const now = new Date().toISOString();
    const setClauses = [
      'fullName = :fullName',
      'email = :email',
      'baseRole = :role',
      'canFinance = :canFinance',
      'canActivities = :canActivities',
      'canMedia = :canMedia',
      'canGeneralTreasury = :canGeneralTreasury',
      'updatedAt = :now',
      'createdAt = if_not_exists(createdAt, :now)',
      '#st = if_not_exists(#st, :active)',
      '#tn = if_not_exists(#tn, :tn)',
      'webauthnEnabled = if_not_exists(webauthnEnabled, :falseVal)',
    ];
    const removeClauses: string[] = [];
    const exprValues: Record<string, unknown> = {
      ':fullName': fullName,
      ':email': target.email,
      ':role': nextRole,
      ':canFinance': capabilities.canFinance,
      ':canActivities': capabilities.canActivities,
      ':canMedia': capabilities.canMedia,
      ':canGeneralTreasury': capabilities.canGeneralTreasury,
      ':now': now,
      ':active': target.enabled ? 'ACTIVE' : 'DISABLED',
      ':tn': 'UserProfile',
      ':falseVal': false,
    };

    if (departmentId) {
      setClauses.push('departmentId = :dept');
      exprValues[':dept'] = departmentId;
    } else {
      removeClauses.push('departmentId');
    }

    if (auditExpiryDate) {
      setClauses.push('auditExpiryDate = :expiry');
      exprValues[':expiry'] = auditExpiryDate;
    } else {
      removeClauses.push('auditExpiryDate');
    }

    const updateExpr =
      `SET ${setClauses.join(', ')}` +
      (removeClauses.length > 0 ? ` REMOVE ${removeClauses.join(', ')}` : '');

    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: target.userId },
        UpdateExpression: updateExpr,
        ExpressionAttributeNames: { '#st': 'status', '#tn': '__typename' },
        ExpressionAttributeValues: exprValues,
      })
    );

    if (roleChanged) {
      try {
        const mailRes = await sendCloudflareEmail({
          to: target.email,
          subject: 'Actualización de Rol Institucional — Iglesia Dios Proveerá',
          text: `Hola ${fullName}. Tu rol institucional fue actualizado de ${target.baseRole} a ${nextRole} por ${actor.fullName} (${actor.role}). Por seguridad, tus sesiones activas fueron cerradas; vuelve a iniciar sesión para aplicar tus nuevos permisos.`,
          html: `
            <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
              <h2 style="color:#B61F2B;margin-top:0;">Cambio de Rol Institucional</h2>
              <p>Hola <strong>${escapeHtml(fullName)}</strong>,</p>
              <p>Tu rol en la plataforma de Iglesia Dios Proveerá fue actualizado de <strong>${escapeHtml(target.baseRole)}</strong> a <strong>${escapeHtml(nextRole)}</strong>.</p>
              <p>Por seguridad, todas tus sesiones activas fueron cerradas. Inicia sesión nuevamente para operar con tus permisos actualizados.</p>
              ${reason ? `<p><strong>Motivo registrado:</strong> ${escapeHtml(reason)}</p>` : ''}
              <p style="font-size:12px;color:#666;">Autorizado por ${escapeHtml(actor.fullName)} (${escapeHtml(actor.role)}) — ${escapeHtml(formatHondurasNow())}.</p>
            </div>
          `,
        });
        if (!mailRes.ok) {
          console.warn('[USER_ADMIN_ROLE_MAIL_REJECTED]', {
            errorCode: mailRes.errorCode,
            errorMessage: mailRes.errorMessage,
          });
        }
      } catch (mailErr) {
        console.warn('[USER_ADMIN_ROLE_MAIL_WARNING]', mailErr);
      }
    }

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: roleChanged ? 'USER_ROLE_CHANGED' : 'USER_UPDATED',
      targetResource: `UserProfile:${target.userId}`,
      method: authMethod,
      outcome: 'SUCCESS',
      ipAddress: actor.sourceIp,
      details: `Usuario ${target.email}: rol ${target.baseRole} -> ${nextRole}; depto=${departmentId ?? 'N/A'}; caps[FIN=${capabilities.canFinance},ACT=${capabilities.canActivities},MED=${capabilities.canMedia},TESG=${capabilities.canGeneralTreasury}]${reason ? `; motivo=${reason}` : ''}`,
    });

    return {
      ok: true,
      userId: target.userId,
      email: target.email,
      baseRole: nextRole,
      message: roleChanged
        ? `Rol actualizado de ${target.baseRole} a ${nextRole}. Se cerraron las sesiones activas del usuario para aplicar los cambios.`
        : `Perfil y capacidades de ${fullName} actualizados correctamente.`,
    };
  }

  // =========================================================================
  // 4. HABILITAR / DESHABILITAR CUENTA (SIN BORRADO FÍSICO)
  // =========================================================================
  if (fieldName === 'adminSetUserStatus') {
    const targetUserId = String(event.arguments?.targetUserId ?? '').trim();
    const enabled = Boolean(event.arguments?.enabled);
    const reason = String(event.arguments?.reason ?? '').trim();
    const stepUpCode = String(event.arguments?.stepUpCode ?? '').trim();

    if (!targetUserId) {
      return { ok: false, message: 'Usuario objetivo inválido.' };
    }
    if (reason.length < 8) {
      return {
        ok: false,
        message: 'Debes indicar un motivo claro (mínimo 8 caracteres) para la bitácora de auditoría.',
      };
    }

    const target = await resolveTargetUser(targetUserId);
    if (!target) {
      return { ok: false, message: 'No se encontró la cuenta seleccionada.' };
    }

    if (target.userId === actor.userId && !enabled) {
      return { ok: false, message: 'No puedes deshabilitar tu propia cuenta administrativa.' };
    }

    if (!assertHierarchyAllowed(actor.role, target.baseRole)) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_STATUS_DENIED',
        targetResource: `UserProfile:${target.userId}`,
        method: 'SRP+TOTP',
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: `Intento de ${actor.role} de cambiar estado de ${target.email} (${target.baseRole}).`,
      });
      return {
        ok: false,
        message: 'No tienes autorización jerárquica para cambiar el estado de esta cuenta.',
      };
    }

    if (!enabled && target.baseRole === 'SA') {
      const saCount = await countEnabledSuperAdmins();
      if (saCount <= 1) {
        return {
          ok: false,
          message: 'Operación bloqueada: no se puede suspender el único Super Administrador activo.',
        };
      }
    }

    const stepUp = await verifyStepUpAuth({
      actor,
      action: 'SET_USER_STATUS',
      targetUserId: target.userId,
      stepUpCode,
      maxFreshSeconds: FRESH_AUTH_STANDARD_SECONDS,
    });
    if (!stepUp.ok) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_STATUS_STEP_UP_REJECTED',
        targetResource: `UserProfile:${target.userId}`,
        method: stepUp.method,
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: stepUp.errorMessage ?? 'Step-Up rechazado al cambiar estado de cuenta.',
      });
      return { ok: false, message: stepUp.errorMessage ?? 'Se requiere verificación Step-Up.' };
    }

    if (enabled) {
      await cognito.send(
        new AdminEnableUserCommand({
          UserPoolId: USER_POOL_ID,
          Username: target.username,
        })
      );
    } else {
      await cognito.send(
        new AdminDisableUserCommand({
          UserPoolId: USER_POOL_ID,
          Username: target.username,
        })
      );
      await cognito.send(
        new AdminUserGlobalSignOutCommand({
          UserPoolId: USER_POOL_ID,
          Username: target.username,
        })
      );
    }

    let nextStatus: 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED' = 'DISABLED';
    if (enabled) {
      const currentProfile = await ddb.send(
        new GetCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId: target.userId },
        })
      );
      nextStatus = currentProfile.Item?.mfaConfiguredAt ? 'ACTIVE' : 'FIRST_LOGIN';
    }

    const now = new Date().toISOString();
    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: target.userId },
        UpdateExpression:
          'SET #st = :status, updatedAt = :now, createdAt = if_not_exists(createdAt, :now), email = if_not_exists(email, :email), fullName = if_not_exists(fullName, :fullName), baseRole = if_not_exists(baseRole, :role), #tn = if_not_exists(#tn, :tn)',
        ExpressionAttributeNames: { '#st': 'status', '#tn': '__typename' },
        ExpressionAttributeValues: {
          ':status': nextStatus,
          ':now': now,
          ':email': target.email,
          ':fullName': target.fullName,
          ':role': target.baseRole,
          ':tn': 'UserProfile',
        },
      })
    );

    try {
      const mailRes = await sendCloudflareEmail({
        to: target.email,
        subject: enabled
          ? 'Tu cuenta institucional fue reactivada — Iglesia Dios Proveerá'
          : 'Alerta de Seguridad — Tu cuenta institucional fue suspendida',
        text: enabled
          ? `Hola ${target.fullName}. Tu acceso institucional fue reactivado por ${actor.fullName} (${actor.role}). Motivo: ${reason}.`
          : `Hola ${target.fullName}. Tu acceso institucional fue suspendido y tus sesiones activas fueron cerradas por ${actor.fullName} (${actor.role}). Motivo: ${reason}.`,
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
            <h2 style="color:#B61F2B;margin-top:0;">${enabled ? 'Cuenta Institucional Reactivada' : 'Cuenta Institucional Suspendida'}</h2>
            <p>Hola <strong>${escapeHtml(target.fullName)}</strong>,</p>
            <p>${enabled ? 'Tu cuenta ha sido habilitada nuevamente para ingresar a la plataforma.' : 'Tu acceso ha sido suspendido temporalmente y todas tus sesiones activas fueron revocadas.'}</p>
            <p><strong>Motivo registrado:</strong> ${escapeHtml(reason)}</p>
            <p style="font-size:12px;color:#666;">Ejecutado por ${escapeHtml(actor.fullName)} (${escapeHtml(actor.role)}) — ${escapeHtml(formatHondurasNow())}.</p>
          </div>
        `,
      });
      if (!mailRes.ok) {
        console.warn('[USER_ADMIN_STATUS_MAIL_REJECTED]', {
          errorCode: mailRes.errorCode,
          errorMessage: mailRes.errorMessage,
        });
      }
    } catch (mailErr) {
      console.warn('[USER_ADMIN_STATUS_MAIL_WARNING]', mailErr);
    }

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: enabled ? 'USER_ENABLED' : 'USER_DISABLED',
      targetResource: `UserProfile:${target.userId}`,
      method: stepUp.method,
      outcome: 'SUCCESS',
      ipAddress: actor.sourceIp,
      details: `${enabled ? 'Cuenta reactivada' : 'Cuenta deshabilitada y sesiones revocadas'} para ${target.email}. Motivo: ${reason}`,
    });

    return {
      ok: true,
      userId: target.userId,
      email: target.email,
      baseRole: target.baseRole,
      message: enabled
        ? `Cuenta de ${target.fullName} reactivada correctamente.`
        : `Cuenta de ${target.fullName} suspendida y sesiones cerradas globalmente.`,
    };
  }

  // =========================================================================
  // 5. RESTABLECER MFA ASISTIDO (STEP-UP ESTRICTO + MOTIVO + ALERTA CORREO)
  // =========================================================================
  if (fieldName === 'adminResetUserMfa') {
    const targetUserId = String(event.arguments?.targetUserId ?? '').trim();
    const reason = String(event.arguments?.reason ?? '').trim();
    const stepUpCode = String(event.arguments?.stepUpCode ?? '').trim();

    if (!targetUserId) {
      return { ok: false, message: 'Usuario objetivo inválido.' };
    }
    if (reason.length < 10) {
      return {
        ok: false,
        message: 'Debes escribir un motivo detallado (mínimo 10 caracteres) para restablecer el MFA.',
      };
    }

    const target = await resolveTargetUser(targetUserId);
    if (!target) {
      return { ok: false, message: 'No se encontró la cuenta seleccionada.' };
    }

    if (target.userId === actor.userId) {
      return {
        ok: false,
        message:
          'Por segregación de seguridad, no puedes usar el reseteo asistido sobre tu propia cuenta. Utiliza tus códigos de respaldo o solicita apoyo a otro Super Administrador.',
      };
    }

    if (!assertHierarchyAllowed(actor.role, target.baseRole)) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'ADMIN_MFA_RESET_DENIED',
        targetResource: `UserProfile:${target.userId}`,
        method: 'SRP+TOTP',
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: `Intento de ${actor.role} de restablecer MFA de ${target.email} (${target.baseRole}).`,
      });
      return {
        ok: false,
        message: 'Solo un Super Administrador (SA) puede restablecer el MFA de cuentas SA o ADM.',
      };
    }

    const stepUp = await verifyStepUpAuth({
      actor,
      action: 'MFA_RESET',
      targetUserId: target.userId,
      stepUpCode,
      maxFreshSeconds: FRESH_AUTH_MFA_RESET_SECONDS,
    });
    if (!stepUp.ok) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'ADMIN_MFA_RESET_STEP_UP_REJECTED',
        targetResource: `UserProfile:${target.userId}`,
        method: stepUp.method,
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: stepUp.errorMessage ?? 'Step-Up rechazado en reseteo MFA.',
      });
      return { ok: false, message: stepUp.errorMessage ?? 'Se requiere verificación Step-Up.' };
    }

    await cognito.send(
      new AdminSetUserMFAPreferenceCommand({
        UserPoolId: USER_POOL_ID,
        Username: target.username,
        SoftwareTokenMfaSettings: {
          Enabled: false,
          PreferredMfa: false,
        },
      })
    );

    await cognito.send(
      new AdminUserGlobalSignOutCommand({
        UserPoolId: USER_POOL_ID,
        Username: target.username,
      })
    );

    const now = new Date().toISOString();
    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: target.userId },
        UpdateExpression:
          'SET backupCodesHashes = :empty, updatedAt = :now, createdAt = if_not_exists(createdAt, :now), email = if_not_exists(email, :email), fullName = if_not_exists(fullName, :fullName), baseRole = if_not_exists(baseRole, :role), #st = if_not_exists(#st, :active), #tn = if_not_exists(#tn, :tn) REMOVE mfaConfiguredAt',
        ExpressionAttributeNames: { '#st': 'status', '#tn': '__typename' },
        ExpressionAttributeValues: {
          ':empty': [],
          ':now': now,
          ':email': target.email,
          ':fullName': target.fullName,
          ':role': target.baseRole,
          ':active': target.enabled ? 'ACTIVE' : 'DISABLED',
          ':tn': 'UserProfile',
        },
      })
    );

    let mailSent = false;
    let mailErrorAudit = '';
    try {
      const mailRes = await sendCloudflareEmail({
        to: target.email,
        subject: 'Alerta de Seguridad — Tu autenticador MFA fue restablecido',
        text: `Hola ${target.fullName}. Un administrador (${actor.fullName} - ${actor.role}) restableció tu autenticador MFA TOTP en la plataforma de Iglesia Dios Proveerá. Motivo: ${reason}. Todas tus sesiones fueron cerradas y tus códigos de respaldo anteriores fueron invalidados. En tu próximo inicio de sesión deberás vincular un nuevo código QR.`,
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
            <h2 style="color:#B61F2B;margin-top:0;">Alerta de Seguridad — Restablecimiento de MFA</h2>
            <p>Hola <strong>${escapeHtml(target.fullName)}</strong>,</p>
            <p>Tu aplicación autenticadora (MFA TOTP) ha sido restablecida de manera asistida por <strong>${escapeHtml(actor.fullName)} (${escapeHtml(actor.role)})</strong>.</p>
            <p><strong>Motivo registrado:</strong> ${escapeHtml(reason)}</p>
            <ul style="padding-left:20px;line-height:1.6;">
              <li>Todas tus sesiones activas fueron cerradas globalmente.</li>
              <li>Tus códigos de respaldo anteriores quedaron invalidados.</li>
              <li>Al volver a iniciar sesión, deberás escanear un nuevo código QR y generar 8 nuevos códigos de respaldo.</li>
            </ul>
            <p style="font-size:12px;color:#666;">Fecha y hora (Honduras): ${escapeHtml(formatHondurasNow())}. Si no solicitaste este restablecimiento, comunícate inmediatamente con soporte@addiosproveera.org.</p>
          </div>
        `,
      });
      mailSent = mailRes.ok;
      if (!mailRes.ok) {
        mailErrorAudit = formatMailErrorForAudit(mailRes);
        console.warn('[USER_ADMIN_MFA_MAIL_REJECTED]', {
          errorCode: mailRes.errorCode,
          errorMessage: mailRes.errorMessage,
        });
      }
    } catch (mailErr) {
      mailErrorAudit = mailErr instanceof Error ? mailErr.message.slice(0, 160) : 'excepción';
      console.warn('[USER_ADMIN_MFA_MAIL_WARNING]', mailErrorAudit);
    }

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ADMIN_MFA_RESET',
      targetResource: `UserProfile:${target.userId}`,
      method: stepUp.method,
      outcome: 'SUCCESS',
      ipAddress: actor.sourceIp,
      details: `MFA TOTP restablecido y sesiones revocadas para ${target.email}. Motivo: ${reason}. Alerta correo: ${mailSent ? 'ENVIADA' : `FALLO (${mailErrorAudit || 'sin detalle'})`}.`,
    });

    return {
      ok: true,
      userId: target.userId,
      email: target.email,
      baseRole: target.baseRole,
      mailSent,
      message: mailSent
        ? `MFA restablecido para ${target.fullName}. Se cerraron sus sesiones y se envió alerta de seguridad a ${target.email}.`
        : `MFA restablecido para ${target.fullName} y sesiones cerradas (aviso: Cloudflare rechazó el correo de alerta; revisa la Bitácora).`,
    };
  }

  // =========================================================================
  // 6. REENVIAR INVITACIÓN / RESTABLECER CONTRASEÑA TEMPORAL DESDE PANEL
  // =========================================================================
  if (fieldName === 'adminResetUserPassword') {
    const targetUserId = String(event.arguments?.targetUserId ?? '').trim();
    const customTempPassword = String(event.arguments?.temporaryPassword ?? '');
    const reason = String(event.arguments?.reason ?? '').trim();
    const stepUpCode = String(event.arguments?.stepUpCode ?? '').trim();

    if (!targetUserId) {
      return { ok: false, message: 'Usuario objetivo inválido.' };
    }

    if (customTempPassword.length > 0) {
      const pwdPolicyErr = validateTemporaryPasswordPolicy(customTempPassword);
      if (pwdPolicyErr) {
        return { ok: false, message: pwdPolicyErr };
      }
    }

    const target = await resolveTargetUser(targetUserId);
    if (!target) {
      return { ok: false, message: 'No se encontró la cuenta seleccionada en Amazon Cognito.' };
    }

    if (target.userId === actor.userId) {
      return {
        ok: false,
        message: 'Para cambiar tu propia contraseña utiliza el botón «Mi Cuenta y Seguridad».',
      };
    }

    if (!assertHierarchyAllowed(actor.role, target.baseRole)) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_PASSWORD_RESET_DENIED',
        targetResource: `UserProfile:${target.userId}`,
        method: 'SRP+TOTP',
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: `Intento de ${actor.role} de restablecer contraseña temporal de ${target.email} (${target.baseRole}).`,
      });
      return {
        ok: false,
        message: 'No tienes autorización jerárquica para restablecer la contraseña de esta cuenta.',
      };
    }

    const stepUp = await verifyStepUpAuth({
      actor,
      action: 'SET_USER_PASSWORD',
      targetUserId: target.userId,
      stepUpCode,
      maxFreshSeconds: FRESH_AUTH_STANDARD_SECONDS,
    });
    if (!stepUp.ok) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'USER_PASSWORD_RESET_STEP_UP_REJECTED',
        targetResource: `UserProfile:${target.userId}`,
        method: stepUp.method,
        outcome: 'REJECTED',
        ipAddress: actor.sourceIp,
        details: stepUp.errorMessage ?? 'Step-Up rechazado al restablecer contraseña temporal.',
      });
      return { ok: false, message: stepUp.errorMessage ?? 'Se requiere verificación Step-Up.' };
    }

    const temporaryPassword =
      customTempPassword.length > 0 ? customTempPassword : generateStrongTemporaryPassword();

    // Fija la contraseña temporal en Cognito (estado FORCE_CHANGE_PASSWORD, válida 3 días)
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: USER_POOL_ID,
        Username: target.username,
        Password: temporaryPassword,
        Permanent: false,
      })
    );

    // Revoca sesiones activas previas por seguridad
    await cognito.send(
      new AdminUserGlobalSignOutCommand({
        UserPoolId: USER_POOL_ID,
        Username: target.username,
      })
    );

    const now = new Date().toISOString();
    const nextStatus = target.enabled ? 'FIRST_LOGIN' : 'DISABLED';
    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: target.userId },
        UpdateExpression:
          'SET #st = :status, updatedAt = :now, createdAt = if_not_exists(createdAt, :now), email = if_not_exists(email, :email), fullName = if_not_exists(fullName, :fullName), baseRole = if_not_exists(baseRole, :role), #tn = if_not_exists(#tn, :tn)',
        ExpressionAttributeNames: { '#st': 'status', '#tn': '__typename' },
        ExpressionAttributeValues: {
          ':status': nextStatus,
          ':now': now,
          ':email': target.email,
          ':fullName': target.fullName,
          ':role': target.baseRole,
          ':tn': 'UserProfile',
        },
      })
    );

    const delivery = await deliverTemporaryCredentialEmail({
      email: target.email,
      fullName: target.fullName,
      baseRole: target.baseRole,
      temporaryPassword,
      cognitoUsername: target.username,
      actor,
      isPasswordReset: true,
    });

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_PASSWORD_RESET',
      targetResource: `UserProfile:${target.userId}`,
      method: stepUp.method,
      outcome: 'SUCCESS',
      ipAddress: actor.sourceIp,
      details: `Contraseña temporal restablecida para ${target.email} (estado previo: ${target.userStatus}). Correo: ${delivery.deliveryAudit}.${reason ? ` Motivo: ${reason}` : ''}`,
    });

    let responseMessage = '';
    if (delivery.mailProvider === 'CLOUDFLARE') {
      responseMessage = `Nueva contraseña temporal asignada y enviada a ${target.email} desde notificaciones@addiosproveera.org.`;
    } else if (delivery.mailProvider === 'COGNITO_FALLBACK') {
      responseMessage = `Nueva contraseña temporal asignada y enviada a ${target.email} mediante AWS Cognito (no-reply@verificationemail.com).`;
    } else {
      responseMessage = `Nueva contraseña temporal asignada para ${target.fullName}, pero no se pudo enviar por correo. Cópiala abajo para entregarla personalmente.`;
    }

    return {
      ok: true,
      userId: target.userId,
      email: target.email,
      baseRole: target.baseRole,
      mailSent: delivery.mailSent,
      temporaryPassword,
      message: responseMessage,
    };
  }

  throw new Error(`Operación administrativa no soportada: ${fieldName}`);
};