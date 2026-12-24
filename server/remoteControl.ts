import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { DEFAULT_TV_PLAYLISTS } from './tv.ts';

export type AppPowerMode = 'online' | 'maintenance' | 'shutdown';

export interface AppFeatureFlags {
  liveTv: boolean;
  search: boolean;
  downloads: boolean;
  casting: boolean;
  dramachi: boolean;
}

export interface RemoteTvPlaylist {
  name: string;
  url: string;
}

export interface UpdatePopupConfig {
  enabled: boolean;
  version: string;
  minVersion?: string;
  title: string;
  message: string;
  downloadUrl: string;
  forceUpdate: boolean;
}

export interface PushNotificationPayload {
  id: string;
  title: string;
  message: string;
  url?: string;
  sentAt: number;
}

export interface TelegramJoinConfig {
  enabled: boolean;
  channelUrl: string;
  channelHandle: string;
  title: string;
  message: string;
}

export interface RemoteControlConfig {
  mode: AppPowerMode;
  maintenance: boolean;
  shutdown: boolean;
  title: string;
  message: string;
  etaText: string;
  announcement: string;
  externalControlUrl: string;
  updatePopup: UpdatePopupConfig;
  telegram: TelegramJoinConfig;
  pushNotification: PushNotificationPayload | null;
  features: AppFeatureFlags;
  tvPlaylists: RemoteTvPlaylist[];
  updatedAt: number;
  updatedBy: string;
}

export const PRIMARY_ADMIN_EMAIL = 'sukunadeveloper67@gmail.com';

export type AdminRole = 'owner' | 'admin';

interface AdminAccountRecord {
  email: string;
  role: AdminRole;
  passkeyHash?: string;
  addedAt: number;
  addedBy: string;
}

export interface PublicAdminAccount {
  email: string;
  role: AdminRole;
  hasPersonalCode: boolean;
  addedAt: number;
  addedBy: string;
}

interface StoredRemoteState {
  config: RemoteControlConfig;
  creatorPasskeyHash?: string;
  admins?: AdminAccountRecord[];
}

interface ActiveSession {
  expiresAt: number;
  email: string;
  role: AdminRole;
}

const STATE_DIR = path.resolve(process.cwd(), '.cache');
const STATE_FILE = path.join(STATE_DIR, 'netflex-remote-config.json');
const SESSION_SECRET = process.env.NETFLEX_CREATOR_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const DEFAULT_CONFIG: RemoteControlConfig = {
  mode: 'online',
  maintenance: false,
  shutdown: false,
  title: 'Scheduled Maintenance',
  message:
    'We are upgrading our streaming servers to deliver faster, smoother playback. Please check back shortly.',
  etaText: 'Back online shortly',
  announcement: '',
  externalControlUrl: '',
  updatePopup: {
    enabled: false,
    version: '3.0.0',
    minVersion: '',
    title: 'Update Required',
    message:
      'A new version of Netflex is available. Please download the latest APK to continue using the app.',
    downloadUrl: 'https://netflexappq.blogspot.com/?m=1',
    forceUpdate: true,
  },
  telegram: {
    enabled: true,
    channelUrl: 'https://t.me/NetFlex_in',
    channelHandle: '@NetFlex_in',
    title: 'Join Official Netflex Telegram',
    message:
      'Join our official Telegram channel @NetFlex_in for instant movie updates, server notices, and new APK releases.',
  },
  pushNotification: null,
  features: {
    liveTv: true,
    search: true,
    downloads: true,
    casting: true,
    dramachi: true,
  },
  tvPlaylists: DEFAULT_TV_PLAYLISTS.map((p) => ({ ...p })),
  updatedAt: Date.now(),
  updatedBy: PRIMARY_ADMIN_EMAIL,
};

let storedState: StoredRemoteState = {
  config: { ...DEFAULT_CONFIG },
  admins: [
    {
      email: PRIMARY_ADMIN_EMAIL,
      role: 'owner',
      addedAt: Date.now(),
      addedBy: 'system',
    },
  ],
};

const activeSessions = new Map<string, ActiveSession>();
const sseClients = new Set<Response>();
let externalSyncTimer: ReturnType<typeof setInterval> | null = null;

function normalizeAdminEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 160) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return null;
  return trimmed;
}

