import type { Request, Response } from 'express';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { movieBoxClient, STREAM_REFERER } from './moviebox.ts';

const execFileAsync = promisify(execFile);

let cachedHasFfmpeg: boolean | null = null;
export function hasFfmpegSupport(): boolean {
  if (cachedHasFfmpeg !== null) return cachedHasFfmpeg;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 2000 });
    cachedHasFfmpeg = true;
  } catch {
    cachedHasFfmpeg = false;
  }
  return cachedHasFfmpeg;
}

interface ProbeResult {
  duration: number;
  codec: string | null;
  width: number;
  height: number;
  expiresAt: number;
}
const PROBE_CACHE = new Map<string, ProbeResult>();

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  if (h.startsWith('fe80:') || h.startsWith('fc00:') || h.startsWith('fd')) return true;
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

function isAllowedProxyTarget(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return !isBlockedPrivateHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isBcdnHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'hakunaymatata.com' || host.endsWith('.hakunaymatata.com');
  } catch {
    return false;
  }
}

function isWebMovieBoxRequest(rawUrl: string, referer = ''): boolean {
  if (referer.toLowerCase().includes('officialmoviebox.com')) return true;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host.startsWith('bcdnxw.');
  } catch {
    return false;
  }
}

function isPresignedObjectUrl(rawUrl: string): boolean {
  return rawUrl.includes('X-Amz-Signature=') || rawUrl.includes('.r2.cloudflarestorage.com');
}

interface CachedImage {
  contentType: string;
  data: Buffer;
  expiresAt: number;
}

const IMAGE_CACHE = new Map<string, CachedImage>();
const MAX_IMAGE_CACHE = 400;
const IMAGE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_IMAGE_CONCURRENCY = 12;
let activeImageFetches = 0;
const imageFetchWaiters: Array<() => void> = [];

async function withImageSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeImageFetches >= MAX_IMAGE_CONCURRENCY) {
    await new Promise<void>((resolve) => imageFetchWaiters.push(resolve));
  }
  activeImageFetches++;
  try {
    return await fn();
  } finally {
    activeImageFetches--;
    const next = imageFetchWaiters.shift();
    if (next) next();
  }
}

export async function handleImageProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!rawUrl || !isAllowedProxyTarget(rawUrl)) {
    res.status(400).send('Invalid image URL');
    return;
  }

  const cached = IMAGE_CACHE.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    IMAGE_CACHE.delete(rawUrl);
    IMAGE_CACHE.set(rawUrl, cached);
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.send(cached.data);
    return;
  }

  try {
    const result = await withImageSlot(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        try {
          let upstream = await fetch(rawUrl, {
            signal: ctrl.signal,
            headers: {
              'User-Agent': movieBoxClient.getUserAgent(),
              Referer: STREAM_REFERER,
            },
          });
          if (upstream.status === 403 || upstream.status === 429) {
            upstream = await fetch(rawUrl, {
              signal: ctrl.signal,
              headers: {
                'User-Agent': BROWSER_UA,
              },
            });
          }
          if (!upstream.ok && rawUrl.includes('?x-oss-process=')) {
            const stripped = rawUrl.split('?')[0];
            upstream = await fetch(stripped, {
              signal: ctrl.signal,
              headers: {
                'User-Agent': BROWSER_UA,
              },
            });
          }
          if (!upstream.ok) {
            if (attempt === 0 && upstream.status >= 500) continue;
            return { status: upstream.status, contentType: 'text/plain', data: null as Buffer | null };
          }
          const contentType = upstream.headers.get('content-type') || 'image/jpeg';
          const buf = Buffer.from(await upstream.arrayBuffer());
          return { status: 200, contentType, data: buf };
        } catch {
          if (attempt === 1) throw new Error('Image fetch failed');
        } finally {
          clearTimeout(timer);
        }
      }
      throw new Error('Image fetch failed');
    });

    if (!result.data) {
      res.status(result.status).send('Image fetch failed');
      return;
    }
    if (result.data.byteLength > 0 && result.data.byteLength <= 3 * 1024 * 1024) {
      if (IMAGE_CACHE.size >= MAX_IMAGE_CACHE) {
        const oldest = IMAGE_CACHE.keys().next().value;
        if (oldest) IMAGE_CACHE.delete(oldest);
      }
      IMAGE_CACHE.set(rawUrl, {
        contentType: result.contentType,
        data: result.data,
        expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
      });
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.send(result.data);
  } catch {
    res.status(502).send('Image proxy error');
  }
}

function srtToVtt(srt: string): string {
  const clean = srt.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n');
  const converted = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return converted.startsWith('WEBVTT') ? converted : `WEBVTT\n\n${converted}`;
}

export async function handleSubtitleProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!rawUrl || !isAllowedProxyTarget(rawUrl)) {
    res.status(400).send('Invalid subtitle URL');
    return;
  }

  try {
    const upstream = await fetch(rawUrl, {
      headers: {
        'User-Agent': movieBoxClient.getUserAgent(),
      },
    });
    if (!upstream.ok) {
      res.status(upstream.status).send('Subtitle fetch failed');
      return;
    }
    const text = await upstream.text();
    const vtt = srtToVtt(text);
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(vtt);
  } catch {
    res.status(502).send('Subtitle proxy error');
  }
}

