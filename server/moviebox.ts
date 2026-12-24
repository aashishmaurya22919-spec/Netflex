import crypto from 'node:crypto';
import type {
  AudioDubOption,
  CastMember,
  CatalogItem,
  HeroBanner,
  HomeFeedResponse,
  HomeSection,
  MediaDetails,
  MediaType,
  SeasonInfo,
  StreamRelease,
  SubtitleTrack,
} from '../src/types.ts';
import { getCachedSeriesEpisodeThumbs } from './episodeThumbs.ts';

const HOST_POOL = [
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api4sg.aoneroom.com',
  'https://api3.aoneroom.com',
  'https://api6sg.aoneroom.com',
  'https://api.inmoviebox.com',
];

const RETRY_STATUS_CODES = new Set([403, 406, 407, 429, 500, 502, 503, 504]);

const DEFAULT_SECRET = Buffer.from([
  0xef, 0xa8, 0x91, 0x97, 0x4e, 0xec, 0xd3, 0x14, 0x8d, 0xf6, 0x3a, 0xa6, 0x11, 0x60, 0x2d,
  0xef, 0xd1, 0x01, 0x25, 0x9b, 0xa5, 0x21, 0x02, 0x2c, 0x57, 0xae, 0x05, 0x66, 0xbd, 0x8e,
]);

const STOCK_CERT_SHA256 =
  '03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410';
const BUILD_TAG_SALT = 'oneroom';
const SIGNATURE_BODY_MAX_BYTES = 102400;
export const STREAM_REFERER = 'https://sportslive.wine';

function md5Hex(input: string | Buffer): string {
  return crypto.createHash('md5').update(input).digest('hex');
}

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomSpoofedIp(): string {
  const prefixes = [
    '103.241',
    '49.36',
    '117.195',
    '106.198',
    '122.162',
    '157.32',
    '182.70',
    '103.58',
    '27.60',
    '59.90',
  ];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const c = 1 + Math.floor(Math.random() * 253);
  const d = 1 + Math.floor(Math.random() * 253);
  return `${prefix}.${c}.${d}`;
}

function generateClientInfoAndUa(): { userAgent: string; clientInfo: Record<string, unknown> } {
  const androidVersions = [
    ['11', 'RP1A.200720.011'],
    ['12', 'S1B.220414.015'],
    ['13', 'TQ2A.230405.003'],
  ];
  const devices = [
    ['23078RKD5C', 'Redmi'],
    ['2201117TY', 'Redmi'],
    ['22101316G', 'Redmi'],
    ['M2012K11AG', 'Redmi'],
  ];
  const versionCodes = [50020117, 50020118, 50020119, 50020120, 50020121];
  const android = androidVersions[Math.floor(Math.random() * androidVersions.length)];
  const device = devices[Math.floor(Math.random() * devices.length)];
  const versionCode = versionCodes[Math.floor(Math.random() * versionCodes.length)];

  const userAgent = `com.community.oneroom/${versionCode} (Linux; U; Android ${android[0]}; en_US; ${device[0]}; Build/${android[1]}; Cronet/135.0.7012.3)`;
  const clientInfo: Record<string, unknown> = {
    package_name: 'com.community.oneroom',
    version_name: '4.0.01.0813.03',
    version_code: versionCode,
    os: 'android',
    os_version: android[0],
    install_ch: 'ps',
    device_id: randomHex(16),
    install_store: 'ps',
    gaid: crypto.randomUUID(),
    brand: device[1],
    model: device[0],
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'US',
    timezone: 'Asia/Kolkata',
    sp_code: '40401',
    'X-Play-Mode': '2',
  };

  return { userAgent, clientInfo };
}

function sortedQueryString(fullUrl: string): string {
  try {
    const u = new URL(fullUrl);
    const entries = Array.from(u.searchParams.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    return entries.map(([k, v]) => `${k}=${v}`).join('&');
  } catch {
    return '';
  }
}

function buildSignedHeaders(
  method: string,
  fullUrl: string,
  bodyStr: string | null,
  authToken: string | null,
  userAgent: string,
  baseClientInfo: Record<string, unknown>,
  spoofedIp: string
): Record<string, string> {
  const ts = Date.now();
  const rev = String(ts).split('').reverse().join('');
  const clientToken = `${ts},${md5Hex(rev)}`;

  const u = new URL(fullUrl);
  const qs = sortedQueryString(fullUrl);
  const canonUrl = qs ? `${u.pathname}?${qs}` : u.pathname;

  const bodyBuf = bodyStr ? Buffer.from(bodyStr, 'utf8') : null;
  const bodyHash = bodyBuf ? md5Hex(bodyBuf.subarray(0, SIGNATURE_BODY_MAX_BYTES)) : '';
  const bodyLen = bodyBuf ? String(bodyBuf.length) : '';

  const canonical = `${method.toUpperCase()}\napplication/json\napplication/json\n${bodyLen}\n${ts}\n${bodyHash}\n${canonUrl}`;
  const sigB64 = crypto.createHmac('md5', DEFAULT_SECRET).update(canonical).digest('base64');
  const signature = `${ts}|2|${sigB64}`;

  const randPart = Math.floor(Math.random() * 1000);
  const stamp = `${Math.floor(ts / 1000)}${String(ts % 1000).padStart(3, '0')}000${randPart}`;
  const buildTag = `${stamp}.${md5Hex(`${STOCK_CERT_SHA256}${BUILD_TAG_SALT}${stamp}`)}`;

  const clientInfoStr = JSON.stringify({
    ...baseClientInfo,
    'X-Client-Build': buildTag,
  });

  const headers: Record<string, string> = {
    'User-Agent': userAgent,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Connection: 'keep-alive',
    'x-client-token': clientToken,
    'x-tr-signature': signature,
    'x-client-build': buildTag,
    'x-client-info': clientInfoStr,
    'x-client-status': '0',
    'x-forwarded-for': spoofedIp,
  };

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  return headers;
}

class MovieBoxClient {
  private activeHostIdx = 0;
  private token: string | null = null;
  private tokenExpiresAt = 0;
  private loginPromise: Promise<string> | null = null;
  private readonly userAgent: string;
  private readonly clientInfo: Record<string, unknown>;
  private readonly spoofedIp: string;

  constructor() {
    const gen = generateClientInfoAndUa();
    this.userAgent = gen.userAgent;
    this.clientInfo = gen.clientInfo;
    this.spoofedIp = randomSpoofedIp();
  }

  getUserAgent(): string {
    return this.userAgent;
  }

  private async ensureSession(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt) {
      return this.token;
    }
    if (this.loginPromise) {
      return this.loginPromise;
    }
    this.loginPromise = (async () => {
      try {
        const data = (await this.requestHosts(
          'POST',
          '/wefeed-mobile-bff/user-api/visitor-login',
          '{}',
          null
        )) as Record<string, unknown>;
        const token = typeof data?.token === 'string' ? data.token : '';
        if (!token) {
          throw new Error('Visitor login returned no token');
        }
        this.token = token;
        this.tokenExpiresAt = Date.now() + 6 * 24 * 3600 * 1000;
        return token;
      } finally {
        this.loginPromise = null;
      }
    })();
    return this.loginPromise;
  }

  private invalidateSession() {
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  private async requestHosts(
    method: 'GET' | 'POST',
    pathAndQuery: string,
    bodyStr: string | null,
    authToken: string | null
  ): Promise<unknown> {
    const startIdx = this.activeHostIdx;
    for (let i = 0; i < HOST_POOL.length; i++) {
      const idx = (startIdx + i) % HOST_POOL.length;
      const base = HOST_POOL[idx];
      const url = `${base}${pathAndQuery}`;
      const headers = buildSignedHeaders(
        method,
        url,
        bodyStr,
        authToken,
        this.userAgent,
        this.clientInfo,
        this.spoofedIp
      );

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        const res = await fetch(url, {
          method,
          headers,
          body: bodyStr ?? undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        const xUser = res.headers.get('x-user');
        if (xUser) {
          try {
            const parsed = JSON.parse(xUser) as Record<string, unknown>;
            if (typeof parsed.token === 'string' && parsed.token) {
              this.token = parsed.token;
              this.tokenExpiresAt = Date.now() + 6 * 24 * 3600 * 1000;
            }
          } catch {
            // ignore malformed x-user
          }
        }

        if (RETRY_STATUS_CODES.has(res.status)) {
          this.activeHostIdx = (idx + 1) % HOST_POOL.length;
          continue;
        }

        if (!res.ok) {
          if (res.status === 401) {
            throw Object.assign(new Error('Unauthorized'), { status: 401 });
          }
          continue;
        }

        const json = (await res.json()) as Record<string, unknown>;
        this.activeHostIdx = idx;
        return json.data !== undefined ? json.data : json;
      } catch (err) {
        if ((err as { status?: number })?.status === 401) {
          throw err;
        }
        this.activeHostIdx = (idx + 1) % HOST_POOL.length;
      }
    }
    throw new Error('All MovieBox API hosts exhausted');
  }

  async request(method: 'GET' | 'POST', pathAndQuery: string, body?: unknown): Promise<unknown> {
    const bodyStr = body !== undefined ? JSON.stringify(body) : null;
    const token = await this.ensureSession();
    try {
      return await this.requestHosts(method, pathAndQuery, bodyStr, token);
    } catch {
      this.invalidateSession();
      const freshToken = await this.ensureSession();
      return await this.requestHosts(method, pathAndQuery, bodyStr, freshToken);
    }
  }
}

export const movieBoxClient = new MovieBoxClient();

function extractYear(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const match = val.match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : null;
}

function isDeprecationNoticeUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('1c7de0bd3393702d9191801f15f88f8d') ||
    lower.includes('9a0461bc39da389663bf3dbb17091d3f') ||
    lower.includes('b164fbfb4347792950bdfbfb563d39d9') ||
    lower.includes('/notice.mp4') ||
    (lower.includes('macdn.aoneroom.com') && lower.includes('/other/'))
  );
}

