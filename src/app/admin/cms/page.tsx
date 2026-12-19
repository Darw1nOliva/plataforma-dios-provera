'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Palette,
  CalendarClock,
  BookOpen,
  Layers,
  MapPin,
  Newspaper,
  Lock,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import { CmsIdentityTab } from '@/components/admin/cms/CmsIdentityTab';
import { CmsSchedulesTab } from '@/components/admin/cms/CmsSchedulesTab';
import { CmsAboutLeadershipTab } from '@/components/admin/cms/CmsAboutLeadershipTab';
import { CmsMinistriesTab } from '@/components/admin/cms/CmsMinistriesTab';
import { CmsLocationTab } from '@/components/admin/cms/CmsLocationTab';
import { CmsNewsEventsTab } from '@/components/admin/cms/CmsNewsEventsTab';
import {
  DEFAULT_SITE_SETTINGS,
  INITIAL_NEWS_CATEGORIES,
  OFFICIAL_CHURCH_NAME,
  OFFICIAL_GOOGLE_MAPS_URL,
  SUGGESTED_HISTORY_AD,
  SUGGESTED_MISSION_AD,
  SUGGESTED_VISION_AD,
} from '@/lib/cms/defaults';
import type {
  BoardMemberEntry,
  LeadershipMemberRecord,
  MinistryBoardTermRecord,
  MinistryRecord,
  NewsEventRecord,
  SiteSettingsRecord,
  WeeklyScheduleRecord,
} from '@/lib/cms/types';

type CmsTabId = 'identidad' | 'horarios' | 'nosotros' | 'ministerios' | 'ubicacion' | 'noticias';

interface DirectoryUserSummary {
  userId: string;
  fullName: string;
  email: string;
  baseRole: string;
  departmentId: string | null;
}

const VALID_TABS: readonly CmsTabId[] = [
  'identidad',
  'horarios',
  'nosotros',
  'ministerios',
  'ubicacion',
  'noticias',
];

function isValidCmsTab(value: string | null): value is CmsTabId {
  return value !== null && (VALID_TABS as readonly string[]).includes(value);
}

