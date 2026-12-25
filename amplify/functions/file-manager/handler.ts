import { createHash, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  CopyObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});

const USER_PROFILE_TABLE = process.env.USER_PROFILE_TABLE ?? '';
const AUDIT_LOG_TABLE = process.env.AUDIT_LOG_TABLE ?? '';
const FILE_FOLDER_TABLE = process.env.FILE_FOLDER_TABLE ?? '';
const STORED_FILE_TABLE = process.env.STORED_FILE_TABLE ?? '';
const FILE_REFERENCE_TABLE = process.env.FILE_REFERENCE_TABLE ?? '';
const STORAGE_BUCKET_NAME = process.env.STORAGE_BUCKET_NAME ?? '';

const DEFAULT_CHURCH_ID = 'MAIN';
const ROOT_FOLDER_ID = 'ROOT';

const PRESIGNED_UPLOAD_TTL_SECONDS = 300; // 5 minutos
const PRESIGNED_ACCESS_TTL_SECONDS = 900; // 15 minutos

const MAX_BYTES_IMAGE = 5 * 1024 * 1024; // 5 MB
const MAX_BYTES_SVG = 1 * 1024 * 1024; // 1 MB
const MAX_BYTES_PDF = 15 * 1024 * 1024; // 15 MB
const MAX_BYTES_CSV = 10 * 1024 * 1024; // 10 MB

type BaseRole = 'SA' | 'ADM' | 'LIDER' | 'OP' | 'AUD' | 'MIEM';
type FileCategory = 'IMAGE' | 'PDF' | 'CSV';
type FileVisibility = 'PRIVATE' | 'PUBLIC_PORTAL';
type AllowedExtension = 'svg' | 'jpg' | 'jpeg' | 'webp' | 'png' | 'pdf' | 'csv';

const EXTENSION_RULES: Record<
  AllowedExtension,
  { category: FileCategory; allowedMimes: string[]; canonicalMime: string; maxBytes: number }
> = {
  svg: {
    category: 'IMAGE',
    allowedMimes: ['image/svg+xml', 'text/xml', 'application/xml'],
    canonicalMime: 'image/svg+xml',
    maxBytes: MAX_BYTES_SVG,
  },
  jpg: {
    category: 'IMAGE',
    allowedMimes: ['image/jpeg', 'image/jpg'],
    canonicalMime: 'image/jpeg',
    maxBytes: MAX_BYTES_IMAGE,
  },
  jpeg: {
    category: 'IMAGE',
    allowedMimes: ['image/jpeg', 'image/jpg'],
    canonicalMime: 'image/jpeg',
    maxBytes: MAX_BYTES_IMAGE,
  },
  webp: {
    category: 'IMAGE',
    allowedMimes: ['image/webp'],
    canonicalMime: 'image/webp',
    maxBytes: MAX_BYTES_IMAGE,
  },
  png: {
    category: 'IMAGE',
    allowedMimes: ['image/png'],
    canonicalMime: 'image/png',
    maxBytes: MAX_BYTES_IMAGE,
  },
  pdf: {
    category: 'PDF',
    allowedMimes: ['application/pdf'],
    canonicalMime: 'application/pdf',
    maxBytes: MAX_BYTES_PDF,
  },
  csv: {
    category: 'CSV',
    allowedMimes: [
      'text/csv',
      'application/csv',
      'application/vnd.ms-excel',
      'text/plain',
    ],
    canonicalMime: 'text/csv',
    maxBytes: MAX_BYTES_CSV,
  },
};

const VALID_MODULES = new Set([
  'CMS_IDENTITY',
  'CMS_LEADERSHIP',
  'MINISTRY',
  'EVENT',
  'NEWS_NOTICE',
  'CANVA_RESOURCE',
  'CMS_OTHER',
]);

const PUBLIC_PORTAL_MODULES = new Set([
  'CMS_IDENTITY',
  'CMS_LEADERSHIP',
  'MINISTRY',
  'EVENT',
  'NEWS_NOTICE',
]);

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
  identity?: AppSyncIdentity | null;
  request?: { headers?: Record<string, string> };
}

interface ActorContext {
  userId: string;
  email: string;
  fullName: string;
  baseRole: BaseRole;
  churchId: string;
  departmentId: string | null;
  canMedia: boolean;
  status: 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED';
}

interface StoredFileRecord {
  fileId: string;
  churchId: string;
  folderId: string;
  folderPath: string;
  storageKey: string;
  stagingKey?: string | null;
  originalName: string;
  displayName: string;
  extension: AllowedExtension;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  checksumSha256?: string | null;
  visibility: FileVisibility;
  status: 'PENDING_UPLOAD' | 'ACTIVE' | 'ARCHIVED';
  version: number;
  uploadedByUserId: string;
  uploadedByEmail: string;
  updatedByUserId?: string | null;
  uploadedAt: string;
  updatedAt: string;
}

interface FileFolderRecord {
  folderId: string;
  churchId: string;
  name: string;
  slug: string;
  parentFolderId: string;
  path: string;
  createdByUserId: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}

interface FileReferenceRecord {
  referenceId: string;
  churchId: string;
  fileId: string;
  entityKey: string;
  module: string;
  entityType: string;
  entityId: string;
  fieldName: string;
  entityLabel: string;
  createdByUserId: string;
  linkedAt: string;
}

function resolveFieldName(event: AppSyncEvent): string {
  return event?.fieldName ?? event?.info?.fieldName ?? '';
}

function extractClientIp(event: AppSyncEvent): string {
  return (
    event?.request?.headers?.['cf-connecting-ip'] ??
    event?.request?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ??
    ''
  ).slice(0, 64);
}

function slugifySegment(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? 'archivo';
  return base
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .trim()
    .slice(0, 140) || 'archivo';
}

function extractExtension(fileName: string): AllowedExtension | null {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx === -1 || dotIdx === fileName.length - 1) return null;
  const ext = fileName.slice(dotIdx + 1).toLowerCase();
  if (ext in EXTENSION_RULES) {
    return ext as AllowedExtension;
  }
  return null;
}

function sanitizeContentDispositionFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 100) || 'archivo';
}