function resolveDashManifestFromPolicy(signCookie: string): string | null {
  if (!signCookie) return null;
  const prefixIdx = signCookie.indexOf('urlprefix=');
  if (prefixIdx === -1) return null;
  const after = signCookie.slice(prefixIdx + 'urlprefix='.length);
  const rawB64 = after.split(/[:;]/)[0]?.trim();
  if (!rawB64) return null;
  try {
    const decoded = Buffer.from(rawB64, 'base64').toString('utf8').replace(/\*+$/, '').replace(/\/+$/, '');
    if (decoded.startsWith('http') && decoded.includes('/dash/')) {
      return `${decoded}/index.mpd`;
    }
    if (decoded.startsWith('http') && decoded.includes('/preview/')) {
      return `${decoded}/index.mpd`;
    }
  } catch {
    // ignore decode error
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function subjectToCatalogItem(s: any): CatalogItem | null {
  if (!s || typeof s !== 'object') return null;
  const rawId = s.subjectId ?? s.id;
  const id = rawId !== undefined && rawId !== null ? String(rawId).trim() : '';
  if (!id || id === '0' || id === 'null') return null;

  const title = String(s.title || s.name || '').trim();
  if (!title || title === 'Untitled') return null;
  const stype = Number(s.subjectType ?? s.stype ?? 1);
  const mediaType: MediaType = stype === 2 || stype === 7 ? 'series' : 'movie';
  const year = extractYear(s.releaseDate ?? s.year ?? s.releaseInfo);
  const posterUrl: string | null =
    s.cover?.url || s.coverUrl || s.poster || s.pic || null;
  const rating =
    s.imdbRatingValue != null
      ? String(s.imdbRatingValue)
      : s.imdbRate != null
      ? String(s.imdbRate)
      : null;

  return {
    id,
    provider: 'moviebox',
    title,
    mediaType,
    year,
    posterUrl,
    rating: rating && rating !== '0' ? rating : null,
    genre: typeof s.genre === 'string' ? s.genre : null,
    seasonCount: typeof s.season === 'number' ? s.season : null,
  };
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const apiCache = new Map<string, CacheEntry<unknown>>();
const inFlightDetails = new Map<string, Promise<MediaDetails>>();
const inFlightStreams = new Map<string, Promise<{ releases: StreamRelease[]; subtitles: SubtitleTrack[] }>>();

function getCached<T>(key: string): T | null {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs: number) {
  if (apiCache.size > 300) {
    const oldestKey = apiCache.keys().next().value;
    if (oldestKey) apiCache.delete(oldestKey);
  }
  apiCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function fetchCuratedSearchBucket(
  bucketKey: string,
  queries: string[],
  filterFn?: (item: CatalogItem) => boolean,
  limit = 16
): Promise<CatalogItem[]> {
  const cacheKey = `curated:v1:${bucketKey}`;
  const cached = getCached<CatalogItem[]>(cacheKey);
  if (cached) return cached;

  const settled = await Promise.allSettled(
    queries.map((q) => searchMovieBox(q, 1))
  );
  const seen = new Set<string>();
  const collected: CatalogItem[] = [];
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      if (seen.has(item.id)) continue;
      if (filterFn && !filterFn(item)) continue;
      seen.add(item.id);
      collected.push(item);
      if (collected.length >= limit) break;
    }
    if (collected.length >= limit) break;
  }
  if (collected.length > 0) {
    setCached(cacheKey, collected, 15 * 60 * 1000);
  }
  return collected;
}

function makeHeroFromItems(items: CatalogItem[], tag = 'FEATURED'): HeroBanner[] {
  return items.slice(0, 6).map((item) => ({
    id: item.id,
    provider: item.provider,
    title: item.title,
    tag,
    backdropUrl: item.posterUrl,
    posterUrl: item.posterUrl,
    mediaType: item.mediaType,
    year: item.year,
    rating: item.rating,
    genre: item.genre,
  }));
}

function buildBestOfBestItems(
  poolSections: HomeSection[],
  extraItems: CatalogItem[] = [],
  limit = 10
): CatalogItem[] {
  const byId = new Map<string, CatalogItem>();
  for (const sec of poolSections) {
    for (const item of sec.items) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
  }
  for (const item of extraItems) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return Array.from(byId.values())
    .sort((a, b) => {
      const ra = Number.parseFloat(a.rating || '0') || 0;
      const rb = Number.parseFloat(b.rating || '0') || 0;
      if (rb !== ra) return rb - ra;
      return (b.posterUrl ? 1 : 0) - (a.posterUrl ? 1 : 0);
    })
    .slice(0, limit);
}

export async function fetchMovieBoxHomeFeed(tab: string, page = 1): Promise<HomeFeedResponse> {
  const cacheKey = `home:v2:${tab}:${page}`;
  const cached = getCached<HomeFeedResponse>(cacheKey);
  if (cached) return cached;

  // Dedicated curated category tabs (best, kdrama, cdrama, thriller, crime)
  if (tab === 'best') {
    const [homeBase, topMovies, topSeries, thrillerItems, crimeItems] = await Promise.all([
      fetchMovieBoxHomeFeed('home', 1).catch(() => ({ tab: 'home', hero: [], sections: [] })),
      fetchCuratedSearchBucket('best-movies', [
        'The Dark Knight',
        'Inception',
        'Interstellar',
        'Parasite',
        'The Godfather',
        'Oppenheimer',
      ]),
      fetchCuratedSearchBucket('best-series', [
        'Breaking Bad',
        'Game of Thrones',
        'Stranger Things',
        'Chernobyl',
        'Peaky Blinders',
        'Dark',
      ]),
      fetchCuratedSearchBucket('best-thriller', [
        'Shutter Island',
        'Gone Girl',
        'Se7en',
        'Prisoners',
      ]),
      fetchCuratedSearchBucket('best-crime', [
        'True Detective',
        'Narcos',
        'Mindhunter',
        'Mirzapur',
      ]),
    ]);
    const bestTop10 = buildBestOfBestItems(
      homeBase.sections,
      [...topMovies, ...topSeries, ...thrillerItems],
      10
    );
    const curatedSections: HomeSection[] = [];
    if (bestTop10.length > 0) {
      curatedSections.push({
        id: 'best-of-the-best-top10',
        title: 'Best of the Best · Top 10',
        layout: 'ranked',
        items: bestTop10,
      });
    }
    if (topMovies.length > 0) {
      curatedSections.push({
        id: 'best-acclaimed-movies',
        title: 'Critically Acclaimed Movies',
        items: topMovies,
      });
    }
    if (topSeries.length > 0) {
      curatedSections.push({
        id: 'best-top-series',
        title: 'All-Time Top Rated Series',
        items: topSeries,
      });
    }
    if (thrillerItems.length > 0) {
      curatedSections.push({
        id: 'best-thrillers',
        title: 'Masterpiece Thrillers',
        items: thrillerItems,
      });
    }
    if (crimeItems.length > 0) {
      curatedSections.push({
        id: 'best-crime',
        title: 'Greatest Crime & Mystery Hits',
        items: crimeItems,
      });
    }
    const result: HomeFeedResponse = {
      tab,
      hero: makeHeroFromItems(bestTop10.length > 0 ? bestTop10 : topMovies, 'BEST OF THE BEST'),
      sections: curatedSections,
    };
    setCached(cacheKey, result, 10 * 60 * 1000);
    return result;
  }

  if (tab === 'kdrama') {
    const [topKdramas, romanceKdramas, thrillerKdramas, actionKdramas] = await Promise.all([
      fetchCuratedSearchBucket('kdrama-top', [
        'Squid Game',
        'All of Us Are Dead',
        'Vincenzo',
        'Queen of Tears',
        'Goblin',
      ]),
      fetchCuratedSearchBucket('kdrama-romance', [
        'Crash Landing on You',
        'Business Proposal',
        'King the Land',
        'Lovely Runner',
      ]),
      fetchCuratedSearchBucket('kdrama-thriller-crime', [
        'The Glory',
        'My Name',
        'Signal',
        'Flower of Evil',
        'Mouse',
      ]),
      fetchCuratedSearchBucket('kdrama-action', [
        'Weak Hero Class',
        'Moving',
        'Bloodhounds',
        'Kingdom',
      ]),
    ]);
    const kdSections: HomeSection[] = [];
    if (topKdramas.length > 0) {
      kdSections.push({
        id: 'kdrama-top10',
        title: 'Top Korean Dramas (K-Drama)',
        layout: 'ranked',
        items: topKdramas.slice(0, 10),
      });
    }
    if (romanceKdramas.length > 0) {
      kdSections.push({
        id: 'kdrama-romance',
        title: 'Romantic K-Dramas',
        items: romanceKdramas,
      });
    }
    if (thrillerKdramas.length > 0) {
      kdSections.push({
        id: 'kdrama-thriller-crime',
        title: 'Korean Thriller & Crime Hits',
        items: thrillerKdramas,
      });
    }
    if (actionKdramas.length > 0) {
      kdSections.push({
        id: 'kdrama-action',
        title: 'Action & Suspense K-Dramas',
        items: actionKdramas,
      });
    }
    const result: HomeFeedResponse = {
      tab,
      hero: makeHeroFromItems(topKdramas, 'K-DRAMA'),
      sections: kdSections,
    };
    setCached(cacheKey, result, 10 * 60 * 1000);
    return result;
  }

  if (tab === 'cdrama') {
    const [topCdramas, romanceCdramas, fantasyCdramas, thrillerCdramas] = await Promise.all([
      fetchCuratedSearchBucket('cdrama-top', [
        'Hidden Love',
        'When I Fly Towards You',
        'Falling Into Your Smile',
        'Lighter and Princess',
      ]),
      fetchCuratedSearchBucket('cdrama-romance', [
        'Amidst a Snowstorm of Love',
        'Love O2O',
        'Put Your Head on My Shoulder',
        'You Are My Glory',
      ]),
      fetchCuratedSearchBucket('cdrama-wuxia', [
        'Love Between Fairy and Devil',
        'The Untamed',
        'Till the End of the Moon',
        'Who Rules the World',
      ]),
      fetchCuratedSearchBucket('cdrama-thriller', [
        'Reset',
        'The Bad Kids',
        'Three-Body',
        'Chinese Drama',
      ]),
    ]);
    const cdSections: HomeSection[] = [];
    if (topCdramas.length > 0) {
      cdSections.push({
        id: 'cdrama-top10',
        title: 'Top Chinese Dramas (C-Drama)',
        layout: 'ranked',
        items: topCdramas.slice(0, 10),
      });
    }
    if (romanceCdramas.length > 0) {
      cdSections.push({
        id: 'cdrama-romance',
        title: 'Modern Romance C-Dramas',
        items: romanceCdramas,
      });
    }
    if (fantasyCdramas.length > 0) {
      cdSections.push({
        id: 'cdrama-wuxia',
        title: 'Historical, Fantasy & Wuxia C-Dramas',
        items: fantasyCdramas,
      });
    }
    if (thrillerCdramas.length > 0) {
      cdSections.push({
        id: 'cdrama-thriller',
        title: 'Mystery & Sci-Fi C-Dramas',
        items: thrillerCdramas,
      });
    }
    const result: HomeFeedResponse = {
      tab,
      hero: makeHeroFromItems(topCdramas, 'C-DRAMA'),
      sections: cdSections,
    };
    setCached(cacheKey, result, 10 * 60 * 1000);
    return result;
  }

  if (tab === 'thriller') {
    const [topThrillers, psychThrillers, actionThrillers, thrillerSeries] = await Promise.all([
      fetchCuratedSearchBucket('thriller-top', [
        'Shutter Island',
        'Gone Girl',
        'Prisoners',
        'Nightcrawler',
        'Zodiac',
      ]),
      fetchCuratedSearchBucket('thriller-psych', [
        'The Silence of the Lambs',
        'Black Swan',
        'Memento',
        'Parasite',
      ]),
      fetchCuratedSearchBucket('thriller-action', [
        'Sicario',
        'John Wick',
        'Nobody',
        'Extraction',
      ]),
      fetchCuratedSearchBucket('thriller-series', [
        'Severance',
        'Dark',
        'You',
        'Squid Game',
      ]),
    ]);
    const thSections: HomeSection[] = [];
    if (topThrillers.length > 0) {
      thSections.push({
        id: 'thriller-top10',
        title: 'Top 10 Thrillers',
        layout: 'ranked',
        items: topThrillers.slice(0, 10),
      });
    }
    if (psychThrillers.length > 0) {
      thSections.push({
        id: 'thriller-psych',
        title: 'Psychological & Mind-Bending Thrillers',
        items: psychThrillers,
      });
    }
    if (actionThrillers.length > 0) {
      thSections.push({
        id: 'thriller-action',
        title: 'High-Stakes Action Thrillers',
        items: actionThrillers,
      });
    }
    if (thrillerSeries.length > 0) {
      thSections.push({
        id: 'thriller-series',
        title: 'Binge-Worthy Thriller Series',
        items: thrillerSeries,
      });
    }
    const result: HomeFeedResponse = {
      tab,
      hero: makeHeroFromItems(topThrillers, 'THRILLER'),
      sections: thSections,
    };
    setCached(cacheKey, result, 10 * 60 * 1000);
    return result;
  }

  if (tab === 'crime') {
    const [topCrime, crimeSeries, heistMafia, indianCrime] = await Promise.all([
      fetchCuratedSearchBucket('crime-top', [
        'Breaking Bad',
        'Peaky Blinders',
        'The Godfather',
        'Goodfellas',
        'The Batman',
      ]),
      fetchCuratedSearchBucket('crime-detective', [
        'True Detective',
        'Mindhunter',
        'Narcos',
        'Ozark',
      ]),
      fetchCuratedSearchBucket('crime-heist', [
        'Money Heist',
        'The Wolf of Wall Street',
        'Heat',
        'Scarface',
      ]),
      fetchCuratedSearchBucket('crime-indian', [
        'Mirzapur',
        'Sacred Games',
        'Farzi',
        'Drishyam',
      ]),
    ]);
    const crSections: HomeSection[] = [];
    if (topCrime.length > 0) {
      crSections.push({
        id: 'crime-top10',
        title: 'Top 10 Crime & Mystery',
        layout: 'ranked',
        items: topCrime.slice(0, 10),
      });
    }
    if (crimeSeries.length > 0) {
      crSections.push({
        id: 'crime-detective',
        title: 'Detective & True Crime Series',
        items: crimeSeries,
      });
    }
    if (heistMafia.length > 0) {
      crSections.push({
        id: 'crime-heist',
        title: 'Heist & Gangster Classics',
        items: heistMafia,
      });
    }
    if (indianCrime.length > 0) {
      crSections.push({
        id: 'crime-indian',
        title: 'Crime Thrillers · India & Global',
        items: indianCrime,
      });
    }
    const result: HomeFeedResponse = {
      tab,
      hero: makeHeroFromItems(topCrime, 'CRIME'),
      sections: crSections,
    };
    setCached(cacheKey, result, 10 * 60 * 1000);
    return result;
  }

  let tabId = '1';
  if (tab === 'series') tabId = '5';
  else if (tab === 'anime') tabId = '8';
  else if (tab === 'movies') tabId = '2';
  else if (tab === 'shorttv') tabId = '7';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await movieBoxClient.request(
    'GET',
    `/wefeed-mobile-bff/tab-operating?page=${page}&tabId=${tabId}&version=`
  )) as any;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const groups: any[] = Array.isArray(data?.items)
    ? data.items
    : Array.isArray(data)
    ? data
    : [];

  const hero: HeroBanner[] = [];
  const sections: HomeSection[] = [];
  const seenHeroIds = new Set<string>();
  const seenSectionIds = new Set<string>();

  const uniqueSectionId = (rawId: string) => {
    let candidate = rawId || `sec-${sections.length}`;
    let counter = 1;
    while (seenSectionIds.has(candidate)) {
      candidate = `${rawId}-${counter++}`;
    }
    seenSectionIds.add(candidate);
    return candidate;
  };

  const dedupeItems = (list: CatalogItem[]) => {
    const seen = new Set<string>();
    return list.filter((item) => {
      const k = `${item.provider}:${item.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  for (const g of groups) {
    const gTitle = String(g.title || '').trim();
    const gType = String(g.type || '');

    // Skip promo banners / games / unrelated items
    if (
      gType === 'SINGLE_IMAGE' ||
      gType === 'SPORT_LIVE' ||
      gTitle.toLowerCase().includes('free premium') ||
      gTitle.toLowerCase().includes('watch on tv') ||
      gTitle.toLowerCase().includes('preschool') ||
      gTitle.toLowerCase().includes('numbers') ||
      gTitle.toLowerCase().includes('update now') ||
      gTitle.toLowerCase().includes('update required') ||
      gTitle.toLowerCase().includes('update app')
    ) {
      continue;
    }

    // Collect banners
    if (Array.isArray(g.banner?.banners)) {
      for (const b of g.banner.banners) {
        const subj = b.subject || {};
        const sid = String(b.subjectId || subj.subjectId || '');
        if (!sid || seenHeroIds.has(sid)) continue;
        seenHeroIds.add(sid);
        const stype = Number(subj.subjectType ?? 1);
        hero.push({
          id: sid,
          provider: 'moviebox',
          title: String(subj.title || b.content || 'Featured Title'),
          tag: 'TRENDING',
          backdropUrl: b.image?.url || subj.cover?.url || null,
          posterUrl: subj.cover?.url || b.image?.url || null,
          mediaType: stype === 2 ? 'series' : 'movie',
          year: extractYear(subj.releaseDate),
          rating: subj.imdbRatingValue ? String(subj.imdbRatingValue) : null,
          genre: typeof subj.genre === 'string' ? subj.genre : null,
        });
      }
    }

    // Collect ranking list multi-tab
    if (Array.isArray(g.rankingListData?.items)) {
      for (const tabGroup of g.rankingListData.items) {
        const subItems: CatalogItem[] = [];
        for (const s of tabGroup.subjects || []) {
          const item = subjectToCatalogItem(s);
          if (item) {
            subItems.push(item);
            if (
              (gTitle === 'Trending Movies' || gTitle === 'Trending TV Series') &&
              !seenHeroIds.has(item.id) &&
              hero.length < 6
            ) {
              seenHeroIds.add(item.id);
              hero.unshift({
                id: item.id,
                provider: 'moviebox',
                title: item.title,
                tag: 'TRENDING',
                backdropUrl: item.posterUrl,
                posterUrl: item.posterUrl,
                mediaType: item.mediaType,
                year: item.year,
                rating: item.rating,
                genre: item.genre,
              });
            }
          }
        }
        const uniqueSubItems = dedupeItems(subItems);
        if (uniqueSubItems.length > 0) {
          const secTitle = tabGroup.title ? `${gTitle} · ${tabGroup.title}` : gTitle;
          sections.push({
            id: uniqueSectionId(`${g.opId || gTitle}-${tabGroup.title || 'list'}`),
            title: secTitle,
            layout: /trending|top/i.test(secTitle) ? 'ranked' : undefined,
            items: uniqueSubItems,
          });
        }
      }
    }

    // Standard subjects list
    if (Array.isArray(g.subjects) && g.subjects.length > 0) {
      const items = dedupeItems(
        g.subjects
          .map(subjectToCatalogItem)
          .filter((x: CatalogItem | null): x is CatalogItem => x !== null)
      );
      if (items.length > 0) {
        sections.push({
          id: uniqueSectionId(String(g.opId || gTitle || sections.length)),
          title: gTitle || 'Featured',
          items,
        });
      }
    }

    // CustomData subjects
    if (Array.isArray(g.customData?.items) && g.customData.items.length > 0) {
      const items = dedupeItems(
        g.customData.items
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((c: any) => subjectToCatalogItem(c.subject || c))
          .filter((x: CatalogItem | null): x is CatalogItem => x !== null)
      );
      if (items.length > 0) {
        sections.push({
          id: uniqueSectionId(String(g.opId || gTitle || sections.length)),
          title: gTitle || 'Curated',
          items,
        });
      }
    }
  }

  // Enrich Home & Asian feeds with Best of the Best, Korean Drama, Chinese Drama, Thriller & Crime
  if ((tab === 'home' || tab === 'asian') && page === 1) {
    const [kdramaItems, cdramaItems, thrillerItems, crimeItems] = await Promise.all([
      fetchCuratedSearchBucket('home-kdrama', [
        'Squid Game',
        'Vincenzo',
        'Queen of Tears',
        'All of Us Are Dead',
      ]),
      fetchCuratedSearchBucket('home-cdrama', [
        'Hidden Love',
        'When I Fly Towards You',
        'Love Between Fairy and Devil',
      ]),
      fetchCuratedSearchBucket('home-thriller', [
        'Shutter Island',
        'Gone Girl',
        'Prisoners',
      ]),
      fetchCuratedSearchBucket('home-crime', [
        'Breaking Bad',
        'Peaky Blinders',
        'Mirzapur',
      ]),
    ]);

    if (tab === 'asian') {
      const asianKeywords = ['k-drama', 'c-drama', 'asian', 'korean', 'chinese', 'japanese', 'anime', 'thai', 'indian', 'bollywood', 'south'];
      const asianSections = sections.filter((sec) =>
        asianKeywords.some((kw) => sec.title.toLowerCase().includes(kw))
      );
      const bestAsian = buildBestOfBestItems(
        asianSections,
        [...kdramaItems, ...cdramaItems],
        10
      );
      const curatedAsian: HomeSection[] = [];
      if (bestAsian.length > 0) {
        curatedAsian.push({
          id: 'asian-best-ranked',
          title: 'Best of Asian Dramas · Top 10',
          layout: 'ranked',
          items: bestAsian,
        });
      }
      if (kdramaItems.length > 0) {
        curatedAsian.push({
          id: 'asian-korean-drama',
          title: 'Korean Drama (K-Drama)',
          items: kdramaItems,
        });
      }
      if (cdramaItems.length > 0) {
        curatedAsian.push({
          id: 'asian-chinese-drama',
          title: 'Chinese Drama (C-Drama)',
          items: cdramaItems,
        });
      }
      for (const sec of asianSections) {
        if (!curatedAsian.some((c) => c.id === sec.id)) {
          curatedAsian.push(sec);
        }
      }
      const asianHero = makeHeroFromItems(
        bestAsian.length > 0 ? bestAsian : kdramaItems,
        'ASIAN HITS'
      );
      const result: HomeFeedResponse = {
        tab,
        hero: asianHero.length > 0 ? asianHero : hero.slice(0, 5),
        sections: curatedAsian.length > 0 ? curatedAsian : sections,
      };
      setCached(cacheKey, result, 5 * 60 * 1000);
      return result;
    }

    // Home feed enrichment: keep first 2 trending rows, then inject Best of Best, K-Drama, C-Drama, Thriller, Crime
    const bestOfBest = buildBestOfBestItems(sections, [...thrillerItems, ...crimeItems], 10);
    const enrichedSections: HomeSection[] = [];
    const insertHead = sections.slice(0, 2);
    const insertTail = sections.slice(2);
    enrichedSections.push(...insertHead);

    if (bestOfBest.length > 0) {
      enrichedSections.push({
        id: uniqueSectionId('best-of-the-best'),
        title: 'Best of the Best · Top 10',
        layout: 'ranked',
        items: bestOfBest,
      });
    }
    if (kdramaItems.length > 0 && !sections.some((s) => /korean drama|k-drama/i.test(s.title))) {
      enrichedSections.push({
        id: uniqueSectionId('korean-drama'),
        title: 'Korean Drama (K-Drama)',
        items: kdramaItems,
      });
    }
    if (cdramaItems.length > 0 && !sections.some((s) => /chinese drama|c-drama/i.test(s.title))) {
      enrichedSections.push({
        id: uniqueSectionId('chinese-drama'),
        title: 'Chinese Drama (C-Drama)',
        items: cdramaItems,
      });
    }
    if (thrillerItems.length > 0 && !sections.some((s) => /\bthriller\b/i.test(s.title))) {
      enrichedSections.push({
        id: uniqueSectionId('thriller-picks'),
        title: 'Thriller & Suspense',
        items: thrillerItems,
      });
    }
    if (crimeItems.length > 0 && !sections.some((s) => /\bcrime\b/i.test(s.title))) {
      enrichedSections.push({
        id: uniqueSectionId('crime-picks'),
        title: 'Crime & Mystery',
        items: crimeItems,
      });
    }
    enrichedSections.push(...insertTail);

    const result: HomeFeedResponse = {
      tab,
      hero: hero.slice(0, 6),
      sections: enrichedSections,
    };
    setCached(cacheKey, result, 5 * 60 * 1000);
    return result;
  }

  const result: HomeFeedResponse = {
    tab,
    hero: hero.slice(0, 6),
    sections,
  };
  setCached(cacheKey, result, 5 * 60 * 1000);
  return result;
}

async function fetchCrunchyrollRssTitles(): Promise<string[]> {
  try {
    const res = await fetch('https://www.crunchyroll.com/rss/anime', {
      signal: AbortSignal.timeout(1800),
      headers: {
        'User-Agent': 'Netflex/2.7.0',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const out: string[] = [];
    const seen = new Set<string>();
    const matches = xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/gi);
    for (const m of matches) {
      const raw = String(m[1] || '').trim();
      const base = raw
        .replace(/\s*[-–—]\s*Episode\s*\d+[\s\S]*$/i, '')
        .replace(/\s*\([^)]*Dub[^)]*\)/gi, '')
        .trim();
      if (base.length < 3 || base.length > 52) continue;
      const key = base.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(base);
      if (out.length >= 6) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function fetchCrunchyrollHomeFeed(): Promise<HomeFeedResponse> {
  const cacheKey = 'crunchyroll:v1';
  const cached = getCached<HomeFeedResponse>(cacheKey);
  if (cached) return cached;

  const rssTitlesPromise = fetchCrunchyrollRssTitles();
  const animeFeedPromise = fetchMovieBoxHomeFeed('anime', 1).catch(
    (): HomeFeedResponse => ({ tab: 'anime', hero: [], sections: [] })
  );

  const flagshipQueries = [
    'Solo Leveling',
    'Jujutsu Kaisen',
    'Demon Slayer',
    'One Piece',
    'Attack on Titan',
    'Chainsaw Man',
    'Kaiju No. 8',
    'Dan Da Dan',
    'Spy x Family',
    'Blue Lock',
    'Frieren',
  ];

  const [rssTitles, animeFeed] = await Promise.all([rssTitlesPromise, animeFeedPromise]);
  const combinedQueries = Array.from(
    new Set([...rssTitles.slice(0, 4), ...flagshipQueries])
  ).slice(0, 12);

  const simulcastItems = await fetchCuratedSearchBucket(
    'crunchyroll-popular',
    combinedQueries,
    undefined,
    24
  ).catch(() => []);

  const sections: HomeSection[] = [];
  if (simulcastItems.length > 0) {
    sections.push({
      id: 'crunchyroll-top10',
      title: 'Top 10 on Crunchyroll',
      layout: 'ranked',
      items: simulcastItems.slice(0, 10),
    });
    sections.push({
      id: 'crunchyroll-simulcasts',
      title: 'Crunchyroll Simulcasts & Hits',
      items: simulcastItems,
    });
  }

  for (const sec of animeFeed.sections || []) {
    sections.push(sec);
  }

  const heroSource =
    simulcastItems.length > 0
      ? makeHeroFromItems(simulcastItems, 'CRUNCHYROLL')
      : (animeFeed.hero || []).map((h) => ({ ...h, tag: 'CRUNCHYROLL' }));

  const result: HomeFeedResponse = {
    tab: 'crunchyroll',
    hero: heroSource.slice(0, 6),
    sections,
  };
  if (sections.length > 0) {
    setCached(cacheKey, result, 10 * 60 * 1000);
  }
  return result;
}

function stripSearchNoiseTokens(q: string): string {
  return q
    .replace(/\b(part\s*(?:one|two|three|iv|iii|ii|i|\d+)|chapter\s*\d+|season\s*\d+|vol(?:ume)?\s*\d+)\b/gi, ' ')
    .replace(/\b(full\s*movie|movie|hindi|english|dubbed|subbed|cam|hd|4k|1080p|720p|(?:19|20)\d{2})\b/gi, ' ')
    .replace(/[:\-–—()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitleForScore(s: string): string {
  return s
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractSubjectsFromSearchV2(data: any): Array<{ subject: any; hasRes: boolean }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collected: Array<{ subject: any; hasRes: boolean }> = [];
  const pushSubject = (s: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const obj = s as any;
    if (!obj || typeof obj !== 'object') return;
    const stype = Number(obj.subjectType ?? obj.stype ?? 1);
    // Keep Movies (1), Series (2), Short Dramas (7); skip non-catalog YouTube/Podcast/Sports/Edu clips (5, 6, 9)
    if (stype === 5 || stype === 6 || stype === 9) return;
    collected.push({ subject: obj, hasRes: obj.hasResource !== false });
  };

  if (Array.isArray(data?.results)) {
    for (const grp of data.results) {
      if (!grp || typeof grp !== 'object') continue;
      const gTitle = String(grp.title || '').toLowerCase();
      if (
        gTitle.includes('music') ||
        gTitle.includes('sport') ||
        gTitle.includes('education') ||
        gTitle.includes('fightzone')
      ) {
        continue;
      }
      if (Array.isArray(grp.subjects)) {
        for (const s of grp.subjects) pushSubject(s);
      }
      if (Array.isArray(grp.groups)) {
        for (const subGrp of grp.groups) {
          if (Array.isArray(subGrp?.subjects)) {
            for (const s of subGrp.subjects) pushSubject(s);
          }
        }
      }
    }
  }
  if (Array.isArray(data?.list)) {
    for (const s of data.list) pushSubject(s);
  }
  if (Array.isArray(data?.subjects)) {
    for (const s of data.subjects) pushSubject(s);
  }
  return collected;
}

export async function searchMovieBox(query: string, page = 1): Promise<CatalogItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const cacheKey = `search:v2:${trimmed.toLowerCase()}:${page}`;
  const cached = getCached<CatalogItem[]>(cacheKey);
  if (cached) return cached;

  const coreQuery = stripSearchNoiseTokens(trimmed);
  const hasCoreVariant =
    page === 1 &&
    coreQuery.length >= 2 &&
    coreQuery.toLowerCase() !== trimmed.toLowerCase();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const runSearchReq = (keyword: string, extra: Record<string, unknown> = {}) =>
    movieBoxClient.request('POST', '/wefeed-mobile-bff/subject-api/search/v2', {
      keyword,
      page,
      perPage: 20,
      subjectType: 0,
      ...extra,
    });

  const requests: Promise<unknown>[] = [
    runSearchReq(trimmed),
  ];
  if (page === 1) {
    requests.push(runSearchReq(trimmed, { tabId: 'MovieTV' }));
    if (hasCoreVariant) {
      requests.push(runSearchReq(coreQuery, { tabId: 'MovieTV' }));
    }
  }

  const settled = await Promise.allSettled(requests);
  const byId = new Map<string, { item: CatalogItem; hasRes: boolean; firstSeenIdx: number }>();
  let orderIdx = 0;

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    const rawEntries = extractSubjectsFromSearchV2(res.value);
    for (const { subject, hasRes } of rawEntries) {
      const item = subjectToCatalogItem(subject);
      if (!item) continue;
      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, { item, hasRes, firstSeenIdx: orderIdx++ });
      } else if (hasRes && !existing.hasRes) {
        existing.hasRes = true;
      }
    }
  }

  const normFull = normalizeTitleForScore(trimmed);
  const normCore = normalizeTitleForScore(coreQuery || trimmed);
  const queryTokens = normFull.split(' ').filter((w) => w.length >= 2);
  const coreTokens = normCore.split(' ').filter((w) => w.length >= 2);

  const scoreEntry = (entry: { item: CatalogItem; hasRes: boolean; firstSeenIdx: number }) => {
    const titleNorm = normalizeTitleForScore(entry.item.title);
    let score = 0;
    if (titleNorm === normFull) score += 200;
    else if (titleNorm === normCore) score += 160;
    else if (titleNorm.startsWith(normFull)) score += 130;
    else if (titleNorm.includes(normFull)) score += 110;
    else if (normCore.length >= 3 && titleNorm.includes(normCore)) score += 90;

    if (coreTokens.length > 0) {
      const matchedCore = coreTokens.filter((t) => titleNorm.includes(t)).length;
      score += (matchedCore / coreTokens.length) * 60;
    }
    if (queryTokens.length > 0) {
      const matchedAll = queryTokens.filter((t) => titleNorm.includes(t)).length;
      score += (matchedAll / queryTokens.length) * 35;
    }
    if (entry.hasRes) score += 25;
    if (entry.item.posterUrl) score += 4;
    // Slight preference to preserve natural order for close ties
    score -= entry.firstSeenIdx * 0.2;
    return score;
  };

  const ranked = Array.from(byId.values())
    .sort((a, b) => scoreEntry(b) - scoreEntry(a))
    .map((e) => e.item);

  if (ranked.length > 0) {
    setCached(cacheKey, ranked, 3 * 60 * 1000);
  }
  return ranked;
}

export async function fetchMovieBoxDetails(subjectId: string): Promise<MediaDetails> {
  const cacheKey = `details:${subjectId}`;
  const cached = getCached<MediaDetails>(cacheKey);
  if (cached) return cached;

  const existing = inFlightDetails.get(subjectId);
  if (existing) return existing;

  const task = fetchMovieBoxDetailsInternal(subjectId).finally(() => {
    inFlightDetails.delete(subjectId);
  });
  inFlightDetails.set(subjectId, task);
  return task;
}

async function fetchMovieBoxDetailsInternal(subjectId: string): Promise<MediaDetails> {
  const cacheKey = `details:${subjectId}`;
  const cached = getCached<MediaDetails>(cacheKey);
  if (cached) return cached;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cachedRawSubject = getCached<any>(`raw-subject:${subjectId}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cachedSeasonRaw = getCached<any>(`raw-season:${subjectId}`);

  const rawPromise = cachedRawSubject
    ? Promise.resolve(cachedRawSubject)
    : movieBoxClient
        .request(
          'GET',
          `/wefeed-mobile-bff/subject-api/get?subjectId=${encodeURIComponent(subjectId)}`
        )
        .then((val) => {
          if (val) setCached(`raw-subject:${subjectId}`, val, 10 * 60 * 1000);
          return val;
        });

  const seasonPromise = cachedSeasonRaw
    ? Promise.resolve(cachedSeasonRaw)
    : movieBoxClient
        .request(
          'GET',
          `/wefeed-mobile-bff/subject-api/season-info?subjectId=${encodeURIComponent(subjectId)}`
        )
        .then((val) => {
          if (val) setCached(`raw-season:${subjectId}`, val, 10 * 60 * 1000);
          return val;
        })
        .catch(() => null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (await rawPromise) as any;

  const subject = raw?.subject || raw || {};
  const stype = Number(subject.subjectType ?? subject.stype ?? 1);
  const mediaType: MediaType =
    stype === 2 || stype === 7 || Number(subject.seNum) > 0 ? 'series' : 'movie';

  const seasons: SeasonInfo[] = [];
  if (mediaType === 'series') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const seasonData = (await seasonPromise) as any;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const seasonArr: any[] = Array.isArray(seasonData?.seasons)
        ? seasonData.seasons
        : Array.isArray(seasonData)
        ? seasonData
        : [];
      for (const se of seasonArr) {
        const seNum = Number(se.se ?? 1);
        const maxEp = Number(se.maxEp ?? 0);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const epNums: number[] = Array.isArray(se.episodeNumbers)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          ? se.episodeNumbers.map((n: any) => Number(n))
          : maxEp > 0
          ? Array.from({ length: maxEp }, (_, idx) => idx + 1)
          : [1];
        seasons.push({
          number: seNum,
          episodes: epNums.map((num) => ({
            season: seNum,
            number: num,
            title: `Episode ${num}`,
          })),
        });
      }
    } catch {
      // fallback single season
    }
    if (seasons.length === 0) {
      seasons.push({
        number: 1,
        episodes: [{ season: 1, number: 1, title: 'Episode 1' }],
      });
    }
  }

  const dubs: AudioDubOption[] = Array.isArray(subject.dubs)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? subject.dubs.map((d: any) => ({
        subjectId: String(d.subjectId || subjectId),
        language: String(d.lanCode || ''),
        label: String(d.lanName || 'Audio'),
      }))
    : [];

  const cast: CastMember[] = [];
  const seenCastKeys = new Set<string>();
  const staff: string[] = [];
  if (Array.isArray(subject.staffList)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const st of subject.staffList as any[]) {
      const name = String(st?.name || '').trim();
      if (!name) continue;
      const key = String(st?.staffId || '').trim() || name.toLowerCase();
      const avatarUrl =
        typeof st?.avatarUrl === 'string' && st.avatarUrl.trim()
          ? st.avatarUrl.trim()
          : typeof st?.avatar === 'string' && st.avatar.trim()
          ? st.avatar.trim()
          : null;
      const character =
        typeof st?.character === 'string' && st.character.trim()
          ? st.character.trim()
          : undefined;
      const role =
        typeof st?.role === 'string' && st.role.trim()
          ? st.role.trim()
          : undefined;
      if (seenCastKeys.has(key)) {
        const existing = cast.find(
          (c) => (c.id || c.name.toLowerCase()) === key
        );
        if (existing) {
          if (!existing.avatarUrl && avatarUrl) existing.avatarUrl = avatarUrl;
          if (!existing.character && character) existing.character = character;
        }
        continue;
      }
      seenCastKeys.add(key);
      cast.push({
        id: String(st?.staffId || '') || undefined,
        name,
        character: character || role,
        avatarUrl,
        role,
      });
      if (staff.length < 8) staff.push(name);
      if (cast.length >= 16) break;
    }
  }

  let genres: string[] = [];
  if (Array.isArray(subject.genre)) {
    genres = subject.genre.map(String);
  } else if (typeof subject.genre === 'string') {
    genres = subject.genre
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);
  }

  const resolvedId = String(subject.subjectId || subjectId);
  const resolvedTitle = String(subject.title || 'Unknown Title');

  const related: CatalogItem[] = [];
  const seenRel = new Set<string>([resolvedId]);
  const cachedFeeds: HomeFeedResponse[] = [];
  for (const [k, entry] of apiCache.entries()) {
    if (k.startsWith('home:') && entry.expiresAt > Date.now() && entry.value) {
      cachedFeeds.push(entry.value as HomeFeedResponse);
    }
  }
  const genreTokens = genres.map((g) => g.toLowerCase());
  const poolItems: Array<{ item: CatalogItem; score: number }> = [];
  for (const feed of cachedFeeds) {
    for (const sec of feed.sections || []) {
      for (const it of sec.items || []) {
        if (!it?.id || seenRel.has(it.id)) continue;
        seenRel.add(it.id);
        let score = it.mediaType === mediaType ? 2 : 0;
        const gLower = (it.genre || '').toLowerCase();
        for (const gt of genreTokens) {
          if (gt && gLower.includes(gt)) score += 3;
        }
        poolItems.push({ item: it, score });
      }
    }
  }
  poolItems.sort((a, b) => b.score - a.score);
  for (const entry of poolItems) {
    related.push(entry.item);
    if (related.length >= 18) break;
  }

  const durationSec = Number(subject.durationSeconds ?? subject.duration ?? 0);
  const duration =
    durationSec > 60
      ? `${Math.round(durationSec / 60)}m`
      : typeof subject.duration === 'string' && subject.duration !== '0'
      ? subject.duration
      : null;

  const stills = Array.isArray(subject.stills) ? subject.stills : [];
  const backdropUrl = stills[0]?.url || subject.cover?.url || null;

  const cachedThumbs = mediaType === 'series' ? getCachedSeriesEpisodeThumbs(resolvedTitle) : null;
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
    id: resolvedId,
    provider: 'moviebox',
    title: resolvedTitle,
    mediaType,
    year: extractYear(subject.releaseDate ?? subject.year),
    description: subject.description || subject.intro || null,
    imdbRating:
      subject.imdbRatingValue != null ? String(subject.imdbRatingValue) : null,
    director: subject.director || null,
    stars: subject.stars || (staff.length > 0 ? staff.join(', ') : null),
    posterUrl: subject.cover?.url || subject.coverUrl || null,
    backdropUrl,
    duration,
    genres,
    country: subject.countryName || null,
    seasons,
    dubs,
    cast,
    related,
  };
  setCached(cacheKey, details, 10 * 60 * 1000);
  return details;
}

