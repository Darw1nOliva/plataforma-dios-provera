/* eslint-disable @next/next/no-img-element */
'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  Users,
  History,
  DollarSign,
  ClipboardList,
  Newspaper,
  HandHeart,
  Lock,
  CheckCircle2,
  CalendarClock,
  Hash,
  Archive,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import { ViewTransitionLink } from '@/components/layout/ViewTransitionLink';
import { OfficialReportHeader } from '@/components/shared/OfficialReportHeader';
import { matchesUserDepartment, slugifyMinistry } from '@/lib/cms/defaults';
import { resolveMediaUrl } from '@/lib/cms/media';
import {
  DepartmentalGovernancePolicy,
  type GovernanceActorContext,
} from '@/lib/governance/departmentalGovernancePolicy';
import type {
  BoardMemberEntry,
  BoardTermStatus,
  MinistryBoardTermRecord,
  MinistryRecord,
  NewsEventRecord,
  NewsEventStatus,
} from '@/lib/cms/types';
import { formatHondurasDateTime } from '@/lib/security/formatters';

function safeDecodeSlug(rawSlug: string | undefined): string {
  if (!rawSlug) return '';
  try {
    return decodeURIComponent(rawSlug).trim();
  } catch {
    return rawSlug.trim();
  }
}

export default function MinistryDepartmentSubpage() {
  const params = useParams<{ slug: string }>();
  const slug = safeDecodeSlug(params?.slug);
  const { session } = useAuth();

  const [ministry, setMinistry] = useState<MinistryRecord | null>(null);
  const [coverSrc, setCoverSrc] = useState<string | null>(null);
  const [boardTerms, setBoardTerms] = useState<MinistryBoardTermRecord[]>([]);
  const [deptNews, setDeptNews] = useState<NewsEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadDepartmentWorkspace = useCallback(async () => {
    if (!session || !slug) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const [minRes, termsRes, newsRes] = await Promise.all([
        client.models.Ministry.list({ limit: 200 }),
        client.models.MinistryBoardTerm.list({ limit: 200 }),
        client.models.NewsEvent.list({ limit: 200 }),
      ]);

      if (minRes.errors?.length) {
        throw new Error(minRes.errors[0]?.message ?? 'Error al consultar Ministry.');
      }

      const normalizedSlug = slugifyMinistry(slug);
      const found = (minRes.data ?? []).find(
        (m) =>
          m.id === slug ||
          slugifyMinistry(m.slug ?? '') === normalizedSlug ||
          slugifyMinistry(m.name) === normalizedSlug
      );

      if (!found) {
        setMinistry(null);
        setCoverSrc(null);
        setLoading(false);
        return;
      }

      const canonicalSlug = found.slug?.trim() || slugifyMinistry(found.name);
      const canonicalNameSlug = slugifyMinistry(found.name);

      const mappedMinistry: MinistryRecord = {
        id: found.id,
        slug: canonicalSlug,
        name: found.name,
        shortDescription: found.shortDescription ?? '',
        scheduleInfo: found.scheduleInfo ?? '',
        coverFileId: found.coverFileId ?? null,
        coverKey: found.coverKey ?? null,
        coverUrl: found.coverUrl ?? null,
        sortOrder: found.sortOrder,
        status:
          found.status === 'INACTIVE' || found.status === 'ARCHIVED' ? found.status : 'ACTIVE',
        createdBy: found.createdBy ?? null,
        updatedBy: found.updatedBy ?? null,
      };
      setMinistry(mappedMinistry);

      if (mappedMinistry.coverFileId || mappedMinistry.coverKey || mappedMinistry.coverUrl) {
        const resolved = await resolveMediaUrl({
          fileId: mappedMinistry.coverFileId ?? null,
          key: mappedMinistry.coverKey,
          url: mappedMinistry.coverUrl ?? null,
          preferAuthenticated: true,
        });
        setCoverSrc(resolved);
      } else {
        setCoverSrc(null);
      }

      const mappedTerms: MinistryBoardTermRecord[] = (termsRes.data ?? [])
        .filter((t) => t.ministryId === found.id)
        .map((t): MinistryBoardTermRecord => {
          let parsed: BoardMemberEntry[] = [];
          try {
            const raw = JSON.parse(t.membersJson);
            if (Array.isArray(raw)) parsed = raw as BoardMemberEntry[];
          } catch {
            parsed = [];
          }
          const termStatus: BoardTermStatus =
            t.status === 'HISTORICAL' ? 'HISTORICAL' : 'ACTIVE';
          return {
            id: t.id,
            ministryId: t.ministryId,
            ministrySlug: t.ministrySlug,
            ministryName: t.ministryName,
            periodLabel: t.periodLabel,
            startDate: t.startDate,
            endDate: t.endDate ?? null,
            status: termStatus,
            members: parsed,
            notes: t.notes ?? '',
            updatedBy: t.updatedBy ?? null,
          };
        })
        .sort((a, b) => b.startDate.localeCompare(a.startDate));
      setBoardTerms(mappedTerms);

      const mappedNews: NewsEventRecord[] = (newsRes.data ?? [])
        .filter((n) => {
          if (n.ministryId === found.id) return true;
          if (!n.ministryName) return false;
          const newsMinSlug = slugifyMinistry(n.ministryName);
          return newsMinSlug === canonicalSlug || newsMinSlug === canonicalNameSlug;
        })
        .map((n): NewsEventRecord => {
          const newsStatus: NewsEventStatus =
            n.status === 'ARCHIVED' ? 'ARCHIVED' : 'PUBLISHED';
          return {
            id: n.id,
            title: n.title,
            category: n.category,
            eventDate: n.eventDate ?? null,
            ministryId: n.ministryId ?? null,
            ministryName: n.ministryName ?? null,
            summary: n.summary,
            imageFileId: n.imageFileId ?? null,
            imageKey: n.imageKey ?? null,
            imageUrl: n.imageUrl ?? null,
            attachmentFileId: n.attachmentFileId ?? null,
            canvaUrl: n.canvaUrl ?? null,
            isPinned: Boolean(n.isPinned),
            status: newsStatus,
            authorUserId: '',
            authorName: n.authorName,
            authorRole: n.authorRole,
            publishedAt: n.publishedAt,
          };
        })
        .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
      setDeptNews(mappedNews);
    } catch (err) {
      console.error('[MINISTRY_SUBPAGE_LOAD_ERROR]', err);
      setLoadError('No se pudo cargar la información del departamento en este momento.');
    } finally {
      setLoading(false);
    }
  }, [session, slug]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadDepartmentWorkspace();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadDepartmentWorkspace]);

  if (!session) return null;

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-14 text-center text-sm text-muted">
        Cargando espacio administrativo departamental...
      </div>
    );
  }

  if (loadError) {
    return (
      <section className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="eyebrow">Subpágina Departamental · Sección 2.4</p>
        <p className="text-sm text-rose-300 [[data-theme=light]_&]:text-rose-800">{loadError}</p>
        <button
          type="button"
          onClick={() => void loadDepartmentWorkspace()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold"
        >
          Reintentar carga
        </button>
      </section>
    );
  }

  if (!ministry) {
    return (
      <section className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="eyebrow">Subpágina Departamental · Sección 2.4</p>
        <h1 className="editorial-title text-4xl">
          Ministerio no <em>encontrado</em>
        </h1>
        <p className="text-sm text-muted">
          El ministerio solicitado no existe o aún no ha sido registrado en el catálogo oficial.
        </p>
        <ViewTransitionLink
          href="/admin/cms?tab=ministerios"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Ir a Ministerios y Departamentos
        </ViewTransitionLink>
      </section>
    );
  }

  // Control estricto ABAC v2.0: SA, ADM, AUD o integrante asignado a este departamento
  const isGlobalReader =
    session.baseRole === 'SA' || session.baseRole === 'ADM' || session.baseRole === 'AUD';
  const normalizedUserDept = session.departmentId ? slugifyMinistry(session.departmentId) : '';
  const belongsToDepartment =
    matchesUserDepartment(session.departmentId, ministry) ||
    session.departmentId === ministry.id ||
    (Boolean(normalizedUserDept) &&
      (normalizedUserDept === ministry.slug ||
        normalizedUserDept === slugifyMinistry(ministry.name)));

  if (!isGlobalReader && !belongsToDepartment) {
    return (
      <section className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent border border-accent mx-auto flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <p className="eyebrow">Aislamiento Departamental · ABAC v2.0</p>
        <h1 className="editorial-title text-4xl">
          Acceso <em>Restringido</em>
        </h1>
        <p className="text-sm text-muted">
          Solo los usuarios asignados a <strong>{ministry.name}</strong> o la administración
          central (SA / ADM / AUD) pueden acceder a esta subpágina departamental.
        </p>
      </section>
    );
  }

  const isArchived = ministry.status === 'ARCHIVED';
  const isAuditor = session.baseRole === 'AUD';

  const governanceActor: GovernanceActorContext = {
    userId: session.userId,
    fullName: session.fullName,
    baseRole: session.baseRole,
    departmentId: session.departmentId,
    canFinance: session.capabilities.finance,
    canActivities: session.capabilities.activities,
    canGeneralTreasury: session.capabilities.generalTreasury,
    status: 'ACTIVE',
  };

  const canAccessDeptFinanceContainer =
    !isArchived &&
    DepartmentalGovernancePolicy.canAccessDepartmentContainer(governanceActor, ministry.slug) &&
    (session.baseRole !== 'OP' || session.capabilities.finance);

  const canAccessDeptActivitiesContainer =
    !isArchived &&
    DepartmentalGovernancePolicy.canAccessDepartmentContainer(governanceActor, ministry.slug) &&
    (session.baseRole !== 'OP' || session.capabilities.activities);

  const activeBoard = boardTerms.find((t) => t.status === 'ACTIVE');
  const historicalBoards = boardTerms.filter((t) => t.status === 'HISTORICAL');

  const moduleSlots = [
    {
      code: '✦ FIN',
      title: 'Borradores Financieros y Libro Departamental',
      icon: DollarSign,
      enabled: canAccessDeptFinanceContainer || isAuditor || isArchived,
      description:
        'Libro contable departamental en moneda local o USD: registro de ingresos/egresos (✦ FIN), validación inmutable por Líder/ADM y publicación en Portal Interno.',
      actionHref: canAccessDeptFinanceContainer
        ? `/admin/finanzas?dept=${encodeURIComponent(ministry.slug)}`
        : '/admin/finanzas',
      actionLabel: canAccessDeptFinanceContainer
        ? 'Abrir Finanzas del Departamento'
        : 'Ver Informes Publicados (Nivel 3)',
    },
    {
      code: '✦ ACT',
      title: 'Informes de Actividades (9 Secciones)',
      icon: ClipboardList,
      enabled: canAccessDeptActivitiesContainer || isAuditor || isArchived,
      description:
        'Informes de actividades en 9 secciones con matriz de frutos y permanencia, validación inmutable SHA-256, impresión oficial Carta y consolidado global.',
      actionHref: canAccessDeptActivitiesContainer
        ? `/admin/actividades?dept=${encodeURIComponent(ministry.slug)}`
        : '/admin/actividades',
      actionLabel: canAccessDeptActivitiesContainer
        ? 'Abrir Actividades del Departamento'
        : 'Ver Informes Publicados (Nivel 3)',
    },
    {
      code: '✦ MED',
      title: 'Noticias, Avisos y Recursos Canva',
      icon: Newspaper,
      enabled: !isArchived && session.permissions.canManageNews,
      description:
        'Publica comunicados y eventos especiales de este ministerio directamente en el Portal Público.',
      actionHref: '/admin/cms?tab=noticias',
      actionLabel: 'Publicar en Noticias (2.6)',
    },
    {
      code: '✦ TES-G',
      title: 'Bandeja de Donaciones',
      icon: HandHeart,
      enabled: !isArchived && session.permissions.canManageDonationInbox,
      description:
        'Espacio reservado para seguimiento de avisos y ofrendas asignadas cuando el módulo de Tesorería esté habilitado.',
      actionHref: null,
      actionLabel: 'Bandeja Tesorería (Próxima Fase)',
    },
  ];

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewTransitionLink
          href={session.permissions.canManageMinistries ? '/admin/cms?tab=ministerios' : '/admin'}
          className="text-xs font-semibold text-muted hover:text-crema inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver
        </ViewTransitionLink>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full text-[11px] font-mono bg-surface text-muted border border-linea inline-flex items-center gap-1">
            <Hash className="w-3 h-3 text-accent" />
            ID: {ministry.id}
          </span>
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-accent-soft text-accent border border-accent">
            Subpágina Departamental · {ministry.status}
          </span>
        </div>
      </div>

      {/* Encabezado Oficial Institucional obligatorio */}
      <OfficialReportHeader
        reportTitle={`Espacio Administrativo · ${ministry.name}`}
        reportSubtitle="Gestión Departamental y Directiva Vigente"
        departmentName={ministry.name}
      />

      {isArchived && (
        <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/40 text-xs text-amber-300 [[data-theme=light]_&]:text-amber-800 flex items-center gap-2.5">
          <Archive className="w-4 h-4 shrink-0" />
          <span>
            Este departamento se encuentra <strong>Archivado (Histórico)</strong>. Su historial de
            directivas, noticias e informes publicados se conserva intacto en modo solo lectura.
          </span>
        </div>
      )}

      {/* Resumen del Ministerio */}
      <div className="editorial-card-static rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center gap-5">
        {coverSrc && (
          <img
            src={coverSrc}
            alt={ministry.name}
            className="w-20 h-20 rounded-2xl object-cover border border-linea bg-charcoal shrink-0"
          />
        )}
        <div className="space-y-2 min-w-0">
          <h1 className="editorial-title text-3xl sm:text-4xl">{ministry.name}</h1>
          {ministry.shortDescription && (
            <p className="text-sm text-muted leading-relaxed">{ministry.shortDescription}</p>
          )}
          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
            {ministry.scheduleInfo && (
              <p className="text-oroclaro inline-flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-accent" />
                Horario habitual: {ministry.scheduleInfo}
              </p>
            )}
            <p className="font-mono text-muted">
              Ruta: <code>/admin/ministerios/{ministry.slug}</code>
            </p>
          </div>
        </div>
      </div>

      {/* Espacios preparados para ✦ FIN, ✦ ACT, ✦ MED y ✦ TES-G */}
      <div className="space-y-3">
        <h2 className="font-serif text-2xl text-crema">
          Espacios Operativos del Departamento (Matriz v2.0)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {moduleSlots.map((slot) => {
            const Icon = slot.icon;
            return (
              <article
                key={slot.code}
                className="editorial-card-static rounded-3xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-accent-soft text-accent border border-accent">
                      {slot.code}
                    </span>
                    <Icon className="w-4 h-4 text-accent" />
                  </div>
                  <h3 className="font-serif text-xl text-crema leading-snug">{slot.title}</h3>
                  <p className="text-xs text-muted leading-relaxed">{slot.description}</p>
                </div>

                {slot.actionHref && slot.enabled ? (
                  <ViewTransitionLink
                    href={slot.actionHref}
                    className="w-full py-2 px-3 rounded-full bg-accent text-white text-xs font-semibold text-center hover-bg-accent transition"
                  >
                    {slot.actionLabel}
                  </ViewTransitionLink>
                ) : (
                  <span className="w-full py-2 px-3 rounded-full bg-surface border border-linea text-[11px] text-muted text-center">
                    {slot.enabled ? slot.actionLabel : 'Sin permiso en este espacio'}
                  </span>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {/* Directiva Vigente e Historial */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 editorial-card-static rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-accent" />
            <h2 className="font-serif text-2xl text-crema">Directiva Vigente</h2>
          </div>

          {!activeBoard ? (
            <p className="text-xs text-muted">
              Aún no se ha publicado una directiva vigente para este período.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-oroclaro">{activeBoard.periodLabel}</span>
                <span className="text-muted">
                  Desde {activeBoard.startDate}
                  {activeBoard.endDate ? ` hasta ${activeBoard.endDate}` : ''}
                </span>
              </div>

              <div className="space-y-2">
                {activeBoard.members.map((m) => (
                  <div
                    key={m.userId}
                    className="rounded-2xl bg-surface border border-linea px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-crema">{m.fullName}</p>
                      <p className="text-[11px] text-muted">{m.email}</p>
                    </div>
                    <div className="text-right">
                      <span className="px-2.5 py-0.5 rounded-full bg-accent-soft text-accent border border-accent font-semibold text-[11px]">
                        {m.positionTitle}
                      </span>
                      <p className="text-[10px] text-muted mt-0.5">Rol: {m.baseRole}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {historicalBoards.length > 0 && (
            <div className="pt-3 border-t border-linea space-y-2">
              <p className="text-xs font-semibold text-warm inline-flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-accent" />
                Historial de Directivas Anteriores
              </p>
              {historicalBoards.map((hist) => (
                <div
                  key={hist.id}
                  className="rounded-2xl bg-obsidian/60 border border-linea p-3 text-xs space-y-1"
                >
                  <p className="font-semibold text-warm">
                    {hist.periodLabel} ({hist.startDate} → {hist.endDate ?? 'Cierre'})
                  </p>
                  <p className="text-[11px] text-muted">
                    {hist.members.map((m) => `${m.positionTitle}: ${m.fullName}`).join(' · ')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Comunicados recientes del departamento */}
        <div className="lg:col-span-6 editorial-card-static rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-accent" />
              <h2 className="font-serif text-2xl text-crema">Noticias del Departamento</h2>
            </div>
            {!isArchived && session.permissions.canManageNews && (
              <ViewTransitionLink
                href="/admin/cms?tab=noticias"
                className="text-xs font-semibold text-accent hover:underline"
              >
                + Publicar
              </ViewTransitionLink>
            )}
          </div>

          {deptNews.length === 0 ? (
            <p className="text-xs text-muted">
              Aún no se han publicado noticias o eventos vinculados a este ministerio.
            </p>
          ) : (
            <div className="space-y-3">
              {deptNews.slice(0, 6).map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl bg-surface border border-linea p-4 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent-soft text-accent border border-accent">
                      {item.category}
                    </span>
                    <span className="text-[11px] text-muted">
                      {formatHondurasDateTime(item.publishedAt)}
                    </span>
                  </div>
                  <h3 className="font-serif text-lg text-crema">{item.title}</h3>
                  <p className="text-muted leading-relaxed">{item.summary}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