function ensurePrimaryAdmin() {
  const existing = Array.isArray(storedState.admins) ? storedState.admins : [];
  const cleaned: AdminAccountRecord[] = [];
  const seen = new Set<string>();

  let primaryRecord: AdminAccountRecord | null = null;
  for (const item of existing) {
    if (!item || typeof item !== 'object') continue;
    const email = normalizeAdminEmail(item.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const passkeyHash =
      typeof item.passkeyHash === 'string' && item.passkeyHash.includes(':')
        ? item.passkeyHash
        : undefined;
    const record: AdminAccountRecord = {
      email,
      role: email === PRIMARY_ADMIN_EMAIL ? 'owner' : 'admin',
      passkeyHash,
      addedAt: typeof item.addedAt === 'number' && item.addedAt > 0 ? item.addedAt : Date.now(),
      addedBy: typeof item.addedBy === 'string' && item.addedBy.trim() ? item.addedBy.trim().slice(0, 160) : PRIMARY_ADMIN_EMAIL,
    };
    if (email === PRIMARY_ADMIN_EMAIL) {
      primaryRecord = record;
    } else {
      cleaned.push(record);
    }
  }

  if (!primaryRecord) {
    primaryRecord = {
      email: PRIMARY_ADMIN_EMAIL,
      role: 'owner',
      passkeyHash: storedState.creatorPasskeyHash,
      addedAt: Date.now(),
      addedBy: 'system',
    };
  } else if (!primaryRecord.passkeyHash && storedState.creatorPasskeyHash) {
    primaryRecord.passkeyHash = storedState.creatorPasskeyHash;
  }

  storedState.admins = [primaryRecord, ...cleaned];
}

function loadStoredState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredRemoteState>;
      if (parsed && parsed.config) {
        storedState = {
          config: sanitizeConfig(parsed.config as unknown as Record<string, unknown>, DEFAULT_CONFIG),
          creatorPasskeyHash:
            typeof parsed.creatorPasskeyHash === 'string' && parsed.creatorPasskeyHash.includes(':')
              ? parsed.creatorPasskeyHash
              : undefined,
          admins: Array.isArray(parsed.admins) ? parsed.admins : undefined,
        };
      }
    }
  } catch {
    // ignore corrupted state file and use defaults
  }
  ensurePrimaryAdmin();
}

function persistStoredState() {
  ensurePrimaryAdmin();
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(storedState, null, 2), 'utf8');
  } catch {
    // ignore filesystem errors
  }
}

function getPublicAdmins(): PublicAdminAccount[] {
  ensurePrimaryAdmin();
  return (storedState.admins || []).map((a) => ({
    email: a.email,
    role: a.role,
    hasPersonalCode: Boolean(a.passkeyHash),
    addedAt: a.addedAt,
    addedBy: a.addedBy,
  }));
}

function sanitizeText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function sanitizeSafeActionUrl(raw: unknown, fallback: string, allowRelative = true): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return fallback;
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'tg:') {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function isBlockedPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVer = net.isIP(lower);
  if (ipVer === 4) {
    const octets = lower.split('.').map(Number);
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function validateExternalControlUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid external control URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('External control URL must use http:// or https://.');
  }
  if (isBlockedPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Private or localhost URLs are not allowed for external sync.');
  }
  return parsed.toString();
}

function resolveMode(raw: Record<string, unknown>, base: RemoteControlConfig): AppPowerMode {
  if (typeof raw.mode === 'string') {
    const m = raw.mode.trim().toLowerCase();
    if (m === 'on' || m === 'online' || m === 'active' || m === 'live') return 'online';
    if (m === 'maintenance' || m === 'maint' || m === 'paused') return 'maintenance';
    if (m === 'shutdown' || m === 'off' || m === 'down' || m === 'closed') return 'shutdown';
  }
  if (raw.shutdown === true || raw.shutdown === 'true' || raw.shutdown === '1') return 'shutdown';
  if (raw.maintenance === true || raw.maintenance === 'true' || raw.maintenance === '1') return 'maintenance';
  if (raw.maintenance === false && raw.shutdown !== true) return 'online';
  if (raw.shutdown === false && raw.maintenance !== true) return 'online';
  return base.mode;
}

