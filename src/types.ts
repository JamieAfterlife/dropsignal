export type ThemeName = 'green' | 'red' | 'purple' | 'grey';
export type TabId = 'releases' | 'discover' | 'watch' | 'concerts' | 'history' | 'manage';
export type WatchSubTab = 'dj' | 'band' | 'videos';
export type ManageSectionId = 'sync' | 'channels' | 'library' | 'preferences' | 'account' | 'admin';
export type UserRole = 'admin' | 'user';
export type RegistrationMode = 'invite' | 'open' | 'closed';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
}

export interface AdminUserSummary {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  createdAt: string;
  artistCount: number;
}

export interface InviteCodeItem {
  code: string;
  createdBy: string;
  note: string | null;
  maxUses: number;
  uses: number;
  expiresAt: string | null;
  revoked: boolean;
  createdAt: string;
}
export type ManageChannelsSubTab = 'sources' | 'review' | 'dj' | 'band';

export interface ReleaseLinks {
  spotify?: string;
  youtube_music?: string;
  youtube?: string;
  deezer?: string;
  spotify_search?: string;
  youtube_music_search?: string;
  youtube_search?: string;
}

export interface FeedRelease {
  id: string;
  itemId: string;
  title: string;
  artist: string;
  watchedArtist: string;
  date: string;
  comparableDate: string;
  type: string;
  isLive: boolean;
  isAppearance: boolean;
  isUpcoming: boolean;
  coverUrl: string | null;
  musicbrainzUrl: string | null;
  links: ReleaseLinks;
  source: string;
  genre?: string;
  firstSeenAt?: string;
  isNew?: boolean;
  rating: number;
}

export interface FeedVideo {
  id: string;
  itemId: string;
  title: string;
  artist: string;
  artistAliases?: string[];
  channelName: string;
  publishedAt: string;
  date: string;
  thumbnailUrl: string | null;
  url: string;
  durationSeconds: number | null;
  genre?: string;
  firstSeenAt?: string;
  isNew?: boolean;
  rating: number;
}

export interface TrackPreview {
  position: string;
  title: string;
  durationSec: number;
  previewUrl: string | null;
}

export interface ConcertItem {
  id: string;
  title: string;
  matchedArtists: string[];
  lineup: string;
  venue: string;
  city: string;
  region: string;
  date: string;
  endDate?: string | null;
  time: string | null;
  ticketUrl: string;
  source: string;
  imageUrl: string | null;
  hasCustomPoster?: boolean;
  genre?: string;
  genres?: string[];
  lockedFields?: string[];
  watchlisted?: boolean;
}

export interface DiscoverCard {
  id: string;
  itemId: string;
  title: string;
  artist: string;
  releaseDate: string;
  type: string;
  coverUrl: string | null;
  previewUrl: string | null;
  previewTrackTitle: string | null;
  previews?: Array<{ title: string; url: string }>;
  spotifySearchUrl: string;
  youtubeMusicSearchUrl: string;
  deezerUrl: string | null;
  reason: string;
  isTrackedArtist: boolean;
  genre: string;
}

export interface DiscoverSavedItem {
  id: string;
  title: string;
  artist: string;
  release_date: string;
  type: string;
  cover_url: string | null;
  deezer_url: string | null;
  spotify_url: string | null;
  youtube_music_url: string | null;
  genre: string | null;
  reason: string | null;
  saved_at: string;
}

export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'D MMM YYYY' | 'MMM D, YYYY';
export type StreamingService = 'spotify' | 'youtube_music' | 'youtube' | 'deezer';

export interface SiteSettings {
  app_name: string;
  feed_title: string;
  timezone: string;
  date_format: DateFormat;
  preferred_streaming_service: StreamingService;
  prefer_art_mode: boolean;
  listenbrainz_username: string;
  min_listenbrainz_listens: number;
  lastfm_username: string;
  min_lastfm_scrobbles: number;
  lookback_days: number;
  future_days: number;
  exclude_various_artists: boolean;
  include_appearances: boolean;
  rss_token: string;
  dj_sets_youtube_search_fallback: boolean;
  dj_sets_min_duration_min: number;
  concert_city: string;
  concert_region: string;
  concert_country: string;
  concerts_feed_url: string;
}

