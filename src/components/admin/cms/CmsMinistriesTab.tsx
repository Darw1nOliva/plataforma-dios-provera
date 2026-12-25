/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Plus,
  Layers,
  ExternalLink,
  Pencil,
  Archive,
  CheckCircle2,
  AlertTriangle,
  Users,
  X,
  UserPlus,
  Trash2,
  History,
  Lock,
  Hash,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import { ViewTransitionLink } from '@/components/layout/ViewTransitionLink';
import { EntityFileField } from '@/components/shared/EntityFileField';
import type {
  BoardMemberEntry,
  MinistryBoardTermRecord,
  MinistryRecord,
  MinistryStatus,
} from '@/lib/cms/types';
import { slugifyMinistry } from '@/lib/cms/defaults';
import { isValidHttpsUrl, resolveMediaUrl } from '@/lib/cms/media';
import { syncEntityFileReference } from '@/lib/files/fileManagerService';

interface DirectoryUserOption {
  userId: string;
  fullName: string;
  email: string;
  baseRole: string;
  departmentId: string | null;
}

interface CmsMinistriesTabProps {
  ministries: MinistryRecord[];
  boardTerms: MinistryBoardTermRecord[];
  directoryUsers: DirectoryUserOption[];
  onRefresh: () => Promise<void>;
}

const MINISTRY_STATUS_BADGE: Record<MinistryStatus, { label: string; className: string }> = {
  ACTIVE: {
    label: 'Activo',
    className:
      'bg-emerald-500/15 text-emerald-400 [[data-theme=light]_&]:text-emerald-800 border border-emerald-500/35',
  },
  INACTIVE: {
    label: 'Inactivo',
    className:
      'bg-amber-500/15 text-amber-400 [[data-theme=light]_&]:text-amber-800 border border-amber-500/35',
  },
  ARCHIVED: {
    label: 'Archivado',
    className: 'bg-tinta2 text-muted border border-linea',
  },
};