function CmsWorkspaceContent() {
  const { session } = useAuth();
  const searchParams = useSearchParams();

  const canManageFullCms = Boolean(session?.permissions.canManageCMS);
  const canManageNews = Boolean(session?.permissions.canManageNews);

  const requestedTab = searchParams.get('tab');
  const [selectedTab, setSelectedTab] = useState<CmsTabId | null>(null);

  const activeTab: CmsTabId = useMemo(() => {
    if (!canManageFullCms) return 'noticias';
    if (selectedTab) return selectedTab;
    if (isValidCmsTab(requestedTab)) return requestedTab;
    return 'identidad';
  }, [canManageFullCms, selectedTab, requestedTab]);

  const [settings, setSettings] = useState<SiteSettingsRecord>(DEFAULT_SITE_SETTINGS);
  const [schedules, setSchedules] = useState<WeeklyScheduleRecord[]>([]);
  const [leaders, setLeaders] = useState<LeadershipMemberRecord[]>([]);
  const [ministries, setMinistries] = useState<MinistryRecord[]>([]);
  const [boardTerms, setBoardTerms] = useState<MinistryBoardTermRecord[]>([]);
  const [newsList, setNewsList] = useState<NewsEventRecord[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<DirectoryUserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadAllCmsData = useCallback(async () => {
    if (!session || (!canManageFullCms && !canManageNews)) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const models = client.models;

      const [
        settingsSettled,
        schedulesSettled,
        leadersSettled,
        ministriesSettled,
        boardTermsSettled,
        newsSettled,
        usersSettled,
      ] = await Promise.allSettled([
        models.SiteSettings
          ? models.SiteSettings.get({ settingKey: 'MAIN' })
          : Promise.resolve({ data: null }),
        models.WeeklySchedule
          ? models.WeeklySchedule.list({ limit: 200 })
          : Promise.resolve({ data: [] }),
        models.LeadershipMember
          ? models.LeadershipMember.list({ limit: 200 })
          : Promise.resolve({ data: [] }),
        models.Ministry
          ? models.Ministry.list({ limit: 200 })
          : Promise.resolve({ data: [] }),
        models.MinistryBoardTerm
          ? models.MinistryBoardTerm.list({ limit: 200 })
          : Promise.resolve({ data: [] }),
        models.NewsEvent
          ? models.NewsEvent.list({ limit: 200 })
          : Promise.resolve({ data: [] }),
        canManageFullCms && models.UserProfile
          ? models.UserProfile.list({ limit: 200 })
          : Promise.resolve({ data: [] }),
      ]);

      const settledResults = [
        settingsSettled,
        schedulesSettled,
        leadersSettled,
        ministriesSettled,
        boardTermsSettled,
        newsSettled,
        usersSettled,
      ];
      const rejectedCount = settledResults.filter((r) => r.status === 'rejected').length;
      if (rejectedCount > 0) {
        setLoadError(
          'Algunas secciones del CMS no pudieron sincronizarse por completo. Puedes reintentar con «Sincronizar CMS».'
        );
      }

      const settingsRes =
        settingsSettled.status === 'fulfilled' ? settingsSettled.value : { data: null };
      const schedulesRes =
        schedulesSettled.status === 'fulfilled' ? schedulesSettled.value : { data: [] };
      const leadersRes =
        leadersSettled.status === 'fulfilled' ? leadersSettled.value : { data: [] };
      const ministriesRes =
        ministriesSettled.status === 'fulfilled' ? ministriesSettled.value : { data: [] };
      const boardTermsRes =
        boardTermsSettled.status === 'fulfilled' ? boardTermsSettled.value : { data: [] };
      const newsRes = newsSettled.status === 'fulfilled' ? newsSettled.value : { data: [] };
      const usersRes = usersSettled.status === 'fulfilled' ? usersSettled.value : { data: [] };

      const s = settingsRes.data;
      if (s) {
        setSettings({
          settingKey: 'MAIN',
          churchName: s.churchName || OFFICIAL_CHURCH_NAME,
          city: s.city || 'Honduras',
          currencyCode: s.currencyCode ?? 'HNL',
          currencySymbol: s.currencySymbol ?? 'L.',
          timezone: s.timezone ?? 'America/Tegucigalpa',
          logoFileId: s.logoFileId ?? null,
          logoKey: s.logoKey ?? null,
          logoUrl: s.logoUrl ?? null,
          motto: s.motto ?? DEFAULT_SITE_SETTINGS.motto,
          mottoMode: s.mottoMode === 'CUSTOM' ? 'CUSTOM' : 'NATIONAL_AD',
          nationalMotto: s.nationalMotto ?? DEFAULT_SITE_SETTINGS.nationalMotto,
          customMotto: s.customMotto ?? '',
          welcomeTitle: s.welcomeTitle ?? DEFAULT_SITE_SETTINGS.welcomeTitle,
          welcomePhrase: s.welcomePhrase ?? DEFAULT_SITE_SETTINGS.welcomePhrase,
          accentColor:
            s.accentColor === 'BLUE' ||
            s.accentColor === 'CRIMSON' ||
            s.accentColor === 'EMERALD' ||
            s.accentColor === 'PURPLE' ||
            s.accentColor === 'OCHRE' ||
            s.accentColor === 'GOLD'
              ? s.accentColor
              : 'GOLD',
          churchNameFont:
            s.churchNameFont === 'DANCING_SCRIPT' ||
            s.churchNameFont === 'GREAT_VIBES' ||
            s.churchNameFont === 'CAVEAT'
              ? s.churchNameFont
              : 'DEFAULT',
          appFont:
            s.appFont === 'MERRIWEATHER' ||
            s.appFont === 'OPEN_SANS' ||
            s.appFont === 'INTER' ||
            s.appFont === 'LIBRE_BASKERVILLE'
              ? s.appFont
              : 'DEFAULT',
          aboutSubtitle: s.aboutSubtitle ?? DEFAULT_SITE_SETTINGS.aboutSubtitle,
          vision: s.vision ?? SUGGESTED_VISION_AD,
          mission: s.mission ?? SUGGESTED_MISSION_AD,
          history: s.history ?? SUGGESTED_HISTORY_AD,
          address: s.address ?? DEFAULT_SITE_SETTINGS.address,
          addressReference: s.addressReference ?? DEFAULT_SITE_SETTINGS.addressReference,
          googleMapsUrl: s.googleMapsUrl ?? OFFICIAL_GOOGLE_MAPS_URL,
          phone: s.phone ?? '',
          whatsapp: s.whatsapp ?? '',
          whatsappMessage: s.whatsappMessage ?? DEFAULT_SITE_SETTINGS.whatsappMessage,
          email: s.email ?? '',
          facebookUrl: s.facebookUrl ?? '',
          youtubeUrl: s.youtubeUrl ?? '',
          instagramUrl: s.instagramUrl ?? '',
          tiktokUrl: s.tiktokUrl ?? '',
          newsCategories: Array.isArray(s.newsCategories)
            ? s.newsCategories.filter((c): c is string => Boolean(c))
            : [...INITIAL_NEWS_CATEGORIES],
          paypalEnabled: Boolean(s.paypalEnabled),
          projectsSectionVisible: Boolean(s.projectsSectionVisible),
          donationsSectionVisible: Boolean(s.donationsSectionVisible),
          updatedBy: s.updatedBy ?? null,
          updatedAt: s.updatedAt ?? new Date().toISOString(),
        });
      }

      setSchedules(
        (schedulesRes.data ?? []).map((item): WeeklyScheduleRecord => ({
          id: item.id,
          dayOfWeek: item.dayOfWeek,
          timeLabel: item.timeLabel,
          title: item.title,
          location: item.location,
          sortOrder: item.sortOrder,
          status: item.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
          updatedBy: item.updatedBy ?? null,
        }))
      );

      setLeaders(
        (leadersRes.data ?? []).map((item): LeadershipMemberRecord => ({
          id: item.id,
          fullName: item.fullName,
          roleTitle: item.roleTitle,
          category:
            item.category === 'CUERPO_OFICIAL' || item.category === 'LIDERES'
              ? item.category
              : 'PASTOR_PRINCIPAL',
          bio: item.bio ?? '',
          photoFileId: item.photoFileId ?? null,
          photoKey: item.photoKey ?? null,
          photoUrl: item.photoUrl ?? null,
          sortOrder: item.sortOrder,
          status:
            item.status === 'PUBLISHED' || item.status === 'ARCHIVED' ? item.status : 'DRAFT',
          updatedBy: item.updatedBy ?? null,
        }))
      );

      setMinistries(
        (ministriesRes.data ?? []).map((item): MinistryRecord => ({
          id: item.id,
          slug: item.slug,
          name: item.name,
          shortDescription: item.shortDescription ?? '',
          scheduleInfo: item.scheduleInfo ?? '',
          coverFileId: item.coverFileId ?? null,
          coverKey: item.coverKey ?? null,
          coverUrl: item.coverUrl ?? null,
          sortOrder: item.sortOrder,
          status:
            item.status === 'INACTIVE' || item.status === 'ARCHIVED' ? item.status : 'ACTIVE',
          createdBy: item.createdBy ?? null,
          updatedBy: item.updatedBy ?? null,
        }))
      );

      setBoardTerms(
        (boardTermsRes.data ?? []).map((item): MinistryBoardTermRecord => {
          let parsedMembers: BoardMemberEntry[] = [];
          try {
            const raw = JSON.parse(item.membersJson);
            if (Array.isArray(raw)) parsedMembers = raw as BoardMemberEntry[];
          } catch {
            parsedMembers = [];
          }
          return {
            id: item.id,
            ministryId: item.ministryId,
            ministrySlug: item.ministrySlug,
            ministryName: item.ministryName,
            periodLabel: item.periodLabel,
            startDate: item.startDate,
            endDate: item.endDate ?? null,
            status: item.status === 'HISTORICAL' ? 'HISTORICAL' : 'ACTIVE',
            members: parsedMembers,
            notes: item.notes ?? '',
            updatedBy: item.updatedBy ?? null,
          };
        })
      );

      setNewsList(
        (newsRes.data ?? []).map((item): NewsEventRecord => ({
          id: item.id,
          title: item.title,
          category: item.category,
          eventDate: item.eventDate ?? null,
          ministryId: item.ministryId ?? null,
          ministryName: item.ministryName ?? null,
          summary: item.summary,
          imageFileId: item.imageFileId ?? null,
          imageKey: item.imageKey ?? null,
          imageUrl: item.imageUrl ?? null,
          attachmentFileId: item.attachmentFileId ?? null,
          canvaUrl: item.canvaUrl ?? null,
          isPinned: Boolean(item.isPinned),
          status: item.status === 'ARCHIVED' ? 'ARCHIVED' : 'PUBLISHED',
          authorUserId: item.authorUserId,
          authorName: item.authorName,
          authorRole: item.authorRole,
          publishedAt: item.publishedAt,
        }))
      );

      setDirectoryUsers(
        (usersRes.data ?? [])
          .filter((u) => u.status !== 'DISABLED')
          .map((u) => ({
            userId: u.userId,
            fullName: u.fullName,
            email: u.email,
            baseRole: u.baseRole ?? 'MIEM',
            departmentId: u.departmentId ?? null,
          }))
      );
    } catch (err) {
      console.error('[CMS_LOAD_ALL_ERROR]', err);
      setLoadError(
        'No se pudieron cargar los datos del CMS. Verifica tu conexión y presiona «Sincronizar CMS».'
      );
    } finally {
      setLoading(false);
    }
  }, [session, canManageFullCms, canManageNews]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadAllCmsData();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadAllCmsData]);

  const activeSchedules = useMemo(
    () =>
      schedules
        .filter((s) => s.status === 'ACTIVE')
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [schedules]
  );

  if (!session) return null;

  if (!canManageFullCms && !canManageNews) {
    return (
      <section className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent border border-accent mx-auto flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <p className="eyebrow">Acceso Restringido · Matriz v2.0</p>
        <h1 className="editorial-title text-4xl">
          Gestor de <em>Contenidos CMS</em>
        </h1>
        <p className="text-sm text-muted">
          Tu rol actual (<strong>{session.baseRole}</strong>) no cuenta con permisos de edición
          CMS ni publicación de noticias.
        </p>
      </section>
    );
  }

  const tabs: Array<{
    id: CmsTabId;
    label: string;
    icon: typeof Palette;
    visible: boolean;
  }> = [
    { id: 'identidad', label: '2.1 Identidad y Estilo', icon: Palette, visible: canManageFullCms },
    { id: 'horarios', label: '2.2 Horarios de Cultos', icon: CalendarClock, visible: canManageFullCms },
    { id: 'nosotros', label: '2.3 Quiénes Somos y Líderes', icon: BookOpen, visible: canManageFullCms },
    { id: 'ministerios', label: '2.4 Ministerios y Directivas', icon: Layers, visible: canManageFullCms },
    { id: 'ubicacion', label: '2.5 Ubicación y Contactos', icon: MapPin, visible: canManageFullCms },
    { id: 'noticias', label: '2.6 Noticias y Eventos', icon: Newspaper, visible: canManageNews },
  ];

  const settingsVersionKey = settings.updatedAt ?? 'initial';

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="eyebrow">Módulo 3 · Administración Institucional y Sitio Público</p>
          <h1 className="editorial-title text-4xl sm:text-5xl mt-1">
            Gestor de Contenidos <em>CMS</em>
          </h1>
        </div>

        <button
          type="button"
          onClick={() => void loadAllCmsData()}
          disabled={loading}
          className="px-4 py-2.5 rounded-full border border-linea bg-charcoal text-xs font-medium text-warm hover:border-accent transition inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sincronizar CMS
        </button>
      </div>

      {/* Pestañas de secciones 2.1 a 2.6 */}
      <div className="flex flex-nowrap overflow-x-auto no-scrollbar gap-2 pb-1">
        {tabs
          .filter((t) => t.visible)
          .map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTab(t.id)}
                className={`shrink-0 px-4 py-2 rounded-full text-xs sm:text-sm font-medium border transition inline-flex items-center gap-2 ${
                  active
                    ? 'bg-accent text-white border-accent font-semibold'
                    : 'bg-charcoal border-linea text-muted hover:text-crema'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
      </div>

      {loadError && (
        <div className="rounded-2xl p-3.5 border bg-rose-500/10 border-rose-500/35 text-rose-300 [[data-theme=light]_&]:text-rose-800 flex items-start gap-2 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {loading ? (
        <div className="editorial-card-static rounded-3xl p-12 text-center text-sm text-muted">
          Cargando configuración institucional y contenidos del Portal Público...
        </div>
      ) : (
        <>
          {activeTab === 'identidad' && canManageFullCms && (
            <CmsIdentityTab
              key={`identity-${settingsVersionKey}`}
              settings={settings}
              onSaved={loadAllCmsData}
            />
          )}

          {activeTab === 'horarios' && canManageFullCms && (
            <CmsSchedulesTab schedules={schedules} onRefresh={loadAllCmsData} />
          )}

          {activeTab === 'nosotros' && canManageFullCms && (
            <CmsAboutLeadershipTab
              key={`about-${settingsVersionKey}`}
              settings={settings}
              leaders={leaders}
              onRefresh={loadAllCmsData}
            />
          )}

          {activeTab === 'ministerios' && canManageFullCms && (
            <CmsMinistriesTab
              ministries={ministries}
              boardTerms={boardTerms}
              directoryUsers={directoryUsers}
              onRefresh={loadAllCmsData}
            />
          )}

          {activeTab === 'ubicacion' && canManageFullCms && (
            <CmsLocationTab
              key={`location-${settingsVersionKey}`}
              settings={settings}
              activeSchedules={activeSchedules}
              onSaved={loadAllCmsData}
            />
          )}

          {activeTab === 'noticias' && canManageNews && (
            <CmsNewsEventsTab
              newsList={newsList}
              ministries={ministries}
              savedCategories={settings.newsCategories}
              onRefresh={loadAllCmsData}
            />
          )}
        </>
      )}
    </section>
  );
}

export default function AdminCmsPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-7xl mx-auto px-4 py-12 text-center text-sm text-muted">
          Preparando Gestor de Contenidos CMS...
        </div>
      }
    >
      <CmsWorkspaceContent />
    </Suspense>
  );
}