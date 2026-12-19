
'use client';

import { useRef, useState, type DragEvent, type ChangeEvent } from 'react';
import {
  UploadCloud,
  Lock,
  Globe,
  CheckCircle2,
  XCircle,
  Loader2,
  X,
  Folder,
} from 'lucide-react';
import { uploadMultipleFiles } from '@/lib/files/fileManagerService';
import { getAcceptStringForCategories } from '@/lib/files/fileValidation';
import {
  ROOT_FOLDER_ID,
  type FileCategory,
  type FileFolderItem,
  type FileUploadProgressEvent,
  type FileVisibility,
  type StoredFileItem,
} from '@/lib/files/types';

interface FileUploadDropzoneProps {
  folders: FileFolderItem[];
  defaultFolderId?: string;
  defaultVisibility?: FileVisibility;
  allowedCategories?: FileCategory[];
  allowVisibilityToggle?: boolean;
  compact?: boolean;
  onUploadComplete?: (uploadedFiles: StoredFileItem[]) => void;
}

export function FileUploadDropzone({
  folders,
  defaultFolderId = ROOT_FOLDER_ID,
  defaultVisibility = 'PRIVATE',
  allowedCategories,
  allowVisibilityToggle = true,
  compact = false,
  onUploadComplete,
}: FileUploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [selectedFolderId, setSelectedFolderId] = useState<string>(defaultFolderId);
  const [visibility, setVisibility] = useState<FileVisibility>(defaultVisibility);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [queue, setQueue] = useState<FileUploadProgressEvent[]>([]);
  const [summaryMsg, setSummaryMsg] = useState<string | null>(null);

  // Sincroniza carpeta destino cuando el usuario cambia de carpeta en el árbol
  const effectiveFolderId =
    selectedFolderId === ROOT_FOLDER_ID || folders.some((f) => f.folderId === selectedFolderId)
      ? selectedFolderId
      : defaultFolderId;

  const acceptString = getAcceptStringForCategories(allowedCategories);

  const startUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || isUploading) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setIsUploading(true);
    setSummaryMsg(null);
    setQueue(
      files.map((f) => ({
        fileName: f.name,
        stage: 'QUEUED',
        progress: 0,
        message: 'En cola...',
      }))
    );

    try {
      const result = await uploadMultipleFiles({
        files,
        folderId: effectiveFolderId,
        visibility,
        allowedCategories,
        concurrency: 3,
        signal: controller.signal,
        onFileProgress: (idx, event) => {
          setQueue((prev) => {
            const next = [...prev];
            next[idx] = event;
            return next;
          });
        },
      });

      if (result.succeeded.length > 0) {
        onUploadComplete?.(result.succeeded);
      }

      if (result.failed.length === 0) {
        setSummaryMsg(
          result.succeeded.length === 1
            ? '1 archivo validado y guardado correctamente.'
            : `${result.succeeded.length} archivos validados y guardados correctamente.`
        );
      } else {
        setSummaryMsg(
          `Completados: ${result.succeeded.length} · Rechazados/error: ${result.failed.length}.`
        );
      }
    } finally {
      abortRef.current = null;
      setIsUploading(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  };

  const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setIsDragging(false);
    if (ev.dataTransfer?.files?.length) {
      void startUpload(ev.dataTransfer.files);
    }
  };

  const handleFileInput = (ev: ChangeEvent<HTMLInputElement>) => {
    if (ev.target.files?.length) {
      void startUpload(ev.target.files);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="rounded-2xl border border-linea bg-tinta2/90 p-4 sm:p-5 space-y-4">
      {/* Configuración previa a la carga */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs text-muted">
            <Folder className="w-3.5 h-3.5 text-accent" />
            <span>Carpeta destino:</span>
            <select
              value={effectiveFolderId}
              onChange={(e) => setSelectedFolderId(e.target.value)}
              disabled={isUploading}
              className="rounded-lg border border-linea bg-charcoal px-2.5 py-1 text-xs text-crema focus:outline-none focus:border-accent"
            >
              <option value={ROOT_FOLDER_ID}>Raíz (/)</option>
              {folders.map((folder) => (
                <option key={folder.folderId} value={folder.folderId}>
                  {folder.path} ({folder.name})
                </option>
              ))}
            </select>
          </label>

          {allowVisibilityToggle && (
            <div className="inline-flex rounded-lg border border-linea bg-charcoal p-0.5 text-xs">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => setVisibility('PRIVATE')}
                className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition ${
                  visibility === 'PRIVATE'
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-muted hover:text-crema'
                }`}
              >
                <Lock className="w-3 h-3" />
                Privado
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => setVisibility('PUBLIC_PORTAL')}
                className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 transition ${
                  visibility === 'PUBLIC_PORTAL'
                    ? 'bg-emerald-500/20 text-emerald-300 font-medium'
                    : 'text-muted hover:text-crema'
                }`}
              >
                <Globe className="w-3 h-3" />
                Público del Portal
              </button>
            </div>
          )}
        </div>

        <p className="text-[11px] text-muted">
          Privado por defecto · PDF/CSV siempre protegidos mediante URLs firmadas
        </p>
      </div>

      {/* Zona Drag & Drop */}
      <div
        onDragOver={(ev) => {
          ev.preventDefault();
          if (!isUploading) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => {
          if (!isUploading) inputRef.current?.click();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(ev) => {
          if ((ev.key === 'Enter' || ev.key === ' ') && !isUploading) {
            ev.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`rounded-xl border-2 border-dashed transition cursor-pointer flex flex-col items-center justify-center text-center ${
          compact ? 'px-4 py-5' : 'px-6 py-8'
        } ${
          isDragging
            ? 'border-accent bg-accent-soft/40'
            : 'border-linea bg-charcoal/60 hover:border-accent/60 hover:bg-charcoal'
        } ${isUploading ? 'opacity-70 pointer-events-none' : ''}`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={acceptString}
          onChange={handleFileInput}
          className="hidden"
        />
        <div className="w-11 h-11 rounded-2xl bg-accent-soft border border-accent/40 text-accent flex items-center justify-center mb-2.5">
          <UploadCloud className="w-5 h-5" />
        </div>
        <p className="text-sm font-medium text-crema">
          Arrastra uno o varios archivos aquí o haz clic para seleccionar
        </p>
        <p className="text-xs text-muted mt-1">
          Formatos permitidos:{' '}
          <span className="text-warm font-mono">SVG, JPG/JPEG, WEBP, PNG</span> (máx. 5 MB · SVG 1
          MB), <span className="text-warm font-mono">PDF</span> (máx. 15 MB) y{' '}
          <span className="text-warm font-mono">CSV</span> (máx. 10 MB)
        </p>
      </div>

      {/* Cola de progreso */}
      {queue.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-warm">
              Progreso de carga ({queue.filter((q) => q.stage === 'DONE').length}/{queue.length})
            </span>
            <div className="flex items-center gap-2">
              {isUploading && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="text-xs text-red-400 hover:underline inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  Cancelar cola
                </button>
              )}
              {!isUploading && (
                <button
                  type="button"
                  onClick={() => {
                    setQueue([]);
                    setSummaryMsg(null);
                  }}
                  className="text-xs text-muted hover:text-crema"
                >
                  Limpiar lista
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {queue.map((item, idx) => (
              <div
                key={`${item.fileName}-${idx}`}
                className="rounded-xl border border-linea bg-charcoal px-3 py-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-crema truncate">{item.fileName}</span>
                  <span className="shrink-0 inline-flex items-center gap-1 text-[11px]">
                    {item.stage === 'DONE' && (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300">Guardado</span>
                      </>
                    )}
                    {item.stage === 'ERROR' && (
                      <>
                        <XCircle className="w-3.5 h-3.5 text-red-400" />
                        <span className="text-red-300">Error</span>
                      </>
                    )}
                    {item.stage !== 'DONE' && item.stage !== 'ERROR' && (
                      <>
                        <Loader2 className="w-3.5 h-3.5 text-accent animate-spin" />
                        <span className="text-muted">{item.progress}%</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="w-full h-1.5 rounded-full bg-tinta2 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      item.stage === 'ERROR'
                        ? 'bg-red-500'
                        : item.stage === 'DONE'
                          ? 'bg-emerald-500'
                          : 'bg-accent'
                    }`}
                    style={{ width: `${item.stage === 'ERROR' ? 100 : item.progress}%` }}
                  />
                </div>

                <p
                  className={`text-[11px] ${
                    item.stage === 'ERROR' ? 'text-red-300' : 'text-muted'
                  }`}
                >
                  {item.error ?? item.message}
                </p>
              </div>
            ))}
          </div>

          {summaryMsg && (
            <p className="text-xs text-accent font-medium pt-1">{summaryMsg}</p>
          )}
        </div>
      )}
    </div>
  );
}


