import type { TvChannel } from '../src/types.ts';

export const VERIFIED_LIVE_CHANNELS: TvChannel[] = [
  {
    id: 'MoviesAction.pluto',
    name: '00s Replay Movies',
    logo: 'https://images.pluto.tv/channels/62ba60f059624e000781c436/colorLogoPNG.png',
    group: 'Movies',
    streamUrl: 'https://jmp2.uk/plu-62ba60f059624e000781c436.m3u8',
  },
  {
    id: '24HourFreeMovies.us',
    name: '24 Hour Free Movies',
    logo: 'https://i.imgur.com/iSVnzR1.png',
    group: 'Movies',
    streamUrl: 'https://d1j2u714xk898n.cloudfront.net/scheduler/scheduleMaster/145.m3u8',
  },
  {
    id: '50CentAction.us',
    name: '50 Cent Action',
    logo: 'https://provider-static.plex.tv/epg/cms/production/bcfb9977-809f-49ae-acc7-430f2c6ffb26/50CentAction_Logo_1500x1000_DarkBG_-_Chris_Connors.png',
    group: 'Movies',
    streamUrl: 'https://jmp2.uk/plu-68487fb3f212bedacf5a53e3.m3u8',
  },
  {
    id: '70sCinema.us',
    name: '70s Cinema',
    logo: 'https://i.imgur.com/mgXeEE4.png',
    group: 'Movies',
    streamUrl: 'https://jmp2.uk/plu-5f4d878d3d19b30007d2e782.m3u8',
  },
  {
    id: '80sRewind.us',
    name: '80s Rewind',
    logo: 'https://i.imgur.com/nkEeYfI.png',
    group: 'Movies',
    streamUrl: 'https://jmp2.uk/plu-5ca525b650be2571e3943c63.m3u8',
  },
  {
    id: '90sThrowback.us',
    name: '90s Throwback',
    logo: 'https://i.imgur.com/KoGko6M.png',
    group: 'Movies',
    streamUrl: 'https://jmp2.uk/plu-5f4d86f519358a00072b978e.m3u8',
  },
  {
    id: '30AMovies.us',
    name: '30A Classic Movies',
    logo: '',
    group: 'Movies',
    streamUrl: 'https://30a-tv.com/feeds/pzaz/30atvmovies.m3u8',
  },
  {
    id: '9XM.in',
    name: '9XM Bollywood Music',
    logo: 'https://i.imgur.com/YtL6uK8.png',
    group: 'Hindi & Music',
    streamUrl: 'https://wiselp.wiseplayout.com/9XM/master.m3u8',
  },
  {
    id: '9XJalwa.in',
    name: '9X Jalwa Evergreen',
    logo: 'https://i.imgur.com/F8Z2K2M.png',
    group: 'Hindi & Music',
    streamUrl: 'https://wiselp.wiseplayout.com/9X_Jalwa/master.m3u8',
  },
  {
    id: '7XPunjabi.in',
    name: '7X Punjabi Hits',
    logo: '',
    group: 'Hindi & Music',
    streamUrl: 'https://7xshreeshyam.akamaized.net/7XPunjabi/index.m3u8',
  },
  {
    id: 'RedBullTV.global',
    name: 'Red Bull TV',
    logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3e/Red_Bull_TV_logo.svg/512px-Red_Bull_TV_logo.svg.png',
    group: 'Sports & Action',
    streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
  },
  {
    id: 'DWEnglish.de',
    name: 'DW English News',
    logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/Deutsche_Welle_symbol_2012.svg/512px-Deutsche_Welle_symbol_2012.svg.png',
    group: 'News',
    streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
  },
  {
    id: 'France24.fr',
    name: 'France 24 English',
    logo: 'https://upload.wikimedia.org/wikipedia/en/thumb/6/65/FRANCE_24_logo.svg/512px-FRANCE_24_logo.svg.png',
    group: 'News',
    streamUrl: 'https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8',
  },
  {
    id: 'ABCNews.us',
    name: 'ABC News Live',
    logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/2a/ABC_News_logo_2021.svg/512px-ABC_News_logo_2021.svg.png',
    group: 'News',
    streamUrl: 'https://abc-news-dmd-streams-1.akamaized.net/out/v1/701126012d044971b3fa89406a440133/index.m3u8',
  },
];