function encodeS3CopySource(bucket: string, key: string): string {
  const encodedKey = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${bucket}/${encodedKey}`;
}

function buildFinalStorageKey(params: {
  visibility: FileVisibility;
  churchId: string;
  fileId: string;
  version: number;
  extension: AllowedExtension;
}): string {
  const prefix = params.visibility === 'PUBLIC_PORTAL' ? 'public-media' : 'private';
  return `${prefix}/${params.churchId}/${params.fileId}-v${params.version}.${params.extension}`;
}

function buildStagingKey(
  churchId: string,
  fileId: string,
  token: string,
  extension: AllowedExtension
): string {
  return `staging-uploads/${churchId}/${fileId}-${token}.${extension}`;
}

function isCentralAdmin(actor: ActorContext): boolean {
  return actor.baseRole === 'SA' || actor.baseRole === 'ADM';
}

function canReadLibrary(actor: ActorContext): boolean {
  return (
    isCentralAdmin(actor) ||
    actor.canMedia ||
    actor.baseRole === 'LIDER' ||
    actor.baseRole === 'AUD'
  );
}

function canUploadLibrary(actor: ActorContext): boolean {
  return isCentralAdmin(actor) || actor.canMedia || actor.baseRole === 'LIDER';
}

function canCreateFolders(actor: ActorContext): boolean {
  return isCentralAdmin(actor) || actor.canMedia;
}

function canSyncReferences(actor: ActorContext): boolean {
  return isCentralAdmin(actor) || actor.canMedia || actor.baseRole === 'LIDER';
}

async function writeAuditLog(entry: {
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
        actorUserId: entry.actorUserId,
        actorEmail: entry.actorEmail,
        actorRole: entry.actorRole,
        action: entry.action,
        targetResource: entry.targetResource ?? 'FILE_MANAGER',
        method: 'FILE_MANAGER_LAMBDA',
        outcome: entry.outcome,
        ipAddress: entry.ipAddress ?? '',
        details: (entry.details ?? '').slice(0, 600),
      },
    })
  );
}

async function loadVerifiedActor(identity?: AppSyncIdentity | null): Promise<ActorContext | null> {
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

  // 1. Búsqueda primaria O(1) por sub / username de Cognito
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

  // 2. Respaldo por correo verificado (si el perfil fue pre-creado antes de vincular el sub)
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

  // 3. Respaldo controlado si Cognito confirma pertenencia a los grupos SA o ADM
  if (!item) {
    const claimsRecord = identity?.claims as Record<string, unknown> | undefined;
    const rawGroups = claimsRecord?.['cognito:groups'];
    const cognitoGroups = Array.isArray(rawGroups)
      ? rawGroups.map((g) => String(g))
      : typeof rawGroups === 'string'
        ? rawGroups.split(',').map((g) => g.trim())
        : [];

    const fallbackRole: BaseRole | null = cognitoGroups.includes('SA')
      ? 'SA'
      : cognitoGroups.includes('ADM')
        ? 'ADM'
        : null;

    if (!fallbackRole) return null;

    return {
      userId: candidateIds[0] || claimEmail,
      email: claimEmail || 'admin@addiosproveera.org',
      fullName: 'Administrador Institucional',
      baseRole: fallbackRole,
      churchId: DEFAULT_CHURCH_ID,
      departmentId: null,
      canMedia: true,
      status: 'ACTIVE',
    };
  }

  const churchId =
    typeof item.churchId === 'string' && item.churchId.trim().length > 0
      ? item.churchId.trim()
      : DEFAULT_CHURCH_ID;

  const resolvedRole = (item.baseRole as BaseRole) ?? 'MIEM';
  const rawStatus = (item.status as ActorContext['status']) ?? 'ACTIVE';

  // Cognito User Pool solo emite JWT a usuarios CONFIRMED con MFA verificado;
  // únicamente 'DISABLED' representa una cuenta revocada/inactiva.
  const effectiveStatus: ActorContext['status'] =
    rawStatus === 'DISABLED' ? 'DISABLED' : 'ACTIVE';

  return {
    userId: candidateIds[0] || String(item.userId ?? ''),
    email: String(item.email ?? claimEmail ?? 'desconocido@addiosproveera.org'),
    fullName: String(item.fullName ?? 'Usuario Institucional'),
    baseRole: resolvedRole,
    churchId,
    departmentId: item.departmentId ? String(item.departmentId) : null,
    canMedia: Boolean(item.canMedia) || resolvedRole === 'SA' || resolvedRole === 'ADM',
    status: effectiveStatus,
  };
}

// ============================================================================
// VALIDACIÓN Y SANITIZACIÓN DE CONTENIDO REAL (IMÁGENES, SVG, PDF, CSV)
// ============================================================================

function detectRasterFormat(buf: Buffer): 'jpeg' | 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function stripTrailingRasterPayload(buf: Buffer, format: 'jpeg' | 'png' | 'webp'): Buffer {
  if (format === 'jpeg') {
    for (let i = buf.length - 2; i >= 2; i -= 1) {
      if (buf[i] === 0xff && buf[i + 1] === 0xd9) {
        return buf.subarray(0, i + 2);
      }
    }
    throw new Error('Estructura JPEG incompleta: falta marcador EOF.');
  }
  if (format === 'png') {
    const iend = Buffer.from([0x49, 0x45, 0x4e, 0x44]);
    const idx = buf.lastIndexOf(iend);
    if (idx === -1 || idx + 8 > buf.length) {
      throw new Error('Estructura PNG incompleta: falta chunk IEND.');
    }
    return buf.subarray(0, idx + 8);
  }
  const riffSize = buf.readUInt32LE(4);
  const totalExpected = riffSize + 8;
  if (totalExpected < 12 || totalExpected > buf.length) {
    throw new Error('Estructura WebP inválida: longitud RIFF inconsistente.');
  }
  return buf.subarray(0, totalExpected);
}

function sanitizeSvgBuffer(buf: Buffer): Buffer {
  if (buf.length === 0 || buf.length > MAX_BYTES_SVG) {
    throw new Error('El archivo SVG excede el límite máximo permitido de 1 MB.');
  }
  if (buf.includes(0x00)) {
    throw new Error('El archivo SVG contiene bytes binarios inválidos.');
  }

  let svgText = buf.toString('utf8').trim();
  if (!/<svg[\s>]/i.test(svgText) || !/<\/svg>\s*$/i.test(svgText)) {
    throw new Error('El archivo no tiene una estructura XML SVG válida.');
  }

  if (/<!DOCTYPE|<!ENTITY/i.test(svgText)) {
    throw new Error('SVG rechazado por seguridad: declaraciones DOCTYPE/ENTITY no están permitidas.');
  }

  const forbiddenTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'applet', 'meta', 'link'];
  for (const tag of forbiddenTags) {
    const pairRegex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const selfRegex = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    svgText = svgText.replace(pairRegex, '').replace(selfRegex, '');
  }

  svgText = svgText.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  svgText = svgText.replace(
    /\s+(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_match, dbl?: string, sgl?: string) => {
      const val = (dbl ?? sgl ?? '').trim();
      if (val.startsWith('#')) {
        return ` href="${val.replace(/"/g, '')}"`;
      }
      return '';
    }
  );

  if (/javascript\s*:|vbscript\s*:|expression\s*\(|url\s*\(\s*['"]?\s*https?:/i.test(svgText)) {
    throw new Error('SVG rechazado: contiene directivas ejecutables o recursos externos no permitidos.');
  }

  return Buffer.from(svgText, 'utf8');
}

function validatePdfBuffer(buf: Buffer): Buffer {
  if (buf.length < 16 || buf.length > MAX_BYTES_PDF) {
    throw new Error('El documento PDF debe pesar entre 16 bytes y 15 MB.');
  }
  const header = buf.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('Firma binaria inválida: el archivo no es un PDF auténtico (%PDF-).');
  }
  const tailSlice = buf.subarray(Math.max(0, buf.length - 4096)).toString('latin1');
  if (!tailSlice.includes('%%EOF')) {
    throw new Error('Estructura PDF incompleta: falta marcador %%EOF.');
  }

  const latin1Content = buf.toString('latin1');
  const dangerousTokens = [/\/JavaScript\b/i, /\/JS\b/i, /\/Launch\b/i, /\/RichMedia\b/i];
  for (const token of dangerousTokens) {
    if (token.test(latin1Content)) {
      throw new Error(
        'PDF bloqueado por política de seguridad: contiene acciones o scripts embebidos no permitidos.'
      );
    }
  }
  return buf;
}

function validateCsvBuffer(buf: Buffer): Buffer {
  if (buf.length === 0 || buf.length > MAX_BYTES_CSV) {
    throw new Error('El archivo CSV debe pesar más de 0 bytes y como máximo 10 MB.');
  }
  if (buf.includes(0x00)) {
    throw new Error('Archivo CSV inválido: se detectaron bytes binarios nulos.');
  }
  const magic4 = buf.subarray(0, 4).toString('hex');
  if (magic4 === '504b0304' || magic4 === '25504446' || magic4.startsWith('4d5a')) {
    throw new Error('El contenido no corresponde a un archivo de texto CSV válido.');
  }
  const text = buf.toString('utf8');
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    throw new Error('El archivo CSV está vacío.');
  }
  return buf;
}