export type DjChannelFilterMode = 'tracked_djs' | 'tracked_or_genres' | 'all';

export interface DjArtist {
  id: string;
  name: string;
  aliases: string[];
  mbid: string | null;
  youtubeChannelId: string | null;
  youtubeChannelName: string | null;
  defaultGenres: string[];
  active: boolean;
  lastCheckedAt: string | null;
}

export interface DjChannel {
  channelId: string;
  name: string;
  handle: string | null;
  kind: 'festival' | 'curator' | 'label' | string;
  festivalBrand: string | null;
  filterMode: DjChannelFilterMode;
  allowedGenres: string[];
  enabled: boolean;
  isStarter: boolean;
  lastCheckedAt: string | null;
}

export interface StarterDjChannelInfo {
  key: string;
  name: string;
  handle: string;
  kind: 'festival' | 'curator' | 'label';
  festivalBrand: string | null;
  defaultFilterMode: DjChannelFilterMode;
  defaultAllowedGenres: string[];
}

export interface DjSetItem {
  id: string;
  itemId: string;
  title: string;
  channelName: string;
  channelId: string;
  publishedAt: string;
  date: string;
  thumbnailUrl: string | null;
  url: string;
  durationSeconds: number | null;
  matchedDjs: string[];
  allArtists: string[];
  isB2b: boolean;
  festival: string | null;
  eventTitle: string | null;
  stage: string | null;
  genres: string[];
  parentGenres: string[];
  genreSource: 'title' | 'description' | 'artist_fallback' | 'unknown' | string;
  rating: number;
}

export interface DjSetsPayload {
  sets: DjSetItem[];
  djs: DjArtist[];
  channels: DjChannel[];
  starterCatalog: StarterDjChannelInfo[];
  taxonomy: Record<string, string[]>;
  settings: {
    minDurationMin: number;
    searchFallbackEnabled: boolean;
  };
  hasYoutubeKey: boolean;
}

export interface SmartAddSuggestedDj {
  id: string;
  name: string;
  mbid: string | null;
  youtubeChannelId: string | null;
  youtubeChannelName: string | null;
  defaultGenres: string[];
  alreadyTracked: boolean;
  disambiguation?: string;
}

export interface SmartAddPreview {
  kind: 'video' | 'channel' | 'playlist' | 'search';
  query: string;
  video?: {
    id: string;
    title: string;
    channelName: string;
    channelId: string;
    publishedAt: string;
    thumbnailUrl: string;
    url: string;
    description: string;
    durationSeconds: number | null;
    festival: string | null;
    eventTitle: string | null;
    stage: string | null;
    genres: string[];
    parentGenres: string[];
    genreSource: 'title' | 'description' | 'artist_fallback' | 'unknown';
    isB2b: boolean;
    allArtists: string[];
  };
  suggestedDjs: SmartAddSuggestedDj[];
  suggestedChannel: {
    channelId: string;
    name: string;
    handle: string | null;
    kind: 'festival' | 'curator' | 'label';
    festivalBrand: string | null;
    filterMode: DjChannelFilterMode;
    allowedGenres: string[];
    alreadyTracked: boolean;
  } | null;
  defaultAsChannel?: boolean;
}

export interface BandChannel {
  channelId: string;
  name: string;
  handle: string | null;
  kind: 'festival' | 'proshot' | 'session' | string;
  festivalBrand: string | null;
  enabled: boolean;
  isStarter: boolean;
  lastCheckedAt: string | null;
}

export interface BandSetItem {
  id: string;
  itemId: string;
  title: string;
  channelName: string;
  channelId: string;
  publishedAt: string;
  date: string;
  thumbnailUrl: string | null;
  url: string;
  durationSeconds: number | null;
  matchedArtists: string[];
  festival: string | null;
  genre: string;
  isProShot: boolean;
  sourceKind: string;
  rating: number;
}