function sanitizeConfig(
  raw: Record<string, unknown>,
  base: RemoteControlConfig
): RemoteControlConfig {
  const mode = resolveMode(raw, base);
  const maintDefaultTitle = 'Scheduled Maintenance';
  const maintDefaultMsg =
    'We are upgrading our streaming servers to deliver faster, smoother playback. Please check back shortly.';
  const shutdownDefaultTitle = 'Server Temporarily Stopped';
  const shutdownDefaultMsg =
    'Netflex servers have been stopped by the administrator. Please check back later.';

  const defaultTitle = mode === 'shutdown' ? shutdownDefaultTitle : maintDefaultTitle;
  const defaultMsg = mode === 'shutdown' ? shutdownDefaultMsg : maintDefaultMsg;

  const prevUpdate = base.updatePopup || DEFAULT_CONFIG.updatePopup;
  const rawUpdate =
    raw.updatePopup && typeof raw.updatePopup === 'object'
      ? (raw.updatePopup as Record<string, unknown>)
      : {};

  const prevTg = base.telegram || DEFAULT_CONFIG.telegram;
  const rawTg =
    raw.telegram && typeof raw.telegram === 'object'
      ? (raw.telegram as Record<string, unknown>)
      : {};

  const rawFeat =
    raw.features && typeof raw.features === 'object'
      ? (raw.features as Record<string, unknown>)
      : {};

  let externalUrl = base.externalControlUrl;
  if (typeof raw.externalControlUrl === 'string') {
    externalUrl = raw.externalControlUrl.trim()
      ? validateExternalControlUrl(raw.externalControlUrl)
      : '';
  }

  let tvPlaylists =
    base.tvPlaylists && base.tvPlaylists.length > 0
      ? base.tvPlaylists
      : DEFAULT_TV_PLAYLISTS.map((p) => ({ ...p }));
  if (Array.isArray(raw.tvPlaylists)) {
    const cleaned: RemoteTvPlaylist[] = [];
    const seenUrls = new Set<string>();
    for (const item of raw.tvPlaylists) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const name = sanitizeText(obj.name, 60);
      const url = typeof obj.url === 'string' ? obj.url.trim().slice(0, 500) : '';
      const validScheme =
        url === 'builtin://verified-tv' || url.startsWith('https://') || url.startsWith('http://');
      if (name && validScheme && !seenUrls.has(url)) {
        seenUrls.add(url);
        cleaned.push({ name, url });
        if (cleaned.length >= 25) break;
      }
    }
    if (cleaned.length > 0) {
      tvPlaylists = cleaned;
    }
  }

  const incomingTitle = typeof raw.title === 'string' ? sanitizeText(raw.title, 100) : '';
  const incomingMsg = typeof raw.message === 'string' ? sanitizeText(raw.message, 400) : '';
  const isDefaultTitle =
    !incomingTitle ||
    incomingTitle === maintDefaultTitle ||
    incomingTitle === shutdownDefaultTitle ||
    incomingTitle === 'Service Temporarily Shut Down';
  const isDefaultMsg =
    !incomingMsg ||
    incomingMsg === maintDefaultMsg ||
    incomingMsg === shutdownDefaultMsg ||
    incomingMsg === 'Netflex has been shut down by the administrator. Please check back later.';

  const resolvedTitle =
    mode !== base.mode && isDefaultTitle
      ? defaultTitle
      : incomingTitle || (mode !== base.mode ? defaultTitle : base.title);

  const resolvedMessage =
    mode !== base.mode && isDefaultMsg
      ? defaultMsg
      : incomingMsg || (mode !== base.mode ? defaultMsg : base.message);

  return {
    mode,
    maintenance: mode === 'maintenance',
    shutdown: mode === 'shutdown',
    title: resolvedTitle,
    message: resolvedMessage,
    etaText:
      typeof raw.etaText === 'string' ? sanitizeText(raw.etaText, 80) : base.etaText,
    announcement:
      typeof raw.announcement === 'string'
        ? sanitizeText(raw.announcement, 200)
        : base.announcement,
    externalControlUrl: externalUrl,
    updatePopup: {
      enabled:
        typeof rawUpdate.enabled === 'boolean' ? rawUpdate.enabled : prevUpdate.enabled,
      version:
        typeof rawUpdate.version === 'string' && rawUpdate.version.trim()
          ? sanitizeText(rawUpdate.version, 32)
          : prevUpdate.version,
      minVersion:
        typeof rawUpdate.minVersion === 'string'
          ? sanitizeText(rawUpdate.minVersion, 32)
          : prevUpdate.minVersion || '',
      title:
        typeof rawUpdate.title === 'string' && rawUpdate.title.trim()
          ? sanitizeText(rawUpdate.title, 100)
          : prevUpdate.title,
      message:
        typeof rawUpdate.message === 'string' && rawUpdate.message.trim()
          ? sanitizeText(rawUpdate.message, 400)
          : prevUpdate.message,
      downloadUrl:
        typeof rawUpdate.downloadUrl === 'string'
          ? sanitizeSafeActionUrl(rawUpdate.downloadUrl, prevUpdate.downloadUrl, true)
          : prevUpdate.downloadUrl,
      forceUpdate:
        typeof rawUpdate.forceUpdate === 'boolean'
          ? rawUpdate.forceUpdate
          : prevUpdate.forceUpdate,
    },
    pushNotification: (() => {
      if (raw.pushNotification === null) return null;
      if (raw.pushNotification && typeof raw.pushNotification === 'object') {
        const pn = raw.pushNotification as Record<string, unknown>;
        const title = sanitizeText(pn.title, 100);
        const message = sanitizeText(pn.message, 320);
        if (title || message) {
          const safeUrl =
            typeof pn.url === 'string' && pn.url.trim()
              ? sanitizeSafeActionUrl(pn.url, '', true)
              : '';
          return {
            id: typeof pn.id === 'string' && pn.id.trim() ? sanitizeText(pn.id, 64) : `notif-${Date.now()}`,
            title: title || 'New Notification',
            message: message || '',
            ...(safeUrl ? { url: safeUrl } : {}),
            sentAt: typeof pn.sentAt === 'number' && Number.isFinite(pn.sentAt) ? pn.sentAt : Date.now(),
          };
        }
      }
      return base.pushNotification || null;
    })(),
    telegram: {
      enabled:
        typeof rawTg.enabled === 'boolean' ? rawTg.enabled : prevTg.enabled,
      channelUrl:
        typeof rawTg.channelUrl === 'string'
          ? sanitizeSafeActionUrl(rawTg.channelUrl, prevTg.channelUrl, false)
          : prevTg.channelUrl,
      channelHandle:
        typeof rawTg.channelHandle === 'string' && rawTg.channelHandle.trim()
          ? sanitizeText(rawTg.channelHandle, 60)
          : prevTg.channelHandle,
      title:
        typeof rawTg.title === 'string' && rawTg.title.trim()
          ? sanitizeText(rawTg.title, 100)
          : prevTg.title,
      message:
        typeof rawTg.message === 'string' && rawTg.message.trim()
          ? sanitizeText(rawTg.message, 320)
          : prevTg.message,
    },
    features: {
      liveTv: typeof rawFeat.liveTv === 'boolean' ? rawFeat.liveTv : base.features.liveTv,
      search: typeof rawFeat.search === 'boolean' ? rawFeat.search : base.features.search,
      downloads:
        typeof rawFeat.downloads === 'boolean' ? rawFeat.downloads : base.features.downloads,
      casting: typeof rawFeat.casting === 'boolean' ? rawFeat.casting : base.features.casting,
      dramachi: typeof rawFeat.dramachi === 'boolean' ? rawFeat.dramachi : base.features.dramachi,
    },
    tvPlaylists,
    updatedAt: Date.now(),
    updatedBy:
      typeof raw.updatedBy === 'string' && raw.updatedBy.trim()
        ? sanitizeText(raw.updatedBy, 120)
        : PRIMARY_ADMIN_EMAIL,
  };
}

