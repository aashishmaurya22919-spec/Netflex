import type {
  CatalogItem,
  EpisodeInfo,
  HeroBanner,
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
} from '../types';
import type { VegaHomeFeedResponse } from './media';
import {
  extractExplicitSeasonNumber,
  pickEpisodeFromList,
  pickSeasonLinkGroup,
} from './animeSeasonMatch';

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

const COMMON_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

let cheerioPromise: Promise<typeof import('cheerio')> | null = null;
function loadCheerio() {
  if (!cheerioPromise) {
    cheerioPromise = import('cheerio');
  }
  return cheerioPromise;
}

let manifestCachePromise: Promise<{
  all: VegaProviderInfo[];
  map: Map<string, VegaProviderInfo>;
  urlsJsonStr: string;
  urlsJsonMap: Record<string, { url?: string }>;
}> | null = null;

const VEGA_ICON_FILES: Record<string, string> = {
  '1cinevood': '1cinevood.png',
  '1flex': '1flex.png',
  '4khdhub': '4khdhub.png',
  Joya9tv: 'Joya9tv.png',
  a111477: 'a111477.svg',
  aniDream: 'aniDream.png',
  anikoto: 'anikoto.png',
  animesalt: 'animesalt.png',
  animesub: 'animesub.png',
  animetsu: 'animetsu.svg',
  animeworld: 'animeworld.png',
  autoEmbed: 'autoEmbed.png',
  castle: 'castle.png',
  cinefreak: 'cinefreak.png',
  cinemaLuxe: 'cinemaLuxe.svg',
  cncverse: 'cncverse.png',
  disneyMirror: 'disneyMirror.webp',
  dooflix: 'dooflix.svg',
  dramacool: 'dramacool.png',
  drive: 'drive.png',
  durbinLive: 'durbinLive.jpg',
  eonMovies: 'eonMovies.png',
  everything: 'everything.png',
  extraflix: 'extraflix.png',
  filmyfly: 'filmyfly.svg',
  flixhq: 'flixhq.svg',
  gokuHD: 'gokuHD.png',
  guardahd: 'guardahd.svg',
  hdhub4u: 'hdhub4u.png',
  hiAnime: 'hiAnime.svg',
  internetArchive: 'internetArchive.png',
  kartoons: 'kartoons.png',
  kartoons2: 'kartoons.png',
  katMovieFix: 'katmovies.png',
  katmovies: 'katmovies.png',
  kickAssAnime: 'kickAssAnime.png',
  kissKh: 'kissKh.png',
  kmMovies: 'kmMovies.png',
  liveTgTv: 'liveTgTv.jpg',
  luxMovies: 'luxMovies.png',
  mkvDrama: 'mkvDrama.svg',
  mod: 'mod.png',
  movieBox: 'movieBoxWeb.png',
  movieBoxWeb: 'movieBoxWeb.png',
  movielinkdb: 'movielinkdb.png',
  movies4u: 'movies4u.png',
  moviesApi: 'moviesApi.svg',
  moviezwap: 'moviezwap.png',
  multi: 'multi.png',
  mxplayer: 'mxplayer.png',
  netflixMirror: 'netflixMirror.webp',
  ogomovies: 'ogomovies.svg',
  primeMirror: 'primeMirror.webp',
  primewire: 'primewire.svg',
  protonMovies: 'protonMovies.svg',
  rareanimes: 'rareanimes.png',
  ridoMovies: 'ridoMovies.svg',
  ringz: 'ringz.svg',
  showbox: 'showbox.png',
  skyMovieHD: 'skyMovieHD.svg',
  tokyoInsider: 'tokyoInsider.svg',
  topmovies: 'topmovies.png',
  torrentio: 'torrentio.png',
  uhd: 'uhd.webp',
  uniquestream: 'uniquestream.svg',
  vadapav: 'vadapav.svg',
  vega: 'vega.png',
  world4u: 'world4u.png',
  youtube: 'youtube.png',
  zeefliz: 'zeefliz.jpg',
};