const VLC_UA = 'VLC/3.0.20 LibVLC/3.0.20';

function isMovieBoxHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host.endsWith('.hakunaymatata.com') ||
      host.endsWith('.aoneroom.com') ||
      host.endsWith('.inmoviebox.com') ||
      host.endsWith('.nodeobjects.com')
    );
  } catch {
    return false;
  }
}

function buildProxyUrl(targetUrl: string, cookie: string, referer: string, ua = ''): string {
  const params = new URLSearchParams({ url: targetUrl });
  if (cookie) params.set('cookie', cookie);
  if (referer) params.set('referer', referer);
  if (ua) params.set('ua', ua);
  return `/api/proxy/stream?${params.toString()}`;
}

/**
 * Builds a proxied URL while keeping DASH SegmentTemplate tokens like
 * $RepresentationID$, $Number%05d$, $Time$, $Bandwidth$ unencoded so dashjs
 * can perform template substitution cleanly.
 */
function buildDashTemplateProxyUrl(
  templateUrl: string,
  cookie: string,
  referer: string,
  ua = ''
): string {
  const tokens: string[] = [];
  const tokenized = templateUrl.replace(/\$(?:RepresentationID|Number|SubNumber|Time|Bandwidth)(?:%0\d+d)?\$/g, (m) => {
    const marker = `__DASHTPL_${tokens.length}__`;
    tokens.push(m);
    return marker;
  });

  let proxied = buildProxyUrl(tokenized, cookie, referer, ua);
  tokens.forEach((orig, idx) => {
    proxied = proxied.replace(`__DASHTPL_${idx}__`, orig);
  });
  return proxied;
}

function isJioCdnTarget(targetUrl: string): boolean {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    return host === 'cdn.jio.com' || host.endsWith('.cdn.jio.com');
  } catch {
    return false;
  }
}

function buildStreamHeaders(
  targetUrl: string,
  cookie: string,
  referer: string,
  rangeHeader?: string,
  uaOverride?: string | boolean
): Record<string, string> {
  const webMovieBox = isWebMovieBoxRequest(targetUrl, referer);
  const movieBoxHost = !webMovieBox && isMovieBoxHost(targetUrl);
  const jioCdn = isJioCdnTarget(targetUrl);
  const chosenUa = movieBoxHost
    ? movieBoxClient.getUserAgent()
    : typeof uaOverride === 'string' && uaOverride
    ? uaOverride
    : jioCdn
    ? 'PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7'
    : BROWSER_UA;

  const headers: Record<string, string> = {
    'User-Agent': chosenUa,
    Accept: '*/*',
  };
  // bcdn/hakunaymatata native app CDN returns HTTP 429 when Referer is sent;
  // Jio CDN rejects browser Origin/Referer headers (matching AnyFilmTV/api/proxy.js)
  if (!jioCdn && (webMovieBox || !isBcdnHost(targetUrl)) && !isPresignedObjectUrl(targetUrl)) {
    if (referer) {
      headers['Referer'] = referer;
      const isNativePlayerUa = chosenUa.toLowerCase().startsWith('playtv/');
      if (
        !movieBoxHost &&
        !isNativePlayerUa &&
        (targetUrl.toLowerCase().includes('.m3u8') || targetUrl.toLowerCase().includes('.ts'))
      ) {
        try {
          headers['Origin'] = new URL(referer).origin;
        } catch {
          // ignore invalid referer
        }
      }
    }
  }
  if (!isPresignedObjectUrl(targetUrl) && cookie && !cookie.toLowerCase().startsWith('error code:')) {
    headers['Cookie'] = cookie;
  }
  if (rangeHeader) {
    headers['Range'] = rangeHeader;
  }
  return headers;
}

