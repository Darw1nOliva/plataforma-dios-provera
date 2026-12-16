import type {
  AccentPreset,
  AppFontPreset,
  ChurchNameFontPreset,
  LeadershipCategory,
  SchemaAccentColor,
  SchemaAppFont,
  SchemaChurchNameFont,
  SiteSettingsRecord,
} from './types';

export const OFFICIAL_CHURCH_NAME = 'Iglesia Dios Proveerá, de las Asambleas de Dios';
export const OFFICIAL_GOOGLE_MAPS_URL = 'https://maps.app.goo.gl/X8ejRZiMeLapiZbs8';

export const NATIONAL_AD_MOTTO =
  'Proclamando a Cristo, edificando familias y sirviendo con fe en el poder del Espíritu Santo.';

export const SUGGESTED_VISION_AD =
  'Ser una congregación cristocéntrica, llena del Espíritu Santo, comprometida con la proclamación integral del Evangelio, la formación de discípulos firmes en la Palabra y el servicio solidario a nuestras familias y comunidad.';

export const SUGGESTED_MISSION_AD =
  'Glorificar a Dios mediante la adoración ferviente, la predicación fiel de las Sagradas Escrituras, la evangelización activa, la comunión fraternal y el equipamiento espiritual de cada generación para cumplir la Gran Comisión.';

export const SUGGESTED_HISTORY_AD =
  'Iglesia Dios Proveerá, perteneciente a las Asambleas de Dios, nació con el propósito de levantar un altar de oración, enseñanza bíblica y restauración familiar en nuestra comunidad. A lo largo de los años, la fidelidad del Señor ha sostenido cada paso de fe, consolidando ministerios de servicio, discipulado y alcance misionero.';

export const INITIAL_NEWS_CATEGORIES: string[] = [
  'Noticia',
  'Evento especial',
  'Aviso pastoral',
  'Jóvenes',
  'Misiones',
  'Comunidad',
];

export const LEADERSHIP_CATEGORY_META: Record<
  LeadershipCategory,
  { label: string; badge: string; description: string }
> = {
  PASTOR_PRINCIPAL: {
    label: 'Pastor Principal',
    badge: 'Pastorado',
    description: 'Dirección espiritual, enseñanza bíblica y cuidado pastoral de la congregación.',
  },
  CUERPO_OFICIAL: {
    label: 'Cuerpo Oficial / Diáconos',
    badge: 'Cuerpo Oficial',
    description: 'Administración institucional, apoyo pastoral y resguardo congregacional.',
  },
  LIDERES: {
    label: 'Líderes de Ministerios',
    badge: 'Liderazgo',
    description: 'Coordinación de departamentos, discipulado y servicio comunitario.',
  },
};

export const DEFAULT_SITE_SETTINGS: SiteSettingsRecord = {
  settingKey: 'MAIN',
  churchName: OFFICIAL_CHURCH_NAME,
  city: 'Honduras',
  currencyCode: 'HNL',
  currencySymbol: 'L.',
  timezone: 'America/Tegucigalpa',
  logoKey: null,
  logoUrl: null,
  motto: NATIONAL_AD_MOTTO,
  mottoMode: 'NATIONAL_AD',
  nationalMotto: NATIONAL_AD_MOTTO,
  customMotto: '',
  welcomeTitle: 'Bienvenidos a casa',
  welcomePhrase:
    'Una familia de fe, esperanza y restauración en Cristo Jesús. ¡Nos alegra recibirte!',
  accentColor: 'GOLD',
  churchNameFont: 'DEFAULT',
  appFont: 'DEFAULT',
  aboutSubtitle: 'Nuestra fe, propósito y legado en las Asambleas de Dios',
  vision: SUGGESTED_VISION_AD,
  mission: SUGGESTED_MISSION_AD,
  history: SUGGESTED_HISTORY_AD,
  address: 'Templo Principal, Iglesia Dios Proveerá — Asambleas de Dios',
  addressReference: 'Consulta nuestra ubicación exacta en Google Maps.',
  googleMapsUrl: OFFICIAL_GOOGLE_MAPS_URL,
  phone: '',
  whatsapp: '',
  whatsappMessage: '¡Dios le bendiga! Me gustaría recibir información sobre los cultos y horarios.',
  email: '',
  facebookUrl: '',
  youtubeUrl: '',
  instagramUrl: '',
  tiktokUrl: '',
  newsCategories: [...INITIAL_NEWS_CATEGORIES],
  paypalEnabled: false,
  projectsSectionVisible: false,
  donationsSectionVisible: false,
  updatedBy: null,
  updatedAt: null,
};

