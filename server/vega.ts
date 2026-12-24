import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { createRequire } from 'node:module';
import axios from 'axios';
import * as cheerio from 'cheerio';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore unsupported Node runtime
}
import type {
  CatalogItem,
  EpisodeInfo,
  HeroBanner,
  HomeFeedResponse,
  HomeSection,
  MediaDetails,
  ProviderKind,
  SeasonInfo,
  StreamMirror,
  StreamRelease,
  StreamsResponse,
  SubtitleTrack,
  VegaCatalogOption,
  VegaProviderInfo,
} from '../src/types.ts';
import { getCachedSeriesEpisodeThumbs } from './episodeThumbs.ts';
import {
  buildSeasonSearchQueries,
  cleanAnimeSearchTitle,
  extractExplicitSeasonNumber,
  pickEpisodeFromList,
  pickSeasonLinkGroup,
  scoreAnimeHitForSeason,
} from '../src/utils/animeSeasonMatch.ts';

const require = createRequire(import.meta.url);
const VEGA_DIST_ROOT = path.resolve(process.cwd(), 'server', 'vega-dist');
const VEGA_ICONS_DIR = path.resolve(process.cwd(), 'public', 'vega-icons');

interface RawManifestEntry {
  display_name: string;
  value: string;
  version: string;
  icon?: string;
  type?: string;
  disabled?: boolean;
}

interface VegaPost {
  title: string;
  link: string;
  image: string;
}

interface VegaDirectLink {
  title: string;
  link: string;
  type?: 'movie' | 'series';
}

interface VegaLinkGroup {
  title: string;
  quality?: string;
  episodesLink?: string;
  directLinks?: VegaDirectLink[];
}

interface VegaMetaInfo {
  title: string;
  synopsis?: string;
  image?: string;
  imdbId?: string;
  type?: 'movie' | 'series';
  tags?: string[];
  linkList?: VegaLinkGroup[];
}

interface VegaEpisodeLink {
  title: string;
  link: string;
}

interface VegaStream {
  server: string;
  link: string;
  type?: string;
  quality?: string;
  headers?: Record<string, string>;
  subtitles?: Array<{
    uri?: string;
    url?: string;
    title?: string;
    language?: string;
  }>;
}

const COMMON_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const FEATURED_ORDER = [
  'vega',
  'hdhub4u',
  'mxplayer',
  'netflixMirror',
  'primeMirror',
  'disneyMirror',
  'movieBoxWeb',
  '4khdhub',
  'movies4u',
  'mod',
  'showbox',
  'castle',
  '1flex',
  'ridoMovies',
  'cinefreak',
  'uniquestream',
  'cncverse',
  'kartoons2',
  'animesalt',
  'animeworld',
  'anikoto',
  'dramacool',
  'world4u',
  'cinemaLuxe',
  'primewire',
  'katMovieFix',
  'guardahd',
  'everything',
  'Joya9tv',
  'ringz',
  'luxMovies',
  'topmovies',
  'drive',
  'uhd',
  'autoEmbed',
  'torrentio',
  'youtube',
  'internetArchive',
  'liveTgTv',
  'durbinLive',
];

const FORCE_ACTIVE_PROVIDERS = new Set([
  '1flex',
  'cinefreak',
  'Joya9tv',
  'everything',
  'guardahd',
  'ridoMovies',
  'ringz',
  'katMovieFix',
  'world4u',
  'cinemaLuxe',
  'primewire',
  'kartoons2',
  'cncverse',
]);

const RUNTIME_ARCHIVE_PROVIDERS = new Set([
  '1cinevood',
  'zeefliz',
  'kissKh',
  'movielinkdb',
  'kartoons',
]);

const NETMIRROR_FAMILY = new Set(['netflixMirror', 'primeMirror', 'disneyMirror']);

