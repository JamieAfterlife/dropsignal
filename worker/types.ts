export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  MUSICBRAINZ_CONTACT?: string;
  DEFAULT_TIMEZONE?: string;
  APP_PASSWORD_HASH?: string;
  SESSION_SECRET?: string;
  YOUTUBE_API_KEY?: string;
  LASTFM_API_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  CONCERTS_FEED_URL?: string;
}

export type UserRole = 'admin' | 'user';
export type RegistrationMode = 'invite' | 'open' | 'closed';

export interface UserRow {
  id: string;
  username: string;
  display_name: string | null;
  password_hash: string;
  role: UserRole;
  created_at: string;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
}

export interface InviteCodeRow {
  code: string;
  created_by: string;
  note: string | null;
  max_uses: number;
  uses: number;
  expires_at: string | null;
  revoked: number;
  created_at: string;
}

export interface UserConcertOverrideRow {
  user_id: string;
  concert_id: string;
  custom_image_url: string | null;
  watchlisted: number;
  hidden: number;
  updated_at: string;
}

export interface ArtistRow {
  mbid: string;
  name: string;
  spotify_id: string | null;
  deezer_id: string | null;
  lastfm_scrobbles: number | null;
  lastfm_user: string | null;
  manual_tracking: number;
  active: number;
  mb_checked_at: string | null;
  deezer_checked_at: string | null;
  yt_checked_at?: string | null;
  aliases_json?: string;
  no_youtube_channel?: number;
}

export interface ReleaseLinks {
  spotify?: string;
  youtube_music?: string;
  youtube?: string;
  deezer?: string;
  spotify_search?: string;
  youtube_music_search?: string;
  youtube_search?: string;
}

export interface TrackItem {
  disc: number;
  disc_title?: string;
  position: string;
  title: string;
  length_ms?: number | null;
}

export interface ReleaseRow {
  id: string;
  title: string;
  artist: string;
  artist_ids_json: string;
  watched_artist: string;
  watched_artist_id: string | null;
  release_date: string;
  type: string;
  secondary_types_json: string;
  is_live: number;
  is_appearance: number;
  appearance_track_count: number | null;
  cover_url: string | null;
  musicbrainz_url: string | null;
  links_json: string;
  tracklist_json: string;
  edition_id: string | null;
  source: string;
  genre?: string | null;
  first_seen_at: string;
  metadata_checked_at: string | null;
  notified_at: string | null;
}

export interface VideoSourceRow {
  channel_id: string;
  handle: string | null;
  kind: string;
  artist_names_json: string;
  enabled: number;
  discovered: number;
  last_checked_at: string | null;
  status?: 'pending' | 'approved' | 'rejected' | string;
  channel_name?: string | null;
  preview_json?: string;
}

export interface VideoRow {
  id: string;
  title: string;
  channel_name: string;
  channel_id: string;
  published_at: string;
  thumbnail_url: string | null;
  url: string;
  matched_artists_json: string;
  status: string;
  duration_seconds: number | null;
  tags_json: string;
  reason: string | null;
  first_seen_at: string;
}

export interface RatingRow {
  item_id: string;
  rating: number;
  rated_at: string;
  snapshot_json: string | null;
}

export interface BlacklistRow {
  kind: string;
  value: string;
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

export interface DjArtistRow {
  id: string;
  name: string;
  aliases_json: string;
  mbid: string | null;
  youtube_channel_id: string | null;
  youtube_channel_name: string | null;
  default_genres_json: string;
  active: number;
  last_checked_at: string | null;
  created_at: string;
}

export interface DjChannelRow {
  channel_id: string;
  name: string;
  handle: string | null;
  kind: 'festival' | 'curator' | 'label' | string;
  festival_brand: string | null;
  filter_mode: DjChannelFilterMode;
  allowed_genres_json: string;
  enabled: number;
  is_starter: number;
  last_checked_at: string | null;
  created_at: string;
}

export interface DjSetRow {
  id: string;
  title: string;
  channel_name: string;
  channel_id: string;
  published_at: string;
  thumbnail_url: string | null;
  url: string;
  description: string | null;
  duration_seconds: number | null;
  matched_djs_json: string;
  all_artists_json: string;
  is_b2b: number;
  festival: string | null;
  event_title: string | null;
  stage: string | null;
  genres_json: string;
  parent_genres_json: string;
  genre_source: 'title' | 'description' | 'artist_fallback' | 'unknown' | string;
  tags_json: string;
  hidden: number;
  first_seen_at: string;
}

export interface BandChannelRow {
  channel_id: string;
  name: string;
  handle: string | null;
  kind: 'festival' | 'proshot' | 'session' | string;
  festival_brand: string | null;
  enabled: number;
  is_starter: number;
  last_checked_at: string | null;
  created_at: string;
}

export interface BandSetRow {
  id: string;
  title: string;
  channel_name: string;
  channel_id: string;
  published_at: string;
  thumbnail_url: string | null;
  url: string;
  description: string | null;
  duration_seconds: number | null;
  matched_artists_json: string;
  festival: string | null;
  genre: string | null;
  is_proshot: number;
  source_kind: string;
  hidden: number;
  first_seen_at: string;
}