function attachJioHdneaQueryIfNeeded(targetUrl: string, cookie: string): string {
  if (!cookie) return targetUrl;
  const match = cookie.match(/__hdnea__=[^\s&;"']+/);
  if (!match) return targetUrl;
  try {
    const u = new URL(targetUrl);
    if (!u.hostname.toLowerCase().endsWith('.cdn.jio.com')) return targetUrl;
    const cleaned = targetUrl
      .replace(/([?&])__hdnea__=[^&#]*(&?)/g, (_, p: string, trailing: string) =>
        p === '?' ? (trailing ? '?' : '') : trailing
      )
      .replace(/\?&/, '?')
      .replace(/[?&]$/, '');
    const sep = cleaned.includes('?') ? '&' : '?';
    return `${cleaned}${sep}${match[0]}`;
  } catch {
    return targetUrl;
  }
}

const REDIRECT_CACHE = new Map<string, { finalUrl: string; expiresAt: number }>();

async function fetchUpstream(
  url: string,
  headers: Record<string, string>,
  clientSignal: AbortSignal,
  method: 'GET' | 'HEAD' = 'GET',
  uaVariant = 'default'
): Promise<globalThis.Response> {
  const redirKey = `${uaVariant}:${url}`;
  let effectiveUrl = url;
  const redir = REDIRECT_CACHE.get(redirKey);
  if (redir && redir.expiresAt > Date.now()) {
    effectiveUrl = redir.finalUrl;
  } else if (redir) {
    REDIRECT_CACHE.delete(redirKey);
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (clientSignal.aborted) {
      throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    const connectCtrl = new AbortController();
    const timer = setTimeout(() => connectCtrl.abort(), 12000);
    const onClientAbort = () => connectCtrl.abort();
    clientSignal.addEventListener('abort', onClientAbort, { once: true });

    try {
      const res = await fetch(effectiveUrl, {
        method,
        headers,
        signal: connectCtrl.signal,
      });
      clearTimeout(timer);
      clientSignal.removeEventListener('abort', onClientAbort);
      const lowerReq = url.toLowerCase();
      const lowerRes = (res.url || '').toLowerCase();
      const isLiveManifest =
        lowerReq.includes('.m3u8') ||
        lowerRes.includes('.m3u8') ||
        lowerReq.includes('.mpd') ||
        lowerRes.includes('.mpd');
      if (!isLiveManifest && res.ok && res.url && res.url !== url && res.url.startsWith('http')) {
        if (REDIRECT_CACHE.size > 300) {
          const oldest = REDIRECT_CACHE.keys().next().value;
          if (oldest) REDIRECT_CACHE.delete(oldest);
        }
        REDIRECT_CACHE.set(redirKey, { finalUrl: res.url, expiresAt: Date.now() + 5 * 60 * 1000 });
      } else if (!res.ok && effectiveUrl !== url) {
        REDIRECT_CACHE.delete(redirKey);
        effectiveUrl = url;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      clientSignal.removeEventListener('abort', onClientAbort);
      lastErr = err;
      effectiveUrl = url;
      if (clientSignal.aborted) {
        throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      }
    }
  }
  throw lastErr;
}

export async function handleProbeProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const cookie = typeof req.query.cookie === 'string' ? req.query.cookie.trim() : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';

  if (!rawUrl || !isAllowedProxyTarget(rawUrl)) {
    res.status(400).json({ error: 'Invalid probe URL' });
    return;
  }

  const cacheKey = `${rawUrl}|${cookie}`;
  const cached = PROBE_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json({
      duration: cached.duration,
      codec: cached.codec,
      width: cached.width,
      height: cached.height,
    });
    return;
  }

  if (!hasFfmpegSupport()) {
    res.status(404).json({ error: 'Probe unavailable' });
    return;
  }

  try {
    const selfPort = Number(process.env.PORT || 3000);
    const localInput = `http://127.0.0.1:${selfPort}${buildProxyUrl(rawUrl, cookie, referer)}`;
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_name,width,height',
        '-of',
        'json',
        localInput,
      ],
      { timeout: 10000 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { duration?: string };
      streams?: Array<{ codec_name?: string; width?: number; height?: number }>;
    };
    const videoStream = parsed.streams?.find((s) => (s.width || 0) > 0) || parsed.streams?.[0];
    const duration = Number(parsed.format?.duration || 0) || 0;
    const result: ProbeResult = {
      duration,
      codec: videoStream?.codec_name || null,
      width: Number(videoStream?.width || 0) || 0,
      height: Number(videoStream?.height || 0) || 0,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    if (PROBE_CACHE.size > 120) {
      const oldest = PROBE_CACHE.keys().next().value;
      if (oldest) PROBE_CACHE.delete(oldest);
    }
    PROBE_CACHE.set(cacheKey, result);
    res.json({
      duration: result.duration,
      codec: result.codec,
      width: result.width,
      height: result.height,
    });
  } catch {
    res.status(502).json({ error: 'Probe failed' });
  }
}

interface CachedHlsSegment {
  status: number;
  contentType: string;
  data: Buffer;
  expiresAt: number;
}

const HLS_SEGMENT_CACHE = new Map<string, CachedHlsSegment>();
const HLS_SEGMENT_IN_FLIGHT = new Map<string, Promise<CachedHlsSegment | null>>();
const MAX_HLS_SEGMENT_CACHE = 32;
const MAX_HLS_SEGMENT_BYTES = 6 * 1024 * 1024;
const HLS_SEGMENT_TTL_MS = 90 * 1000;

function isHlsSegmentUrl(rawUrl: string): boolean {
  const clean = rawUrl.split('?')[0].split('#')[0].toLowerCase();
  return (
    clean.endsWith('.ts') ||
    clean.endsWith('.m4s') ||
    clean.endsWith('.woff2') ||
    clean.endsWith('.aac') ||
    clean.endsWith('.cmfv') ||
    clean.endsWith('.cmfa')
  );
}

function getCachedHlsSegment(key: string): CachedHlsSegment | null {
  const cached = HLS_SEGMENT_CACHE.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    HLS_SEGMENT_CACHE.delete(key);
    return null;
  }
  HLS_SEGMENT_CACHE.delete(key);
  HLS_SEGMENT_CACHE.set(key, cached);
  return cached;
}

function putCachedHlsSegment(key: string, entry: CachedHlsSegment) {
  if (entry.data.byteLength === 0 || entry.data.byteLength > MAX_HLS_SEGMENT_BYTES) return;
  if (HLS_SEGMENT_CACHE.size >= MAX_HLS_SEGMENT_CACHE) {
    const oldest = HLS_SEGMENT_CACHE.keys().next().value;
    if (oldest) HLS_SEGMENT_CACHE.delete(oldest);
  }
  HLS_SEGMENT_CACHE.set(key, entry);
}

async function fetchAndCacheHlsSegment(
  targetUrl: string,
  cookie: string,
  referer: string,
  customUa: string
): Promise<CachedHlsSegment | null> {
  const cacheKey = `${targetUrl}|${referer}|${customUa}`;
  const hit = getCachedHlsSegment(cacheKey);
  if (hit) return hit;

  const inflight = HLS_SEGMENT_IN_FLIGHT.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<CachedHlsSegment | null> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const webMovieBox = isWebMovieBoxRequest(targetUrl, referer);
      const forceMovieBoxUa = !webMovieBox && isMovieBoxHost(targetUrl);
      const jioCdn = isJioCdnTarget(targetUrl);
      const effectiveSegReferer = jioCdn ? '' : referer;
      const primaryUa = forceMovieBoxUa
        ? movieBoxClient.getUserAgent()
        : jioCdn
        ? customUa || 'PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7'
        : customUa || BROWSER_UA;
      const upstreamUrl = attachJioHdneaQueryIfNeeded(targetUrl, cookie);
      let upstream = await fetchUpstream(
        upstreamUrl,
        buildStreamHeaders(targetUrl, cookie, effectiveSegReferer, undefined, primaryUa),
        ctrl.signal,
        'GET',
        forceMovieBoxUa ? 'cronet' : jioCdn ? 'playtv-exo' : customUa ? 'custom' : 'browser'
      );
      if ((upstream.status === 403 || upstream.status === 406 || upstream.status === 428) && (webMovieBox || (!isBcdnHost(targetUrl) && !forceMovieBoxUa))) {
        const retryUa = jioCdn ? 'PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7' : VLC_UA;
        if (retryUa !== primaryUa) {
          upstream = await fetchUpstream(
            upstreamUrl,
            buildStreamHeaders(targetUrl, cookie, effectiveSegReferer, undefined, retryUa),
            ctrl.signal,
            'GET',
            jioCdn ? 'playtv-exo' : 'vlc'
          );
        }
        if (jioCdn && (upstream.status === 403 || upstream.status === 406) && referer) {
          upstream = await fetchUpstream(
            upstreamUrl,
            buildStreamHeaders(targetUrl, cookie, '', undefined, retryUa),
            ctrl.signal,
            'GET',
            'playtv-exo-noref'
          );
        }
      }
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        return null;
      }
      const len = Number(upstream.headers.get('content-length') || 0);
      if (len > MAX_HLS_SEGMENT_BYTES) {
        await upstream.body?.cancel().catch(() => {});
        return null;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > MAX_HLS_SEGMENT_BYTES) return null;
      const entry: CachedHlsSegment = {
        status: upstream.status,
        contentType: upstream.headers.get('content-type') || 'video/mp2t',
        data: buf,
        expiresAt: Date.now() + HLS_SEGMENT_TTL_MS,
      };
      putCachedHlsSegment(cacheKey, entry);
      return entry;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      HLS_SEGMENT_IN_FLIGHT.delete(cacheKey);
    }
  })();

  HLS_SEGMENT_IN_FLIGHT.set(cacheKey, task);
  return task;
}

