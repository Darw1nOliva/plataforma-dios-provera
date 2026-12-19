export type AccentPreset = 'gold' | 'blue' | 'crimson' | 'emerald' | 'purple' | 'ochre';
export type SchemaAccentColor = 'GOLD' | 'BLUE' | 'CRIMSON' | 'EMERALD' | 'PURPLE' | 'OCHRE';

export type ChurchNameFontPreset = 'default' | 'dancing-script' | 'great-vibes' | 'caveat';
export type SchemaChurchNameFont = 'DEFAULT' | 'DANCING_SCRIPT' | 'GREAT_VIBES' | 'CAVEAT';

export type AppFontPreset =
  | 'default'
  | 'merriweather'
  | 'open-sans'
  | 'inter'
  | 'libre-baskerville';
export type SchemaAppFont =
  | 'DEFAULT'
  | 'MERRIWEATHER'
  | 'OPEN_SANS'
  | 'INTER'
  | 'LIBRE_BASKERVILLE';

export type MottoMode = 'NATIONAL_AD' | 'CUSTOM';

export type ScheduleStatus = 'ACTIVE' | 'ARCHIVED';
export type LeadershipCategory = 'PASTOR_PRINCIPAL' | 'CUERPO_OFICIAL' | 'LIDERES';
export type LeadershipStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type MinistryStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type BoardTermStatus = 'ACTIVE' | 'HISTORICAL';
export type NewsEventStatus = 'PUBLISHED' | 'ARCHIVED';

export interface SiteSettingsRecord {
  settingKey: string;
  churchName: string;
  city: string;
  currencyCode: string;
  currencySymbol: string;
  timezone: string;
  logoFileId?: string | null;
  logoKey: string | null;
  logoUrl: string | null;
  motto: string;
  mottoMode: MottoMode;
  nationalMotto: string;
  customMotto: string;
  welcomeTitle: string;
  welcomePhrase: string;
  accentColor: SchemaAccentColor;
  churchNameFont: SchemaChurchNameFont;
  appFont: SchemaAppFont;
  aboutSubtitle: string;
  vision: string;
  mission: string;
  history: string;
  address: string;
  addressReference: string;
  googleMapsUrl: string;
  phone: string;
  whatsapp: string;
  whatsappMessage: string;
  email: string;
  facebookUrl: string;
  youtubeUrl: string;
  instagramUrl: string;
  tiktokUrl: string;
  newsCategories: string[];
  paypalEnabled: boolean;
  projectsSectionVisible: boolean;
  donationsSectionVisible: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface WeeklyScheduleRecord {
  id: string;
  dayOfWeek: string;
  timeLabel: string;
  title: string;
  location: string;
  sortOrder: number;
  status: ScheduleStatus;
  updatedBy: string | null;
}

export interface LeadershipMemberRecord {
  id: string;
  fullName: string;
  roleTitle: string;
  category: LeadershipCategory;
  bio: string;
  photoFileId?: string | null;
  photoKey: string | null;
  photoUrl: string | null;
  sortOrder: number;
  status: LeadershipStatus;
  updatedBy: string | null;
}

export interface MinistryRecord {
  id: string;
  slug: string;
  name: string;
  shortDescription: string;
  scheduleInfo: string;
  coverFileId?: string | null;
  coverKey: string | null;
  coverUrl?: string | null;
  sortOrder: number;
  status: MinistryStatus;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface BoardMemberEntry {
  userId: string;
  fullName: string;
  email: string;
  baseRole: string;
  positionTitle: string;
}

export interface MinistryBoardTermRecord {
  id: string;
  ministryId: string;
  ministrySlug: string;
  ministryName: string;
  periodLabel: string;
  startDate: string;
  endDate: string | null;
  status: BoardTermStatus;
  members: BoardMemberEntry[];
  notes: string;
  updatedBy: string | null;
}

export interface NewsEventRecord {
  id: string;
  title: string;
  category: string;
  eventDate: string | null;
  ministryId: string | null;
  ministryName: string | null;
  summary: string;
  imageFileId?: string | null;
  imageKey?: string | null;
  imageUrl?: string | null;
  attachmentFileId?: string | null;
  canvaUrl?: string | null;
  isPinned: boolean;
  status: NewsEventStatus;
  authorUserId: string;
  authorName: string;
  authorRole: string;
  publishedAt: string;
}