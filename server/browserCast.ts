import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Request, Response } from 'express';
import QRCode from 'qrcode';
import { getLanIpAddress } from './tvCast.ts';

export interface CastSubtitleInput {
  name: string;
  url: string;
}

export interface BrowserCastCommand {
  seq: number;
  action: 'play' | 'pause' | 'seek' | 'seekBy' | 'setVolume' | 'mute' | 'setSubtitle' | 'stop';
  positionSec?: number;
  deltaSec?: number;
  volume?: number;
  muted?: boolean;
  subtitleUrl?: string;
}

export interface BrowserCastSessionState {
  connected: boolean;
  mode: 'none' | 'browser';
  deviceName: string | null;
  title: string | null;
  streamUrl: string | null;
  receiverStreamUrl: string | null;
  format: 'hls' | 'mp4' | 'dash';
  subtitles: CastSubtitleInput[];
  activeSubUrl: string;
  isPlaying: boolean;
  isBuffering: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  receiverUrl: string | null;
  qrSvgDataUri: string | null;
  sessionToken: string | null;
  error: string | null;
  reconnecting: boolean;
  updatedAt: number;
  lastCommand?: BrowserCastCommand;
}

const VALID_ACTIONS = new Set([
  'play',
  'pause',
  'seek',
  'seekBy',
  'setVolume',
  'mute',
  'setSubtitle',
  'stop',
]);

let session: BrowserCastSessionState = createEmptyState();
const receiverSseClients = new Set<Response>();
const controllerSseClients = new Set<Response>();
let commandSeq = 0;

function createEmptyState(): BrowserCastSessionState {
  return {
    connected: false,
    mode: 'none',
    deviceName: null,
    title: null,
    streamUrl: null,
    receiverStreamUrl: null,
    format: 'hls',
    subtitles: [],
    activeSubUrl: '',
    isPlaying: false,
    isBuffering: false,
    positionSec: 0,
    durationSec: 0,
    volume: 1,
    muted: false,
    receiverUrl: null,
    qrSvgDataUri: null,
    sessionToken: null,
    error: null,
    reconnecting: false,
    updatedAt: Date.now(),
  };
}

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractCastToken(req: Request): string {
  const qToken = typeof req.query.token === 'string' ? req.query.token : '';
  if (qToken) return qToken.trim();
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const hdr = typeof req.headers['x-cast-token'] === 'string' ? req.headers['x-cast-token'] : '';
  return hdr.trim();
}

function validateSessionToken(req: Request): boolean {
  if (!session.sessionToken) return false;
  return constantTimeEquals(extractCastToken(req), session.sessionToken);
}

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    if (net.isIPv4(host)) {
      const [a, b] = host.split('.').map(Number);
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeCastStreamUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/proxy/stream') || trimmed.startsWith('/api/proxy/subtitle')) {
    return trimmed;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return `/api/cast/proxy?url=${encodeURIComponent(trimmed)}`;
  }
  return '';
}

function broadcastReceiver(eventName: string, payload: unknown) {
  const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of receiverSseClients) {
    try {
      res.write(chunk);
    } catch {
      receiverSseClients.delete(res);
    }
  }
}

function broadcastControllers() {
  const chunk = `data: ${JSON.stringify(session)}\n\n`;
  for (const res of controllerSseClients) {
    try {
      res.write(chunk);
    } catch {
      controllerSseClients.delete(res);
    }
  }
}

function resolveReceiverHtmlPath(): string {
  const p1 = path.resolve(process.cwd(), 'public', 'tv-receiver.html');
  if (fs.existsSync(p1)) return p1;
  return path.resolve(process.cwd(), 'android-src', 'assets', 'tv-receiver.html');
}

export function handleServeTvReceiver(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res
      .status(401)
      .type('text/html; charset=utf-8')
      .send('<h1>401 Unauthorized</h1><p>Valid Netflex Cast QR token required.</p>');
    return;
  }
  const htmlPath = resolveReceiverHtmlPath();
  if (!fs.existsSync(htmlPath)) {
    res.status(404).send('TV Receiver page missing');
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(htmlPath);
}

export async function handleCreateBrowserCastSession(req: Request, res: Response) {
  const body = (req.body || {}) as {
    title?: string;
    streamUrl?: string;
    format?: 'hls' | 'mp4' | 'dash';
    positionSec?: number;
    durationSec?: number;
    activeSubUrl?: string;
    subtitles?: CastSubtitleInput[];
  };
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 140) : 'Netflex Video';
  const rawStream = typeof body.streamUrl === 'string' ? body.streamUrl.trim() : '';
  const port = Number(process.env.PORT || 3000);
  const lanIp = getLanIpAddress();
  const reqHost = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${port}`;
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const baseOrigin = lanIp ? `http://${lanIp}:${port}` : `${proto}://${reqHost}`;

  const token = session.sessionToken || crypto.randomBytes(24).toString('hex');
  const receiverUrl = `${baseOrigin}/tv-receiver?token=${token}`;
  const qrSvg = await QRCode.toString(receiverUrl, {
    type: 'svg',
    margin: 2,
    width: 240,
    color: { dark: '#000000', light: '#ffffff' },
  });
  const qrSvgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`;

  const subtitles = Array.isArray(body.subtitles)
    ? body.subtitles
        .filter((s) => s && typeof s.url === 'string' && typeof s.name === 'string')
        .slice(0, 20)
    : [];

  session = {
    connected: true,
    mode: 'browser',
    deviceName: session.deviceName || 'Smart TV Web Browser',
    title,
    streamUrl: rawStream,
    receiverStreamUrl: normalizeCastStreamUrl(rawStream),
    format: body.format === 'mp4' || body.format === 'dash' ? body.format : 'hls',
    subtitles,
    activeSubUrl: typeof body.activeSubUrl === 'string' ? body.activeSubUrl : '',
    isPlaying: true,
    isBuffering: false,
    positionSec: Number.isFinite(Number(body.positionSec)) ? Math.max(0, Number(body.positionSec)) : 0,
    durationSec: Number.isFinite(Number(body.durationSec)) ? Math.max(0, Number(body.durationSec)) : 0,
    volume: session.volume ?? 1,
    muted: session.muted ?? false,
    receiverUrl,
    qrSvgDataUri,
    sessionToken: token,
    error: null,
    reconnecting: false,
    updatedAt: Date.now(),
  };

  broadcastReceiver('state', session);
  broadcastControllers();
  res.json(session);
}

export function handleGetCastState(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(session);
}

export function handleCastReceiverEvents(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: state\ndata: ${JSON.stringify(session)}\n\n`);
  receiverSseClients.add(res);

  const ping = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(ping);
      receiverSseClients.delete(res);
    }
  }, 15_000);

  req.on('close', () => {
    clearInterval(ping);
    receiverSseClients.delete(res);
  });
}