export function schemaAccentToCss(accent: SchemaAccentColor | null | undefined): AccentPreset {
  if (accent === 'BLUE') return 'blue';
  if (accent === 'CRIMSON') return 'crimson';
  if (accent === 'EMERALD') return 'emerald';
  if (accent === 'PURPLE') return 'purple';
  if (accent === 'OCHRE') return 'ochre';
  return 'gold';
}

export function cssAccentToSchema(preset: AccentPreset): SchemaAccentColor {
  if (preset === 'blue') return 'BLUE';
  if (preset === 'crimson') return 'CRIMSON';
  if (preset === 'emerald') return 'EMERALD';
  if (preset === 'purple') return 'PURPLE';
  if (preset === 'ochre') return 'OCHRE';
  return 'GOLD';
}

export function schemaChurchFontToCss(
  font: SchemaChurchNameFont | null | undefined
): ChurchNameFontPreset {
  if (font === 'DANCING_SCRIPT') return 'dancing-script';
  if (font === 'GREAT_VIBES') return 'great-vibes';
  if (font === 'CAVEAT') return 'caveat';
  return 'default';
}

export function cssChurchFontToSchema(preset: ChurchNameFontPreset): SchemaChurchNameFont {
  if (preset === 'dancing-script') return 'DANCING_SCRIPT';
  if (preset === 'great-vibes') return 'GREAT_VIBES';
  if (preset === 'caveat') return 'CAVEAT';
  return 'DEFAULT';
}

export function schemaAppFontToCss(font: SchemaAppFont | null | undefined): AppFontPreset {
  if (font === 'MERRIWEATHER') return 'merriweather';
  if (font === 'OPEN_SANS') return 'open-sans';
  if (font === 'INTER') return 'inter';
  if (font === 'LIBRE_BASKERVILLE') return 'libre-baskerville';
  return 'default';
}

export function cssAppFontToSchema(preset: AppFontPreset): SchemaAppFont {
  if (preset === 'merriweather') return 'MERRIWEATHER';
  if (preset === 'open-sans') return 'OPEN_SANS';
  if (preset === 'inter') return 'INTER';
  if (preset === 'libre-baskerville') return 'LIBRE_BASKERVILLE';
  return 'DEFAULT';
}

export function resolveEffectiveMotto(settings: Pick<
  SiteSettingsRecord,
  'mottoMode' | 'nationalMotto' | 'customMotto' | 'motto'
>): string {
  if (settings.mottoMode === 'CUSTOM' && settings.customMotto.trim().length > 0) {
    return settings.customMotto.trim();
  }
  if (settings.nationalMotto.trim().length > 0) {
    return settings.nationalMotto.trim();
  }
  return settings.motto.trim() || NATIONAL_AD_MOTTO;
}

export function slugifyMinistry(rawName: string): string {
  const normalized = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'ministerio';
}

export function matchesUserDepartment(
  userDepartmentId: string | null | undefined,
  ministry: { slug: string; name: string }
): boolean {
  if (!userDepartmentId) return false;
  const normalizedUserDept = slugifyMinistry(userDepartmentId);
  return (
    normalizedUserDept === slugifyMinistry(ministry.slug) ||
    normalizedUserDept === slugifyMinistry(ministry.name)
  );
}