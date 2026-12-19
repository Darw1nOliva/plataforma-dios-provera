
/* eslint-disable @next/next/no-img-element */
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Folder,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  Search,
  LayoutGrid,
  List,
  RefreshCw,
  Eye,
  Download,
  Copy,
  Check,
  Lock,
  Globe,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Pencil,
  Info,
  ShieldAlert,
  Plus,
  X,
} from 'lucide-react';
import {
  buildPersistentFileRef,
  copyToClipboardSafe,
  createFileFolder,
  deleteFileFolder,
  downloadStoredFile,
  getSignedFileAccessUrl,
  listFileFolders,
  listStoredFiles,
  renameFileFolder,
} from '@/lib/files/fileManagerService';
import { ALLOWED_FILE_EXTENSIONS, formatFileSize } from '@/lib/files/fileValidation';
import {
  ROOT_FOLDER_ID,
  type AllowedFileExtension,
  type FileCategory,
  type FileFolderItem,
  type FilePermissions,
  type FileUsageFilter,
  type FileVisibility,
  type StoredFileItem,
} from '@/lib/files/types';
import { FileUploadDropzone } from './FileUploadDropzone';
import { FilePreviewModal } from './FilePreviewModal';
import { FileDetailsDrawer } from './FileDetailsDrawer';

interface FileManagerWorkspaceProps {
  permissions: FilePermissions;
}

interface FolderNode {
  folder: FileFolderItem;
  children: FolderNode[];
}

function buildFolderTree(folders: FileFolderItem[]): FolderNode[] {
  const map = new Map<string, FolderNode>();
  const roots: FolderNode[] = [];

  for (const folder of folders) {
    map.set(folder.folderId, { folder, children: [] });
  }

  for (const folder of folders) {
    const node = map.get(folder.folderId);
    if (!node) continue;
    const parent = folder.parentFolderId ? map.get(folder.parentFolderId) : undefined;
    if (parent && folder.parentFolderId !== ROOT_FOLDER_ID) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (nodes: FolderNode[]) => {
    nodes.sort((a, b) => a.folder.name.localeCompare(b.folder.name, 'es'));
    nodes.forEach((n) => sortNodes(n.children));
  };
  sortNodes(roots);

  return roots;
}

function FileCardThumbnail({ file }: { file: StoredFileItem }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (file.category !== 'IMAGE') return;
    let active = true;

    async function fetchThumb() {
      const res = await getSignedFileAccessUrl(file.fileId, 'PREVIEW');
      if (!active) return;
      if (res.ok && res.data?.url) {
        setThumbUrl(res.data.url);
        setFailed(false);
      } else {
        setFailed(true);
      }
    }

    void fetchThumb();
    return () => {
      active = false;
    };
  }, [file.fileId, file.version, file.category]);

  if (file.category === 'PDF') {
    return (
      <div className="w-full h-36 rounded-xl bg-red-500/10 border border-red-500/20 flex flex-col items-center justify-center gap-1.5 text-red-300">
        <FileText className="w-8 h-8" />
        <span className="text-[11px] font-mono uppercase">PDF</span>
      </div>
    );
  }

  if (file.category === 'CSV') {
    return (
      <div className="w-full h-36 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex flex-col items-center justify-center gap-1.5 text-emerald-300">
        <FileSpreadsheet className="w-8 h-8" />
        <span className="text-[11px] font-mono uppercase">CSV</span>
      </div>
    );
  }

  if (!thumbUrl || failed) {
    return (
      <div className="w-full h-36 rounded-xl bg-charcoal border border-linea flex flex-col items-center justify-center gap-1.5 text-muted">
        <ImageIcon className="w-7 h-7" />
        <span className="text-[11px] font-mono uppercase">.{file.extension}</span>
      </div>
    );
  }

  return (
    <div className="w-full h-36 rounded-xl bg-charcoal border border-linea overflow-hidden flex items-center justify-center p-1.5">
      <img
        src={thumbUrl}
        alt={file.displayName}
        loading="lazy"
        onError={() => setFailed(true)}
        className="max-h-full max-w-full object-contain rounded-lg"
      />
    </div>
  );
}

