import { cache } from 'react';
import { cookies } from 'next/headers';
import { generateServerClientUsingCookies } from '@aws-amplify/adapter-nextjs/data';
import type { Schema } from '@/../amplify/data/resource';
import { getAmplifyServerOutputs } from '@/lib/amplify-server-outputs';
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
  LeadershipMemberRecord,
  MinistryRecord,
  NewsEventRecord,
  SiteSettingsRecord,
  WeeklyScheduleRecord,
} from '@/lib/cms/types';

export interface PublicSiteSettingsResult {
  settings: SiteSettingsRecord;
  loadedFromServer: boolean;
}

export interface PublicPortalDataResult {
  settings: SiteSettingsRecord;
  schedules: WeeklyScheduleRecord[];
  leaders: LeadershipMemberRecord[];
  ministries: MinistryRecord[];
  news: NewsEventRecord[];
  loadedFromServer: boolean;
}

function createPublicServerClient() {
  const outputs = getAmplifyServerOutputs();
  if (!outputs) return null;

  return generateServerClientUsingCookies<Schema>({
    config: outputs as Parameters<typeof generateServerClientUsingCookies>[0]['config'],
    cookies,
  });
}

function mapRawSiteSettings(
  s: NonNullable<Awaited<ReturnType<ReturnType<typeof generateServerClientUsingCookies<Schema>>['models']['SiteSettings']['get']>>['data']>
): SiteSettingsRecord {
  const raw = s as typeof s & { logoFileId?: string | null };
  return {
    settingKey: 'MAIN',
    churchName: s.churchName || OFFICIAL_CHURCH_NAME,
    city: s.city || 'Honduras',
    currencyCode: s.currencyCode ?? 'HNL',
    currencySymbol: s.currencySymbol ?? 'L.',
    timezone: s.timezone ?? 'America/Tegucigalpa',
    logoFileId: raw.logoFileId ?? null,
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
    updatedAt: s.updatedAt ?? null,
  };
}

/**
 * Obtiene SiteSettings en el servidor (deduplicado por request HTTP con React.cache).
 * Permite inyectar data-accent, data-church-font y data-app-font directamente en <html>.
 */
export const fetchPublicSiteSettingsServer = cache(
  async (): Promise<PublicSiteSettingsResult> => {
    try {
      const client = createPublicServerClient();
      if (!client) {
        return { settings: DEFAULT_SITE_SETTINGS, loadedFromServer: false };
      }

      const res = await client.models.SiteSettings.get(
        { settingKey: 'MAIN' },
        { authMode: 'apiKey' }
      );
      if (!res.data) {
        return { settings: DEFAULT_SITE_SETTINGS, loadedFromServer: false };
      }

      return {
        settings: mapRawSiteSettings(res.data),
        loadedFromServer: true,
      };
    } catch (err) {
      console.error('[SSR_SITE_SETTINGS_ERROR]', err);
      return { settings: DEFAULT_SITE_SETTINGS, loadedFromServer: false };
    }
  }
);

/**
 * Carga completa del Portal Público en el servidor (eliminando el parpadeo de estado vacío en `/`).
 */
