/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Save,
  RotateCcw,
  UserPlus,
  ArrowUp,
  ArrowDown,
  Pencil,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  Users,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import { EntityFileField } from '@/components/shared/EntityFileField';
import type {
  LeadershipCategory,
  LeadershipMemberRecord,
  LeadershipStatus,
  SiteSettingsRecord,
} from '@/lib/cms/types';
import {
  LEADERSHIP_CATEGORY_META,
  OFFICIAL_CHURCH_NAME,
  SUGGESTED_HISTORY_AD,
  SUGGESTED_MISSION_AD,
  SUGGESTED_VISION_AD,
} from '@/lib/cms/defaults';
import { isValidHttpsUrl, resolveMediaUrl } from '@/lib/cms/media';
import {
  syncEntityFileReference,
  unlinkEntityFileReference,
} from '@/lib/files/fileManagerService';

interface CmsAboutLeadershipTabProps {
  settings: SiteSettingsRecord;
  leaders: LeadershipMemberRecord[];
  onRefresh: () => Promise<void>;
}

const LEADER_STATUS_BADGE: Record<LeadershipStatus, { label: string; className: string }> = {
  DRAFT: {
    label: 'Borrador',
    className:
      'bg-amber-500/15 text-amber-400 [[data-theme=light]_&]:text-amber-800 border border-amber-500/35',
  },
  PUBLISHED: {
    label: 'Publicado',
    className:
      'bg-emerald-500/15 text-emerald-400 [[data-theme=light]_&]:text-emerald-800 border border-emerald-500/35',
  },
  ARCHIVED: {
    label: 'Archivado',
    className: 'bg-tinta2 text-muted border border-linea',
  },
};

