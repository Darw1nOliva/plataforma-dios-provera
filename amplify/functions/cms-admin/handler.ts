import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const USER_PROFILE_TABLE = process.env.USER_PROFILE_TABLE ?? '';
const NEWS_EVENT_TABLE = process.env.NEWS_EVENT_TABLE ?? '';
const MINISTRY_TABLE = process.env.MINISTRY_TABLE ?? '';
const SITE_SETTINGS_TABLE = process.env.SITE_SETTINGS_TABLE ?? '';
const STORED_FILE_TABLE = process.env.STORED_FILE_TABLE ?? '';
const AUDIT_LOG_TABLE = process.env.AUDIT_LOG_TABLE ?? '';

const ALLOWED_ACCENTS = new Set(['GOLD', 'BLUE', 'CRIMSON', 'EMERALD', 'PURPLE', 'OCHRE']);
const ALLOWED_CHURCH_FONTS = new Set(['DEFAULT', 'DANCING_SCRIPT', 'GREAT_VIBES', 'CAVEAT']);
const ALLOWED_APP_FONTS = new Set([
  'DEFAULT',
  'MERRIWEATHER',
  'OPEN_SANS',
  'INTER',
  'LIBRE_BASKERVILLE',
]);

const STATIC_IMAGE_PATH_REGEX = /^\/[a-zA-Z0-9._/-]+\.(png|jpe?g|webp|svg|ico)$/i;

interface AppSyncIdentity {
  sub?: string;
  username?: string;
  claims?: {
    sub?: string;
    email?: string;
    'cognito:groups'?: string[] | string;
  };
}

interface AppSyncEvent {
  fieldName?: string;
  info?: { fieldName?: string };
  arguments?: Record<string, unknown>;
  identity?: AppSyncIdentity;
  request?: { headers?: Record<string, string> };
}

interface ActorProfile {
  userId: string;
  churchId: string;
  email: string;
  fullName: string;
  baseRole: 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';
  departmentId: string | null;
  canMedia: boolean;
  status: 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED';
}

function slugifyDept(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isValidIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidHttpsExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname.includes('.')) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '0.0.0.0' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^fc|^fd|^fe80/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeStaticOrHttpsUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // 1. Ruta estática local del repositorio (public/logo.png o /logo.png -> /logo.png)
  if (trimmed.startsWith('/') || /^public\//i.test(trimmed)) {
    const normalized = /^\/?public\//i.test(trimmed)
      ? `/${trimmed.replace(/^\/?public\//i, '')}`
      : trimmed;

    if (
      normalized.startsWith('//') ||
      normalized.includes('..') ||
      !STATIC_IMAGE_PATH_REGEX.test(normalized)
    ) {
      return null;
    }
    return normalized;
  }

  // 2. URL externa HTTPS estricta (bloqueo SSRF)
  return isValidHttpsExternalUrl(trimmed) ? trimmed : null;
}

function isAllowedStorageKey(key: string): boolean {
  return (
    (key.startsWith('media-clean/') || key.startsWith('public-media/')) &&
    !key.includes('..') &&
    !key.includes('\\')
  );
}

async function resolveMinistryRecord(
  deptRef: string
): Promise<{ id: string; slug: string; name: string; status: string } | null> {
  const cleanRef = deptRef.trim();
  if (!cleanRef || !MINISTRY_TABLE) return null;

  const directRes = await ddb.send(
    new GetCommand({
      TableName: MINISTRY_TABLE,
      Key: { id: cleanRef },
    })
  );
  if (directRes.Item) {
    return {
      id: String(directRes.Item.id),
      slug: String(directRes.Item.slug ?? slugifyDept(String(directRes.Item.name ?? ''))),
      name: String(directRes.Item.name ?? ''),
      status: String(directRes.Item.status ?? 'ACTIVE'),
    };
  }

  const scanRes = await ddb.send(new ScanCommand({ TableName: MINISTRY_TABLE }));
  const targetSlug = slugifyDept(cleanRef);
  const matched = (scanRes.Items ?? []).find(
    (item) =>
      String(item.id) === cleanRef ||
      slugifyDept(String(item.slug ?? '')) === targetSlug ||
      slugifyDept(String(item.name ?? '')) === targetSlug
  );
  if (!matched) return null;

  return {
    id: String(matched.id),
    slug: String(matched.slug ?? slugifyDept(String(matched.name ?? ''))),
    name: String(matched.name ?? ''),
    status: String(matched.status ?? 'ACTIVE'),
  };
}

