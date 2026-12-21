import crypto from 'node:crypto';
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

export const STEP_UP_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutos
export const STEP_UP_MAX_ATTEMPTS = 3;
export const FRESH_AUTH_STANDARD_SECONDS = 300; // 5 minutos
export const FRESH_AUTH_MFA_RESET_SECONDS = 120; // 2 minutos

export interface StepUpChallengeRecord {
  hash: string;
  action: string;
  targetUserId: string;
  expiresAt: string;
  attempts: number;
}

export function hashSecretCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(code.trim(), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecretCode(code: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(code.trim(), salt, 32);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

/**
 * Valida verificación Step-Up mediante:
 * 1) Código OTP de un solo uso de 6 dígitos enviado al correo institucional del actor, o
 * 2) Sesión reciente SRP + MFA TOTP (`auth_time` dentro de `maxFreshSeconds`).
 * Reutilizable entre `user-admin` (Módulo 2) y `reports-governance` (Módulos 3 y 4).
 */
export async function verifyStepUpAuth(params: {
  ddb: DynamoDBDocumentClient;
  userProfileTable: string;
  actorUserId: string;
  authTimeSeconds: number;
  action: string;
  targetResourceId: string;
  stepUpCode?: string;
  maxFreshSeconds?: number;
}): Promise<{ ok: boolean; method: string; errorMessage?: string }> {
  const {
    ddb,
    userProfileTable,
    actorUserId,
    authTimeSeconds,
    action,
    targetResourceId,
    stepUpCode,
    maxFreshSeconds = FRESH_AUTH_STANDARD_SECONDS,
  } = params;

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
        TableName: userProfileTable,
        Key: { userId: actorUserId },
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
          TableName: userProfileTable,
          Key: { userId: actorUserId },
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
      (challenge.targetUserId && challenge.targetUserId !== targetResourceId)
    ) {
      return {
        ok: false,
        method: 'STEP_UP_CODE',
        errorMessage: 'El código Step-Up no corresponde a esta operación o recurso objetivo.',
      };
    }

    if (challenge.attempts >= STEP_UP_MAX_ATTEMPTS) {
      await ddb.send(
        new UpdateCommand({
          TableName: userProfileTable,
          Key: { userId: actorUserId },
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
          TableName: userProfileTable,
          Key: { userId: actorUserId },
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
          TableName: userProfileTable,
          Key: { userId: actorUserId },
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
  if (authTimeSeconds > 0 && nowSeconds - authTimeSeconds <= maxFreshSeconds) {
    return { ok: true, method: 'SRP+TOTP_FRESH' };
  }

  return {
    ok: false,
    method: 'STEP_UP_REQUIRED',
    errorMessage:
      'Se requiere verificación Step-Up para esta acción crítica. Solicita un código de 6 dígitos a tu correo institucional o vuelve a iniciar sesión con tu autenticador TOTP.',
  };
}