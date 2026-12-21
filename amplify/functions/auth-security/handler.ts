import crypto from 'node:crypto';
import type { AppSyncResolverEvent, AppSyncIdentityCognito } from 'aws-lambda';
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  AdminSetUserMFAPreferenceCommand,
  AdminUserGlobalSignOutCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { sendCloudflareEmail } from '../cloudflare-mailer/handler';
import { assertActiveUserProfile } from '../_shared/actor-guard';

const cognito = new CognitoIdentityProviderClient({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const USER_POOL_ID = process.env.USER_POOL_ID ?? '';
const USER_PROFILE_TABLE = process.env.USER_PROFILE_TABLE ?? '';
const AUDIT_LOG_TABLE = process.env.AUDIT_LOG_TABLE ?? '';
const TURNSTILE_SECRET_KEY = (process.env.TURNSTILE_SECRET_KEY ?? '').trim();

const BACKUP_CODE_COUNT = 8;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROLE_PRECEDENCE = ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'] as const;

const MFA_RECOVERY_MAX_ATTEMPTS = 5;
const MFA_RECOVERY_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutos (no bloquea cuenta Cognito SA)
const GENERIC_RECOVERY_REJECT_MSG =
  'No pudimos validar los datos proporcionados. Verifica tu correo y código de respaldo.';

type AmplifyDataFunctionEvent = Partial<AppSyncResolverEvent<Record<string, unknown>>> & {
  fieldName?: string;
  typeName?: string;
  arguments?: Record<string, unknown>;
  identity?: AppSyncIdentityCognito | Record<string, unknown> | null;
  request?: {
    headers?: Record<string, string | undefined>;
  };
};

function resolveFieldName(event: AmplifyDataFunctionEvent): string {
  return event?.fieldName ?? event?.info?.fieldName ?? '';
}

function resolvePrimaryRole(groups?: string[] | null): string {
  const list = Array.isArray(groups) ? groups : [];
  return ROLE_PRECEDENCE.find((role) => list.includes(role)) ?? 'MIEM';
}

function extractClientIp(event: AmplifyDataFunctionEvent): string {
  const identity = event.identity as AppSyncIdentityCognito | undefined;
  if (identity && Array.isArray(identity.sourceIp) && identity.sourceIp[0]) {
    return String(identity.sourceIp[0]).slice(0, 64);
  }
  const forwarded =
    event.request?.headers?.['x-forwarded-for'] ??
    event.request?.headers?.['X-Forwarded-For'] ??
    '';
  if (forwarded) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return '';
}

function formatHondurasNow(): string {
  return new Intl.DateTimeFormat('es-HN', {
    timeZone: 'America/Tegucigalpa',
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
  }).format(new Date());
}

function generateSingleBackupCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashBackupCode(plainCode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const normalized = normalizeCode(plainCode);
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyBackupCodeHash(plainCode: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const normalized = normalizeCode(plainCode);
  const derived = crypto.scryptSync(normalized, salt, 32);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

async function verifyTurnstileChallenge(
  token: string,
  remoteIp: string
): Promise<{ ok: boolean; reason?: string }> {
  if (!TURNSTILE_SECRET_KEY) {
    return { ok: true, reason: 'SECRET_NOT_CONFIGURED' };
  }
  const cleanToken = token.trim();
  if (cleanToken.length < 10) {
    return { ok: false, reason: 'MISSING_TOKEN' };
  }

  try {
    const body = new URLSearchParams({
      secret: TURNSTILE_SECRET_KEY,
      response: cleanToken,
    });
    if (remoteIp) {
      body.set('remoteip', remoteIp);
    }

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!res.ok) {
      return { ok: false, reason: `HTTP_${res.status}` };
    }

    const payload = (await res.json()) as { success?: boolean };
    return payload.success === true
      ? { ok: true }
      : { ok: false, reason: 'INVALID_TURNSTILE_TOKEN' };
  } catch {
    return { ok: false, reason: 'TURNSTILE_NETWORK_ERROR' };
  }
}

async function resolveUserFromCognito(
  userId: string,
  fallbackEmail: string,
  fallbackName: string
): Promise<{ email: string; fullName: string }> {
  if (!USER_POOL_ID) {
    return { email: fallbackEmail.toLowerCase(), fullName: fallbackName };
  }
  try {
    const res = await cognito.send(
      new ListUsersCommand({
        UserPoolId: USER_POOL_ID,
        Filter: `sub = "${userId.replace(/"/g, '')}"`,
        Limit: 1,
      })
    );
    const attrs = res.Users?.[0]?.Attributes ?? [];
    const email = (attrs.find((a) => a.Name === 'email')?.Value ?? fallbackEmail).toLowerCase();
    const fullName = attrs.find((a) => a.Name === 'name')?.Value ?? fallbackName;
    return { email, fullName };
  } catch {
    return { email: fallbackEmail.toLowerCase(), fullName: fallbackName };
  }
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
        targetResource: entry.targetResource ?? 'AUTH',
        method: entry.method,
        outcome: entry.outcome,
        ipAddress: entry.ipAddress ?? '',
        details: (entry.details ?? '').slice(0, 600),
      },
    })
  );
}