export function FileManagerWorkspace({ permissions }: FileManagerWorkspaceProps) {
  // Carpetas
  const [folders, setFolders] = useState<FileFolderItem[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('ALL');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderName, setRenameFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);

  // Archivos y filtros
  const [files, setFiles] = useState<StoredFileItem[]>([]);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showUploader, setShowUploader] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FileCategory | 'ALL'>('ALL');
  const [extensionFilter, setExtensionFilter] = useState<AllowedFileExtension | 'ALL'>('ALL');
  const [visibilityFilter, setVisibilityFilter] = useState<FileVisibility | 'ALL'>('ALL');
  const [usageFilter, setUsageFilter] = useState<FileUsageFilter>('ALL');

  // Modales y estado de feedback
  const [previewFile, setPreviewFile] = useState<StoredFileItem | null>(null);
  const [detailsFile, setDetailsFile] = useState<StoredFileItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);

  const currentFolder = useMemo(
    () => folders.find((f) => f.folderId === selectedFolderId) ?? null,
    [folders, selectedFolderId]
  );

  const breadcrumbs = useMemo(() => {
    const trail: FileFolderItem[] = [];
    let cursor = currentFolder;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.folderId)) {
      seen.add(cursor.folderId);
      trail.unshift(cursor);
      cursor =
        cursor.parentFolderId && cursor.parentFolderId !== ROOT_FOLDER_ID
          ? folders.find((f) => f.folderId === cursor?.parentFolderId) ?? null
          : null;
    }
    return trail;
  }, [currentFolder, folders]);

  const loadFolders = useCallback(async () => {
    const res = await listFileFolders();
    if (res.ok && res.data) {
      setFolders(res.data);
    }
  }, []);

  const loadFiles = useCallback(
    async (options?: { append?: boolean; cursor?: string | null }) => {
      const append = Boolean(options?.append);
      if (append) {
        setLoadingMore(true);
      } else {
        setLoadingFiles(true);
      }

      try {
        const res = await listStoredFiles({
          folderId: selectedFolderId === 'ALL' ? undefined : selectedFolderId,
          category: categoryFilter,
          extension: extensionFilter,
          visibility: visibilityFilter,
          usageFilter,
          search: appliedSearch,
          limit: 24,
          nextToken: append ? options?.cursor ?? null : null,
        });

        if (!res.ok || !res.data) {
          setBanner({ type: 'err', text: res.message });
          return;
        }

        if (append) {
          setFiles((prev) => {
            const existingIds = new Set(prev.map((i) => i.fileId));
            const uniqueNew = res.data!.items.filter((i) => !existingIds.has(i.fileId));
            return [...prev, ...uniqueNew];
          });
        } else {
          setFiles(res.data.items);
        }
        setNextToken(res.data.nextToken);
      } finally {
        setLoadingFiles(false);
        setLoadingMore(false);
      }
    },
    [
      selectedFolderId,
      categoryFilter,
      extensionFilter,
      visibilityFilter,
      usageFilter,
      appliedSearch,
    ]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadFolders();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadFolders]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadFiles();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadFiles]);

  // Debounce suave para búsqueda
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(searchInput.trim());
    }, 320);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (name.length < 2) return;
    setFolderBusy(true);
    setBanner(null);
    try {
      const parentFolderId =
        selectedFolderId === 'ALL' || selectedFolderId === ROOT_FOLDER_ID
          ? ROOT_FOLDER_ID
          : selectedFolderId;

      const res = await createFileFolder({ name, parentFolderId });
      if (!res.ok) {
        setBanner({ type: 'err', text: res.message });
        return;
      }
      setNewFolderName('');
      setShowNewFolderInput(false);
      setBanner({ type: 'ok', text: res.message });
      await loadFolders();
    } finally {
      setFolderBusy(false);
    }
  };

  const handleRenameFolder = async () => {
    if (!renamingFolderId || renameFolderName.trim().length < 2) return;
    setFolderBusy(true);
    setBanner(null);
    try {
      const res = await renameFileFolder({
        folderId: renamingFolderId,
        name: renameFolderName.trim(),
      });
      if (!res.ok) {
        setBanner({ type: 'err', text: res.message });
        return;
      }
      setRenamingFolderId(null);
      setRenameFolderName('');
      setBanner({ type: 'ok', text: res.message });
      await loadFolders();
    } finally {
      setFolderBusy(false);
    }
  };

  const handleDeleteFolder = async (folder: FileFolderItem) => {
    setFolderBusy(true);
    setBanner(null);
    try {
      const res = await deleteFileFolder(folder.folderId);
      if (!res.ok) {
        setBanner({ type: 'err', text: res.message });
        return;
      }
      if (selectedFolderId === folder.folderId) {
        setSelectedFolderId('ALL');
      }
      setBanner({ type: 'ok', text: res.message });
      await loadFolders();
    } finally {
      setFolderBusy(false);
    }
  };

  const handleQuickCopy = async (file: StoredFileItem) => {
    const ok = await copyToClipboardSafe(buildPersistentFileRef(file.fileId));
    if (ok) {
      setCopiedId(file.fileId);
      setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const handleQuickDownload = async (file: StoredFileItem) => {
    const res = await downloadStoredFile(file.fileId, file.originalName);
    if (!res.ok) {
      setBanner({ type: 'err', text: res.message });
    }
  };

  // Estadísticas rápidas del listado visible
  const stats = useMemo(() => {
    const totalBytes = files.reduce((acc, item) => acc + item.sizeBytes, 0);
    const privateCount = files.filter((i) => i.visibility === 'PRIVATE').length;
    const inUseCount = files.filter((i) => i.referenceCount > 0).length;
    return { total: files.length, totalBytes, privateCount, inUseCount };
  }, [files]);

  const renderFolderNode = (node: FolderNode, depth = 0) => {
    const isSelected = selectedFolderId === node.folder.folderId;
    return (
      <div key={node.folder.folderId}>
        <button
          type="button"
          onClick={() => setSelectedFolderId(node.folder.folderId)}
          style={{ paddingLeft: `${12 + depth * 14}px` }}
          className={`w-full pr-2.5 py-1.5 rounded-lg text-left text-xs flex items-center gap-2 transition ${
            isSelected
              ? 'bg-accent-soft text-accent font-medium border border-accent/40'
              : 'text-warm hover:bg-charcoal border border-transparent'
          }`}
        >
          {isSelected ? (
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Folder className="w-3.5 h-3.5 shrink-0 text-muted" />
          )}
          <span className="truncate">{node.folder.name}</span>
        </button>
        {node.children.length > 0 && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => renderFolderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="eyebrow">Biblioteca Institucional Segura · S3 Privado por Defecto</p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-crema">
            Administrador de Archivos
          </h1>
          <p className="text-sm text-muted max-w-2xl">
            Centraliza imágenes, logotipos, documentos PDF y hojas CSV con validación real en
            servidor, organización por carpetas y control de asociaciones por módulo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.isReadOnlyAudit && (
            <span className="px-3 py-1.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              Modo Auditoría · Solo Lectura
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              void loadFolders();
              void loadFiles();
            }}
            className="px-3 py-2 rounded-xl text-xs font-medium border border-linea bg-tinta2 text-warm hover:text-crema hover:border-accent/60 transition inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          {permissions.canUploadFiles && (
            <button
              type="button"
              onClick={() => setShowUploader((prev) => !prev)}
              className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium bg-accent-soft text-accent border border-accent hover:opacity-90 transition inline-flex items-center gap-1.5"
            >
              {showUploader ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {showUploader ? 'Ocultar cargador' : 'Subir archivos'}
            </button>
          )}
        </div>
      </div>

      {/* KPIs rápidos */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-linea bg-tinta2/80 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">Archivos visibles</p>
          <p className="text-xl font-semibold text-crema mt-0.5">{stats.total}</p>
        </div>
        <div className="rounded-xl border border-linea bg-tinta2/80 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">Privados (URL firmada)</p>
          <p className="text-xl font-semibold text-amber-300 mt-0.5">{stats.privateCount}</p>
        </div>
        <div className="rounded-xl border border-linea bg-tinta2/80 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">Asociados al CMS</p>
          <p className="text-xl font-semibold text-accent mt-0.5">{stats.inUseCount}</p>
        </div>
        <div className="rounded-xl border border-linea bg-tinta2/80 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">Volumen en vista</p>
          <p className="text-xl font-semibold text-crema mt-0.5">
            {formatFileSize(stats.totalBytes)}
          </p>
        </div>
      </div>

      {/* Mensaje de notificación */}
      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-red-500/40 bg-red-500/10 text-red-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Descartar aviso"
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Zona de subida individual y múltiple */}
      {showUploader && permissions.canUploadFiles && (
        <FileUploadDropzone
          folders={folders}
          defaultFolderId={
            selectedFolderId === 'ALL' ? ROOT_FOLDER_ID : selectedFolderId
          }
          defaultVisibility="PRIVATE"
          onUploadComplete={() => {
            void loadFiles();
          }}
        />
      )}

      {/* Layout principal: Árbol de carpetas + Contenido */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-start">
        {/* Panel lateral de carpetas */}
        <aside className="rounded-2xl border border-linea bg-tinta2/80 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-warm">
              Carpetas
            </h2>
            {permissions.canCreateFolders && (
              <button
                type="button"
                onClick={() => setShowNewFolderInput((v) => !v)}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-charcoal border border-linea text-accent hover:border-accent/60 transition inline-flex items-center gap-1"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Nueva
              </button>
            )}
          </div>

          {showNewFolderInput && permissions.canCreateFolders && (
            <div className="rounded-xl border border-linea bg-charcoal p-2.5 space-y-2">
              <p className="text-[11px] text-muted">
                Crear dentro de:{' '}
                <span className="text-crema font-mono">
                  {currentFolder ? currentFolder.path : '/'}
                </span>
              </p>
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateFolder();
                }}
                placeholder="Ej. Ministerios, Actas 2026..."
                maxLength={60}
                className="w-full rounded-lg border border-linea bg-tinta2 px-2.5 py-1.5 text-xs text-crema focus:outline-none focus:border-accent"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowNewFolderInput(false);
                    setNewFolderName('');
                  }}
                  className="px-2 py-1 text-[11px] text-muted hover:text-crema"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={folderBusy || newFolderName.trim().length < 2}
                  onClick={handleCreateFolder}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-accent-soft text-accent border border-accent/50 disabled:opacity-50"
                >
                  Crear
                </button>
              </div>
            </div>
          )}

          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setSelectedFolderId('ALL')}
              className={`w-full px-3 py-1.5 rounded-lg text-left text-xs flex items-center gap-2 transition ${
                selectedFolderId === 'ALL'
                  ? 'bg-accent-soft text-accent font-medium border border-accent/40'
                  : 'text-warm hover:bg-charcoal border border-transparent'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Todos los archivos</span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedFolderId(ROOT_FOLDER_ID)}
              className={`w-full px-3 py-1.5 rounded-lg text-left text-xs flex items-center gap-2 transition ${
                selectedFolderId === ROOT_FOLDER_ID
                  ? 'bg-accent-soft text-accent font-medium border border-accent/40'
                  : 'text-warm hover:bg-charcoal border border-transparent'
              }`}
            >
              <Folder className="w-3.5 h-3.5 shrink-0 text-muted" />
              <span>Raíz (/)</span>
            </button>

            <div className="pt-1 border-t border-linea/70 space-y-0.5 max-h-[420px] overflow-y-auto">
              {folderTree.length === 0 ? (
                <p className="text-[11px] text-muted px-3 py-2">
                  Aún no hay subcarpetas creadas.
                </p>
              ) : (
                folderTree.map((node) => renderFolderNode(node))
              )}
            </div>
          </div>

          {/* Gestión de carpeta activa (solo SA y ADM) */}
          {currentFolder && permissions.canManageFolders && (
            <div className="pt-2.5 border-t border-linea space-y-2">
              <p className="text-[11px] text-muted truncate">
                Carpeta activa: <strong className="text-crema">{currentFolder.name}</strong>
              </p>

              {renamingFolderId === currentFolder.folderId ? (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={renameFolderName}
                    onChange={(e) => setRenameFolderName(e.target.value)}
                    maxLength={60}
                    className="w-full rounded-lg border border-linea bg-charcoal px-2.5 py-1 text-xs text-crema focus:outline-none focus:border-accent"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRenamingFolderId(null)}
                      className="text-[11px] text-muted hover:text-crema px-2 py-1"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={folderBusy || renameFolderName.trim().length < 2}
                      onClick={handleRenameFolder}
                      className="text-[11px] px-2.5 py-1 rounded-lg bg-accent-soft text-accent border border-accent/50"
                    >
                      Guardar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingFolderId(currentFolder.folderId);
                      setRenameFolderName(currentFolder.name);
                    }}
                    className="flex-1 px-2 py-1.5 rounded-lg text-[11px] border border-linea bg-charcoal text-warm hover:text-crema inline-flex items-center justify-center gap-1"
                  >
                    <Pencil className="w-3 h-3" />
                    Renombrar
                  </button>
                  <button
                    type="button"
                    disabled={folderBusy}
                    onClick={() => void handleDeleteFolder(currentFolder)}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20 inline-flex items-center justify-center gap-1"
                    title="Eliminar carpeta vacía"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Área derecha: breadcrumbs, filtros y catálogo */}
        <section className="space-y-4 min-w-0">
          {/* Breadcrumbs + selector de vista */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-linea bg-tinta2/70 px-3.5 py-2.5">
            <nav aria-label="Ruta de carpeta" className="flex flex-wrap items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => setSelectedFolderId('ALL')}
                className={`hover:text-accent transition ${
                  selectedFolderId === 'ALL' ? 'text-accent font-medium' : 'text-muted'
                }`}
              >
                Biblioteca
              </button>
              {selectedFolderId === ROOT_FOLDER_ID && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-muted" />
                  <span className="text-crema font-medium">Raíz (/)</span>
                </>
              )}
              {breadcrumbs.map((crumb) => (
                <span key={crumb.folderId} className="inline-flex items-center gap-1">
                  <ChevronRight className="w-3.5 h-3.5 text-muted" />
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId(crumb.folderId)}
                    className={`hover:text-accent transition ${
                      crumb.folderId === selectedFolderId
                        ? 'text-crema font-medium'
                        : 'text-muted'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </nav>

            <div className="inline-flex rounded-lg border border-linea bg-charcoal p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Vista en cuadrícula"
                className={`p-1.5 rounded-md transition ${
                  viewMode === 'grid'
                    ? 'bg-accent-soft text-accent'
                    : 'text-muted hover:text-crema'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="Vista en lista"
                className={`p-1.5 rounded-md transition ${
                  viewMode === 'list'
                    ? 'bg-accent-soft text-accent'
                    : 'text-muted hover:text-crema'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Barra de búsqueda y filtros */}
          <div className="rounded-2xl border border-linea bg-tinta2/80 p-3.5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
            <div className="relative sm:col-span-2 xl:col-span-1">
              <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Buscar por nombre..."
                className="w-full rounded-xl border border-linea bg-charcoal pl-8 pr-3 py-2 text-xs text-crema focus:outline-none focus:border-accent"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as FileCategory | 'ALL')}
              className="rounded-xl border border-linea bg-charcoal px-3 py-2 text-xs text-crema focus:outline-none focus:border-accent"
            >
              <option value="ALL">Categoría: Todas</option>
              <option value="IMAGE">Imágenes</option>
              <option value="PDF">Documentos PDF</option>
              <option value="CSV">Tablas CSV</option>
            </select>

            <select
              value={extensionFilter}
              onChange={(e) => setExtensionFilter(e.target.value as AllowedFileExtension | 'ALL')}
              className="rounded-xl border border-linea bg-charcoal px-3 py-2 text-xs text-crema focus:outline-none focus:border-accent"
            >
              <option value="ALL">Formato: Todos</option>
              {ALLOWED_FILE_EXTENSIONS.map((ext) => (
                <option key={ext} value={ext}>
                  .{ext.toUpperCase()}
                </option>
              ))}
            </select>

            <select
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value as FileVisibility | 'ALL')}
              className="rounded-xl border border-linea bg-charcoal px-3 py-2 text-xs text-crema focus:outline-none focus:border-accent"
            >
              <option value="ALL">Visibilidad: Todas</option>
              <option value="PRIVATE">Privado</option>
              <option value="PUBLIC_PORTAL">Público del Portal</option>
            </select>

            <select
              value={usageFilter}
              onChange={(e) => setUsageFilter(e.target.value as FileUsageFilter)}
              className="rounded-xl border border-linea bg-charcoal px-3 py-2 text-xs text-crema focus:outline-none focus:border-accent"
            >
              <option value="ALL">Uso: Todos</option>
              <option value="IN_USE">En uso en módulos</option>
              <option value="UNUSED">Sin uso</option>
            </select>
          </div>

          {/* Catálogo de archivos */}
          {loadingFiles ? (
            <div className="rounded-2xl border border-linea bg-tinta2/60 py-16 flex flex-col items-center justify-center gap-2 text-muted">
              <Loader2 className="w-7 h-7 text-accent animate-spin" />
              <p className="text-xs">Cargando biblioteca institucional...</p>
            </div>
          ) : files.length === 0 ? (
            <div className="rounded-2xl border border-linea bg-tinta2/60 py-14 px-6 text-center space-y-2">
              <p className="text-sm font-medium text-crema">No se encontraron archivos</p>
              <p className="text-xs text-muted">
                Ajusta los filtros o sube nuevos archivos a esta carpeta.
              </p>
              {permissions.canUploadFiles && !showUploader && (
                <button
                  type="button"
                  onClick={() => setShowUploader(true)}
                  className="mt-2 px-4 py-2 rounded-xl text-xs font-medium bg-accent-soft text-accent border border-accent/60 hover:opacity-90 transition inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Subir primer archivo
                </button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {files.map((file) => (
                <article
                  key={file.fileId}
                  className="rounded-2xl border border-linea bg-tinta2/85 p-3.5 flex flex-col gap-3 hover:border-accent/50 transition"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewFile(file)}
                    className="block w-full text-left focus:outline-none"
                    title="Abrir vista previa"
                  >
                    <FileCardThumbnail file={file} />
                  </button>

                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3
                        className="text-sm font-medium text-crema truncate"
                        title={file.displayName}
                      >
                        {file.displayName}
                      </h3>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-charcoal border border-linea text-warm shrink-0">
                        .{file.extension}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <span>{formatFileSize(file.sizeBytes)}</span>
                      <span>·</span>
                      <span className="font-mono truncate max-w-[130px]">{file.folderPath}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full ${
                          file.visibility === 'PUBLIC_PORTAL'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {file.visibility === 'PUBLIC_PORTAL' ? (
                          <Globe className="w-2.5 h-2.5" />
                        ) : (
                          <Lock className="w-2.5 h-2.5" />
                        )}
                        {file.visibility === 'PUBLIC_PORTAL' ? 'Público' : 'Privado'}
                      </span>

                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full border ${
                          file.referenceCount > 0
                            ? 'bg-accent-soft text-accent border-accent/40'
                            : 'bg-charcoal text-muted border-linea'
                        }`}
                      >
                        {file.referenceCount > 0
                          ? `En uso (${file.referenceCount})`
                          : 'Sin uso'}
                      </span>
                    </div>
                  </div>

                  {/* Acciones de tarjeta */}
                  <div className="pt-2 border-t border-linea flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        title="Vista previa"
                        className="p-1.5 rounded-lg border border-linea bg-charcoal text-warm hover:text-accent hover:border-accent/60 transition"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQuickDownload(file)}
                        title="Descargar"
                        className="p-1.5 rounded-lg border border-linea bg-charcoal text-warm hover:text-crema hover:border-accent/60 transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQuickCopy(file)}
                        title="Copiar referencia persistente"
                        className="p-1.5 rounded-lg border border-linea bg-charcoal text-warm hover:text-crema hover:border-accent/60 transition"
                      >
                        {copiedId === file.fileId ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDetailsFile(file)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-linea bg-charcoal text-crema hover:border-accent/60 transition inline-flex items-center gap-1"
                    >
                      <Info className="w-3.5 h-3.5 text-accent" />
                      Detalles
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-linea bg-tinta2/85 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-charcoal border-b border-linea text-muted">
                  <tr>
                    <th className="px-4 py-3 font-medium">Archivo</th>
                    <th className="px-3 py-3 font-medium">Carpeta</th>
                    <th className="px-3 py-3 font-medium">Formato</th>
                    <th className="px-3 py-3 font-medium">Tamaño</th>
                    <th className="px-3 py-3 font-medium">Acceso</th>
                    <th className="px-3 py-3 font-medium">Uso</th>
                    <th className="px-4 py-3 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-linea">
                  {files.map((file) => (
                    <tr key={file.fileId} className="hover:bg-charcoal/50">
                      <td className="px-4 py-2.5 max-w-[240px]">
                        <button
                          type="button"
                          onClick={() => setDetailsFile(file)}
                          className="font-medium text-crema hover:text-accent truncate block text-left w-full"
                        >
                          {file.displayName}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-muted">{file.folderPath}</td>
                      <td className="px-3 py-2.5 font-mono uppercase text-warm">
                        .{file.extension}
                      </td>
                      <td className="px-3 py-2.5 text-warm whitespace-nowrap">
                        {formatFileSize(file.sizeBytes)}
                      </td>
                      <td className="px-3 py-2.5">
                        {file.visibility === 'PUBLIC_PORTAL' ? (
                          <span className="text-emerald-300">Público</span>
                        ) : (
                          <span className="text-amber-300">Privado</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {file.referenceCount > 0 ? (
                          <span className="text-accent">En uso ({file.referenceCount})</span>
                        ) : (
                          <span className="text-muted">Sin uso</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => setPreviewFile(file)}
                          className="p-1.5 rounded-lg border border-linea bg-charcoal text-warm hover:text-accent"
                          title="Vista previa"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickDownload(file)}
                          className="p-1.5 rounded-lg border border-linea bg-charcoal text-warm hover:text-crema"
                          title="Descargar"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailsFile(file)}
                          className="px-2.5 py-1 rounded-lg border border-linea bg-charcoal text-crema hover:border-accent/60"
                        >
                          Detalles
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Paginación por cursor */}
          {nextToken && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadFiles({ append: true, cursor: nextToken })}
                className="px-5 py-2 rounded-xl text-xs font-medium border border-linea bg-tinta2 text-crema hover:border-accent/60 transition inline-flex items-center gap-2 disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Cargar más archivos
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Modal de vista previa segura */}
      <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />

      {/* Panel lateral de detalles, edición, reemplazo y eliminación */}
      <FileDetailsDrawer
        file={detailsFile}
        folders={folders}
        permissions={permissions}
        onClose={() => setDetailsFile(null)}
        onPreview={(f) => setPreviewFile(f)}
        onUpdated={(updated) => {
          setFiles((prev) => prev.map((item) => (item.fileId === updated.fileId ? updated : item)));
          setDetailsFile(updated);
        }}
        onDeleted={(deletedId) => {
          setFiles((prev) => prev.filter((item) => item.fileId !== deletedId));
          setDetailsFile(null);
          setBanner({ type: 'ok', text: 'Archivo eliminado de S3 y de la biblioteca.' });
        }}
      />
    </div>
  );
}

