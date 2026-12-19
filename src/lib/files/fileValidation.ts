
import type { AllowedFileExtension, FileCategory } from './types';

export interface FileExtensionRule {
  extension: AllowedFileExtension;
  category: FileCategory;
  label: string;
  allowedMimes: string[];
  canonicalMime: string;
  maxBytes: number;
}

export const MAX_BYTES_IMAGE = 5 * 1024 * 1024; // 5 MB
export const MAX_BYTES_SVG = 1 * 1024 * 1024; // 1 MB
export const MAX_BYTES_PDF = 15 * 1024 * 1024; // 15 MB
export const MAX_BYTES_CSV = 10 * 1024 * 1024; // 10 MB

export const FILE_EXTENSION_RULES: Record<AllowedFileExtension, FileExtensionRule> = {
  svg: {
    extension: 'svg',
    category: 'IMAGE',
    label: 'SVG',
    allowedMimes: ['image/svg+xml', 'text/xml', 'application/xml'],
    canonicalMime: 'image/svg+xml',
    maxBytes: MAX_BYTES_SVG,
  },
  jpg: {
    extension: 'jpg',
    category: 'IMAGE',
    label: 'JPG',
    allowedMimes: ['image/jpeg', 'image/jpg'],
    canonicalMime: 'image/jpeg',
    maxBytes: MAX_BYTES_IMAGE,
  },
  jpeg: {
    extension: 'jpeg',
    category: 'IMAGE',
    label: 'JPEG',
    allowedMimes: ['image/jpeg', 'image/jpg'],
    canonicalMime: 'image/jpeg',
    maxBytes: MAX_BYTES_IMAGE,
  },
  webp: {
    extension: 'webp',
    category: 'IMAGE',
    label: 'WEBP',
    allowedMimes: ['image/webp'],
    canonicalMime: 'image/webp',
    maxBytes: MAX_BYTES_IMAGE,
  },
  png: {
    extension: 'png',
    category: 'IMAGE',
    label: 'PNG',
    allowedMimes: ['image/png'],
    canonicalMime: 'image/png',
    maxBytes: MAX_BYTES_IMAGE,
  },
  pdf: {
    extension: 'pdf',
    category: 'PDF',
    label: 'PDF',
    allowedMimes: ['application/pdf'],
    canonicalMime: 'application/pdf',
    maxBytes: MAX_BYTES_PDF,
  },
  csv: {
    extension: 'csv',
    category: 'CSV',
    label: 'CSV',
    allowedMimes: ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain'],
    canonicalMime: 'text/csv',
    maxBytes: MAX_BYTES_CSV,
  },
};

export const ALLOWED_FILE_EXTENSIONS = Object.keys(FILE_EXTENSION_RULES) as AllowedFileExtension[];

export const FILE_INPUT_ACCEPT_ALL =
  '.svg,.jpg,.jpeg,.webp,.png,.pdf,.csv,image/svg+xml,image/jpeg,image/webp,image/png,application/pdf,text/csv';

export const FILE_INPUT_ACCEPT_IMAGES =
  '.svg,.jpg,.jpeg,.webp,.png,image/svg+xml,image/jpeg,image/webp,image/png';

export const FILE_INPUT_ACCEPT_DOCUMENTS = '.pdf,.csv,application/pdf,text/csv';

export function getAcceptStringForCategories(categories?: FileCategory[]): string {
  if (!categories || categories.length === 0) return FILE_INPUT_ACCEPT_ALL;
  const parts: string[] = [];
  if (categories.includes('IMAGE')) parts.push(FILE_INPUT_ACCEPT_IMAGES);
  if (categories.includes('PDF')) parts.push('.pdf,application/pdf');
  if (categories.includes('CSV')) parts.push('.csv,text/csv');
  return parts.join(',') || FILE_INPUT_ACCEPT_ALL;
}

export function sanitizeFileName(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() ?? 'archivo';
  return base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim().slice(0, 140) || 'archivo';
}