async function resolveStoredFileForChurch(
  fileId: string,
  churchId: string
): Promise<{ fileId: string; storageKey: string; visibility: string } | null> {
  if (!fileId || !STORED_FILE_TABLE) return null;
  const res = await ddb.send(
    new GetCommand({
      TableName: STORED_FILE_TABLE,
      Key: { fileId },
    })
  );
  const item = res.Item;
  if (!item || item.status !== 'ACTIVE' || String(item.churchId ?? 'MAIN') !== churchId) {
    return null;
  }
  return {
    fileId: String(item.fileId),
    storageKey: String(item.storageKey ?? ''),
    visibility: String(item.visibility ?? 'PRIVATE'),
  };
}

async function writeAuditLog(params: {
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetResource?: string;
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
        id: randomUUID(),
        __typename: 'SecurityAuditLog',
        timestamp: now,
        createdAt: now,
        updatedAt: now,
        actorUserId: params.actorUserId,
        actorEmail: params.actorEmail,
        actorRole: params.actorRole,
        action: params.action,
        targetResource: params.targetResource ?? null,
        method: 'CMS_GRAPHQL_LAMBDA',
        outcome: params.outcome,
        ipAddress: params.ipAddress ?? null,
        details: params.details ?? null,
      },
    })
  );
}

async function loadVerifiedActor(identity?: AppSyncIdentity): Promise<ActorProfile | null> {
  const candidateIds = Array.from(
    new Set(
      [identity?.sub, identity?.claims?.sub, identity?.username]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim())
    )
  );
  const claimEmail =
    typeof identity?.claims?.email === 'string'
      ? identity.claims.email.trim().toLowerCase()
      : '';

  if ((candidateIds.length === 0 && !claimEmail) || !USER_PROFILE_TABLE) return null;

  let item: Record<string, unknown> | undefined;
  for (const candidateId of candidateIds) {
    const res = await ddb.send(
      new GetCommand({
        TableName: USER_PROFILE_TABLE,
        Key: { userId: candidateId },
      })
    );
    if (res.Item) {
      item = res.Item;
      break;
    }
  }

  if (!item && claimEmail) {
    const scanRes = await ddb.send(
      new ScanCommand({
        TableName: USER_PROFILE_TABLE,
        FilterExpression: 'email = :email',
        ExpressionAttributeValues: {
          ':email': claimEmail,
        },
      })
    );
    item = scanRes.Items?.[0];
  }

  if (!item) {
    const claimsRecord = identity?.claims as Record<string, unknown> | undefined;
    const rawGroups = claimsRecord?.['cognito:groups'];
    const cognitoGroups = Array.isArray(rawGroups)
      ? rawGroups.map((g) => String(g))
      : typeof rawGroups === 'string'
        ? rawGroups.split(',').map((g) => g.trim())
        : [];

    const fallbackRole: ActorProfile['baseRole'] | null = cognitoGroups.includes('SA')
      ? 'SA'
      : cognitoGroups.includes('ADM')
        ? 'ADM'
        : null;

    if (!fallbackRole) return null;

    return {
      userId: candidateIds[0] || claimEmail,
      churchId: 'MAIN',
      email: claimEmail || 'admin@addiosproveera.org',
      fullName: 'Administrador Institucional',
      baseRole: fallbackRole,
      departmentId: null,
      canMedia: true,
      status: 'ACTIVE',
    };
  }

  const resolvedRole = (item.baseRole as ActorProfile['baseRole']) ?? 'MIEM';
  const rawStatus = (item.status as ActorProfile['status']) ?? 'ACTIVE';

  const effectiveStatus: ActorProfile['status'] =
    rawStatus === 'FIRST_LOGIN' && (resolvedRole === 'SA' || resolvedRole === 'ADM')
      ? 'ACTIVE'
      : rawStatus;

  return {
    userId: candidateIds[0] || String(item.userId ?? ''),
    churchId:
      typeof item.churchId === 'string' && item.churchId.trim()
        ? item.churchId.trim()
        : 'MAIN',
    email: String(item.email ?? claimEmail ?? 'desconocido@addiosproveera.org'),
    fullName: String(item.fullName ?? 'Usuario Institucional'),
    baseRole: resolvedRole,
    departmentId: item.departmentId ? String(item.departmentId).trim() : null,
    canMedia: Boolean(item.canMedia) || resolvedRole === 'SA' || resolvedRole === 'ADM',
    status: effectiveStatus,
  };
}