async function sanitizeAndValidateFile(
  rawBuffer: Buffer,
  extension: AllowedExtension
): Promise<{ cleanBuffer: Buffer; contentType: string; contentDisposition: string }> {
  const rule = EXTENSION_RULES[extension];
  if (rawBuffer.length === 0 || rawBuffer.length > rule.maxBytes) {
    throw new Error(
      `Tamaño rechazado (${rawBuffer.length} bytes). Máximo permitido para .${extension}: ${Math.round(rule.maxBytes / (1024 * 1024))} MB.`
    );
  }

  if (extension === 'svg') {
    const cleanSvg = sanitizeSvgBuffer(rawBuffer);
    return {
      cleanBuffer: cleanSvg,
      contentType: 'image/svg+xml',
      contentDisposition: 'inline',
    };
  }

  if (extension === 'pdf') {
    const cleanPdf = validatePdfBuffer(rawBuffer);
    return {
      cleanBuffer: cleanPdf,
      contentType: 'application/pdf',
      contentDisposition: 'inline',
    };
  }

  if (extension === 'csv') {
    const cleanCsv = validateCsvBuffer(rawBuffer);
    return {
      cleanBuffer: cleanCsv,
      contentType: 'text/csv; charset=utf-8',
      contentDisposition: 'attachment',
    };
  }

  const detected = detectRasterFormat(rawBuffer);
  if (!detected) {
    throw new Error('Firma binaria inválida: solo se aceptan imágenes auténticas JPG, JPEG, WEBP o PNG.');
  }

  const expectedFormat = extension === 'jpg' || extension === 'jpeg' ? 'jpeg' : extension;
  if (detected !== expectedFormat) {
    throw new Error(
      `El contenido real (${detected.toUpperCase()}) no coincide con la extensión .${extension}.`
    );
  }

  try {
    const sharpModule = await import('sharp');
    const sharpFn = sharpModule.default;
    let pipeline = sharpFn(rawBuffer, {
      limitInputPixels: 25_000_000,
      failOn: 'error',
    })
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });

    if (expectedFormat === 'jpeg') {
      pipeline = pipeline.jpeg({ quality: 86, mozjpeg: true });
    } else if (expectedFormat === 'png') {
      pipeline = pipeline.png({ compressionLevel: 8 });
    } else {
      pipeline = pipeline.webp({ quality: 86 });
    }

    const sanitized = await pipeline.toBuffer();
    return {
      cleanBuffer: sanitized,
      contentType: rule.canonicalMime,
      contentDisposition: 'inline',
    };
  } catch (sharpErr) {
    console.warn(
      '[FILE_MANAGER_SHARP_FALLBACK]',
      sharpErr instanceof Error ? sharpErr.message : String(sharpErr)
    );
    const stripped = stripTrailingRasterPayload(rawBuffer, detected);
    return {
      cleanBuffer: stripped,
      contentType: rule.canonicalMime,
      contentDisposition: 'inline',
    };
  }
}

// ============================================================================
// HELPERS DE CONSULTA DYNAMODB
// ============================================================================

async function listReferencesByFileId(fileId: string, churchId: string): Promise<FileReferenceRecord[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: FILE_REFERENCE_TABLE,
      IndexName: 'referencesByFileId',
      KeyConditionExpression: 'fileId = :fileId',
      ExpressionAttributeValues: { ':fileId': fileId },
    })
  );
  return ((res.Items ?? []) as FileReferenceRecord[]).filter((r) => r.churchId === churchId);
}

async function listAllChurchReferences(churchId: string): Promise<FileReferenceRecord[]> {
  const items: FileReferenceRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: FILE_REFERENCE_TABLE,
        IndexName: 'referencesByChurchId',
        KeyConditionExpression: 'churchId = :churchId',
        ExpressionAttributeValues: { ':churchId': churchId },
        ExclusiveStartKey: lastKey,
      })
    );
    items.push(...((res.Items ?? []) as FileReferenceRecord[]));
    lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey && items.length < 2000);
  return items;
}

async function resolveFolderForChurch(
  folderIdRaw: unknown,
  churchId: string
): Promise<{ folderId: string; folderPath: string } | null> {
  const folderId = String(folderIdRaw ?? '').trim();
  if (!folderId || folderId === ROOT_FOLDER_ID) {
    return { folderId: ROOT_FOLDER_ID, folderPath: '/' };
  }
  const res = await ddb.send(
    new GetCommand({
      TableName: FILE_FOLDER_TABLE,
      Key: { folderId },
    })
  );
  const folder = res.Item as FileFolderRecord | undefined;
  if (!folder || folder.churchId !== churchId) {
    return null;
  }
  return { folderId: folder.folderId, folderPath: folder.path };
}

