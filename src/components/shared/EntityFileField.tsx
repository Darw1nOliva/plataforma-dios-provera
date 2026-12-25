/* eslint-disable @next/next/no-img-element */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  FolderOpen,
  Upload,
  Eye,
  Unlink2,
  Search,
  X,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  FileText,
  FileSpreadsheet,
  Lock,
  Globe,
  Link2,
  Download,
} from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilePreviewModal } from '@/components/admin/files/FilePreviewModal';
import { resolveFilePermissions } from '@/lib/files/fileAuthorizationService';
import {
  downloadStoredFile,
  getSignedFileAccessUrl,
  listFileFolders,
  listStoredFiles,
  resolveEntityMediaUrl,
  uploadSingleFile,
} from '@/lib/files/fileManagerService';
import {
  formatFileSize,
  getAcceptStringForCategories,
  isValidHttpsExternalUrl,
} from '@/lib/files/fileValidation';
import {
  ROOT_FOLDER_ID,
  type FileAuthActor,
  type FileCategory,
  type FileFolderItem,
  type FileVisibility,
  type StoredFileItem,
} from '@/lib/files/types';

const STATIC_IMAGE_PATH_REGEX = /^\/[a-zA-Z0-9._/-]+\.(png|jpe?g|webp|svg|ico)$/i;