export const fetchPublicPortalDataServer = cache(
  async (): Promise<PublicPortalDataResult> => {
    try {
      const client = createPublicServerClient();
      if (!client) {
        return {
          settings: DEFAULT_SITE_SETTINGS,
          schedules: [],
          leaders: [],
          ministries: [],
          news: [],
          loadedFromServer: false,
        };
      }

      const [settingsResult, schedulesRes, leadersRes, ministriesRes, newsRes] =
        await Promise.all([
          fetchPublicSiteSettingsServer(),
          client.models.WeeklySchedule.list({ limit: 100, authMode: 'apiKey' }),
          client.models.LeadershipMember.list({ limit: 100, authMode: 'apiKey' }),
          client.models.Ministry.list({ limit: 100, authMode: 'apiKey' }),
          client.models.NewsEvent.list({ limit: 100, authMode: 'apiKey' }),
        ]);

      const schedules: WeeklyScheduleRecord[] = (schedulesRes.data ?? [])
        .filter((item) => item.status === 'ACTIVE')
        .map(
          (item): WeeklyScheduleRecord => ({
            id: item.id,
            dayOfWeek: item.dayOfWeek,
            timeLabel: item.timeLabel,
            title: item.title,
            location: item.location,
            sortOrder: item.sortOrder,
            status: 'ACTIVE',
            updatedBy: item.updatedBy ?? null,
          })
        )
        .sort((a, b) => a.sortOrder - b.sortOrder);

      const leaders: LeadershipMemberRecord[] = (leadersRes.data ?? [])
        .filter((item) => item.status === 'PUBLISHED')
        .map((item): LeadershipMemberRecord => {
          const raw = item as typeof item & { photoFileId?: string | null };
          return {
            id: item.id,
            fullName: item.fullName,
            roleTitle: item.roleTitle,
            category:
              item.category === 'CUERPO_OFICIAL' || item.category === 'LIDERES'
                ? item.category
                : 'PASTOR_PRINCIPAL',
            bio: item.bio ?? '',
            photoFileId: raw.photoFileId ?? null,
            photoKey: item.photoKey ?? null,
            photoUrl: item.photoUrl ?? null,
            sortOrder: item.sortOrder,
            status: 'PUBLISHED',
            updatedBy: item.updatedBy ?? null,
          };
        })
        .sort((a, b) => a.sortOrder - b.sortOrder);

      const ministries: MinistryRecord[] = (ministriesRes.data ?? [])
        .filter((item) => item.status === 'ACTIVE')
        .map((item): MinistryRecord => {
          const raw = item as typeof item & {
            coverFileId?: string | null;
            coverUrl?: string | null;
          };
          return {
            id: item.id,
            slug: item.slug,
            name: item.name,
            shortDescription: item.shortDescription ?? '',
            scheduleInfo: item.scheduleInfo ?? '',
            coverFileId: raw.coverFileId ?? null,
            coverKey: item.coverKey ?? null,
            coverUrl: raw.coverUrl ?? null,
            sortOrder: item.sortOrder,
            status: 'ACTIVE',
            createdBy: item.createdBy ?? null,
            updatedBy: item.updatedBy ?? null,
          };
        })
        .sort((a, b) => a.sortOrder - b.sortOrder);

      const news: NewsEventRecord[] = (newsRes.data ?? [])
        .filter((item) => item.status === 'PUBLISHED')
        .map((item): NewsEventRecord => {
          const raw = item as typeof item & {
            imageFileId?: string | null;
            imageKey?: string | null;
            imageUrl?: string | null;
            attachmentFileId?: string | null;
            canvaUrl?: string | null;
          };
          return {
            id: item.id,
            title: item.title,
            category: item.category,
            eventDate: item.eventDate ?? null,
            ministryId: item.ministryId ?? null,
            ministryName: item.ministryName ?? null,
            summary: item.summary,
            imageFileId: raw.imageFileId ?? null,
            imageKey: raw.imageKey ?? null,
            imageUrl: raw.imageUrl ?? null,
            attachmentFileId: raw.attachmentFileId ?? null,
            canvaUrl: raw.canvaUrl ?? null,
            isPinned: Boolean(item.isPinned),
            status: 'PUBLISHED',
            authorUserId: item.authorUserId,
            authorName: item.authorName,
            authorRole: item.authorRole,
            publishedAt: item.publishedAt,
          };
        })
        .sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
        });

      return {
        settings: settingsResult.settings,
        schedules,
        leaders,
        ministries,
        news,
        loadedFromServer: true,
      };
    } catch (err) {
      console.error('[SSR_PUBLIC_PORTAL_ERROR]', err);
      return {
        settings: DEFAULT_SITE_SETTINGS,
        schedules: [],
        leaders: [],
        ministries: [],
        news: [],
        loadedFromServer: false,
      };
    }
  }
);