function encodeCursor(key?: Record<string, unknown>): string | null {
  if (!key) return null;
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

function decodeCursor(cursor?: unknown): Record<string, unknown> | undefined {
  if (typeof cursor !== 'string' || !cursor.trim()) return undefined;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

// ============================================================================
// HANDLER PRINCIPAL
// ============================================================================

export const handler = async (event: AppSyncEvent) => {
  const fieldName = resolveFieldName(event);
  const args = event?.arguments ?? {};
  const ipAddress = extractClientIp(event);

  if (!fieldName) {
    throw new Error('Operación GraphQL no especificada.');
  }

  // ========================================================================
  // 0. RESOLUCIÓN PÚBLICA DE ARCHIVO (SOLO `PUBLIC_PORTAL` Y `ACTIVE`)
  // ========================================================================
  if (fieldName === 'resolvePublicFile') {
    const fileId = String(args.fileId ?? '').trim();
    if (!fileId || !STORED_FILE_TABLE || !STORAGE_BUCKET_NAME) {
      return { ok: false, message: 'Archivo no disponible.' };
    }

    const res = await ddb.send(
      new GetCommand({
        TableName: STORED_FILE_TABLE,
        Key: { fileId },
      })
    );
    const file = res.Item as StoredFileRecord | undefined;

    if (!file || file.status !== 'ACTIVE' || file.visibility !== 'PUBLIC_PORTAL') {
      return { ok: false, message: 'Recurso no público o inexistente.' };
    }

    const signedUrl = await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET_NAME,
        Key: file.storageKey,
      }),
      { expiresIn: 3600 }
    );

    return {
      ok: true,
      fileId: file.fileId,
      url: signedUrl,
      storageKey: file.storageKey,
      mimeType: file.mimeType,
      displayName: file.displayName,
      version: file.version,
      expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
      message: 'URL pública resuelta.',
    };
  }

  // ========================================================================
  // VERIFICACIÓN ZERO TRUST DE ACTOR PARA TODAS LAS OPERACIONES INTERNAS
  // ========================================================================
  const actor = await loadVerifiedActor(event?.identity);
  if (!actor || actor.status !== 'ACTIVE') {
    await writeAuditLog({
      actorUserId: event?.identity?.sub ?? event?.identity?.username ?? 'anonymous',
      actorEmail: actor?.email ?? event?.identity?.claims?.email ?? 'unknown',
      actorRole: actor?.baseRole ?? 'UNKNOWN',
      action: `FILE_MANAGER_${fieldName.toUpperCase()}`,
      outcome: 'BLOCKED',
      ipAddress,
      details: !actor
        ? 'UserProfile no encontrado para la identidad Cognito.'
        : 'Cuenta deshabilitada (DISABLED) en UserProfile.',
    });
    return {
      ok: false,
      message: 'Cuenta no autorizada o inactiva para operar el Administrador de Archivos.',
    };
  }

  if (!STORAGE_BUCKET_NAME || !STORED_FILE_TABLE || !FILE_FOLDER_TABLE || !FILE_REFERENCE_TABLE) {
    return {
      ok: false,
      message: 'Configuración incompleta del servicio de archivos en el servidor.',
    };
  }

  // ========================================================================
  // 1. LISTAR CARPETAS DE LA IGLESIA
  // ========================================================================
  if (fieldName === 'listFileFolders') {
    if (!canReadLibrary(actor)) {
      return { ok: false, foldersJson: '[]', message: 'Sin permisos para ver la biblioteca.' };
    }

    const res = await ddb.send(
      new QueryCommand({
        TableName: FILE_FOLDER_TABLE,
        IndexName: 'foldersByChurchPath',
        KeyConditionExpression: 'churchId = :churchId',
        ExpressionAttributeValues: { ':churchId': actor.churchId },
      })
    );

    const folders = ((res.Items ?? []) as FileFolderRecord[]).sort((a, b) =>
      a.path.localeCompare(b.path, 'es')
    );

    return {
      ok: true,
      foldersJson: JSON.stringify(folders),
      message: `${folders.length} carpetas cargadas.`,
    };
  }

  // ========================================================================
  // 2. CREAR CARPETA O SUBCARPETA (SA, ADM, MED)
  // ========================================================================
  if (fieldName === 'createFileFolder') {
    if (!canCreateFolders(actor)) {
      return {
        ok: false,
        message: 'Solo SA, ADM o usuarios con capacidad MED pueden crear carpetas.',
      };
    }

    const name = String(args.name ?? '').trim();
    if (name.length < 2 || name.length > 60) {
      return { ok: false, message: 'El nombre de la carpeta debe tener entre 2 y 60 caracteres.' };
    }

    const slug = slugifySegment(name);
    if (!slug) {
      return { ok: false, message: 'El nombre de carpeta no es válido.' };
    }

    const parent = await resolveFolderForChurch(args.parentFolderId, actor.churchId);
    if (!parent) {
      return { ok: false, message: 'La carpeta padre no existe o pertenece a otra iglesia.' };
    }

    const depth = parent.folderPath === '/' ? 1 : parent.folderPath.split('/').filter(Boolean).length + 1;
    if (depth > 5) {
      return { ok: false, message: 'Se alcanzó la profundidad máxima de 5 niveles de subcarpetas.' };
    }

    const fullPath = parent.folderPath === '/' ? `/${slug}` : `${parent.folderPath}/${slug}`;

    const existingRes = await ddb.send(
      new QueryCommand({
        TableName: FILE_FOLDER_TABLE,
        IndexName: 'foldersByChurchPath',
        KeyConditionExpression: 'churchId = :churchId AND #p = :path',
        ExpressionAttributeNames: { '#p': 'path' },
        ExpressionAttributeValues: {
          ':churchId': actor.churchId,
          ':path': fullPath,
        },
        Limit: 1,
      })
    );
    if ((existingRes.Items?.length ?? 0) > 0) {
      return { ok: false, message: `Ya existe una carpeta en la ruta ${fullPath}.` };
    }

    const now = new Date().toISOString();
    const folderId = randomUUID();
    const item: FileFolderRecord = {
      folderId,
      churchId: actor.churchId,
      name,
      slug,
      parentFolderId: parent.folderId,
      path: fullPath,
      createdByUserId: actor.userId,
      createdByEmail: actor.email,
      createdAt: now,
      updatedAt: now,
    };

    await ddb.send(
      new PutCommand({
        TableName: FILE_FOLDER_TABLE,
        Item: { ...item, __typename: 'FileFolder' },
      })
    );

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'FILE_FOLDER_CREATED',
      targetResource: `FileFolder:${folderId}`,
      outcome: 'SUCCESS',
      ipAddress,
      details: `Carpeta creada: ${fullPath} (${actor.churchId})`,
    });

    return {
      ok: true,
      folderId,
      folderJson: JSON.stringify(item),
      message: `Carpeta «${name}» creada correctamente.`,
    };
  }

  // ========================================================================
  // 3. RENOMBRAR CARPETA (SOLO SA Y ADM — CASCADA EN SUBCARPETAS Y ARCHIVOS)
  // ========================================================================
  if (fieldName === 'renameFileFolder') {
    if (!isCentralAdmin(actor)) {
      return { ok: false, message: 'Solo SA o ADM pueden renombrar carpetas.' };
    }

    const folderId = String(args.folderId ?? '').trim();
    const name = String(args.name ?? '').trim();
    if (!folderId || name.length < 2 || name.length > 60) {
      return { ok: false, message: 'Nombre o identificador de carpeta inválido.' };
    }

    const existingRes = await ddb.send(
      new GetCommand({ TableName: FILE_FOLDER_TABLE, Key: { folderId } })
    );
    const folder = existingRes.Item as FileFolderRecord | undefined;
    if (!folder || folder.churchId !== actor.churchId) {
      return { ok: false, message: 'La carpeta solicitada no existe.' };
    }

    const slug = slugifySegment(name);
    if (!slug) {
      return { ok: false, message: 'El nombre de carpeta no es válido.' };
    }

    const parentPrefix = folder.path.slice(0, folder.path.lastIndexOf('/'));
    const nextPath = parentPrefix ? `${parentPrefix}/${slug}` : `/${slug}`;
    const oldPath = folder.path;

    if (nextPath !== oldPath) {
      const dupRes = await ddb.send(
        new QueryCommand({
          TableName: FILE_FOLDER_TABLE,
          IndexName: 'foldersByChurchPath',
          KeyConditionExpression: 'churchId = :churchId AND #p = :path',
          ExpressionAttributeNames: { '#p': 'path' },
          ExpressionAttributeValues: {
            ':churchId': actor.churchId,
            ':path': nextPath,
          },
          Limit: 1,
        })
      );
      const conflict = dupRes.Items?.[0] as FileFolderRecord | undefined;
      if (conflict && conflict.folderId !== folderId) {
        return { ok: false, message: `Ya existe una carpeta en la ruta ${nextPath}.` };
      }
    }

    const now = new Date().toISOString();
    await ddb.send(
      new UpdateCommand({
        TableName: FILE_FOLDER_TABLE,
        Key: { folderId },
        UpdateExpression: 'SET #n = :name, slug = :slug, #p = :path, updatedAt = :now',
        ExpressionAttributeNames: { '#n': 'name', '#p': 'path' },
        ExpressionAttributeValues: {
          ':name': name,
          ':slug': slug,
          ':path': nextPath,
          ':now': now,
        },
      })
    );

    if (nextPath !== oldPath) {
      const descendantsRes = await ddb.send(
        new QueryCommand({
          TableName: FILE_FOLDER_TABLE,
          IndexName: 'foldersByChurchPath',
          KeyConditionExpression: 'churchId = :churchId AND begins_with(#p, :prefix)',
          ExpressionAttributeNames: { '#p': 'path' },
          ExpressionAttributeValues: {
            ':churchId': actor.churchId,
            ':prefix': `${oldPath}/`,
          },
        })
      );

      for (const child of (descendantsRes.Items ?? []) as FileFolderRecord[]) {
        const updatedChildPath = `${nextPath}${child.path.slice(oldPath.length)}`;
        await ddb.send(
          new UpdateCommand({
            TableName: FILE_FOLDER_TABLE,
            Key: { folderId: child.folderId },
            UpdateExpression: 'SET #p = :path, updatedAt = :now',
            ExpressionAttributeNames: { '#p': 'path' },
            ExpressionAttributeValues: { ':path': updatedChildPath, ':now': now },
          })
        );
      }

      const filesRes = await ddb.send(
        new QueryCommand({
          TableName: STORED_FILE_TABLE,
          IndexName: 'filesByChurchCreatedAt',
          KeyConditionExpression: 'churchId = :churchId',
          ExpressionAttributeValues: { ':churchId': actor.churchId },
        })
      );

      for (const file of (filesRes.Items ?? []) as StoredFileRecord[]) {
        if (file.folderPath === oldPath || file.folderPath.startsWith(`${oldPath}/`)) {
          const updatedFileFolderPath = `${nextPath}${file.folderPath.slice(oldPath.length)}`;
          await ddb.send(
            new UpdateCommand({
              TableName: STORED_FILE_TABLE,
              Key: { fileId: file.fileId },
              UpdateExpression: 'SET folderPath = :fp, updatedAt = :now',
              ExpressionAttributeValues: { ':fp': updatedFileFolderPath, ':now': now },
            })
          );
        }
      }
    }

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'FILE_FOLDER_RENAMED',
      targetResource: `FileFolder:${folderId}`,
      outcome: 'SUCCESS',
      ipAddress,
      details: `${oldPath} -> ${nextPath}`,
    });

    return {
      ok: true,
      folderId,
      message: `Carpeta renombrada a «${name}».`,
    };
  }

  // ========================================================================
  // 4. ELIMINAR CARPETA VACÍA (SOLO SA Y ADM)
  // ========================================================================
  if (fieldName === 'deleteFileFolder') {
    if (!isCentralAdmin(actor)) {
      return { ok: false, message: 'Solo SA o ADM pueden eliminar carpetas.' };
    }

    const folderId = String(args.folderId ?? '').trim();
    const existingRes = await ddb.send(
      new GetCommand({ TableName: FILE_FOLDER_TABLE, Key: { folderId } })
    );
    const folder = existingRes.Item as FileFolderRecord | undefined;
    if (!folder || folder.churchId !== actor.churchId) {
      return { ok: false, message: 'La carpeta solicitada no existe.' };
    }

    const subRes = await ddb.send(
      new QueryCommand({
        TableName: FILE_FOLDER_TABLE,
        IndexName: 'foldersByChurchPath',
        KeyConditionExpression: 'churchId = :churchId AND begins_with(#p, :prefix)',
        ExpressionAttributeNames: { '#p': 'path' },
        ExpressionAttributeValues: {
          ':churchId': actor.churchId,
          ':prefix': `${folder.path}/`,
        },
        Limit: 1,
      })
    );
    if ((subRes.Items?.length ?? 0) > 0) {
      return {
        ok: false,
        message: 'No puedes eliminar esta carpeta porque contiene subcarpetas.',
      };
    }

    const filesRes = await ddb.send(
      new QueryCommand({
        TableName: STORED_FILE_TABLE,
        IndexName: 'filesByFolderCreatedAt',
        KeyConditionExpression: 'folderId = :folderId',
        ExpressionAttributeValues: { ':folderId': folderId },
      })
    );
    const activeFiles = ((filesRes.Items ?? []) as StoredFileRecord[]).filter(
      (f) => f.churchId === actor.churchId && f.status === 'ACTIVE'
    );
    if (activeFiles.length > 0) {
      return {
        ok: false,
        message: `No puedes eliminar esta carpeta porque contiene ${activeFiles.length} archivo(s) activo(s).`,
      };
    }

    await ddb.send(new DeleteCommand({ TableName: FILE_FOLDER_TABLE, Key: { folderId } }));

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'FILE_FOLDER_DELETED',
      targetResource: `FileFolder:${folderId}`,
      outcome: 'SUCCESS',
      ipAddress,
      details: `Carpeta eliminada: ${folder.path}`,
    });

    return { ok: true, folderId, message: 'Carpeta eliminada correctamente.' };
  }

  // ========================================================================
  // 5. INICIAR SUBIDA SEGURA (URL PREFIRMADA PUT A STAGING)
  // ========================================================================
  if (fieldName === 'initFileUpload') {
    if (!canUploadLibrary(actor)) {
      return { ok: false, message: 'No tienes permisos para subir archivos.' };
    }

    const originalName = sanitizeFileName(String(args.originalName ?? ''));
    const displayName = String(args.displayName ?? originalName).trim().slice(0, 140) || originalName;
    const mimeType = String(args.mimeType ?? '').trim().toLowerCase();
    const sizeBytes = Number(args.sizeBytes ?? 0);
    const requestedVisibility: FileVisibility =
      args.visibility === 'PUBLIC_PORTAL' ? 'PUBLIC_PORTAL' : 'PRIVATE';

    const extension = extractExtension(originalName);
    if (!extension) {
      return {
        ok: false,
        message: 'Formato no admitido. Formatos permitidos: SVG, JPG/JPEG, WEBP, PNG, PDF y CSV.',
      };
    }

    const rule = EXTENSION_RULES[extension];
    if (mimeType && !rule.allowedMimes.includes(mimeType)) {
      return {
        ok: false,
        message: `El tipo MIME (${mimeType}) no coincide con la extensión .${extension}.`,
      };
    }

    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > rule.maxBytes) {
      return {
        ok: false,
        message: `El archivo debe pesar más de 0 bytes y como máximo ${Math.round(rule.maxBytes / (1024 * 1024))} MB para .${extension}.`,
      };
    }

    const finalVisibility: FileVisibility =
      rule.category === 'IMAGE' ? requestedVisibility : isCentralAdmin(actor) ? requestedVisibility : 'PRIVATE';

    const folder = await resolveFolderForChurch(args.folderId, actor.churchId);
    if (!folder) {
      return { ok: false, message: 'La carpeta destino no existe o no pertenece a tu iglesia.' };
    }

    const fileId = randomUUID();
    const token = randomUUID().slice(0, 8);
    const stagingKey = buildStagingKey(actor.churchId, fileId, token, extension);
    const finalKey = buildFinalStorageKey({
      visibility: finalVisibility,
      churchId: actor.churchId,
      fileId,
      version: 1,
      extension,
    });
    const now = new Date().toISOString();

    const record: StoredFileRecord = {
      fileId,
      churchId: actor.churchId,
      folderId: folder.folderId,
      folderPath: folder.folderPath,
      storageKey: finalKey,
      stagingKey,
      originalName,
      displayName,
      extension,
      mimeType: rule.canonicalMime,
      category: rule.category,
      sizeBytes,
      visibility: finalVisibility,
      status: 'PENDING_UPLOAD',
      version: 1,
      uploadedByUserId: actor.userId,
      uploadedByEmail: actor.email,
      updatedByUserId: actor.userId,
      uploadedAt: now,
      updatedAt: now,
    };

    await ddb.send(
      new PutCommand({
        TableName: STORED_FILE_TABLE,
        Item: { ...record, __typename: 'StoredFile' },
      })
    );

    const uploadUrl = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET_NAME,
        Key: stagingKey,
        ContentType: rule.canonicalMime,
      }),
      { expiresIn: PRESIGNED_UPLOAD_TTL_SECONDS }
    );

    return {
      ok: true,
      fileId,
      uploadUrl,
      contentType: rule.canonicalMime,
      expiresAt: new Date(Date.now() + PRESIGNED_UPLOAD_TTL_SECONDS * 1000).toISOString(),
      message: 'Canal seguro de carga preparado.',
    };
  }

  // ========================================================================
  // 6. FINALIZAR Y VERIFICAR ARCHIVO SUBIDO (INSPECCIÓN + SANITIZACIÓN)
  // ========================================================================
  if (fieldName === 'finalizeFileUpload') {
    if (!canUploadLibrary(actor)) {
      return { ok: false, message: 'No tienes permisos para finalizar cargas.' };
    }

    const fileId = String(args.fileId ?? '').trim();
    if (!fileId) return { ok: false, message: 'Identificador de archivo requerido.' };

    const res = await ddb.send(
      new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
    );
    const file = res.Item as StoredFileRecord | undefined;

    if (!file || file.churchId !== actor.churchId || file.status !== 'PENDING_UPLOAD' || !file.stagingKey) {
      return { ok: false, message: 'La carga pendiente no existe o ya fue procesada.' };
    }
    if (!isCentralAdmin(actor) && file.uploadedByUserId !== actor.userId) {
      return { ok: false, message: 'Solo quien inició la carga o un administrador puede finalizarla.' };
    }

    const stagingKey = file.stagingKey;
    try {
      const obj = await s3.send(
        new GetObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: stagingKey })
      );
      const byteArray = await obj.Body?.transformToByteArray();
      if (!byteArray || byteArray.length === 0) {
        throw new Error('El archivo subido está vacío o no llegó a S3.');
      }

      const rawBuffer = Buffer.from(byteArray);
      const { cleanBuffer, contentType, contentDisposition } = await sanitizeAndValidateFile(
        rawBuffer,
        file.extension
      );
      const checksumSha256 = createHash('sha256').update(cleanBuffer).digest('hex');

      const cacheControl =
        file.visibility === 'PUBLIC_PORTAL'
          ? 'public, max-age=31536000, immutable'
          : 'private, no-store, max-age=0';

      await s3.send(
        new PutObjectCommand({
          Bucket: STORAGE_BUCKET_NAME,
          Key: file.storageKey,
          Body: cleanBuffer,
          ContentType: contentType,
          ContentDisposition: `${contentDisposition}; filename="${sanitizeContentDispositionFilename(file.originalName)}"`,
          CacheControl: cacheControl,
          Metadata: {
            churchId: actor.churchId,
            fileId: file.fileId,
            visibility: file.visibility,
            sha256: checksumSha256,
            sanitized: 'true',
          },
        })
      );

      const now = new Date().toISOString();
      await ddb.send(
        new UpdateCommand({
          TableName: STORED_FILE_TABLE,
          Key: { fileId: file.fileId },
          UpdateExpression:
            'SET #st = :active, sizeBytes = :size, mimeType = :mime, checksumSha256 = :sha, updatedAt = :now REMOVE stagingKey',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: {
            ':active': 'ACTIVE',
            ':size': cleanBuffer.length,
            ':mime': contentType,
            ':sha': checksumSha256,
            ':now': now,
          },
        })
      );

      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'FILE_UPLOADED',
        targetResource: `StoredFile:${file.fileId}`,
        outcome: 'SUCCESS',
        ipAddress,
        details: `${file.displayName} (.${file.extension}, ${cleanBuffer.length} bytes, ${file.visibility}, carpeta ${file.folderPath})`,
      });

      const updatedFile: StoredFileRecord = {
        ...file,
        stagingKey: null,
        status: 'ACTIVE',
        sizeBytes: cleanBuffer.length,
        mimeType: contentType,
        checksumSha256,
        updatedAt: now,
      };

      return {
        ok: true,
        fileId: file.fileId,
        fileJson: JSON.stringify(updatedFile),
        message: 'Archivo validado, sanitizado y guardado en la biblioteca.',
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Error de validación de archivo.';
      await ddb.send(new DeleteCommand({ TableName: STORED_FILE_TABLE, Key: { fileId: file.fileId } }));

      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'FILE_UPLOAD_REJECTED',
        targetResource: `StoredFile:${file.fileId}`,
        outcome: 'BLOCKED',
        ipAddress,
        details: `Rechazado (${file.originalName}): ${reason}`,
      });

      return { ok: false, message: reason };
    } finally {
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: stagingKey }));
      } catch {
        // Ignorar si ya fue eliminado
      }
    }
  }

  // ========================================================================
  // 7. REEMPLAZAR ARCHIVO ORIGINAL (SOLO SA Y ADM — CONSERVA fileId Y ASOCIACIONES)
  // ========================================================================
  if (fieldName === 'initFileReplace') {
    if (!isCentralAdmin(actor)) {
      return { ok: false, message: 'Solo SA o ADM pueden reemplazar archivos originales.' };
    }

    const fileId = String(args.fileId ?? '').trim();
    const originalName = sanitizeFileName(String(args.originalName ?? ''));
    const mimeType = String(args.mimeType ?? '').trim().toLowerCase();
    const sizeBytes = Number(args.sizeBytes ?? 0);

    const existingRes = await ddb.send(
      new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
    );
    const file = existingRes.Item as StoredFileRecord | undefined;
    if (!file || file.churchId !== actor.churchId || file.status !== 'ACTIVE') {
      return { ok: false, message: 'El archivo a reemplazar no existe o no está activo.' };
    }

    const extension = extractExtension(originalName);
    if (!extension) {
      return {
        ok: false,
        message: 'Formato no admitido. Formatos permitidos: SVG, JPG/JPEG, WEBP, PNG, PDF y CSV.',
      };
    }

    const rule = EXTENSION_RULES[extension];
    if (rule.category !== file.category) {
      return {
        ok: false,
        message: `Para preservar compatibilidad con los módulos asociados, reemplaza un archivo de categoría ${file.category} por otro ${file.category}.`,
      };
    }
    if (mimeType && !rule.allowedMimes.includes(mimeType)) {
      return { ok: false, message: `El tipo MIME (${mimeType}) no coincide con .${extension}.` };
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > rule.maxBytes) {
      return {
        ok: false,
        message: `El archivo de reemplazo supera el límite de ${Math.round(rule.maxBytes / (1024 * 1024))} MB.`,
      };
    }

    const token = randomUUID().slice(0, 8);
    const stagingKey = buildStagingKey(actor.churchId, fileId, `rep-${token}`, extension);

    await ddb.send(
      new UpdateCommand({
        TableName: STORED_FILE_TABLE,
        Key: { fileId },
        UpdateExpression: 'SET stagingKey = :sk, updatedAt = :now',
        ExpressionAttributeValues: {
          ':sk': stagingKey,
          ':now': new Date().toISOString(),
        },
      })
    );

    const uploadUrl = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET_NAME,
        Key: stagingKey,
        ContentType: rule.canonicalMime,
      }),
      { expiresIn: PRESIGNED_UPLOAD_TTL_SECONDS }
    );

    return {
      ok: true,
      fileId,
      uploadUrl,
      contentType: rule.canonicalMime,
      expiresAt: new Date(Date.now() + PRESIGNED_UPLOAD_TTL_SECONDS * 1000).toISOString(),
      message: 'Canal de reemplazo listo.',
    };
  }

  if (fieldName === 'finalizeFileReplace') {
    if (!isCentralAdmin(actor)) {
      return { ok: false, message: 'Solo SA o ADM pueden finalizar el reemplazo de archivos.' };
    }

    const fileId = String(args.fileId ?? '').trim();
    const originalName = sanitizeFileName(String(args.originalName ?? ''));
    const extension = extractExtension(originalName);

    const existingRes = await ddb.send(
      new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
    );
    const file = existingRes.Item as StoredFileRecord | undefined;
    if (!file || file.churchId !== actor.churchId || file.status !== 'ACTIVE' || !file.stagingKey || !extension) {
      return { ok: false, message: 'No hay un reemplazo pendiente válido para este archivo.' };
    }

    const stagingKey = file.stagingKey;
    const oldStorageKey = file.storageKey;
    try {
      const obj = await s3.send(
        new GetObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: stagingKey })
      );
      const byteArray = await obj.Body?.transformToByteArray();
      if (!byteArray || byteArray.length === 0) {
        throw new Error('No se recibió contenido del archivo de reemplazo.');
      }

      const { cleanBuffer, contentType, contentDisposition } = await sanitizeAndValidateFile(
        Buffer.from(byteArray),
        extension
      );
      const checksumSha256 = createHash('sha256').update(cleanBuffer).digest('hex');
      const nextVersion = (file.version ?? 1) + 1;
      const nextStorageKey = buildFinalStorageKey({
        visibility: file.visibility,
        churchId: actor.churchId,
        fileId: file.fileId,
        version: nextVersion,
        extension,
      });

      const cacheControl =
        file.visibility === 'PUBLIC_PORTAL'
          ? 'public, max-age=31536000, immutable'
          : 'private, no-store, max-age=0';

      await s3.send(
        new PutObjectCommand({
          Bucket: STORAGE_BUCKET_NAME,
          Key: nextStorageKey,
          Body: cleanBuffer,
          ContentType: contentType,
          ContentDisposition: `${contentDisposition}; filename="${sanitizeContentDispositionFilename(originalName)}"`,
          CacheControl: cacheControl,
          Metadata: {
            churchId: actor.churchId,
            fileId: file.fileId,
            visibility: file.visibility,
            version: String(nextVersion),
            sha256: checksumSha256,
            sanitized: 'true',
          },
        })
      );

      const now = new Date().toISOString();
      await ddb.send(
        new UpdateCommand({
          TableName: STORED_FILE_TABLE,
          Key: { fileId: file.fileId },
          UpdateExpression:
            'SET storageKey = :sk, originalName = :on, extension = :ext, mimeType = :mime, sizeBytes = :size, checksumSha256 = :sha, version = :ver, updatedByUserId = :uid, updatedAt = :now REMOVE stagingKey',
          ExpressionAttributeValues: {
            ':sk': nextStorageKey,
            ':on': originalName,
            ':ext': extension,
            ':mime': contentType,
            ':size': cleanBuffer.length,
            ':sha': checksumSha256,
            ':ver': nextVersion,
            ':uid': actor.userId,
            ':now': now,
          },
        })
      );

      if (oldStorageKey && oldStorageKey !== nextStorageKey) {
        try {
          await s3.send(new DeleteObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: oldStorageKey }));
        } catch {
          // No bloquea el reemplazo
        }
      }

      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'FILE_REPLACED',
        targetResource: `StoredFile:${file.fileId}`,
        outcome: 'SUCCESS',
        ipAddress,
        details: `Reemplazado ${file.displayName}: v${file.version} -> v${nextVersion} (.${extension}, ${cleanBuffer.length} bytes)`,
      });

      const updated: StoredFileRecord = {
        ...file,
        stagingKey: null,
        storageKey: nextStorageKey,
        originalName,
        extension,
        mimeType: contentType,
        sizeBytes: cleanBuffer.length,
        checksumSha256,
        version: nextVersion,
        updatedByUserId: actor.userId,
        updatedAt: now,
      };

      return {
        ok: true,
        fileId: file.fileId,
        fileJson: JSON.stringify(updated),
        message: `Archivo reemplazado correctamente (versión ${nextVersion}). Todas las asociaciones permanecen activas.`,
      };
    } catch (err) {
      await ddb.send(
        new UpdateCommand({
          TableName: STORED_FILE_TABLE,
          Key: { fileId: file.fileId },
          UpdateExpression: 'REMOVE stagingKey SET updatedAt = :now',
          ExpressionAttributeValues: { ':now': new Date().toISOString() },
        })
      );
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Error al validar el archivo de reemplazo.',
      };
    } finally {
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: stagingKey }));
      } catch {
        // Ignorar
      }
    }
  }

  // ========================================================================
  // 8. EDITAR METADATOS / MOVER CARPETA / CAMBIAR VISIBILIDAD (SOLO SA Y ADM)
  // ========================================================================
  if (fieldName === 'updateFileMetadata') {
    if (!isCentralAdmin(actor)) {
      return { ok: false, message: 'Solo SA o ADM pueden editar metadatos o visibilidad de archivos.' };
    }

    const fileId = String(args.fileId ?? '').trim();
    const existingRes = await ddb.send(
      new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
    );
    const file = existingRes.Item as StoredFileRecord | undefined;
    if (!file || file.churchId !== actor.churchId || file.status !== 'ACTIVE') {
      return { ok: false, message: 'El archivo solicitado no existe.' };
    }

    const nextDisplayName =
      typeof args.displayName === 'string' && args.displayName.trim().length >= 2
        ? args.displayName.trim().slice(0, 140)
        : file.displayName;

    let nextFolderId = file.folderId;
    let nextFolderPath = file.folderPath;
    if (args.folderId !== undefined) {
      const folder = await resolveFolderForChurch(args.folderId, actor.churchId);
      if (!folder) {
        return { ok: false, message: 'La carpeta destino no existe.' };
      }
      nextFolderId = folder.folderId;
      nextFolderPath = folder.folderPath;
    }

    const nextVisibility: FileVisibility =
      args.visibility === 'PUBLIC_PORTAL' || args.visibility === 'PRIVATE'
        ? args.visibility
        : file.visibility;

    let nextStorageKey = file.storageKey;
    if (nextVisibility !== file.visibility) {
      nextStorageKey = buildFinalStorageKey({
        visibility: nextVisibility,
        churchId: actor.churchId,
        fileId: file.fileId,
        version: file.version ?? 1,
        extension: file.extension,
      });

      const cacheControl =
        nextVisibility === 'PUBLIC_PORTAL'
          ? 'public, max-age=31536000, immutable'
          : 'private, no-store, max-age=0';

      const safeName = sanitizeContentDispositionFilename(file.originalName);
      const contentDisposition =
        file.category === 'CSV'
          ? `attachment; filename="${safeName}"`
          : `inline; filename="${safeName}"`;

      await s3.send(
        new CopyObjectCommand({
          Bucket: STORAGE_BUCKET_NAME,
          CopySource: encodeS3CopySource(STORAGE_BUCKET_NAME, file.storageKey),
          Key: nextStorageKey,
          MetadataDirective: 'REPLACE',
          ContentType: file.mimeType,
          ContentDisposition: contentDisposition,
          CacheControl: cacheControl,
          Metadata: {
            churchId: actor.churchId,
            fileId: file.fileId,
            visibility: nextVisibility,
            sanitized: 'true',
          },
        })
      );

      await s3.send(
        new DeleteObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: file.storageKey })
      );
    }

    const now = new Date().toISOString();
    await ddb.send(
      new UpdateCommand({
        TableName: STORED_FILE_TABLE,
        Key: { fileId },
        UpdateExpression:
          'SET displayName = :dn, folderId = :fid, folderPath = :fp, visibility = :vis, storageKey = :sk, updatedByUserId = :uid, updatedAt = :now',
        ExpressionAttributeValues: {
          ':dn': nextDisplayName,
          ':fid': nextFolderId,
          ':fp': nextFolderPath,
          ':vis': nextVisibility,
          ':sk': nextStorageKey,
          ':uid': actor.userId,
          ':now': now,
        },
      })
    );

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'FILE_METADATA_UPDATED',
      targetResource: `StoredFile:${fileId}`,
      outcome: 'SUCCESS',
      ipAddress,
      details: `Nombre="${nextDisplayName}" · Carpeta=${nextFolderPath} · Visibilidad=${nextVisibility}`,
    });

    return {
      ok: true,
      fileId,
      fileJson: JSON.stringify({
        ...file,
        displayName: nextDisplayName,
        folderId: nextFolderId,
        folderPath: nextFolderPath,
        visibility: nextVisibility,
        storageKey: nextStorageKey,
        updatedByUserId: actor.userId,
        updatedAt: now,
      }),
      message: 'Metadatos del archivo actualizados.',
    };
  }

  // ========================================================================
  // 9. ELIMINAR ARCHIVO (SOLO SA Y ADM — BLOQUEADO SI ESTÁ EN USO)
  // ========================================================================
  if (fieldName === 'deleteStoredFile') {
    if (!isCentralAdmin(actor)) {
      return {
        ok: false,
        message: 'Solo SA o ADM pueden eliminar archivos originales desde el Administrador de Archivos.',
      };
    }

    const fileId = String(args.fileId ?? '').trim();
    const existingRes = await ddb.send(
      new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
    );
    const file = existingRes.Item as StoredFileRecord | undefined;
    if (!file || file.churchId !== actor.churchId) {
      return { ok: false, message: 'El archivo solicitado no existe.' };
    }

    const activeRefs = await listReferencesByFileId(fileId, actor.churchId);
    if (activeRefs.length > 0) {
      const refSummary = activeRefs
        .slice(0, 5)
        .map((r) => `${r.module} (${r.entityLabel || r.entityId})`)
        .join(', ');

      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'FILE_DELETE_BLOCKED_IN_USE',
        targetResource: `StoredFile:${fileId}`,
        outcome: 'BLOCKED',
        ipAddress,
        details: `Bloqueado por ${activeRefs.length} asociación(es): ${refSummary}`,
      });

      return {
        ok: false,
        fileId,
        referencesJson: JSON.stringify(activeRefs),
        message: `No se puede eliminar «${file.displayName}» porque está siendo utilizado en ${activeRefs.length} módulo(s): ${refSummary}. Desvincúlalo primero en dichos formularios.`,
      };
    }

    try {
      await s3.send(new DeleteObjectCommand({ Bucket: STORAGE_BUCKET_NAME, Key: file.storageKey }));
    } catch (s3Err) {
      console.warn('[FILE_DELETE_S3_WARNING]', s3Err);
    }

    await ddb.send(new DeleteCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } }));

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'FILE_DELETED',
      targetResource: `StoredFile:${fileId}`,
      outcome: 'SUCCESS',
      ipAddress,
      details: `Eliminado permanentemente: ${file.displayName} (${file.storageKey})`,
    });

    return {
      ok: true,
      fileId,
      message: `Archivo «${file.displayName}» eliminado de S3 y de la biblioteca.`,
    };
  }

  // ========================================================================
  // 10. LISTAR ARCHIVOS CON FILTROS, PAGINACIÓN Y CONTEO DE ASOCIACIONES
  // ========================================================================
  if (fieldName === 'listStoredFiles') {
    if (!canReadLibrary(actor)) {
      return { ok: false, itemsJson: '[]', message: 'Sin permisos para consultar archivos.' };
    }

    const folderFilter = typeof args.folderId === 'string' ? args.folderId.trim() : '';
    const categoryFilter = typeof args.category === 'string' ? args.category.trim().toUpperCase() : '';
    const extensionFilter = typeof args.extension === 'string' ? args.extension.trim().toLowerCase() : '';
    const visibilityFilter = typeof args.visibility === 'string' ? args.visibility.trim().toUpperCase() : '';
    const usageFilter = typeof args.usageFilter === 'string' ? args.usageFilter.trim().toUpperCase() : '';
    const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
    const limit = Math.min(Math.max(Number(args.limit ?? 24), 1), 100);
    const startKey = decodeCursor(args.nextToken);

    const queryParams =
      folderFilter && folderFilter !== 'ALL'
        ? {
            TableName: STORED_FILE_TABLE,
            IndexName: 'filesByFolderCreatedAt',
            KeyConditionExpression: 'folderId = :folderId',
            ExpressionAttributeValues: { ':folderId': folderFilter },
            ScanIndexForward: false,
            Limit: 120,
            ExclusiveStartKey: startKey,
          }
        : {
            TableName: STORED_FILE_TABLE,
            IndexName: 'filesByChurchCreatedAt',
            KeyConditionExpression: 'churchId = :churchId',
            ExpressionAttributeValues: { ':churchId': actor.churchId },
            ScanIndexForward: false,
            Limit: 120,
            ExclusiveStartKey: startKey,
          };

    const [filesRes, allRefs] = await Promise.all([
      ddb.send(new QueryCommand(queryParams)),
      listAllChurchReferences(actor.churchId),
    ]);

    const refsByFile = new Map<string, FileReferenceRecord[]>();
    for (const ref of allRefs) {
      const current = refsByFile.get(ref.fileId) ?? [];
      current.push(ref);
      refsByFile.set(ref.fileId, current);
    }

    const filtered = ((filesRes.Items ?? []) as StoredFileRecord[])
      .filter((f) => f.churchId === actor.churchId && f.status === 'ACTIVE')
      .filter((f) => (!categoryFilter || categoryFilter === 'ALL' ? true : f.category === categoryFilter))
      .filter((f) => (!extensionFilter || extensionFilter === 'ALL' ? true : f.extension === extensionFilter))
      .filter((f) => (!visibilityFilter || visibilityFilter === 'ALL' ? true : f.visibility === visibilityFilter))
      .filter((f) => {
        if (!search) return true;
        return (
          f.displayName.toLowerCase().includes(search) ||
          f.originalName.toLowerCase().includes(search) ||
          f.folderPath.toLowerCase().includes(search) ||
          f.extension.toLowerCase().includes(search)
        );
      })
      .map((f) => {
        const references = refsByFile.get(f.fileId) ?? [];
        return {
          ...f,
          referenceCount: references.length,
          references,
        };
      })
      .filter((f) => {
        if (usageFilter === 'IN_USE') return f.referenceCount > 0;
        if (usageFilter === 'UNUSED') return f.referenceCount === 0;
        return true;
      })
      .slice(0, limit);

    return {
      ok: true,
      itemsJson: JSON.stringify(filtered),
      nextToken: encodeCursor(filesRes.LastEvaluatedKey as Record<string, unknown> | undefined),
      totalReturned: filtered.length,
      message: `${filtered.length} archivo(s) listados.`,
    };
  }

  // ========================================================================
  // 11. GENERAR URL FIRMADA TEMPORAL (VISTA PREVIA O DESCARGA)
  // ========================================================================
  if (fieldName === 'getFileAccessUrl') {
    if (!canReadLibrary(actor)) {
      return { ok: false, message: 'No tienes permisos para acceder a este archivo.' };
    }

    const fileId = String(args.fileId ?? '').trim();
    const disposition = args.disposition === 'DOWNLOAD' ? 'DOWNLOAD' : 'PREVIEW';

    const res = await ddb.send(
      new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
    );
    const file = res.Item as StoredFileRecord | undefined;
    if (!file || file.churchId !== actor.churchId || file.status !== 'ACTIVE') {
      return { ok: false, message: 'Archivo no encontrado o inaccesible para tu iglesia.' };
    }

    const safeName = sanitizeContentDispositionFilename(file.originalName);
    const responseDisposition =
      disposition === 'DOWNLOAD' || file.category === 'CSV'
        ? `attachment; filename="${safeName}"`
        : `inline; filename="${safeName}"`;

    const signedUrl = await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET_NAME,
        Key: file.storageKey,
        ResponseContentType: file.mimeType,
        ResponseContentDisposition: responseDisposition,
      }),
      { expiresIn: PRESIGNED_ACCESS_TTL_SECONDS }
    );

    if (disposition === 'DOWNLOAD' && file.visibility === 'PRIVATE') {
      await writeAuditLog({
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.baseRole,
        action: 'FILE_PRIVATE_ACCESS_GRANTED',
        targetResource: `StoredFile:${fileId}`,
        outcome: 'SUCCESS',
        ipAddress,
        details: `Descarga firmada de documento privado: ${file.displayName}`,
      });
    }

    return {
      ok: true,
      fileId: file.fileId,
      url: signedUrl,
      storageKey: file.storageKey,
      mimeType: file.mimeType,
      displayName: file.displayName,
      version: file.version,
      expiresAt: new Date(Date.now() + PRESIGNED_ACCESS_TTL_SECONDS * 1000).toISOString(),
      message: 'URL firmada generada.',
    };
  }

  // ========================================================================
  // 12. SINCRONIZAR ASOCIACIONES DE ARCHIVO CON MÓDULOS DEL CMS
  // ========================================================================
  if (fieldName === 'syncEntityFileReference') {
    if (!canSyncReferences(actor)) {
      return { ok: false, message: 'No tienes permisos para asociar o desvincular archivos.' };
    }

    const moduleName = String(args.module ?? '').trim().toUpperCase();
    const entityType = String(args.entityType ?? '').trim().slice(0, 60);
    const entityId = String(args.entityId ?? '').trim().slice(0, 120);
    const field = String(args.fieldName ?? '').trim().slice(0, 60);
    const entityLabel = String(args.entityLabel ?? entityId).trim().slice(0, 140);
    const fileId = args.fileId ? String(args.fileId).trim() : '';

    if (!VALID_MODULES.has(moduleName) || !entityType || !entityId || !field) {
      return { ok: false, message: 'Datos de asociación de entidad inválidos.' };
    }

    const entityKey = `${actor.churchId}#${moduleName}#${entityType}#${entityId}`;

    const existingRes = await ddb.send(
      new QueryCommand({
        TableName: FILE_REFERENCE_TABLE,
        IndexName: 'referencesByEntityKey',
        KeyConditionExpression: 'entityKey = :ek AND fieldName = :fn',
        ExpressionAttributeValues: { ':ek': entityKey, ':fn': field },
      })
    );
    const previousRefs = (existingRes.Items ?? []) as FileReferenceRecord[];

    if (fileId) {
      const fileRes = await ddb.send(
        new GetCommand({ TableName: STORED_FILE_TABLE, Key: { fileId } })
      );
      const file = fileRes.Item as StoredFileRecord | undefined;
      if (!file || file.churchId !== actor.churchId || file.status !== 'ACTIVE') {
        return { ok: false, message: 'El archivo seleccionado no existe o no está activo.' };
      }
      if (PUBLIC_PORTAL_MODULES.has(moduleName) && file.visibility !== 'PUBLIC_PORTAL') {
        return {
          ok: false,
          message:
            'Este archivo tiene visibilidad PRIVADA. Cámbialo a «Portal Público» antes de asociarlo a una sección pública.',
        };
      }
    }

    for (const prev of previousRefs) {
      await ddb.send(
        new DeleteCommand({
          TableName: FILE_REFERENCE_TABLE,
          Key: { referenceId: prev.referenceId },
        })
      );
    }

    if (fileId) {
      const now = new Date().toISOString();
      const referenceId = randomUUID();
      const newRef: FileReferenceRecord = {
        referenceId,
        churchId: actor.churchId,
        fileId,
        entityKey,
        module: moduleName,
        entityType,
        entityId,
        fieldName: field,
        entityLabel,
        createdByUserId: actor.userId,
        linkedAt: now,
      };
      await ddb.send(
        new PutCommand({
          TableName: FILE_REFERENCE_TABLE,
          Item: { ...newRef, __typename: 'FileReference' },
        })
      );
    }

    await writeAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.baseRole,
      action: 'FILE_REFERENCE_SYNCED',
      targetResource: fileId ? `StoredFile:${fileId}` : `${moduleName}:${entityId}`,
      outcome: 'SUCCESS',
      ipAddress,
      details: fileId
        ? `Asociado a ${moduleName} (${entityLabel} · campo ${field})`
        : `Referencia desvinculada en ${moduleName} (${entityLabel} · campo ${field}); archivo original intacto.`,
    });

    return {
      ok: true,
      fileId: fileId || null,
      message: fileId
        ? 'Referencia de archivo asociada correctamente.'
        : 'Referencia desvinculada del registro. El archivo original permanece intacto en la biblioteca.',
    };
  }

  return {
    ok: false,
    message: `Operación de Administrador de Archivos no soportada: ${fieldName}`,
  };
};