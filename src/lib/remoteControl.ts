import type {
  AdminAccount,
  AppPowerMode,
  ServerDeviceStats,
  ServerMaintenanceStatus,
  TelegramJoinConfig,
  UpdatePopupConfig,
} from '../types';

export const CLOUD_API_ORIGIN =
  'https://ais-pre-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app';

export const DEV_API_ORIGIN =
  'https://ais-dev-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app';

export const ADMIN_SERVER_OVERRIDE_KEY = 'netflex_admin_server_origin';
export const EXTERNAL_STATUS_URL_KEY = 'netflex_external_status_url';
export const CACHED_STATUS_STORAGE_KEY = 'netflex_cached_server_status_v1';

export const APP_VERSION = '3.0.0';

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    String(v || '')
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export const DEFAULT_UPDATE_POPUP: UpdatePopupConfig = {
  enabled: false,
  version: '3.0.0',
  minVersion: '',
  title: 'Update Required',
  message:
    'A new version of Netflex is available. Please download the latest APK to continue using the app.',
  downloadUrl: 'https://netflexappq.blogspot.com/?m=1',
  forceUpdate: true,
};

export const DEFAULT_TELEGRAM_JOIN: TelegramJoinConfig = {
  enabled: true,
  channelUrl: 'https://t.me/NetFlex_in',
  channelHandle: '@NetFlex_in',
  title: 'Join Official Netflex Telegram',
  message:
    'Join our official Telegram channel @NetFlex_in for instant movie updates, server notices, and new APK releases.',
};

export const DEFAULT_SERVER_STATUS: ServerMaintenanceStatus = {
  mode: 'online',
  maintenance: false,
  shutdown: false,
  title: 'Scheduled Maintenance',
  message:
    'We are upgrading our streaming servers to deliver faster, smoother playback. Please check back shortly.',
  etaText: 'Back online shortly',
  announcement: '',
  externalControlUrl: '',
  updatePopup: { ...DEFAULT_UPDATE_POPUP },
  telegram: { ...DEFAULT_TELEGRAM_JOIN },
  features: {
    liveTv: true,
    search: true,
    downloads: true,
    casting: true,
    dramachi: true,
  },
  tvPlaylists: [
    { name: 'Popular Live TV', url: 'builtin://verified-tv' },
    { name: 'Global Movies TV', url: 'https://iptv-org.github.io/iptv/categories/movies.m3u' },
    { name: 'India & Hindi Live', url: 'https://iptv-org.github.io/iptv/languages/hin.m3u' },
    { name: 'Live News Channels', url: 'https://iptv-org.github.io/iptv/categories/news.m3u' },
    { name: 'Music & Entertainment', url: 'https://iptv-org.github.io/iptv/categories/music.m3u' },
  ],
  updatedAt: null,
};

export function getClientPlatform(): 'web' | 'android-apk' {
  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' ||
      window.location.protocol === 'file:' ||
      Boolean(window.NetflexAndroid?.isNativeApp?.()))
  ) {
    return 'android-apk';
  }
  return 'web';
}

export function getRemoteApiBase(): string {
  if (typeof window !== 'undefined') {
    try {
      const customOrigin = localStorage.getItem(ADMIN_SERVER_OVERRIDE_KEY)?.trim();
      if (customOrigin && (customOrigin.startsWith('https://') || customOrigin.startsWith('http://'))) {
        return customOrigin.replace(/\/+$/, '');
      }
    } catch {
      // ignore storage errors
    }
    if (
      window.location.protocol === 'file:' ||
      window.location.hostname === '127.0.0.1' ||
      Boolean(window.NetflexAndroid?.isNativeApp?.())
    ) {
      return CLOUD_API_ORIGIN;
    }
  }
  return '';
}

export function resolveRemoteAssetUrl(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('tg:')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    const base = getRemoteApiBase();
    return base ? `${base}${trimmed}` : trimmed;
  }
  return trimmed;
}

