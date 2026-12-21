import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';

export type SharedBaseRole = 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';
export type UserAccountStatus = 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED';

export interface VerifiedUserProfile {
  userId: string;
  churchId?: string;
  email: string;
  fullName: string;
  baseRole: SharedBaseRole;
  departmentId?: string;
  canFinance: boolean;
  canActivities: boolean;
  canMedia: boolean;
  canGeneralTreasury: boolean;
  status: UserAccountStatus;
  auditExpiryDate?: string;
}

function getTodayIsoHonduras(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Tegucigalpa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Verifica en DynamoDB que el perfil institucional del usuario no esté suspendido (`DISABLED`)
 * y que, en caso de rol `AUD` con vigencia limitada, `auditExpiryDate` siga vigente.
 * Si el registro aún no existe en DynamoDB (p. ej. primer ingreso de cuenta `SA` creada en consola),
 * devuelve `null` para permitir el bootstrap inicial sin provocar bloqueo del Super Administrador.
 */
export async function assertActiveUserProfile(
  ddb: DynamoDBDocumentClient,
  userProfileTable: string,
  userId: string
): Promise<VerifiedUserProfile | null> {
  if (!userProfileTable || !userId) return null;

  const res = await ddb.send(
    new GetCommand({
      TableName: userProfileTable,
      Key: { userId },
    })
  );

  const item = res.Item;
  if (!item) return null;

  const status = (item.status as UserAccountStatus | undefined) ?? 'ACTIVE';
  if (status === 'DISABLED') {
    throw new Error('Acceso denegado: tu cuenta institucional se encuentra suspendida.');
  }

  const baseRole = (item.baseRole as SharedBaseRole | undefined) ?? 'MIEM';
  const auditExpiryDate =
    typeof item.auditExpiryDate === 'string' && item.auditExpiryDate.trim().length > 0
      ? item.auditExpiryDate.trim()
      : undefined;

  if (baseRole === 'AUD' && auditExpiryDate) {
    const todayHonduras = getTodayIsoHonduras();
    if (todayHonduras > auditExpiryDate) {
      throw new Error(
        `Acceso denegado: tu vigencia como Auditor expiró el ${auditExpiryDate}.`
      );
    }
  }

  return {
    userId,
    churchId: typeof item.churchId === 'string' ? item.churchId : undefined,
    email: String(item.email ?? '').toLowerCase(),
    fullName: String(item.fullName ?? 'Usuario Institucional'),
    baseRole,
    departmentId:
      typeof item.departmentId === 'string' && item.departmentId.trim().length > 0
        ? item.departmentId.trim()
        : undefined,
    canFinance: Boolean(item.canFinance),
    canActivities: Boolean(item.canActivities),
    canMedia: Boolean(item.canMedia),
    canGeneralTreasury: Boolean(item.canGeneralTreasury),
    status,
    auditExpiryDate,
  };
}