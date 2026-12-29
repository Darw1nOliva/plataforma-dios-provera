'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Church,
  CalendarClock,
  MapPin,
  BookOpen,
  Users,
  Layers,
  Newspaper,
  Phone,
  MessageCircle,
  Mail,
  ExternalLink,
  Pin,
  Calendar,
  Building2,
  ShieldCheck,
  ArrowRight,
  Home,
  Paperclip,
  Download,
  Loader2,
  Palette,
  AlertTriangle,
} from 'lucide-react';
import { ViewTransitionLink } from '@/components/layout/ViewTransitionLink';
import { useAuth } from '@/components/auth/AuthProvider'
import { PortalEasterEgg } from '@/components/public/PortalEasterEgg';
;
import {
  LEADERSHIP_CATEGORY_META,
  OFFICIAL_GOOGLE_MAPS_URL,
  resolveEffectiveMotto,
} from '@/lib/cms/defaults';
import { buildWhatsappHref, isValidHttpsUrl } from '@/lib/cms/media';
import {
  downloadStoredFile,
  resolveEntityMediaUrl,
} from '@/lib/files/fileManagerService';
import type {
  LeadershipMemberRecord,
  MinistryRecord,
  NewsEventRecord,
  SiteSettingsRecord,
  WeeklyScheduleRecord,
} from '@/lib/cms/types';

interface PublicPortalViewProps {
  settings: SiteSettingsRecord;
  schedules: WeeklyScheduleRecord[];
  leaders: LeadershipMemberRecord[];
  ministries: MinistryRecord[];
  news: NewsEventRecord[];
}

type PublicSectionId =
  | 'inicio'
  | 'horarios'
  | 'quienes-somos'
  | 'ministerios'
  | 'noticias'
  | 'ubicacion';

const PUBLIC_NAV_ITEMS: { id: PublicSectionId; label: string }[] = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'horarios', label: 'Horarios' },
  { id: 'quienes-somos', label: 'Quiénes Somos' },
  { id: 'ministerios', label: 'Ministerios' },
  { id: 'noticias', label: 'Noticias' },
  { id: 'ubicacion', label: 'Ubicación' },
];

function isPublicSectionId(value: string): value is PublicSectionId {
  return PUBLIC_NAV_ITEMS.some((item) => item.id === value);
}

