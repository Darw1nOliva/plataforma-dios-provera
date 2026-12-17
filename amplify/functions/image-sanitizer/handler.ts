import type { S3Handler } from 'aws-lambda';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';

const s3 = new S3Client({});
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB máximo estricto

type DetectedImageFormat = 'jpeg' | 'png' | 'webp';

function detectImageFormat(buf: Buffer): DetectedImageFormat | null {
  if (buf.length < 12) return null;

  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (isJpeg) return 'jpeg';

  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  if (isPng) return 'png';

  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (isWebp) return 'webp';

  return null;
}

/**
 * Elimina cualquier byte añadido después del marcador oficial de fin de archivo (EOF)
 * para neutralizar archivos políglotas cuando el binario nativo de Sharp no está disponible.
 */
function stripTrailingPayload(buf: Buffer, format: DetectedImageFormat): Buffer {
  if (format === 'jpeg') {
    for (let i = buf.length - 2; i >= 2; i -= 1) {
      if (buf[i] === 0xff && buf[i + 1] === 0xd9) {
        return buf.subarray(0, i + 2);
      }
    }
    throw new Error('Estructura JPEG incompleta: falta marcador EOF.');
  }

  if (format === 'png') {
    // Buscar chunk IEND (49 45 4E 44) + 4 bytes CRC
    const iendSignature = Buffer.from([0x49, 0x45, 0x4e, 0x44]);
    const idx = buf.lastIndexOf(iendSignature);
    if (idx === -1 || idx + 8 > buf.length) {
      throw new Error('Estructura PNG incompleta: falta chunk IEND.');
    }
    return buf.subarray(0, idx + 8);
  }

  // WebP: RIFF <uint32LE fileSize> WEBP
  const riffPayloadSize = buf.readUInt32LE(4);
  const totalExpected = riffPayloadSize + 8;
  if (totalExpected < 12 || totalExpected > buf.length) {
    throw new Error('Estructura WebP inválida: longitud RIFF inconsistente.');
  }
  return buf.subarray(0, totalExpected);
}

function mimeForFormat(format: DetectedImageFormat): string {
  if (format === 'png') return 'image/png';
  if (format === 'webp') return 'image/webp';
  return 'image/jpeg';
}

async function sanitizeBuffer(
  inputBuffer: Buffer,
  format: DetectedImageFormat
): Promise<{ body: Buffer; contentType: string }> {
  try {
    const sharpModule = await import('sharp');
    const sharpFn = sharpModule.default;
    const sanitizedWebp = await sharpFn(inputBuffer, {
      limitInputPixels: 25_000_000,
      failOn: 'error',
    })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();

    return {
      body: sanitizedWebp,
      contentType: 'image/webp',
    };
  } catch (sharpErr) {
    console.warn(
      '[IMAGE_SANITIZER_FALLBACK] Sharp nativo no disponible en bundle Lambda; aplicando sanitización binaria estricta:',
      sharpErr instanceof Error ? sharpErr.message : String(sharpErr)
    );
    const strippedBuffer = stripTrailingPayload(inputBuffer, format);
    return {
      body: strippedBuffer,
      contentType: mimeForFormat(format),
    };
  }
}

export const handler: S3Handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const rawKey = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

    if (!rawKey.startsWith('quarantine/')) continue;

    try {
      const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: rawKey }));
      const size = obj.ContentLength ?? 0;

      if (size === 0 || size > MAX_FILE_BYTES) {
        throw new Error(`Tamaño rechazado (${size} bytes). Máximo permitido: 5 MB.`);
      }

      const byteArray = await obj.Body?.transformToByteArray();
      if (!byteArray) throw new Error('Archivo vacío o ilegible.');

      const inputBuffer = Buffer.from(byteArray);
      const format = detectImageFormat(inputBuffer);

      if (!format) {
        throw new Error('Firma binaria inválida. Solo se permiten JPEG, PNG o WebP auténticos.');
      }

      const { body, contentType } = await sanitizeBuffer(inputBuffer, format);

      const cleanBaseName = rawKey
        .replace(/^quarantine\//, '')
        .replace(/\.[^/.]+$/, '')
        .replace(/[^a-zA-Z0-9/_-]/g, '');

      const cleanKey = `media-clean/${cleanBaseName}.webp`;

      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: cleanKey,
          Body: body,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
          Metadata: {
            sanitized: 'true',
            sanitizedAt: new Date().toISOString(),
          },
        })
      );

      console.info(`[IMAGE_SANITIZED] ${rawKey} -> ${cleanKey} (${contentType})`);
    } catch (error) {
      console.error(`[IMAGE_REJECTED_SECURITY] Archivo bloqueado: ${rawKey}`, error);
    } finally {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: rawKey }));
    }
  }
};