function getCognitoIdentity(event: AmplifyDataFunctionEvent): AppSyncIdentityCognito | null {
  const identity = event.identity as AppSyncIdentityCognito | undefined;
  if (identity && typeof identity.sub === 'string') {
    return identity;
  }
  return null;
}

export const handler = async (event: AmplifyDataFunctionEvent) => {
  const fieldName = resolveFieldName(event);

  if (!fieldName) {
    console.error('[AUTH_SECURITY_INVALID_EVENT]', JSON.stringify({ keys: Object.keys(event ?? {}) }));
    throw new Error('Invocación inválida: no se recibió el identificador de operación GraphQL.');
  }

  // =========================================================
  // 1. GENERAR / REGENERAR 8 CÓDIGOS DE RESPALDO HASHEADOS
  // =========================================================
  if (fieldName === 'generateBackupCodes') {
    const identity = getCognitoIdentity(event);
    if (!identity) {
      throw new Error('Se requiere sesión autenticada para generar códigos de respaldo.');
    }
    if (!USER_PROFILE_TABLE) {
      throw new Error('Configuración incompleta: USER_PROFILE_TABLE no está definida.');
    }

    const userId = identity.sub;
    await assertActiveUserProfile(ddb, USER_PROFILE_TABLE, userId);

    const role = resolvePrimaryRole(identity.groups);
    const sourceIp = extractClientIp(event);
    const { email, fullName } = await resolveUserFromCognito(
      userId,
      String(identity.claims?.email ?? `${userId}@local.invalid`),
      String(identity.claims?.name ?? 'Usuario Institucional')
    );

    const plainCodes: string[] = [];
    const hashedCodes: string[] = [];

    for (let i = 0; i < BACKUP_CODE_COUNT; i++) {
      const code = generateSingleBackupCode();
      plainCodes.push(code);
      hashedCodes.push(hashBackupCode(code));
    }

    const now = new Date().toISOString();

    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId },
        UpdateExpression:
          'SET backupCodesHashes = :hashes, mfaConfiguredAt = if_not_exists(mfaConfiguredAt, :now), createdAt = if_not_exists(createdAt, :now), updatedAt = :now, email = :email, fullName = :fullName, baseRole = :role, #st = if_not_exists(#st, :active), #tn = if_not_exists(#tn, :tn), canFinance = if_not_exists(canFinance, :f), canActivities = if_not_exists(canActivities, :f), canMedia = if_not_exists(canMedia, :f), canGeneralTreasury = if_not_exists(canGeneralTreasury, :f), webauthnEnabled = if_not_exists(webauthnEnabled, :f)',
        ExpressionAttributeNames: { '#st': 'status', '#tn': '__typename' },
        ExpressionAttributeValues: {
          ':hashes': hashedCodes,
          ':now': now,
          ':email': email,
          ':fullName': fullName,
          ':role': role,
          ':active': 'ACTIVE',
          ':tn': 'UserProfile',
          ':f': false,
        },
      })
    );

    await writeAuditLog({
      actorUserId: userId,
      actorEmail: email,
      actorRole: role,
      action: 'BACKUP_CODES_GENERATED',
      targetResource: `UserProfile:${userId}`,
      method: 'SRP+TOTP',
      outcome: 'SUCCESS',
      ipAddress: sourceIp,
      details: 'Se emitieron 8 nuevos códigos de respaldo hasheados (los anteriores fueron invalidados).',
    });

    return {
      codes: plainCodes,
      remainingCount: BACKUP_CODE_COUNT,
      generatedAt: now,
    };
  }

  // =========================================================
  // 2. RECUPERAR MFA TOTP USANDO UN CÓDIGO DE RESPALDO (1 USO)
  // =========================================================
  if (fieldName === 'recoverMfaWithBackupCode') {
    const emailInput = String(event.arguments?.email ?? '').trim().toLowerCase();
    const codeInput = String(event.arguments?.backupCode ?? '').trim();
    const turnstileToken = String(event.arguments?.turnstileToken ?? '').trim();
    const sourceIp = extractClientIp(event);

    const turnstile = await verifyTurnstileChallenge(turnstileToken, sourceIp);
    if (!turnstile.ok) {
      await writeAuditLog({
        actorUserId: 'ANONYMOUS',
        actorEmail: emailInput || 'unknown',
        actorRole: 'UNKNOWN',
        action: 'MFA_RECOVERY_TURNSTILE_REJECTED',
        method: 'TURNSTILE+BACKUP_CODE',
        outcome: 'BLOCKED',
        ipAddress: sourceIp,
        details: `Verificación Turnstile rechazada (${turnstile.reason ?? 'INVALID'}).`,
      });
      return {
        ok: false,
        message: 'No pudimos verificar la validación de seguridad. Recarga el desafío e inténtalo de nuevo.',
      };
    }

    if (!emailInput || normalizeCode(codeInput).length !== 8) {
      return {
        ok: false,
        message: GENERIC_RECOVERY_REJECT_MSG,
      };
    }

    const listRes = await cognito.send(
      new ListUsersCommand({
        UserPoolId: USER_POOL_ID,
        Filter: `email = "${emailInput.replace(/"/g, '')}"`,
        Limit: 2,
      })
    );

    const matchedUser = listRes.Users?.find((u) =>
      u.Attributes?.some((a) => a.Name === 'email' && a.Value?.toLowerCase() === emailInput)
    );

    const userId = matchedUser?.Attributes?.find((a) => a.Name === 'sub')?.Value;
    const cognitoUsername = matchedUser?.Username;

    if (!userId || !cognitoUsername || matchedUser?.Enabled === false) {
      await writeAuditLog({
        actorUserId: userId ?? 'ANONYMOUS',
        actorEmail: emailInput,
        actorRole: 'UNKNOWN',
        action: 'MFA_RECOVERY_ATTEMPT',
        method: 'BACKUP_CODE',
        outcome: 'FAILED',
        ipAddress: sourceIp,
        details: 'Intento de recuperación sobre cuenta inexistente o deshabilitada en Cognito.',
      });
      return {
        ok: false,
        message: GENERIC_RECOVERY_REJECT_MSG,
      };
    }

    const profileRes = await ddb.send(
      new GetCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId },
      })
    );

    const profileItem = profileRes.Item;
    const targetRole = String(profileItem?.baseRole ?? 'UNKNOWN');

    if (profileItem?.status === 'DISABLED') {
      await writeAuditLog({
        actorUserId: userId,
        actorEmail: emailInput,
        actorRole: targetRole,
        action: 'MFA_RECOVERY_ATTEMPT',
        targetResource: `UserProfile:${userId}`,
        method: 'BACKUP_CODE',
        outcome: 'REJECTED',
        ipAddress: sourceIp,
        details: 'Intento de recuperación MFA rechazado: perfil institucional en estado DISABLED.',
      });
      return {
        ok: false,
        message: GENERIC_RECOVERY_REJECT_MSG,
      };
    }

    const lockedUntil =
      typeof profileItem?._mfaRecoveryLockedUntil === 'string'
        ? Date.parse(profileItem._mfaRecoveryLockedUntil)
        : 0;
    if (lockedUntil > Date.now()) {
      await writeAuditLog({
        actorUserId: userId,
        actorEmail: emailInput,
        actorRole: targetRole,
        action: 'MFA_RECOVERY_RATE_LIMITED',
        targetResource: `UserProfile:${userId}`,
        method: 'BACKUP_CODE',
        outcome: 'BLOCKED',
        ipAddress: sourceIp,
        details: 'Intento bloqueado por enfriamiento temporal tras múltiples códigos inválidos.',
      });
      return {
        ok: false,
        message: 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentarlo.',
      };
    }

    const currentHashes = (profileItem?.backupCodesHashes as string[] | undefined) ?? [];
    const matchedIndex = currentHashes.findIndex((h) => verifyBackupCodeHash(codeInput, h));

    if (matchedIndex === -1) {
      const prevAttempts = Number(profileItem?._mfaRecoveryAttempts ?? 0);
      const nextAttempts = prevAttempts + 1;
      const shouldLock = nextAttempts >= MFA_RECOVERY_MAX_ATTEMPTS;
      const nowIso = new Date().toISOString();

      await ddb.send(
        new UpdateCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId },
          UpdateExpression: shouldLock
            ? 'SET #att = :zero, #lock = :lockUntil, updatedAt = :now'
            : 'SET #att = :att, updatedAt = :now',
          ExpressionAttributeNames: shouldLock
            ? { '#att': '_mfaRecoveryAttempts', '#lock': '_mfaRecoveryLockedUntil' }
            : { '#att': '_mfaRecoveryAttempts' },
          ExpressionAttributeValues: shouldLock
            ? {
                ':zero': 0,
                ':lockUntil': new Date(Date.now() + MFA_RECOVERY_COOLDOWN_MS).toISOString(),
                ':now': nowIso,
              }
            : {
                ':att': nextAttempts,
                ':now': nowIso,
              },
        })
      );

      await writeAuditLog({
        actorUserId: userId,
        actorEmail: emailInput,
        actorRole: targetRole,
        action: 'MFA_RECOVERY_ATTEMPT',
        targetResource: `UserProfile:${userId}`,
        method: 'BACKUP_CODE',
        outcome: shouldLock ? 'BLOCKED' : 'REJECTED',
        ipAddress: sourceIp,
        details: shouldLock
          ? 'Código incorrecto; ventana de enfriamiento de 15 minutos activada.'
          : `Código de respaldo incorrecto o ya utilizado (intento ${nextAttempts}/${MFA_RECOVERY_MAX_ATTEMPTS}).`,
      });

      return {
        ok: false,
        message: shouldLock
          ? 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentarlo.'
          : GENERIC_RECOVERY_REJECT_MSG,
      };
    }

    const updatedHashes = currentHashes.filter((_, idx) => idx !== matchedIndex);

    // Quemado atómico del código usado y limpieza de contadores de intentos
    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId },
        UpdateExpression:
          'SET backupCodesHashes = :next, updatedAt = :now REMOVE #att, #lock',
        ConditionExpression: 'backupCodesHashes = :expected',
        ExpressionAttributeNames: {
          '#att': '_mfaRecoveryAttempts',
          '#lock': '_mfaRecoveryLockedUntil',
        },
        ExpressionAttributeValues: {
          ':next': updatedHashes,
          ':expected': currentHashes,
          ':now': new Date().toISOString(),
        },
      })
    );

    await cognito.send(
      new AdminSetUserMFAPreferenceCommand({
        UserPoolId: USER_POOL_ID,
        Username: cognitoUsername,
        SoftwareTokenMfaSettings: {
          Enabled: false,
          PreferredMfa: false,
        },
      })
    );

    await cognito.send(
      new AdminUserGlobalSignOutCommand({
        UserPoolId: USER_POOL_ID,
        Username: cognitoUsername,
      })
    );

    await writeAuditLog({
      actorUserId: userId,
      actorEmail: emailInput,
      actorRole: targetRole,
      action: 'MFA_RESET_VIA_BACKUP_CODE',
      targetResource: `UserProfile:${userId}`,
      method: 'BACKUP_CODE',
      outcome: 'SUCCESS',
      ipAddress: sourceIp,
      details: `Código quemado correctamente. Quedan ${updatedHashes.length} códigos disponibles. TOTP reiniciado.`,
    });

    try {
      await sendCloudflareEmail({
        to: emailInput,
        subject: 'Alerta de Seguridad — Se utilizó un código de respaldo MFA',
        text: `Hola. Se utilizó un código de respaldo de un solo uso para restablecer tu autenticador TOTP en la plataforma de Iglesia Dios Proveerá (${formatHondurasNow()}). Te quedan ${updatedHashes.length} códigos disponibles.`,
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
            <h2 style="color:#B61F2B;margin-top:0;">Alerta de Seguridad — Iglesia Dios Proveerá</h2>
            <p>Se utilizó un <strong>código de respaldo de un solo uso</strong> para restablecer tu aplicación autenticadora (MFA TOTP).</p>
            <p>Todas tus sesiones activas fueron cerradas por seguridad. En tu próximo inicio de sesión deberás escanear un nuevo código QR.</p>
            <p><strong>Códigos de respaldo restantes:</strong> ${updatedHashes.length}</p>
            <p style="font-size:12px;color:#666;">Fecha y hora (Honduras): ${formatHondurasNow()}</p>
          </div>
        `,
      });
    } catch (mailError) {
      console.warn('[SECURITY_MAIL_WARNING] No se pudo enviar alerta por correo:', mailError);
    }

    return {
      ok: true,
      remainingCount: updatedHashes.length,
      message:
        'Código verificado y quemado. Inicia sesión con tu contraseña ahora para vincular tu nueva app autenticadora.',
    };
  }

  // =========================================================
  // 3. REGISTRAR EVENTOS DE AUTENTICACIÓN EN BITÁCORA INMUTABLE
  // =========================================================
  if (fieldName === 'logAuthEvent') {
    const identity = getCognitoIdentity(event);
    if (!identity) {
      throw new Error('No autorizado.');
    }

    const userId = identity.sub;
    await assertActiveUserProfile(ddb, USER_PROFILE_TABLE, userId);

    const action = String(event.arguments?.action ?? 'AUTH_EVENT').slice(0, 64);
    const details = String(event.arguments?.details ?? '').slice(0, 280);
    const role = resolvePrimaryRole(identity.groups);
    const sourceIp = extractClientIp(event);
    const { email, fullName } = await resolveUserFromCognito(
      userId,
      String(identity.claims?.email ?? `${userId}@local.invalid`),
      String(identity.claims?.name ?? 'Usuario Institucional')
    );

    await writeAuditLog({
      actorUserId: userId,
      actorEmail: email,
      actorRole: role,
      action,
      targetResource: `UserProfile:${userId}`,
      method: 'SRP+TOTP',
      outcome: 'SUCCESS',
      ipAddress: sourceIp,
      details,
    });

    if (action === 'LOGIN_SUCCESS' && USER_PROFILE_TABLE) {
      const now = new Date().toISOString();
      await ddb.send(
        new UpdateCommand({
          TableName: USER_PROFILE_TABLE,
          Key: { userId },
          UpdateExpression:
            'SET lastLoginAt = :now, updatedAt = :now, createdAt = if_not_exists(createdAt, :now), email = :email, fullName = :fullName, baseRole = :role, #st = if_not_exists(#st, :active), #tn = if_not_exists(#tn, :tn), mfaConfiguredAt = if_not_exists(mfaConfiguredAt, :now), canFinance = if_not_exists(canFinance, :f), canActivities = if_not_exists(canActivities, :f), canMedia = if_not_exists(canMedia, :f), canGeneralTreasury = if_not_exists(canGeneralTreasury, :f), webauthnEnabled = if_not_exists(webauthnEnabled, :f)',
          ExpressionAttributeNames: { '#st': 'status', '#tn': '__typename' },
          ExpressionAttributeValues: {
            ':now': now,
            ':email': email,
            ':fullName': fullName,
            ':role': role,
            ':active': 'ACTIVE',
            ':tn': 'UserProfile',
            ':f': false,
          },
        })
      );
    }

    return { ok: true };
  }

  throw new Error(`Operación no soportada: ${fieldName}`);
};