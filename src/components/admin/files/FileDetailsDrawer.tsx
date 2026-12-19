
'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import {
  X,
  Eye,
  Download,
  Copy,
  Check,
  Link2,
  Lock,
  Globe,
  Pencil,
  UploadCloud,
  Trash2,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  Folder,
} from 'lucide-react';
import {
  buildPersistentFileRef,
  copyToClipboardSafe,
  deleteStoredFile,
  downloadStoredFile,
  getFileModuleLabel,
  getSignedFileAccessUrl,
  replaceExistingFile,
  updateFileMetadata,
} from '@/lib/files/fileManagerService';
import { formatFileSize, getAcceptStringForCategories } from '@/lib/files/fileValidation';
import {
  ROOT_FOLDER_ID,
  type FileFolderItem,
  type FilePermissions,
  type FileReferenceItem,
  type FileVisibility,
  type StoredFileItem,
} from '@/lib/files/types';

interface FileDetailsDrawerProps {
  file: StoredFileItem | null;
  folders: FileFolderItem[];
  permissions: FilePermissions;
  onClose: () => void;
  onPreview: (file: StoredFileItem) => void;
  onUpdated: (updated: StoredFileItem) => void;
  onDeleted: (fileId: string) => void;
}

function formatHondurasDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-HN', {
      timeZone: 'America/Tegucigalpa',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function FileDetailsDrawer({
  file,
  folders,
  permissions,
  onClose,
  onPreview,
  onUpdated,
  onDeleted,
}: FileDetailsDrawerProps) {
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const [editing, setEditing] = useState(false);
  const [displayNameDraft, setDisplayNameDraft] = useState('');
  const [folderIdDraft, setFolderIdDraft] = useState(ROOT_FOLDER_ID);
  const [visibilityDraft, setVisibilityDraft] = useState<FileVisibility>('PRIVATE');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [replaceProgress, setReplaceProgress] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<'ref' | 'signed' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [blockingRefs, setBlockingRefs] = useState<FileReferenceItem[] | null>(null);

  if (!file) return null;

  const activeReferences = blockingRefs ?? file.references ?? [];
  const isInUse = activeReferences.length > 0 || file.referenceCount > 0;

  const openEditForm = () => {
    setDisplayNameDraft(file.displayName);
    setFolderIdDraft(file.folderId || ROOT_FOLDER_ID);
    setVisibilityDraft(file.visibility);
    setFeedback(null);
    setEditing(true);
  };

  const handleSaveMetadata = async () => {
    setBusyAction('metadata');
    setFeedback(null);
    try {
      const res = await updateFileMetadata({
        fileId: file.fileId,
        displayName: displayNameDraft.trim(),
        folderId: folderIdDraft,
        visibility: visibilityDraft,
      });
      if (!res.ok || !res.data) {
        setFeedback({ type: 'err', text: res.message });
        return;
      }
      onUpdated({
        ...res.data,
        referenceCount: file.referenceCount,
        references: file.references,
      });
      setEditing(false);
      setFeedback({ type: 'ok', text: res.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleReplaceFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const chosen = ev.target.files?.[0];
    if (!chosen) return;

    setBusyAction('replace');
    setReplaceProgress(5);
    setFeedback(null);
    try {
      const res = await replaceExistingFile({
        existingFile: { fileId: file.fileId, category: file.category },
        newFile: chosen,
        onProgress: setReplaceProgress,
      });
      if (!res.ok || !res.data) {
        setFeedback({ type: 'err', text: res.message });
        return;
      }
      onUpdated({
        ...res.data,
        referenceCount: file.referenceCount,
        references: file.references,
      });
      setFeedback({ type: 'ok', text: res.message });
    } finally {
      setBusyAction(null);
      setReplaceProgress(0);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  };

  const handleDelete = async () => {
    setBusyAction('delete');
    setFeedback(null);
    setBlockingRefs(null);
    try {
      const res = await deleteStoredFile(file.fileId);
      if (!res.ok) {
        if (res.references?.length) {
          setBlockingRefs(res.references);
        }
        setFeedback({ type: 'err', text: res.message });
        setConfirmDelete(false);
        return;
      }
      onDeleted(file.fileId);
      onClose();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async () => {
    setBusyAction('download');
    setFeedback(null);
    try {
      const res = await downloadStoredFile(file.fileId, file.originalName);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.message });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyPersistentRef = async () => {
    const ref = buildPersistentFileRef(file.fileId);
    const ok = await copyToClipboardSafe(ref);
    if (ok) {
      setCopiedKey('ref');
      setTimeout(() => setCopiedKey(null), 2200);
    }
  };

  const handleCopyTemporarySignedUrl = async () => {
    setBusyAction('signedUrl');
    setFeedback(null);
    try {
      const res = await getSignedFileAccessUrl(file.fileId, 'PREVIEW', { bypassCache: true });
      if (!res.ok || !res.data?.url) {
        setFeedback({ type: 'err', text: res.message });
        return;
      }
      const ok = await copyToClipboardSafe(res.data.url);
      if (ok) {
        setCopiedKey('signed');
        setFeedback({
          type: 'ok',
          text: 'URL temporal firmada copiada (caduca en 15 minutos; no guardes esta URL como enlace permanente).',
        });
        setTimeout(() => setCopiedKey(null), 2600);
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Detalles de ${file.displayName}`}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-lg h-full bg-tinta2 border-l border-linea flex flex-col shadow-2xl">
        {/* Cabecera */}
        <div className="px-5 py-4 border-b border-linea bg-charcoal flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Detalles del Archivo</p>
            <h3 className="text-base font-semibold text-crema truncate mt-0.5">
              {file.displayName}
            </h3>
            <p className="text-xs text-muted truncate">{file.originalName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de detalles"
            className="p-2 rounded-lg border border-linea text-muted hover:text-crema hover:bg-tinta2 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Contenido desplazable */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Acciones rápidas de acceso */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onPreview(file)}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-accent-soft text-accent border border-accent/50 hover:opacity-90 transition inline-flex items-center justify-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              Vista previa
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={busyAction === 'download'}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-charcoal text-crema border border-linea hover:border-accent/60 transition inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {busyAction === 'download' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Descargar
            </button>
            <button
              type="button"
              onClick={handleCopyPersistentRef}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-charcoal text-warm border border-linea hover:border-accent/60 transition inline-flex items-center justify-center gap-1.5"
            >
              {copiedKey === 'ref' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === 'ref' ? 'Referencia copiada' : 'Copiar referencia'}
            </button>
            <button
              type="button"
              onClick={handleCopyTemporarySignedUrl}
              disabled={busyAction === 'signedUrl'}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-charcoal text-warm border border-linea hover:border-accent/60 transition inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {busyAction === 'signedUrl' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : copiedKey === 'signed' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              URL temporal (15m)
            </button>
          </div>

          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/40 bg-red-500/10 text-red-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Metadatos persistentes */}
          <div className="rounded-xl border border-linea bg-charcoal p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted">Visibilidad</span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                  file.visibility === 'PUBLIC_PORTAL'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                }`}
              >
                {file.visibility === 'PUBLIC_PORTAL' ? (
                  <>
                    <Globe className="w-3 h-3" />
                    Público del Portal
                  </>
                ) : (
                  <>
                    <Lock className="w-3 h-3" />
                    Privado
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Carpeta</span>
              <span className="text-crema font-mono truncate">{file.folderPath}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Formato / MIME</span>
              <span className="text-crema font-mono">
                .{file.extension.toUpperCase()} ({file.mimeType})
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Tamaño / Versión</span>
              <span className="text-crema">
                {formatFileSize(file.sizeBytes)} · v{file.version}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Subido por</span>
              <span className="text-warm truncate">{file.uploadedByEmail}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Fecha de carga</span>
              <span className="text-warm">{formatHondurasDateTime(file.uploadedAt)}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Referencia persistente</span>
              <span className="text-accent font-mono text-[11px] truncate">
                {buildPersistentFileRef(file.fileId)}
              </span>
            </div>
            {file.checksumSha256 && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">SHA-256</span>
                <span
                  className="text-muted font-mono text-[11px] truncate max-w-[210px]"
                  title={file.checksumSha256}
                >
                  {file.checksumSha256.slice(0, 20)}...
                </span>
              </div>
            )}
          </div>

          {/* Dónde está en uso (asociaciones activas) */}
          <div className="rounded-xl border border-linea bg-charcoal p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-warm">
                Asociaciones en Módulos ({activeReferences.length})
              </h4>
              {isInUse ? (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-accent-soft text-accent border border-accent/40">
                  En uso
                </span>
              ) : (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-tinta2 text-muted border border-linea">
                  Sin uso
                </span>
              )}
            </div>

            {activeReferences.length === 0 ? (
              <p className="text-xs text-muted">
                Este archivo no está referenciado actualmente por ningún formulario del CMS.
              </p>
            ) : (
              <ul className="space-y-2">
                {activeReferences.map((ref) => (
                  <li
                    key={ref.referenceId}
                    className="rounded-lg border border-linea bg-tinta2 px-3 py-2 text-xs space-y-0.5"
                  >
                    <p className="font-medium text-crema">{getFileModuleLabel(ref.module)}</p>
                    <p className="text-muted">
                      Registro: <span className="text-warm">{ref.entityLabel || ref.entityId}</span>{' '}
                      · Campo: <span className="font-mono">{ref.fieldName}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Gestión del archivo original (EXCLUSIVO SA y ADM) */}
          {permissions.canManageOriginalFiles ? (
            <div className="rounded-xl border border-linea bg-charcoal p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
                <ShieldCheck className="w-4 h-4" />
                Gestión del Archivo Original (SA / ADM)
              </div>

              {/* Editar metadatos / mover / cambiar visibilidad */}
              {!editing ? (
                <button
                  type="button"
                  onClick={openEditForm}
                  className="w-full px-3 py-2 rounded-xl text-xs font-medium border border-linea bg-tinta2 text-crema hover:border-accent/60 transition inline-flex items-center justify-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Editar nombre, carpeta o visibilidad
                </button>
              ) : (
                <div className="space-y-3 rounded-xl border border-linea bg-tinta2 p-3.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">Nombre visible</label>
                    <input
                      type="text"
                      value={displayNameDraft}
                      onChange={(e) => setDisplayNameDraft(e.target.value)}
                      maxLength={140}
                      className="w-full rounded-lg border border-linea bg-charcoal px-3 py-1.5 text-xs text-crema focus:outline-none focus:border-accent"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-muted inline-flex items-center gap-1">
                      <Folder className="w-3 h-3" />
                      Carpeta
                    </label>
                    <select
                      value={folderIdDraft}
                      onChange={(e) => setFolderIdDraft(e.target.value)}
                      className="w-full rounded-lg border border-linea bg-charcoal px-3 py-1.5 text-xs text-crema focus:outline-none focus:border-accent"
                    >
                      <option value={ROOT_FOLDER_ID}>Raíz (/)</option>
                      {folders.map((folder) => (
                        <option key={folder.folderId} value={folder.folderId}>
                          {folder.path} ({folder.name})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">Visibilidad en S3</label>
                    <select
                      value={visibilityDraft}
                      onChange={(e) => setVisibilityDraft(e.target.value as FileVisibility)}
                      className="w-full rounded-lg border border-linea bg-charcoal px-3 py-1.5 text-xs text-crema focus:outline-none focus:border-accent"
                    >
                      <option value="PRIVATE">Privado (acceso solo por URL firmada)</option>
                      <option value="PUBLIC_PORTAL">Público del Portal (sitio web público)</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-muted hover:text-crema"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveMetadata}
                      disabled={busyAction === 'metadata' || displayNameDraft.trim().length < 2}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-soft text-accent border border-accent/50 hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      {busyAction === 'metadata' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Guardar cambios
                    </button>
                  </div>
                </div>
              )}

              {/* Reemplazar archivo físico conservando fileId y asociaciones */}
              <div className="space-y-2">
                <input
                  ref={replaceInputRef}
                  type="file"
                  accept={getAcceptStringForCategories([file.category])}
                  onChange={handleReplaceFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busyAction === 'replace'}
                  onClick={() => replaceInputRef.current?.click()}
                  className="w-full px-3 py-2 rounded-xl text-xs font-medium border border-linea bg-tinta2 text-crema hover:border-accent/60 transition inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {busyAction === 'replace' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UploadCloud className="w-3.5 h-3.5" />
                  )}
                  {busyAction === 'replace'
                    ? `Reemplazando archivo (${replaceProgress}%)...`
                    : `Reemplazar archivo (${file.category})`}
                </button>
                <p className="text-[11px] text-muted">
                  Conserva el mismo identificador y mantiene activas todas las asociaciones en el
                  CMS.
                </p>
              </div>

              {/* Eliminar archivo original (bloqueado si está en uso) */}
              {permissions.canDeleteOriginalFiles && (
                <div className="pt-2 border-t border-linea space-y-2">
                  {isInUse ? (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                      <span>
                        Eliminación bloqueada: este archivo está asociado a {activeReferences.length}{' '}
                        registro(s). Quita primero la referencia desde el módulo correspondiente.
                      </span>
                    </div>
                  ) : !confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="w-full px-3 py-2 rounded-xl text-xs font-medium border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20 transition inline-flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Eliminar archivo permanentemente
                    </button>
                  ) : (
                    <div className="rounded-xl border border-red-500/50 bg-red-500/15 p-3 space-y-2.5">
                      <p className="text-xs text-red-200">
                        ¿Confirmas eliminar permanentemente <strong>{file.displayName}</strong> de
                        S3 y de la biblioteca? Esta acción quedará registrada en la bitácora de
                        seguridad.
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-3 py-1 rounded-lg text-xs text-muted hover:text-crema"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === 'delete'}
                          onClick={handleDelete}
                          className="px-3 py-1 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 inline-flex items-center gap-1.5"
                        >
                          {busyAction === 'delete' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Sí, eliminar de S3
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-linea bg-charcoal p-3.5 text-xs text-muted">
              La edición de metadatos, reemplazo y eliminación de archivos originales está
              reservada exclusivamente a usuarios <strong>SA</strong> y <strong>ADM</strong>.
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