export async function fetchMovieBoxStreams(
  subjectId: string,
  season = 0,
  episode = 0
): Promise<{ releases: StreamRelease[]; subtitles: SubtitleTrack[] }> {
  const streamsCacheKey = `streams:${subjectId}:${season}:${episode}`;
  const cachedStreams = getCached<{ releases: StreamRelease[]; subtitles: SubtitleTrack[] }>(streamsCacheKey);
  if (cachedStreams) return cachedStreams;

  const existing = inFlightStreams.get(streamsCacheKey);
  if (existing) return existing;

  const task = fetchMovieBoxStreamsInternal(subjectId, season, episode, streamsCacheKey).finally(() => {
    inFlightStreams.delete(streamsCacheKey);
  });
  inFlightStreams.set(streamsCacheKey, task);
  return task;
}

async function fetchMovieBoxStreamsInternal(
  subjectId: string,
  season: number,
  episode: number,
  streamsCacheKey: string
): Promise<{ releases: StreamRelease[]; subtitles: SubtitleTrack[] }> {

  const qs =
    season === 0 && episode === 0
      ? `subjectId=${encodeURIComponent(subjectId)}`
      : `subjectId=${encodeURIComponent(subjectId)}&se=${season}&ep=${episode}`;

  const playV1Path = `/wefeed-mobile-bff/subject-api/play-info?${qs}`;
  const playV2Path = `/wefeed-mobile-bff/subject-api/play-info/v2?${qs}`;
  const resPath = `/wefeed-mobile-bff/subject-api/resource?${qs}&page=1&perPage=20`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cachedRawSubject = getCached<any>(`raw-subject:${subjectId}`);

  const [playV1Res, playV2Res, resRes, detailsRes] = await Promise.allSettled([
    movieBoxClient.request('GET', playV1Path),
    movieBoxClient.request('GET', playV2Path),
    movieBoxClient.request('GET', resPath),
    cachedRawSubject
      ? Promise.resolve(cachedRawSubject)
      : movieBoxClient
          .request(
            'GET',
            `/wefeed-mobile-bff/subject-api/get?subjectId=${encodeURIComponent(subjectId)}`
          )
          .then((val) => {
            if (val) setCached(`raw-subject:${subjectId}`, val, 10 * 60 * 1000);
            return val;
          }),
  ]);

  const fullReleases: StreamRelease[] = [];
  const previewReleases: StreamRelease[] = [];
  const subtitles: SubtitleTrack[] = [];
  const seenUrls = new Set<string>();
  const seenMp4Res = new Set<string>();
  const seenSubUrls = new Set<string>();
  const ua = movieBoxClient.getUserAgent();

  const captionResourceIds: string[] = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collectResourceItems = (items: any[]) => {
    for (const item of items) {
      const itemSe = Number(item.se ?? 0);
      const itemEp = Number(item.ep ?? 0);
      if ((season !== 0 || episode !== 0) && (itemSe !== season || itemEp !== episode)) {
        continue;
      }

      if (Array.isArray(item.extCaptions)) {
        for (const cap of item.extCaptions) {
          if (cap.url && !seenSubUrls.has(cap.url)) {
            seenSubUrls.add(cap.url);
            subtitles.push({
              name: cap.lanName || cap.lan || 'Subtitles',
              url: cap.url,
            });
          }
        }
      }

      const link = String(item.resourceLink || item.url || '');
      if (link && link.startsWith('http') && !isDeprecationNoticeUrl(link)) {
        const baseUrl = link.split('?')[0];
        if (!seenUrls.has(baseUrl)) {
          seenUrls.add(baseUrl);
          const resNum = item.resolution ? `${item.resolution}p` : 'HD';
          seenMp4Res.add(resNum);
          const format: 'mp4' | 'hls' | 'dash' = link.includes('.m3u8')
            ? 'hls'
            : link.includes('.mpd')
            ? 'dash'
            : 'mp4';
          fullReleases.push({
            id: String(item.resourceId || item.id || `res-${fullReleases.length}`),
            filename: String(item.title || item.fileName || `Stream ${resNum}`),
            quality: resNum,
            codec: item.codecName || null,
            sizeBytes: item.size ? Number(item.size) : null,
            season: season > 0 ? season : null,
            episode: episode > 0 ? episode : null,
            mirrors: [
              {
                label: `${resNum} Direct ${format.toUpperCase()}`,
                url: link,
                headers: { 'User-Agent': ua },
                format,
              },
            ],
          });
        }
      }

      if (item.resourceId) {
        captionResourceIds.push(String(item.resourceId));
      }
    }
  };

  // 1. Direct MP4 resources (best for full-length movie & episode playback!)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resVal = resRes.status === 'fulfilled' ? (resRes.value as any) : null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resList: any[] = Array.isArray(resVal?.list) ? resVal.list : [];
  collectResourceItems(resList);

  // Paginate page 2-3 in parallel ONLY when no direct MP4 streams were found yet for the requested target
  if (fullReleases.length === 0 && resVal?.pager?.hasMore) {
    const extraPages = await Promise.allSettled(
      [2, 3].map((page) =>
        movieBoxClient.request(
          'GET',
          `/wefeed-mobile-bff/subject-api/resource?${qs}&page=${page}&perPage=20`
        )
      )
    );
    for (const epRes of extraPages) {
      if (epRes.status === 'fulfilled') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pageItems = Array.isArray((epRes.value as any)?.list) ? (epRes.value as any).list : [];
        if (pageItems.length > 0) {
          collectResourceItems(pageItems);
        }
      }
    }
  }

  // Fetch external captions in parallel (single resourceId + 900ms cap) so subtitles never stall stream startup
  if (subtitles.length === 0 && captionResourceIds.length > 0) {
    try {
      const capResult = await Promise.race([
        movieBoxClient.request(
          'GET',
          `/wefeed-mobile-bff/subject-api/get-ext-captions?subjectId=${encodeURIComponent(subjectId)}&resourceId=${encodeURIComponent(captionResourceIds[0])}`
        ),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 220)),
      ]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const caps = Array.isArray((capResult as any)?.extCaptions) ? (capResult as any).extCaptions : [];
      for (const cap of caps) {
        if (cap.url && !seenSubUrls.has(cap.url)) {
          seenSubUrls.add(cap.url);
          subtitles.push({
            name: cap.lanName || cap.lan || 'Subtitles',
            url: cap.url,
          });
        }
      }
    } catch {
      // optional subtitles
    }
  }

  // 2. ResourceDetectors from details (includes full resolutionList + direct downloadUrl MP4!)
  if (detailsRes.status === 'fulfilled') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const det = detailsRes.value as any;
    const detectors = Array.isArray(det?.resourceDetectors) ? det.resourceDetectors : [];
    for (const detector of detectors) {
      if (Array.isArray(detector.resolutionList) && detector.resolutionList.length > 0) {
        collectResourceItems(detector.resolutionList);
      }
      const dUrl = String(detector.downloadUrl || '');
      if (dUrl.startsWith('http') && !isDeprecationNoticeUrl(dUrl) && season === 0 && episode === 0) {
        const baseUrl = dUrl.split('?')[0];
        if (!seenUrls.has(baseUrl)) {
          seenUrls.add(baseUrl);
          fullReleases.push({
            id: String(detector.resourceId || `det-${fullReleases.length}`),
            filename: `${det.title || 'Movie'} ${detector.codecName || 'MP4'}`,
            quality: '480p',
            codec: detector.codecName || null,
            sizeBytes: detector.firstSize ? Number(detector.firstSize) : null,
            season: null,
            episode: null,
            mirrors: [
              {
                label: 'Direct MP4',
                url: dUrl,
                headers: { 'User-Agent': ua },
                format: 'mp4',
              },
            ],
          });
        }
      }
    }
  }

  // 3. Play-info v1 & v2 streams (v1 frequently has extra MP4 resolutions like 1080p omitted by v2!)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collectPlayData = (playData: any) => {
    const streams = Array.isArray(playData?.streams) ? playData.streams : [];
    for (const s of streams) {
      const signCookie = String(s.signCookie || '');
      const rawUrl = String(s.url || '');
      const resolvedFromPolicy = resolveDashManifestFromPolicy(signCookie);
      const isRawValid = rawUrl.startsWith('http') && !isDeprecationNoticeUrl(rawUrl);
      // Prefer rawUrl when it is direct MP4/HLS, or valid DASH index_web.mpd; fall back to policy manifest
      const resolved =
        isRawValid && !rawUrl.toLowerCase().includes('/preview/')
          ? rawUrl
          : resolvedFromPolicy || (isRawValid ? rawUrl : null);

      if (!resolved) continue;
      const baseUrl = resolved.split('?')[0];
      const isPreviewClip =
        resolved.toLowerCase().includes('/preview/') ||
        rawUrl.toLowerCase().includes('/preview/');

      const format: 'mp4' | 'hls' | 'dash' = resolved.includes('.m3u8')
        ? 'hls'
        : resolved.includes('.mpd') || String(s.format || '').toUpperCase() === 'DASH'
        ? 'dash'
        : 'mp4';

      const resStr = String(s.resolutions || playData?.displayResolutions || '720');
      const resNums = Array.from(
        new Set(
          resStr
            .split(',')
            .map((x: string) => parseInt(x.trim(), 10))
            .filter((n: number) => !Number.isNaN(n) && n > 0)
        )
      ).sort((a, b) => b - a);
      const targetResolutions = resNums.length > 0 ? resNums : [720];

      const headers: Record<string, string> = format === 'mp4' && !signCookie
        ? { 'User-Agent': ua }
        : {
            Referer: STREAM_REFERER,
            'User-Agent': ua,
          };
      if (signCookie) {
        headers['Cookie'] = signCookie.replace(/;+$/, '');
      }

      // If single MP4/HLS stream, dedup by baseUrl; if DASH explicitly points to a fixed-res path (e.g. /low/480p/), emit ONLY that real resolution
      const pathResMatch = resolved.toLowerCase().match(/\/(?:low\/)?(240|360|480|720|1080|1440|2160)p\//);
      const explicitPathRes = pathResMatch ? parseInt(pathResMatch[1], 10) : null;
      const resToEmit =
        format === 'dash'
          ? explicitPathRes
            ? [explicitPathRes]
            : targetResolutions
          : [targetResolutions[0]];
      for (const resValNum of resToEmit) {
        const dedupKey = format === 'dash' ? `${baseUrl}#${resValNum}` : baseUrl;
        if (seenUrls.has(dedupKey)) continue;
        seenUrls.add(dedupKey);
        if (format === 'mp4') {
          seenMp4Res.add(`${resValNum}p`);
        }

        const entry: StreamRelease = {
          id: String(
            format === 'dash'
              ? `${s.id || 'stream'}-${resValNum}`
              : s.id || `stream-${fullReleases.length + previewReleases.length}`
          ),
          filename: String(playData?.title || `Stream ${resValNum}p`),
          quality: isPreviewClip ? `${resValNum}p (15m Preview)` : `${resValNum}p`,
          codec: s.codecName || null,
          sizeBytes: s.size ? Number(s.size) : null,
          season: season > 0 ? season : null,
          episode: episode > 0 ? episode : null,
          mirrors: [
            {
              label: isPreviewClip
                ? `${resValNum}p 15m Preview`
                : `${resValNum}p ${format.toUpperCase()}`,
              url: resolved,
              headers,
              format,
            },
          ],
        };

        if (isPreviewClip) {
          previewReleases.push(entry);
        } else {
          fullReleases.push(entry);
        }
      }
    }
  };

  if (playV1Res.status === 'fulfilled') collectPlayData(playV1Res.value);
  if (playV2Res.status === 'fulfilled') collectPlayData(playV2Res.value);

  // Never serve a 15-minute /preview/ stream when full-length movie/episode streams are available
  const releases = fullReleases.length > 0 ? fullReleases : previewReleases;

  // Sort direct MP4/HLS before DASH, highest resolution first (never let 360p H264 beat 1080p!), then codec compatibility at equal resolution
  const formatRank = (fmt?: string) => (fmt === 'mp4' ? 0 : fmt === 'hls' ? 1 : 2);
  const codecRank = (codec?: string | null) => {
    const c = (codec || '').toLowerCase();
    if (c.includes('264') || c.includes('avc')) return 0;
    if (!c) return 1;
    if (c.includes('265') || c.includes('hevc') || c.includes('hev')) return 2;
    return 1;
  };

  releases.sort((a, b) => {
    const fmtDiff = formatRank(a.mirrors[0]?.format) - formatRank(b.mirrors[0]?.format);
    if (fmtDiff !== 0) return fmtDiff;
    const aRes = parseInt(a.quality, 10) || 0;
    const bRes = parseInt(b.quality, 10) || 0;
    if (bRes !== aRes) return bRes - aRes;
    return codecRank(a.codec) - codecRank(b.codec);
  });

  const dedupedReleases: StreamRelease[] = [];
  const seenQualityFmt = new Set<string>();
  const seenReleaseIds = new Set<string>();
  for (let i = 0; i < releases.length; i++) {
    const rel = releases[i];
    const fmt = rel.mirrors[0]?.format || 'mp4';
    const qNorm = (rel.quality || 'auto').toLowerCase().trim();
    const dedupeKey = `${qNorm}|${fmt}`;
    if (seenQualityFmt.has(dedupeKey)) continue;
    seenQualityFmt.add(dedupeKey);
    if (seenReleaseIds.has(rel.id)) {
      rel.id = `${rel.id}-m${i}`;
    }
    seenReleaseIds.add(rel.id);
    dedupedReleases.push(rel);
  }

  const result = { releases: dedupedReleases, subtitles };
  if (dedupedReleases.length > 0) {
    setCached(streamsCacheKey, result, 5 * 60 * 1000);
  }
  return result;
}