function rewriteHlsPlaylistAndPrefetch(
  text: string,
  baseUrl: URL,
  cookie: string,
  referer: string,
  customUa: string
): string {
  const segmentUrls: string[] = [];
  const isMediaPlaylist = text.includes('#EXTINF:');

  const safeResolve = (rawTarget: string): string | null => {
    try {
      return new URL(rawTarget, baseUrl).toString();
    } catch {
      return null;
    }
  };

  const rewritten = text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (full, uri: string) => {
          const abs = safeResolve(uri);
          return abs ? `URI="${buildProxyUrl(abs, cookie, referer, customUa)}"` : full;
        });
      }
      const abs = safeResolve(trimmed);
      if (!abs) return line;
      if (isMediaPlaylist && !abs.toLowerCase().includes('.m3u8')) {
        segmentUrls.push(abs);
      }
      return buildProxyUrl(abs, cookie, referer, customUa);
    })
    .join('\n');

  // Lookahead prefetch latest live-edge segment in background so player gets instant hits without tripping origin limits
  if (isMediaPlaylist && segmentUrls.length > 0) {
    const targets = segmentUrls.slice(-1);
    for (const segUrl of targets) {
      const cacheKey = `${segUrl}|${referer}|${customUa}`;
      if (!getCachedHlsSegment(cacheKey) && !HLS_SEGMENT_IN_FLIGHT.has(cacheKey)) {
        void fetchAndCacheHlsSegment(segUrl, cookie, referer, customUa);
      }
    }
  }

  return rewritten;
}