function getBrowserBufferPolyfill() {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.Buffer === 'function') {
    return g.Buffer;
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8');

  class PolyfillBuffer extends Uint8Array {
    static isBuffer(obj: unknown): obj is Uint8Array {
      return obj instanceof Uint8Array;
    }

    static alloc(size: number, fill = 0): PolyfillBuffer {
      const b = new PolyfillBuffer(Math.max(0, size | 0));
      if (fill) b.fill(fill & 0xff);
      return b;
    }

    static concat(list: Uint8Array[], totalLength?: number): PolyfillBuffer {
      const len =
        typeof totalLength === 'number'
          ? totalLength
          : list.reduce((sum, item) => sum + item.length, 0);
      const out = new PolyfillBuffer(len);
      let offset = 0;
      for (const item of list) {
        if (offset >= len) break;
        const slice = offset + item.length > len ? item.subarray(0, len - offset) : item;
        out.set(slice, offset);
        offset += slice.length;
      }
      return out;
    }

    static byteLength(value: string | Uint8Array): number {
      if (typeof value === 'string') return enc.encode(value).length;
      return value.length;
    }

    toString(encoding = 'utf8'): string {
      const mode = (encoding || 'utf8').toLowerCase();
      if (mode === 'base64') {
        let bin = '';
        for (let i = 0; i < this.length; i++) {
          bin += String.fromCharCode(this[i]);
        }
        return btoa(bin);
      }
      if (mode === 'base64url') {
        let bin = '';
        for (let i = 0; i < this.length; i++) {
          bin += String.fromCharCode(this[i]);
        }
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
      if (mode === 'hex') {
        let out = '';
        for (let i = 0; i < this.length; i++) {
          out += this[i].toString(16).padStart(2, '0');
        }
        return out;
      }
      if (mode === 'latin1' || mode === 'binary') {
        let out = '';
        for (let i = 0; i < this.length; i++) {
          out += String.fromCharCode(this[i]);
        }
        return out;
      }
      return dec.decode(this);
    }
  }

  const bufferFrom = (
    value: string | ArrayBuffer | ArrayLike<number> | Uint8Array,
    encoding?: string
  ): PolyfillBuffer => {
    if (typeof value === 'string') {
      const mode = (encoding || 'utf8').toLowerCase();
      if (mode === 'base64' || mode === 'base64url') {
        let normalized = value.replace(/-/g, '+').replace(/_/g, '/');
        while (normalized.length % 4 !== 0) normalized += '=';
        const bin = atob(normalized);
        const out = new PolyfillBuffer(bin.length);
        for (let i = 0; i < bin.length; i++) {
          out[i] = bin.charCodeAt(i) & 0xff;
        }
        return out;
      }
      if (mode === 'hex') {
        const clean = value.replace(/[^0-9a-fA-F]/g, '');
        const out = new PolyfillBuffer(Math.floor(clean.length / 2));
        for (let i = 0; i < out.length; i++) {
          out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
        }
        return out;
      }
      if (mode === 'latin1' || mode === 'binary') {
        const out = new PolyfillBuffer(value.length);
        for (let i = 0; i < value.length; i++) {
          out[i] = value.charCodeAt(i) & 0xff;
        }
        return out;
      }
      const utfBytes = enc.encode(value);
      const out = new PolyfillBuffer(utfBytes.length);
      out.set(utfBytes);
      return out;
    }
    if (value instanceof ArrayBuffer) {
      return new PolyfillBuffer(new Uint8Array(value));
    }
    const arr = new Uint8Array(value as ArrayLike<number>);
    const out = new PolyfillBuffer(arr.length);
    out.set(arr);
    return out;
  };

  const BufferCtor = Object.assign(PolyfillBuffer, { from: bufferFrom });
  g.Buffer = BufferCtor;
  return BufferCtor;
}

async function ensureManifestLoaded() {
  if (manifestCachePromise) return manifestCachePromise;
  manifestCachePromise = (async () => {
    const [mRes, uRes] = await Promise.all([
      fetch('/vega-dist/manifest.json'),
      fetch('/vega-dist/urls.json').catch(() => null),
    ]);
    if (!mRes.ok) throw new Error('Provider manifest unavailable locally');
    const rawEntries = (await mRes.json()) as RawManifestEntry[];
    const urlsJsonStr = uRes && uRes.ok ? await uRes.text() : '{}';
    let urlsJsonMap: Record<string, { url?: string }> = {};
    try {
      const parsedUrls = JSON.parse(urlsJsonStr);
      if (parsedUrls && typeof parsedUrls === 'object') {
        urlsJsonMap = parsedUrls as Record<string, { url?: string }>;
      }
    } catch {
      urlsJsonMap = {};
    }

    const map = new Map<string, VegaProviderInfo>();
    const list: VegaProviderInfo[] = [];

    for (const entry of Array.isArray(rawEntries) ? rawEntries : []) {
      if (!entry?.value || !/^[a-zA-Z0-9_-]{1,40}$/.test(entry.value)) continue;
      if (entry.value === 'moviesApi') continue;
      let icon = VEGA_ICON_FILES[entry.value]
        ? `/vega-icons/${VEGA_ICON_FILES[entry.value]}`
        : '';
      if (!icon && entry.icon) {
        try {
          const parsed = new URL(entry.icon);
          const fileName = parsed.pathname.split('/').pop() || '';
          if (fileName && fileName !== 'logo.png') {
            icon = `/vega-icons/${fileName}`;
          }
        } catch {
          // ignore
        }
      }
      if (!icon) {
        icon = `/vega-icons/${entry.value}.png`;
      }

      const isDisabled = FORCE_ACTIVE_PROVIDERS.has(entry.value)
        ? false
        : Boolean(entry.disabled) || RUNTIME_ARCHIVE_PROVIDERS.has(entry.value);

      const info: VegaProviderInfo = {
        value: entry.value,
        displayName: entry.display_name || entry.value,
        version: entry.version || '1.0',
        type: (entry.type || 'global').toLowerCase(),
        icon,
        disabled: isDisabled,
      };
      map.set(info.value, info);
      list.push(info);
    }

    list.sort((a, b) => {
      if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
      const ia = FEATURED_ORDER.indexOf(a.value);
      const ib = FEATURED_ORDER.indexOf(b.value);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.displayName.localeCompare(b.displayName);
    });

    return { all: list, map, urlsJsonStr, urlsJsonMap };
  })().catch((err) => {
    manifestCachePromise = null;
    throw err;
  });
  return manifestCachePromise;
}

interface LocalBridgeResponse {
  status: number;
  url: string;
  headers: Record<string, string | string[]>;
  data: string;
  error?: string;
}

async function callAndroidLocalFetch(payload: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | null;
  timeoutMs?: number;
  followRedirects?: boolean;
  signal?: AbortSignal;
}): Promise<LocalBridgeResponse> {
  const res = await fetch('/api/local-fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: payload.url,
      method: payload.method || 'GET',
      headers: payload.headers || {},
      body: payload.body ?? null,
      timeoutMs: payload.timeoutMs ?? 20000,
      followRedirects: payload.followRedirects !== false,
    }),
    signal: payload.signal,
  });
  const json = (await res.json()) as LocalBridgeResponse;
  if (!res.ok || json.error) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json;
}

