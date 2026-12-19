
/**
 * Servicio de transferencia física hacia/desde Amazon S3 utilizando
 * exclusivamente URLs prefirmadas temporales emitidas por la Lambda `file-manager`.
 *
 * No expone nombres de buckets, rutas internas de S3 ni credenciales IAM en el cliente.
 */

export interface PresignedUploadRequest {
  uploadUrl: string;
  file: File;
  contentType: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/**
 * Sube un archivo directamente a la URL prefirmada PUT de S3 con progreso real (0-100%)
 * y soporte de cancelación vía AbortSignal.
 */
export function uploadFileToPresignedUrl(params: PresignedUploadRequest): Promise<void> {
  const { uploadUrl, file, contentType, onProgress, signal } = params;

  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('La carga fue cancelada por el usuario.'));
      return;
    }

    const xhr = new XMLHttpRequest();

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
    };

    const handleAbort = () => {
      xhr.abort();
      cleanup();
      reject(new Error('La carga fue cancelada por el usuario.'));
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100)));
        onProgress(pct);
      }
    });

    xhr.addEventListener('load', () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(
          new Error(
            `Error al transferir el archivo al almacenamiento seguro (HTTP ${xhr.status}).`
          )
        );
      }
    });

    xhr.addEventListener('error', () => {
      cleanup();
      reject(
        new Error(
          'Error de red al subir el archivo. Verifica tu conexión e intenta nuevamente.'
        )
      );
    });

    xhr.addEventListener('abort', () => {
      cleanup();
      reject(new Error('La transferencia del archivo fue interrumpida.'));
    });

    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.send(file);
  });
}

/**
 * Descarga un recurso protegido (PDF o imagen) mediante su URL firmada temporal
 * y construye un `blob:` URL local apto para vista previa segura bajo CSP estricta.
 *
 * IMPORTANTE: El componente consumidor debe invocar `URL.revokeObjectURL(objectUrl)`
 * al cerrar el visor o desmontarse.
 */
export async function fetchProtectedFileAsBlob(
  signedUrl: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; objectUrl: string; contentType: string }> {
  const response = await fetch(signedUrl, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
    signal,
  });

  if (!response.ok) {
    throw new Error(`No se pudo cargar la vista previa del archivo (HTTP ${response.status}).`);
  }

  const blob = await response.blob();
  const contentType = response.headers.get('content-type') ?? blob.type ?? 'application/octet-stream';
  const objectUrl = URL.createObjectURL(blob);

  return { blob, objectUrl, contentType };
}

/**
 * Descarga el texto de un archivo CSV protegido mediante URL firmada temporal
 * para construir una vista previa tabular en el cliente.
 */
export async function fetchProtectedCsvText(
  signedUrl: string,
  maxBytes = 2 * 1024 * 1024,
  signal?: AbortSignal
): Promise<string> {
  const response = await fetch(signedUrl, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
    signal,
  });

  if (!response.ok) {
    throw new Error(`No se pudo leer el archivo CSV (HTTP ${response.status}).`);
  }

  const buffer = await response.arrayBuffer();
  const slice = buffer.byteLength > maxBytes ? buffer.slice(0, maxBytes) : buffer;
  return new TextDecoder('utf-8').decode(slice);
}

/**
 * Inicia la descarga controlada de un archivo usando la URL firmada con
 * `ResponseContentDisposition: attachment`.
 */
export function triggerBrowserDownload(signedUrl: string, fallbackFileName?: string): void {
  if (typeof document === 'undefined') return;
  const anchor = document.createElement('a');
  anchor.href = signedUrl;
  anchor.rel = 'noopener noreferrer';
  if (fallbackFileName) {
    anchor.download = fallbackFileName;
  }
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