async function safeParseJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const text = await res.text();
  const trimmed = text.trim();
  if (!trimmed) {
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    return {} as T;
  }
  if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
    throw new Error(
      'Server returned an HTML login/redirect page instead of JSON. Deploy the app publicly or set a public Server URL / External JSON URL.'
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`Invalid JSON response from server (HTTP ${res.status})`);
  }
}

function sanitizeSafeActionUrl(raw: unknown, fallback: string, allowRelative = true): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'tg:') {
      return u.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function normalizeStatus(raw: unknown): ServerMaintenanceStatus {
  if (!raw || typeof raw !== 'object') return DEFAULT_SERVER_STATUS;
  const d = raw as Record<string, unknown>;
  const mode: AppPowerMode =
    d.mode === 'shutdown' || d.shutdown === true
      ? 'shutdown'
      : d.mode === 'maintenance' || d.maintenance === true
      ? 'maintenance'
      : 'online';
  const f =
    d.features && typeof d.features === 'object'
      ? (d.features as Record<string, unknown>)
      : {};
  const u =
    d.updatePopup && typeof d.updatePopup === 'object'
      ? (d.updatePopup as Record<string, unknown>)
      : {};
  const tg =
    d.telegram && typeof d.telegram === 'object'
      ? (d.telegram as Record<string, unknown>)
      : {};
  const rawPlaylists = Array.isArray(d.tvPlaylists)
    ? d.tvPlaylists
        .filter(
          (p): p is { name: string; url: string } =>
            Boolean(
              p &&
                typeof p === 'object' &&
                typeof (p as { name?: unknown }).name === 'string' &&
                typeof (p as { url?: unknown }).url === 'string'
            )
        )
        .map((p) => ({ name: p.name.trim(), url: p.url.trim() }))
    : DEFAULT_SERVER_STATUS.tvPlaylists;

  const defaultTitle =
    mode === 'shutdown' ? 'Server Temporarily Stopped' : DEFAULT_SERVER_STATUS.title;
  const defaultMsg =
    mode === 'shutdown'
      ? 'Netflex servers have been stopped by the administrator. Please check back later.'
      : DEFAULT_SERVER_STATUS.message;

  const externalControlUrl =
    typeof d.externalControlUrl === 'string' ? d.externalControlUrl.trim() : '';

  if (typeof window !== 'undefined' && externalControlUrl) {
    try {
      localStorage.setItem(EXTERNAL_STATUS_URL_KEY, externalControlUrl);
    } catch {
      // ignore
    }
  }

  return {
    mode,
    maintenance: mode === 'maintenance',
    shutdown: mode === 'shutdown',
    title: typeof d.title === 'string' && d.title.trim() ? d.title : defaultTitle,
    message: typeof d.message === 'string' && d.message.trim() ? d.message : defaultMsg,
    etaText: typeof d.etaText === 'string' ? d.etaText : '',
    announcement: typeof d.announcement === 'string' ? d.announcement : '',
    externalControlUrl,
    updatePopup: {
      enabled: typeof u.enabled === 'boolean' ? u.enabled : DEFAULT_UPDATE_POPUP.enabled,
      version:
        typeof u.version === 'string' && u.version.trim()
          ? u.version.trim()
          : DEFAULT_UPDATE_POPUP.version,
      minVersion: typeof u.minVersion === 'string' ? u.minVersion.trim() : '',
      title:
        typeof u.title === 'string' && u.title.trim()
          ? u.title.trim()
          : DEFAULT_UPDATE_POPUP.title,
      message:
        typeof u.message === 'string' && u.message.trim()
          ? u.message.trim()
          : DEFAULT_UPDATE_POPUP.message,
      downloadUrl: sanitizeSafeActionUrl(
        u.downloadUrl,
        DEFAULT_UPDATE_POPUP.downloadUrl,
        true
      ),
      forceUpdate:
        typeof u.forceUpdate === 'boolean' ? u.forceUpdate : DEFAULT_UPDATE_POPUP.forceUpdate,
    },
    pushNotification: (() => {
      const pn = d.pushNotification && typeof d.pushNotification === 'object'
        ? (d.pushNotification as Record<string, unknown>)
        : null;
      if (!pn || typeof pn.id !== 'string' || !pn.id.trim()) return null;
      const safeUrl =
        typeof pn.url === 'string' && pn.url.trim()
          ? sanitizeSafeActionUrl(pn.url, '', true)
          : '';
      return {
        id: pn.id.trim(),
        title: typeof pn.title === 'string' ? pn.title.trim() : 'Netflex Update',
        message: typeof pn.message === 'string' ? pn.message.trim() : '',
        ...(safeUrl ? { url: safeUrl } : {}),
        sentAt: typeof pn.sentAt === 'number' && Number.isFinite(pn.sentAt) ? pn.sentAt : Date.now(),
      };
    })(),
    telegram: {
      enabled: typeof tg.enabled === 'boolean' ? tg.enabled : DEFAULT_TELEGRAM_JOIN.enabled,
      channelUrl: sanitizeSafeActionUrl(
        tg.channelUrl,
        DEFAULT_TELEGRAM_JOIN.channelUrl,
        false
      ),
      channelHandle:
        typeof tg.channelHandle === 'string' && tg.channelHandle.trim()
          ? tg.channelHandle.trim()
          : DEFAULT_TELEGRAM_JOIN.channelHandle,
      title:
        typeof tg.title === 'string' && tg.title.trim()
          ? tg.title.trim()
          : DEFAULT_TELEGRAM_JOIN.title,
      message:
        typeof tg.message === 'string' && tg.message.trim()
          ? tg.message.trim()
          : DEFAULT_TELEGRAM_JOIN.message,
    },
    features: {
      liveTv: typeof f.liveTv === 'boolean' ? f.liveTv : true,
      search: typeof f.search === 'boolean' ? f.search : true,
      downloads: typeof f.downloads === 'boolean' ? f.downloads : true,
      casting: typeof f.casting === 'boolean' ? f.casting : true,
      dramachi: typeof f.dramachi === 'boolean' ? f.dramachi : true,
    },
    tvPlaylists:
      rawPlaylists && rawPlaylists.length > 0 ? rawPlaylists : DEFAULT_SERVER_STATUS.tvPlaylists,
    updatedBy: typeof d.updatedBy === 'string' ? d.updatedBy : undefined,
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : null,
  };
}

export function readCachedServerStatus(): ServerMaintenanceStatus | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CACHED_STATUS_STORAGE_KEY);
    if (!raw) return null;
    return normalizeStatus(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeCachedServerStatus(status: ServerMaintenanceStatus) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CACHED_STATUS_STORAGE_KEY, JSON.stringify(status));
  } catch {
    // ignore storage errors
  }
}

