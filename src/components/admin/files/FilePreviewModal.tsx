/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useState } from 'react';
import {
  X,
  Download,
  Loader2,
  AlertTriangle,
  Lock,
  Globe,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
} from 'lucide-react';
import {
  downloadStoredFile,
  loadProtectedCsvPreviewText,
  loadProtectedFilePreviewBlob,
} from '@/lib/files/fileManagerService';
import { formatFileSize, parseCsvPreviewRows } from '@/lib/files/fileValidation';
import type { StoredFileItem } from '@/lib/files/types';

interface FilePreviewModalProps {
  file: StoredFileItem | null;
  onClose: () => void;
}

type PreviewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'blob'; objectUrl: string; contentType: string }
  | {
      status: 'csv';
      headers: string[];
      rows: string[][];
      totalLines: number;
      truncated: boolean;
    };

export function FilePreviewModal({ file, onClose }: FilePreviewModalProps) {
  if (!file) return null;
  return <FilePreviewModalContent key={file.fileId} file={file} onClose={onClose} />;
}

function FilePreviewModalContent({
  file,
  onClose,
}: {
  file: StoredFileItem;
  onClose: () => void;
}) {
  const [state, setState] = useState<PreviewState>({ status: 'loading' });
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    let active = true;

    async function loadPreview(target: StoredFileItem) {
      if (target.category === 'CSV') {
        const res = await loadProtectedCsvPreviewText(target.fileId, controller.signal);
        if (!active) return;
        if (!res.ok || !res.data) {
          setState({ status: 'error', message: res.message });
          return;
        }
        const parsed = parseCsvPreviewRows(res.data.text, 50);
        setState({
          status: 'csv',
          headers: parsed.headers,
          rows: parsed.rows,
          totalLines: parsed.totalLines,
          truncated: parsed.truncated,
        });
        return;
      }

      const res = await loadProtectedFilePreviewBlob(target.fileId, controller.signal);
      if (!active) {
        if (res.data?.objectUrl) URL.revokeObjectURL(res.data.objectUrl);
        return;
      }
      if (!res.ok || !res.data) {
        setState({ status: 'error', message: res.message });
        return;
      }
      createdObjectUrl = res.data.objectUrl;
      setState({
        status: 'blob',
        objectUrl: res.data.objectUrl,
        contentType: res.data.contentType,
      });
    }

    void loadPreview(file);

    return () => {
      active = false;
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [file]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadStoredFile(file.fileId, file.originalName);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de ${file.displayName}`}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-linea bg-tinta2 shadow-2xl overflow-hidden">
        {/* Cabecera del visor */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-linea bg-charcoal">
          <div className="min-w-0 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent-soft border border-accent/40 flex items-center justify-center text-accent shrink-0">
              {file.category === 'IMAGE' && <ImageIcon className="w-4 h-4" />}
              {file.category === 'PDF' && <FileText className="w-4 h-4" />}
              {file.category === 'CSV' && <FileSpreadsheet className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-semibold text-crema truncate">
                {file.displayName}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="uppercase font-mono">{file.extension}</span>
                <span>·</span>
                <span>{formatFileSize(file.sizeBytes)}</span>
                <span>·</span>
                <span>v{file.version}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  {file.visibility === 'PUBLIC_PORTAL' ? (
                    <>
                      <Globe className="w-3 h-3 text-emerald-400" />
                      Público del Portal
                    </>
                  ) : (
                    <>
                      <Lock className="w-3 h-3 text-amber-400" />
                      Privado (URL firmada)
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-soft text-accent border border-accent/50 hover:opacity-90 transition inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Descargar
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar vista previa"
              className="p-2 rounded-lg border border-linea text-muted hover:text-crema hover:bg-tinta2 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Cuerpo del visor */}
        <div className="flex-1 overflow-auto p-4 sm:p-6 bg-black/20 flex items-center justify-center min-h-[340px]">
          {state.status === 'loading' && (
            <div className="flex flex-col items-center gap-3 text-muted py-12">
              <Loader2 className="w-8 h-8 text-accent animate-spin" />
              <p className="text-sm">Solicitando vista previa cifrada...</p>
            </div>
          )}

          {state.status === 'error' && (
            <div className="max-w-md text-center space-y-3 py-10">
              <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-400 mx-auto flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <p className="text-sm font-medium text-crema">No se pudo cargar la vista previa</p>
              <p className="text-xs text-muted">{state.message}</p>
            </div>
          )}

          {state.status === 'blob' && file.category === 'IMAGE' && (
            <div className="w-full flex items-center justify-center">
              <img
                src={state.objectUrl}
                alt={file.displayName}
                className="max-h-[70vh] max-w-full object-contain rounded-xl border border-linea bg-charcoal/50 p-2"
              />
            </div>
          )}

          {state.status === 'blob' && file.category === 'PDF' && (
            <iframe
              src={state.objectUrl}
              title={`Vista previa PDF: ${file.displayName}`}
              className="w-full h-[72vh] rounded-xl border border-linea bg-white"
            />
          )}

          {state.status === 'csv' && (
            <div className="w-full self-start space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>
                  Mostrando <strong className="text-crema">{state.rows.length}</strong> de{' '}
                  <strong className="text-crema">{state.totalLines}</strong> fila(s) de datos.
                </span>
                {state.truncated && (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Vista previa limitada a las primeras 50 filas — descarga el CSV completo
                  </span>
                )}
              </div>

              {state.headers.length === 0 ? (
                <p className="text-sm text-muted py-8 text-center">
                  El archivo CSV no contiene filas visibles.
                </p>
              ) : (
                <div className="overflow-auto max-h-[64vh] rounded-xl border border-linea bg-charcoal">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-tinta2 border-b border-linea">
                      <tr>
                        <th className="px-3 py-2 font-mono text-muted border-r border-linea w-10">
                          #
                        </th>
                        {state.headers.map((header, idx) => (
                          <th
                            key={`h-${idx}`}
                            className="px-3 py-2 font-semibold text-crema whitespace-nowrap border-r border-linea last:border-r-0"
                          >
                            {header || `Columna ${idx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-linea">
                      {state.rows.map((row, rowIdx) => (
                        <tr key={`r-${rowIdx}`} className="hover:bg-tinta2/60">
                          <td className="px-3 py-1.5 font-mono text-muted border-r border-linea">
                            {rowIdx + 1}
                          </td>
                          {state.headers.map((_, colIdx) => (
                            <td
                              key={`c-${rowIdx}-${colIdx}`}
                              className="px-3 py-1.5 text-warm whitespace-nowrap max-w-[260px] truncate border-r border-linea last:border-r-0"
                              title={row[colIdx] ?? ''}
                            >
                              {row[colIdx] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}