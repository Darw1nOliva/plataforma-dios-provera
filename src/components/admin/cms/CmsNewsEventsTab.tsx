'use client';

import { useMemo, useState, type FormEvent } from 'react';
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
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import type { MinistryRecord, NewsEventRecord } from '@/lib/cms/types';
import { INITIAL_NEWS_CATEGORIES, matchesUserDepartment } from '@/lib/cms/defaults';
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
  const [isPinned, setIsPinned] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isCentralAdmin = session?.baseRole === 'SA' || session?.baseRole === 'ADM';
  const canPinPriority = isCentralAdmin || session?.baseRole === 'LIDER';
  const userDepartmentId = session?.departmentId ?? null;
  const isSpecialEvent = category.trim().toLowerCase() === 'evento especial';

  // Catálogo dinámico de categorías (inicial + nuevas guardadas en SiteSettings)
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

  // Ministerios activos registrados en 2.4 (sin opciones precargadas)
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

  const handlePublish = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageNews) return;

    const cleanCategory = category.trim();
    if (isSpecialEvent && !eventDate) {
      setFeedback({
        type: 'error',
        text: 'La fecha del evento es obligatoria cuando la categoría es «Evento especial».',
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
        isPinned: canPinPriority ? isPinned : false,
      });

      if (errors?.length || !data?.ok) {
        setFeedback({
          type: 'error',
          text: errors?.[0]?.message ?? data?.message ?? 'No se pudo publicar la noticia o evento.',
        });
        return;
      }

      setTitle('');
      setCategory('Noticia');
      setEventDate('');
      setMinistryId('');
      setSummary('');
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

  const handleDeleteNews = async (newsId: string) => {
    setBusyId(newsId);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const { data, errors } = await client.mutations.deleteNewsEvent({ newsId });
      if (errors?.length || !data?.ok) {
        setFeedback({
          type: 'error',
          text: errors?.[0]?.message ?? data?.message ?? 'No se pudo eliminar la publicación.',
        });
        return;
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

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Sección 2.6 · Comunicados, Avisos y Próximos Eventos</p>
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

          {/* 2. Categoría * (Autocompletado abierto + sugerencias rápidas) */}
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

          {/* 3. Fecha del evento (Visible y obligatoria SOLO cuando Categoría === "Evento especial") */}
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

          {/* 4. Ministerio o Departamento de origen (Dinámico desde 2.4, sin opciones precargadas) */}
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

          {/* 5. Descripción breve * (2 líneas) */}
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

          {/* 6. Fijar como aviso prioritario (Solo SA, ADM o LIDER en su departamento) */}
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

          {/* 7. Botón de publicación */}
          <button
            type="submit"
            disabled={submitting}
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

                  <h4 className="font-serif text-xl sm:text-2xl text-crema leading-snug">
                    {item.title}
                  </h4>

                  <p className="text-xs text-muted leading-relaxed">{item.summary}</p>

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

                        {isCentralAdmin && (
                          confirmDeleteId === item.id ? (
                            <>
                              <button
                                type="button"
                                disabled={isItemBusy}
                                onClick={() => void handleDeleteNews(item.id)}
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
                          )
                        )}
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