async function fetchStatusJsonFromUrl(url: string): Promise<ServerMaintenanceStatus> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = await safeParseJson<Record<string, unknown>>(res);
    const normalized = normalizeStatus(parsed);
    writeCachedServerStatus(normalized);
    return normalized;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchAppStatusOnce(): Promise<ServerMaintenanceStatus> {
  const base = getRemoteApiBase();
  try {
    return await fetchStatusJsonFromUrl(`${base}/api/app/status`);
  } catch (primaryErr) {
    // On native Android APK, try fallback origins or external JSON URL if primary origin redirects/unreachable
    if (getClientPlatform() === 'android-apk') {
      const candidates: string[] = [];
      if (base !== DEV_API_ORIGIN) {
        candidates.push(`${DEV_API_ORIGIN}/api/app/status`);
      }
      try {
        const ext = localStorage.getItem(EXTERNAL_STATUS_URL_KEY)?.trim();
        if (ext && (ext.startsWith('https://') || ext.startsWith('http://'))) {
          candidates.push(ext);
        }
      } catch {
        // ignore
      }
      for (const candidate of candidates) {
        try {
          return await fetchStatusJsonFromUrl(candidate);
        } catch {
          // try next candidate
        }
      }
    }
    throw primaryErr instanceof Error ? primaryErr : new Error('Unable to reach server status endpoint');
  }
}