export const DEFAULT_TV_PLAYLISTS = [
  {
    name: 'India (Geo-Locked Channels)',
    url: 'builtin://in-geo-locked',
  },
  {
    name: 'India IPTV',
    url: 'https://iptv-org.github.io/iptv/countries/in.m3u',
  },
];

function extractAttr(line: string, attr: string): string {
  const regex = new RegExp(`${attr}=(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = line.match(regex);
  return (match?.[1] ?? match?.[2] ?? '').trim();
}

function findExtinfTitleComma(line: string): number {
  let inQuote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === ',') {
      return i;
    }
  }
  return line.indexOf(',');
}

export function parseM3uPlaylist(content: string): TvChannel[] {
  const lines = content.split(/\r?\n/);
  const channels: TvChannel[] = [];
  const seenUrls = new Set<string>();
  let currentMeta: {
    id: string;
    name: string;
    logo: string;
    group: string;
    referer?: string;
    userAgent?: string;
  } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^\uFEFF/, '');
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const commaIdx = findExtinfTitleComma(line);
      const metaPart = commaIdx !== -1 ? line.slice(0, commaIdx) : line;
      const name = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : 'Live Channel';
      const id = extractAttr(metaPart, 'tvg-id') || `ch-${channels.length + 1}`;
      const logo = extractAttr(metaPart, 'tvg-logo');
      const group = extractAttr(metaPart, 'group-title') || 'General';
      const referer = extractAttr(metaPart, 'http-referrer') || extractAttr(metaPart, 'http-referer');
      const userAgent = extractAttr(metaPart, 'http-user-agent');
      currentMeta = {
        id,
        name: name || 'Live Channel',
        logo,
        group,
        ...(referer ? { referer } : {}),
        ...(userAgent ? { userAgent } : {}),
      };
    } else if (line.startsWith('#EXTVLCOPT:') && currentMeta) {
      const opt = line.slice('#EXTVLCOPT:'.length).trim();
      const eq = opt.indexOf('=');
      if (eq > 0) {
        const key = opt.slice(0, eq).trim().toLowerCase();
        const val = opt.slice(eq + 1).trim();
        if (key === 'http-referrer' || key === 'http-referer') {
          currentMeta.referer = val;
        } else if (key === 'http-user-agent') {
          currentMeta.userAgent = val;
        }
      }
    } else if (!line.startsWith('#') && currentMeta) {
      if ((line.startsWith('http://') || line.startsWith('https://')) && !seenUrls.has(line)) {
        const lowerName = currentMeta.name.toLowerCase();
        // Skip clearly flagged dead / geo-restricted / offline feeds so playable streams surface first
        if (
          !lowerName.includes('[geo-blocked]') &&
          !lowerName.includes('[not 24/7]')
        ) {
          seenUrls.add(line);
          channels.push({
            ...currentMeta,
            streamUrl: line,
          });
        }
      }
      currentMeta = null;
    }
  }

  return channels;
}

const playlistCache = new Map<string, { ts: number; channels: TvChannel[] }>();
const inFlightPlaylists = new Map<string, Promise<TvChannel[]>>();

async function readResponsePrefix(res: globalThis.Response, maxBytes = 24576): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(Buffer.from(value));
        total += value.byteLength;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
}

function firstPlaylistChildUrl(m3uText: string, baseUrl: string): string | null {
  for (const raw of m3uText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchWithVlcFallback(
  url: string,
  baseHeaders: Record<string, string>,
  signal: AbortSignal,
  method: 'GET' | 'HEAD' = 'GET'
): Promise<globalThis.Response> {
  let res = await fetch(url, { method, headers: baseHeaders, signal });
  if (res.status === 403 || res.status === 406 || res.status === 428) {
    await res.body?.cancel().catch(() => {});
    res = await fetch(url, {
      method,
      headers: { ...baseHeaders, 'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20' },
      signal,
    });
  }
  return res;
}

async function isSegmentAccessible(
  segUrl: string,
  baseHeaders: Record<string, string>,
  signal: AbortSignal
): Promise<boolean> {
  let res = await fetchWithVlcFallback(segUrl, baseHeaders, signal, 'HEAD');
  if (res.status === 405 || res.status === 501) {
    await res.body?.cancel().catch(() => {});
    res = await fetchWithVlcFallback(
      segUrl,
      { ...baseHeaders, Range: 'bytes=0-63' },
      signal,
      'GET'
    );
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const ok = res.status < 400 && !ct.includes('text/html');
  await res.body?.cancel().catch(() => {});
  return ok;
}

async function isChannelReachable(ch: TvChannel): Promise<boolean> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3800);
  try {
    const baseHeaders: Record<string, string> = {
      'User-Agent':
        ch.userAgent ||
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (ch.referer) baseHeaders.Referer = ch.referer;

    const res = await fetchWithVlcFallback(ch.streamUrl, baseHeaders, ctrl.signal, 'GET');
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return false;
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    // Reject HTML portal pages pretending to be 200 OK streams
    if (ct.includes('text/html')) {
      await res.body?.cancel().catch(() => {});
      return false;
    }

    const finalUrl = res.url || ch.streamUrl;
    const isHlsCandidate =
      finalUrl.toLowerCase().includes('.m3u8') ||
      ch.streamUrl.toLowerCase().includes('.m3u8') ||
      ct.includes('mpegurl') ||
      ct.includes('text/plain');

    if (isHlsCandidate && res.body) {
      const manifestText = await readResponsePrefix(res);
      if (!manifestText.trimStart().startsWith('#EXTM3U')) {
        return false;
      }

      const childUrl = firstPlaylistChildUrl(manifestText, finalUrl);
      if (!childUrl) {
        return false;
      }

      const isMaster =
        manifestText.includes('#EXT-X-STREAM-INF') ||
        childUrl.toLowerCase().includes('.m3u8');

      if (isMaster) {
        const childRes = await fetchWithVlcFallback(childUrl, baseHeaders, ctrl.signal, 'GET');
        const childCt = (childRes.headers.get('content-type') || '').toLowerCase();
        if (!childRes.ok || childCt.includes('text/html')) {
          await childRes.body?.cancel().catch(() => {});
          return false;
        }
        const childText = await readResponsePrefix(childRes);
        if (!childText.trimStart().startsWith('#EXTM3U')) {
          return false;
        }
        const segUrl = firstPlaylistChildUrl(childText, childRes.url || childUrl);
        if (!segUrl) return false;
        return await isSegmentAccessible(segUrl, baseHeaders, ctrl.signal);
      }

      return await isSegmentAccessible(childUrl, baseHeaders, ctrl.signal);
    }

    await res.body?.cancel().catch(() => {});
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

async function refreshPlaylist(playlistUrl: string): Promise<TvChannel[]> {
  const existing = inFlightPlaylists.get(playlistUrl);
  if (existing) return existing;

  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(playlistUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      });
      if (res.status === 404 && playlistUrl.includes('iptv-org.github.io/iptv/countries/')) {
        playlistCache.set(playlistUrl, { ts: Date.now(), channels: [] });
        return [];
      }
      if (!res.ok) {
        throw new Error(`Playlist returned HTTP ${res.status}`);
      }
      const text = await res.text();
      if (text.length > 15 * 1024 * 1024) {
        throw new Error('Playlist exceeds 15MB safety limit');
      }
      const parsed = parseM3uPlaylist(text);
      if (parsed.length === 0) {
        playlistCache.set(playlistUrl, { ts: Date.now(), channels: [] });
        return [];
      }
      // Prioritize HTTPS HLS streams first, then HTTP/other streams
      parsed.sort((a, b) => {
        const aScore = (a.streamUrl.startsWith('https://') ? 2 : 0) + (a.streamUrl.includes('.m3u8') ? 1 : 0);
        const bScore = (b.streamUrl.startsWith('https://') ? 2 : 0) + (b.streamUrl.includes('.m3u8') ? 1 : 0);
        return bScore - aScore;
      });

      // Probe top 60 channels with bounded concurrency so dead channels are dropped & live channels surface immediately
      const head = parsed.slice(0, 60);
      const tail = parsed.slice(60, 600);
      const checks: boolean[] = new Array(head.length).fill(false);
      let cursor = 0;
      const workerCount = Math.min(15, head.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < head.length) {
            const idx = cursor++;
            checks[idx] = await isChannelReachable(head[idx]);
          }
        })
      );
      const verifiedTop = head.filter((_, i) => checks[i]);
      // Keep verified channels at top; include remaining channels up to 600 so country catalogs stay rich
      const finalList = [...verifiedTop, ...tail].slice(0, 600);

      playlistCache.set(playlistUrl, { ts: Date.now(), channels: finalList });
      return finalList;
    } finally {
      clearTimeout(timer);
      inFlightPlaylists.delete(playlistUrl);
    }
  })();

  inFlightPlaylists.set(playlistUrl, task);
  return task;
}

const GEO_INDIA_PLAYLIST_URL = 'builtin://in-geo-locked';
const ANYFILM_CHANNELS_API = 'https://raw.githubusercontent.com/solo12345689/AnyFilmTV/main/channels.json';
const JIO_WILDCARD_COOKIE_API = 'https://allinonereborn2.online/jstrweb2/cookies.json';
const JIO_STAR_COOKIE_API = 'https://allinonereborn2.online/jtv-fetch/jstarcookie/cookie.json';
const JIO_PLAYER_UA = 'PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7';

interface RawJioKeyPair {
  keyId?: string;
  key?: string;
}

interface RawJioChannel {
  id?: string | number;
  name?: string;
  logo?: string;
  category?: string;
  group?: string;
  url?: string;
  url2?: string;
  keyId?: string;
  key?: string;
  keys?: RawJioKeyPair[];
  clearKeys?: Record<string, string>;
  cookie?: string;
}

function sanitizeHdneaToken(raw?: string | null): string {
  if (!raw) return '';
  if (raw.toLowerCase().includes('error code:')) return '';
  const match = raw.match(/__hdnea__=[^\s&;"']+/);
  return match ? match[0] : '';
}

function parseHdneaExp(token?: string | null): number {
  if (!token) return 0;
  const m = token.match(/exp=(\d{9,12})/);
  return m ? Number(m[1]) : 0;
}

function isHdneaTokenFresh(token?: string | null, minRemainingSec = 45): boolean {
  const clean = sanitizeHdneaToken(token);
  if (!clean) return false;
  const exp = parseHdneaExp(clean);
  if (!exp) return false;
  return exp > Math.floor(Date.now() / 1000) + minRemainingSec;
}

function stripHdneaFromUrl(rawUrl: string): string {
  const cleaned = rawUrl
    .replace(/([?&])__hdnea__=[^&#]*(&?)/g, (_, p: string, trailing: string) =>
      p === '?' ? (trailing ? '?' : '') : trailing
    )
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '');
  return cleaned;
}

function getUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isJioCdnHost(rawUrl: string): boolean {
  const host = getUrlHost(rawUrl);
  return host === 'cdn.jio.com' || host.endsWith('.cdn.jio.com');
}

function isWildcardJioHost(rawUrl: string): boolean {
  const host = getUrlHost(rawUrl);
  return host === 'jiotvmblive.cdn.jio.com' || host === 'nw18live.cdn.jio.com';
}

function isPlLiveJioHost(rawUrl: string): boolean {
  return getUrlHost(rawUrl) === 'jiotvpllive.cdn.jio.com';
}

function isKnownBrokenThirdPartyHost(rawUrl: string): boolean {
  const host = getUrlHost(rawUrl);
  if (!host) return true;
  return (
    host.endsWith('.sunnxt.com') ||
    host === 'mumt03.tangotv.in' ||
    host === 'ranapkz.site' ||
    host === 'sliv.tgaadi.workers.dev' ||
    host.endsWith('.runn.tv') ||
    host.endsWith('.amagi.tv') ||
    host === 'd2o8pibksxtln6.cloudfront.net'
  );
}

function parseJioClearKeys(
  rawKeyId?: string,
  rawKey?: string,
  rawKeysArr?: RawJioKeyPair[]
): Record<string, string> | undefined {
  const result: Record<string, string> = {};
  const hexRe = /^[0-9a-f]{16,64}$/i;

  if (Array.isArray(rawKeysArr)) {
    for (const pair of rawKeysArr) {
      const k = (pair?.keyId || '').trim().replace(/-/g, '').toLowerCase();
      const v = (pair?.key || '').trim().replace(/-/g, '').toLowerCase();
      if (hexRe.test(k) && hexRe.test(v)) {
        result[k] = v;
      }
    }
  }

  const kidStr = (rawKeyId || '').trim();
  const keyStr = (rawKey || '').trim();

  if (kidStr.includes(':')) {
    for (const pair of kidStr.split(',')) {
      const colon = pair.indexOf(':');
      if (colon <= 0) continue;
      const k = pair.slice(0, colon).trim().replace(/-/g, '').toLowerCase();
      const v = pair.slice(colon + 1).trim().replace(/-/g, '').toLowerCase();
      if (hexRe.test(k) && hexRe.test(v)) {
        result[k] = v;
      }
    }
  } else if (kidStr && keyStr) {
    const k = kidStr.replace(/-/g, '').toLowerCase();
    const v = keyStr.replace(/-/g, '').toLowerCase();
    if (hexRe.test(k) && hexRe.test(v)) {
      result[k] = v;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function mergeClearKeys(
  primaryKeys?: Record<string, string>,
  extraKeys?: Record<string, string>
): Record<string, string> | undefined {
  const merged = { ...(extraKeys || {}), ...(primaryKeys || {}) };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function normalizeJioGroup(rawGroup?: string): string {
  const g = (rawGroup || '').trim();
  if (!g || g.toLowerCase() === 'unknown') return 'General';
  if (g.toLowerCase() === 'malyalam') return 'Malayalam';
  return g;
}

async function fetchJioEndpoint(apiUrl: string): Promise<RawJioChannel[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(apiUrl, {
        signal: ctrl.signal,
        cache: 'no-store',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        },
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data as RawJioChannel[];
      if (
        data &&
        typeof data === 'object' &&
        Array.isArray((data as { channels?: unknown[] }).channels) &&
        (data as { channels: RawJioChannel[] }).channels.length > 0
      ) {
        return (data as { channels: RawJioChannel[] }).channels;
      }
    } catch {
      // retry once on timeout/network blip
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

async function fetchLiveJioWildcardCookie(): Promise<string> {
  let fallbackTok = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(`${JIO_WILDCARD_COOKIE_API}?t=${Date.now()}`, {
        signal: ctrl.signal,
        cache: 'no-store',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as unknown;
      if (Array.isArray(data)) {
        for (const entry of data) {
          const tok = sanitizeHdneaToken((entry as { cookie?: string } | null)?.cookie);
          if (!tok) continue;
          if (isHdneaTokenFresh(tok, 30)) return tok;
          if (!fallbackTok) fallbackTok = tok;
        }
      } else if (data && typeof data === 'object') {
        const tok = sanitizeHdneaToken((data as { cookie?: string }).cookie);
        if (tok) {
          if (isHdneaTokenFresh(tok, 30)) return tok;
          if (!fallbackTok) fallbackTok = tok;
        }
      }
    } catch {
      // retry once
    } finally {
      clearTimeout(timer);
    }
  }
  return fallbackTok;
}

interface StarCookieEntry {
  channel_id?: string | number;
  channel_name?: string;
  name?: string;
  title?: string;
  logo?: string;
  category?: string;
  final_url?: string;
  error_details?: { final_url?: string };
}

interface StarCookieResolved {
  id: string;
  name: string;
  streamUrl: string;
  cookie: string;
  logo?: string;
  group?: string;
}

interface StarCookieBundle {
  byId: Map<string, StarCookieResolved>;
  byNormKey: Map<string, StarCookieResolved>;
  entries: StarCookieResolved[];
}

const JIO_STAR_PLIVE_REFRESH_API = 'https://allinonereborn2.online/jtv-fetch/jstarcookie/plive.php';
let lastStarPlivePingAt = 0;

async function fetchLiveStarCookieMap(): Promise<StarCookieBundle> {
  const parseBundle = (data: {
    successful_results?: StarCookieEntry[];
    failed_results?: StarCookieEntry[];
  }): StarCookieBundle => {
    const byId = new Map<string, StarCookieResolved>();
    const byNormKey = new Map<string, StarCookieResolved>();
    const entries: StarCookieResolved[] = [];
    const combined = [
      ...(Array.isArray(data?.successful_results) ? data.successful_results : []),
      ...(Array.isArray(data?.failed_results) ? data.failed_results : []),
    ];
    for (const item of combined) {
      const cid = String(item?.channel_id || '').trim();
      const rawUrl = item?.error_details?.final_url || item?.final_url || '';
      const tok = sanitizeHdneaToken(rawUrl);
      if (!tok || !isHdneaTokenFresh(tok, 30)) continue;
      const cleanUrl = stripHdneaFromUrl(rawUrl).trim();
      if (!cleanUrl.startsWith('http')) continue;
      const name = String(item?.channel_name || item?.name || item?.title || (cid ? `Channel ${cid}` : '')).trim();
      const entry: StarCookieResolved = {
        id: cid || name,
        name: name || cid,
        streamUrl: cleanUrl,
        cookie: tok,
        logo: item?.logo ? String(item.logo).trim() : undefined,
        group: item?.category ? String(item.category).trim() : undefined,
      };
      if (cid && !byId.has(cid)) byId.set(cid, entry);
      const nk = normalizeChannelLookupKey(name);
      if (nk && !byNormKey.has(nk)) byNormKey.set(nk, entry);
      entries.push(entry);
    }
    return { byId, byNormKey, entries };
  };

  let best: StarCookieBundle = { byId: new Map(), byNormKey: new Map(), entries: [] };
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(JIO_STAR_COOKIE_API, {
        signal: ctrl.signal,
        cache: 'no-store',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const parsed = parseBundle(
          (await res.json()) as {
            successful_results?: StarCookieEntry[];
            failed_results?: StarCookieEntry[];
          }
        );
        if (parsed.entries.length > best.entries.length) {
          best = parsed;
        }
        if (best.entries.length >= 20) return best;
      }
    } catch {
      // ignore transient error
    } finally {
      clearTimeout(timer);
    }

    if (attempt === 0 && best.entries.length < 20 && Date.now() - lastStarPlivePingAt > 6 * 60 * 1000) {
      lastStarPlivePingAt = Date.now();
      const pingCtrl = new AbortController();
      const pingTimer = setTimeout(() => pingCtrl.abort(), 3800);
      try {
        await fetch(JIO_STAR_PLIVE_REFRESH_API, {
          signal: pingCtrl.signal,
          cache: 'no-store',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
        });
      } catch {
        // ignore plive refresh timeout
      } finally {
        clearTimeout(pingTimer);
      }
    }
  }
  return best;
}

function areChannelsTokensFresh(channels: TvChannel[]): boolean {
  if (channels.length < 1000) return false;
  let checked = 0;
  let freshCount = 0;
  for (const ch of channels) {
    if (!ch.cookie) continue;
    checked += 1;
    if (isHdneaTokenFresh(ch.cookie, 60)) {
      freshCount += 1;
    }
    if (checked >= 15) break;
  }
  return freshCount > 0 || checked === 0;
}

function normalizeChannelLookupKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(hd|sd|fhd|uhd|4k|in|india)\b/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

async function fetchRawText(url: string, timeoutMs = 8000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
    });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGeoIndiaChannels(): Promise<TvChannel[]> {
  const existing = inFlightPlaylists.get(GEO_INDIA_PLAYLIST_URL);
  if (existing) return existing;

  const task = (async () => {
    try {
      const [anyFilmRes, wildcardRes, starMapRes] = await Promise.allSettled([
        fetchJioEndpoint(ANYFILM_CHANNELS_API),
        fetchLiveJioWildcardCookie(),
        fetchLiveStarCookieMap(),
      ]);
      const anyFilmChannels = anyFilmRes.status === 'fulfilled' ? anyFilmRes.value : [];
      const wildcardCookie = wildcardRes.status === 'fulfilled' ? wildcardRes.value : '';
      const starBundle: StarCookieBundle =
        starMapRes.status === 'fulfilled'
          ? starMapRes.value
          : { byId: new Map(), byNormKey: new Map(), entries: [] };

      const tieredChannels: Array<{ tier: number; channel: TvChannel }> = [];
      const seenIds = new Set<string>();
      const seenNames = new Set<string>();
      const seenUrls = new Set<string>();

      const buildChannel = (item: RawJioChannel, id: string, name: string) => {
        let streamUrl = (item.url || '').trim().replace('bpk-tv//', 'bpk-tv/');
        let clearKeys = mergeClearKeys(
          item.clearKeys && typeof item.clearKeys === 'object' ? item.clearKeys : undefined,
          parseJioClearKeys(item.keyId, item.key, item.keys)
        );

        let cookie = sanitizeHdneaToken(item.cookie);
        if (!isHdneaTokenFresh(cookie, 30)) cookie = '';
        if (!cookie) {
          const fromUrl = sanitizeHdneaToken(streamUrl);
          if (isHdneaTokenFresh(fromUrl, 30)) cookie = fromUrl;
        }

        const normKey = normalizeChannelLookupKey(name);
        const starEntry = starBundle.byId.get(id) || (normKey ? starBundle.byNormKey.get(normKey) : undefined);

        let tier = 1;
        if (starEntry && isHdneaTokenFresh(starEntry.cookie, 30)) {
          streamUrl = starEntry.streamUrl;
          cookie = starEntry.cookie;
          tier = 0;
        } else if (isWildcardJioHost(streamUrl)) {
          streamUrl = stripHdneaFromUrl(streamUrl);
          if (wildcardCookie) {
            cookie = wildcardCookie;
            tier = 0;
          } else {
            tier = 1;
          }
        } else if (isPlLiveJioHost(streamUrl)) {
          streamUrl = stripHdneaFromUrl(streamUrl);
          tier = cookie && isHdneaTokenFresh(cookie, 30) ? 0 : 2;
        } else if (cookie && isHdneaTokenFresh(cookie, 30)) {
          tier = 0;
        }

        if (!streamUrl || seenUrls.has(streamUrl)) return;
        seenUrls.add(streamUrl);

        const isJio = isJioCdnHost(streamUrl);
        const channel: TvChannel = {
          id,
          name,
          logo: (item.logo || starEntry?.logo || '').trim(),
          group: normalizeJioGroup(item.group || item.category || starEntry?.group),
          streamUrl,
          ...(isJio ? { userAgent: JIO_PLAYER_UA } : {}),
          ...(cookie ? { cookie } : {}),
          ...(clearKeys ? { clearKeys } : {}),
        };
        tieredChannels.push({ tier, channel });
      };

      for (const item of anyFilmChannels) {
        const streamUrl = (item.url || '').trim();
        const name = (item.name || '').trim();
        if (!streamUrl || !name) continue;
        const id = String(item.id || name).trim();
        const normName = name.toLowerCase();
        if (seenIds.has(id) || seenNames.has(normName)) continue;
        seenIds.add(id);
        seenNames.add(normName);
        buildChannel(item, id, name);
      }

      // Append any live Star-signed JioTV channels not already in AnyFilmTV
      for (const entry of starBundle.entries) {
        const normName = entry.name.toLowerCase();
        if (seenIds.has(entry.id) || seenNames.has(normName) || seenUrls.has(entry.streamUrl)) continue;
        seenIds.add(entry.id);
        seenNames.add(normName);
        seenUrls.add(entry.streamUrl);
        tieredChannels.push({
          tier: 0,
          channel: {
            id: entry.id,
            name: entry.name,
            logo: entry.logo || '',
            group: normalizeJioGroup(entry.group || 'Entertainment'),
            streamUrl: entry.streamUrl,
            userAgent: JIO_PLAYER_UA,
            cookie: entry.cookie,
          },
        });
      }

      tieredChannels.sort((a, b) => a.tier - b.tier);
      const readyChannels = tieredChannels.map((t) => t.channel);

      if (readyChannels.length > 0) {
        playlistCache.set(GEO_INDIA_PLAYLIST_URL, { ts: Date.now(), channels: readyChannels });
      }
      return readyChannels;
    } finally {
      inFlightPlaylists.delete(GEO_INDIA_PLAYLIST_URL);
    }
  })();

  inFlightPlaylists.set(GEO_INDIA_PLAYLIST_URL, task);
  return task;
}

export async function fetchTvPlaylist(playlistUrl: string, forceRefresh = false): Promise<TvChannel[]> {
  if (playlistUrl === 'builtin://verified-tv') {
    return VERIFIED_LIVE_CHANNELS;
  }

  if (playlistUrl === GEO_INDIA_PLAYLIST_URL) {
    if (!forceRefresh) {
      const cached = playlistCache.get(GEO_INDIA_PLAYLIST_URL);
      if (cached && areChannelsTokensFresh(cached.channels)) {
        const ageMs = Date.now() - cached.ts;
        if (ageMs < 4 * 60 * 1000) {
          return cached.channels;
        }
        if (ageMs < 20 * 60 * 1000) {
          void fetchGeoIndiaChannels().catch(() => {});
          return cached.channels;
        }
      }
    }
    const fresh = await fetchGeoIndiaChannels();
    if (fresh.length > 0) return fresh;
    const fallback = playlistCache.get(GEO_INDIA_PLAYLIST_URL);
    if (fallback && areChannelsTokensFresh(fallback.channels)) return fallback.channels;
    return [];
  }

  if (!forceRefresh) {
    const cached = playlistCache.get(playlistUrl);
    if (cached) {
      const ageMs = Date.now() - cached.ts;
      if (ageMs < 10 * 60 * 1000) {
        return cached.channels;
      }
      if (ageMs < 30 * 60 * 1000) {
        void refreshPlaylist(playlistUrl).catch(() => {});
        return cached.channels;
      }
    }
  }

  try {
    return await refreshPlaylist(playlistUrl);
  } catch (err) {
    const cached = playlistCache.get(playlistUrl);
    if (cached) return cached.channels;
    throw err;
  }
}

// Pre-warm Geo-locked India & default IPTV playlists gently after startup so first Live TV open is instantaneous
setTimeout(() => {
  void fetchGeoIndiaChannels().catch(() => {});
  for (const pl of DEFAULT_TV_PLAYLISTS) {
    if (pl.url !== 'builtin://verified-tv') {
      void refreshPlaylist(pl.url).catch(() => {});
    }
  }
}, 2500);