export function CmsAboutLeadershipTab({
  settings,
  leaders,
  onRefresh,
}: CmsAboutLeadershipTabProps) {
  const { session } = useAuth();

  // Visión, Misión e Historia
  const [aboutSubtitle, setAboutSubtitle] = useState(settings.aboutSubtitle);
  const [vision, setVision] = useState(settings.vision || SUGGESTED_VISION_AD);
  const [mission, setMission] = useState(settings.mission || SUGGESTED_MISSION_AD);
  const [history, setHistory] = useState(settings.history || SUGGESTED_HISTORY_AD);
  const [savingAbout, setSavingAbout] = useState(false);

  // Modal de Liderazgo
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLeader, setEditingLeader] = useState<LeadershipMemberRecord | null>(null);
  const [leaderName, setLeaderName] = useState('');
  const [leaderRoleTitle, setLeaderRoleTitle] = useState('');
  const [leaderCategory, setLeaderCategory] = useState<LeadershipCategory>('PASTOR_PRINCIPAL');
  const [leaderBio, setLeaderBio] = useState('');
  const [leaderPhotoFileId, setLeaderPhotoFileId] = useState<string | null>(null);
  const [leaderPhotoKey, setLeaderPhotoKey] = useState<string | null>(null);
  const [leaderPhotoUrl, setLeaderPhotoUrl] = useState('');
  const [leaderStatus, setLeaderStatus] = useState<LeadershipStatus>('PUBLISHED');
  const [busyLeader, setBusyLeader] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [photoPreviews, setPhotoPreviews] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const sortedLeaders = useMemo(
    () => [...leaders].sort((a, b) => a.sortOrder - b.sortOrder),
    [leaders]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const nextMap: Record<string, string> = {};
      await Promise.all(
        sortedLeaders.map(async (member) => {
          const url = await resolveMediaUrl({
            fileId: member.photoFileId ?? null,
            key: member.photoKey,
            url: member.photoUrl,
            preferAuthenticated: true,
          });
          if (url) nextMap[member.id] = url;
        })
      );
      if (!cancelled) setPhotoPreviews(nextMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [sortedLeaders]);

  const handleSaveAbout = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageCMS) return;

    setSavingAbout(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const patch = {
        aboutSubtitle: aboutSubtitle.trim(),
        vision: vision.trim(),
        mission: mission.trim(),
        history: history.trim(),
        updatedBy: session.email,
        updatedAt: new Date().toISOString(),
      };

      const existing = await client.models.SiteSettings.get({ settingKey: 'MAIN' });
      if (existing.data) {
        const res = await client.models.SiteSettings.update({
          settingKey: 'MAIN',
          ...patch,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
      } else {
        const res = await client.models.SiteSettings.create({
          settingKey: 'MAIN',
          churchName: settings.churchName || OFFICIAL_CHURCH_NAME,
          city: settings.city || 'Honduras',
          ...patch,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
      }

      await onRefresh();
      setFeedback({
        type: 'success',
        text: 'Visión, Misión e Historia actualizadas en el Portal Público.',
      });
    } catch (err) {
      console.error('[ABOUT_SAVE_ERROR]', err);
      setFeedback({
        type: 'error',
        text: 'No se pudo guardar la sección Quiénes Somos e Historia.',
      });
    } finally {
      setSavingAbout(false);
    }
  };

  const openNewLeaderModal = () => {
    setEditingLeader(null);
    setLeaderName('');
    setLeaderRoleTitle('');
    setLeaderCategory('PASTOR_PRINCIPAL');
    setLeaderBio('');
    setLeaderPhotoFileId(null);
    setLeaderPhotoKey(null);
    setLeaderPhotoUrl('');
    setLeaderStatus('PUBLISHED');
    setModalOpen(true);
  };

  const openEditLeaderModal = (member: LeadershipMemberRecord) => {
    setEditingLeader(member);
    setLeaderName(member.fullName);
    setLeaderRoleTitle(member.roleTitle);
    setLeaderCategory(member.category);
    setLeaderBio(member.bio);
    setLeaderPhotoFileId(member.photoFileId ?? null);
    setLeaderPhotoKey(member.photoKey);
    setLeaderPhotoUrl(member.photoUrl ?? '');
    setLeaderStatus(member.status);
    setModalOpen(true);
  };

  const handleSaveLeader = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageCMS) return;

    const trimmedUrl = leaderPhotoUrl.trim();
    if (trimmedUrl.length > 0 && !isValidHttpsUrl(trimmedUrl)) {
      setFeedback({
        type: 'error',
        text: 'La URL de fotografía debe iniciar con https:// y ser válida.',
      });
      return;
    }

    const finalPhotoFileId = trimmedUrl ? null : leaderPhotoFileId;
    const finalPhotoKey = trimmedUrl ? null : leaderPhotoKey;
    const finalPhotoUrl = trimmedUrl || null;

    setBusyLeader(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      let savedLeaderId: string | null = null;
      let successText = '';

      if (editingLeader) {
        const res = await client.models.LeadershipMember.update({
          id: editingLeader.id,
          fullName: leaderName.trim(),
          roleTitle: leaderRoleTitle.trim(),
          category: leaderCategory,
          bio: leaderBio.trim() || null,
          photoFileId: finalPhotoFileId,
          photoKey: finalPhotoKey,
          photoUrl: finalPhotoUrl,
          status: leaderStatus,
          updatedBy: session.email,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
        savedLeaderId = editingLeader.id;
        successText = 'Tarjeta de liderazgo actualizada.';
      } else {
        const nextOrder =
          sortedLeaders.length > 0
            ? Math.max(...sortedLeaders.map((l) => l.sortOrder)) + 1
            : 1;
        const res = await client.models.LeadershipMember.create({
          fullName: leaderName.trim(),
          roleTitle: leaderRoleTitle.trim(),
          category: leaderCategory,
          bio: leaderBio.trim() || null,
          photoFileId: finalPhotoFileId,
          photoKey: finalPhotoKey,
          photoUrl: finalPhotoUrl,
          sortOrder: nextOrder,
          status: leaderStatus,
          updatedBy: session.email,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
        savedLeaderId = res.data?.id ?? null;
        successText = 'Integrante de liderazgo guardado.';
      }

      if (savedLeaderId) {
        await syncEntityFileReference({
          module: 'CMS_LEADERSHIP',
          entityType: 'LeadershipMember',
          entityId: savedLeaderId,
          fieldName: 'photoFileId',
          entityLabel: leaderName.trim(),
          fileId: finalPhotoFileId,
        });
      }

      setFeedback({ type: 'success', text: successText });
      setModalOpen(false);
      setEditingLeader(null);
      await onRefresh();
    } catch (err) {
      console.error('[LEADER_SAVE_ERROR]', err);
      setFeedback({ type: 'error', text: 'No se pudo guardar el registro de liderazgo.' });
    } finally {
      setBusyLeader(false);
    }
  };

  const handleMoveLeader = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sortedLeaders.length) return;

    const current = sortedLeaders[index];
    const swapWith = sortedLeaders[targetIndex];
    setBusyLeader(true);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const currentOrder = current.sortOrder;
      const swapOrder =
        swapWith.sortOrder === currentOrder ? currentOrder + direction : swapWith.sortOrder;

      await Promise.all([
        client.models.LeadershipMember.update({
          id: current.id,
          sortOrder: swapOrder,
          updatedBy: session?.email,
        }),
        client.models.LeadershipMember.update({
          id: swapWith.id,
          sortOrder: currentOrder,
          updatedBy: session?.email,
        }),
      ]);
      await onRefresh();
    } catch (err) {
      console.error('[LEADER_REORDER_ERROR]', err);
    } finally {
      setBusyLeader(false);
    }
  };

  const handleDeleteLeader = async (member: LeadershipMemberRecord) => {
    setBusyLeader(true);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      await client.models.LeadershipMember.delete({ id: member.id });

      // Desvincula referencia en FileReference sin tocar el archivo original
      if (member.photoFileId) {
        await unlinkEntityFileReference({
          module: 'CMS_LEADERSHIP',
          entityType: 'LeadershipMember',
          entityId: member.id,
          fieldName: 'photoFileId',
          entityLabel: member.fullName,
        });
      }

      setConfirmDeleteId(null);
      setFeedback({ type: 'success', text: 'Tarjeta de liderazgo eliminada.' });
      await onRefresh();
    } catch (err) {
      console.error('[LEADER_DELETE_ERROR]', err);
      setFeedback({ type: 'error', text: 'No se pudo eliminar la tarjeta de liderazgo.' });
    } finally {
      setBusyLeader(false);
    }
  };

  return (
    <div className="space-y-8">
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

      {/* Parte A: Visión, Misión e Historia */}
      <form
        onSubmit={handleSaveAbout}
        className="editorial-card-static rounded-3xl p-5 sm:p-7 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Sección 2.3 · Identidad Doctrinal e Histórica</p>
            <h2 className="font-serif text-2xl sm:text-3xl text-crema mt-1">
              Quiénes Somos, Misión, Visión e Historia
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Borradores sugeridos basados en los principios de las Asambleas de Dios listos para
              revisión pastoral.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setVision(SUGGESTED_VISION_AD);
              setMission(SUGGESTED_MISSION_AD);
              setHistory(SUGGESTED_HISTORY_AD);
            }}
            className="px-4 py-2 rounded-full border border-linea bg-charcoal text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 text-accent" />
            Restaurar borrador sugerido AD
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-warm">Subtítulo de Sección</label>
          <input
            type="text"
            maxLength={140}
            value={aboutSubtitle}
            onChange={(e) => setAboutSubtitle(e.target.value)}
            className="admin-input"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-warm">Misión Congregacional *</label>
            <textarea
              required
              rows={4}
              maxLength={1200}
              value={mission}
              onChange={(e) => setMission(e.target.value)}
              className="admin-input"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-warm">Visión Congregacional *</label>
            <textarea
              required
              rows={4}
              maxLength={1200}
              value={vision}
              onChange={(e) => setVision(e.target.value)}
              className="admin-input"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-warm">Nuestra Historia *</label>
          <textarea
            required
            rows={4}
            maxLength={2500}
            value={history}
            onChange={(e) => setHistory(e.target.value)}
            className="admin-input"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingAbout}
            className="px-6 py-2.5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {savingAbout ? 'Guardando...' : 'Guardar Quiénes Somos e Historia'}
          </button>
        </div>
      </form>

      {/* Parte B: Tarjetas de Liderazgo */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-serif text-2xl text-crema">
              Liderazgo Congregacional (Pastor Principal, Cuerpo Oficial y Líderes)
            </h3>
            <p className="text-xs text-muted">
              Solo las tarjetas con estado <strong>Publicado</strong> se muestran en el Portal
              Público.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewLeaderModal}
            className="px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            + Agregar Integrante de Liderazgo
          </button>
        </div>

        {sortedLeaders.length === 0 ? (
          <div className="editorial-card-static rounded-3xl p-10 text-center space-y-2">
            <Users className="w-8 h-8 text-muted mx-auto" />
            <p className="text-sm text-warm">
              Aún no hay tarjetas de liderazgo registradas. Agrega al Pastor Principal, Cuerpo
              Oficial/Diáconos y Líderes.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sortedLeaders.map((member, idx) => {
              const st = LEADER_STATUS_BADGE[member.status];
              const catMeta = LEADERSHIP_CATEGORY_META[member.category];
              const previewSrc = photoPreviews[member.id];

              return (
                <article
                  key={member.id}
                  className="editorial-card-static rounded-3xl p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent-soft text-accent border border-accent">
                        {catMeta.badge}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase ${st.className}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      {previewSrc ? (
                        <img
                          src={previewSrc}
                          alt={member.fullName}
                          className="w-14 h-14 rounded-2xl object-cover border border-linea shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-2xl bg-tinta2 border border-linea flex items-center justify-center font-serif text-xl text-oroclaro shrink-0">
                          {member.fullName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h4 className="font-serif text-xl text-crema truncate">
                          {member.fullName}
                        </h4>
                        <p className="text-xs text-oroclaro truncate">{member.roleTitle}</p>
                      </div>
                    </div>

                    {member.bio && (
                      <p className="text-xs text-muted leading-relaxed line-clamp-3">
                        {member.bio}
                      </p>
                    )}
                  </div>

                  {confirmDeleteId === member.id ? (
                    <div className="rounded-2xl p-3 bg-rose-500/10 border border-rose-500/35 space-y-2 text-xs">
                      <p className="text-warm">¿Eliminar esta tarjeta de liderazgo?</p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busyLeader}
                          onClick={() => void handleDeleteLeader(member)}
                          className="px-3 py-1 rounded-full bg-accent text-white text-[11px] font-semibold"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          disabled={busyLeader}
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
                        disabled={busyLeader || idx === 0}
                        onClick={() => void handleMoveLeader(idx, -1)}
                        className="p-1.5 rounded-full border border-linea text-warm hover:border-accent disabled:opacity-35"
                        title="Subir orden"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyLeader || idx === sortedLeaders.length - 1}
                        onClick={() => void handleMoveLeader(idx, 1)}
                        className="p-1.5 rounded-full border border-linea text-warm hover:border-accent disabled:opacity-35"
                        title="Bajar orden"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditLeaderModal(member)}
                        className="px-3 py-1 rounded-full border border-linea text-warm hover:border-accent inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(member.id)}
                        className="px-3 py-1 rounded-full border border-linea text-muted hover:text-accent hover:border-accent inline-flex items-center gap-1"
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
      </div>

      {/* Modal Agregar / Editar Liderazgo */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-xl editorial-card-static rounded-3xl p-6 sm:p-7 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Sección 2.3 · Liderazgo Institucional</p>
                <h3 className="editorial-title text-3xl mt-1">
                  {editingLeader ? (
                    <>
                      Editar <em>Liderazgo</em>
                    </>
                  ) : (
                    <>
                      Agregar <em>Integrante</em>
                    </>
                  )}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 rounded-full border border-linea text-muted hover:text-crema"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLeader} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Nombre Completo *</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={leaderName}
                    onChange={(e) => setLeaderName(e.target.value)}
                    placeholder="Ej. Rev. Juan Carlos Méndez"
                    className="admin-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Cargo / Título *</label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={leaderRoleTitle}
                    onChange={(e) => setLeaderRoleTitle(e.target.value)}
                    placeholder="Ej. Pastor Principal"
                    className="admin-input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Grupo de Liderazgo *</label>
                  <select
                    value={leaderCategory}
                    onChange={(e) => setLeaderCategory(e.target.value as LeadershipCategory)}
                    className="admin-input"
                  >
                    <option value="PASTOR_PRINCIPAL">Pastor Principal</option>
                    <option value="CUERPO_OFICIAL">Cuerpo Oficial / Diáconos</option>
                    <option value="LIDERES">Líderes</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Estado de Publicación *</label>
                  <select
                    value={leaderStatus}
                    onChange={(e) => setLeaderStatus(e.target.value as LeadershipStatus)}
                    className="admin-input"
                  >
                    <option value="DRAFT">Borrador (Oculto)</option>
                    <option value="PUBLISHED">Publicado (Visible en Portal)</option>
                    <option value="ARCHIVED">Archivado</option>
                  </select>
                </div>
              </div>

              <EntityFileField
                label="Fotografía (Opcional)"
                helperText="Selecciona de la biblioteca, sube una foto nueva o usa una URL https:// validada. «Quitar imagen» solo desvincula esta tarjeta."
                value={{
                  fileId: leaderPhotoFileId,
                  storageKey: leaderPhotoKey,
                  externalUrl: leaderPhotoUrl,
                }}
                onChange={(next) => {
                  setLeaderPhotoFileId(next.fileId);
                  setLeaderPhotoKey(next.storageKey);
                  setLeaderPhotoUrl(next.externalUrl ?? '');
                }}
                allowedCategories={['IMAGE']}
                allowExternalUrl
                externalUrlPlaceholder="Opcional: https://dominio-seguro.org/foto.jpg"
                defaultUploadVisibility="PUBLIC_PORTAL"
                publicPortalField
                removeButtonLabel="Quitar imagen"
                disabled={busyLeader}
                compact
              />

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">Breve Reseña Ministerial</label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={leaderBio}
                  onChange={(e) => setLeaderBio(e.target.value)}
                  placeholder="Trayectoria pastoral, servicio congregacional o versículo lema..."
                  className="admin-input"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyLeader}
                  className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                >
                  {busyLeader ? 'Guardando...' : 'Guardar Tarjeta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}