export function subscribeAppStatus(
  onUpdate: (status: ServerMaintenanceStatus) => void
): () => void {
  const base = getRemoteApiBase();
  let stopped = false;
  let es: EventSource | null = null;

  const pull = () => {
    void fetchAppStatusOnce()
      .then((s) => {
        if (!stopped) onUpdate(s);
      })
      .catch(() => {});
  };

  pull();

  if (typeof EventSource !== 'undefined') {
    try {
      es = new EventSource(`${base}/api/app/live-status`);
      es.onmessage = (ev) => {
        if (stopped) return;
        try {
          const parsed = normalizeStatus(JSON.parse(ev.data));
          writeCachedServerStatus(parsed);
          onUpdate(parsed);
        } catch {
          // ignore malformed SSE chunk
        }
      };
    } catch {
      // fallback polling handles updates
    }
  }

  const onVisibleOrFocus = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      pull();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onVisibleOrFocus);
    document.addEventListener('visibilitychange', onVisibleOrFocus);
  }

  const timer = setInterval(pull, 8_000);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
    }
    if (es) {
      try {
        es.close();
      } catch {
        // ignore
      }
    }
  };
}

export async function fetchCreatorAuthInfo(): Promise<{
  configured: boolean;
  envManaged: boolean;
  primaryAdminEmail: string;
  adminCount: number;
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/auth-info`, { cache: 'no-store' });
  const data = await safeParseJson<{
    configured?: boolean;
    envManaged?: boolean;
    primaryAdminEmail?: string;
    adminCount?: number;
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Unable to check Creator Control status');
  return {
    configured: Boolean(data.configured),
    envManaged: Boolean(data.envManaged),
    primaryAdminEmail: data.primaryAdminEmail || 'sukunadeveloper67@gmail.com',
    adminCount: Number(data.adminCount) || 1,
  };
}

export async function setupCreatorPasskey(passkey: string): Promise<{
  token: string;
  adminEmail: string;
  config: ServerMaintenanceStatus;
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passkey }),
  });
  const data = await safeParseJson<{
    token?: string;
    admin?: { email?: string };
    config?: unknown;
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Setup failed');
  return {
    token: String(data.token),
    adminEmail: String(data.admin?.email || 'sukunadeveloper67@gmail.com'),
    config: normalizeStatus(data.config),
  };
}

export async function loginCreatorPasskey(
  passkey: string,
  email?: string
): Promise<{
  token: string;
  adminEmail: string;
  role: 'owner' | 'admin';
  config: ServerMaintenanceStatus;
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passkey, email: email?.trim() || undefined }),
  });
  const data = await safeParseJson<{
    token?: string;
    admin?: { email?: string; role?: string };
    config?: unknown;
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Login failed');
  return {
    token: String(data.token),
    adminEmail: String(data.admin?.email || 'sukunadeveloper67@gmail.com'),
    role: data.admin?.role === 'admin' ? 'admin' : 'owner',
    config: normalizeStatus(data.config),
  };
}

export async function fetchAdminAccounts(token: string): Promise<{
  primaryAdminEmail: string;
  currentAdminEmail: string;
  admins: AdminAccount[];
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/admins`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await safeParseJson<{
    primaryAdminEmail?: string;
    currentAdminEmail?: string;
    admins?: AdminAccount[];
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to load admins');
  return {
    primaryAdminEmail: String(data.primaryAdminEmail || 'sukunadeveloper67@gmail.com'),
    currentAdminEmail: String(data.currentAdminEmail || ''),
    admins: Array.isArray(data.admins) ? data.admins : [],
  };
}

export async function addAdminAccount(
  token: string,
  email: string,
  passkey: string
): Promise<{
  primaryAdminEmail: string;
  currentAdminEmail: string;
  admins: AdminAccount[];
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/admins`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ email: email.trim(), passkey }),
  });
  const data = await safeParseJson<{
    primaryAdminEmail?: string;
    currentAdminEmail?: string;
    admins?: AdminAccount[];
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to add admin');
  return {
    primaryAdminEmail: String(data.primaryAdminEmail || 'sukunadeveloper67@gmail.com'),
    currentAdminEmail: String(data.currentAdminEmail || ''),
    admins: Array.isArray(data.admins) ? data.admins : [],
  };
}

export async function removeAdminAccount(
  token: string,
  email: string
): Promise<{
  primaryAdminEmail: string;
  currentAdminEmail: string;
  admins: AdminAccount[];
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/admins/remove`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ email }),
  });
  const data = await safeParseJson<{
    primaryAdminEmail?: string;
    currentAdminEmail?: string;
    admins?: AdminAccount[];
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to remove admin');
  return {
    primaryAdminEmail: String(data.primaryAdminEmail || 'sukunadeveloper67@gmail.com'),
    currentAdminEmail: String(data.currentAdminEmail || ''),
    admins: Array.isArray(data.admins) ? data.admins : [],
  };
}

