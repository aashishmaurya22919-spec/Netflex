import type {
  CatalogItem,
  HomeFeedResponse,
  MediaDetails,
  MediaType,
  ProviderKind,
  StreamMirror,
  StreamRelease,
  StreamsResponse,
  VegaCatalogOption,
  VegaProviderInfo,
} from '../types';
import { getClientPlatform, getRemoteApiBase } from '../lib/remoteControl';
import {
  buildSeasonSearchQueries,
  cleanAnimeSearchTitle,
  scoreAnimeHitForSeason,
} from './animeSeasonMatch';

export interface ServerCapabilities {
  nativeVault: boolean;
  transcodeH264: boolean;
}

const CAPS_STORAGE_KEY = 'netflex_caps_v1';

function optimizeCdnImageUrl(
  url: string,
  variant: 'thumb' | 'hero' | 'raw' = 'thumb'
): string {
  if (variant === 'raw') return url;
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.toLowerCase().endsWith('.aoneroom.com') &&
      parsed.pathname.includes('/image/') &&
      !parsed.search
    ) {
      const width = variant === 'hero' ? 1200 : 360;
      const quality = variant === 'hero' ? 82 : 80;
      return `${url}?x-oss-process=image/resize,w_${width}/quality,q_${quality}`;
    }
  } catch {
    // keep raw URL
  }
  return url;
}

export function proxyImageFallbackUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('/') || url.startsWith('data:')) return url;
  return `/api/proxy/image?url=${encodeURIComponent(url)}`;
}

export function proxyImageUrl(
  url: string | null | undefined,
  variant: 'thumb' | 'hero' | 'raw' = 'thumb'
): string | null {
  if (!url) return null;
  if (url.startsWith('/') || url.startsWith('data:')) return url;

  const optimized = optimizeCdnImageUrl(url, variant);
  return `/api/proxy/image?url=${encodeURIComponent(optimized)}`;
}

function getMirrorHeader(
  headers: Record<string, string> | undefined,
  name: string
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v) return v;
  }
  return '';
}

export function proxyStreamUrl(
  mirror: StreamMirror,
  opts?: { transcodeH264?: boolean; startSec?: number; maxHeight?: number }
): string {
  const params = new URLSearchParams({ url: mirror.url });
  const cookie = getMirrorHeader(mirror.headers, 'cookie');
  const referer = getMirrorHeader(mirror.headers, 'referer');
  const ua = getMirrorHeader(mirror.headers, 'user-agent');
  if (cookie) params.set('cookie', cookie);
  if (referer) params.set('referer', referer);
  if (ua) params.set('ua', ua);
  if (opts?.transcodeH264) {
    params.set('transcode', 'h264');
    if (opts.startSec && opts.startSec > 0) {
      params.set('start', String(Math.floor(opts.startSec)));
    }
    if (opts.maxHeight && opts.maxHeight > 0) {
      params.set('maxHeight', String(opts.maxHeight));
    }
  }
  return `/api/proxy/stream?${params.toString()}`;
}

export function proxyProbeUrl(mirror: StreamMirror): string {
  const params = new URLSearchParams({ url: mirror.url });
  const cookie = getMirrorHeader(mirror.headers, 'cookie');
  const referer = getMirrorHeader(mirror.headers, 'referer');
  if (cookie) params.set('cookie', cookie);
  if (referer) params.set('referer', referer);
  return `/api/proxy/probe?${params.toString()}`;
}

export function proxySubtitleUrl(url: string): string {
  return `/api/proxy/subtitle?url=${encodeURIComponent(url)}`;
}

export function proxyDownloadUrl(
  mirror: StreamMirror,
  filename: string,
  opts?: { transcodeH264?: boolean }
): string {
  const params = new URLSearchParams({
    url: mirror.url,
    filename,
  });
  const cookie = getMirrorHeader(mirror.headers, 'cookie');
  const referer = getMirrorHeader(mirror.headers, 'referer');
  if (cookie) params.set('cookie', cookie);
  if (referer) params.set('referer', referer);
  if (opts?.transcodeH264) params.set('transcode', 'h264');
  return `/api/proxy/download?${params.toString()}`;
}