export function PublicPortalView({
  settings,
  schedules,
  leaders,
  ministries,
  news,
}: PublicPortalViewProps) {
  const { session } = useAuth();
  const isAuthenticated = Boolean(session);

  const [activeView, setActiveView] = useState<PublicSectionId>('inicio');
  const [newsCategoryFilter, setNewsCategoryFilter] = useState<string>('ALL');
  const [logoSrc, setLogoSrc] = useState<string | null>(null);
  const [leaderPhotos, setLeaderPhotos] = useState<Record<string, string>>({});
  const [ministryCovers, setMinistryCovers] = useState<Record<string, string>>({});
  const [newsImages, setNewsImages] = useState<Record<string, string>>({});
  const [downloadingNewsId, setDownloadingNewsId] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  useEffect(() => {
    const syncFromHash = () => {
      const hash = window.location.hash.replace('#', '').trim();
      if (isPublicSectionId(hash)) {
        setActiveView(hash);
      }
    };

    const timer = window.setTimeout(syncFromHash, 0);
    window.addEventListener('hashchange', syncFromHash);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('hashchange', syncFromHash);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const [resolvedLogo, leaderEntries, ministryEntries, newsEntries] = await Promise.all([
        resolveEntityMediaUrl({
          fileId: settings.logoFileId ?? null,
          storageKey: settings.logoKey ?? null,
          externalUrl: settings.logoUrl ?? null,
          preferAuthenticated: isAuthenticated,
        }),
        Promise.all(
          leaders.map(async (l) => {
            const url = await resolveEntityMediaUrl({
              fileId: l.photoFileId ?? null,
              storageKey: l.photoKey ?? null,
              externalUrl: l.photoUrl ?? null,
              preferAuthenticated: isAuthenticated,
            });
            return [l.id, url] as const;
          })
        ),
        Promise.all(
          ministries.map(async (m) => {
            const url = await resolveEntityMediaUrl({
              fileId: m.coverFileId ?? null,
              storageKey: m.coverKey ?? null,
              externalUrl: m.coverUrl ?? null,
              preferAuthenticated: isAuthenticated,
            });
            return [m.id, url] as const;
          })
        ),
        Promise.all(
          news.map(async (n) => {
            const url = await resolveEntityMediaUrl({
              fileId: n.imageFileId ?? null,
              storageKey: n.imageKey ?? null,
              externalUrl: n.imageUrl ?? null,
              preferAuthenticated: isAuthenticated,
            });
            return [n.id, url] as const;
          })
        ),
      ]);

      if (cancelled) return;

      setLogoSrc(resolvedLogo);

      const nextLeaderPhotos: Record<string, string> = {};
      for (const [id, url] of leaderEntries) {
        if (url) nextLeaderPhotos[id] = url;
      }
      setLeaderPhotos(nextLeaderPhotos);

      const nextMinistryCovers: Record<string, string> = {};
      for (const [id, url] of ministryEntries) {
        if (url) nextMinistryCovers[id] = url;
      }
      setMinistryCovers(nextMinistryCovers);

      const nextNewsImages: Record<string, string> = {};
      for (const [id, url] of newsEntries) {
        if (url) nextNewsImages[id] = url;
      }
      setNewsImages(nextNewsImages);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isAuthenticated,
    settings.logoFileId,
    settings.logoKey,
    settings.logoUrl,
    leaders,
    ministries,
    news,
  ]);

  const handleSelectView = useCallback((viewId: PublicSectionId) => {
    setActiveView(viewId);
    setAttachmentError(null);
    if (typeof window !== 'undefined') {
      const nextUrl =
        viewId === 'inicio' ? window.location.pathname : `${window.location.pathname}#${viewId}`;
      window.history.replaceState(null, '', nextUrl);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleDownloadNewsAttachment = useCallback(async (item: NewsEventRecord) => {
    if (!item.attachmentFileId) return;
    setDownloadingNewsId(item.id);
    setAttachmentError(null);
    try {
      const res = await downloadStoredFile(item.attachmentFileId);
      if (!res.ok) {
        setAttachmentError(res.message);
      }
    } catch {
      setAttachmentError('No se pudo descargar el documento adjunto. Intenta nuevamente.');
    } finally {
      setDownloadingNewsId(null);
    }
  }, []);

  const effectiveMotto = resolveEffectiveMotto(settings);
  const mapsHref = isValidHttpsUrl(settings.googleMapsUrl)
    ? settings.googleMapsUrl
    : OFFICIAL_GOOGLE_MAPS_URL;
  const whatsappHref = buildWhatsappHref(settings.whatsapp, settings.whatsappMessage);

  const socialLinks = [
    { label: 'Facebook', url: settings.facebookUrl },
    { label: 'YouTube', url: settings.youtubeUrl },
    { label: 'Instagram', url: settings.instagramUrl },
    { label: 'TikTok', url: settings.tiktokUrl },
  ].filter((item) => isValidHttpsUrl(item.url));

  const pastorLeaders = leaders.filter((l) => l.category === 'PASTOR_PRINCIPAL');
  const officialBoardLeaders = leaders.filter((l) => l.category === 'CUERPO_OFICIAL');
  const ministryLeaders = leaders.filter((l) => l.category === 'LIDERES');

  const newsCategoriesAvailable = useMemo(() => {
    const unique = new Set<string>();
    for (const item of news) {
      if (item.category.trim()) unique.add(item.category.trim());
    }
    return Array.from(unique);
  }, [news]);

  const effectiveNewsFilter =
    newsCategoryFilter === 'ALL' || newsCategoriesAvailable.includes(newsCategoryFilter)
      ? newsCategoryFilter
      : 'ALL';

  const filteredNews = useMemo(() => {
    if (effectiveNewsFilter === 'ALL') return news;
    return news.filter((item) => item.category.trim() === effectiveNewsFilter);
  }, [news, effectiveNewsFilter]);

  const featuredSchedules = schedules.slice(0, 3);
  const featuredNews = news.slice(0, 2);

  return (
    <div className="pb-16">
      {/* BARRA PRINCIPAL INSTITUCIONAL FIJA (#main-header) */}
      <header
        id="main-header"
        className="no-print sticky top-12 z-40 topbar-glass border-b border-linea"
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="min-h-[64px] py-2 flex items-center justify-between gap-3">
            {/* Identidad institucional */}
            <button
              type="button"
              onClick={() => handleSelectView('inicio')}
              className="flex items-center gap-3 text-left min-w-0 group focus:outline-none"
              aria-label={`Ir al inicio de ${settings.churchName}`}
            >
              {logoSrc ? (
                <img
                  src={logoSrc}
                  alt={`Logotipo oficial de ${settings.churchName}`}
                  className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl object-contain bg-surface border border-linea p-1.5 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-accent-soft border border-accent text-accent flex items-center justify-center shrink-0">
                  <Church className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
              )}

              <div className="min-w-0">
                <p className="font-serif text-base sm:text-lg font-bold text-crema truncate group-hover:text-accent transition">
                  {settings.churchName}
                </p>
                <p className="text-[11px] text-muted truncate">
                  Asambleas de Dios &middot; {settings.city}
                </p>
              </div>
            </button>

            {/* Menú de navegación principal (Escritorio) */}
            <nav
              aria-label="Navegación principal del Portal Público"
              className="hidden lg:flex items-center gap-1 p-1 rounded-full bg-surface border border-linea"
            >
              {PUBLIC_NAV_ITEMS.map((item) => {
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectView(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                      isActive
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-warm hover:text-accent hover:bg-charcoal/50'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}

              {/* Botones futuros reservados (ocultos hasta habilitar módulos) */}
              <button
                type="button"
                data-reserved-nav="proyectos"
                hidden
                aria-hidden="true"
                tabIndex={-1}
              >
                Proyectos
              </button>
              <button
                type="button"
                data-reserved-nav="donar"
                hidden
                aria-hidden="true"
                tabIndex={-1}
              >
                Donar
              </button>
            </nav>

            {/* Botones de acción rápida */}
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={mapsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Cómo llegar</span>
                <span className="sm:hidden">Maps</span>
              </a>

              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs font-semibold text-warm hover:border-accent transition inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="hidden md:inline">Contáctanos</span>
                </a>
              )}
            </div>
          </div>

          {/* Menú de navegación principal (Móvil / Tablet) */}
          <nav
            aria-label="Navegación móvil del Portal Público"
            className="lg:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2.5 pt-0.5"
          >
            {PUBLIC_NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectView(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                    isActive
                      ? 'bg-accent text-white border-accent'
                      : 'bg-surface text-warm border-linea hover:border-accent'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* CONTENEDOR DE VISTAS INDEPENDIENTES CON TRANSICIÓN SUAVE (CROSSFADE) */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-10">
        <div key={activeView} className="portal-crossfade-view">
          {/* VISTA 1: INICIO */}
          {activeView === 'inicio' && (
            <div className="space-y-10">
              {/* Banner Principal Institucional */}
              <section className="editorial-card-static rounded-3xl p-7 sm:p-11 space-y-7">
                <div className="flex flex-col md:flex-row md:items-center gap-5">
                  {logoSrc ? (
                    <img
                      src={logoSrc}
                      alt={`Logotipo oficial de ${settings.churchName}`}
                      className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-contain bg-surface border border-linea p-2 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-accent-soft border border-accent text-accent flex items-center justify-center shrink-0">
                      <Church className="w-9 h-9" />
                    </div>
                  )}

                  <div className="space-y-1">
                    <p className="eyebrow">
                      Asambleas de Dios &middot; {settings.city}
                    </p>
                    <h1 className="editorial-title church-name-font text-3xl sm:text-5xl leading-tight">
                      {settings.churchName}
                    </h1>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end pt-4 border-t border-linea">
                  <div className="lg:col-span-8 space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-widest text-oroclaro">
                      {settings.welcomeTitle}
                    </p>
                    <p className="font-serif text-2xl sm:text-4xl text-crema leading-snug">
                      &ldquo;{effectiveMotto}&rdquo;
                    </p>
                    <p className="text-sm sm:text-base text-muted max-w-2xl leading-relaxed">
                      {settings.welcomePhrase}
                    </p>
                  </div>

                  <div className="lg:col-span-4 flex flex-wrap lg:justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => handleSelectView('horarios')}
                      className="px-5 py-2.5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2"
                    >
                      <CalendarClock className="w-4 h-4" />
                      Ver Horarios
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectView('ubicacion')}
                      className="px-5 py-2.5 rounded-full border border-linea bg-charcoal text-xs sm:text-sm font-semibold text-warm hover:border-accent transition inline-flex items-center gap-2"
                    >
                      <MapPin className="w-4 h-4 text-accent" />
                      Ubicación y Contacto
                    </button>
                  </div>
                </div>
              </section>

              {/* Resumen de Horarios Destacados */}
              <section className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <p className="eyebrow">Te esperamos en casa</p>
                    <h2 className="editorial-title text-2xl sm:text-4xl mt-1">
                      Horarios <em>Destacados</em>
                    </h2>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectView('horarios')}
                    className="text-xs font-semibold text-accent hover:underline inline-flex items-center gap-1.5 self-start sm:self-auto"
                  >
                    Ver todos los horarios ({schedules.length})
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {featuredSchedules.length === 0 ? (
                  <div className="editorial-card-static rounded-3xl p-6 text-center text-sm text-muted">
                    Los horarios semanales de cultos y reuniones estarán disponibles aquí próximamente.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {featuredSchedules.map((sch) => (
                      <article
                        key={sch.id}
                        className="editorial-card rounded-3xl p-5 flex flex-col justify-between space-y-3"
                      >
                        <div className="space-y-2">
                          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent-soft border border-accent text-accent text-xs font-semibold">
                            <CalendarClock className="w-3.5 h-3.5" />
                            {sch.dayOfWeek} &middot; {sch.timeLabel}
                          </div>
                          <h3 className="font-serif text-xl sm:text-2xl text-crema leading-snug">
                            {sch.title}
                          </h3>
                        </div>

                        <p className="text-xs text-muted inline-flex items-center gap-1.5 pt-2 border-t border-linea">
                          <MapPin className="w-3.5 h-3.5 text-accent shrink-0" />
                          {sch.location}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              {/* Accesos Ejecutivos a Secciones del Portal */}
              <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <article className="editorial-card rounded-3xl p-6 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
                      <BookOpen className="w-4 h-4" />
                      Identidad y Liderazgo
                    </div>
                    <h3 className="font-serif text-2xl text-crema">Quiénes Somos</h3>
                    <p className="text-xs text-muted leading-relaxed line-clamp-3">
                      {settings.mission}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectView('quienes-somos')}
                    className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 pt-2 border-t border-linea hover:underline"
                  >
                    Conocer misión, visión y liderazgo
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </article>

                <article className="editorial-card rounded-3xl p-6 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
                      <Layers className="w-4 h-4" />
                      Servicio Congregacional
                    </div>
                    <h3 className="font-serif text-2xl text-crema">Ministerios Activos</h3>
                    <p className="text-xs text-muted leading-relaxed">
                      {ministries.length > 0
                        ? `Contamos con ${ministries.length} ministerios y departamentos activos sirviendo a la congregación.`
                        : 'Conoce las áreas de servicio y discipulado de nuestra iglesia.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectView('ministerios')}
                    className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 pt-2 border-t border-linea hover:underline"
                  >
                    Explorar ministerios
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </article>

                <article className="editorial-card rounded-3xl p-6 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
                      <Newspaper className="w-4 h-4" />
                      Vida Congregacional
                    </div>
                    <h3 className="font-serif text-2xl text-crema">Noticias y Eventos</h3>
                    <p className="text-xs text-muted leading-relaxed line-clamp-3">
                      {featuredNews[0]
                        ? `${featuredNews[0].title}: ${featuredNews[0].summary}`
                        : 'Mantente al día con los avisos oficiales y próximos eventos.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectView('noticias')}
                    className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 pt-2 border-t border-linea hover:underline"
                  >
                    Ver noticias y avisos
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </article>
              </section>
            </div>
          )}

          {/* VISTA 2: HORARIOS DE CULTOS Y REUNIONES */}
          {activeView === 'horarios' && (
            <section id="horarios" className="portal-section-anchor space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <p className="eyebrow">Te esperamos en casa</p>
                  <h1 className="editorial-title text-3xl sm:text-5xl mt-1">
                    Horarios de <em>Cultos y Reuniones</em>
                  </h1>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-muted">Hora oficial de Honduras (UTC-6)</span>
                  <button
                    type="button"
                    onClick={() => handleSelectView('inicio')}
                    className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5"
                  >
                    <Home className="w-3.5 h-3.5 text-accent" />
                    Inicio
                  </button>
                </div>
              </div>

              {schedules.length === 0 ? (
                <div className="editorial-card-static rounded-3xl p-8 text-center text-sm text-muted">
                  Los horarios semanales de cultos y reuniones estarán disponibles aquí próximamente.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {schedules.map((sch) => (
                    <article
                      key={sch.id}
                      className="editorial-card rounded-3xl p-6 flex flex-col justify-between space-y-4"
                    >
                      <div className="space-y-2">
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent-soft border border-accent text-accent text-xs font-semibold">
                          <CalendarClock className="w-3.5 h-3.5" />
                          {sch.dayOfWeek} &middot; {sch.timeLabel}
                        </div>
                        <h2 className="font-serif text-2xl sm:text-3xl text-crema leading-snug">
                          {sch.title}
                        </h2>
                      </div>

                      <p className="text-xs text-muted inline-flex items-center gap-1.5 pt-2 border-t border-linea">
                        <MapPin className="w-3.5 h-3.5 text-accent shrink-0" />
                        {sch.location}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* VISTA 3: QUIÉNES SOMOS, HISTORIA Y LIDERAZGO */}
          {activeView === 'quienes-somos' && (
            <section id="quienes-somos" className="portal-section-anchor space-y-8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="max-w-3xl space-y-2">
                  <p className="eyebrow">Identidad y Propósito</p>
                  <h1 className="editorial-title text-3xl sm:text-5xl">
                    Quiénes <em>Somos</em>
                  </h1>
                  <p className="text-sm text-muted">{settings.aboutSubtitle}</p>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectView('inicio')}
                  className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <Home className="w-3.5 h-3.5 text-accent" />
                  Inicio
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <article className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-3">
                  <div className="inline-flex items-center gap-2 text-accent text-xs font-bold uppercase tracking-wider">
                    <BookOpen className="w-4 h-4" />
                    Nuestra Misión
                  </div>
                  <p className="text-sm sm:text-base text-warm leading-relaxed">
                    {settings.mission}
                  </p>
                </article>

                <article className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-3">
                  <div className="inline-flex items-center gap-2 text-accent text-xs font-bold uppercase tracking-wider">
                    <BookOpen className="w-4 h-4" />
                    Nuestra Visión
                  </div>
                  <p className="text-sm sm:text-base text-warm leading-relaxed">
                    {settings.vision}
                  </p>
                </article>
              </div>

              <article className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-3">
                <p className="eyebrow">Legado Congregacional</p>
                <h2 className="font-serif text-2xl sm:text-3xl text-crema">Nuestra Historia</h2>
                <p className="text-sm sm:text-base text-warm leading-relaxed whitespace-pre-line">
                  {settings.history}
                </p>
              </article>

              {leaders.length > 0 && (
                <div className="space-y-6 pt-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-5 h-5 text-accent" />
                    <h2 className="font-serif text-2xl sm:text-3xl text-crema">
                      Liderazgo Congregacional
                    </h2>
                  </div>

                  {(
                    [
                      { key: 'PASTOR_PRINCIPAL', items: pastorLeaders },
                      { key: 'CUERPO_OFICIAL', items: officialBoardLeaders },
                      { key: 'LIDERES', items: ministryLeaders },
                    ] as const
                  )
                    .filter((group) => group.items.length > 0)
                    .map((group) => (
                      <div key={group.key} className="space-y-3">
                        <p className="text-xs font-semibold uppercase tracking-wider text-oroclaro">
                          {LEADERSHIP_CATEGORY_META[group.key].label}
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {group.items.map((member) => {
                            const photo = leaderPhotos[member.id];
                            return (
                              <article
                                key={member.id}
                                className="editorial-card rounded-3xl p-5 flex items-start gap-4"
                              >
                                {photo ? (
                                  <img
                                    src={photo}
                                    alt={member.fullName}
                                    loading="lazy"
                                    className="w-16 h-16 rounded-2xl object-cover border border-linea shrink-0"
                                  />
                                ) : (
                                  <div className="w-16 h-16 rounded-2xl bg-tinta2 border border-linea flex items-center justify-center font-serif text-2xl text-oroclaro shrink-0">
                                    {member.fullName.slice(0, 1).toUpperCase()}
                                  </div>
                                )}

                                <div className="min-w-0 space-y-1">
                                  <h3 className="font-serif text-xl text-crema leading-tight">
                                    {member.fullName}
                                  </h3>
                                  <p className="text-xs font-semibold text-accent">
                                    {member.roleTitle}
                                  </p>
                                  {member.bio && (
                                    <p className="text-xs text-muted leading-relaxed pt-1">
                                      {member.bio}
                                    </p>
                                  )}
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </section>
          )}

          {/* VISTA 4: MINISTERIOS Y DEPARTAMENTOS ACTIVOS */}
          {activeView === 'ministerios' && (
            <section id="ministerios" className="portal-section-anchor space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <p className="eyebrow">Servicio y Discipulado</p>
                  <h1 className="editorial-title text-3xl sm:text-5xl mt-1">
                    Ministerios y <em>Departamentos</em>
                  </h1>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectView('inicio')}
                  className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <Home className="w-3.5 h-3.5 text-accent" />
                  Inicio
                </button>
              </div>

              {ministries.length === 0 ? (
                <div className="editorial-card-static rounded-3xl p-8 text-center text-sm text-muted">
                  Pronto compartiremos nuestros ministerios y departamentos activos.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {ministries.map((m) => {
                    const cover = ministryCovers[m.id];
                    return (
                      <article
                        key={m.id}
                        className="editorial-card rounded-3xl overflow-hidden flex flex-col justify-between"
                      >
                        {cover && (
                          <img
                            src={cover}
                            alt={m.name}
                            loading="lazy"
                            className="w-full h-40 object-cover border-b border-linea"
                          />
                        )}
                        <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                          <div className="space-y-2">
                            <div className="inline-flex items-center gap-1.5 text-xs text-accent font-semibold">
                              <Layers className="w-3.5 h-3.5" />
                              Ministerio Activo
                            </div>
                            <h2 className="font-serif text-2xl text-crema">{m.name}</h2>
                            {m.shortDescription && (
                              <p className="text-xs text-muted leading-relaxed">
                                {m.shortDescription}
                              </p>
                            )}
                          </div>

                          {m.scheduleInfo && (
                            <p className="text-xs text-oroclaro pt-2 border-t border-linea">
                              {m.scheduleInfo}
                            </p>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* VISTA 5: NOTICIAS Y PRÓXIMOS EVENTOS */}
          {activeView === 'noticias' && (
            <section id="noticias" className="portal-section-anchor space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <p className="eyebrow">Vida Congregacional</p>
                  <h1 className="editorial-title text-3xl sm:text-5xl mt-1">
                    Noticias y <em>Próximos Eventos</em>
                  </h1>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectView('inicio')}
                  className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <Home className="w-3.5 h-3.5 text-accent" />
                  Inicio
                </button>
              </div>

              {newsCategoriesAvailable.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setNewsCategoryFilter('ALL')}
                    className={`px-3.5 py-1.5 rounded-full text-xs border transition ${
                      effectiveNewsFilter === 'ALL'
                        ? 'bg-accent text-white border-accent font-semibold'
                        : 'bg-surface border-linea text-warm hover:border-accent'
                    }`}
                  >
                    Todas ({news.length})
                  </button>
                  {newsCategoriesAvailable.map((cat) => {
                    const active = effectiveNewsFilter === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setNewsCategoryFilter(cat)}
                        className={`px-3.5 py-1.5 rounded-full text-xs border transition ${
                          active
                            ? 'bg-accent text-white border-accent font-semibold'
                            : 'bg-surface border-linea text-warm hover:border-accent'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}

              {attachmentError && (
                <div className="rounded-2xl p-3.5 border bg-rose-500/10 border-rose-500/35 text-xs text-rose-300 [[data-theme=light]_&]:text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{attachmentError}</span>
                </div>
              )}

              {filteredNews.length === 0 ? (
                <div className="editorial-card-static rounded-3xl p-8 text-center text-sm text-muted">
                  No hay avisos o eventos recientes publicados en esta categoría.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredNews.map((item) => {
                    const coverImage = newsImages[item.id];
                    const safeCanvaHref =
                      item.canvaUrl && isValidHttpsUrl(item.canvaUrl) ? item.canvaUrl : null;
                    const hasAttachment = Boolean(item.attachmentFileId);
                    const isDownloading = downloadingNewsId === item.id;

                    return (
                      <article
                        key={item.id}
                        className="editorial-card rounded-3xl overflow-hidden flex flex-col justify-between"
                      >
                        {coverImage && (
                          <img
                            src={coverImage}
                            alt={item.title}
                            loading="lazy"
                            className="w-full h-44 object-cover border-b border-linea"
                          />
                        )}

                        <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.isPinned && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-accent text-white inline-flex items-center gap-1">
                                  <Pin className="w-2.5 h-2.5" />
                                  Aviso Prioritario
                                </span>
                              )}
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent-soft text-accent border border-accent inline-flex items-center gap-1">
                                <Newspaper className="w-2.5 h-2.5" />
                                {item.category}
                              </span>
                              {item.eventDate && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-tinta2 text-oroclaro border border-linea inline-flex items-center gap-1">
                                  <Calendar className="w-2.5 h-2.5" />
                                  {item.eventDate}
                                </span>
                              )}
                            </div>

                            <h2 className="font-serif text-2xl text-crema leading-snug">
                              {item.title}
                            </h2>
                            <p className="text-xs sm:text-sm text-muted leading-relaxed whitespace-pre-line">
                              {item.summary}
                            </p>
                          </div>

                          <div className="space-y-2.5 pt-2.5 border-t border-linea">
                            {(safeCanvaHref || hasAttachment) && (
                              <div className="flex flex-wrap items-center gap-2">
                                {safeCanvaHref && (
                                  <a
                                    href={safeCanvaHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-1.5 rounded-full bg-accent-soft border border-accent/50 text-accent text-[11px] font-semibold hover:opacity-90 transition inline-flex items-center gap-1.5"
                                  >
                                    <Palette className="w-3.5 h-3.5" />
                                    Ver afiche / diseño
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}

                                {hasAttachment &&
                                  (isAuthenticated ? (
                                    <button
                                      type="button"
                                      disabled={isDownloading}
                                      onClick={() => void handleDownloadNewsAttachment(item)}
                                      className="px-3 py-1.5 rounded-full border border-linea bg-surface text-[11px] font-semibold text-warm hover:border-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      {isDownloading ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                                      ) : (
                                        <Download className="w-3.5 h-3.5 text-accent" />
                                      )}
                                      {isDownloading ? 'Descargando...' : 'Descargar adjunto'}
                                    </button>
                                  ) : (
                                    <ViewTransitionLink
                                      href="/admin/login"
                                      prefetch={false}
                                      className="px-3 py-1.5 rounded-full border border-linea bg-surface text-[11px] font-medium text-muted hover:text-crema hover:border-accent transition inline-flex items-center gap-1.5"
                                    >
                                      <Paperclip className="w-3 h-3 text-accent" />
                                      Adjunto (requiere acceso)
                                    </ViewTransitionLink>
                                  ))}
                              </div>
                            )}

                            {item.ministryName && (
                              <p className="text-[11px] text-oroclaro inline-flex items-center gap-1.5">
                                <Building2 className="w-3.5 h-3.5 text-accent shrink-0" />
                                {item.ministryName}
                              </p>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* VISTA 6: UBICACIÓN, CONTACTOS Y HORARIOS SEMANALES */}
          {activeView === 'ubicacion' && (
            <section id="ubicacion" className="portal-section-anchor space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <p className="eyebrow">Visítanos y Comunícate</p>
                  <h1 className="editorial-title text-3xl sm:text-5xl mt-1">
                    Ubicación, Contactos y <em>Horarios</em>
                  </h1>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectView('inicio')}
                  className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <Home className="w-3.5 h-3.5 text-accent" />
                  Inicio
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-6 editorial-card-static rounded-3xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
                  <div className="space-y-4">
                    <h2 className="font-serif text-2xl sm:text-3xl text-crema">
                      {settings.churchName}
                    </h2>

                    <div className="space-y-2.5 text-sm text-warm">
                      <p className="flex items-start gap-2.5">
                        <MapPin className="w-4 h-4 text-accent shrink-0 mt-1" />
                        <span>{settings.address}</span>
                      </p>
                      {settings.addressReference && (
                        <p className="text-xs text-muted pl-6">{settings.addressReference}</p>
                      )}
                      {settings.phone && (
                        <p className="flex items-center gap-2.5 text-xs sm:text-sm">
                          <Phone className="w-4 h-4 text-accent shrink-0" />
                          <span>{settings.phone}</span>
                        </p>
                      )}
                      {settings.email && (
                        <p className="flex items-center gap-2.5 text-xs sm:text-sm">
                          <Mail className="w-4 h-4 text-accent shrink-0" />
                          <span>{settings.email}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-3 pt-2">
                      <a
                        href={mapsHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-5 py-2.5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2"
                      >
                        <MapPin className="w-4 h-4" />
                        Ver en Google Maps
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>

                      {whatsappHref && (
                        <a
                          href={whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-5 py-2.5 rounded-full border border-linea bg-surface text-xs sm:text-sm font-semibold text-warm hover:border-accent transition inline-flex items-center gap-2"
                        >
                          <MessageCircle className="w-4 h-4 text-emerald-400" />
                          WhatsApp Directo
                        </a>
                      )}
                    </div>
                  </div>

                  {socialLinks.length > 0 && (
                    <div className="pt-4 border-t border-linea space-y-2">
                      <p className="text-xs font-semibold text-muted uppercase tracking-wider">
                        Redes Sociales Oficiales
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {socialLinks.map((social) => (
                          <a
                            key={social.label}
                            href={social.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3.5 py-1.5 rounded-full border border-linea bg-surface text-xs text-warm hover:border-accent transition inline-flex items-center gap-1.5"
                          >
                            {social.label}
                            <ExternalLink className="w-3 h-3 text-accent" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-6 editorial-card-static rounded-3xl p-6 sm:p-8 space-y-4">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-5 h-5 text-accent" />
                    <h2 className="font-serif text-2xl sm:text-3xl text-crema">
                      Horarios de Cultos Semanales
                    </h2>
                  </div>

                  {schedules.length === 0 ? (
                    <p className="text-xs text-muted">
                      Consulta nuestros horarios semanales próximamente.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {schedules.map((sch) => (
                        <div
                          key={sch.id}
                          className="rounded-2xl bg-surface border border-linea px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                        >
                          <div>
                            <p className="font-serif text-lg text-crema">{sch.title}</p>
                            <p className="text-xs text-muted">{sch.location}</p>
                          </div>
                          <span className="text-xs font-semibold text-accent shrink-0">
                            {sch.dayOfWeek} &middot; {sch.timeLabel}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* SLOTS DINÁMICOS RESERVADOS PARA FUTURO DESARROLLO */}
      <section
        id="proyectos"
        data-slot="proyectos"
        aria-hidden={!settings.projectsSectionVisible}
        className={settings.projectsSectionVisible ? 'max-w-7xl mx-auto px-4' : 'hidden'}
      />
      <section
        id="donaciones"
        data-slot="donaciones"
        aria-hidden={!settings.donationsSectionVisible}
        className={settings.donationsSectionVisible ? 'max-w-7xl mx-auto px-4' : 'hidden'}
      />

      {/* Pie de página institucional */}
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12">
        <div className="border-t border-linea pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted">
          <p>
            &copy; {new Date().getFullYear()} {settings.churchName} &middot; {settings.city}
          </p>
          <ViewTransitionLink
            href="/admin"
            prefetch={false}
            className="inline-flex items-center gap-1.5 text-warm hover:text-accent transition"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-accent" />
            Acceso Administrativo
          </ViewTransitionLink>
        </div>
      </footer>

      <PortalEasterEgg />
    </div>
  );
}