const localUrlsJsonMap: Record<string, { url?: string }> = (() => {
  try {
    const raw = fs.readFileSync(path.join(VEGA_DIST_ROOT, 'urls.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
})();

const manifestEntries: RawManifestEntry[] = (() => {
  try {
    const manifestPath = path.join(VEGA_DIST_ROOT, 'manifest.json');
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
})();

const providerInfoMap = new Map<string, VegaProviderInfo>();
const allProviders: VegaProviderInfo[] = (() => {
  const list: VegaProviderInfo[] = [];
  for (const entry of manifestEntries) {
    if (!entry?.value || !/^[a-zA-Z0-9_-]{1,40}$/.test(entry.value)) continue;
    const modDir = path.join(VEGA_DIST_ROOT, entry.value);
    if (!fs.existsSync(path.join(modDir, 'posts.cjs'))) continue;

    const ICON_ALIAS: Record<string, string> = {
      animesub: 'animesub.png',
      kartoons2: 'kartoons.png',
      movieBox: 'movieBoxWeb.png',
      katMovieFix: 'katmovies.png',
    };
    let localIcon = '';
    if (ICON_ALIAS[entry.value] && fs.existsSync(path.join(VEGA_ICONS_DIR, ICON_ALIAS[entry.value]))) {
      localIcon = `/vega-icons/${ICON_ALIAS[entry.value]}`;
    } else if (entry.icon) {
      try {
        const parsed = new URL(entry.icon);
        const fileName = path.basename(parsed.pathname);
        if (fileName && fs.existsSync(path.join(VEGA_ICONS_DIR, fileName))) {
          localIcon = `/vega-icons/${fileName}`;
        }
      } catch {
        // ignore invalid icon URL
      }
    }
    if (!localIcon) {
      const extMatch = ['.png', '.webp', '.jpg', '.svg'].find((ext) =>
        fs.existsSync(path.join(VEGA_ICONS_DIR, `${entry.value}${ext}`))
      );
      if (extMatch) {
        localIcon = `/vega-icons/${entry.value}${extMatch}`;
      }
    }

    const isDisabled = FORCE_ACTIVE_PROVIDERS.has(entry.value)
      ? false
      : Boolean(entry.disabled) || RUNTIME_ARCHIVE_PROVIDERS.has(entry.value);

    const info: VegaProviderInfo = {
      value: entry.value,
      displayName: entry.display_name || entry.value,
      version: entry.version || '1.0',
      type: (entry.type || 'global').toLowerCase(),
      icon: localIcon,
      disabled: isDisabled,
    };
    providerInfoMap.set(info.value, info);
    list.push(info);
  }

  return list.sort((a, b) => {
    if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
    const ia = FEATURED_ORDER.indexOf(a.value);
    const ib = FEATURED_ORDER.indexOf(b.value);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.displayName.localeCompare(b.displayName);
  });
})();

const kvStores = new Map<string, Map<string, unknown>>();
function getProviderContext(providerValue: string) {
  const storeKey = NETMIRROR_FAMILY.has(providerValue)
    ? '__netmirror_shared__'
    : providerValue;
  let store = kvStores.get(storeKey);
  if (!store) {
    store = new Map<string, unknown>();
    kvStores.set(storeKey, store);
  }
  const s = store;
  const providerAxios = axios.create({
    timeout: 20000,
    headers: COMMON_HEADERS,
  });
  providerAxios.interceptors.response.use(
    (res) => res,
    (err) => {
      if (err && typeof err === 'object') {
        try {
          if ('request' in err) delete err.request;
          if (err.response && typeof err.response === 'object') {
            if ('request' in err.response) delete err.response.request;
            if ('config' in err.response) delete err.response.config;
          }
          if (err.config && typeof err.config === 'object') {
            delete err.config.httpAgent;
            delete err.config.httpsAgent;
          }
        } catch {
          // ignore non-configurable error properties
        }
      }
      return Promise.reject(err);
    }
  );
  return {
    axios: providerAxios,
    commonHeaders: COMMON_HEADERS,
    cheerio,
    kvStore: {
      get: async <T = unknown>(key: string) => s.get(key) as T | undefined,
      set: async (key: string, value: unknown) => {
        s.set(key, value);
      },
      delete: async (key: string) => s.delete(key),
      keys: async () => Array.from(s.keys()),
      clear: async () => {
        s.clear();
      },
    },
    getBaseUrl: async (key: string) => localUrlsJsonMap[key]?.url || '',
    getCookies: async () => ({}),
    openWebView: async () => {
      throw new Error('This provider requires interactive browser verification');
    },
  };
}

let netMirrorLockTail: Promise<void> = Promise.resolve();
async function withNetMirrorLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = netMirrorLockTail;
  let release!: () => void;
  netMirrorLockTail = new Promise<void>((res) => {
    release = res;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function assertSafeTarget(rawLink: string): string {
  const trimmed = rawLink.trim();
  if (!trimmed) throw new Error('Missing item link');
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    if (isBlockedPrivateHost(parsed.hostname)) {
      throw new Error('Blocked private host');
    }
  } else if (/^(javascript|data|file|vbscript):/i.test(trimmed)) {
    throw new Error('Unsupported link scheme');
  }
  return trimmed;
}

const providerModuleCache = new Map<string, unknown>();
const vegaPluginConsole: Console = {
  ...console,
  error: () => {},
  warn: () => {},
};

function loadProviderModule<T = Record<string, unknown>>(
  providerValue: string,
  modName: 'catalog' | 'posts' | 'meta' | 'episodes' | 'stream'
): T | null {
  if (!providerInfoMap.has(providerValue)) {
    throw new Error(`Unknown Vega provider: ${providerValue}`);
  }
  const cacheKey = `${providerValue}/${modName}`;
  if (providerModuleCache.has(cacheKey)) {
    return (providerModuleCache.get(cacheKey) as T | null) ?? null;
  }
  const providerDir = path.resolve(VEGA_DIST_ROOT, providerValue);
  if (!providerDir.startsWith(VEGA_DIST_ROOT + path.sep)) {
    throw new Error('Invalid provider path');
  }
  const modPath = path.resolve(providerDir, `${modName}.cjs`);
  if (!modPath.startsWith(providerDir + path.sep) || !fs.existsSync(modPath)) {
    providerModuleCache.set(cacheKey, null);
    return null;
  }
  const code = fs.readFileSync(modPath, 'utf8');
  const modObj: { exports: Record<string, unknown> } = { exports: {} };
  const modRequire = createRequire(modPath);
  const runner = new Function(
    'exports',
    'require',
    'module',
    '__filename',
    '__dirname',
    'console',
    code
  );
  runner(
    modObj.exports,
    modRequire,
    modObj,
    modPath,
    providerDir,
    vegaPluginConsole
  );
  providerModuleCache.set(cacheKey, modObj.exports);
  return modObj.exports as T;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function mapPostToCatalogItem(providerValue: string, post: VegaPost): CatalogItem {
  const kind: ProviderKind = `vega:${providerValue}`;
  return {
    id: post.link || post.title,
    provider: kind,
    title: (post.title || 'Untitled').trim(),
    mediaType: 'movie',
    year: null,
    posterUrl: post.image || null,
    backdropUrl: post.image || null,
  };
}

interface CachedEntry<T> {
  data: T;
  expiresAt: number;
}
const homeCache = new Map<string, CachedEntry<VegaHomeResponse>>();
const metaCache = new Map<string, CachedEntry<VegaMetaInfo>>();
const vegaDetailsCache = new Map<string, CachedEntry<MediaDetails>>();
const vegaDetailsInFlight = new Map<string, Promise<MediaDetails>>();
const vegaStreamsCache = new Map<string, CachedEntry<StreamsResponse>>();
const vegaStreamsInFlight = new Map<string, Promise<StreamsResponse>>();
const vegaEpisodesCache = new Map<string, CachedEntry<VegaEpisodeLink[]>>();

function trimMap<T>(map: Map<string, T>, max = 180) {
  while (map.size > max) {
    const k = map.keys().next().value;
    if (!k) break;
    map.delete(k);
  }
}

async function getEpisodesCached(
  providerValue: string,
  episodesUrl: string,
  getEpisodesFn: (args: { url: string; providerContext: unknown }) => Promise<VegaEpisodeLink[]>,
  ctx: unknown,
  timeoutMs = 8000
): Promise<VegaEpisodeLink[]> {
  const key = `${providerValue}:${episodesUrl}`;
  const hit = vegaEpisodesCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  const list = await withTimeout(
    getEpisodesFn({ url: episodesUrl, providerContext: ctx }),
    timeoutMs,
    'Episodes'
  );
  if (Array.isArray(list) && list.length > 0) {
    trimMap(vegaEpisodesCache);
    vegaEpisodesCache.set(key, { data: list, expiresAt: Date.now() + 5 * 60 * 1000 });
  }
  return Array.isArray(list) ? list : [];
}

export interface VegaHomeResponse extends HomeFeedResponse {
  provider: VegaProviderInfo;
  catalogs: VegaCatalogOption[];
  genres: VegaCatalogOption[];
}

export function normalizeVegaProviderKey(raw: string): string {
  const val = raw.startsWith('vega:') ? raw.slice(5) : raw;
  if (!providerInfoMap.has(val)) {
    throw new Error(`Unsupported provider: ${raw}`);
  }
  return val;
}

export function listVegaProviders(includeDisabled = false): VegaProviderInfo[] {
  return includeDisabled
    ? allProviders
    : allProviders.filter((p) => !p.disabled);
}

export async function fetchVegaHome(
  rawProvider: string,
  filter = '',
  page = 1
): Promise<VegaHomeResponse> {
  const providerValue = normalizeVegaProviderKey(rawProvider);
  const info = providerInfoMap.get(providerValue)!;
  const cacheKey = `${providerValue}|${filter}|${page}`;
  const cached = homeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const ctx = getProviderContext(providerValue);
  const catalogMod = loadProviderModule<{
    catalog?: VegaCatalogOption[] | ((p: { providerContext: unknown }) => Promise<VegaCatalogOption[]> | VegaCatalogOption[]);
    genres?: VegaCatalogOption[] | ((p: { providerContext: unknown }) => Promise<VegaCatalogOption[]> | VegaCatalogOption[]);
  }>(providerValue, 'catalog');

  let catalogs: VegaCatalogOption[] = [];
  let genres: VegaCatalogOption[] = [];
  try {
    if (catalogMod?.catalog) {
      catalogs =
        typeof catalogMod.catalog === 'function'
          ? await withTimeout(Promise.resolve(catalogMod.catalog({ providerContext: ctx })), 6000, 'Catalog')
          : catalogMod.catalog;
    }
    if (catalogMod?.genres) {
      genres =
        typeof catalogMod.genres === 'function'
          ? await withTimeout(Promise.resolve(catalogMod.genres({ providerContext: ctx })), 6000, 'Genres')
          : catalogMod.genres;
    }
  } catch {
    catalogs = catalogs || [];
  }

  const postsMod = loadProviderModule<{
    getPosts: (args: {
      filter: string;
      page: number;
      providerValue: string;
      signal: AbortSignal;
      providerContext: unknown;
    }) => Promise<VegaPost[]>;
  }>(providerValue, 'posts');

  if (!postsMod?.getPosts) {
    throw new Error(`${info.displayName} does not expose a browse catalog`);
  }

  const sections: HomeSection[] = [];
  const MOOD_PATTERNS = [
    /k[\s-]?drama|korean/i,
    /c[\s-]?drama|chinese/i,
    /thriller/i,
    /crime/i,
    /romance|romantic/i,
    /\bdrama\b/i,
    /\bhorror\b/i,
  ];

  const pickOttTargets = (): VegaCatalogOption[] => {
    if (filter) {
      return [
        {
          title:
            catalogs.find((c) => c.filter === filter)?.title ||
            genres.find((g) => g.filter === filter)?.title ||
            info.displayName,
          filter,
        },
      ];
    }

    const picked: VegaCatalogOption[] = [];
    const seenFilters = new Set<string>();
    const addUnique = (opt?: VegaCatalogOption) => {
      if (!opt) return;
      const key = `${opt.filter}::${opt.title}`;
      if (seenFilters.has(opt.filter) && opt.filter !== '') return;
      if (seenFilters.has(key)) return;
      seenFilters.add(opt.filter);
      seenFilters.add(key);
      picked.push(opt);
    };

    const baseCatalogs =
      catalogs.length > 0
        ? catalogs.slice(0, 3)
        : [{ title: `Latest on ${info.displayName}`, filter: '' }];
    for (const c of baseCatalogs) addUnique(c);

    // Prioritize K-Drama, C-Drama, Thriller, Crime, Romance, Drama, Horror rows when provider exposes them
    const pool = [...genres, ...catalogs];
    for (const rx of MOOD_PATTERNS) {
      const match = pool.find((opt) => rx.test(opt.title));
      addUnique(match);
    }

    // Fill up to 10 total category shelves so every provider feels rich
    for (const opt of [...catalogs.slice(3), ...genres]) {
      if (picked.length >= 10) break;
      addUnique(opt);
    }

    return picked;
  };

  const targets = pickOttTargets();

  const runTarget = async (cat: VegaCatalogOption, isInitialWarmup = false) => {
    const fetchSinglePage = async (targetPage: number): Promise<VegaPost[]> => {
      const ctrl = new AbortController();
      const timeoutMs = NETMIRROR_FAMILY.has(providerValue)
        ? isInitialWarmup
          ? 32000
          : 22000
        : isInitialWarmup
        ? 20000
        : 15000;
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const exec = () =>
          withTimeout(
            postsMod.getPosts({
              filter: cat.filter || '',
              page: targetPage,
              providerValue,
              signal: ctrl.signal,
              providerContext: ctx,
            }),
            timeoutMs + 500,
            `${info.displayName} (${cat.title})`
          );
        const posts =
          isInitialWarmup && NETMIRROR_FAMILY.has(providerValue)
            ? await withNetMirrorLock(exec)
            : await exec();
        return Array.isArray(posts) ? posts : [];
      } finally {
        clearTimeout(t);
      }
    };

    if (filter && page === 1 && !NETMIRROR_FAMILY.has(providerValue)) {
      const [p1Res, p2Res] = await Promise.allSettled([fetchSinglePage(1), fetchSinglePage(2)]);
      const merged: VegaPost[] = [];
      const seen = new Set<string>();
      for (const r of [p1Res, p2Res]) {
        if (r.status !== 'fulfilled') continue;
        for (const post of r.value) {
          const key = `${post.link || ''}::${post.title || ''}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(post);
        }
      }
      return { cat, posts: merged };
    }

    const posts = await fetchSinglePage(page);
    return { cat, posts };
  };

  const results: PromiseSettledResult<{ cat: VegaCatalogOption; posts: VegaPost[] }>[] = [];
  if (targets.length > 0) {
    const firstBatch = await Promise.allSettled([runTarget(targets[0], true)]);
    results.push(...firstBatch);

    const firstFulfilled = firstBatch[0].status === 'fulfilled' ? firstBatch[0].value.posts.length : 0;
    if (!filter && firstFulfilled === 0 && targets[0].filter !== '') {
      const fallbackRes = await Promise.allSettled([
        runTarget({ title: `Latest on ${info.displayName}`, filter: '' }, true),
      ]);
      results.push(...fallbackRes);
    }

    const remaining = targets.slice(1);
    for (let i = 0; i < remaining.length; i += 2) {
      const chunk = remaining.slice(i, i + 2);
      const chunkRes = await Promise.allSettled(chunk.map((cat) => runTarget(cat, false)));
      results.push(...chunkRes);
    }
  }

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'fulfilled' && r.value.posts.length > 0) {
      sections.push({
        id: `vega-${providerValue}-${i}`,
        title: r.value.cat.title,
        items: r.value.posts.map((p) => mapPostToCatalogItem(providerValue, p)),
      });
    }
  }

  if (sections.length === 0 && !filter) {
    throw new Error(`${info.displayName} returned no titles right now. Try another provider.`);
  }

  // Prepend numbered Top 10 Trending row (1, 2, 3...) when viewing provider home
  if (!filter && page === 1 && sections.length > 0) {
    const seenTop = new Set<string>();
    const topItems: CatalogItem[] = [];
    for (const sec of sections) {
      for (const item of sec.items) {
        if (seenTop.has(item.id)) continue;
        seenTop.add(item.id);
        topItems.push(item);
        if (topItems.length >= 10) break;
      }
      if (topItems.length >= 10) break;
    }
    if (topItems.length >= 3) {
      sections.unshift({
        id: `vega-${providerValue}-top10`,
        title: `Top ${topItems.length} Trending`,
        layout: 'ranked',
        items: topItems,
      });
    }
  }

  const firstItems = sections[0]?.items || [];
  const hero: HeroBanner[] = firstItems.slice(0, 5).map((it) => ({
    id: it.id,
    provider: it.provider,
    title: it.title,
    tag: info.displayName,
    backdropUrl: it.backdropUrl || it.posterUrl,
    posterUrl: it.posterUrl,
    mediaType: it.mediaType,
    year: it.year,
  }));

  const response: VegaHomeResponse = {
    tab: providerValue,
    provider: info,
    catalogs,
    genres,
    hero,
    sections,
  };

  if (sections.length > 0) {
    homeCache.set(cacheKey, {
      data: response,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
  }
  return response;
}

// Quietly pre-warm NetMirror family & AnimeSalt so top featured providers open instantly
setTimeout(() => {
  void (async () => {
    let primedNetMirror = false;
    for (const p of ['netflixMirror', 'primeMirror', 'disneyMirror', 'animesalt']) {
      try {
        const res = await fetchVegaHome(p, '', 1);
        if (!primedNetMirror && NETMIRROR_FAMILY.has(p) && res.sections?.[0]?.items?.[0]?.id) {
          primedNetMirror = true;
          await getMetaCached(p, res.sections[0].items[0].id).catch(() => {});
        }
      } catch {
        // ignore warm-up errors
      }
    }
  })();
}, 2500);

export async function searchVegaProvider(
  rawProvider: string,
  query: string,
  page = 1
): Promise<CatalogItem[]> {
  const providerValue = normalizeVegaProviderKey(rawProvider);
  const ctx = getProviderContext(providerValue);
  const postsMod = loadProviderModule<{
    getSearchPosts?: (args: {
      searchQuery: string;
      page: number;
      providerValue: string;
      signal: AbortSignal;
      providerContext: unknown;
    }) => Promise<VegaPost[]>;
  }>(providerValue, 'posts');

  if (!postsMod?.getSearchPosts) return [];

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8500);
  try {
    const posts = await withTimeout(
      postsMod.getSearchPosts({
        searchQuery: query,
        page,
        providerValue,
        signal: ctrl.signal,
        providerContext: ctx,
      }),
      8800,
      `Search ${providerValue}`
    );
    return (Array.isArray(posts) ? posts : []).map((p) =>
      mapPostToCatalogItem(providerValue, p)
    );
  } finally {
    clearTimeout(t);
  }
}

async function getMetaCached(providerValue: string, link: string): Promise<VegaMetaInfo> {
  const safeLink = assertSafeTarget(link);
  const key = `${providerValue}:${safeLink}`;
  const cached = metaCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const ctx = getProviderContext(providerValue);
  const metaMod = loadProviderModule<{
    getMeta: (args: {
      link: string;
      provider: string;
      providerContext: unknown;
    }) => Promise<VegaMetaInfo>;
  }>(providerValue, 'meta');
  if (!metaMod?.getMeta) {
    throw new Error('Metadata module unavailable for this provider');
  }

  const metaTimeout = NETMIRROR_FAMILY.has(providerValue) ? 24000 : 12000;
  const info = await withTimeout(
    metaMod.getMeta({
      link: safeLink,
      provider: providerValue,
      providerContext: ctx,
    }),
    metaTimeout,
    `Metadata (${providerValue})`
  );

  metaCache.set(key, {
    data: info,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return info;
}

export async function fetchVegaDetails(
  rawProvider: string,
  link: string
): Promise<MediaDetails> {
  const providerValue = normalizeVegaProviderKey(rawProvider);
  const cacheKey = `${providerValue}:${link}`;
  const cached = vegaDetailsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const existing = vegaDetailsInFlight.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<MediaDetails> => {
    const info = await getMetaCached(providerValue, link);
    const ctx = getProviderContext(providerValue);
    const episodesMod = loadProviderModule<{
      getEpisodes?: (args: {
        url: string;
        providerContext: unknown;
      }) => Promise<VegaEpisodeLink[]>;
    }>(providerValue, 'episodes');

    const linkGroups = Array.isArray(info.linkList) ? info.linkList : [];
    const hasMultipleSeasonsOrEpisodes =
      info.type === 'series' ||
      linkGroups.some((g) => Boolean(g.episodesLink)) ||
      linkGroups.some((g) => (g.directLinks?.length || 0) > 1 && g.directLinks?.some((d) => d.type === 'series'));

    const seasons: SeasonInfo[] = [];
    if (hasMultipleSeasonsOrEpisodes && linkGroups.length > 0) {
      const seasonResults = await Promise.allSettled(
        linkGroups.slice(0, 8).map(async (group, sIdx) => {
          const explicitSe = extractExplicitSeasonNumber(`${group.title || ''} ${group.quality || ''}`);
          const seasonNum =
            explicitSe && linkGroups.length > 1
              ? explicitSe
              : explicitSe && sIdx === 0
              ? explicitSe
              : sIdx + 1;
          let eps: EpisodeInfo[] = [];

          if (group.directLinks && group.directLinks.length > 0) {
            eps = group.directLinks.map((d, eIdx) => ({
              season: seasonNum,
              number: eIdx + 1,
              title: d.title || `Episode ${eIdx + 1}`,
            }));
          } else if (group.episodesLink && episodesMod?.getEpisodes) {
            try {
              const epList = await getEpisodesCached(
                providerValue,
                group.episodesLink,
                episodesMod.getEpisodes,
                ctx,
                7500
              );
              eps = epList.map((ep, eIdx) => ({
                season: seasonNum,
                number: eIdx + 1,
                title: ep.title || `Episode ${eIdx + 1}`,
              }));
            } catch {
              eps = [{ season: seasonNum, number: 1, title: group.title || 'Episode 1' }];
            }
          } else if (group.episodesLink) {
            eps = [{ season: seasonNum, number: 1, title: group.title || 'Load Season' }];
          }
          return { seasonNum, eps };
        })
      );
      const seenSeasons = new Set<number>();
      for (const r of seasonResults) {
        if (r.status !== 'fulfilled' || r.value.eps.length === 0) continue;
        let sn = r.value.seasonNum;
        while (seenSeasons.has(sn)) sn += 1;
        seenSeasons.add(sn);
        seasons.push({
          number: sn,
          episodes: r.value.eps.map((ep) => ({ ...ep, season: sn })),
        });
      }
    }

    const mediaType =
      hasMultipleSeasonsOrEpisodes && seasons.length > 0 ? 'series' : info.type === 'series' ? 'series' : 'movie';

    const related: CatalogItem[] = [];
    const seenRel = new Set<string>([link]);
    for (const [k, entry] of homeCache.entries()) {
      if (!k.startsWith(`${providerValue}|`) || entry.expiresAt <= Date.now()) continue;
      for (const sec of entry.data.sections || []) {
        for (const it of sec.items || []) {
          if (!it?.id || seenRel.has(it.id)) continue;
          seenRel.add(it.id);
          related.push(it);
          if (related.length >= 18) break;
        }
        if (related.length >= 18) break;
      }
      if (related.length >= 18) break;
    }

    const cleanTitle = (info.title || 'Untitled').trim();
    const cachedThumbs = mediaType === 'series' ? getCachedSeriesEpisodeThumbs(cleanTitle) : null;
    if (cachedThumbs) {
      for (const se of seasons) {
        const seMap = cachedThumbs[se.number];
        if (!seMap) continue;
        for (const ep of se.episodes) {
          const meta = seMap[ep.number];
          if (meta) {
            if (meta.title && /^Episode\s+\d+$/i.test(ep.title || '')) {
              ep.title = meta.title;
            }
            if (meta.thumbnailUrl) {
              ep.thumbnailUrl = meta.thumbnailUrl;
            }
          }
        }
      }
    }

    const details: MediaDetails = {
      id: link,
      provider: `vega:${providerValue}`,
      title: cleanTitle,
      mediaType,
      year: null,
      description: info.synopsis || null,
      imdbRating: null,
      director: null,
      stars: null,
      posterUrl: info.image || null,
      backdropUrl: info.image || null,
      duration: null,
      genres: Array.isArray(info.tags) ? info.tags : [],
      country: providerInfoMap.get(providerValue)?.displayName || null,
      seasons,
      dubs: [],
      cast: [],
      related,
    };
    trimMap(vegaDetailsCache);
    vegaDetailsCache.set(cacheKey, { data: details, expiresAt: Date.now() + 5 * 60 * 1000 });
    return details;
  })().finally(() => {
    vegaDetailsInFlight.delete(cacheKey);
  });

  vegaDetailsInFlight.set(cacheKey, task);
  return task;
}

function guessStreamFormat(url: string, rawType?: string): 'mp4' | 'dash' | 'hls' {
  const t = (rawType || '').toLowerCase();
  const u = (url || '').toLowerCase();
  if (t === 'm3u8' || t === 'hls' || u.includes('.m3u8')) return 'hls';
  if (t === 'mpd' || t === 'dash' || u.includes('.mpd')) return 'dash';
  return 'mp4';
}

export async function fetchVegaStreams(
  rawProvider: string,
  link: string,
  se = 0,
  ep = 0
): Promise<StreamsResponse> {
  const providerValue = normalizeVegaProviderKey(rawProvider);
  const cacheKey = `${providerValue}:${link}:${se}:${ep}`;
  const cached = vegaStreamsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const existing = vegaStreamsInFlight.get(cacheKey);
  if (existing) return existing;

  const task = fetchVegaStreamsInternal(providerValue, link, se, ep, cacheKey).finally(() => {
    vegaStreamsInFlight.delete(cacheKey);
  });
  vegaStreamsInFlight.set(cacheKey, task);
  return task;
}

async function fetchVegaStreamsInternal(
  providerValue: string,
  link: string,
  se: number,
  ep: number,
  cacheKey: string
): Promise<StreamsResponse> {
  const info = await getMetaCached(providerValue, link);
  const ctx = getProviderContext(providerValue);
  const streamMod = loadProviderModule<{
    getStream: (args: {
      link: string;
      type: string;
      signal: AbortSignal;
      providerContext: unknown;
      isDownload?: boolean;
    }) => Promise<VegaStream[]>;
  }>(providerValue, 'stream');

  if (!streamMod?.getStream) {
    throw new Error('Stream resolver unavailable for this provider');
  }

  const episodesMod = loadProviderModule<{
    getEpisodes?: (args: {
      url: string;
      providerContext: unknown;
    }) => Promise<VegaEpisodeLink[]>;
  }>(providerValue, 'episodes');

  const linkGroups = Array.isArray(info.linkList) ? info.linkList : [];
  const targets: Array<{ label: string; link: string; type: string }> = [];

  if (se > 0) {
    const group = pickSeasonLinkGroup(linkGroups, se);
    if (!group) {
      return { releases: [], subtitles: [] };
    }
    if (group.directLinks && group.directLinks.length > 0) {
      const picked = pickEpisodeFromList(group.directLinks, ep);
      if (picked?.link) {
        targets.push({
          label: picked.title || group.title || 'Stream',
          link: picked.link,
          type: picked.type || info.type || 'series',
        });
      }
    } else if (group.episodesLink && episodesMod?.getEpisodes) {
      const epList = await getEpisodesCached(
        providerValue,
        group.episodesLink,
        episodesMod.getEpisodes,
        ctx,
        8500
      );
      const picked = pickEpisodeFromList(epList, ep);
      if (picked?.link) {
        targets.push({
          label: picked.title || group.title || 'Episode',
          link: picked.link,
          type: info.type || 'series',
        });
      }
    }
    if (targets.length === 0) {
      return { releases: [], subtitles: [] };
    }
  } else {
    // Movie or direct play: resolve top quality/server groups in parallel
    const groupTargets = await Promise.allSettled(
      linkGroups.slice(0, 4).map(async (group) => {
        if (group.directLinks && group.directLinks.length > 0) {
          const d = group.directLinks[0];
          if (d?.link) {
            return {
              label: group.quality || group.title || d.title || 'HD',
              link: d.link,
              type: d.type || info.type || 'movie',
            };
          }
        } else if (group.episodesLink && episodesMod?.getEpisodes) {
          const epList = await getEpisodesCached(
            providerValue,
            group.episodesLink,
            episodesMod.getEpisodes,
            ctx,
            7000
          );
          if (epList[0]?.link) {
            return {
              label: group.quality || group.title || 'HD',
              link: epList[0].link,
              type: info.type || 'movie',
            };
          }
        }
        return null;
      })
    );
    for (const r of groupTargets) {
      if (r.status === 'fulfilled' && r.value) {
        targets.push(r.value);
      }
    }
  }

  if (targets.length === 0) {
    targets.push({ label: 'Default', link, type: info.type || 'movie' });
  }

  const releases: StreamRelease[] = [];
  const subtitles: SubtitleTrack[] = [];
  const seenUrls = new Set<string>();
  const seenSubs = new Set<string>();

  const streamTimeout = NETMIRROR_FAMILY.has(providerValue) ? 24000 : 12500;
  const resolveTargetStreams = async (target: { label: string; link: string; type: string }) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), streamTimeout);
    try {
      const streams = await withTimeout(
        streamMod.getStream({
          link: assertSafeTarget(target.link),
          type: target.type,
          signal: ctrl.signal,
          providerContext: ctx,
        }),
        streamTimeout + 500,
        `Stream (${providerValue})`
      );
      return { target, streams: Array.isArray(streams) ? streams : [] };
    } catch (err) {
      // If a combined JSON target like { hubcloud, vegadrive } failed (e.g., HubCloud 403), retry vegadrive alone
      if (target.link.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(target.link) as { vegadrive?: string };
          if (parsed.vegadrive) {
            const fallbackStreams = await withTimeout(
              streamMod.getStream({
                link: assertSafeTarget(parsed.vegadrive),
                type: target.type,
                signal: ctrl.signal,
                providerContext: ctx,
              }),
              streamTimeout + 500,
              `Stream (${providerValue} fallback)`
            );
            return { target, streams: Array.isArray(fallbackStreams) ? fallbackStreams : [] };
          }
        } catch {
          // ignore fallback parse/fetch failure
        }
      }
      throw err;
    } finally {
      clearTimeout(t);
    }
  };

  const settled = await Promise.allSettled(targets.slice(0, 3).map(resolveTargetStreams));

  const isPlayableMediaStream = (st: VegaStream): boolean => {
    if (!st?.link) return false;
    const rawType = (st.type || '').toLowerCase();
    const lowerUrl = st.link.toLowerCase();
    if (rawType === 'iframe' || rawType === 'embed') return false;
    if (lowerUrl.includes('abyssplayer.com') && !lowerUrl.includes('.m3u8') && !lowerUrl.includes('.mp4')) {
      return false;
    }
    return true;
  };

  let idx = 0;
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const st of res.value.streams) {
      if (!isPlayableMediaStream(st) || seenUrls.has(st.link)) continue;
      seenUrls.add(st.link);

      const cleanQ = (st.quality || '').trim();
      const resMatch = cleanQ.match(/\b(2160|1440|1080|720|480|360)p?\b/i);
      const validQ = resMatch
        ? `${resMatch[1]}p`
        : cleanQ && cleanQ !== '0' && cleanQ !== '0p' && cleanQ.toLowerCase() !== 'unknown' && !/^s\d+$/i.test(cleanQ) && !/^episode\s*\d+$/i.test(cleanQ)
        ? cleanQ
        : '';
      const rawTargetLabel = (res.value.target.label || '').trim();
      const validTargetLabel =
        rawTargetLabel && rawTargetLabel.toLowerCase() !== 'unknown' && !/^episode\s*\d+$/i.test(rawTargetLabel)
          ? rawTargetLabel
          : '';
      const quality = validQ || validTargetLabel || 'Auto';

      let detectedCodec: string | null = null;
      const qcLower = `${cleanQ} ${st.link}`.toLowerCase();
      if (qcLower.includes('h264') || qcLower.includes('avc')) detectedCodec = 'h264';
      else if (qcLower.includes('h265') || qcLower.includes('hevc')) detectedCodec = 'hevc';
      else if (qcLower.includes('av1')) detectedCodec = 'av1';

      const rawServerLabel = (st.server || '').trim().replace(/^Unknown\s*[·•|-]\s*/i, '');
      const cleanServerLabel =
        rawServerLabel && rawServerLabel.toLowerCase() !== 'unknown'
          ? rawServerLabel
          : validTargetLabel || `Server ${idx + 1}`;

      const mirror: StreamMirror = {
        label: cleanServerLabel,
        url: st.link,
        headers: st.headers && typeof st.headers === 'object' ? st.headers : {},
        format: guessStreamFormat(st.link, st.type),
      };

      releases.push({
        id: `vega-${providerValue}-${idx++}`,
        filename: `${info.title || 'video'}-${quality}.${mirror.format === 'hls' ? 'm3u8' : 'mp4'}`
          .replace(/[^\w.-]+/g, '_'),
        quality,
        codec: detectedCodec,
        sizeBytes: null,
        season: se > 0 ? se : null,
        episode: ep > 0 ? ep : null,
        mirrors: [mirror],
      });

      if (Array.isArray(st.subtitles)) {
        for (const sub of st.subtitles) {
          const subUrl = sub.uri || sub.url;
          if (subUrl && !seenSubs.has(subUrl)) {
            seenSubs.add(subUrl);
            subtitles.push({
              name: sub.title || sub.language || 'Subtitles',
              url: subUrl,
            });
          }
        }
      }
    }
  }

  const codecWeight = (c?: string | null) => {
    if (!c) return 1;
    const lc = c.toLowerCase();
    if (lc === 'h264' || lc === 'avc') return 0;
    if (lc === 'hevc' || lc === 'h265') return 2;
    if (lc === 'av1') return 3;
    return 1;
  };
  const hostReliabilityWeight = (rel: StreamRelease) => {
    const mirror = rel.mirrors[0];
    const url = (mirror?.url || '').toLowerCase();
    const label = (mirror?.label || '').toLowerCase();
    // Open HLS multi-audio hosts work reliably everywhere without CF 403
    if (
      url.includes('ravok.buzz') ||
      url.includes('zephyrix') ||
      label.includes('zephyrflick') ||
      label.includes('multi-audio')
    ) {
      return 0;
    }
    // Frequently CF/hotlink-403 gated hosts go last so primary playback never stalls
    if (
      url.includes('sssrr.org') ||
      url.includes('crystaldrift') ||
      label.includes('abyss')
    ) {
      return 2;
    }
    return 1;
  };
  const fmtWeight = (f?: string) => (f === 'hls' ? 0 : f === 'mp4' ? 1 : 2);
  releases.sort((a, b) => {
    const aCompat = codecWeight(a.codec) >= 2 ? 1 : 0;
    const bCompat = codecWeight(b.codec) >= 2 ? 1 : 0;
    if (aCompat !== bCompat) return aCompat - bCompat;
    const hw = hostReliabilityWeight(a) - hostReliabilityWeight(b);
    if (hw !== 0) return hw;
    const cw = codecWeight(a.codec) - codecWeight(b.codec);
    if (cw !== 0) return cw;
    const fw = fmtWeight(a.mirrors[0]?.format) - fmtWeight(b.mirrors[0]?.format);
    if (fw !== 0) return fw;
    return (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0);
  });

  const deduped: StreamRelease[] = [];
  const seenUrl = new Set<string>();
  const seenQFHost = new Set<string>();
  for (const rel of releases) {
    const m = rel.mirrors[0];
    const url = m?.url || '';
    if (!url || seenUrl.has(url)) continue;
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      host = '';
    }
    const fmt = m?.format || 'mp4';
    const qk = rel.quality.toLowerCase();
    const qfHostKey = `${qk}|${fmt}|${host}`;
    if (qk !== 'auto' && seenQFHost.has(qfHostKey)) continue;
    seenUrl.add(url);
    seenQFHost.add(qfHostKey);
    deduped.push(rel);
  }

  const result: StreamsResponse = { releases: deduped, subtitles };
  if (deduped.length > 0) {
    trimMap(vegaStreamsCache);
    vegaStreamsCache.set(cacheKey, { data: result, expiresAt: Date.now() + 5 * 60 * 1000 });
  }
  return result;
}

export async function searchAndResolveAnimeH264Fallback(
  rawTitle: string,
  se = 1,
  ep = 1
): Promise<StreamsResponse> {
  const cleanedTitle = cleanAnimeSearchTitle(rawTitle);
  if (!cleanedTitle) return { releases: [], subtitles: [] };

  const providers = ['animesalt', 'animeworld', 'anikoto'];
  const queries = buildSeasonSearchQueries(cleanedTitle, se);
  const allReleases: StreamRelease[] = [];
  const allSubs: SubtitleTrack[] = [];
  const seenUrls = new Set<string>();
  const seenSubUrls = new Set<string>();

  await Promise.allSettled(
    providers.map(async (prov) => {
      try {
        const searchSettled = await Promise.allSettled(
          queries.map((q) =>
            withTimeout(searchVegaProvider(prov, q, 1), 6500, `anime-search-${prov}`)
          )
        );
        const mergedHits = new Map<string, CatalogItem>();
        for (const r of searchSettled) {
          if (r.status !== 'fulfilled') continue;
          for (const hit of r.value) {
            if (hit?.id && !mergedHits.has(hit.id)) {
              mergedHits.set(hit.id, hit);
            }
          }
        }
        const ranked = Array.from(mergedHits.values())
          .map((hit) => ({
            hit,
            ...scoreAnimeHitForSeason(hit.title || '', cleanedTitle, se),
          }))
          .filter((entry) => entry.score > 0)
          .sort((a, b) => b.score - a.score);

        for (const candidate of ranked.slice(0, 2)) {
          const resolveSe = candidate.matchesSeparateSeasonPage ? 1 : se;
          const streams = await withTimeout(
            fetchVegaStreams(prov, candidate.hit.id, resolveSe, ep),
            10000,
            `anime-streams-${prov}`
          ).catch(() => null);
          if (!streams?.releases?.length) continue;

          for (const rel of streams.releases) {
            const url = rel.mirrors[0]?.url;
            if (!url || seenUrls.has(url)) continue;
            if ((rel.codec || '').toLowerCase() === 'hevc') continue;
            seenUrls.add(url);
            allReleases.push({ ...rel, season: se, episode: ep });
          }
          for (const sub of streams.subtitles) {
            if (sub.url && !seenSubUrls.has(sub.url)) {
              seenSubUrls.add(sub.url);
              allSubs.push(sub);
            }
          }
          if (streams.releases.some((r) => (r.codec || '').toLowerCase() !== 'hevc')) {
            break;
          }
        }
      } catch {
        // ignore provider failure
      }
    })
  );

  const fallbackHostTier = (rel: StreamRelease) => {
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
  allReleases.sort((a, b) => fallbackHostTier(a) - fallbackHostTier(b));

  return { releases: allReleases, subtitles: allSubs };
}