function normalizeSafeStaticImagePath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('/') && !/^public\//i.test(trimmed)) {
    return null;
  }
  const normalized = /^\/?public\//i.test(trimmed)
    ? `/${trimmed.replace(/^\/?public\//i, '')}`
    : trimmed;

  if (
    normalized.startsWith('//') ||
    normalized.includes('//') ||
    normalized.includes('..') ||
    !STATIC_IMAGE_PATH_REGEX.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

export interface EntityFileSelection {
  fileId: string | null;
  storageKey: string | null;
  externalUrl: string | null;
  file?: StoredFileItem | null;
}

export interface EntityFileFieldProps {
  label: string;
  helperText?: string;
  value: {
    fileId?: string | null;
    storageKey?: string | null;
    externalUrl?: string | null;
  };
  onChange: (next: EntityFileSelection) => void;
  allowedCategories: FileCategory[];
  allowExternalUrl?: boolean;
  allowStaticLocalPath?: boolean;
  externalUrlPlaceholder?: string;
  defaultUploadVisibility?: FileVisibility;
  publicPortalField?: boolean;
  removeButtonLabel?: string;
  disabled?: boolean;
  compact?: boolean;
}

interface ResolvedSelectionState {
  selectionKey: string;
  url: string | null;
  label: string | null;
  visibility: FileVisibility | null;
}

export function EntityFileField({
  label,
  helperText,
  value,
  onChange,
  allowedCategories,
  allowExternalUrl = false,
  allowStaticLocalPath = false,
  externalUrlPlaceholder = 'Opcional: https://dominio-seguro.org/recurso.webp',
  defaultUploadVisibility = 'PRIVATE',
  publicPortalField = false,
  removeButtonLabel = 'Quitar imagen',
  disabled = false,
  compact = false,
}: EntityFileFieldProps) {
  const { session } = useAuth();
  const quickUploadInputRef = useRef<HTMLInputElement | null>(null);
  const modalUploadInputRef = useRef<HTMLInputElement | null>(null);

  const actorForFiles: FileAuthActor | null = useMemo(() => {
    if (!session) return null;
    const rawCanMedia =
      'canMedia' in session && typeof session.canMedia === 'boolean'
        ? session.canMedia
        : session.baseRole === 'OP' && Boolean(session.permissions.canManageNews);
    const rawStatus =
      'status' in session && typeof session.status === 'string' ? session.status : 'ACTIVE';
    return {
      baseRole: session.baseRole,
      departmentId: session.departmentId,
      canMedia: rawCanMedia,
      status: rawStatus,
    };
  }, [session]);

  const filePerms = useMemo(() => resolveFilePermissions(actorForFiles), [actorForFiles]);

  const fileId = value.fileId?.trim() || null;
  const storageKey = value.storageKey?.trim() || null;
  const externalUrl = value.externalUrl?.trim() || '';
  const hasSelection = Boolean(fileId || storageKey || externalUrl);

  const selectionKey = fileId
    ? `file:${fileId}`
    : storageKey
      ? `key:${storageKey}`
      : externalUrl
        ? `url:${externalUrl}`
        : '';

  const acceptsImagesOnly =
    allowedCategories.length === 1 && allowedCategories[0] === 'IMAGE';

  // Metadatos y vista previa derivados por selectionKey (sin setState síncrono en efecto)
  const [selectedFileMeta, setSelectedFileMeta] = useState<StoredFileItem | null>(null);
  const [resolvedState, setResolvedState] = useState<ResolvedSelectionState | null>(null);

  const activeFileMeta =
    selectedFileMeta && fileId && selectedFileMeta.fileId === fileId ? selectedFileMeta : null;
  const matchedResolved =
    selectionKey && resolvedState && resolvedState.selectionKey === selectionKey
      ? resolvedState
      : null;

  const resolvedUrl = matchedResolved?.url ?? null;
  const resolvedLabel = activeFileMeta?.displayName ?? matchedResolved?.label ?? null;
  const resolvedVisibility = activeFileMeta?.visibility ?? matchedResolved?.visibility ?? null;

  // Estado de subida directa
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<{
    type: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Modal de biblioteca
  const [pickerOpen, setPickerOpen] = useState(false);
  const [folders, setFolders] = useState<FileFolderItem[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('ALL');
  const [activeCategoryTab, setActiveCategoryTab] = useState<FileCategory | 'ALL'>(
    allowedCategories.length === 1 ? allowedCategories[0] : 'ALL'
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [uploadVisibility, setUploadVisibility] = useState<FileVisibility>(
    defaultUploadVisibility
  );
  const [libraryItems, setLibraryItems] = useState<StoredFileItem[]>([]);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [previewModalFile, setPreviewModalFile] = useState<StoredFileItem | null>(null);
  const [downloadingDoc, setDownloadingDoc] = useState(false);

  const acceptAttr = useMemo(
    () => getAcceptStringForCategories(allowedCategories),
    [allowedCategories]
  );

  // Resuelve vista previa y metadatos de forma asíncrona solo cuando hay selección
  useEffect(() => {
    if (!selectionKey) return;
    let cancelled = false;

    void (async () => {
      const normalizedStatic =
        allowStaticLocalPath && externalUrl
          ? normalizeSafeStaticImagePath(externalUrl)
          : null;
      if (normalizedStatic) {
        if (!cancelled) {
          setResolvedState({
            selectionKey,
            url: normalizedStatic,
            label: normalizedStatic,
            visibility: 'PUBLIC_PORTAL',
          });
        }
        return;
      }

      if (fileId) {
        const accessRes = await getSignedFileAccessUrl(fileId, 'PREVIEW');
        if (cancelled) return;
        if (accessRes.ok && accessRes.data) {
          const key = accessRes.data.storageKey ?? '';
          const visibility: FileVisibility | null = key.startsWith('public-media/')
            ? 'PUBLIC_PORTAL'
            : key.startsWith('private/')
              ? 'PRIVATE'
              : null;

          setResolvedState({
            selectionKey,
            url: accessRes.data.url,
            label: accessRes.data.displayName ?? `Archivo ${fileId.slice(0, 8)}`,
            visibility,
          });
          return;
        }
      }

      const fallbackUrl = await resolveEntityMediaUrl({
        fileId,
        storageKey,
        externalUrl: externalUrl || null,
        preferAuthenticated: true,
      });
      if (cancelled) return;

      let nextLabel: string | null = null;
      let nextVisibility: FileVisibility | null = null;
      if (storageKey) {
        nextLabel = storageKey.split('/').pop() ?? storageKey;
        nextVisibility = storageKey.startsWith('private/') ? 'PRIVATE' : 'PUBLIC_PORTAL';
      } else if (externalUrl) {
        nextLabel = externalUrl;
        nextVisibility = 'PUBLIC_PORTAL';
      }

      setResolvedState({
        selectionKey,
        url: fallbackUrl,
        label: nextLabel,
        visibility: nextVisibility,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [selectionKey, fileId, storageKey, externalUrl, allowStaticLocalPath]);

  const loadLibrary = useCallback(
    async (options?: { append?: boolean; cursor?: string | null }) => {
      const isAppend = Boolean(options?.append);
      if (isAppend) {
        setLoadingMore(true);
      } else {
        setLoadingLibrary(true);
        setLibraryError(null);
      }

      try {
        const queryCategory =
          activeCategoryTab !== 'ALL'
            ? activeCategoryTab
            : allowedCategories.length === 1
              ? allowedCategories[0]
              : 'ALL';

        const res = await listStoredFiles({
          folderId: selectedFolderId === 'ALL' ? undefined : selectedFolderId,
          category: queryCategory,
          search: searchTerm.trim() || undefined,
          limit: 24,
          nextToken: isAppend ? options?.cursor ?? undefined : undefined,
        });

        if (!res.ok || !res.data) {
          setLibraryError(res.message);
          if (!isAppend) {
            setLibraryItems([]);
            setNextToken(null);
          }
          return;
        }

        const filtered = res.data.items.filter((item) =>
          allowedCategories.includes(item.category)
        );
        setLibraryItems((prev) => (isAppend ? [...prev, ...filtered] : filtered));
        setNextToken(res.data.nextToken);
      } catch (err) {
        setLibraryError(
          err instanceof Error ? err.message : 'No se pudo consultar la biblioteca de archivos.'
        );
      } finally {
        setLoadingLibrary(false);
        setLoadingMore(false);
      }
    },
    [activeCategoryTab, allowedCategories, searchTerm, selectedFolderId]
  );

  useEffect(() => {
    if (!pickerOpen) return;

    const handleEscape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !previewModalFile) {
        setPickerOpen(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [pickerOpen, previewModalFile]);

  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;

    void (async () => {
      const folderRes = await listFileFolders();
      if (!cancelled && folderRes.ok && folderRes.data) {
        setFolders(folderRes.data);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!pickerOpen) return;
    const timer = window.setTimeout(() => {
      void loadLibrary({ append: false });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [pickerOpen, loadLibrary]);

  const applySelectedStoredFile = (item: StoredFileItem) => {
    const publicKey =
      item.visibility === 'PUBLIC_PORTAL' && item.storageKey.startsWith('public-media/')
        ? item.storageKey
        : null;

    setSelectedFileMeta(item);
    setInlineNotice(null);

    onChange({
      fileId: item.fileId,
      storageKey: publicKey,
      externalUrl: null,
      file: item,
    });
    setPickerOpen(false);
  };

  const handleUploadChange = async (e: ChangeEvent<HTMLInputElement>, targetFolderId?: string) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || disabled || !filePerms.canUploadFiles) return;

    setUploading(true);
    setUploadPercent(5);
    setUploadStatusText('Validando archivo...');
    setInlineNotice(null);

    try {
      const folderToUse =
        targetFolderId && targetFolderId !== 'ALL' ? targetFolderId : ROOT_FOLDER_ID;
      const result = await uploadSingleFile({
        file,
        folderId: folderToUse,
        visibility: uploadVisibility,
        allowedCategories,
        onProgress: (ev) => {
          setUploadPercent(ev.progress);
          setUploadStatusText(ev.message ?? null);
        },
      });

      if (!result.ok || !result.data) {
        setInlineNotice({ type: 'error', text: result.message });
        return;
      }

      applySelectedStoredFile(result.data);
      setInlineNotice({
        type: 'success',
        text: `«${result.data.displayName}» guardado en la biblioteca y seleccionado. Guarda el formulario para confirmar la asociación.`,
      });
    } catch (err) {
      setInlineNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo subir el archivo.',
      });
    } finally {
      setUploading(false);
      setUploadPercent(0);
      setUploadStatusText(null);
    }
  };

  const handleUnlinkReference = () => {
    if (disabled || !filePerms.canUnlinkEntityFile) return;
    setSelectedFileMeta(null);
    setResolvedState(null);
    onChange({
      fileId: null,
      storageKey: null,
      externalUrl: null,
      file: null,
    });
    setInlineNotice({
      type: 'info',
      text: 'Referencia desvinculada de este formulario. El archivo original permanece intacto en /admin/archivos. Guarda los cambios para confirmar.',
    });
  };

  const handleDownloadCurrent = async () => {
    if (!fileId) return;
    setDownloadingDoc(true);
    try {
      const res = await downloadStoredFile(
        fileId,
        activeFileMeta?.originalName ?? resolvedLabel ?? undefined
      );
      if (!res.ok) {
        setInlineNotice({ type: 'error', text: res.message });
      }
    } finally {
      setDownloadingDoc(false);
    }
  };

  const isStaticLocalSelection =
    allowStaticLocalPath && externalUrl.length > 0 && Boolean(normalizeSafeStaticImagePath(externalUrl));

  const externalUrlInvalid =
    allowExternalUrl &&
    externalUrl.length > 0 &&
    !isStaticLocalSelection &&
    !isValidHttpsExternalUrl(externalUrl);

  const showPrivateWarning =
    publicPortalField && Boolean(fileId) && resolvedVisibility === 'PRIVATE';

  return (
    <div
      className={`rounded-2xl bg-charcoal border border-linea space-y-3 ${
        compact ? 'p-3.5' : 'p-4'
      }`}
    >
      {/* Encabezado y botones principales */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {acceptsImagesOnly ? (
              <ImageIcon className="w-4 h-4 text-accent shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-accent shrink-0" />
            )}
            <span className="text-xs font-semibold text-crema">{label}</span>
          </div>
          {helperText && (
            <p className="text-[11px] text-muted mt-0.5 leading-relaxed">{helperText}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {filePerms.canViewLibrary && (
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => setPickerOpen(true)}
              className="px-3 py-1.5 rounded-full border border-linea bg-surface text-xs font-medium text-warm hover:border-accent hover:text-crema transition inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <FolderOpen className="w-3.5 h-3.5 text-accent" />
              Biblioteca
            </button>
          )}

          {filePerms.canUploadFiles && (
            <>
              <button
                type="button"
                disabled={disabled || uploading}
                onClick={() => quickUploadInputRef.current?.click()}
                className="px-3 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {uploading ? `Subiendo (${uploadPercent}%)` : 'Subir'}
              </button>
              <input
                ref={quickUploadInputRef}
                type="file"
                accept={acceptAttr}
                disabled={disabled || uploading}
                onChange={(ev) => void handleUploadChange(ev, ROOT_FOLDER_ID)}
                className="hidden"
              />
            </>
          )}

          {hasSelection && filePerms.canUnlinkEntityFile && (
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={handleUnlinkReference}
              className="px-3 py-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 text-rose-300 [[data-theme=light]_&]:text-rose-700 text-xs font-medium hover:bg-rose-500/20 transition inline-flex items-center gap-1.5 disabled:opacity-50"
              title="Solo desvincula la referencia en este formulario; no borra el archivo original en /admin/archivos"
            >
              <Unlink2 className="w-3.5 h-3.5" />
              {removeButtonLabel}
            </button>
          )}
        </div>
      </div>

      {/* Progreso de subida directa */}
      {uploading && (
        <div className="space-y-1">
          <div className="w-full h-1.5 rounded-full bg-surface overflow-hidden">
            <div
              className="h-full bg-accent transition-all duration-200"
              style={{ width: `${Math.max(5, Math.min(uploadPercent, 100))}%` }}
            />
          </div>
          {uploadStatusText && <p className="text-[11px] text-muted">{uploadStatusText}</p>}
        </div>
      )}

      {/* Resumen y miniatura del archivo vinculado */}
      {hasSelection && (
        <div className="rounded-xl bg-surface border border-linea p-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {acceptsImagesOnly && resolvedUrl ? (
              <img
                src={resolvedUrl}
                alt={resolvedLabel ?? label}
                className="w-12 h-12 rounded-xl object-cover border border-linea bg-charcoal shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-accent-soft border border-accent/40 text-accent flex items-center justify-center shrink-0">
                {activeFileMeta?.category === 'CSV' ||
                resolvedLabel?.toLowerCase().endsWith('.csv') ? (
                  <FileSpreadsheet className="w-5 h-5" />
                ) : acceptsImagesOnly ? (
                  <ImageIcon className="w-5 h-5" />
                ) : (
                  <FileText className="w-5 h-5" />
                )}
              </div>
            )}

            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-medium text-crema truncate">
                {activeFileMeta?.displayName ?? resolvedLabel ?? 'Archivo vinculado'}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                {fileId ? (
                  <span className="px-1.5 py-0.5 rounded bg-accent-soft text-accent font-medium">
                    Biblioteca
                  </span>
                ) : storageKey ? (
                  <span className="px-1.5 py-0.5 rounded bg-tinta2 border border-linea text-warm">
                    S3 heredado
                  </span>
                ) : isStaticLocalSelection ? (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 [[data-theme=light]_&]:text-emerald-800 inline-flex items-center gap-1">
                    <Globe className="w-2.5 h-2.5" />
                    Activo estático CDN
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-tinta2 border border-linea text-warm inline-flex items-center gap-1">
                    <Link2 className="w-2.5 h-2.5" />
                    URL externa
                  </span>
                )}

                {resolvedVisibility === 'PUBLIC_PORTAL' && (
                  <span className="inline-flex items-center gap-0.5 text-emerald-400 [[data-theme=light]_&]:text-emerald-700">
                    <Globe className="w-2.5 h-2.5" />
                    Público
                  </span>
                )}
                {resolvedVisibility === 'PRIVATE' && (
                  <span className="inline-flex items-center gap-0.5 text-amber-400 [[data-theme=light]_&]:text-amber-700">
                    <Lock className="w-2.5 h-2.5" />
                    Privado
                  </span>
                )}

                {activeFileMeta && (
                  <>
                    <span>·</span>
                    <span className="uppercase font-mono">{activeFileMeta.extension}</span>
                    <span>·</span>
                    <span>{formatFileSize(activeFileMeta.sizeBytes)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {activeFileMeta && (
              <button
                type="button"
                onClick={() => setPreviewModalFile(activeFileMeta)}
                className="p-1.5 rounded-lg border border-linea text-muted hover:text-crema hover:border-accent transition"
                title="Vista previa"
                aria-label="Vista previa"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            )}
            {fileId && !activeFileMeta && (
              <button
                type="button"
                disabled={downloadingDoc}
                onClick={() => void handleDownloadCurrent()}
                className="p-1.5 rounded-lg border border-linea text-muted hover:text-crema hover:border-accent transition disabled:opacity-50"
                title="Descargar archivo vinculado"
                aria-label="Descargar archivo vinculado"
              >
                {downloadingDoc ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Aviso de visibilidad privada en campos del portal público */}
      {showPrivateWarning && (
        <div className="rounded-xl p-2.5 bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-300 [[data-theme=light]_&]:text-amber-800 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            Este archivo está marcado como <strong>Privado</strong>. Se previsualiza en el panel
            administrativo, pero no será visible para visitantes anónimos del Portal Público hasta
            cambiar su visibilidad a <strong>Público del Portal</strong> en{' '}
            <code>/admin/archivos</code> (SA/ADM).
          </span>
        </div>
      )}

      {/* URL externa retrocompatible opcional */}
      {allowExternalUrl && (
        <div className="space-y-1">
          <input
            type={allowStaticLocalPath ? 'text' : 'url'}
            disabled={disabled || uploading}
            value={externalUrl}
            onChange={(ev) => {
              const nextUrl = ev.target.value;
              setInlineNotice(null);
              if (nextUrl.trim().length > 0) {
                setSelectedFileMeta(null);
                onChange({
                  fileId: null,
                  storageKey: null,
                  externalUrl: nextUrl,
                  file: null,
                });
              } else {
                onChange({
                  fileId,
                  storageKey,
                  externalUrl: '',
                  file: activeFileMeta,
                });
              }
            }}
            placeholder={externalUrlPlaceholder}
            className="admin-input text-xs"
          />
          {externalUrlInvalid && (
            <p className="text-[11px] text-rose-400 [[data-theme=light]_&]:text-rose-700">
              {allowStaticLocalPath
                ? 'Ingresa una ruta estática válida (ej. public/logo.png o /logo.png) o una URL pública con https://.'
                : 'La URL externa debe usar https:// y apuntar a un dominio público válido.'}
            </p>
          )}
        </div>
      )}

      {/* Mensajes de estado locales */}
      {inlineNotice && (
        <div
          className={`rounded-xl p-2.5 border text-[11px] flex items-start gap-2 ${
            inlineNotice.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/35 text-rose-300 [[data-theme=light]_&]:text-rose-800'
              : inlineNotice.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 [[data-theme=light]_&]:text-emerald-800'
                : 'bg-surface border-linea text-warm'
          }`}
        >
          {inlineNotice.type === 'error' ? (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-accent" />
          )}
          <span>{inlineNotice.text}</span>
        </div>
      )}

      {/* Modal Selector de Biblioteca de Archivos */}
      {pickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Seleccionar archivo para ${label}`}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
          onClick={(ev) => {
            if (ev.target === ev.currentTarget) setPickerOpen(false);
          }}
        >
          <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-3xl border border-linea bg-tinta2 shadow-2xl overflow-hidden">
            {/* Cabecera modal */}
            <div className="px-5 py-4 border-b border-linea bg-charcoal flex items-center justify-between gap-3">
              <div>
                <p className="eyebrow">Biblioteca Centralizada · /admin/archivos</p>
                <h3 className="font-serif text-xl sm:text-2xl text-crema mt-0.5">
                  Seleccionar archivo — {label}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Cerrar selector"
                className="p-2 rounded-full border border-linea text-muted hover:text-crema"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Barra de filtros + subida rápida dentro de la carpeta */}
            <div className="px-5 py-3.5 border-b border-linea bg-surface space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-5 relative">
                  <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(ev) => setSearchTerm(ev.target.value)}
                    placeholder="Buscar por nombre..."
                    className="admin-input text-xs pl-9"
                  />
                </div>

                <div className="sm:col-span-4">
                  <select
                    value={selectedFolderId}
                    onChange={(ev) => setSelectedFolderId(ev.target.value)}
                    className="admin-input text-xs"
                  >
                    <option value="ALL">Todas las carpetas</option>
                    <option value={ROOT_FOLDER_ID}>Raíz (/)</option>
                    {folders.map((folder) => (
                      <option key={folder.folderId} value={folder.folderId}>
                        {folder.path}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  {allowedCategories.length > 1 ? (
                    <select
                      value={activeCategoryTab}
                      onChange={(ev) =>
                        setActiveCategoryTab(ev.target.value as FileCategory | 'ALL')
                      }
                      className="admin-input text-xs"
                    >
                      <option value="ALL">Todos ({allowedCategories.join('/')})</option>
                      {allowedCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          Solo {cat}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="h-full px-3 py-2 rounded-2xl border border-linea bg-charcoal text-xs text-muted flex items-center justify-center">
                      Filtro: {allowedCategories[0]}
                    </div>
                  )}
                </div>
              </div>

              {filePerms.canUploadFiles && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-linea/70 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted">Visibilidad al subir:</span>
                    <select
                      value={uploadVisibility}
                      onChange={(ev) => setUploadVisibility(ev.target.value as FileVisibility)}
                      className="px-2.5 py-1 rounded-full border border-linea bg-charcoal text-[11px] text-warm"
                    >
                      <option value="PUBLIC_PORTAL">Público del Portal</option>
                      <option value="PRIVATE">Privado (solo URL firmada)</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => modalUploadInputRef.current?.click()}
                    className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {uploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    {uploading ? `Subiendo (${uploadPercent}%)` : 'Subir nuevo archivo'}
                  </button>
                  <input
                    ref={modalUploadInputRef}
                    type="file"
                    accept={acceptAttr}
                    disabled={uploading}
                    onChange={(ev) =>
                      void handleUploadChange(
                        ev,
                        selectedFolderId === 'ALL' ? ROOT_FOLDER_ID : selectedFolderId
                      )
                    }
                    className="hidden"
                  />
                </div>
              )}
            </div>

            {/* Listado de archivos */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {libraryError && (
                <div className="rounded-2xl p-3.5 bg-rose-500/10 border border-rose-500/35 text-xs text-rose-300 [[data-theme=light]_&]:text-rose-800 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {libraryError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadLibrary({ append: false })}
                    className="px-2.5 py-1 rounded-full border border-linea text-warm hover:border-accent"
                  >
                    Reintentar
                  </button>
                </div>
              )}

              {loadingLibrary ? (
                <div className="py-12 text-center text-muted text-sm flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 text-accent animate-spin" />
                  <span>Cargando biblioteca de archivos...</span>
                </div>
              ) : libraryItems.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <FolderOpen className="w-8 h-8 text-muted mx-auto" />
                  <p className="text-sm text-warm">
                    No se encontraron archivos compatibles con este campo.
                  </p>
                  <p className="text-xs text-muted">
                    Puedes ajustar los filtros o subir uno nuevo directamente desde el botón superior.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {libraryItems.map((item) => {
                      const isSelected = fileId === item.fileId;
                      return (
                        <div
                          key={item.fileId}
                          className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 transition ${
                            isSelected
                              ? 'bg-accent-soft/60 border-accent'
                              : 'bg-charcoal border-linea hover:border-accent/60'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-surface border border-linea text-accent flex items-center justify-center shrink-0">
                              {item.category === 'IMAGE' && <ImageIcon className="w-4 h-4" />}
                              {item.category === 'PDF' && <FileText className="w-4 h-4" />}
                              {item.category === 'CSV' && <FileSpreadsheet className="w-4 h-4" />}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-crema truncate">
                                {item.displayName}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted mt-0.5">
                                <span className="uppercase font-mono">{item.extension}</span>
                                <span>·</span>
                                <span>{formatFileSize(item.sizeBytes)}</span>
                                <span>·</span>
                                <span className="truncate max-w-[110px]">{item.folderPath}</span>
                              </div>
                              <div className="flex items-center gap-2 text-[10px] mt-1">
                                {item.visibility === 'PUBLIC_PORTAL' ? (
                                  <span className="inline-flex items-center gap-0.5 text-emerald-400 [[data-theme=light]_&]:text-emerald-700">
                                    <Globe className="w-2.5 h-2.5" />
                                    Público
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-0.5 text-amber-400 [[data-theme=light]_&]:text-amber-700">
                                    <Lock className="w-2.5 h-2.5" />
                                    Privado
                                  </span>
                                )}
                                <span className="text-muted">
                                  {item.referenceCount > 0
                                    ? `En uso (${item.referenceCount})`
                                    : 'Sin uso'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewModalFile(item)}
                              className="p-2 rounded-xl border border-linea text-muted hover:text-crema hover:border-accent transition"
                              title="Vista previa"
                              aria-label={`Vista previa de ${item.displayName}`}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => applySelectedStoredFile(item)}
                              className="px-3 py-1.5 rounded-full bg-accent text-white text-[11px] font-semibold hover-bg-accent transition"
                            >
                              {isSelected ? 'Seleccionado' : 'Usar'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {nextToken && (
                    <div className="pt-2 text-center">
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => void loadLibrary({ append: true, cursor: nextToken })}
                        className="px-4 py-2 rounded-full border border-linea bg-charcoal text-xs text-warm hover:border-accent disabled:opacity-50 inline-flex items-center gap-1.5"
                      >
                        {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Cargar más archivos
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Reutiliza el visor seguro modal (blob/PDF/CSV) de Etapa 3 */}
      <FilePreviewModal file={previewModalFile} onClose={() => setPreviewModalFile(null)} />
    </div>
  );
}