function hashPasskey(passkey: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passkey, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasskeyAgainstHash(passkey: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;
  try {
    const derived = crypto.scryptSync(passkey, salt, 32);
    const expected = Buffer.from(hexDigest, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function getEnvCreatorKey(): string {
  return (process.env.NETFLEX_CREATOR_KEY || '').trim();
}

export function isCreatorKeyConfigured(): boolean {
  ensurePrimaryAdmin();
  const hasAdminPasskey = (storedState.admins || []).some((a) => Boolean(a.passkeyHash));
  return Boolean(getEnvCreatorKey() || storedState.creatorPasskeyHash || hasAdminPasskey);
}

function verifyCreatorKey(candidate: string): boolean {
  const clean = candidate.trim();
  if (!clean) return false;
  const envKey = getEnvCreatorKey();
  if (envKey) {
    const a = Buffer.from(clean, 'utf8');
    const b = Buffer.from(envKey, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  if (storedState.creatorPasskeyHash) {
    return verifyPasskeyAgainstHash(clean, storedState.creatorPasskeyHash);
  }
  return false;
}

function issueSessionToken(email: string, role: AdminRole): string {
  const nonce = crypto.randomBytes(24).toString('hex');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(nonce).digest('hex');
  const token = `${nonce}.${sig}`;
  activeSessions.set(token, {
    expiresAt: Date.now() + SESSION_TTL_MS,
    email,
    role,
  });
  if (activeSessions.size > 200) {
    const now = Date.now();
    for (const [k, s] of activeSessions.entries()) {
      if (s.expiresAt < now) activeSessions.delete(k);
    }
  }
  return token;
}

function verifySessionToken(token: string): ActiveSession | null {
  const clean = token.trim();
  if (!clean) return null;
  const session = activeSessions.get(clean);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(clean);
    return null;
  }
  return session;
}

function resolveAuthenticatedSession(req: Request): { email: string; role: AdminRole } | null {
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const bearerVal = auth.slice(7).trim();
    const session = verifySessionToken(bearerVal);
    if (session) {
      return { email: session.email, role: session.role };
    }
    if (verifyCreatorKey(bearerVal)) {
      return { email: PRIMARY_ADMIN_EMAIL, role: 'owner' };
    }
  }
  const headerKey = typeof req.headers['x-creator-key'] === 'string' ? req.headers['x-creator-key'] : '';
  if (headerKey && verifyCreatorKey(headerVal(headerKey))) {
    return { email: PRIMARY_ADMIN_EMAIL, role: 'owner' };
  }
  const queryKey = typeof req.query.key === 'string' ? req.query.key : '';
  if (queryKey && verifyCreatorKey(queryKey)) {
    return { email: PRIMARY_ADMIN_EMAIL, role: 'owner' };
  }
  return null;
}

export function isAuthorizedCreatorRequest(req: Request): boolean {
  return Boolean(resolveAuthenticatedSession(req));
}

function headerVal(v: string): string {
  return v.trim();
}

export function requireCreatorAuth(req: Request, res: Response, next: NextFunction) {
  if (!isCreatorKeyConfigured()) {
    res.status(403).json({
      error: 'Creator passkey not claimed yet. Open Creator Control setup to create your passkey.',
      needsSetup: true,
    });
    return;
  }
  const session = resolveAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({
      error: 'Unauthorized creator request. Provide a valid Bearer token or ?key=<creator_key>.',
    });
    return;
  }
  res.locals.adminSession = session;
  next();
}

function broadcastConfigUpdate() {
  const payload = `data: ${JSON.stringify(storedState.config)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

export function getPublicAppStatus(): RemoteControlConfig {
  return storedState.config;
}

export function applyRemoteUpdate(
  raw: Record<string, unknown>,
  updatedBy = PRIMARY_ADMIN_EMAIL
): RemoteControlConfig {
  const next = sanitizeConfig({ ...raw, updatedBy }, storedState.config);
  storedState.config = next;
  persistStoredState();
  ensureExternalSyncSchedule();
  broadcastConfigUpdate();
  return next;
}

async function syncFromExternalControlUrl(): Promise<RemoteControlConfig | null> {
  const target = storedState.config.externalControlUrl;
  if (!target) return null;
  const validated = validateExternalControlUrl(target);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(validated, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'NetflexRemoteControl/2.0' },
    });
    if (!res.ok) {
      throw new Error(`External control URL returned HTTP ${res.status}`);
    }
    const text = await res.text();
    if (text.length > 65536) {
      throw new Error('External control JSON payload exceeds 64KB limit.');
    }
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('External control JSON must be an object.');
    }
    const prev = storedState.config;
    const candidate = sanitizeConfig(
      { ...parsed, externalControlUrl: prev.externalControlUrl, updatedBy: 'external-url' },
      prev
    );
    const changed =
      candidate.mode !== prev.mode ||
      candidate.title !== prev.title ||
      candidate.message !== prev.message ||
      candidate.etaText !== prev.etaText ||
      candidate.announcement !== prev.announcement ||
      JSON.stringify(candidate.updatePopup) !== JSON.stringify(prev.updatePopup) ||
      JSON.stringify(candidate.telegram) !== JSON.stringify(prev.telegram) ||
      JSON.stringify(candidate.features) !== JSON.stringify(prev.features);
    if (changed) {
      storedState.config = candidate;
      persistStoredState();
      broadcastConfigUpdate();
    }
    return storedState.config;
  } finally {
    clearTimeout(timer);
  }
}

function ensureExternalSyncSchedule() {
  if (externalSyncTimer) {
    clearInterval(externalSyncTimer);
    externalSyncTimer = null;
  }
  if (storedState.config.externalControlUrl) {
    externalSyncTimer = setInterval(() => {
      void syncFromExternalControlUrl().catch(() => {});
    }, 30_000);
  }
}

// Express Route Handlers
export function handleGetAppStatus(_req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getPublicAppStatus());
}

export function handleLiveStatusSse(req: Request, res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify(storedState.config)}\n\n`);
  sseClients.add(res);

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
}

export function handleCreatorAuthInfo(_req: Request, res: Response) {
  ensurePrimaryAdmin();
  res.json({
    configured: isCreatorKeyConfigured(),
    envManaged: Boolean(getEnvCreatorKey()),
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    adminCount: (storedState.admins || []).length,
  });
}

export function handleCreatorSetup(req: Request, res: Response) {
  if (isCreatorKeyConfigured()) {
    res.status(403).json({
      error: 'Creator passkey is already configured. Please sign in instead.',
    });
    return;
  }
  const passkey = typeof req.body?.passkey === 'string' ? req.body.passkey.trim() : '';
  if (passkey.length < 6 || passkey.length > 128) {
    res.status(400).json({ error: 'Choose a passkey between 6 and 128 characters.' });
    return;
  }
  const hashed = hashPasskey(passkey);
  storedState.creatorPasskeyHash = hashed;
  ensurePrimaryAdmin();
  const primary = (storedState.admins || []).find((a) => a.email === PRIMARY_ADMIN_EMAIL);
  if (primary) {
    primary.passkeyHash = hashed;
  }
  persistStoredState();
  const token = issueSessionToken(PRIMARY_ADMIN_EMAIL, 'owner');
  res.json({
    ok: true,
    token,
    admin: { email: PRIMARY_ADMIN_EMAIL, role: 'owner' },
    config: storedState.config,
  });
}

export function handleCreatorLogin(req: Request, res: Response) {
  if (!isCreatorKeyConfigured()) {
    res.status(403).json({
      error: 'Creator passkey is not set yet. Complete initial setup first.',
      needsSetup: true,
    });
    return;
  }
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const passkey = typeof req.body?.passkey === 'string' ? req.body.passkey : '';

  if (!passkey.trim()) {
    res.status(400).json({ error: 'Enter your Creator Code or Admin Code.' });
    return;
  }

  ensurePrimaryAdmin();
  const masterValid = verifyCreatorKey(passkey);
  if (rawEmail) {
    const email = normalizeAdminEmail(rawEmail);
    if (!email) {
      res.status(400).json({ error: 'Enter a valid admin email address.' });
      return;
    }
    const admin = (storedState.admins || []).find((a) => a.email === email);
    if (!admin) {
      if (masterValid) {
        const token = issueSessionToken(email, 'owner');
        res.json({
          ok: true,
          token,
          admin: { email, role: 'owner' },
          config: storedState.config,
        });
        return;
      }
      res.status(401).json({
        error: `Email "${email}" is not registered in AdminNet. Use the Master Creator Code or add this email in Admins & Access.`,
      });
      return;
    }
    const personalValid = Boolean(
      admin.passkeyHash && verifyPasskeyAgainstHash(passkey.trim(), admin.passkeyHash)
    );
    if (!personalValid && !masterValid) {
      res.status(401).json({ error: 'Incorrect creator or admin code for this email.' });
      return;
    }
    const token = issueSessionToken(admin.email, admin.role);
    res.json({
      ok: true,
      token,
      admin: { email: admin.email, role: admin.role },
      config: storedState.config,
    });
    return;
  }

  if (!masterValid) {
    res.status(401).json({
      error: 'Incorrect Creator Code. If using a personal Admin Code, enter your admin email too.',
    });
    return;
  }
  const token = issueSessionToken(PRIMARY_ADMIN_EMAIL, 'owner');
  res.json({
    ok: true,
    token,
    admin: { email: PRIMARY_ADMIN_EMAIL, role: 'owner' },
    config: storedState.config,
  });
}

export function handleCreatorMe(req: Request, res: Response) {
  const session = (res.locals.adminSession as { email: string; role: AdminRole } | undefined) ||
    resolveAuthenticatedSession(req) || { email: PRIMARY_ADMIN_EMAIL, role: 'owner' as AdminRole };
  res.json({
    email: session.email,
    role: session.role,
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    envManaged: Boolean(getEnvCreatorKey()),
  });
}

export function handleListAdmins(req: Request, res: Response) {
  const session = (res.locals.adminSession as { email: string; role: AdminRole } | undefined) ||
    resolveAuthenticatedSession(req) || { email: PRIMARY_ADMIN_EMAIL, role: 'owner' as AdminRole };
  res.json({
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    currentAdminEmail: session.email,
    admins: getPublicAdmins(),
  });
}

export function handleAddAdmin(req: Request, res: Response) {
  const session = (res.locals.adminSession as { email: string; role: AdminRole } | undefined) ||
    resolveAuthenticatedSession(req) || { email: PRIMARY_ADMIN_EMAIL, role: 'owner' as AdminRole };

  const email = normalizeAdminEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Provide a valid admin email address.' });
    return;
  }
  const passkey = typeof req.body?.passkey === 'string' ? req.body.passkey.trim() : '';
  if (passkey.length < 6 || passkey.length > 128) {
    res.status(400).json({ error: 'Admin access code must be between 6 and 128 characters.' });
    return;
  }

  ensurePrimaryAdmin();
  const list = storedState.admins || [];
  const existing = list.find((a) => a.email === email);
  const hashed = hashPasskey(passkey);

  if (existing) {
    existing.passkeyHash = hashed;
    existing.addedBy = session.email;
  } else {
    list.push({
      email,
      role: email === PRIMARY_ADMIN_EMAIL ? 'owner' : 'admin',
      passkeyHash: hashed,
      addedAt: Date.now(),
      addedBy: session.email,
    });
  }
  storedState.admins = list;
  persistStoredState();
  res.json({
    ok: true,
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    currentAdminEmail: session.email,
    admins: getPublicAdmins(),
  });
}

export function handleRemoveAdmin(req: Request, res: Response) {
  const session = (res.locals.adminSession as { email: string; role: AdminRole } | undefined) ||
    resolveAuthenticatedSession(req) || { email: PRIMARY_ADMIN_EMAIL, role: 'owner' as AdminRole };

  const rawEmail = req.body?.email ?? req.query?.email;
  const email = normalizeAdminEmail(rawEmail);
  if (!email) {
    res.status(400).json({ error: 'Provide a valid admin email address to remove.' });
    return;
  }
  if (email === PRIMARY_ADMIN_EMAIL) {
    res.status(400).json({
      error: `Primary owner admin (${PRIMARY_ADMIN_EMAIL}) cannot be removed.`,
    });
    return;
  }
  if (email === session.email) {
    res.status(400).json({ error: 'You cannot remove the currently signed-in admin account.' });
    return;
  }

  ensurePrimaryAdmin();
  const prevLen = (storedState.admins || []).length;
  storedState.admins = (storedState.admins || []).filter((a) => a.email !== email);
  if (storedState.admins.length === prevLen) {
    res.status(404).json({ error: `Admin "${email}" not found.` });
    return;
  }

  for (const [tok, sess] of activeSessions.entries()) {
    if (sess.email === email) {
      activeSessions.delete(tok);
    }
  }

  persistStoredState();
  res.json({
    ok: true,
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    currentAdminEmail: session.email,
    admins: getPublicAdmins(),
  });
}

export function handleCreatorPowerAction(
  forcedMode?: AppPowerMode
) {
  return (req: Request, res: Response) => {
    try {
      const merged: Record<string, unknown> = {
        ...(typeof req.body === 'object' && req.body ? req.body : {}),
      };
      if (typeof req.query.title === 'string') merged.title = req.query.title;
      if (typeof req.query.message === 'string') merged.message = req.query.message;
      if (typeof req.query.eta === 'string') merged.etaText = req.query.eta;
      if (typeof req.query.etaText === 'string') merged.etaText = req.query.etaText;
      if (typeof req.query.announcement === 'string') merged.announcement = req.query.announcement;
      if (typeof req.query.state === 'string') merged.mode = req.query.state;
      if (typeof req.query.mode === 'string') merged.mode = req.query.mode;
      if (forcedMode) merged.mode = forcedMode;

      const actor =
        (res.locals.adminSession as { email: string } | undefined)?.email ||
        resolveAuthenticatedSession(req)?.email ||
        PRIMARY_ADMIN_EMAIL;
      const updated = applyRemoteUpdate(merged, actor);
      res.json({
        ok: true,
        mode: updated.mode,
        config: updated,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to apply creator update',
      });
    }
  };
}

export async function handleCreatorSyncExternal(_req: Request, res: Response) {
  try {
    const synced = await syncFromExternalControlUrl();
    if (!synced) {
      res.status(400).json({ error: 'No externalControlUrl is configured.' });
      return;
    }
    res.json({ ok: true, config: synced });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to sync external control URL',
    });
  }
}

