'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Plus,
  ArrowUp,
  ArrowDown,
  Pencil,
  Archive,
  RotateCcw,
  Trash2,
  X,
  CalendarClock,
  MapPin,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import type { WeeklyScheduleRecord } from '@/lib/cms/types';

interface CmsSchedulesTabProps {
  schedules: WeeklyScheduleRecord[];
  onRefresh: () => Promise<void>;
}

type ScheduleFilter = 'todos' | 'activos' | 'archivados';

export function CmsSchedulesTab({ schedules, onRefresh }: CmsSchedulesTabProps) {
  const router = useRouter();
  const { session } = useAuth();

  const [filter, setFilter] = useState<ScheduleFilter>('todos');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<WeeklyScheduleRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [dayOfWeek, setDayOfWeek] = useState('');
  const [timeLabel, setTimeLabel] = useState('');
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('Templo Principal');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const sortedSchedules = useMemo(
    () => [...schedules].sort((a, b) => a.sortOrder - b.sortOrder),
    [schedules]
  );

  const counts = useMemo(() => {
    let active = 0;
    let archived = 0;
    for (const item of sortedSchedules) {
      if (item.status === 'ACTIVE') active += 1;
      else archived += 1;
    }
    return { total: sortedSchedules.length, active, archived };
  }, [sortedSchedules]);

  const filteredSchedules = useMemo(() => {
    return sortedSchedules.filter((item) => {
      if (filter === 'activos') return item.status === 'ACTIVE';
      if (filter === 'archivados') return item.status === 'ARCHIVED';
      return true;
    });
  }, [sortedSchedules, filter]);

  useEffect(() => {
    if (!modalOpen) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !busy) {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen, busy]);

  const openNewModal = () => {
    setEditingItem(null);
    setDayOfWeek('');
    setTimeLabel('');
    setTitle('');
    setLocation('Templo Principal');
    setModalOpen(true);
  };

  const openEditModal = (item: WeeklyScheduleRecord) => {
    setEditingItem(item);
    setDayOfWeek(item.dayOfWeek);
    setTimeLabel(item.timeLabel);
    setTitle(item.title);
    setLocation(item.location);
    setModalOpen(true);
  };

  const handleSaveSchedule = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageCMS) return;

    const cleanDay = dayOfWeek.trim();
    const cleanTime = timeLabel.trim();
    const cleanTitle = title.trim();
    const cleanLocation = location.trim();

    if (!cleanDay || !cleanTime || !cleanTitle || !cleanLocation) {
      setFeedback({
        type: 'error',
        text: 'Completa todos los campos obligatorios antes de guardar la reunión.',
      });
      return;
    }

    setBusy(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });

      if (editingItem) {
        const res = await client.models.WeeklySchedule.update({
          id: editingItem.id,
          dayOfWeek: cleanDay,
          timeLabel: cleanTime,
          title: cleanTitle,
          location: cleanLocation,
          updatedBy: session.email,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
        setFeedback({ type: 'success', text: 'Horario semanal actualizado en el Portal Público.' });
      } else {
        const nextOrder =
          sortedSchedules.length > 0
            ? Math.max(...sortedSchedules.map((s) => s.sortOrder)) + 1
            : 1;
        const res = await client.models.WeeklySchedule.create({
          dayOfWeek: cleanDay,
          timeLabel: cleanTime,
          title: cleanTitle,
          location: cleanLocation,
          sortOrder: nextOrder,
          status: 'ACTIVE',
          updatedBy: session.email,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
        setFeedback({
          type: 'success',
          text: 'Nueva reunión semanal publicada en el Portal Público.',
        });
      }

      setModalOpen(false);
      setEditingItem(null);
      await onRefresh();
      router.refresh();
    } catch (err) {
      console.error('[SCHEDULE_SAVE_ERROR]', err);
      setFeedback({
        type: 'error',
        text: 'No se pudo guardar la reunión semanal. Intenta nuevamente.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    if (!session?.permissions.canManageCMS) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= filteredSchedules.length) return;

    const current = filteredSchedules[index];
    const swapWith = filteredSchedules[targetIndex];

    setBusy(true);
    setFeedback(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const currentOrder = current.sortOrder;
      const swapOrder =
        swapWith.sortOrder === currentOrder ? currentOrder + direction : swapWith.sortOrder;

      const [firstRes, secondRes] = await Promise.all([
        client.models.WeeklySchedule.update({
          id: current.id,
          sortOrder: swapOrder,
          updatedBy: session.email,
        }),
        client.models.WeeklySchedule.update({
          id: swapWith.id,
          sortOrder: currentOrder,
          updatedBy: session.email,
        }),
      ]);

      if (firstRes.errors?.length) throw new Error(firstRes.errors[0]?.message);
      if (secondRes.errors?.length) throw new Error(secondRes.errors[0]?.message);

      await onRefresh();
      router.refresh();
    } catch (err) {
      console.error('[SCHEDULE_REORDER_ERROR]', err);
      setFeedback({ type: 'error', text: 'No se pudo cambiar el orden del horario.' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleArchive = async (item: WeeklyScheduleRecord) => {
    if (!session?.permissions.canManageCMS) return;
    setBusy(true);
    setFeedback(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const nextStatus = item.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
      const res = await client.models.WeeklySchedule.update({
        id: item.id,
        status: nextStatus,
        updatedBy: session.email,
      });
      if (res.errors?.length) throw new Error(res.errors[0]?.message);

      setFeedback({
        type: 'success',
        text:
          nextStatus === 'ACTIVE'
            ? 'Reunión reactivada en el sitio público.'
            : 'Reunión archivada (oculta en el sitio público).',
      });
      await onRefresh();
      router.refresh();
    } catch (err) {
      console.error('[SCHEDULE_ARCHIVE_ERROR]', err);
      setFeedback({ type: 'error', text: 'No se pudo actualizar el estado del horario.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    if (!session?.permissions.canManageCMS) return;
    setBusy(true);
    setFeedback(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const res = await client.models.WeeklySchedule.delete({ id });
      if (res.errors?.length) throw new Error(res.errors[0]?.message);

      setConfirmDeleteId(null);
      setFeedback({ type: 'success', text: 'Horario eliminado permanentemente.' });
      await onRefresh();
      router.refresh();
    } catch (err) {
      console.error('[SCHEDULE_DELETE_ERROR]', err);
      setFeedback({ type: 'error', text: 'No se pudo eliminar el horario.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Encabezado Sección 2.2 */}
      <div className="space-y-1">
        <p className="eyebrow">Sección 2.2 · Programación Congregacional</p>
        <h2 className="font-serif text-2xl sm:text-3xl text-crema">
          Reuniones Semanales — Horarios de Cultos y Encuentros
        </h2>
        <p className="text-xs text-muted">
          Agrega, edita, reordena, desactiva, archiva o elimina horarios visibles en el inicio y
          en la sección de ubicación del Portal Público.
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

      {/* Barra superior: izquierda [Todos, Activos, Archivados], derecha [Nueva Reunión] */}
      <div className="editorial-card-static rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'todos', label: `Todos (${counts.total})` },
              { id: 'activos', label: `Activos (${counts.active})` },
              { id: 'archivados', label: `Archivados (${counts.archived})` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs border transition ${
                  active
                    ? 'bg-accent text-white border-accent font-semibold'
                    : 'bg-surface border-linea text-muted hover:text-crema'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={openNewModal}
          className="px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Nueva Reunión
        </button>
      </div>

      {/* Grid de Tarjetas */}
      {filteredSchedules.length === 0 ? (
        <div className="editorial-card-static rounded-3xl p-10 text-center space-y-3">
          <CalendarClock className="w-8 h-8 text-muted mx-auto" />
          <p className="text-sm text-warm">
            No hay horarios registrados en esta vista. Haz clic en{' '}
            <strong>Nueva Reunión</strong> para publicar el primer culto o encuentro.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredSchedules.map((item, idx) => {
            const isActive = item.status === 'ACTIVE';
            return (
              <article
                key={item.id}
                className="editorial-card-static rounded-3xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                        isActive
                          ? 'bg-emerald-500/15 text-emerald-400 [[data-theme=light]_&]:text-emerald-800 border border-emerald-500/35'
                          : 'bg-tinta2 text-muted border border-linea'
                      }`}
                    >
                      {isActive ? 'Activo' : 'Archivado'}
                    </span>
                    <span className="text-xs font-semibold text-accent">
                      {item.dayOfWeek} · {item.timeLabel}
                    </span>
                  </div>

                  <h3 className="font-serif text-2xl text-crema leading-snug">{item.title}</h3>

                  <p className="text-xs text-muted inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-accent shrink-0" />
                    {item.location}
                  </p>
                </div>

                {confirmDeleteId === item.id ? (
                  <div className="rounded-2xl p-3 bg-rose-500/10 border border-rose-500/35 space-y-2 text-xs">
                    <p className="text-warm font-medium">¿Eliminar permanentemente esta reunión?</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirmDelete(item.id)}
                        className="px-3 py-1 rounded-full bg-accent text-white font-semibold text-[11px]"
                      >
                        Confirmar Borrar
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1 rounded-full border border-linea text-muted text-[11px]"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-linea text-[11px]">
                    <button
                      type="button"
                      disabled={busy || idx === 0}
                      onClick={() => void handleMove(idx, -1)}
                      className="p-1.5 rounded-full border border-linea text-warm hover:border-accent disabled:opacity-35"
                      title="Subir orden"
                      aria-label="Subir orden"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || idx === filteredSchedules.length - 1}
                      onClick={() => void handleMove(idx, 1)}
                      className="p-1.5 rounded-full border border-linea text-warm hover:border-accent disabled:opacity-35"
                      title="Bajar orden"
                      aria-label="Bajar orden"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditModal(item)}
                      className="px-2.5 py-1 rounded-full border border-linea text-warm hover:border-accent inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" />
                      Editar
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleArchive(item)}
                      className="px-2.5 py-1 rounded-full border border-linea text-muted hover:text-crema hover:border-accent inline-flex items-center gap-1"
                    >
                      {isActive ? (
                        <>
                          <Archive className="w-3 h-3" />
                          Archivar
                        </>
                      ) : (
                        <>
                          <RotateCcw className="w-3 h-3" />
                          Activar
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(item.id)}
                      className="px-2.5 py-1 rounded-full border border-linea text-muted hover:text-accent hover:border-accent inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      Borrar
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Modal «Nueva Reunión Semanal» / Editar */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(ev) => {
            if (ev.target === ev.currentTarget && !busy) {
              setModalOpen(false);
            }
          }}
        >
          <div className="w-full max-w-lg editorial-card-static rounded-3xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Horarios de Cultos y Encuentros</p>
                <h3 className="editorial-title text-3xl mt-1">
                  {editingItem ? (
                    <>
                      Editar <em>Reunión Semanal</em>
                    </>
                  ) : (
                    <>
                      Nueva <em>Reunión Semanal</em>
                    </>
                  )}
                </h3>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalOpen(false)}
                className="p-2 rounded-full border border-linea text-muted hover:text-crema"
                aria-label="Cerrar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Día de la semana *</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={dayOfWeek}
                    onChange={(e) => setDayOfWeek(e.target.value)}
                    placeholder="Ej. Jueves"
                    className="admin-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Hora *</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={timeLabel}
                    onChange={(e) => setTimeLabel(e.target.value)}
                    placeholder="Ej. 7:00 PM"
                    className="admin-input"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">Nombre de la reunión *</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ej. Discipulado Bíblico"
                  className="admin-input"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">Lugar *</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Templo Principal"
                  className="admin-input"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                >
                  {busy ? 'Guardando...' : 'Guardar Reunión'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}