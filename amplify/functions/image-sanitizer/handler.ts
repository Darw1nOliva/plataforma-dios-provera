import type { S3Handler } from 'aws-lambda';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';

const s3 = new S3Client({});
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB máximo estricto

function hasValidImageMagicBytes(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';

  return isJpeg || isPng || isWebp;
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

      if (!hasValidImageMagicBytes(inputBuffer)) {
        throw new Error('Firma binaria inválida. Solo se permiten JPEG, PNG o WebP auténticos.');
      }

      const sanitizedWebp = await sharp(inputBuffer, {
        limitInputPixels: 25_000_000,
        failOn: 'error',
      })
        .rotate()
        .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 84 })
        .toBuffer();

      const cleanBaseName = rawKey
        .replace(/^quarantine\//, '')
        .replace(/\.[^/.]+$/, '')
        .replace(/[^a-zA-Z0-9/_-]/g, '');

      const cleanKey = `media-clean/${cleanBaseName}.webp`;

      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: cleanKey,
          Body: sanitizedWebp,
          ContentType: 'image/webp',
          CacheControl: 'public, max-age=31536000, immutable',
          Metadata: {
            sanitized: 'true',
            sanitizedAt: new Date().toISOString(),
          },
        })
      );

      console.info(`[IMAGE_SANITIZED] ${rawKey} -> ${cleanKey}`);
    } catch (error) {
      console.error(`[IMAGE_REJECTED_SECURITY] Archivo bloqueado: ${rawKey}`, error);
    } finally {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: rawKey }));
    }
  }
};