export async function handleStreamProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const cookie = typeof req.query.cookie === 'string' ? req.query.cookie.trim() : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
  const customUa = typeof req.query.ua === 'string' ? req.query.ua.trim() : '';
  const transcode = typeof req.query.transcode === 'string' ? req.query.transcode.trim() : '';
  const startSec = Math.max(0, Number(req.query.start || 0) || 0);
  const maxHeight = Math.max(0, Number(req.query.maxHeight || 0) || 0);

  if (!rawUrl || !isAllowedProxyTarget(rawUrl)) {
    res.status(400).send('Invalid stream URL');
    return;
  }

  if (transcode === 'h264' && hasFfmpegSupport()) {
    const selfPort = Number(process.env.PORT || 3000);
    const localInput = `http://127.0.0.1:${selfPort}${buildProxyUrl(rawUrl, cookie, referer, customUa)}`;
    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '2',
      '-probesize',
      '262144',
      '-analyzeduration',
      '400000',
      '-fflags',
      '+nobuffer+discardcorrupt',
      '-flags',
      'low_delay',
      '-threads',
      '0',
    ];
    if (startSec > 0) {
      args.push('-ss', String(Math.floor(startSec)));
    }
    args.push('-i', localInput);
    const targetCrf = maxHeight > 0 && maxHeight <= 360 ? '30' : maxHeight > 0 && maxHeight <= 480 ? '27' : maxHeight > 0 && maxHeight <= 720 ? '24' : '22';
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-crf',
      targetCrf,
      '-g',
      '48',
      '-keyint_min',
      '24',
      '-sc_threshold',
      '0',
      '-pix_fmt',
      'yuv420p'
    );
    if (maxHeight > 0 && maxHeight < 1080) {
      args.push('-vf', `scale=-2:${maxHeight}`);
    }
    args.push(
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-ac',
      '2',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-frag_duration',
      '500000',
      '-f',
      'mp4',
      'pipe:1'
    );

    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        ff.kill('SIGKILL');
      } catch {
        // ignore
      }
    };
    res.on('close', cleanup);
    req.on('close', cleanup);

    res.status(200);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');

    ff.stdout.on('data', (chunk: Buffer) => {
      if (closed || res.writableEnded) return;
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once('drain', () => {
          if (!closed) ff.stdout.resume();
        });
      }
    });
    ff.stdout.on('end', () => {
      if (!res.writableEnded) res.end();
    });
    ff.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(502).send('Transcode failed');
      else if (!res.writableEnded) res.end();
    });
    ff.on('close', () => {
      if (!res.writableEnded) res.end();
    });
    return;
  }

  const reqMethod = req.method === 'HEAD' ? 'HEAD' : 'GET';
  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;

  // Serve cached/prefetched HLS live segment immediately without round-trip delay
  if (reqMethod === 'GET' && !rangeHeader && isHlsSegmentUrl(rawUrl)) {
    const segKey = `${rawUrl}|${referer}|${customUa}`;
    const cachedSeg = getCachedHlsSegment(segKey);
    if (cachedSeg) {
      res.status(cachedSeg.status);
      res.setHeader('Content-Type', cachedSeg.contentType);
      res.setHeader('Content-Length', String(cachedSeg.data.byteLength));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(cachedSeg.data);
      return;
    }
    const inflight = HLS_SEGMENT_IN_FLIGHT.get(segKey);
    if (inflight) {
      const awaited = await inflight;
      if (awaited) {
        res.status(awaited.status);
        res.setHeader('Content-Type', awaited.contentType);
        res.setHeader('Content-Length', String(awaited.data.byteLength));
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, max-age=120');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(awaited.data);
        return;
      }
    }
  }

  const controller = new AbortController();
  res.socket?.setNoDelay?.(true);
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const webMovieBox = isWebMovieBoxRequest(rawUrl, referer);
    const forceMovieBoxUa = !webMovieBox && isMovieBoxHost(rawUrl);
    const jioCdn = isJioCdnTarget(rawUrl);
    const primaryUa = forceMovieBoxUa
      ? movieBoxClient.getUserAgent()
      : jioCdn
      ? customUa || 'PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7'
      : customUa || BROWSER_UA;
    let effectiveUa = primaryUa;
    let effectiveReferer = jioCdn ? '' : referer;
    const upstreamTargetUrl = attachJioHdneaQueryIfNeeded(rawUrl, cookie);
    let upstream = await fetchUpstream(
      upstreamTargetUrl,
      buildStreamHeaders(rawUrl, cookie, effectiveReferer, rangeHeader, effectiveUa),
      controller.signal,
      reqMethod,
      forceMovieBoxUa ? 'cronet' : jioCdn ? 'playtv-exo' : customUa ? 'custom' : 'browser'
    );

    // Some IPTV / external hosts block Chromium/Cronet UA with 403/406/428; retry with VLC or Jio ExoPlayer UA
    if ((upstream.status === 403 || upstream.status === 406 || upstream.status === 428) && (webMovieBox || (!isBcdnHost(rawUrl) && !forceMovieBoxUa))) {
      const retryUa = jioCdn
        ? 'PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7'
        : VLC_UA;
      if (retryUa !== primaryUa) {
        effectiveUa = retryUa;
        upstream = await fetchUpstream(
          upstreamTargetUrl,
          buildStreamHeaders(rawUrl, cookie, effectiveReferer, rangeHeader, effectiveUa),
          controller.signal,
          reqMethod,
          jioCdn ? 'playtv-exo' : 'vlc'
        );
      }
      if (jioCdn && (upstream.status === 403 || upstream.status === 406) && effectiveReferer) {
        effectiveReferer = '';
        upstream = await fetchUpstream(
          upstreamTargetUrl,
          buildStreamHeaders(rawUrl, cookie, '', rangeHeader, effectiveUa),
          controller.signal,
          reqMethod,
          'playtv-exo-noref'
        );
      }
    }

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => 'Upstream stream error');
      res.status(upstream.status).send(errText.slice(0, 500));
      return;
    }

    const finalUrl = attachJioHdneaQueryIfNeeded(upstream.url || rawUrl, cookie);
    const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
    const contentLength = Number(upstream.headers.get('content-length') || 0);
    const isExplicitHls =
      finalUrl.toLowerCase().includes('.m3u8') ||
      rawUrl.toLowerCase().includes('.m3u8') ||
      contentType.includes('mpegurl');
    const isExplicitDash =
      finalUrl.toLowerCase().includes('.mpd') ||
      rawUrl.toLowerCase().includes('.mpd') ||
      contentType.includes('dash+xml');
    const maybeExtLessManifest =
      !isExplicitHls &&
      !isExplicitDash &&
      !finalUrl.toLowerCase().match(/\.(mp4|mkv|webm|ts|m4s|woff2|aac|mp3|png|jpg|jpeg|webp|key)(\?|$)/) &&
      (contentType.includes('text/plain') || contentType.includes('application/octet-stream') || contentType.includes('xml')) &&
      (contentLength === 0 || contentLength < 512 * 1024);

    const rewriteMpdDocument = (text: string): string => {
      const cleanFinalUrl = finalUrl.split(/[?#]/)[0];
      const manifestDir = cleanFinalUrl.slice(0, cleanFinalUrl.lastIndexOf('/') + 1);
      const hasSegmentTemplates = text.includes('<SegmentTemplate') || text.includes('<SegmentURL');
      const scopeBases: string[] = [manifestDir];
      const scopeHasBase: boolean[] = [false];

      const rewriteTagAttrs = (tag: string, baseForScope: string): string => {
        return tag.replace(
          /(initialization|media|sourceURL)=(["'])([^"']+)\2/g,
          (_, attr: string, quote: string, rawVal: string) => {
            const val = rawVal.replace(/&amp;/g, '&');
            let abs = val;
            try {
              abs = /^https?:\/\//i.test(val) ? val : new URL(val, baseForScope).toString();
            } catch {
              // keep val as-is if malformed template
            }
            const proxied = buildDashTemplateProxyUrl(abs, cookie, effectiveReferer, effectiveUa).replace(/&/g, '&amp;');
            return `${attr}=${quote}${proxied}${quote}`;
          }
        );
      };

      const out: string[] = [];
      let idx = 0;
      const len = text.length;

      while (idx < len) {
        const lt = text.indexOf('<', idx);
        if (lt === -1) {
          out.push(text.slice(idx));
          break;
        }
        if (lt > idx) {
          out.push(text.slice(idx, lt));
        }

        if (text.startsWith('<!--', lt)) {
          const endComment = text.indexOf('-->', lt + 4);
          const endIdx = endComment === -1 ? len : endComment + 3;
          out.push(text.slice(lt, endIdx));
          idx = endIdx;
          continue;
        }
        if (text.startsWith('<![CDATA[', lt)) {
          const endCdata = text.indexOf(']]>', lt + 9);
          const endIdx = endCdata === -1 ? len : endCdata + 3;
          out.push(text.slice(lt, endIdx));
          idx = endIdx;
          continue;
        }

        const gt = text.indexOf('>', lt + 1);
        if (gt === -1) {
          out.push(text.slice(lt));
          break;
        }

        const rawTag = text.slice(lt, gt + 1);
        const currentBase = scopeBases[scopeBases.length - 1] || manifestDir;

        if (rawTag.startsWith('<?') || rawTag.startsWith('<!')) {
          out.push(rawTag);
          idx = gt + 1;
          continue;
        }

        if (rawTag.startsWith('</')) {
          out.push(rawTag);
          if (scopeBases.length > 1) {
            scopeBases.pop();
            scopeHasBase.pop();
          }
          idx = gt + 1;
          continue;
        }

        const nameMatch = rawTag.match(/^<([A-Za-z0-9_:-]+)/);
        const tagName = nameMatch ? nameMatch[1] : '';
        const isSelfClosing = /\/\s*>$/.test(rawTag);

        if (tagName === 'BaseURL' && !isSelfClosing) {
          const closeIdx = text.indexOf('</BaseURL>', gt + 1);
          if (closeIdx !== -1) {
            const inner = text.slice(gt + 1, closeIdx).trim().replace(/&amp;/g, '&');
            let resolvedBase = currentBase;
            try {
              resolvedBase = /^https?:\/\//i.test(inner) ? inner : new URL(inner, currentBase).toString();
            } catch {
              resolvedBase = inner || currentBase;
            }
            const cleanNoQuery = resolvedBase.split(/[?#]/)[0].toLowerCase();
            const looksLikeMediaFile = /\.(mp4|m4s|m4v|m4a|cmfv|cmfa|ts|aac|mp3|mpd|m3u8)$/.test(cleanNoQuery);
            if (
              hasSegmentTemplates &&
              !looksLikeMediaFile &&
              !resolvedBase.endsWith('/') &&
              !resolvedBase.includes('?') &&
              !resolvedBase.includes('#')
            ) {
              resolvedBase = `${resolvedBase}/`;
            }

            if (!scopeHasBase[scopeHasBase.length - 1]) {
              scopeBases[scopeBases.length - 1] = resolvedBase;
              scopeHasBase[scopeHasBase.length - 1] = true;
            }

            if (hasSegmentTemplates && !looksLikeMediaFile) {
              idx = closeIdx + '</BaseURL>'.length;
              continue;
            }
            const proxiedBase = buildProxyUrl(resolvedBase, cookie, effectiveReferer, effectiveUa).replace(/&/g, '&amp;');
            out.push(`${rawTag}${proxiedBase}</BaseURL>`);
            idx = closeIdx + '</BaseURL>'.length;
            continue;
          }
        }

        out.push(rewriteTagAttrs(rawTag, currentBase));
        if (!isSelfClosing) {
          scopeBases.push(currentBase);
          scopeHasBase.push(false);
        }
        idx = gt + 1;
      }

      return out.join('');
    };

    // Rewrite HLS m3u8 / extensionless manifests cleanly
    if (isExplicitHls || maybeExtLessManifest) {
      if (maybeExtLessManifest && !isExplicitHls && upstream.body) {
        const reader = upstream.body.getReader();
        const first = await reader.read();
        const firstBuf = first.value ? Buffer.from(first.value) : Buffer.alloc(0);
        const firstStr = firstBuf.toString('utf8').replace(/^\uFEFF/, '').trimStart();
        const looksLikeHls = firstStr.startsWith('#EXTM3U');
        const looksLikeDash = firstStr.startsWith('<MPD') || (firstStr.startsWith('<?xml') && firstStr.includes('<MPD'));

        if (looksLikeHls || looksLikeDash) {
          const chunks: Buffer[] = [firstBuf];
          let totalLen = firstBuf.byteLength;
          while (!first.done && totalLen < 1024 * 1024) {
            const next = await reader.read();
            if (next.done) break;
            if (next.value) {
              const b = Buffer.from(next.value);
              chunks.push(b);
              totalLen += b.byteLength;
            }
          }
          const fullTxt = Buffer.concat(chunks).toString('utf8');
          if (looksLikeDash || fullTxt.includes('<MPD')) {
            res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.send(rewriteMpdDocument(fullTxt));
            return;
          }
          const baseUrl = new URL(finalUrl);
          const rewritten = rewriteHlsPlaylistAndPrefetch(fullTxt, baseUrl, cookie, effectiveReferer, effectiveUa);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.send(rewritten);
          return;
        }

        // Not an HLS or DASH manifest; pipe firstChunk + remainder cleanly
        res.status(upstream.status);
        res.setHeader('Content-Type', contentType);
        if (contentLength > 0) res.setHeader('Content-Length', String(contentLength));
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (firstBuf.byteLength > 0) res.write(firstBuf);
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          if (next.value && !res.writableEnded) {
            res.write(Buffer.from(next.value));
          }
        }
        if (!res.writableEnded) res.end();
        return;
      }

      const text = await upstream.text();
      const baseUrl = new URL(finalUrl);
      const rewritten = rewriteHlsPlaylistAndPrefetch(text, baseUrl, cookie, effectiveReferer, effectiveUa);

      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(rewritten);
      return;
    }

    // Rewrite DASH .mpd manifests so segments route through the proxy cleanly
    if (isExplicitDash) {
      const text = await upstream.text();
      res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(rewriteMpdDocument(text));
      return;
    }

    // Stream binary video (MP4, m4s, ts segments, etc.) with Range support and browser VOD caching
    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    if (upstream.headers.get('content-length')) {
      res.setHeader('Cache-Control', 'private, max-age=600');
    }
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (reqMethod === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nodeStream = Readable.fromWeb(upstream.body as any, { highWaterMark: 256 * 1024 });
    const cacheChunks: Buffer[] = [];
    let cacheBytes = 0;
    const canCacheSegment =
      reqMethod === 'GET' && !rangeHeader && isHlsSegmentUrl(rawUrl) && upstream.status === 200;

    if (canCacheSegment) {
      nodeStream.on('data', (chunk: Buffer) => {
        if (cacheBytes >= 0) {
          cacheBytes += chunk.byteLength;
          if (cacheBytes <= MAX_HLS_SEGMENT_BYTES) {
            cacheChunks.push(Buffer.from(chunk));
          } else {
            cacheBytes = -1;
            cacheChunks.length = 0;
          }
        }
      });
      nodeStream.on('end', () => {
        if (cacheBytes > 0 && cacheChunks.length > 0) {
          putCachedHlsSegment(`${rawUrl}|${referer}|${customUa}`, {
            status: upstream.status,
            contentType: upstream.headers.get('content-type') || 'video/mp2t',
            data: Buffer.concat(cacheChunks),
            expiresAt: Date.now() + HLS_SEGMENT_TTL_MS,
          });
        }
      });
    }

    res.on('close', () => {
      if (!res.writableEnded) {
        nodeStream.destroy();
      }
    });
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      if (!res.headersSent) res.end();
      return;
    }
    if (!res.headersSent) {
      res.status(502).send('Stream proxy error');
    } else {
      res.end();
    }
  }
}

export async function handleDownloadProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const filename =
    typeof req.query.filename === 'string' && req.query.filename.trim()
      ? req.query.filename.replace(/[^\w.\- ]+/g, '_')
      : 'netflex_video.mp4';
  const cookie = typeof req.query.cookie === 'string' ? req.query.cookie.trim() : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
  const transcode = typeof req.query.transcode === 'string' ? req.query.transcode.trim() : '';

  if (!rawUrl || !isAllowedProxyTarget(rawUrl)) {
    res.status(400).send('Invalid download URL');
    return;
  }

  const finalName = filename.endsWith('.mp4') ? filename : `${filename}.mp4`;

  if (transcode === 'h264' && hasFfmpegSupport()) {
    const selfPort = Number(process.env.PORT || 3000);
    const localInput = `http://127.0.0.1:${selfPort}${buildProxyUrl(rawUrl, cookie, referer)}`;
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      localInput,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1',
    ];
    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        ff.kill('SIGKILL');
      } catch {
        // ignore
      }
    };
    res.on('close', cleanup);
    req.on('close', cleanup);

    res.status(200);
    res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');

    ff.stdout.on('data', (chunk: Buffer) => {
      if (closed || res.writableEnded) return;
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once('drain', () => {
          if (!closed) ff.stdout.resume();
        });
      }
    });
    ff.stdout.on('end', () => {
      if (!res.writableEnded) res.end();
    });
    ff.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(502).send('Transcode download failed');
      else if (!res.writableEnded) res.end();
    });
    ff.on('close', () => {
      if (!res.writableEnded) res.end();
    });
    return;
  }

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const headers = buildStreamHeaders(rawUrl, cookie, referer, rangeHeader, false);

    const upstream = await fetchUpstream(rawUrl, headers, controller.signal);
    if (!upstream.ok || !upstream.body) {
      res.status(upstream.status || 502).send('Download failed');
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'video/mp4');
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }

    const reader = upstream.body.getReader();
    res.on('close', () => {
      if (!res.writableEnded) {
        reader.cancel().catch(() => {});
      }
    });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) {
        await new Promise<void>((resolve) => res.once('drain', resolve));
      }
    }
    res.end();
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      if (!res.headersSent) res.end();
      return;
    }
    if (!res.headersSent) {
      res.status(502).send('Download proxy error');
    } else {
      res.end();
    }
  }
}