function appendQueryParams(rawUrl: string, params?: Record<string, unknown>): string {
  if (!params) return rawUrl;
  try {
    const u = new URL(rawUrl);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) {
        u.searchParams.set(k, String(v));
      }
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function mergeHeadersCaseInsensitive(
  ...sources: Array<Record<string, string> | undefined>
): Record<string, string> {
  const byLower = new Map<string, { key: string; value: string }>();
  for (const src of sources) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      if (!k || v === undefined || v === null) continue;
      const strVal = String(v);
      if (!strVal) continue;
      byLower.set(k.toLowerCase(), { key: k, value: strVal });
    }
  }
  const out: Record<string, string> = {};
  for (const { key, value } of byLower.values()) {
    out[key] = value;
  }
  return out;
}

function hasHeaderCaseInsensitive(headers: Record<string, string>, name: string): boolean {
  const target = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === target);
}

function serializeFormDataBody(fd: FormData): { body: string; contentType: string } {
  const boundary = `----NetflexForm${Date.now().toString(16)}`;
  const parts: string[] = [];
  fd.forEach((val, key) => {
    const vStr = typeof val === 'string' ? val : val.name || '';
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${vStr}\r\n`
    );
  });
  parts.push(`--${boundary}--\r\n`);
  return {
    body: parts.join(''),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function createAxiosShim(defaults: { timeout?: number; headers?: Record<string, string> } = {}) {
  const baseHeaders = mergeHeadersCaseInsensitive(COMMON_HEADERS, defaults.headers);
  const baseTimeout = defaults.timeout || 20000;

  async function request(urlOrConfig: string | Record<string, unknown>, maybeCfg?: Record<string, unknown>) {
    const cfg: Record<string, unknown> =
      typeof urlOrConfig === 'string'
        ? { ...(maybeCfg || {}), url: urlOrConfig }
        : { ...(urlOrConfig || {}) };
    const method = String(cfg.method || 'GET').toUpperCase();
    const rawUrl = appendQueryParams(
      String(cfg.url || ''),
      cfg.params as Record<string, unknown> | undefined
    );
    const mergedHeaders = mergeHeadersCaseInsensitive(
      baseHeaders,
      cfg.headers as Record<string, string> | undefined
    );
    let bodyStr: string | null = null;
    if (cfg.data !== undefined && cfg.data !== null) {
      if (typeof cfg.data === 'string') {
        bodyStr = cfg.data;
      } else if (typeof URLSearchParams !== 'undefined' && cfg.data instanceof URLSearchParams) {
        bodyStr = cfg.data.toString();
        if (!hasHeaderCaseInsensitive(mergedHeaders, 'content-type')) {
          mergedHeaders['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
        }
      } else if (typeof FormData !== 'undefined' && cfg.data instanceof FormData) {
        const serialized = serializeFormDataBody(cfg.data);
        bodyStr = serialized.body;
        if (!hasHeaderCaseInsensitive(mergedHeaders, 'content-type')) {
          mergedHeaders['Content-Type'] = serialized.contentType;
        }
      } else {
        bodyStr = JSON.stringify(cfg.data);
        if (!hasHeaderCaseInsensitive(mergedHeaders, 'content-type')) {
          mergedHeaders['Content-Type'] = 'application/json';
        }
      }
    }

    const res = await callAndroidLocalFetch({
      url: rawUrl,
      method,
      headers: mergedHeaders,
      body: bodyStr,
      timeoutMs: Number(cfg.timeout) || baseTimeout,
      followRedirects: cfg.maxRedirects === 0 ? false : true,
      signal: cfg.signal as AbortSignal | undefined,
    });

    const validateStatus =
      typeof cfg.validateStatus === 'function'
        ? (cfg.validateStatus as (s: number) => boolean)
        : (s: number) => s >= 200 && s < 300;

    let parsedData: unknown = res.data;
    if (cfg.responseType !== 'text' && typeof res.data === 'string') {
      const trimmed = res.data.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          parsedData = JSON.parse(trimmed);
        } catch {
          // keep text
        }
      }
    }

    const finalRespUrl = res.url || rawUrl;
    const axiosResp = {
      status: res.status,
      headers: res.headers || {},
      data: parsedData,
      config: cfg,
      request: {
        responseURL: finalRespUrl,
        res: { responseUrl: finalRespUrl },
      },
    };

    if (!validateStatus(res.status)) {
      const err = new Error(`Request failed with status code ${res.status}`) as Error & {
        response?: typeof axiosResp;
        status?: number;
      };
      err.response = axiosResp;
      err.status = res.status;
      throw err;
    }

    return axiosResp;
  }

  const fn = Object.assign(
    (urlOrConfig: string | Record<string, unknown>, cfg?: Record<string, unknown>) =>
      request(urlOrConfig, cfg),
    {
      request,
      get: (url: string, cfg?: Record<string, unknown>) =>
        request(url, { ...(cfg || {}), method: 'GET' }),
      post: (url: string, data?: unknown, cfg?: Record<string, unknown>) =>
        request(url, { ...(cfg || {}), method: 'POST', data }),
      put: (url: string, data?: unknown, cfg?: Record<string, unknown>) =>
        request(url, { ...(cfg || {}), method: 'PUT', data }),
      patch: (url: string, data?: unknown, cfg?: Record<string, unknown>) =>
        request(url, { ...(cfg || {}), method: 'PATCH', data }),
      delete: (url: string, cfg?: Record<string, unknown>) =>
        request(url, { ...(cfg || {}), method: 'DELETE' }),
      head: (url: string, cfg?: Record<string, unknown>) =>
        request(url, { ...(cfg || {}), method: 'HEAD' }),
      create: (nextDefaults?: { timeout?: number; headers?: Record<string, string> }) =>
        createAxiosShim({
          timeout: nextDefaults?.timeout || baseTimeout,
          headers: mergeHeadersCaseInsensitive(baseHeaders, nextDefaults?.headers),
        }),
    }
  );
  return fn;
}

function createVegaHeadersShim(rawHeaders: Record<string, string | string[]> | undefined) {
  const map = new Map<string, string[]>();
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    const lk = k.toLowerCase();
    const list = Array.isArray(v) ? v.map(String) : [String(v)];
    const prev = map.get(lk) || [];
    map.set(lk, [...prev, ...list]);
  }
  const getJoined = (name: string): string | null => {
    const vals = map.get(name.toLowerCase());
    if (!vals || vals.length === 0) return null;
    return vals.join(', ');
  };
  return {
    get: (name: string) => getJoined(name),
    has: (name: string) => map.has(name.toLowerCase()),
    getSetCookie: () => [...(map.get('set-cookie') || [])],
    raw: () => {
      const out: Record<string, string[]> = {};
      map.forEach((vals, k) => {
        out[k] = [...vals];
      });
      return out;
    },
    forEach: (cb: (val: string, key: string) => void) => {
      map.forEach((vals, k) => cb(vals.join(', '), k));
    },
    entries: () =>
      Array.from(map.entries())
        .map(([k, vals]): [string, string] => [k, vals.join(', ')])
        [Symbol.iterator](),
    keys: () => map.keys(),
    values: () =>
      Array.from(map.values())
        .map((vals) => vals.join(', '))
        [Symbol.iterator](),
    [Symbol.iterator]: () =>
      Array.from(map.entries())
        .map(([k, vals]): [string, string] => [k, vals.join(', ')])
        [Symbol.iterator](),
  };
}

function createVegaFetchWrapper() {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;

    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
      return window.fetch(input, init);
    }

    const rawInitHdrs: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          rawInitHdrs[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) rawInitHdrs[k] = v;
      } else {
        Object.assign(rawInitHdrs, init.headers);
      }
    }
    const hdrs = mergeHeadersCaseInsensitive(rawInitHdrs);

    let bodyStr: string | null = null;
    if (init?.body !== undefined && init?.body !== null) {
      if (typeof init.body === 'string') {
        bodyStr = init.body;
      } else if (typeof URLSearchParams !== 'undefined' && init.body instanceof URLSearchParams) {
        bodyStr = init.body.toString();
        if (!hasHeaderCaseInsensitive(hdrs, 'content-type')) {
          hdrs['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
        }
      } else if (typeof FormData !== 'undefined' && init.body instanceof FormData) {
        const serialized = serializeFormDataBody(init.body);
        bodyStr = serialized.body;
        if (!hasHeaderCaseInsensitive(hdrs, 'content-type')) {
          hdrs['Content-Type'] = serialized.contentType;
        }
      }
    }

    const res = await callAndroidLocalFetch({
      url: rawUrl,
      method: init?.method || 'GET',
      headers: hdrs,
      body: bodyStr,
      timeoutMs: 20000,
      followRedirects: init?.redirect !== 'manual',
      signal: init?.signal || undefined,
    });

    const rawStatus = Number(res.status) || 200;
    const safeStatus = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502;
    const textBody = typeof res.data === 'string' ? res.data : String(res.data ?? '');
    const shimHeaders = createVegaHeadersShim(res.headers);

    const outResp = {
      ok: safeStatus >= 200 && safeStatus < 300,
      status: safeStatus,
      statusText: safeStatus >= 200 && safeStatus < 300 ? 'OK' : `HTTP ${safeStatus}`,
      url: res.url || rawUrl,
      redirected: Boolean(res.url && res.url !== rawUrl),
      type: 'basic' as ResponseType,
      bodyUsed: false,
      headers: shimHeaders as unknown as Headers,
      text: async () => textBody,
      json: async () => JSON.parse(textBody),
      arrayBuffer: async () => new TextEncoder().encode(textBody).buffer,
      blob: async () => new Blob([textBody]),
      clone: () => outResp as unknown as Response,
    };
    return outResp as unknown as Response;
  };
}

const localKvMemory = new Map<string, Map<string, unknown>>();
let localNetMirrorLockTail: Promise<void> = Promise.resolve();
async function withLocalNetMirrorLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = localNetMirrorLockTail;
  let release!: () => void;
  localNetMirrorLockTail = new Promise<void>((res) => {
    release = res;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function getLocalProviderContext(providerValue: string) {
  const [cheerioMod, manifest] = await Promise.all([loadCheerio(), ensureManifestLoaded()]);
  const storeKey = NETMIRROR_FAMILY.has(providerValue)
    ? '__netmirror_shared__'
    : providerValue;
  let mem = localKvMemory.get(storeKey);
  if (!mem) {
    mem = new Map<string, unknown>();
    try {
      const saved = localStorage.getItem(`netflex_vega_kv_v1:${storeKey}`);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) mem.set(k, v);
      }
    } catch {
      // ignore storage errors
    }
    localKvMemory.set(storeKey, mem);
  }
  const s = mem;
  const persist = () => {
    try {
      const obj: Record<string, unknown> = {};
      s.forEach((v, k) => {
        obj[k] = v;
      });
      localStorage.setItem(`netflex_vega_kv_v1:${storeKey}`, JSON.stringify(obj));
    } catch {
      // ignore storage errors
    }
  };

  return {
    axios: createAxiosShim({ timeout: 22000, headers: COMMON_HEADERS }),
    commonHeaders: COMMON_HEADERS,
    cheerio: cheerioMod,
    kvStore: {
      get: async <T = unknown>(key: string) => s.get(key) as T | undefined,
      set: async (key: string, value: unknown) => {
        s.set(key, value);
        persist();
      },
      delete: async (key: string) => {
        const ok = s.delete(key);
        persist();
        return ok;
      },
      keys: async () => Array.from(s.keys()),
      clear: async () => {
        s.clear();
        persist();
      },
    },
    getBaseUrl: async (key: string) => manifest.urlsJsonMap[key]?.url || '',
    getCookies: async () => ({}),
    openWebView: async () => {
      throw new Error('This provider requires interactive browser verification');
    },
  };
}

const moduleCache = new Map<string, Record<string, unknown> | null>();
async function loadLocalVegaModule<T = Record<string, unknown>>(
  providerValue: string,
  modName: 'catalog' | 'posts' | 'meta' | 'episodes' | 'stream'
): Promise<T | null> {
  const key = `${providerValue}/${modName}`;
  if (moduleCache.has(key)) {
    return (moduleCache.get(key) as T | null) ?? null;
  }
  const { urlsJsonStr } = await ensureManifestLoaded();
  const res = await fetch(`/vega-dist/${providerValue}/${modName}.cjs`);
  if (!res.ok) {
    moduleCache.set(key, null);
    return null;
  }
  const code = await res.text();
  if (!code || code.trim().startsWith('<!')) {
    moduleCache.set(key, null);
    return null;
  }

  const modObj: { exports: Record<string, unknown> } = { exports: {} };
  const fakeRequire = (name: string) => {
    if (name === 'fs') {
      return {
        existsSync: () => true,
        readFileSync: () => urlsJsonStr,
      };
    }
    if (name === 'path') {
      return {
        resolve: (...args: string[]) => args.join('/'),
        join: (...args: string[]) => args.join('/'),
      };
    }
    if (name === 'url') {
      return { URL };
    }
    if (name === 'querystring') {
      return {
        stringify: (obj: Record<string, string>) => new URLSearchParams(obj).toString(),
        parse: (str: string) => Object.fromEntries(new URLSearchParams(str).entries()),
      };
    }
    throw new Error(`Unsupported module require(${name})`);
  };
  const fakeProcess = {
    cwd: () => '',
    env: {},
  };
  const vegaFetch = createVegaFetchWrapper();
  const BufferPolyfill = getBrowserBufferPolyfill();

  const quietConsole = {
    ...console,
    error: () => {},
    warn: () => {},
  };

  const factory = new Function(
    'module',
    'exports',
    'require',
    'fetch',
    'process',
    'Buffer',
    'console',
    code
  );
  factory(modObj, modObj.exports, fakeRequire, vegaFetch, fakeProcess, BufferPolyfill, quietConsole);
  moduleCache.set(key, modObj.exports);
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

function normalizeKey(raw: string, map: Map<string, VegaProviderInfo>): string {
  const val = raw.startsWith('vega:') ? raw.slice(5) : raw;
  if (!map.has(val)) throw new Error(`Unsupported provider: ${raw}`);
  return val;
}

export async function localListVegaProviders(includeAll = false): Promise<VegaProviderInfo[]> {
  const { all } = await ensureManifestLoaded();
  return includeAll ? all : all.filter((p) => !p.disabled);
}

const localHomeCache = new Map<string, { data: VegaHomeFeedResponse; expiresAt: number }>();

export async function localFetchVegaHome(
  rawProvider: string,
  filter = '',
  page = 1
): Promise<VegaHomeFeedResponse> {
  const { map } = await ensureManifestLoaded();
  const providerValue = normalizeKey(rawProvider, map);
  const info = map.get(providerValue)!;
  const cacheKey = `${providerValue}|${filter}|${page}`;
  const cached = localHomeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const ctx = await getLocalProviderContext(providerValue);
  const catalogMod = await loadLocalVegaModule<{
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

  const postsMod = await loadLocalVegaModule<{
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

    const pool = [...genres, ...catalogs];
    for (const rx of MOOD_PATTERNS) {
      addUnique(pool.find((opt) => rx.test(opt.title)));
    }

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
            ? await withLocalNetMirrorLock(exec)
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

  const sections: HomeSection[] = [];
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
    const firstRejected = results.find(
      (r): r is PromiseRejectedResult => r.status === 'rejected'
    );
    const reasonMsg =
      firstRejected?.reason instanceof Error
        ? firstRejected.reason.message
        : '';
    if (reasonMsg) {
      throw new Error(`${info.displayName} unreachable (${reasonMsg}). Try another provider.`);
    }
    throw new Error(`${info.displayName} returned no titles right now. Try another provider.`);
  }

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

  const response: VegaHomeFeedResponse = {
    tab: providerValue,
    provider: info,
    catalogs,
    genres,
    hero,
    sections,
  };

  if (sections.length > 0) {
    localHomeCache.set(cacheKey, {
      data: response,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
  }
  return response;
}

export async function localSearchVegaProvider(
  rawProvider: string,
  query: string,
  page = 1
): Promise<CatalogItem[]> {
  const { map } = await ensureManifestLoaded();
  const providerValue = normalizeKey(rawProvider, map);
  const ctx = await getLocalProviderContext(providerValue);
  const postsMod = await loadLocalVegaModule<{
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
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const posts = await withTimeout(
      postsMod.getSearchPosts({
        searchQuery: query,
        page,
        providerValue,
        signal: ctrl.signal,
        providerContext: ctx,
      }),
      12500,
      `Search ${providerValue}`
    );
    return (Array.isArray(posts) ? posts : []).map((p) =>
      mapPostToCatalogItem(providerValue, p)
    );
  } finally {
    clearTimeout(t);
  }
}

const localMetaCache = new Map<string, { data: VegaMetaInfo; expiresAt: number }>();

async function getLocalMetaCached(providerValue: string, link: string): Promise<VegaMetaInfo> {
  const key = `${providerValue}:${link}`;
  const cached = localMetaCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const ctx = await getLocalProviderContext(providerValue);
  const metaMod = await loadLocalVegaModule<{
    getMeta: (args: {
      link: string;
      provider: string;
      providerContext: unknown;
    }) => Promise<VegaMetaInfo>;
  }>(providerValue, 'meta');
  if (!metaMod?.getMeta) {
    throw new Error('Metadata module unavailable for this provider');
  }
  const metaTimeout = NETMIRROR_FAMILY.has(providerValue) ? 24000 : 14000;
  const info = await withTimeout(
    metaMod.getMeta({
      link,
      provider: providerValue,
      providerContext: ctx,
    }),
    metaTimeout,
    `Metadata (${providerValue})`
  );
  localMetaCache.set(key, {
    data: info,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return info;
}

export async function localFetchVegaDetails(
  rawProvider: string,
  link: string
): Promise<MediaDetails> {
  const { map } = await ensureManifestLoaded();
  const providerValue = normalizeKey(rawProvider, map);
  const info = await getLocalMetaCached(providerValue, link);
  const ctx = await getLocalProviderContext(providerValue);
  const episodesMod = await loadLocalVegaModule<{
    getEpisodes?: (args: {
      url: string;
      providerContext: unknown;
    }) => Promise<VegaEpisodeLink[]>;
  }>(providerValue, 'episodes');

  const linkGroups = Array.isArray(info.linkList) ? info.linkList : [];
  const hasMultiple =
    info.type === 'series' ||
    linkGroups.some((g) => Boolean(g.episodesLink)) ||
    linkGroups.some(
      (g) => (g.directLinks?.length || 0) > 1 && g.directLinks?.some((d) => d.type === 'series')
    );

  const seasons: SeasonInfo[] = [];
  if (hasMultiple && linkGroups.length > 0) {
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
            const epList = await withTimeout(
              episodesMod.getEpisodes({
                url: group.episodesLink,
                providerContext: ctx,
              }),
              8500,
              'Episodes'
            );
            if (Array.isArray(epList)) {
              eps = epList.map((ep, eIdx) => ({
                season: seasonNum,
                number: eIdx + 1,
                title: ep.title || `Episode ${eIdx + 1}`,
              }));
            }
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
    hasMultiple && seasons.length > 0 ? 'series' : info.type === 'series' ? 'series' : 'movie';

  const related: CatalogItem[] = [];
  const seenRel = new Set<string>([link]);
  for (const [k, entry] of localHomeCache.entries()) {
    if (!k.startsWith(`${providerValue}::`) || entry.expiresAt <= Date.now()) continue;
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

  return {
    id: link,
    provider: `vega:${providerValue}`,
    title: (info.title || 'Untitled').trim(),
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
    country: map.get(providerValue)?.displayName || null,
    seasons,
    dubs: [],
    cast: [],
    related,
  };
}

function guessStreamFormat(url: string, rawType?: string): 'mp4' | 'dash' | 'hls' {
  const t = (rawType || '').toLowerCase();
  const u = (url || '').toLowerCase();
  if (t === 'm3u8' || t === 'hls' || u.includes('.m3u8')) return 'hls';
  if (t === 'mpd' || t === 'dash' || u.includes('.mpd')) return 'dash';
  return 'mp4';
}

export async function localFetchVegaStreams(
  rawProvider: string,
  link: string,
  se = 0,
  ep = 0
): Promise<StreamsResponse> {
  const { map } = await ensureManifestLoaded();
  const providerValue = normalizeKey(rawProvider, map);
  const info = await getLocalMetaCached(providerValue, link);
  const ctx = await getLocalProviderContext(providerValue);
  const streamMod = await loadLocalVegaModule<{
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

  const episodesMod = await loadLocalVegaModule<{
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
      const epList = await withTimeout(
        episodesMod.getEpisodes({ url: group.episodesLink, providerContext: ctx }),
        10000,
        'Episodes'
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
    for (const group of linkGroups.slice(0, 4)) {
      if (group.directLinks && group.directLinks.length > 0) {
        const d = group.directLinks[0];
        if (d?.link) {
          targets.push({
            label: group.quality || group.title || d.title || 'HD',
            link: d.link,
            type: d.type || info.type || 'movie',
          });
        }
      } else if (group.episodesLink && episodesMod?.getEpisodes) {
        try {
          const epList = await withTimeout(
            episodesMod.getEpisodes({ url: group.episodesLink, providerContext: ctx }),
            9000,
            'Episodes'
          );
          if (epList[0]?.link) {
            targets.push({
              label: group.quality || group.title || 'HD',
              link: epList[0].link,
              type: info.type || 'movie',
            });
          }
        } catch {
          // ignore
        }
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

  const streamTimeout = NETMIRROR_FAMILY.has(providerValue) ? 24000 : 14000;
  const resolveTargetStreams = async (target: { label: string; link: string; type: string }) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), streamTimeout);
    try {
      const streams = await withTimeout(
        streamMod.getStream({
          link: target.link,
          type: target.type,
          signal: ctrl.signal,
          providerContext: ctx,
        }),
        streamTimeout + 500,
        `Stream (${providerValue})`
      );
      return { target, streams: Array.isArray(streams) ? streams : [] };
    } catch (err) {
      if (target.link.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(target.link) as { vegadrive?: string };
          if (parsed.vegadrive) {
            const fallbackStreams = await withTimeout(
              streamMod.getStream({
                link: parsed.vegadrive,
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
          // ignore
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
        : cleanQ &&
          cleanQ !== '0' &&
          cleanQ !== '0p' &&
          cleanQ.toLowerCase() !== 'unknown' &&
          !/^s\d+$/i.test(cleanQ) &&
          !/^episode\s*\d+$/i.test(cleanQ)
        ? cleanQ
        : '';
      const rawTargetLabel = (res.value.target.label || '').trim();
      const validTargetLabel =
        rawTargetLabel &&
        rawTargetLabel.toLowerCase() !== 'unknown' &&
        !/^episode\s*\d+$/i.test(rawTargetLabel)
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
    if (
      url.includes('ravok.buzz') ||
      url.includes('zephyrix') ||
      label.includes('zephyrflick') ||
      label.includes('multi-audio')
    ) {
      return 0;
    }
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

  return { releases: deduped, subtitles };
}