export async function changeCreatorPasskey(
  token: string,
  newPasskey: string
): Promise<{
  token: string;
  config: ServerMaintenanceStatus;
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/passkey`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ newPasskey }),
  });
  const data = await safeParseJson<{
    token?: string;
    config?: unknown;
    error?: string;
  }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to update passkey');
  return {
    token: String(data.token),
    config: normalizeStatus(data.config),
  };
}

export async function updateCreatorConfig(
  token: string,
  payload: Partial<ServerMaintenanceStatus>
): Promise<ServerMaintenanceStatus> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/config`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await safeParseJson<{ config?: unknown; error?: string }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to update app configuration');
  const normalized = normalizeStatus(data.config);
  writeCachedServerStatus(normalized);
  return normalized;
}

export async function triggerCreatorPowerUrl(
  token: string,
  action: 'on' | 'maintenance' | 'shutdown',
  payload?: Partial<ServerMaintenanceStatus>
): Promise<ServerMaintenanceStatus> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload || {}),
  });
  const data = await safeParseJson<{ config?: unknown; error?: string }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to execute power action');
  const normalized = normalizeStatus(data.config);
  writeCachedServerStatus(normalized);
  return normalized;
}

export async function syncExternalCreatorUrl(token: string): Promise<ServerMaintenanceStatus> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/sync-external`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = await safeParseJson<{ config?: unknown; error?: string }>(res);
  if (!res.ok) throw new Error(data.error || 'External sync failed');
  const normalized = normalizeStatus(data.config);
  writeCachedServerStatus(normalized);
  return normalized;
}

export async function sendCreatorNotification(
  token: string,
  payload: { title: string; message: string; url?: string }
): Promise<ServerMaintenanceStatus> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/notify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await safeParseJson<{ config?: unknown; error?: string }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to send notification');
  const normalized = normalizeStatus(data.config);
  writeCachedServerStatus(normalized);
  return normalized;
}

export async function fetchCreatorDeviceStats(token: string): Promise<ServerDeviceStats> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/server/stats`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
  });
  const data = await safeParseJson<ServerDeviceStats & { error?: string }>(res);
  if (!res.ok) throw new Error(data.error || 'Failed to fetch device analytics');
  return data;
}

export async function checkStatusEndpoint(
  token: string,
  url?: string
): Promise<{
  ok: boolean;
  httpStatus: number;
  redirectedToLogin?: boolean;
  location?: string;
  contentType?: string;
  message: string;
}> {
  const base = getRemoteApiBase();
  const res = await fetch(`${base}/api/creator/check-status-url`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ url: url?.trim() || '' }),
  });
  const data = await safeParseJson<{
    ok?: boolean;
    httpStatus?: number;
    redirectedToLogin?: boolean;
    location?: string;
    contentType?: string;
    message?: string;
    error?: string;
  }>(res);
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: res.status,
      message: data.message || data.error || 'Failed to check endpoint.',
    };
  }
  return {
    ok: Boolean(data.ok),
    httpStatus: Number(data.httpStatus) || 0,
    redirectedToLogin: Boolean(data.redirectedToLogin),
    location: data.location,
    contentType: data.contentType,
    message: data.message || 'Check complete.',
  };
}