export function CmsMinistriesTab({
  ministries,
  boardTerms,
  directoryUsers,
  onRefresh,
}: CmsMinistriesTabProps) {
  const { session } = useAuth();
  const isSA = session?.baseRole === 'SA';

  // Modal Ministerio
  const [ministryModalOpen, setMinistryModalOpen] = useState(false);
  const [editingMinistry, setEditingMinistry] = useState<MinistryRecord | null>(null);
  const [minName, setMinName] = useState('');
  const [minDescription, setMinDescription] = useState('');
  const [minScheduleInfo, setMinScheduleInfo] = useState('');
  const [minCoverFileId, setMinCoverFileId] = useState<string | null>(null);
  const [minCoverKey, setMinCoverKey] = useState<string | null>(null);
  const [minCoverUrl, setMinCoverUrl] = useState('');
  const [minStatus, setMinStatus] = useState<MinistryStatus>('ACTIVE');
  const [busy, setBusy] = useState(false);

  // Modal Directiva por Período
  const [boardModalMinistry, setBoardModalMinistry] = useState<MinistryRecord | null>(null);
  const [periodLabel, setPeriodLabel] = useState('Gestión Anual 2026–2027');
  const [startDate, setStartDate] = useState('2026-01-01');
  const [endDate, setEndDate] = useState('2026-12-31');
  const [boardNotes, setBoardNotes] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [positionTitle, setPositionTitle] = useState('');
  const [draftMembers, setDraftMembers] = useState<BoardMemberEntry[]>([]);

  const [coverPreviews, setCoverPreviews] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const sortedMinistries = useMemo(
    () => [...ministries].sort((a, b) => a.sortOrder - b.sortOrder),
    [ministries]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const nextMap: Record<string, string> = {};
      await Promise.all(
        sortedMinistries.map(async (m) => {
          if (!m.coverFileId && !m.coverKey && !m.coverUrl) return;
          const resolved = await resolveMediaUrl({
            fileId: m.coverFileId ?? null,
            key: m.coverKey,
            url: m.coverUrl ?? null,
            preferAuthenticated: true,
          });
          if (resolved) nextMap[m.id] = resolved;
        })
      );
      if (!cancelled) setCoverPreviews(nextMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [sortedMinistries]);

  const openNewMinistryModal = () => {
    setEditingMinistry(null);
    setMinName('');
    setMinDescription('');
    setMinScheduleInfo('');
    setMinCoverFileId(null);
    setMinCoverKey(null);
    setMinCoverUrl('');
    setMinStatus('ACTIVE');
    setMinistryModalOpen(true);
  };

  const openEditMinistryModal = (m: MinistryRecord) => {
    setEditingMinistry(m);
    setMinName(m.name);
    setMinDescription(m.shortDescription);
    setMinScheduleInfo(m.scheduleInfo);
    setMinCoverFileId(m.coverFileId ?? null);
    setMinCoverKey(m.coverKey);
    setMinCoverUrl(m.coverUrl ?? '');
    setMinStatus(m.status);
    setMinistryModalOpen(true);
  };

  const handleSaveMinistry = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageMinistries) return;

    const effectiveName = editingMinistry && !isSA ? editingMinistry.name : minName.trim();
    if (effectiveName.length < 2) return;

    const trimmedCoverUrl = isSA ? minCoverUrl.trim() : '';
    if (trimmedCoverUrl.length > 0 && !isValidHttpsUrl(trimmedCoverUrl)) {
      setFeedback({
        type: 'error',
        text: 'La URL externa de portada debe iniciar con https:// y apuntar a un dominio público válido.',
      });
      return;
    }

    const finalCoverFileId = trimmedCoverUrl ? null : minCoverFileId;
    const finalCoverKey = trimmedCoverUrl ? null : minCoverKey;
    const finalCoverUrl = trimmedCoverUrl || null;

    setBusy(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      let savedMinistryId: string | null = null;
      let shouldSyncCoverRef = false;
      let successMessage = '';

      if (editingMinistry) {
        const prevCoverFileId = editingMinistry.coverFileId ?? null;
        const prevCoverKey = editingMinistry.coverKey ?? null;
        const prevCoverUrl = editingMinistry.coverUrl ?? null;

        const coverChanged =
          finalCoverFileId !== prevCoverFileId ||
          finalCoverKey !== prevCoverKey ||
          (isSA && finalCoverUrl !== prevCoverUrl);

        const updatePayload: {
          id: string;
          name?: string;
          shortDescription?: string | null;
          scheduleInfo?: string | null;
          coverFileId?: string | null;
          coverKey?: string | null;
          coverUrl?: string | null;
          status?: MinistryStatus;
          updatedBy?: string;
        } = {
          id: editingMinistry.id,
          shortDescription: minDescription.trim() || null,
          scheduleInfo: minScheduleInfo.trim() || null,
          status: minStatus,
          updatedBy: session.email,
        };

        // Solo Super Administrador (SA) puede modificar el nombre una vez creado
        if (isSA && effectiveName !== editingMinistry.name) {
          updatePayload.name = effectiveName;
        }

        // Solo envía campos de portada si fueron modificados; coverUrl solo se toca si isSA cambió ese campo
        if (coverChanged) {
          updatePayload.coverFileId = finalCoverFileId;
          updatePayload.coverKey = finalCoverKey;
          if (isSA && finalCoverUrl !== prevCoverUrl) {
            updatePayload.coverUrl = finalCoverUrl;
          }
          shouldSyncCoverRef = true;
        }

        const res = await client.models.Ministry.update(updatePayload);
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
        savedMinistryId = editingMinistry.id;
        successMessage = `Ministerio «${effectiveName}» (ID: ${editingMinistry.id}) actualizado correctamente.`;
      } else {
        const baseSlug = slugifyMinistry(effectiveName);
        const slugExists = sortedMinistries.some(
          (m) => (m.slug?.trim() || slugifyMinistry(m.name)) === baseSlug
        );
        const uniqueSlug = slugExists
          ? `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`
          : baseSlug;
        const nextOrder =
          sortedMinistries.length > 0
            ? Math.max(...sortedMinistries.map((m) => m.sortOrder)) + 1
            : 1;

        const createPayload: {
          slug: string;
          name: string;
          shortDescription?: string | null;
          scheduleInfo?: string | null;
          coverFileId?: string | null;
          coverKey?: string | null;
          coverUrl?: string | null;
          sortOrder: number;
          status: MinistryStatus;
          createdBy?: string;
          updatedBy?: string;
        } = {
          slug: uniqueSlug,
          name: effectiveName,
          shortDescription: minDescription.trim() || null,
          scheduleInfo: minScheduleInfo.trim() || null,
          coverFileId: finalCoverFileId,
          coverKey: finalCoverKey,
          sortOrder: nextOrder,
          status: minStatus,
          createdBy: session.email,
          updatedBy: session.email,
        };

        // Evita enviar coverUrl: null cuando no se usa URL externa (previene rechazo field-level en AppSync)
        if (isSA && finalCoverUrl) {
          createPayload.coverUrl = finalCoverUrl;
        }

        const res = await client.models.Ministry.create(createPayload);
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
        savedMinistryId = res.data?.id ?? null;
        shouldSyncCoverRef = Boolean(finalCoverFileId);
        successMessage = `Ministerio «${effectiveName}» creado con ID único ${savedMinistryId ?? 'asignado'} y subpágina (/admin/ministerios/${uniqueSlug}).`;
      }

      // Sincroniza o desvincula la referencia en FileReference (nunca toca ni borra el archivo original)
      if (savedMinistryId && shouldSyncCoverRef) {
        const syncRes = await syncEntityFileReference({
          module: 'MINISTRY',
          entityType: 'Ministry',
          entityId: savedMinistryId,
          fieldName: 'coverFileId',
          entityLabel: effectiveName,
          fileId: finalCoverFileId,
        });
        if (!syncRes.ok) {
          successMessage += ` (Nota: no se pudo sincronizar el índice de referencia: ${syncRes.message})`;
        }
      }

      setFeedback({ type: 'success', text: successMessage });
      setMinistryModalOpen(false);
      setEditingMinistry(null);
      await onRefresh();
    } catch (err) {
      console.error('[MINISTRY_SAVE_ERROR]', err);
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      setFeedback({
        type: 'error',
        text: `No se pudo guardar el ministerio o departamento${detail}.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleQuickStatusChange = async (m: MinistryRecord, nextStatus: MinistryStatus) => {
    setBusy(true);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const res = await client.models.Ministry.update({
        id: m.id,
        status: nextStatus,
        updatedBy: session?.email,
      });
      if (res.errors?.length) throw new Error(res.errors[0]?.message);
      setFeedback({
        type: 'success',
        text: `Estado de «${m.name}» cambiado a ${MINISTRY_STATUS_BADGE[nextStatus].label}.`,
      });
      await onRefresh();
    } catch (err) {
      console.error('[MINISTRY_STATUS_ERROR]', err);
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      setFeedback({
        type: 'error',
        text: `No se pudo cambiar el estado del ministerio${detail}.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const openBoardModal = (m: MinistryRecord) => {
    setBoardModalMinistry(m);
    const activeTerm = boardTerms.find(
      (t) => t.ministryId === m.id && t.status === 'ACTIVE'
    );
    setPeriodLabel(activeTerm?.periodLabel ?? 'Gestión Anual 2026–2027');
    setStartDate(activeTerm?.startDate ?? '2026-01-01');
    setEndDate(activeTerm?.endDate ?? '2026-12-31');
    setBoardNotes(activeTerm?.notes ?? '');
    setDraftMembers(activeTerm?.members ?? []);
    setSelectedUserId(directoryUsers[0]?.userId ?? '');
    setPositionTitle('');
  };

  const handleAddBoardMember = () => {
    if (!selectedUserId || !positionTitle.trim()) return;
    const foundUser = directoryUsers.find((u) => u.userId === selectedUserId);
    if (!foundUser) return;

    const alreadyAdded = draftMembers.some((m) => m.userId === foundUser.userId);
    const nextEntry: BoardMemberEntry = {
      userId: foundUser.userId,
      fullName: foundUser.fullName,
      email: foundUser.email,
      baseRole: foundUser.baseRole,
      positionTitle: positionTitle.trim(),
    };

    if (alreadyAdded) {
      setDraftMembers((prev) =>
        prev.map((item) => (item.userId === foundUser.userId ? nextEntry : item))
      );
    } else {
      setDraftMembers((prev) => [...prev, nextEntry]);
    }
    setPositionTitle('');
  };

  const handleSaveBoardTerm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!boardModalMinistry || !session?.permissions.canManageMinistries) return;

    if (draftMembers.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Agrega al menos un integrante de directiva desde los usuarios registrados.',
      });
      return;
    }

    setBusy(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const resolvedSlug =
        boardModalMinistry.slug?.trim() || slugifyMinistry(boardModalMinistry.name);

      const previousActiveTerms = boardTerms.filter(
        (t) => t.ministryId === boardModalMinistry.id && t.status === 'ACTIVE'
      );

      for (const prev of previousActiveTerms) {
        await client.models.MinistryBoardTerm.update({
          id: prev.id,
          status: 'HISTORICAL',
          updatedBy: session.email,
        });
      }

      const res = await client.models.MinistryBoardTerm.create({
        ministryId: boardModalMinistry.id,
        ministrySlug: resolvedSlug,
        ministryName: boardModalMinistry.name,
        periodLabel: periodLabel.trim(),
        startDate,
        endDate: endDate || null,
        status: 'ACTIVE',
        membersJson: JSON.stringify(draftMembers),
        notes: boardNotes.trim() || null,
        updatedBy: session.email,
      });

      if (res.errors?.length) throw new Error(res.errors[0]?.message);

      setBoardModalMinistry(null);
      await onRefresh();
      setFeedback({
        type: 'success',
        text: `Directiva «${periodLabel.trim()}» publicada para ${boardModalMinistry.name} (historial anterior conservado).`,
      });
    } catch (err) {
      console.error('[BOARD_TERM_SAVE_ERROR]', err);
      setFeedback({
        type: 'error',
        text: 'No se pudo guardar la directiva del departamento.',
      });
    } finally {
      setBusy(false);
    }
  };

  const canEditNameInModal = !editingMinistry || isSA;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Sección 2.4 · Ministerios, Departamentos y Directivas</p>
          <h2 className="font-serif text-2xl sm:text-3xl text-crema mt-1">
            Ministerios y Departamentos Activos
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Fuente única de verdad: asigna un ID único inmutable, alimenta Usuarios y Roles,
            Noticias/Eventos y habilita la subpágina administrativa de cada departamento.
          </p>
        </div>

        <button
          type="button"
          onClick={openNewMinistryModal}
          className="px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          + Nuevo Ministerio / Departamento
        </button>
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

      {sortedMinistries.length === 0 ? (
        <div className="editorial-card-static rounded-3xl p-10 text-center space-y-3">
          <Layers className="w-8 h-8 text-muted mx-auto" />
          <p className="text-sm text-warm">
            No hay ministerios o departamentos registrados todavía. Crea el primero para habilitar
            su subpágina departamental y su disponibilidad en Usuarios y Noticias.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {sortedMinistries.map((m) => {
            const st = MINISTRY_STATUS_BADGE[m.status];
            const termsForMinistry = boardTerms.filter((t) => t.ministryId === m.id);
            const activeTerm = termsForMinistry.find((t) => t.status === 'ACTIVE');
            const historicalCount = termsForMinistry.filter(
              (t) => t.status === 'HISTORICAL'
            ).length;
            const coverSrc = coverPreviews[m.id];
            const effectiveSlug = m.slug?.trim() || slugifyMinistry(m.name);

            return (
              <article
                key={m.id}
                className="editorial-card-static rounded-3xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      {coverSrc && (
                        <img
                          src={coverSrc}
                          alt={m.name}
                          className="w-12 h-12 rounded-2xl object-cover border border-linea shrink-0 bg-charcoal"
                        />
                      )}
                      <div className="min-w-0">
                        <h3 className="font-serif text-2xl text-crema truncate">{m.name}</h3>
                        <p className="text-[11px] font-mono text-muted truncate">
                          /admin/ministerios/{effectiveSlug}
                        </p>
                        <p className="text-[10px] font-mono text-muted/80 truncate inline-flex items-center gap-1 mt-0.5">
                          <Hash className="w-2.5 h-2.5 text-accent shrink-0" />
                          ID: {m.id}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase shrink-0 ${st.className}`}
                    >
                      {st.label}
                    </span>
                  </div>

                  {m.shortDescription && (
                    <p className="text-xs text-muted leading-relaxed">{m.shortDescription}</p>
                  )}

                  {m.scheduleInfo && (
                    <p className="text-xs text-oroclaro">Reunión: {m.scheduleInfo}</p>
                  )}

                  {/* Resumen de Directiva Vigente e Historial */}
                  <div className="rounded-2xl bg-surface border border-linea p-3.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-crema inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-accent" />
                        {activeTerm
                          ? `Directiva Vigente (${activeTerm.periodLabel})`
                          : 'Sin directiva vigente asignada'}
                      </span>
                      {historicalCount > 0 && (
                        <span className="text-[10px] text-muted inline-flex items-center gap-1">
                          <History className="w-3 h-3" />
                          {historicalCount} historial
                        </span>
                      )}
                    </div>

                    {activeTerm && activeTerm.members.length > 0 ? (
                      <ul className="space-y-1 text-[11px] text-muted pt-1">
                        {activeTerm.members.map((bm) => (
                          <li key={bm.userId}>
                            <strong className="text-warm">{bm.positionTitle}:</strong> {bm.fullName}{' '}
                            ({bm.baseRole})
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-muted">
                        Asigna la directiva del período anual desde el botón «Directiva».
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-linea text-[11px]">
                  <ViewTransitionLink
                    href={`/admin/ministerios/${effectiveSlug}`}
                    className="px-3.5 py-1.5 rounded-full bg-accent text-white font-semibold hover-bg-accent transition inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Subpágina Depto
                  </ViewTransitionLink>

                  <button
                    type="button"
                    onClick={() => openBoardModal(m)}
                    className="px-3 py-1.5 rounded-full bg-accent-soft border border-accent text-accent font-semibold hover:bg-accent hover:text-white transition inline-flex items-center gap-1"
                  >
                    <Users className="w-3 h-3" />
                    Directiva
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditMinistryModal(m)}
                    className="px-3 py-1.5 rounded-full border border-linea text-warm hover:border-accent inline-flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" />
                    Editar
                  </button>

                  {m.status !== 'ACTIVE' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleQuickStatusChange(m, 'ACTIVE')}
                      className="px-3 py-1.5 rounded-full border border-emerald-500/40 text-emerald-400 [[data-theme=light]_&]:text-emerald-800"
                    >
                      Activar
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleQuickStatusChange(m, 'INACTIVE')}
                      className="px-3 py-1.5 rounded-full border border-linea text-muted hover:text-crema"
                    >
                      Desactivar
                    </button>
                  )}

                  {m.status !== 'ARCHIVED' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleQuickStatusChange(m, 'ARCHIVED')}
                      className="px-3 py-1.5 rounded-full border border-linea text-muted hover:text-accent inline-flex items-center gap-1"
                    >
                      <Archive className="w-3 h-3" />
                      Archivar
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal Crear / Editar Ministerio */}
      {ministryModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg editorial-card-static rounded-3xl p-6 sm:p-7 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Sección 2.4 · Catálogo Institucional</p>
                <h3 className="editorial-title text-3xl mt-1">
                  {editingMinistry ? (
                    <>
                      Editar <em>Ministerio</em>
                    </>
                  ) : (
                    <>
                      Nuevo <em>Ministerio</em>
                    </>
                  )}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMinistryModalOpen(false)}
                className="p-2 rounded-full border border-linea text-muted hover:text-crema"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingMinistry && (
              <div className="rounded-2xl bg-surface border border-linea p-3.5 text-[11px] space-y-1">
                <p className="text-muted">
                  <strong className="text-warm">ID Único Inmutable:</strong>{' '}
                  <code className="font-mono text-crema select-all">{editingMinistry.id}</code>
                </p>
                <p className="text-muted">
                  <strong className="text-warm">Ruta de Subpágina:</strong>{' '}
                  <code className="font-mono text-oroclaro">
                    /admin/ministerios/
                    {editingMinistry.slug?.trim() || slugifyMinistry(editingMinistry.name)}
                  </code>
                </p>
              </div>
            )}

            <form onSubmit={handleSaveMinistry} className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-warm">
                    Nombre del Ministerio o Departamento *
                  </label>
                  {editingMinistry && !isSA && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-400 [[data-theme=light]_&]:text-amber-800">
                      <Lock className="w-3 h-3" />
                      Solo SA puede renombrar
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={90}
                  disabled={!canEditNameInModal}
                  value={minName}
                  onChange={(e) => setMinName(e.target.value)}
                  placeholder="Ej. Embajadores de Cristo (Jóvenes)"
                  className="admin-input disabled:opacity-65 disabled:cursor-not-allowed"
                />
                {minName.trim().length > 0 && !editingMinistry && (
                  <p className="text-[11px] text-muted">
                    Subpágina automática: <code>/admin/ministerios/{slugifyMinistry(minName)}</code>{' '}
                    · Se asignará un ID único inmutable al guardar.
                  </p>
                )}
                {editingMinistry && !isSA && (
                  <p className="text-[11px] text-muted">
                    Para mantener la trazabilidad de usuarios, informes y subpáginas, una vez creado
                    el nombre solo puede ser modificado por un Super Administrador (SA).
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">Descripción Breve</label>
                <textarea
                  rows={3}
                  maxLength={400}
                  value={minDescription}
                  onChange={(e) => setMinDescription(e.target.value)}
                  placeholder="Propósito, enfoque congregacional y alcance del ministerio..."
                  className="admin-input"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Horario Habitual</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={minScheduleInfo}
                    onChange={(e) => setMinScheduleInfo(e.target.value)}
                    placeholder="Ej. Sábados · 5:00 PM"
                    className="admin-input"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Estado *</label>
                  <select
                    value={minStatus}
                    onChange={(e) => setMinStatus(e.target.value as MinistryStatus)}
                    className="admin-input"
                  >
                    <option value="ACTIVE">Activo (Visible y Operativo)</option>
                    <option value="INACTIVE">Inactivo (Pausado)</option>
                    <option value="ARCHIVED">Archivado (Histórico)</option>
                  </select>
                </div>
              </div>

              {/* Selector Centralizado de Logo / Portada del Ministerio */}
              <EntityFileField
                label="Logo / Imagen Representativa (Opcional)"
                helperText="Elige desde la biblioteca o sube SVG, JPG, PNG o WebP. «Quitar imagen» solo desvincula esta referencia sin borrar el archivo original."
                value={{
                  fileId: minCoverFileId,
                  storageKey: minCoverKey,
                  externalUrl: isSA ? minCoverUrl : undefined,
                }}
                onChange={(next) => {
                  setMinCoverFileId(next.fileId);
                  setMinCoverKey(next.storageKey);
                  setMinCoverUrl(isSA ? (next.externalUrl ?? '') : '');
                }}
                allowedCategories={['IMAGE']}
                allowExternalUrl={isSA}
                externalUrlPlaceholder="Opcional (SA): https://dominio-seguro.org/ministerio.webp"
                defaultUploadVisibility="PUBLIC_PORTAL"
                publicPortalField
                removeButtonLabel="Quitar imagen"
                disabled={busy}
                compact
              />

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setMinistryModalOpen(false)}
                  className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                >
                  {busy ? 'Guardando...' : 'Guardar Ministerio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Gestión de Directiva por Período (Conserva Historial) */}
      {boardModalMinistry && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-2xl editorial-card-static rounded-3xl p-6 sm:p-7 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Directivas por Período · Matriz v2.0</p>
                <h3 className="editorial-title text-3xl mt-1">
                  Directiva · <em>{boardModalMinistry.name}</em>
                </h3>
                <p className="text-xs text-muted mt-1">
                  Al guardar una nueva gestión vigente, las directivas anteriores se conservan
                  automáticamente en el historial del departamento.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBoardModalMinistry(null)}
                className="p-2 rounded-full border border-linea text-muted hover:text-crema"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBoardTerm} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5 sm:col-span-1">
                  <label className="text-xs font-medium text-warm">Período / Gestión *</label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={periodLabel}
                    onChange={(e) => setPeriodLabel(e.target.value)}
                    placeholder="Ej. Gestión 2026–2027"
                    className="admin-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Inicio Vigencia *</label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="admin-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Fin Vigencia</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="admin-input"
                  />
                </div>
              </div>

              <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-3">
                <p className="text-xs font-semibold text-crema">
                  Integrantes de Directiva (basado en usuarios registrados)
                </p>

                {directoryUsers.length === 0 ? (
                  <p className="text-xs text-muted">
                    No se encontraron usuarios disponibles en el directorio.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-6">
                      <select
                        value={selectedUserId}
                        onChange={(e) => setSelectedUserId(e.target.value)}
                        className="admin-input text-xs"
                      >
                        {directoryUsers.map((u) => (
                          <option key={u.userId} value={u.userId}>
                            {u.fullName} ({u.baseRole})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <input
                        type="text"
                        value={positionTitle}
                        onChange={(e) => setPositionTitle(e.target.value)}
                        placeholder="Cargo (Ej. Presidente, Tesorero)"
                        className="admin-input text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="button"
                        onClick={handleAddBoardMember}
                        className="w-full h-full px-3 py-2 rounded-2xl bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-1"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Añadir
                      </button>
                    </div>
                  </div>
                )}

                {draftMembers.length > 0 && (
                  <div className="space-y-2 pt-2">
                    {draftMembers.map((member) => (
                      <div
                        key={member.userId}
                        className="rounded-xl bg-surface border border-linea px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-oroclaro">
                            {member.positionTitle}:
                          </span>{' '}
                          <span className="text-crema">{member.fullName}</span>{' '}
                          <span className="text-muted">({member.baseRole})</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftMembers((prev) =>
                              prev.filter((item) => item.userId !== member.userId)
                            )
                          }
                          className="text-muted hover:text-accent p-1"
                          aria-label="Quitar integrante"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">
                  Observaciones o Acta de Nombramiento (Opcional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={boardNotes}
                  onChange={(e) => setBoardNotes(e.target.value)}
                  placeholder="Ej. Ratificada por el Cuerpo Oficial en sesión ordinaria"
                  className="admin-input"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBoardModalMinistry(null)}
                  className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                >
                  {busy ? 'Guardando...' : 'Publicar Directiva Vigente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}