export function proxyFrameUrl(mirror: StreamMirror, seekSec = 140): string {
  const params = new URLSearchParams({
    url: mirror.url,
    t: String(Math.max(15, Math.min(900, Math.round(seekSec)))),
  });
  const cookie = getMirrorHeader(mirror.headers, 'cookie');
  const referer = getMirrorHeader(mirror.headers, 'referer');
  const ua = getMirrorHeader(mirror.headers, 'user-agent');
  if (cookie) params.set('cookie', cookie);
  if (referer) params.set('referer', referer);
  if (ua) params.set('ua', ua);
  const base = getRemoteApiBase();
  return `${base}/api/proxy/frame?${params.toString()}`;
}

export function isHevcCodec(codec?: string | null, url?: string | null): boolean {
  const c = `${codec || ''} ${url || ''}`.toLowerCase();
  return (
    c.includes('hevc') ||
    c.includes('265') ||
    c.includes('hev1') ||
    c.includes('hvc1') ||
    c.includes('/h265/')
  );
}

export function canBrowserPlayHevc(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const v = document.createElement('video');
    return (
      v.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') !== '' ||
      v.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') !== '' ||
      v.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') !== '' ||
      v.canPlayType('video/mp4; codecs="hev1.1.6.L120.90"') !== ''
    );
  } catch {
    return false;
  }
}

export function parseDurationToSeconds(durationStr?: string | null): number {
  if (!durationStr) return 0;
  const s = durationStr.trim().toLowerCase();
  if (!s) return 0;

  // Match hh:mm:ss or mm:ss
  const colonMatch = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colonMatch) {
    if (colonMatch[3] !== undefined) {
      return (
        Number(colonMatch[1]) * 3600 +
        Number(colonMatch[2]) * 60 +
        Number(colonMatch[3])
      );
    }
    return Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
  }

  let total = 0;
  const hMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)/);
  const mMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)/);
  const sMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)/);
  if (hMatch) total += Math.round(Number(hMatch[1]) * 3600);
  if (mMatch) total += Math.round(Number(mMatch[1]) * 60);
  if (sMatch) total += Math.round(Number(sMatch[1]));
  if (total > 0) return total;

  const bareNum = Number(s);
  if (Number.isFinite(bareNum) && bareNum > 0) {
    return bareNum > 600 ? Math.round(bareNum) : Math.round(bareNum * 60);
  }
  return 0;
}

export function pickPreferredRelease(
  releases: StreamRelease[],
  preferredQuality: '1080p' | '720p' | '480p' | '360p' | 'auto' = 'auto'
): StreamRelease | undefined {
  if (releases.length === 0) return undefined;
  const isPreview = (r: StreamRelease) =>
    (r.mirrors[0]?.url || '').toLowerCase().includes('/preview/') ||
    r.quality.toLowerCase().includes('15m preview');
  const fullPool = releases.filter((r) => !isPreview(r));
  const pool = fullPool.length > 0 ? fullPool : releases;
  const nativeHevc = canBrowserPlayHevc();
  const isFastNative = (r: StreamRelease) => {
    const mir = r.mirrors[0];
    const fmt = mir?.format;
    if (fmt !== 'mp4' && fmt !== 'hls') return false;
    return nativeHevc || !isHevcCodec(r.codec, mir?.url);
  };

  if (preferredQuality === 'auto') {
    const fastPool = pool.filter(isFastNative);
    const searchPool = fastPool.length > 0 ? fastPool : pool;
    // Prefer 720p -> 1080p -> 480p native H.264 MP4/HLS for instant low-buffer start
    for (const qTarget of [720, 1080, 480]) {
      const hit = searchPool.find(
        (r) =>
          parseInt(r.quality, 10) === qTarget &&
          (r.mirrors[0]?.format === 'mp4' || r.mirrors[0]?.format === 'hls') &&
          !isHevcCodec(r.codec, r.mirrors[0]?.url)
      );
      if (hit) return hit;
    }
    const anyFastHlsOrMp4 = searchPool.find(
      (r) => r.mirrors[0]?.format === 'hls' || r.mirrors[0]?.format === 'mp4'
    );
    return anyFastHlsOrMp4 || searchPool[0] || pool[0];
  }
  const target = parseInt(preferredQuality, 10);
  if (Number.isNaN(target)) return pool[0];

  const exactFastNative = pool.find(
    (r) =>
      parseInt(r.quality, 10) === target &&
      (r.mirrors[0]?.format === 'mp4' || r.mirrors[0]?.format === 'hls') &&
      (nativeHevc || !isHevcCodec(r.codec, r.mirrors[0]?.url))
  );
  if (exactFastNative) return exactFastNative;

  const exactMp4 = pool.find(
    (r) => parseInt(r.quality, 10) === target && r.mirrors[0]?.format === 'mp4'
  );
  if (exactMp4) return exactMp4;

  const exactAny = pool.find((r) => parseInt(r.quality, 10) === target);
  if (exactAny) return exactAny;

  // Closest resolution, preferring non-HEVC HLS/MP4 on ties
  return [...pool].sort((a, b) => {
    const da = Math.abs((parseInt(a.quality, 10) || 0) - target);
    const db = Math.abs((parseInt(b.quality, 10) || 0) - target);
    if (da !== db) return da - db;
    const fa = isFastNative(a) ? 0 : a.mirrors[0]?.format === 'mp4' ? 1 : 2;
    const fb = isFastNative(b) ? 0 : b.mirrors[0]?.format === 'mp4' ? 1 : 2;
    return fa - fb;
  })[0];
}

