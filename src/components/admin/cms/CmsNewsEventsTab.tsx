/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Newspaper,
  Pin,
  Archive,
  RotateCcw,
  Trash2,
  Calendar,
  Building2,
  CheckCircle2,
  AlertTriangle,
  Send,
  ExternalLink,
  Paperclip,
  Palette,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import { EntityFileField } from '@/components/shared/EntityFileField';
import type { MinistryRecord, NewsEventRecord } from '@/lib/cms/types';
import { INITIAL_NEWS_CATEGORIES, matchesUserDepartment } from '@/lib/cms/defaults';
import { resolveMediaUrl } from '@/lib/cms/media';
import {
  downloadStoredFile,
  syncEntityFileReference,
  unlinkEntityFileReference,
} from '@/lib/files/fileManagerService';
import { isValidCanvaResourceUrl } from '@/lib/files/fileValidation';
import { formatHondurasDateTime } from '@/lib/security/formatters';

interface CmsNewsEventsTabProps {
  newsList: NewsEventRecord[];
  ministries: MinistryRecord[];
  savedCategories: string[];
  onRefresh: () => Promise<void>;
}

export function CmsNewsEventsTab({
  newsList,
  ministries,
  savedCategories,
  onRefresh,
}: CmsNewsEventsTabProps) {
  const { session } = useAuth();

  // Formulario compacto (lg:col-span-5) — Sección 2.6
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Noticia');
  const [eventDate, setEventDate] = useState('');
  const [ministryId, setMinistryId] = useState('');
  const [summary, setSummary] = useState('');
  const [imageFileId, setImageFileId] = useState<string | null>(null);
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [attachmentFileId, setAttachmentFileId] = useState<string | null>(null);
  const [canvaUrl, setCanvaUrl] = useState('');
  const [isPinned, setIsPinned] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [imagePreviews, setImagePreviews] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isCentralAdmin = session?.baseRole === 'SA' || session?.baseRole === 'ADM';
  const canPinPriority = isCentralAdmin || session?.baseRole === 'LIDER';
  const userDepartmentId = session?.departmentId ?? null;
  const isSpecialEvent = category.trim().toLowerCase() === 'evento especial';

  const canvaInvalid = canvaUrl.trim().length > 0 && !isValidCanvaResourceUrl(canvaUrl);

  const categoryOptions = useMemo(() => {
    const merged = [...INITIAL_NEWS_CATEGORIES, ...savedCategories];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const item of merged) {
      const clean = item.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(clean);
      }
    }
    return unique;
  }, [savedCategories]);

  const availableMinistries = useMemo(() => {
    const active = ministries.filter((m) => m.status === 'ACTIVE');
    if (isCentralAdmin) return active;
    if (!userDepartmentId) return [];
    return active.filter((m) => matchesUserDepartment(userDepartmentId, m));
  }, [ministries, isCentralAdmin, userDepartmentId]);

  const orderedNews = useMemo(() => {
    return [...newsList].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'PUBLISHED' ? -1 : 1;
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
    });
  }, [newsList]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const nextMap: Record<string, string> = {};
      await Promise.all(
        orderedNews.map(async (item) => {
          if (!item.imageFileId && !item.imageKey && !item.imageUrl) return;
          const resolved = await resolveMediaUrl({
            fileId: item.imageFileId ?? null,
            key: item.imageKey ?? null,
            url: item.imageUrl ?? null,
            preferAuthenticated: true,
          });
          if (resolved) nextMap[item.id] = resolved;
        })
      );
      if (!cancelled) setImagePreviews(nextMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [orderedNews]);

  const handlePublish = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageNews) return;

    const cleanCategory = category.trim();
    const cleanCanvaUrl = canvaUrl.trim();

    if (isSpecialEvent && !eventDate) {
      setFeedback({
        type: 'error',
        text: 'La fecha del evento es obligatoria cuando la categoría es «Evento especial».',
      });
      return;
    }

    if (cleanCanvaUrl && !isValidCanvaResourceUrl(cleanCanvaUrl)) {
      setFeedback({
        type: 'error',
        text: 'El enlace de Recurso Canva debe iniciar con https:// y pertenecer a canva.com o canva.site.',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const resolvedMinId =
        ministryId || (!isCentralAdmin && availableMinistries[0] ? availableMinistries[0].id : '');

      const { data, errors } = await client.mutations.publishNewsEvent({
        title: title.trim(),
        category: cleanCategory,
        eventDate: isSpecialEvent ? eventDate : undefined,
        ministryId: resolvedMinId || undefined,
        summary: summary.trim(),
        imageFileId: imageFileId ?? undefined,
        imageKey: !imageFileId ? imageKey ?? undefined : undefined,
        attachmentFileId: attachmentFileId ?? undefined,
        canvaUrl: cleanCanvaUrl || undefined,
        isPinned: canPinPriority ? isPinned : false,
      });

      if (errors?.length || !data?.ok) {
        setFeedback({
          type: 'error',
          text: errors?.[0]?.message ?? data?.message ?? 'No se pudo publicar la noticia o evento.',
        });
        return;
      }

      // Registra asociaciones en FileReference para proteger archivos en uso
      const createdId = data.itemId;
      const targetModule = isSpecialEvent ? 'EVENT' : 'NEWS_NOTICE';
      if (createdId) {
        const refCalls: Array<Promise<unknown>> = [];
        if (imageFileId) {
          refCalls.push(
            syncEntityFileReference({
              module: targetModule,
              entityType: 'NewsEvent',
              entityId: createdId,
              fieldName: 'imageFileId',
              entityLabel: title.trim(),
              fileId: imageFileId,
            })
          );
        }
        if (attachmentFileId) {
          refCalls.push(
            syncEntityFileReference({
              module: targetModule,
              entityType: 'NewsEvent',
              entityId: createdId,
              fieldName: 'attachmentFileId',
              entityLabel: title.trim(),
              fileId: attachmentFileId,
            })
          );
        }
        if (refCalls.length > 0) {
          await Promise.allSettled(refCalls);
        }
      }

      setTitle('');
      setCategory('Noticia');
      setEventDate('');
      setMinistryId('');
      setSummary('');
      setImageFileId(null);
      setImageKey(null);
      setAttachmentFileId(null);
      setCanvaUrl('');
      setIsPinned(false);
      setFeedback({ type: 'success', text: data.message });
      await onRefresh();
    } catch (err) {
      console.error('[PUBLISH_NEWS_ERROR]', err);
      setFeedback({
        type: 'error',
        text: 'Error de conexión al publicar en el sitio público.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateState = async (
    item: NewsEventRecord,
    patch: { status?: 'PUBLISHED' | 'ARCHIVED'; isPinned?: boolean }
  ) => {
    setBusyId(item.id);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const { data, errors } = await client.mutations.updateNewsEventState({
        newsId: item.id,
        status: patch.status,
        isPinned: patch.isPinned,
      });

      if (errors?.length || !data?.ok) {
        setFeedback({
          type: 'error',
          text: errors?.[0]?.message ?? data?.message ?? 'No se pudo actualizar la publicación.',
        });
        return;
      }

      setFeedback({ type: 'success', text: data.message });
      await onRefresh();
    } catch (err) {
      console.error('[UPDATE_NEWS_ERROR]', err);
      setFeedback({ type: 'error', text: 'Error al actualizar la publicación.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteNews = async (item: NewsEventRecord) => {
    setBusyId(item.id);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const { data, errors } = await client.mutations.removeNewsEvent({ newsId: item.id });
      if (errors?.length || !data?.ok) {
        setFeedback({
          type: 'error',
          text: errors?.[0]?.message ?? data?.message ?? 'No se pudo eliminar la publicación.',
        });
        return;
      }

      // Desvincula referencias asociadas sin afectar los archivos originales en S3
      const targetModule =
        item.category.trim().toLowerCase() === 'evento especial' ? 'EVENT' : 'NEWS_NOTICE';
      const unlinkCalls: Array<Promise<unknown>> = [];
      if (item.imageFileId) {
        unlinkCalls.push(
          unlinkEntityFileReference({
            module: targetModule,
            entityType: 'NewsEvent',
            entityId: item.id,
            fieldName: 'imageFileId',
            entityLabel: item.title,
          })
        );
      }
      if (item.attachmentFileId) {
        unlinkCalls.push(
          unlinkEntityFileReference({
            module: targetModule,
            entityType: 'NewsEvent',
            entityId: item.id,
            fieldName: 'attachmentFileId',
            entityLabel: item.title,
          })
        );
      }
      if (unlinkCalls.length > 0) {
        await Promise.allSettled(unlinkCalls);
      }

      setConfirmDeleteId(null);
      setFeedback({ type: 'success', text: data.message });
      await onRefresh();
    } catch (err) {
      console.error('[DELETE_NEWS_ERROR]', err);
      setFeedback({ type: 'error', text: 'Error al eliminar la publicación.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadAttachment = async (item: NewsEventRecord) => {
    if (!item.attachmentFileId) return;
    setDownloadingId(item.id);
    try {
      const res = await downloadStoredFile(item.attachmentFileId);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.message });
      }
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Sección 2.6 · Comunicados, Avisos, Próximos Eventos y Recursos Canva</p>
        <h2 className="font-serif text-2xl sm:text-3xl text-crema mt-1">
          Menú de Noticias y Próximos Eventos
        </h2>
        <p className="text-xs text-muted mt-0.5">
          Autorizado para SA, ADM, LIDER (en su departamento) y OP con capacidad{' '}
          <strong className="text-accent">✦ MED</strong>. Toda publicación guarda autoría
          verificada en servidor.
        </p>
      </div>

      {feedback && (
        <div
          className={`rounded-2xl p-3.5 border flex items-start gap-2 text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 [[data-theme=light]_&]:text-emerald-800'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-300 [[data-theme=light]_&]:text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Formulario Compacto — lg:col-span-5 */}
        <form
          onSubmit={handlePublish}
          className="lg:col-span-5 editorial-card-static rounded-3xl p-4 sm:p-6 space-y-3.5"
        >
          <div className="flex items-center gap-2">
            <Newspaper className="w-4 h-4 text-accent" />
            <h3 className="font-serif text-xl sm:text-2xl text-crema">
              Publicar noticia o evento
            </h3>
          </div>

          {/* 1. Titular * */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-warm">Titular *</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Vigilia Congregacional de Oración"
              className="admin-input"
            />
          </div>

          {/* 2. Categoría * */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-warm">Categoría *</label>
            <input
              type="text"
              required
              list="cms-news-categories-datalist"
              maxLength={60}
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                if (e.target.value.trim().toLowerCase() !== 'evento especial') {
                  setEventDate('');
                }
              }}
              placeholder="Noticia o escribe una nueva categoría..."
              className="admin-input"
            />
            <datalist id="cms-news-categories-datalist">
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>

            <div className="flex flex-wrap gap-1 pt-0.5">
              {categoryOptions.slice(0, 6).map((cat) => {
                const selected = category.trim().toLowerCase() === cat.toLowerCase();
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategory(cat);
                      if (cat.toLowerCase() !== 'evento especial') {
                        setEventDate('');
                      }
                    }}
                    className={`px-2.5 py-0.5 rounded-full text-[10px] border transition ${
                      selected
                        ? 'bg-accent text-white border-accent font-semibold'
                        : 'bg-surface border-linea text-muted hover:text-crema'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Fecha del evento (solo Evento especial) */}
          {isSpecialEvent && (
            <div className="space-y-1 rounded-2xl p-3 bg-accent-soft/50 border border-accent">
              <label className="text-xs font-semibold text-crema flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-accent" />
                Fecha del evento *
              </label>
              <input
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="admin-input"
              />
            </div>
          )}

          {/* 4. Ministerio o Departamento de origen */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-warm">
              Ministerio o Departamento de origen
            </label>
            {availableMinistries.length === 0 ? (
              <div className="rounded-2xl px-3.5 py-2.5 bg-surface border border-linea text-xs text-muted">
                {isCentralAdmin
                  ? 'No hay ministerios o departamentos registrados'
                  : session?.departmentId
                    ? `Departamento asignado: ${session.departmentId}`
                    : 'No hay ministerios o departamentos registrados'}
              </div>
            ) : (
              <select
                value={
                  isCentralAdmin
                    ? ministryId
                    : availableMinistries[0]?.id ?? ''
                }
                disabled={!isCentralAdmin}
                onChange={(e) => setMinistryId(e.target.value)}
                className="admin-input disabled:opacity-75"
              >
                {isCentralAdmin && (
                  <option value="">General / Toda la congregación (Opcional)</option>
                )}
                {availableMinistries.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* 5. Descripción breve * */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-warm">Descripción breve *</label>
            <textarea
              required
              rows={2}
              minLength={6}
              maxLength={600}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Detalles clave de la noticia, evento o aviso..."
              className="admin-input"
            />
          </div>

          {/* 6. Imagen principal (Biblioteca / Subida directa) */}
          <EntityFileField
            label="Imagen principal (Opcional)"
            helperText="Afiche o fotografía del evento/noticia (SVG, JPG, PNG o WebP)."
            value={{
              fileId: imageFileId,
              storageKey: imageKey,
              externalUrl: null,
            }}
            onChange={(next) => {
              setImageFileId(next.fileId);
              setImageKey(next.storageKey);
            }}
            allowedCategories={['IMAGE']}
            defaultUploadVisibility="PUBLIC_PORTAL"
            publicPortalField
            removeButtonLabel="Quitar imagen"
            disabled={submitting}
            compact
          />

          {/* 7. Documento adjunto opcional (PDF o CSV) */}
          <EntityFileField
            label="Documento adjunto (Opcional · PDF / CSV)"
            helperText="Programa, circular, hoja informativa o listado desde la biblioteca."
            value={{
              fileId: attachmentFileId,
              storageKey: null,
              externalUrl: null,
            }}
            onChange={(next) => {
              setAttachmentFileId(next.fileId);
            }}
            allowedCategories={['PDF', 'CSV']}
            defaultUploadVisibility="PUBLIC_PORTAL"
            publicPortalField
            removeButtonLabel="Quitar adjunto"
            disabled={submitting}
            compact
          />

          {/* 8. Enlace de Recurso Canva (Validación anti-SSRF) */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-warm flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-accent" />
              Enlace de Recurso Canva (Opcional)
            </label>
            <input
              type="url"
              maxLength={512}
              value={canvaUrl}
              onChange={(e) => setCanvaUrl(e.target.value)}
              placeholder="https://www.canva.com/design/..."
              className="admin-input text-xs"
            />
            {canvaInvalid && (
              <p className="text-[11px] text-rose-400 [[data-theme=light]_&]:text-rose-700">
                Solo se permiten enlaces <code>https://</code> de <code>canva.com</code> o{' '}
                <code>canva.site</code>.
              </p>
            )}
          </div>

          {/* 9. Fijar como aviso prioritario */}
          {canPinPriority && (
            <label className="flex items-center gap-2.5 p-2.5 rounded-2xl border border-linea bg-surface cursor-pointer text-xs text-warm">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
              />
              <span>Fijar como aviso prioritario en la portada</span>
            </label>
          )}

          {/* 10. Botón de publicación */}
          <button
            type="submit"
            disabled={submitting || canvaInvalid}
            className="w-full py-2.5 px-5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {submitting ? 'Publicando...' : 'Publicar en el sitio público'}
          </button>
        </form>

        {/* Listado de Publicaciones — lg:col-span-7 */}
        <div className="lg:col-span-7 space-y-3">
          {orderedNews.length === 0 ? (
            <div className="editorial-card-static rounded-3xl p-10 text-center space-y-2">
              <Newspaper className="w-8 h-8 text-muted mx-auto" />
              <p className="text-sm text-warm">
                Aún no hay noticias o próximos eventos publicados. Usa el formulario de la izquierda
                para crear el primer comunicado.
              </p>
            </div>
          ) : (
            orderedNews.map((item) => {
              const isPublished = item.status === 'PUBLISHED';
              const isItemBusy = busyId === item.id;
              const previewSrc = imagePreviews[item.id];
              const hasValidCanva = Boolean(
                item.canvaUrl && isValidCanvaResourceUrl(item.canvaUrl)
              );
              const canEditItem =
                isCentralAdmin ||
                (Boolean(session?.departmentId) &&
                  Boolean(item.ministryName) &&
                  matchesUserDepartment(session?.departmentId, {
                    slug: item.ministryName ?? '',
                    name: item.ministryName ?? '',
                  }));

              return (
                <article
                  key={item.id}
                  className="editorial-card-static rounded-3xl p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.isPinned && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-accent text-white inline-flex items-center gap-1">
                          <Pin className="w-2.5 h-2.5" />
                          Aviso Prioritario
                        </span>
                      )}
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent-soft text-accent border border-accent">
                        {item.category}
                      </span>
                      {item.eventDate && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-tinta2 text-oroclaro border border-linea inline-flex items-center gap-1">
                          <Calendar className="w-2.5 h-2.5" />
                          {item.eventDate}
                        </span>
                      )}
                      {item.ministryName && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] bg-surface text-warm border border-linea inline-flex items-center gap-1">
                          <Building2 className="w-2.5 h-2.5 text-accent" />
                          {item.ministryName}
                        </span>
                      )}
                    </div>

                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                        isPublished
                          ? 'bg-emerald-500/15 text-emerald-400 [[data-theme=light]_&]:text-emerald-800 border border-emerald-500/35'
                          : 'bg-tinta2 text-muted border border-linea'
                      }`}
                    >
                      {isPublished ? 'Publicado' : 'Archivado'}
                    </span>
                  </div>

                  <div className="flex items-start gap-4">
                    {previewSrc && (
                      <img
                        src={previewSrc}
                        alt={item.title}
                        className="w-20 h-20 rounded-2xl object-cover border border-linea bg-charcoal shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <h4 className="font-serif text-xl sm:text-2xl text-crema leading-snug">
                        {item.title}
                      </h4>
                      <p className="text-xs text-muted leading-relaxed">{item.summary}</p>
                    </div>
                  </div>

                  {/* Recursos adjuntos y Canva */}
                  {(item.attachmentFileId || hasValidCanva) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {item.attachmentFileId && (
                        <button
                          type="button"
                          disabled={downloadingId === item.id}
                          onClick={() => void handleDownloadAttachment(item)}
                          className="px-3 py-1 rounded-full border border-linea bg-surface text-[11px] text-warm hover:border-accent inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Paperclip className="w-3 h-3 text-accent" />
                          {downloadingId === item.id
                            ? 'Preparando descarga...'
                            : 'Descargar adjunto'}
                        </button>
                      )}
                      {hasValidCanva && item.canvaUrl && (
                        <a
                          href={item.canvaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1 rounded-full bg-accent-soft border border-accent text-[11px] text-accent font-semibold hover:opacity-90 inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Abrir Recurso Canva
                        </a>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2.5 border-t border-linea text-[11px]">
                    <span className="text-muted">
                      Publicado por <strong className="text-warm">{item.authorName}</strong> (
                      {item.authorRole}) · {formatHondurasDateTime(item.publishedAt)}
                    </span>

                    {canEditItem && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canPinPriority && (
                          <button
                            type="button"
                            disabled={isItemBusy}
                            onClick={() =>
                              void handleUpdateState(item, { isPinned: !item.isPinned })
                            }
                            className="px-2.5 py-1 rounded-full border border-linea text-warm hover:border-accent inline-flex items-center gap-1"
                          >
                            <Pin className="w-3 h-3" />
                            {item.isPinned ? 'Desfijar' : 'Fijar'}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isItemBusy}
                          onClick={() =>
                            void handleUpdateState(item, {
                              status: isPublished ? 'ARCHIVED' : 'PUBLISHED',
                            })
                          }
                          className="px-2.5 py-1 rounded-full border border-linea text-muted hover:text-crema inline-flex items-center gap-1"
                        >
                          {isPublished ? (
                            <>
                              <Archive className="w-3 h-3" />
                              Archivar
                            </>
                          ) : (
                            <>
                              <RotateCcw className="w-3 h-3" />
                              Republicar
                            </>
                          )}
                        </button>

                        {isCentralAdmin &&
                          (confirmDeleteId === item.id ? (
                            <>
                              <button
                                type="button"
                                disabled={isItemBusy}
                                onClick={() => void handleDeleteNews(item)}
                                className="px-2.5 py-1 rounded-full bg-accent text-white font-semibold"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded-full border border-linea text-muted"
                              >
                                No
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={isItemBusy}
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="px-2.5 py-1 rounded-full border border-linea text-muted hover:text-accent inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" />
                              Borrar
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}