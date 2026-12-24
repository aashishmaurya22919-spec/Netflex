import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';

export type TrackedApkArtifact =
  | 'Netflex.apk'
  | 'Netflex-Android-APK.zip'
  | 'adminnet.apk'
  | 'AdminNet-APK.zip';

export interface ActiveDeviceRecord {
  deviceId: string;
  platform: 'web' | 'android-apk';
  label: string;
  email?: string;
  displayName?: string;
  appVersion?: string;
  heartbeatCount?: number;
  firstSeen: number;
  lastSeen: number;
}

export interface ApkDownloadEvent {
  artifact: TrackedApkArtifact;
  deviceLabel: string;
  downloadedAt: number;
}

interface PersistedAnalyticsState {
  devices: Record<string, ActiveDeviceRecord>;
  apkDownloads?: {
    netflexApk: number;
    netflexZip: number;
    adminApk: number;
    adminZip: number;
  };
  recentDownloads?: ApkDownloadEvent[];
}

const STATE_DIR = path.resolve(process.cwd(), '.cache');
const STATE_FILE = path.join(STATE_DIR, 'netflex-users.json');
const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const MAX_STORED_DEVICES = 2000;
const MAX_RECENT_DOWNLOADS = 40;

const DEFAULT_APK_COUNTS = {
  netflexApk: 0,
  netflexZip: 0,
  adminApk: 0,
  adminZip: 0,
};

let state: PersistedAnalyticsState = {
  devices: {},
  apkDownloads: { ...DEFAULT_APK_COUNTS },
  recentDownloads: [],
};
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAnalyticsState>;
      if (parsed && parsed.devices && typeof parsed.devices === 'object') {
        state = {
          devices: parsed.devices,
          apkDownloads: {
            netflexApk: Number(parsed.apkDownloads?.netflexApk) || 0,
            netflexZip: Number(parsed.apkDownloads?.netflexZip) || 0,
            adminApk: Number(parsed.apkDownloads?.adminApk) || 0,
            adminZip: Number(parsed.apkDownloads?.adminZip) || 0,
          },
          recentDownloads: Array.isArray(parsed.recentDownloads)
            ? parsed.recentDownloads.slice(0, MAX_RECENT_DOWNLOADS)
            : [],
        };
      }
    }
  } catch {
    // ignore corrupted state file
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8');
    } catch {
      // ignore disk write issues
    }
  }, 1500);
}

loadState();

function sanitizeDeviceLabel(rawUa: string, rawLabel?: string): string {
  if (rawLabel && rawLabel.trim()) return rawLabel.trim().slice(0, 60);
  const ua = rawUa.toLowerCase();
  if (ua.includes('android')) return 'Android Device';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS / iPadOS';
  if (ua.includes('windows')) return 'Windows Browser';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac Browser';
  if (ua.includes('linux')) return 'Linux Browser';
  return 'Web Client';
}

function pruneOldDevicesIfNeeded() {
  const keys = Object.keys(state.devices);
  if (keys.length <= MAX_STORED_DEVICES) return;
  keys
    .sort((a, b) => (state.devices[b]?.lastSeen || 0) - (state.devices[a]?.lastSeen || 0))
    .slice(MAX_STORED_DEVICES)
    .forEach((k) => {
      delete state.devices[k];
    });
}

export function recordApkDownload(req: Request, artifact: TrackedApkArtifact) {
  if (req.method !== 'GET') return;
  if (!state.apkDownloads) state.apkDownloads = { ...DEFAULT_APK_COUNTS };
  if (!state.recentDownloads) state.recentDownloads = [];

  if (artifact === 'Netflex.apk') state.apkDownloads.netflexApk++;
  else if (artifact === 'Netflex-Android-APK.zip') state.apkDownloads.netflexZip++;
  else if (artifact === 'adminnet.apk') state.apkDownloads.adminApk++;
  else if (artifact === 'AdminNet-APK.zip') state.apkDownloads.adminZip++;

  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  state.recentDownloads.unshift({
    artifact,
    deviceLabel: sanitizeDeviceLabel(ua),
    downloadedAt: Date.now(),
  });
  if (state.recentDownloads.length > MAX_RECENT_DOWNLOADS) {
    state.recentDownloads.length = MAX_RECENT_DOWNLOADS;
  }
  scheduleSave();
}

export function handleUserHeartbeat(req: Request, res: Response) {
  const body = (req.body || {}) as {
    deviceId?: string;
    platform?: string;
    label?: string;
    email?: string;
    displayName?: string;
    appVersion?: string;
  };
  const deviceId =
    typeof body.deviceId === 'string' && /^[a-zA-Z0-9_-]{6,80}$/.test(body.deviceId.trim())
      ? body.deviceId.trim()
      : '';
  if (!deviceId) {
    res.status(400).json({ error: 'Invalid deviceId' });
    return;
  }

  const now = Date.now();
  const prev = state.devices[deviceId];
  const platform: 'web' | 'android-apk' =
    body.platform === 'android-apk' ? 'android-apk' : 'web';
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  const appVersion =
    typeof body.appVersion === 'string' && body.appVersion.trim()
      ? body.appVersion.trim().slice(0, 32)
      : prev?.appVersion || (platform === 'android-apk' ? '2.2.0' : 'web');

  state.devices[deviceId] = {
    deviceId,
    platform,
    label: sanitizeDeviceLabel(ua, body.label),
    email:
      typeof body.email === 'string' && body.email.trim()
        ? body.email.trim().slice(0, 120)
        : prev?.email,
    displayName:
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 80)
        : prev?.displayName,
    appVersion,
    heartbeatCount: (prev?.heartbeatCount || 0) + 1,
    firstSeen: prev?.firstSeen || now,
    lastSeen: now,
  };

  pruneOldDevicesIfNeeded();
  scheduleSave();
  res.json({ ok: true, serverTime: now });
}

export function handleGetServerStats(_req: Request, res: Response) {
  const now = Date.now();
  const list = Object.values(state.devices);
  let onlineNow = 0;
  let webDevices = 0;
  let androidDevices = 0;
  let activeApkDevices = 0;

  for (const d of list) {
    const isOnline = now - d.lastSeen <= ONLINE_WINDOW_MS;
    if (isOnline) onlineNow++;
    if (d.platform === 'android-apk') {
      androidDevices++;
      if (isOnline) activeApkDevices++;
    } else {
      webDevices++;
    }
  }

  const recentDevices = [...list]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, 80)
    .map((d) => ({
      deviceId: d.deviceId,
      platform: d.platform,
      label: d.label,
      email: d.email,
      displayName: d.displayName,
      appVersion: d.appVersion || (d.platform === 'android-apk' ? '2.2.0' : 'web'),
      firstSeen: d.firstSeen,
      heartbeatCount: d.heartbeatCount || 1,
      lastSeen: d.lastSeen,
      online: now - d.lastSeen <= ONLINE_WINDOW_MS,
    }));

  const downloadsByFile = state.apkDownloads || { ...DEFAULT_APK_COUNTS };
  const totalApkDownloads =
    downloadsByFile.netflexApk +
    downloadsByFile.netflexZip +
    downloadsByFile.adminApk +
    downloadsByFile.adminZip;

  res.json({
    totalDevices: list.length,
    onlineNow,
    webDevices,
    androidDevices,
    recentDevices,
    apkStats: {
      totalApkDownloads,
      activeApkDevices,
      totalApkDevices: androidDevices,
      downloadsByFile,
      recentDownloads: state.recentDownloads || [],
    },
  });
}