export function handleCastControllerEvents(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify(session)}\n\n`);
  controllerSseClients.add(res);

  req.on('close', () => {
    controllerSseClients.delete(res);
  });
}

export function handleCastCommand(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!VALID_ACTIONS.has(action)) {
    res.status(400).json({ error: 'Unsupported cast remote command' });
    return;
  }

  const cmd: BrowserCastCommand = {
    seq: ++commandSeq,
    action: action as BrowserCastCommand['action'],
    ...(Number.isFinite(Number(body.positionSec))
      ? { positionSec: Math.max(0, Number(body.positionSec)) }
      : {}),
    ...(Number.isFinite(Number(body.deltaSec)) ? { deltaSec: Number(body.deltaSec) } : {}),
    ...(Number.isFinite(Number(body.volume))
      ? { volume: Math.max(0, Math.min(1, Number(body.volume))) }
      : {}),
    ...(typeof body.muted === 'boolean' ? { muted: body.muted } : {}),
    ...(typeof body.subtitleUrl === 'string' ? { subtitleUrl: body.subtitleUrl } : {}),
  };

  session.lastCommand = cmd;
  session.updatedAt = Date.now();
  if (action === 'play') session.isPlaying = true;
  if (action === 'pause') session.isPlaying = false;
  if (action === 'seek' && typeof cmd.positionSec === 'number') session.positionSec = cmd.positionSec;
  if (action === 'seekBy' && typeof cmd.deltaSec === 'number') {
    session.positionSec = Math.max(0, session.positionSec + cmd.deltaSec);
  }
  if (action === 'setVolume' && typeof cmd.volume === 'number') {
    session.volume = cmd.volume;
    session.muted = cmd.volume <= 0.01;
  }
  if (action === 'mute' && typeof cmd.muted === 'boolean') session.muted = cmd.muted;
  if (action === 'setSubtitle' && typeof cmd.subtitleUrl === 'string') {
    session.activeSubUrl = cmd.subtitleUrl;
  }

  broadcastReceiver('command', cmd);

  if (action === 'stop') {
    const ended = createEmptyState();
    session = ended;
    for (const c of receiverSseClients) {
      try {
        c.end();
      } catch {
        // ignore
      }
    }
    receiverSseClients.clear();
  }

  broadcastControllers();
  res.json({ ok: true, state: session });
}

export function handleCastReport(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  if (typeof body.deviceName === 'string' && body.deviceName.trim()) {
    session.deviceName = body.deviceName.trim().slice(0, 60);
  }
  if (Number.isFinite(Number(body.positionSec))) {
    session.positionSec = Math.max(0, Number(body.positionSec));
  }
  if (Number.isFinite(Number(body.durationSec))) {
    session.durationSec = Math.max(0, Number(body.durationSec));
  }
  if (typeof body.isPlaying === 'boolean') session.isPlaying = body.isPlaying;
  if (typeof body.isBuffering === 'boolean') session.isBuffering = body.isBuffering;
  if (Number.isFinite(Number(body.volume))) {
    session.volume = Math.max(0, Math.min(1, Number(body.volume)));
  }
  if (typeof body.muted === 'boolean') session.muted = body.muted;
  if (typeof body.activeSubUrl === 'string') session.activeSubUrl = body.activeSubUrl;
  session.error = typeof body.error === 'string' && body.error.trim() ? body.error.trim().slice(0, 180) : null;
  session.updatedAt = Date.now();
  broadcastControllers();
  res.json({ ok: true });
}

export async function handleCastProxy(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!isSafePublicHttpUrl(targetUrl)) {
    res.status(400).json({ error: 'Unsafe or invalid cast stream URL' });
    return;
  }
  // Delegate safely to /api/proxy/stream format
  req.url = `/api/proxy/stream?url=${encodeURIComponent(targetUrl)}`;
  const { handleStreamProxy } = await import('./proxy.ts');
  return handleStreamProxy(req, res);
}

export async function handleCastSubtitle(req: Request, res: Response) {
  if (!validateSessionToken(req)) {
    res.status(401).json({ error: 'Invalid or missing cast token' });
    return;
  }
  const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!isSafePublicHttpUrl(targetUrl)) {
    res.status(400).json({ error: 'Unsafe or invalid subtitle URL' });
    return;
  }
  const { handleSubtitleProxy } = await import('./proxy.ts');
  req.query.url = targetUrl;
  return handleSubtitleProxy(req, res);
}
