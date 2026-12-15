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

const cognito = new CognitoIdentityProviderClient({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const USER_POOL_ID = process.env.USER_POOL_ID ?? '';
const USER_PROFILE_TABLE = process.env.USER_PROFILE_TABLE ?? '';
const AUDIT_LOG_TABLE = process.env.AUDIT_LOG_TABLE ?? '';

const BACKUP_CODE_COUNT = 8;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROLE_PRECEDENCE = ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'] as const;

/**
 * Amplify Gen 2 (`a.handler.function`) envía `fieldName` en la raíz del evento,
 * mientras que resolvers VTL/AppSync clásicos usan `event.info.fieldName`.
 * Soportamos ambos formatos para evitar `Cannot read properties of undefined (reading 'fieldName')`.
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

function resolvePrimaryRole(groups?: string[] | null): string {
  const list = Array.isArray(groups) ? groups : [];
  return ROLE_PRECEDENCE.find((role) => list.includes(role)) ?? 'MIEM';
}

function extractSourceIp(identity: AppSyncIdentityCognito | null): string {
  if (!identity || !Array.isArray(identity.sourceIp)) return '';
  return String(identity.sourceIp[0] ?? '').slice(0, 64);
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
    const role = resolvePrimaryRole(identity.groups);
    const sourceIp = extractSourceIp(identity);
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

    // Sincronizamos baseRole con el grupo firmado de Cognito y almacenamos solo hashes scrypt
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

    if (!emailInput || normalizeCode(codeInput).length !== 8) {
      return {
        ok: false,
        message: 'Correo o código de respaldo inválido. Verifica los 8 caracteres.',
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

    if (!userId || !cognitoUsername) {
      await writeAuditLog({
        actorUserId: 'ANONYMOUS',
        actorEmail: emailInput,
        actorRole: 'UNKNOWN',
        action: 'MFA_RECOVERY_ATTEMPT',
        method: 'BACKUP_CODE',
        outcome: 'FAILED',
        details: 'Intento de recuperación con credenciales no coincidentes.',
      });
      return {
        ok: false,
        message: 'No pudimos validar el correo y código de respaldo proporcionados.',
      };
    }

    const profileRes = await ddb.send(
      new GetCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId },
      })
    );

    const currentHashes = (profileRes.Item?.backupCodesHashes as string[] | undefined) ?? [];
    const matchedIndex = currentHashes.findIndex((h) => verifyBackupCodeHash(codeInput, h));

    if (matchedIndex === -1) {
      await writeAuditLog({
        actorUserId: userId,
        actorEmail: emailInput,
        actorRole: String(profileRes.Item?.baseRole ?? 'UNKNOWN'),
        action: 'MFA_RECOVERY_ATTEMPT',
        targetResource: `UserProfile:${userId}`,
        method: 'BACKUP_CODE',
        outcome: 'REJECTED',
        details: 'Código de respaldo incorrecto o ya utilizado.',
      });
      return {
        ok: false,
        message: 'No pudimos validar el correo y código de respaldo proporcionados.',
      };
    }

    const updatedHashes = currentHashes.filter((_, idx) => idx !== matchedIndex);

    // Quemado atómico del código de respaldo usado
    await ddb.send(
      new UpdateCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId },
        UpdateExpression: 'SET backupCodesHashes = :next, updatedAt = :now',
        ConditionExpression: 'backupCodesHashes = :expected',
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
      actorRole: String(profileRes.Item?.baseRole ?? 'UNKNOWN'),
      action: 'MFA_RESET_VIA_BACKUP_CODE',
      targetResource: `UserProfile:${userId}`,
      method: 'BACKUP_CODE',
      outcome: 'SUCCESS',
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

    const action = String(event.arguments?.action ?? 'AUTH_EVENT').slice(0, 64);
    const details = String(event.arguments?.details ?? '').slice(0, 280);
    const userId = identity.sub;
    const role = resolvePrimaryRole(identity.groups);
    const sourceIp = extractSourceIp(identity);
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