import type {
  AdminUserSummary,
  AuthUser,
  BandSetsPayload,
  BandSmartAddPreview,
  ConcertItem,
  DiscoverCard,
  DiscoverSavedItem,
  DjChannelFilterMode,
  DjSetsPayload,
  FeedPayload,
  FeedVideo,
  HistoryItem,
  InviteCodeItem,
  ManagePayload,
  RegistrationMode,
  SiteSettings,
  SmartAddPreview,
  TrackPreview,
  UserRole,
  YoutubeChannelCandidate,
} from './types';

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

const resolvedCoverMap = new Map<string, string | null>();
const inFlightCoverMap = new Map<string, Promise<string | null>>();

export function getCachedReleaseCover(id: string): string | null | undefined {
  return resolvedCoverMap.get(id);
}

export const api = {
  authMe: () =>
    apiFetch<{
      authenticated: boolean;
      needsSetup: boolean;
      registrationMode: RegistrationMode;
      user: AuthUser | null;
    }>('/api/auth/me'),
  setup: (payload: { username: string; password: string; youtubeApiKey?: string; listenbrainzUsername?: string }) =>
    apiFetch<{ authenticated: boolean; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (username: string, password: string) =>
    apiFetch<{ authenticated: boolean; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (payload: { username: string; displayName?: string; password: string; inviteCode?: string }) =>
    apiFetch<{ authenticated: boolean; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAccount: (payload: {
    username?: string;
    displayName?: string;
    currentPassword?: string;
    newPassword?: string;
  }) =>
    apiFetch<{ ok: boolean; user: AuthUser }>('/api/account', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  rotateRssToken: () =>
    apiFetch<{ ok: boolean; rssToken: string }>('/api/account/rss-token', {
      method: 'POST',
    }),
  getAdminUsers: () => apiFetch<{ users: AdminUserSummary[] }>('/api/admin/users'),
  updateAdminUser: (id: string, payload: { role?: UserRole; newPassword?: string }) =>
    apiFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteAdminUser: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getAdminInvites: () => apiFetch<{ invites: InviteCodeItem[] }>('/api/admin/invites'),
  createAdminInvite: (payload: { note?: string; maxUses?: number; expiresInDays?: number | null }) =>
    apiFetch<{ ok: boolean; invite: InviteCodeItem }>('/api/admin/invites', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeAdminInvite: (code: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/invites/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    }),
  updateAdminSettings: (payload: {
    registration_mode?: RegistrationMode;
    app_name?: string;
    concerts_feed_url?: string;
  }) =>
    apiFetch<{ ok: boolean; registrationMode: RegistrationMode }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateSecrets: (payload: { youtubeApiKey?: string; ticketmasterApiKey?: string }) =>
    apiFetch<{ ok: boolean }>('/api/secrets', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  logout: () => apiFetch<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),
  getFeed: () => apiFetch<FeedPayload>('/api/feed'),
  getHistory: () => apiFetch<{ items: HistoryItem[] }>('/api/history'),
  getManage: () => apiFetch<ManagePayload>('/api/manage'),
  getManageHidden: () =>
    apiFetch<{
      hiddenReleases: ManagePayload['hiddenReleases'];
      hiddenVideos: ManagePayload['hiddenVideos'];
    }>('/api/manage/hidden'),
  rateItem: (itemId: string, rating: number, snapshot?: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>(`/api/ratings/${encodeURIComponent(itemId)}`, {
      method: 'PUT',
      body: JSON.stringify({ rating, snapshot }),
    }),
  deleteRating: (itemId: string) =>
    apiFetch<{ ok: boolean }>(`/api/ratings/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    }),
  hideItem: (kind: 'release_id' | 'video_rejected', value: string) =>
    apiFetch<{ ok: boolean }>('/api/hide', {
      method: 'POST',
      body: JSON.stringify({ kind, value }),
    }),
  unhideItem: (kind: 'release_id' | 'video_rejected', value: string) =>
    apiFetch<{ ok: boolean }>('/api/unhide', {
      method: 'POST',
      body: JSON.stringify({ kind, value }),
    }),
  searchArtists: (q: string) =>
    apiFetch<{ artists: Array<{ id: string; name: string; disambiguation?: string; country?: string; aliases?: string[] }> }>(
      `/api/search/artists?q=${encodeURIComponent(q)}`,
    ),
  addArtist: (mbid: string, name: string, aliases?: string[]) =>
    apiFetch<{ ok: boolean; found: number; aliases?: string[] }>('/api/artists', {
      method: 'POST',
      body: JSON.stringify({ mbid, name, aliases }),
    }),
  dedupeArtists: () => apiFetch<{ ok: boolean; removed: number }>('/api/artists/dedupe', { method: 'POST' }),
  toggleArtist: (mbid: string, active: boolean) =>
    apiFetch<{ ok: boolean }>(`/api/artists/${encodeURIComponent(mbid)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    }),
  updateArtistAliases: (mbid: string, aliases: string[]) =>
    apiFetch<{ ok: boolean; aliases: string[] }>(`/api/artists/${encodeURIComponent(mbid)}/aliases`, {
      method: 'PATCH',
      body: JSON.stringify({ aliases }),
    }),
  setArtistNoYoutube: (mbid: string, noYoutube: boolean) =>
    apiFetch<{ ok: boolean; noYoutube: boolean }>(`/api/artists/${encodeURIComponent(mbid)}/no-youtube`, {
      method: 'PATCH',
      body: JSON.stringify({ noYoutube }),
    }),
  decideVideo: (id: string, decision: 'approve' | 'reject') =>
    apiFetch<{ ok: boolean }>(`/api/videos/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  bulkRejectVideos: (ids: string[]) =>
    apiFetch<{ ok: boolean; rejected: number }>('/api/videos/bulk-reject', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  updateSettings: (patch: Partial<SiteSettings>) =>
    apiFetch<{ ok: boolean; settings: SiteSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  markSeen: () => apiFetch<{ ok: boolean; lastSeenAt: string }>('/api/visit', { method: 'POST' }),
  getReleaseTracks: (id: string) =>
    apiFetch<{ id: string; title: string; artist: string; tracks: TrackPreview[] }>(
      `/api/releases/${encodeURIComponent(id)}/tracks`,
    ),
  getDiscoverQueue: () => apiFetch<{ queue: DiscoverCard[] }>('/api/discover/queue'),
  getDiscoverSaved: () => apiFetch<{ items: DiscoverSavedItem[] }>('/api/discover/saved'),
  saveDiscoverAlbum: (card: DiscoverCard) =>
    apiFetch<{ ok: boolean }>('/api/discover/save', {
      method: 'POST',
      body: JSON.stringify({
        id: card.id,
        title: card.title,
        artist: card.artist,
        releaseDate: card.releaseDate,
        type: card.type,
        coverUrl: card.coverUrl,
        deezerUrl: card.deezerUrl,
        spotifyUrl: card.spotifySearchUrl,
        youtubeMusicUrl: card.youtubeMusicSearchUrl,
        genre: card.genre,
        reason: card.reason,
      }),
    }),
  removeDiscoverSaved: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/discover/saved/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  passDiscoverAlbum: (id: string) =>
    apiFetch<{ ok: boolean }>('/api/discover/pass', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  trackDiscoveredArtist: (name: string) =>
    apiFetch<{ ok: boolean; mbid?: string; name?: string }>('/api/discover/track-artist', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  getConcerts: (country?: 'NZ' | 'AU') =>
    apiFetch<{ today: string; concerts: ConcertItem[] }>(
      country ? `/api/concerts?country=${country}` : '/api/concerts',
    ),
  createConcert: (payload: {
    title: string;
    venue: string;
    city?: string;
    region?: string;
    country?: 'NZ' | 'AU';
    date: string;
    endDate?: string | null;
    time?: string | null;
    lineup?: string;
    ticketUrl?: string;
    imageUrl?: string | null;
    genre?: string;
  }) =>
    apiFetch<{ ok: boolean; concert: ConcertItem }>('/api/concerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateConcert: (
    id: string,
    payload: {
      title?: string;
      venue?: string;
      city?: string;
      region?: string;
      date?: string;
      endDate?: string | null;
      time?: string | null;
      lineup?: string;
      ticketUrl?: string;
      imageUrl?: string | null;
      genre?: string;
      matchedArtists?: string[];
      unlockAll?: boolean;
    },
  ) =>
    apiFetch<{ ok: boolean; concert: ConcertItem }>(`/api/concerts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  setConcertWatchlist: (id: string, watchlisted: boolean) =>
    apiFetch<{ ok: boolean; watchlisted: boolean }>(`/api/concerts/${encodeURIComponent(id)}/watchlist`, {
      method: 'POST',
      body: JSON.stringify({ watchlisted }),
    }),
  upgradeConcertPoster: (id: string, options?: { preferPortrait?: boolean }) =>
    apiFetch<{ ok: boolean; imageUrl: string | null; upgraded: boolean; isPortrait?: boolean }>(
      `/api/concerts/${encodeURIComponent(id)}/poster`,
      { method: 'POST', body: JSON.stringify(options || {}) },
    ),
  hideConcert: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/concerts/${encodeURIComponent(id)}/hide`, { method: 'POST' }),
  unhideConcert: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/concerts/${encodeURIComponent(id)}/unhide`, { method: 'POST' }),
  triggerSync: (
    job?:
      | 'musicbrainz'
      | 'deezer'
      | 'youtube'
      | 'listenbrainz'
      | 'concerts'
      | 'concerts_nz_aggregators'
      | 'concerts_nz_eventfinda'
      | 'concerts_nz_venues'
      | 'concerts_nz_promoters'
      | 'concerts_au_aggregators'
      | 'concerts_au_venues_east'
      | 'concerts_au_venues_tickets'
      | 'concerts_au_venues_other'
      | 'concerts_au_festivals'
      | 'concerts_au_promoters'
      | 'concerts_au_promoters_2'
      | 'concerts_au_promoters_indie'
      | 'discover_youtube'
      | 'dj_sets'
      | 'dj_sets_search'
      | 'band_sets',
  ) =>
    apiFetch<{ ok: boolean; job: string; processed: number; found: number; remaining?: number }>('/api/sync', {
      method: 'POST',
      body: JSON.stringify({ job }),
    }),
  getDjSets: () => apiFetch<DjSetsPayload>('/api/dj-sets'),
  inspectDjInput: (input: string) =>
    apiFetch<SmartAddPreview>('/api/dj-sets/inspect', {
      method: 'POST',
      body: JSON.stringify({ input }),
    }),
  commitDjSmartAdd: (payload: {
    djs?: Array<{
      id?: string;
      name: string;
      aliases?: string[];
      mbid?: string | null;
      youtubeChannelId?: string | null;
      youtubeChannelName?: string | null;
      defaultGenres?: string[];
    }>;
    channel?: {
      channelId: string;
      name: string;
      handle?: string | null;
      kind?: string;
      festivalBrand?: string | null;
      filterMode?: DjChannelFilterMode;
      allowedGenres?: string[];
    } | null;
    saveVideo?: SmartAddPreview['video'] | null;
  }) =>
    apiFetch<{ ok: boolean; found: number; addedDjs: number; addedChannel: boolean }>('/api/dj-sets/smart-add', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveDjArtist: (payload: { name: string; aliases?: string[]; youtubeChannelId?: string | null; defaultGenres?: string[] }) =>
    apiFetch<{ ok: boolean; id: string }>('/api/dj-sets/djs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDjArtist: (
    id: string,
    patch: { active?: boolean; aliases?: string[]; defaultGenres?: string[]; youtubeChannelId?: string | null },
  ) =>
    apiFetch<{ ok: boolean }>(`/api/dj-sets/djs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteDjArtist: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/dj-sets/djs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  backfillDjArtist: (id: string) =>
    apiFetch<{ ok: boolean; found: number; scanned: number }>(
      `/api/dj-sets/djs/${encodeURIComponent(id)}/backfill`,
      { method: 'POST' },
    ),
  loadStarterDjChannels: (keys?: string[]) =>
    apiFetch<{ ok: boolean; added: number; resolved: number }>('/api/dj-sets/channels/starter', {
      method: 'POST',
      body: JSON.stringify({ keys }),
    }),
  updateDjChannel: (
    channelId: string,
    patch: { enabled?: boolean; filterMode?: DjChannelFilterMode; allowedGenres?: string[]; festivalBrand?: string | null },
  ) =>
    apiFetch<{ ok: boolean }>(`/api/dj-sets/channels/${encodeURIComponent(channelId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteDjChannel: (channelId: string) =>
    apiFetch<{ ok: boolean }>(`/api/dj-sets/channels/${encodeURIComponent(channelId)}`, { method: 'DELETE' }),
  backfillDjChannel: (channelId: string) =>
    apiFetch<{ ok: boolean; found: number; scanned: number }>(
      `/api/dj-sets/channels/${encodeURIComponent(channelId)}/backfill`,
      { method: 'POST' },
    ),
  hideDjSet: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/dj-sets/${encodeURIComponent(id)}/hide`, { method: 'POST' }),
  unhideDjSet: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/dj-sets/${encodeURIComponent(id)}/unhide`, { method: 'POST' }),
  reclassifyDjSets: () =>
    apiFetch<{ ok: boolean; updated: number }>('/api/dj-sets/reclassify', { method: 'POST' }),
  getBandSets: () => apiFetch<BandSetsPayload>('/api/band-sets'),
  loadStarterBandChannels: (keys?: string[]) =>
    apiFetch<{ ok: boolean; added: number; resolved: number }>('/api/band-sets/channels/starter', {
      method: 'POST',
      body: JSON.stringify({ keys }),
    }),
  addBandChannel: (input: string, kind: 'festival' | 'proshot' | 'session' = 'festival') =>
    apiFetch<{ ok: boolean; channelId: string; name: string; found: number }>('/api/band-sets/channels/add', {
      method: 'POST',
      body: JSON.stringify({ input, kind }),
    }),
  inspectBandInput: (input: string) =>
    apiFetch<BandSmartAddPreview>('/api/band-sets/inspect', {
      method: 'POST',
      body: JSON.stringify({ input }),
    }),
  commitBandSmartAdd: (payload: {
    artists?: Array<{ mbid: string; name: string }>;
    channel?: {
      channelId: string;
      name: string;
      handle?: string | null;
      kind: 'festival' | 'proshot' | 'session';
      festivalBrand?: string | null;
    } | null;
    saveVideo?: BandSmartAddPreview['video'] | null;
    videoArtistNames?: string[];
    playlistId?: string | null;
  }) =>
    apiFetch<{ ok: boolean; addedArtists: number; addedChannel: boolean; found: number }>('/api/band-sets/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBandChannel: (channelId: string, patch: { enabled?: boolean; festivalBrand?: string | null }) =>
    apiFetch<{ ok: boolean }>(`/api/band-sets/channels/${encodeURIComponent(channelId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteBandChannel: (channelId: string) =>
    apiFetch<{ ok: boolean }>(`/api/band-sets/channels/${encodeURIComponent(channelId)}`, { method: 'DELETE' }),
  backfillBandChannel: (channelId: string) =>
    apiFetch<{ ok: boolean; found: number; scanned: number }>(
      `/api/band-sets/channels/${encodeURIComponent(channelId)}/backfill`,
      { method: 'POST' },
    ),
  hideBandSet: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/band-sets/${encodeURIComponent(id)}/hide`, { method: 'POST' }),
  unhideBandSet: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/band-sets/${encodeURIComponent(id)}/unhide`, { method: 'POST' }),
  backfillBandSets: (artistName: string) =>
    apiFetch<{ ok: boolean; found: number; scanned: number }>('/api/band-sets/backfill', {
      method: 'POST',
      body: JSON.stringify({ artistName }),
    }),
  getVideos: () => apiFetch<{ videos: FeedVideo[] }>('/api/videos'),
  backfillVideos: (artistName: string) =>
    apiFetch<{ ok: boolean; found: number; scanned: number }>('/api/videos/backfill', {
      method: 'POST',
      body: JSON.stringify({ artistName }),
    }),
  subscribePush: (sub: PushSubscriptionJSON) =>
    apiFetch<{ ok: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    }),
  reviewVideoSource: (channelId: string, action: 'approve' | 'reject') =>
    apiFetch<{ ok: boolean; status: string }>(
      `/api/manage/video-sources/${encodeURIComponent(channelId)}/review`,
      { method: 'POST', body: JSON.stringify({ action }) },
    ),
  previewYoutubeChannels: (query: string) =>
    apiFetch<{ candidates: YoutubeChannelCandidate[]; usedApi: boolean }>(
      '/api/manage/video-sources/preview',
      { method: 'POST', body: JSON.stringify({ query }) },
    ),
  setArtistVideoSource: (payload: {
    kind?: 'artist' | 'label';
    artistName?: string;
    urlOrHandle: string;
    replaceChannelId?: string;
  }) =>
    apiFetch<{ ok: boolean; kind?: string; channelId: string; channelName: string | null }>(
      '/api/manage/video-sources/set-artist',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  testPush: () => apiFetch<{ ok: boolean; sent: number; removed: number }>('/api/push/test', { method: 'POST' }),
  resolveReleaseCover: (id: string, failedUrl?: string): Promise<string | null> => {
    if (resolvedCoverMap.has(id)) {
      return Promise.resolve(resolvedCoverMap.get(id) ?? null);
    }
    const existing = inFlightCoverMap.get(id);
    if (existing) return existing;
    const qs = failedUrl ? `?failed=${encodeURIComponent(failedUrl)}` : '';
    const p = apiFetch<{ coverUrl: string | null }>(`/api/releases/${encodeURIComponent(id)}/cover${qs}`)
      .then((res) => {
        const url = res.coverUrl || null;
        resolvedCoverMap.set(id, url);
        return url;
      })
      .catch(() => {
        resolvedCoverMap.set(id, null);
        return null;
      })
      .finally(() => {
        inFlightCoverMap.delete(id);
      });
    inFlightCoverMap.set(id, p);
    return p;
  },
};