export function extractAllowedExtension(fileName: string): AllowedFileExtension | null {
  const clean = sanitizeFileName(fileName);
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx === -1 || dotIdx === clean.length - 1) return null;
  const ext = clean.slice(dotIdx + 1).toLowerCase();
  if (ext in FILE_EXTENSION_RULES) {
    return ext as AllowedFileExtension;
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type FileValidationOutcome =
  | {
      ok: true;
      extension: AllowedFileExtension;
      category: FileCategory;
      canonicalMime: string;
      sanitizedName: string;
    }
  | {
      ok: false;
      message: string;
    };

export function validateFileForUpload(
  file: File,
  options?: {
    allowedCategories?: FileCategory[];
    expectedCategory?: FileCategory;
  }
): FileValidationOutcome {
  if (!file) {
    return { ok: false, message: 'No se seleccionó ningún archivo.' };
  }

  const sanitizedName = sanitizeFileName(file.name);
  const extension = extractAllowedExtension(sanitizedName);
  if (!extension) {
    return {
      ok: false,
      message: `Formato no permitido en «${sanitizedName}». Usa SVG, JPG/JPEG, WEBP, PNG, PDF o CSV.`,
    };
  }

  const rule = FILE_EXTENSION_RULES[extension];

  if (options?.expectedCategory && rule.category !== options.expectedCategory) {
    return {
      ok: false,
      message: `El archivo de reemplazo debe pertenecer a la categoría ${options.expectedCategory} para mantener compatibilidad con los módulos asociados.`,
    };
  }

  if (
    options?.allowedCategories &&
    options.allowedCategories.length > 0 &&
    !options.allowedCategories.includes(rule.category)
  ) {
    return {
      ok: false,
      message: `Este campo solo admite archivos de tipo: ${options.allowedCategories.join(', ')}.`,
    };
  }

  if (file.size <= 0) {
    return { ok: false, message: `El archivo «${sanitizedName}» está vacío (0 bytes).` };
  }

  if (file.size > rule.maxBytes) {
    return {
      ok: false,
      message: `«${sanitizedName}» supera el límite permitido de ${formatFileSize(rule.maxBytes)} para archivos .${extension.toUpperCase()}.`,
    };
  }

  const browserMime = (file.type || '').trim().toLowerCase();
  if (browserMime && !rule.allowedMimes.includes(browserMime)) {
    return {
      ok: false,
      message: `El tipo MIME declarado (${browserMime}) no coincide con la extensión .${extension}.`,
    };
  }

  return {
    ok: true,
    extension,
    category: rule.category,
    canonicalMime: rule.canonicalMime,
    sanitizedName,
  };
}

/**
 * Validación endurecida anti-SSRF para URLs externas heredadas (https://).
 * Bloquea credenciales embebidas, localhost, IPs privadas RFC1918, metadata cloud y rangos IPv6 internos.
 */
export function isValidHttpsExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return false;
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

/**
 * Validación estricta para enlaces de Recursos Canva (solo canva.com / canva.site sobre HTTPS).
 */
export function isValidCanvaResourceUrl(rawUrl: string): boolean {
  if (!isValidHttpsExternalUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return (
      host === 'canva.com' ||
      host.endsWith('.canva.com') ||
      host === 'canva.site' ||
      host.endsWith('.canva.site')
    );
  } catch {
    return false;
  }
}

export function isValidLegacyStorageKey(rawKey: string): boolean {
  const key = rawKey.trim();
  if (!key || key.length > 260 || key.includes('..') || key.includes('\\')) {
    return false;
  }
  return /^(media-clean|public-media)\/[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/.test(key);
}

/**
 * Parsea de forma segura un texto CSV para vista previa tabular en pantalla.
 * Neutraliza fórmulas peligrosas (=, +, -, @) al mostrar celdas y limita filas.
 */
export function parseCsvPreviewRows(
  csvText: string,
  maxRows = 50
): { headers: string[]; rows: string[][]; totalLines: number; truncated: boolean } {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rawLines = cleanText.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (rawLines.length === 0) {
    return { headers: [], rows: [], totalLines: 0, truncated: false };
  }

  // Detecta delimitador predominante entre coma y punto y coma
  const firstLine = rawLines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(sanitizeCsvCell(current));
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(sanitizeCsvCell(current));
    return cells;
  };

  const headers = parseLine(rawLines[0]);
  const dataLines = rawLines.slice(1);
  const truncated = dataLines.length > maxRows;
  const rows = dataLines.slice(0, maxRows).map(parseLine);

  return {
    headers,
    rows,
    totalLines: dataLines.length,
    truncated,
  };
}

function sanitizeCsvCell(raw: string): string {
  const trimmed = raw.trim();
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}