let memoryCaps: ServerCapabilities | null = null;
let cachedCapsPromise: Promise<ServerCapabilities> | null = null;

export function getCachedServerCapabilities(): ServerCapabilities | null {
  if (memoryCaps) return memoryCaps;
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CAPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ServerCapabilities> & { ts?: number };
    if (typeof parsed.transcodeH264 === 'boolean') {
      memoryCaps = {
        nativeVault: Boolean(parsed.nativeVault),
        transcodeH264: parsed.transcodeH264,
      };
      return memoryCaps;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function fetchServerCapabilities(): Promise<ServerCapabilities> {
  if (cachedCapsPromise) return cachedCapsPromise;
  cachedCapsPromise = fetch('/api/inapp-downloads/capabilities')
    .then(async (r) => {
      if (!r.ok) return { nativeVault: false, transcodeH264: false };
      const data = (await r.json()) as { nativeVault?: boolean; transcodeH264?: boolean };
      const caps: ServerCapabilities = {
        nativeVault: Boolean(data.nativeVault),
        transcodeH264: Boolean(data.transcodeH264),
      };
      memoryCaps = caps;
      try {
        localStorage.setItem(CAPS_STORAGE_KEY, JSON.stringify({ ...caps, ts: Date.now() }));
      } catch {
        // ignore storage quota errors
      }
      return caps;
    })
    .catch(() => memoryCaps || { nativeVault: false, transcodeH264: false });
  return cachedCapsPromise;
}

// --- Client-side Deduped Prefetch & Response Cache for Instant Modal/Player Loading ---
interface CachedPromiseEntry<T> {
  promise: Promise<T>;
  expiresAt: number;
}

const TITLE_CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_TITLE_CACHE_SIZE = 48;
const detailsRequestCache = new Map<string, CachedPromiseEntry<MediaDetails>>();
const streamsRequestCache = new Map<string, CachedPromiseEntry<StreamsResponse>>();

function trimCache<T>(map: Map<string, CachedPromiseEntry<T>>) {
  while (map.size >= MAX_TITLE_CACHE_SIZE) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

async function tryRemoteVegaJson<T>(pathAndQuery: string, timeoutMs = 12000): Promise<T | null> {
  const base = getRemoteApiBase();
  if (!base) return null;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${base}${pathAndQuery}`, {
      headers: { Accept: 'application/json' },
      signal: ctrl?.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function fetchMediaDetailsCached(
  id: string,
  provider: ProviderKind
): Promise<MediaDetails> {
  const key = `${provider}:${id}`;
  const now = Date.now();
  const existing = detailsRequestCache.get(key);
  if (existing && existing.expiresAt > now) {
    return existing.promise;
  }

  trimCache(detailsRequestCache);
  const promise = (async () => {
    if (provider.startsWith('vega:') && getClientPlatform() === 'android-apk') {
      const rt = await import('./vegaClientRuntime');
      try {
        return await rt.localFetchVegaDetails(provider, id);
      } catch (localErr) {
        const remote = await tryRemoteVegaJson<MediaDetails>(
          `/api/vega/details?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}`
        );
        if (remote) return remote;
        throw localErr;
      }
    }
    const detailsUrl = provider.startsWith('vega:')
      ? `${getRemoteApiBase()}/api/vega/details?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}`
      : `/api/moviebox/details?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}`;
    const res = await fetch(detailsUrl).catch(() => null);
    if (res?.ok) {
      return (await res.json()) as MediaDetails;
    }
    if (!provider.startsWith('vega:') && getClientPlatform() === 'android-apk') {
      const remote = await tryRemoteVegaJson<MediaDetails>(
        `/api/moviebox/details?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}`
      );
      if (remote) return remote;
    }
    throw new Error('Unable to load title details');
  })().catch((err) => {
    detailsRequestCache.delete(key);
    throw err;
  });

  detailsRequestCache.set(key, {
    promise,
    expiresAt: now + TITLE_CACHE_TTL_MS,
  });
  return promise;
}

export function fetchMediaStreamsCached(
  id: string,
  provider: ProviderKind,
  se: number,
  ep: number,
  force = false
): Promise<StreamsResponse> {
  const key = `${provider}:${id}:${se}:${ep}`;
  const now = Date.now();
  const existing = !force ? streamsRequestCache.get(key) : undefined;
  if (existing && existing.expiresAt > now) {
    return existing.promise;
  }

  trimCache(streamsRequestCache);
  const promise = (async () => {
    let data: StreamsResponse;
    if (provider.startsWith('vega:') && getClientPlatform() === 'android-apk') {
      const rt = await import('./vegaClientRuntime');
      try {
        data = await rt.localFetchVegaStreams(provider, id, se, ep);
        if (!data.releases || data.releases.length === 0) {
          const remote = await tryRemoteVegaJson<StreamsResponse>(
            `/api/vega/streams?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&se=${se}&ep=${ep}`
          );
          if (remote?.releases?.length) {
            data = remote;
          }
        }
      } catch (localErr) {
        const remote = await tryRemoteVegaJson<StreamsResponse>(
          `/api/vega/streams?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&se=${se}&ep=${ep}`
        );
        if (!remote) throw localErr;
        data = remote;
      }
    } else {
      const streamsUrl = provider.startsWith('vega:')
        ? `${getRemoteApiBase()}/api/vega/streams?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&se=${se}&ep=${ep}`
        : `/api/moviebox/streams?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&se=${se}&ep=${ep}`;
      const res = await fetch(streamsUrl).catch(() => null);
      if (res?.ok) {
        data = (await res.json()) as StreamsResponse;
      } else if (!provider.startsWith('vega:') && getClientPlatform() === 'android-apk') {
        const remote = await tryRemoteVegaJson<StreamsResponse>(
          `/api/moviebox/streams?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&se=${se}&ep=${ep}`
        );
        if (!remote) throw new Error('No playable streams found');
        data = remote;
      } else {
        throw new Error('No playable streams found');
      }
      if (!provider.startsWith('vega:') && (!data.releases || data.releases.length === 0) && getClientPlatform() === 'android-apk') {
        const remote = await tryRemoteVegaJson<StreamsResponse>(
          `/api/moviebox/streams?id=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&se=${se}&ep=${ep}`
        );
        if (remote?.releases?.length) {
          data = remote;
        }
      }
    }

    if (!data.releases || data.releases.length === 0) {
      streamsRequestCache.set(key, {
        promise: Promise.resolve(data),
        expiresAt: Date.now() + 20_000,
      });
    }
    return data;
  })().catch((err) => {
    streamsRequestCache.delete(key);
    throw err;
  });

  streamsRequestCache.set(key, {
    promise,
    expiresAt: now + TITLE_CACHE_TTL_MS,
  });
  return promise;
}

export interface VegaHomeFeedResponse extends HomeFeedResponse {
  provider: VegaProviderInfo;
  catalogs: VegaCatalogOption[];
  genres: VegaCatalogOption[];
}

const vegaProvidersPromiseCache = new Map<string, Promise<VegaProviderInfo[]>>();

export function fetchVegaProvidersList(includeAll = false): Promise<VegaProviderInfo[]> {
  const key = includeAll ? 'all' : 'active';
  const existing = vegaProvidersPromiseCache.get(key);
  if (existing) return existing;

  const p = (async () => {
    if (getClientPlatform() === 'android-apk') {
      const rt = await import('./vegaClientRuntime');
      return rt.localListVegaProviders(includeAll);
    }
    const base = getRemoteApiBase();
    const res = await fetch(`${base}/api/vega/providers?all=${includeAll ? '1' : '0'}`);
    if (!res.ok) throw new Error('Failed to load Vega providers');
    const data = (await res.json()) as { providers?: VegaProviderInfo[] };
    return Array.isArray(data.providers) ? data.providers : [];
  })().catch((err) => {
    vegaProvidersPromiseCache.delete(key);
    throw err;
  });

  vegaProvidersPromiseCache.set(key, p);
  return p;
}

const VEGA_HOME_CACHE_TTL_MS = 10 * 60 * 1000;
const vegaHomeMemoryCache = new Map<string, { data: VegaHomeFeedResponse; ts: number }>();
const vegaHomeInFlight = new Map<string, Promise<VegaHomeFeedResponse>>();

export function readCachedVegaHomeFeed(
  providerValue: string,
  filter = '',
  page = 1
): { data: VegaHomeFeedResponse; fresh: boolean } | null {
  const key = `${providerValue}|${filter}|${page}`;
  const mem = vegaHomeMemoryCache.get(key);
  if (mem) {
    return {
      data: mem.data,
      fresh: Date.now() - mem.ts < VEGA_HOME_CACHE_TTL_MS,
    };
  }
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`netflex_vega_home_v3_${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: VegaHomeFeedResponse };
    if (parsed?.data?.sections?.length) {
      const ts = Number(parsed.ts || 0);
      vegaHomeMemoryCache.set(key, { data: parsed.data, ts });
      return {
        data: parsed.data,
        fresh: Date.now() - ts < VEGA_HOME_CACHE_TTL_MS,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeVegaHomeCache(key: string, data: VegaHomeFeedResponse) {
  const ts = Date.now();
  vegaHomeMemoryCache.set(key, { data, ts });
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`netflex_vega_home_v3_${key}`, JSON.stringify({ ts, data }));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchVegaHomeFeed(
  providerValue: string,
  filter = '',
  page = 1
): Promise<VegaHomeFeedResponse> {
  const key = `${providerValue}|${filter}|${page}`;
  const existing = vegaHomeInFlight.get(key);
  if (existing) return existing;

  const task = (async () => {
    let data: VegaHomeFeedResponse;
    if (getClientPlatform() === 'android-apk') {
      const rt = await import('./vegaClientRuntime');
      try {
        data = await rt.localFetchVegaHome(providerValue, filter, page);
        if (!Array.isArray(data.sections) || data.sections.length === 0) {
          const params = new URLSearchParams({
            provider: providerValue,
            page: String(page),
          });
          if (filter) params.set('filter', filter);
          const remote = await tryRemoteVegaJson<VegaHomeFeedResponse>(
            `/api/vega/home?${params.toString()}`,
            15_000
          );
          if (remote?.sections?.length) {
            data = remote;
          }
        }
      } catch (localErr) {
        const params = new URLSearchParams({
          provider: providerValue,
          page: String(page),
        });
        if (filter) params.set('filter', filter);
        const remote = await tryRemoteVegaJson<VegaHomeFeedResponse>(
          `/api/vega/home?${params.toString()}`,
          15_000
        );
        if (!remote || !Array.isArray(remote.sections) || remote.sections.length === 0) {
          throw localErr;
        }
        data = remote;
      }
    } else {
      const base = getRemoteApiBase();
      const params = new URLSearchParams({
        provider: providerValue,
        page: String(page),
      });
      if (filter) params.set('filter', filter);

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 36_000);
      try {
        const res = await fetch(`${base}/api/vega/home?${params.toString()}`, {
          signal: ctrl.signal,
        });
        const text = await res.text();
        let parsed: (VegaHomeFeedResponse & { error?: string }) | null = null;
        try {
          parsed = JSON.parse(text) as VegaHomeFeedResponse & { error?: string };
        } catch {
          throw new Error('Provider returned an invalid response');
        }
        if (!res.ok) {
          throw new Error(parsed?.error || 'Provider is currently unreachable');
        }
        data = parsed;
      } finally {
        clearTimeout(timer);
      }
    }

    if (data?.sections?.length) {
      writeVegaHomeCache(key, data);
    }
    return data;
  })().finally(() => {
    vegaHomeInFlight.delete(key);
  });

  vegaHomeInFlight.set(key, task);
  return task;
}

export function prefetchVegaProviderHome(providerValue: string): void {
  if (!providerValue || typeof window === 'undefined') return;
  const cached = readCachedVegaHomeFeed(providerValue, '', 1);
  if (cached?.fresh) return;
  void fetchVegaHomeFeed(providerValue, '', 1).catch(() => {});
}

export async function searchVegaCatalog(
  providerValue: string,
  q: string,
  page = 1
): Promise<CatalogItem[]> {
  if (getClientPlatform() === 'android-apk') {
    const rt = await import('./vegaClientRuntime');
    try {
      return await rt.localSearchVegaProvider(providerValue, q, page);
    } catch (localErr) {
      const params = new URLSearchParams({
        provider: providerValue,
        q,
        page: String(page),
      });
      const remote = await tryRemoteVegaJson<{ items?: CatalogItem[] }>(
        `/api/vega/search?${params.toString()}`,
        12_000
      );
      if (remote && Array.isArray(remote.items)) {
        return remote.items;
      }
      throw localErr;
    }
  }

  const base = getRemoteApiBase();
  const params = new URLSearchParams({
    provider: providerValue,
    q,
    page: String(page),
  });
  const res = await fetch(`${base}/api/vega/search?${params.toString()}`);
  if (!res.ok) throw new Error('Provider search failed');
  const data = (await res.json()) as { items?: CatalogItem[] };
  return Array.isArray(data.items) ? data.items : [];
}

export function prefetchTitleData(
  id: string,
  provider: ProviderKind,
  mediaType?: MediaType
): void {
  if (!id || typeof window === 'undefined') return;
  void fetchMediaDetailsCached(id, provider).catch(() => {});
  if (provider.startsWith('vega:') && !mediaType) {
    return;
  }
  const se = mediaType === 'series' ? 1 : 0;
  const ep = mediaType === 'series' ? 1 : 0;
  void fetchMediaStreamsCached(id, provider, se, ep).catch(() => {});
}

export function prefetchEpisodeStreams(
  id: string,
  provider: ProviderKind,
  season: number,
  episode: number
): void {
  if (!id || typeof window === 'undefined') return;
  void fetchMediaStreamsCached(id, provider, season, episode).catch(() => {});
}

export interface EpisodeThumbMeta {
  title: string | null;
  thumbnailUrl: string | null;
}

const episodeThumbsCache = new Map<string, Promise<Record<number, EpisodeThumbMeta>>>();

export function fetchEpisodeThumbsCached(
  title: string,
  season: number
): Promise<Record<number, EpisodeThumbMeta>> {
  const clean = cleanAnimeSearchTitle(title);
  if (!clean || clean.length < 2 || season <= 0) return Promise.resolve({});

  const key = `${clean.toLowerCase()}|${season}`;
  const existing = episodeThumbsCache.get(key);
  if (existing) return existing;

  const task = (async (): Promise<Record<number, EpisodeThumbMeta>> => {
    const urlPath = `/api/series/episode-thumbs?title=${encodeURIComponent(clean)}&se=${season}`;
    if (getClientPlatform() !== 'android-apk') {
      const res = await fetch(urlPath).catch(() => null);
      if (res?.ok) {
        const data = (await res.json().catch(() => null)) as {
          episodes?: Record<number, EpisodeThumbMeta>;
        } | null;
        if (data?.episodes && Object.keys(data.episodes).length > 0) {
          return data.episodes;
        }
      }
    } else {
      const remote = await tryRemoteVegaJson<{ episodes?: Record<number, EpisodeThumbMeta> }>(
        urlPath,
        6500
      );
      if (remote?.episodes && Object.keys(remote.episodes).length > 0) {
        return remote.episodes;
      }
      // Client-side TVMaze direct lookup for offline/standalone APK
      try {
        const showRes = await fetch(
          `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(clean)}`
        );
        if (showRes.ok) {
          const show = (await showRes.json()) as { id?: number };
          if (show?.id) {
            const epRes = await fetch(`https://api.tvmaze.com/shows/${show.id}/episodes`);
            if (epRes.ok) {
              const eps = (await epRes.json()) as Array<{
                season?: number;
                number?: number;
                name?: string;
                image?: { medium?: string; original?: string } | null;
              }>;
              const map: Record<number, EpisodeThumbMeta> = {};
              for (const ep of eps) {
                if (Number(ep.season) === season && Number(ep.number) > 0) {
                  map[Number(ep.number)] = {
                    title: ep.name?.trim() || null,
                    thumbnailUrl: ep.image?.medium || ep.image?.original || null,
                  };
                }
              }
              if (Object.keys(map).length > 0) return map;
            }
          }
        }
      } catch {
        // ignore client TVMaze failure
      }
    }
    return {};
  })().catch(() => ({}));

  episodeThumbsCache.set(key, task);
  return task;
}

const animeFallbackCache = new Map<string, Promise<StreamsResponse>>();

export function fetchAnimeH264Fallback(
  title: string,
  se = 1,
  ep = 1
): Promise<StreamsResponse> {
  const clean = cleanAnimeSearchTitle(title);
  if (!clean || clean.length < 2) return Promise.resolve({ releases: [], subtitles: [] });

  const key = `${clean.toLowerCase()}|${se}|${ep}`;
  const existing = animeFallbackCache.get(key);
  if (existing) return existing;

  const task = (async (): Promise<StreamsResponse> => {
    const qs = `/api/anime/h264-fallback?title=${encodeURIComponent(clean)}&se=${se}&ep=${ep}`;
    if (getClientPlatform() !== 'android-apk') {
      const res = await fetch(qs).catch(() => null);
      if (res?.ok) {
        const data = (await res.json().catch(() => null)) as StreamsResponse | null;
        if (data?.releases?.length) return data;
      }
      return { releases: [], subtitles: [] };
    }

    // Android APK: try local Vega runtime first across reliable anime providers with season-aware matching
    try {
      const rt = await import('./vegaClientRuntime');
      const providers = ['animesalt', 'animeworld', 'anikoto'];
      const queries = buildSeasonSearchQueries(clean, se);
      const settled = await Promise.allSettled(
        providers.map(async (prov) => {
          const searchSettled = await Promise.allSettled(
            queries.map((q) => rt.localSearchVegaProvider(prov, q, 1))
          );
          const mergedHits = new Map<string, CatalogItem>();
          for (const sr of searchSettled) {
            if (sr.status !== 'fulfilled') continue;
            for (const h of sr.value) {
              if (h?.id && !mergedHits.has(h.id)) mergedHits.set(h.id, h);
            }
          }
          const ranked = Array.from(mergedHits.values())
            .map((hit) => ({
              hit,
              ...scoreAnimeHitForSeason(hit.title || '', clean, se),
            }))
            .filter((entry) => entry.score > 0)
            .sort((a, b) => b.score - a.score);

          for (const candidate of ranked.slice(0, 2)) {
            const resolveSe = candidate.matchesSeparateSeasonPage ? 1 : se;
            const res = await rt
              .localFetchVegaStreams(prov, candidate.hit.id, resolveSe, ep)
              .catch(() => null);
            if (res?.releases?.some((r) => !isHevcCodec(r.codec, r.mirrors[0]?.url))) {
              return res;
            }
          }
          return null;
        })
      );
      const releases: StreamRelease[] = [];
      const subtitles: { name: string; url: string }[] = [];
      const seenUrls = new Set<string>();
      const seenSubs = new Set<string>();
      for (const s of settled) {
        if (s.status !== 'fulfilled' || !s.value) continue;
        for (const r of s.value.releases || []) {
          const u = r.mirrors[0]?.url;
          if (!u || seenUrls.has(u) || isHevcCodec(r.codec, u)) continue;
          seenUrls.add(u);
          releases.push({ ...r, season: se, episode: ep });
        }
        for (const sub of s.value.subtitles || []) {
          if (sub.url && !seenSubs.has(sub.url)) {
            seenSubs.add(sub.url);
            subtitles.push(sub);
          }
        }
      }
      const fallbackTier = (rel: StreamRelease) => {
        const u = (rel.mirrors[0]?.url || '').toLowerCase();
        const l = (rel.mirrors[0]?.label || '').toLowerCase();
        if (
          u.includes('ravok.buzz') ||
          u.includes('zephyrix') ||
          l.includes('zephyrflick') ||
          l.includes('multi-audio')
        ) {
          return 0;
        }
        if (u.includes('sssrr.org') || u.includes('crystaldrift') || l.includes('abyss')) return 2;
        return 1;
      };
      releases.sort((a, b) => fallbackTier(a) - fallbackTier(b));
      if (releases.length > 0) return { releases, subtitles };
    } catch {
      // fall through to remote
    }

    const remote = await tryRemoteVegaJson<StreamsResponse>(qs, 12000);
    return remote || { releases: [], subtitles: [] };
  })().catch(() => ({ releases: [], subtitles: [] }));

  animeFallbackCache.set(key, task);
  return task;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}
