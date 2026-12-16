'use client';

import { useEffect, useState } from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { PublicPortalView } from '@/components/public/PublicPortalView';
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

export default function HomePage() {
  const [settings, setSettings] = useState<SiteSettingsRecord>(DEFAULT_SITE_SETTINGS);
  const [schedules, setSchedules] = useState<WeeklyScheduleRecord[]>([]);
  const [leaders, setLeaders] = useState<LeadershipMemberRecord[]>([]);
  const [ministries, setMinistries] = useState<MinistryRecord[]>([]);
  const [news, setNews] = useState<NewsEventRecord[]>([]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'apiKey' });

        const [settingsRes, schedulesRes, leadersRes, ministriesRes, newsRes] =
          await Promise.all([
            client.models.SiteSettings.get({ settingKey: 'MAIN' }),
            client.models.WeeklySchedule.list({ limit: 100 }),
            client.models.LeadershipMember.list({ limit: 100 }),
            client.models.Ministry.list({ limit: 100 }),
            client.models.NewsEvent.list({ limit: 100 }),
          ]);

        if (cancelled) return;

        const s = settingsRes.data;
        if (s) {
          setSettings({
            settingKey: 'MAIN',
            churchName: s.churchName || OFFICIAL_CHURCH_NAME,
            city: s.city || 'Honduras',
            currencyCode: s.currencyCode ?? 'HNL',
            currencySymbol: s.currencySymbol ?? 'L.',
            timezone: s.timezone ?? 'America/Tegucigalpa',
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
          });
        }

        const activeSchedules: WeeklyScheduleRecord[] = (schedulesRes.data ?? [])
          .filter((item) => item.status === 'ACTIVE')
          .map((item): WeeklyScheduleRecord => ({
            id: item.id,
            dayOfWeek: item.dayOfWeek,
            timeLabel: item.timeLabel,
            title: item.title,
            location: item.location,
            sortOrder: item.sortOrder,
            status: 'ACTIVE',
            updatedBy: item.updatedBy ?? null,
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        setSchedules(activeSchedules);

        const publishedLeaders: LeadershipMemberRecord[] = (leadersRes.data ?? [])
          .filter((item) => item.status === 'PUBLISHED')
          .map((item): LeadershipMemberRecord => ({
            id: item.id,
            fullName: item.fullName,
            roleTitle: item.roleTitle,
            category:
              item.category === 'CUERPO_OFICIAL' || item.category === 'LIDERES'
                ? item.category
                : 'PASTOR_PRINCIPAL',
            bio: item.bio ?? '',
            photoKey: item.photoKey ?? null,
            photoUrl: item.photoUrl ?? null,
            sortOrder: item.sortOrder,
            status: 'PUBLISHED',
            updatedBy: item.updatedBy ?? null,
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        setLeaders(publishedLeaders);

        const activeMinistries: MinistryRecord[] = (ministriesRes.data ?? [])
          .filter((item) => item.status === 'ACTIVE')
          .map((item): MinistryRecord => ({
            id: item.id,
            slug: item.slug,
            name: item.name,
            shortDescription: item.shortDescription ?? '',
            scheduleInfo: item.scheduleInfo ?? '',
            coverKey: item.coverKey ?? null,
            sortOrder: item.sortOrder,
            status: 'ACTIVE',
            createdBy: item.createdBy ?? null,
            updatedBy: item.updatedBy ?? null,
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        setMinistries(activeMinistries);

        const publishedNews: NewsEventRecord[] = (newsRes.data ?? [])
          .filter((item) => item.status === 'PUBLISHED')
          .map((item): NewsEventRecord => ({
            id: item.id,
            title: item.title,
            category: item.category,
            eventDate: item.eventDate ?? null,
            ministryId: item.ministryId ?? null,
            ministryName: item.ministryName ?? null,
            summary: item.summary,
            isPinned: Boolean(item.isPinned),
            status: 'PUBLISHED',
            authorUserId: item.authorUserId,
            authorName: item.authorName,
            authorRole: item.authorRole,
            publishedAt: item.publishedAt,
          }))
          .sort((a, b) => {
            if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
            return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
          });
        setNews(publishedNews);
      } catch (err) {
        console.error('[PUBLIC_PORTAL_LOAD_ERROR]', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <PublicPortalView
      settings={settings}
      schedules={schedules}
      leaders={leaders}
      ministries={ministries}
      news={news}
    />
  );
}