export interface BandSetsPayload {
  sets: BandSetItem[];
  channels: BandChannel[];
  starterCatalog: Array<{
    key: string;
    name: string;
    handle: string;
    kind: 'festival' | 'proshot' | 'session';
    festivalBrand: string | null;
  }>;
  hasYoutubeKey: boolean;
}

export interface BandSmartAddPreview {
  kind: 'video' | 'channel' | 'playlist' | 'search';
  video?: {
    id: string;
    title: string;
    channelName: string;
    channelId: string;
    publishedAt: string;
    thumbnailUrl: string;
    url: string;
    description: string;
    durationSeconds: number | null;
    festival: string | null;
  };
  playlistId?: string;
  playlistCount?: number;
  suggestedArtists: Array<{
    mbid: string | null;
    name: string;
    alreadyTracked: boolean;
    genre?: string;
  }>;
  suggestedChannel?: {
    channelId: string;
    name: string;
    handle: string | null;
    kind: 'festival' | 'proshot' | 'session';
    festivalBrand: string | null;
    alreadyTracked: boolean;
    recentSampleCount?: number;
  };
}

export interface SyncRun {
  id?: number;
  job: string;
  started_at?: string;
  finished_at: string | null;
  processed: number;
  found: number;
  status: string;
  detail?: string | null;
}

export interface FeedPayload {
  today: string;
  lastSeenAt: string | null;
  settings: SiteSettings;
  stats: {
    active_artists: number;
    synced_artists: number;
    active_channels: number;
    synced_channels: number;
    pending_videos: number;
    upcoming_concerts: number;
  };
  recentSyncs: SyncRun[];
  releases: FeedRelease[];
  videos: FeedVideo[];
}

export interface HistoryItem {
  itemId: string;
  rating: number;
  ratedAt: string;
  title: string;
  artist: string;
  type: string;
  releaseDate: string;
  image: string | null;
  url: string;
}

export interface ManagedArtist {
  mbid: string;
  name: string;
  aliases?: string[];
  lastfm_scrobbles: number | null;
  manual_tracking: number;
  active: number;
  mb_checked_at: string | null;
  deezer_checked_at: string | null;
  no_youtube_channel?: number;
}

export interface ReviewVideo {
  id: string;
  title: string;
  channelName: string;
  publishedAt: string;
  thumbnailUrl: string | null;
  url: string;
  matchedArtists: string[];
  reason: string | null;
}

export interface ChannelPreviewItem {
  videoId: string;
  title: string;
  publishedAt: string;
}

export interface YoutubeChannelCandidate {
  channelId: string;
  handle: string | null;
  channelName: string;
  description?: string;
  thumbnailUrl?: string | null;
  preview: ChannelPreviewItem[];
}

export interface VideoSourceItem {
  channelId: string;
  handle: string | null;
  kind: string;
  artistNames: string[];
  enabled: boolean;
  discovered: boolean;
  status: 'pending' | 'approved' | 'rejected';
  channelName: string | null;
  preview: ChannelPreviewItem[];
  lastCheckedAt: string | null;
}

export interface ManagePayload {
  user?: AuthUser;
  registrationMode?: RegistrationMode;
  settings: SiteSettings;
  vapidPublicKey: string | null;
  hasYoutubeKey: boolean;
  hasTicketmasterKey: boolean;
  artists: ManagedArtist[];
  reviewVideos: ReviewVideo[];
  videoSources?: VideoSourceItem[];
  pendingChannels?: VideoSourceItem[];
  hiddenCount?: number;
  hiddenReleases: Array<{ id: string; title: string | null; artist: string | null; release_date: string | null }>;
  hiddenVideos: Array<{ id: string; title: string | null; channel_name: string | null; published_at: string | null }>;
  syncRuns: SyncRun[];
}