const FRAME_CACHE = new Map<string, { data: Buffer; expiresAt: number }>();

export async function handleFrameProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const cookie = typeof req.query.cookie === 'string' ? req.query.cookie.trim() : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
  const ua = typeof req.query.ua === 'string' ? req.query.ua.trim() : '';
  const seekSecRaw = Number(req.query.t || 90);
  const seekSec = Number.isFinite(seekSecRaw) ? Math.max(5, Math.min(1200, Math.round(seekSecRaw))) : 90;

  if (!rawUrl || !isAllowedProxyTarget(rawUrl)) {
    res.status(400).send('Invalid video URL');
    return;
  }

  const cacheKey = `${rawUrl}|${seekSec}`;
  const cached = FRAME_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(cached.data);
    return;
  }

  if (!hasFfmpegSupport()) {
    res.status(404).send('Frame capture unavailable');
    return;
  }

  try {
    const selfPort = Number(process.env.PORT || 3000);
    const localInput = `http://127.0.0.1:${selfPort}${buildProxyUrl(rawUrl, cookie, referer, ua)}`;
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(seekSec),
      '-i',
      localInput,
      '-frames:v',
      '1',
      '-vf',
      'scale=640:-2',
      '-q:v',
      '4',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1',
    ];
    const buf = await new Promise<Buffer | null>((resolve) => {
      const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks: Buffer[] = [];
      let total = 0;
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        try {
          ff.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve(null);
      }, 9500);
      ff.stdout.on('data', (c: Buffer) => {
        total += c.byteLength;
        if (total <= 512 * 1024) chunks.push(c);
      });
      ff.on('error', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(null);
      });
      ff.on('close', (code) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null);
      });
    });

    if (!buf || buf.byteLength < 200) {
      res.status(404).send('Frame unavailable');
      return;
    }
    if (FRAME_CACHE.size >= 120) {
      const oldest = FRAME_CACHE.keys().next().value;
      if (oldest) FRAME_CACHE.delete(oldest);
    }
    FRAME_CACHE.set(cacheKey, { data: buf, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch {
    res.status(502).send('Frame capture error');
  }
}