export function handleCreatorChangePasskey(req: Request, res: Response) {
  const session = (res.locals.adminSession as { email: string; role: AdminRole } | undefined) ||
    resolveAuthenticatedSession(req) || { email: PRIMARY_ADMIN_EMAIL, role: 'owner' as AdminRole };
  const newPasskey = typeof req.body?.newPasskey === 'string' ? req.body.newPasskey.trim() : '';
  if (newPasskey.length < 6 || newPasskey.length > 128) {
    res.status(400).json({ error: 'Choose a new passkey between 6 and 128 characters.' });
    return;
  }
  const hashed = hashPasskey(newPasskey);
  ensurePrimaryAdmin();
  if (!getEnvCreatorKey() && session.email === PRIMARY_ADMIN_EMAIL) {
    storedState.creatorPasskeyHash = hashed;
  }
  const record = (storedState.admins || []).find((a) => a.email === session.email);
  if (record) {
    record.passkeyHash = hashed;
  }
  persistStoredState();
  activeSessions.clear();
  const token = issueSessionToken(session.email, session.role);
  res.json({ ok: true, token, config: storedState.config });
}

export function handleCreatorSendNotification(req: Request, res: Response) {
  const title = sanitizeText(req.body?.title, 100);
  const message = sanitizeText(req.body?.message, 320);
  if (!title && !message) {
    res.status(400).json({ error: 'Enter a notification title or message.' });
    return;
  }
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const safeUrl = rawUrl ? sanitizeSafeActionUrl(rawUrl, '', true) : '';
  const payload: PushNotificationPayload = {
    id: `notif-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    title: title || 'Netflex Update',
    message,
    ...(safeUrl ? { url: safeUrl } : {}),
    sentAt: Date.now(),
  };
  const actor =
    (res.locals.adminSession as { email: string } | undefined)?.email ||
    resolveAuthenticatedSession(req)?.email ||
    PRIMARY_ADMIN_EMAIL;
  const updated = applyRemoteUpdate({ pushNotification: payload }, actor);
  res.json({ ok: true, notification: payload, config: updated });
}

export function getActiveLatestDownloadUrl(): string {
  const raw = (storedState.config.updatePopup?.downloadUrl || '').trim();
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  return 'https://netflexappq.blogspot.com/?m=1';
}

function isDisallowedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  if (clean.startsWith('::ffff:')) {
    return isDisallowedIp(clean.slice(7));
  }
  if (clean === '::1' || clean === '::' || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) {
    return true;
  }
  const parts = clean.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export async function handleCreatorCheckStatusUrl(req: Request, res: Response) {
  const rawInput =
    typeof req.body?.url === 'string' && req.body.url.trim()
      ? req.body.url.trim()
      : `${req.protocol}://${req.get('host')}/api/app/status`;
  let parsed: URL;
  try {
    parsed = new URL(rawInput);
  } catch {
    res.status(400).json({ ok: false, message: 'Enter a valid http:// or https:// URL.' });
    return;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    res.status(400).json({ ok: false, message: 'Only http:// and https:// URLs are allowed.' });
    return;
  }
  const hostLower = parsed.hostname.toLowerCase();
  if (
    hostLower === 'localhost' ||
    hostLower.endsWith('.local') ||
    hostLower.endsWith('.internal') ||
    hostLower.endsWith('.localhost')
  ) {
    res.status(400).json({
      ok: false,
      message: 'Local or private network URLs cannot be tested as a public phone endpoint.',
    });
    return;
  }
  try {
    const dns = await import('node:dns/promises');
    const records = await dns.lookup(parsed.hostname, { all: true });
    if (!records.length || records.some((r) => isDisallowedIp(r.address))) {
      res.status(400).json({
        ok: false,
        message: 'Target host resolves to a private or reserved IP address.',
      });
      return;
    }
  } catch {
    res.status(400).json({ ok: false, message: 'Could not resolve hostname.' });
    return;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-store' },
      signal: ctrl.signal,
    });
    const status = resp.status;
    const location = resp.headers.get('location') || '';
    const contentType = resp.headers.get('content-type') || '';

    if (status >= 300 && status < 400) {
      const isLoginWall = /__cookie_check|accounts\.google|login|signin/i.test(location);
      res.json({
        ok: false,
        httpStatus: status,
        redirectedToLogin: isLoginWall,
        location,
        contentType,
        message: isLoginWall
          ? 'Blocked by login/cookie redirect (HTTP ' + status + '). Android APKs cannot read this URL until the app is published publicly or you host a public JSON URL.'
          : 'Redirected (HTTP ' + status + ') to ' + (location || 'another URL') + '. Use the final direct JSON URL.',
      });
      return;
    }

    const bodyText = (await resp.text()).slice(0, 65536);
    if (!resp.ok) {
      res.json({
        ok: false,
        httpStatus: status,
        redirectedToLogin: false,
        contentType,
        message: `Endpoint returned HTTP ${status}.`,
      });
      return;
    }
    try {
      const json = JSON.parse(bodyText) as Record<string, unknown>;
      const hasConfig =
        json && typeof json === 'object' && ('updatePopup' in json || 'mode' in json || 'version' in json);
      res.json({
        ok: hasConfig,
        httpStatus: status,
        redirectedToLogin: false,
        contentType,
        message: hasConfig
          ? 'Verified public JSON endpoint (200 OK). Android APKs can read Update Required & notifications from this URL.'
          : 'Returned 200 OK JSON, but expected fields (updatePopup / mode) were not found.',
      });
    } catch {
      res.json({
        ok: false,
        httpStatus: status,
        redirectedToLogin: /__cookie_check|<!doctype html/i.test(bodyText),
        contentType,
        message: 'Endpoint returned HTML/text instead of JSON.',
      });
    }
  } catch (err) {
    res.json({
      ok: false,
      httpStatus: 0,
      redirectedToLogin: false,
      contentType: '',
      message: err instanceof Error ? err.message : 'Unable to reach endpoint.',
    });
  } finally {
    clearTimeout(timer);
  }
}

loadStoredState();
ensureExternalSyncSchedule();