export const handler = async (event: AppSyncEvent) => {
  const fieldName = event?.fieldName ?? event?.info?.fieldName ?? '';
  const args = event?.arguments ?? {};
  const ipAddress =
    event?.request?.headers?.['cf-connecting-ip'] ??
    event?.request?.headers?.['x-forwarded-for']?.split(',')[0]?.trim();

  const actor = await loadVerifiedActor(event?.identity);
  if (!actor || actor.status !== 'ACTIVE') {
    await writeAuditLog({
      actorUserId: event?.identity?.sub ?? event?.identity?.username ?? 'anonymous',
      actorEmail: actor?.email ?? event?.identity?.claims?.email ?? 'unknown',
      actorRole: actor?.baseRole ?? 'UNKNOWN',
      action: `CMS_${fieldName || 'UNKNOWN'}`,
      outcome: 'BLOCKED',
      ipAddress,
      details: 'Perfil inactivo o no verificado en UserProfile.',
    });
    return {
      ok: false,
      message: 'Cuenta no habilitada para publicar o administrar contenido institucional.',
    };
  }

  const isCentralAdmin = actor.baseRole === 'SA' || actor.baseRole === 'ADM';

  // =========================================================
  // 0. GUARDAR IDENTIDAD, LOGOTIPO Y ESTILO (SECCIÓN 2.1)
  // =========================================================
  if (fieldName === 'saveSiteSettings') {
    if (!isCentralAdmin) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'CMS_SAVE_SETTINGS_DENIED',
        targetResource: 'MAIN',
        outcome: 'REJECTED',
        ipAddress,
        details: 'Solo SA o ADM pueden modificar la identidad institucional del portal.',
      });
      return {
        ok: false,
        message: 'Solo SA o ADM pueden modificar la identidad institucional del sitio.',
      };
    }

    if (!SITE_SETTINGS_TABLE) {
      return {
        ok: false,
        message: 'La tabla SiteSettings no está configurada en el entorno de servidor.',
      };
    }

    const churchName = String(args.churchName ?? '').trim();
    const city = String(args.city ?? '').trim();
    if (churchName.length < 3 || churchName.length > 140) {
      return {
        ok: false,
        message: 'El nombre oficial de la iglesia es obligatorio (3-140 caracteres).',
      };
    }
    if (city.length < 2 || city.length > 100) {
      return {
        ok: false,
        message: 'La ciudad o comunidad es obligatoria (2-100 caracteres).',
      };
    }

    const rawLogoFileId = args.logoFileId ? String(args.logoFileId).trim() : '';
    let resolvedLogoFileId: string | null = null;
    let resolvedLogoKey: string | null = args.logoKey ? String(args.logoKey).trim() : null;
    const rawLogoUrl = args.logoUrl ? String(args.logoUrl).trim() : '';

    if (rawLogoFileId) {
      const stored = await resolveStoredFileForChurch(rawLogoFileId, actor.churchId);
      if (!stored) {
        return {
          ok: false,
          message: 'El logotipo seleccionado en la biblioteca no existe o no pertenece a esta iglesia.',
        };
      }
      resolvedLogoFileId = stored.fileId;
      resolvedLogoKey =
        stored.visibility === 'PUBLIC_PORTAL' && isAllowedStorageKey(stored.storageKey)
          ? stored.storageKey
          : null;
    } else if (resolvedLogoKey && !isAllowedStorageKey(resolvedLogoKey)) {
      return {
        ok: false,
        message:
          'La ruta del logotipo debe provenir del almacenamiento seguro (media-clean/ o public-media/).',
      };
    }

    const normalizedLogoUrl = rawLogoUrl ? normalizeStaticOrHttpsUrl(rawLogoUrl) : null;
    if (rawLogoUrl && !normalizedLogoUrl) {
      return {
        ok: false,
        message:
          'La URL del logotipo debe ser una ruta estática válida (ej. public/logo.png o /logo.png) o iniciar con https://.',
      };
    }

    const mottoMode = args.mottoMode === 'CUSTOM' ? 'CUSTOM' : 'NATIONAL_AD';
    const accentColor = ALLOWED_ACCENTS.has(String(args.accentColor ?? ''))
      ? String(args.accentColor)
      : 'GOLD';
    const churchNameFont = ALLOWED_CHURCH_FONTS.has(String(args.churchNameFont ?? ''))
      ? String(args.churchNameFont)
      : 'DEFAULT';
    const appFont = ALLOWED_APP_FONTS.has(String(args.appFont ?? ''))
      ? String(args.appFont)
      : 'DEFAULT';

    const existingRes = await ddb.send(
      new GetCommand({
        TableName: SITE_SETTINGS_TABLE,
        Key: { settingKey: 'MAIN' },
      })
    );
    const existing = existingRes.Item ?? {};
    const nowIso = new Date().toISOString();

    const itemToPersist = {
      ...existing,
      settingKey: 'MAIN',
      __typename: 'SiteSettings',
      churchName,
      city,
      currencyCode: String(existing.currencyCode ?? 'HNL'),
      currencySymbol: String(existing.currencySymbol ?? 'L.'),
      timezone: String(existing.timezone ?? 'America/Tegucigalpa'),
      logoFileId: normalizedLogoUrl ? null : resolvedLogoFileId,
      logoKey: normalizedLogoUrl ? null : resolvedLogoKey,
      logoUrl: normalizedLogoUrl,
      motto: args.motto ? String(args.motto).trim().slice(0, 240) : null,
      mottoMode,
      nationalMotto: args.nationalMotto ? String(args.nationalMotto).trim().slice(0, 240) : null,
      customMotto: args.customMotto ? String(args.customMotto).trim().slice(0, 240) : null,
      welcomeTitle: args.welcomeTitle ? String(args.welcomeTitle).trim().slice(0, 80) : null,
      welcomePhrase: args.welcomePhrase ? String(args.welcomePhrase).trim().slice(0, 240) : null,
      accentColor,
      churchNameFont,
      appFont,
      updatedBy: actor.email,
      updatedAt: nowIso,
      createdAt: existing.createdAt ?? nowIso,
    };

    await ddb.send(
      new PutCommand({
        TableName: SITE_SETTINGS_TABLE,
        Item: itemToPersist,
      })
    );

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'CMS_IDENTITY_UPDATED',
      targetResource: 'MAIN',
      outcome: 'SUCCESS',
      ipAddress,
      details: `Identidad actualizada (${churchName} · Acento: ${accentColor} · Fuentes: ${churchNameFont}/${appFont})`,
    });

    return {
      ok: true,
      itemId: 'MAIN',
      message:
        'Identidad institucional, lema, colores y tipografías guardados y aplicados globalmente.',
    };
  }

  // =========================================================
  // 1. PUBLICAR NOTICIA, EVENTO, AVISO O RECURSO CANVA (EXCLUSIVO SA / ADM)
  // =========================================================
  if (fieldName === 'publishNewsEvent') {
    if (!isCentralAdmin) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'CMS_PUBLISH_NEWS_DENIED',
        outcome: 'REJECTED',
        ipAddress,
        details: 'Solo SA o ADM pueden publicar noticias o eventos en el sitio público.',
      });
      return {
        ok: false,
        message: 'Solo SA o ADM pueden publicar noticias o eventos en el sitio público.',
      };
    }

    const title = String(args.title ?? '').trim();
    const category = String(args.category ?? '').trim();
    const rawEventDate = args.eventDate ? String(args.eventDate).trim() : '';
    const requestedMinistryId = args.ministryId ? String(args.ministryId).trim() : '';
    const summary = String(args.summary ?? '').trim();
    const requestedPin = Boolean(args.isPinned);

    const rawImageFileId = args.imageFileId ? String(args.imageFileId).trim() : '';
    const rawImageKey = args.imageKey ? String(args.imageKey).trim() : '';
    const rawImageUrl = args.imageUrl ? String(args.imageUrl).trim() : '';
    const rawAttachmentFileId = args.attachmentFileId ? String(args.attachmentFileId).trim() : '';
    const rawCanvaUrl = args.canvaUrl ? String(args.canvaUrl).trim() : '';

    if (title.length < 3 || title.length > 160) {
      return { ok: false, message: 'El titular debe tener entre 3 y 160 caracteres.' };
    }
    if (category.length < 2 || category.length > 60) {
      return { ok: false, message: 'La categoría es obligatoria (2 a 60 caracteres).' };
    }
    if (summary.length < 6 || summary.length > 600) {
      return { ok: false, message: 'La descripción breve debe tener entre 6 y 600 caracteres.' };
    }

    const isSpecialEvent = category.toLowerCase() === 'evento especial';
    if (isSpecialEvent) {
      if (!rawEventDate || !isValidIsoDate(rawEventDate)) {
        return {
          ok: false,
          message:
            'La fecha del evento es obligatoria (formato YYYY-MM-DD) para «Evento especial».',
        };
      }
    }

    let resolvedImageFileId: string | null = null;
    let resolvedImageKey: string | null = null;
    let resolvedImageUrl: string | null = null;
    let resolvedAttachmentFileId: string | null = null;
    let resolvedCanvaUrl: string | null = null;

    if (rawImageFileId) {
      const storedImg = await resolveStoredFileForChurch(rawImageFileId, actor.churchId);
      if (!storedImg) {
        return { ok: false, message: 'La imagen seleccionada en la biblioteca no es válida.' };
      }
      resolvedImageFileId = storedImg.fileId;
      resolvedImageKey =
        storedImg.visibility === 'PUBLIC_PORTAL' && isAllowedStorageKey(storedImg.storageKey)
          ? storedImg.storageKey
          : null;
    } else if (rawImageKey) {
      if (!isAllowedStorageKey(rawImageKey)) {
        return { ok: false, message: 'La ruta de imagen proporcionada no es válida.' };
      }
      resolvedImageKey = rawImageKey;
    } else if (rawImageUrl) {
      if (!isValidHttpsExternalUrl(rawImageUrl)) {
        return {
          ok: false,
          message: 'La URL de imagen externa debe usar https:// y un dominio público válido.',
        };
      }
      resolvedImageUrl = rawImageUrl;
    }

    if (rawAttachmentFileId) {
      const storedDoc = await resolveStoredFileForChurch(rawAttachmentFileId, actor.churchId);
      if (!storedDoc) {
        return { ok: false, message: 'El archivo adjunto seleccionado en la biblioteca no es válido.' };
      }
      resolvedAttachmentFileId = storedDoc.fileId;
    }

    if (rawCanvaUrl) {
      if (!isValidHttpsExternalUrl(rawCanvaUrl)) {
        return {
          ok: false,
          message: 'El enlace de Recurso Canva debe usar https:// y un dominio válido.',
        };
      }
      const parsedCanva = new URL(rawCanvaUrl);
      const canvaHost = parsedCanva.hostname.toLowerCase();
      if (
        canvaHost !== 'canva.com' &&
        !canvaHost.endsWith('.canva.com') &&
        canvaHost !== 'canva.site' &&
        !canvaHost.endsWith('.canva.site')
      ) {
        return {
          ok: false,
          message: 'El enlace de Recurso Canva debe pertenecer a canva.com o canva.site.',
        };
      }
      resolvedCanvaUrl = rawCanvaUrl.slice(0, 512);
    }

    let resolvedMinistryId: string | null = null;
    let resolvedMinistryName: string | null = null;

    if (requestedMinistryId) {
      const requestedMinistry = await resolveMinistryRecord(requestedMinistryId);
      if (!requestedMinistry || requestedMinistry.status === 'ARCHIVED') {
        return {
          ok: false,
          message: 'El ministerio o departamento seleccionado no existe o está archivado.',
        };
      }
      resolvedMinistryId = requestedMinistry.id;
      resolvedMinistryName = requestedMinistry.name;
    }

    const nowIso = new Date().toISOString();
    const newsId = randomUUID();

    await ddb.send(
      new PutCommand({
        TableName: NEWS_EVENT_TABLE,
        Item: {
          id: newsId,
          __typename: 'NewsEvent',
          title,
          category,
          eventDate: isSpecialEvent ? rawEventDate : null,
          ministryId: resolvedMinistryId,
          ministryName: resolvedMinistryName,
          summary,
          imageFileId: resolvedImageFileId,
          imageKey: resolvedImageKey,
          imageUrl: resolvedImageUrl,
          attachmentFileId: resolvedAttachmentFileId,
          canvaUrl: resolvedCanvaUrl,
          isPinned: requestedPin,
          status: 'PUBLISHED',
          authorUserId: actor.userId,
          authorName: actor.fullName,
          authorRole: actor.baseRole,
          publishedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      })
    );

    if (SITE_SETTINGS_TABLE) {
      try {
        const settingsRes = await ddb.send(
          new GetCommand({
            TableName: SITE_SETTINGS_TABLE,
            Key: { settingKey: 'MAIN' },
          })
        );
        const existingCats: string[] = Array.isArray(settingsRes.Item?.newsCategories)
          ? settingsRes.Item.newsCategories.map(String)
          : ['Noticia', 'Evento especial', 'Aviso pastoral', 'Jóvenes', 'Misiones', 'Comunidad'];

        const alreadyExists = existingCats.some(
          (c) => c.trim().toLowerCase() === category.toLowerCase()
        );

        if (!alreadyExists && settingsRes.Item) {
          const updatedCats = [...existingCats, category].slice(0, 40);
          await ddb.send(
            new UpdateCommand({
              TableName: SITE_SETTINGS_TABLE,
              Key: { settingKey: 'MAIN' },
              UpdateExpression: 'SET newsCategories = :cats, updatedAt = :now',
              ExpressionAttributeValues: {
                ':cats': updatedCats,
                ':now': nowIso,
              },
            })
          );
        }
      } catch {
        // No bloquea la publicación
      }
    }

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'CMS_NEWS_PUBLISHED',
      targetResource: newsId,
      outcome: 'SUCCESS',
      ipAddress,
      details: `[${category}] ${title}${resolvedMinistryName ? ` · Depto: ${resolvedMinistryName}` : ''}`,
    });

    return {
      ok: true,
      itemId: newsId,
      message: 'Publicación guardada y visible en el sitio público.',
    };
  }

  // =========================================================
  // 2. ACTUALIZAR ESTADO / FIJADO DE NOTICIA (EXCLUSIVO SA / ADM)
  // =========================================================
  if (fieldName === 'updateNewsEventState') {
    if (!isCentralAdmin) {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'CMS_UPDATE_NEWS_DENIED',
        outcome: 'REJECTED',
        ipAddress,
        details: 'Solo SA o ADM pueden modificar el estado de una publicación.',
      });
      return {
        ok: false,
        message: 'Solo SA o ADM pueden modificar esta publicación.',
      };
    }

    const newsId = String(args.newsId ?? '').trim();
    if (!newsId) return { ok: false, message: 'Identificador de publicación requerido.' };

    const existingRes = await ddb.send(
      new GetCommand({
        TableName: NEWS_EVENT_TABLE,
        Key: { id: newsId },
      })
    );
    const existing = existingRes.Item;
    if (!existing) {
      return { ok: false, message: 'La publicación solicitada no existe.' };
    }

    const nextStatus =
      args.status === 'PUBLISHED' || args.status === 'ARCHIVED'
        ? String(args.status)
        : String(existing.status ?? 'PUBLISHED');

    const nextPinned =
      typeof args.isPinned === 'boolean' ? args.isPinned : Boolean(existing.isPinned);

    const nowIso = new Date().toISOString();
    await ddb.send(
      new UpdateCommand({
        TableName: NEWS_EVENT_TABLE,
        Key: { id: newsId },
        UpdateExpression: 'SET #st = :st, isPinned = :pin, updatedAt = :now',
        ExpressionAttributeNames: { '#st': 'status' },
        ExpressionAttributeValues: {
          ':st': nextStatus,
          ':pin': nextPinned,
          ':now': nowIso,
        },
      })
    );

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'CMS_NEWS_UPDATED',
      targetResource: newsId,
      outcome: 'SUCCESS',
      ipAddress,
      details: `Estado: ${nextStatus} · Prioritario: ${nextPinned ? 'Sí' : 'No'}`,
    });

    return {
      ok: true,
      itemId: newsId,
      message: 'Publicación actualizada correctamente.',
    };
  }

  // =========================================================
  // 3. ELIMINAR NOTICIA (EXCLUSIVO SA / ADM)
  // =========================================================
  if (fieldName === 'removeNewsEvent' || fieldName === 'deleteNewsEvent') {
    if (!isCentralAdmin) {
      return { ok: false, message: 'Solo SA o ADM pueden eliminar publicaciones.' };
    }
    const newsId = String(args.newsId ?? '').trim();
    if (!newsId) return { ok: false, message: 'Identificador requerido.' };

    await ddb.send(
      new DeleteCommand({
        TableName: NEWS_EVENT_TABLE,
        Key: { id: newsId },
      })
    );

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'CMS_NEWS_DELETED',
      targetResource: newsId,
      outcome: 'SUCCESS',
      ipAddress,
      details: 'Publicación eliminada por administración central.',
    });

    return {
      ok: true,
      itemId: newsId,
      message: 'Publicación eliminada.',
    };
  }

  return {
    ok: false,
    message: `Operación CMS no soportada: ${fieldName}`,
  };
};