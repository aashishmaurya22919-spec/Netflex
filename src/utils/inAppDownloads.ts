import type { DownloadItem, StreamRelease } from '../types';
import {
  canBrowserPlayHevc,
  fetchServerCapabilities,
  isHevcCodec,
  proxyDownloadUrl,
} from './media';

const META_STORAGE_KEY = 'netflex_inapp_downloads_v1';
const IDB_NAME = 'netflex_private_vault';
const IDB_STORE = 'videos';
const OPFS_DIR = 'netflex_vault';

type VaultListener = (items: DownloadItem[]) => void;

const listeners = new Set<VaultListener>();
const activeWebControllers = new Map<string, AbortController>();

let nativeVaultMode: boolean | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let cachedItems: DownloadItem[] = [];

function notifyListeners() {
  const snapshot = [...cachedItems];
  listeners.forEach((fn) => fn(snapshot));
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
}

export function buildVaultItemId(title: string, release: StreamRelease): string {
  const base = `${release.id || title}_${release.quality}_${release.filename || 'video'}`;
  return safeId(base);
}

function readLocalMeta(): DownloadItem[] {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DownloadItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) =>
      item.status === 'downloading' || item.status === 'queued'
        ? { ...item, status: 'failed', error: 'Download interrupted' }
        : item
    );
  } catch {
    return [];
  }
}

function writeLocalMeta(items: DownloadItem[]) {
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export async function detectNativeVault(): Promise<boolean> {
  if (nativeVaultMode !== null) return nativeVaultMode;
  try {
    const res = await fetch('/api/inapp-downloads/capabilities', { cache: 'no-store' });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = (await res.json()) as { nativeVault?: boolean };
        nativeVaultMode = Boolean(data.nativeVault);
        return nativeVaultMode;
      }
    }
  } catch {
    // fallback to browser OPFS/IDB vault
  }
  nativeVaultMode = false;
  return false;
}

// ---------- IndexedDB Fallback Storage ----------
function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB failed'));
  });
}

async function idbPutBlob(id: string, blob: Blob): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB write failed'));
    };
  });
}

async function idbGetBlob(id: string): Promise<Blob | null> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Blob | undefined) || null);
    };
    req.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB read failed'));
    };
  });
}

async function idbDeleteBlob(id: string): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      resolve();
    };
  });
}

// ---------- Origin Private File System (OPFS) ----------
async function getOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return null;
    }
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR, { create: true });
  } catch {
    return null;
  }
}

async function opfsDeleteFile(id: string): Promise<void> {
  const dir = await getOpfsDir();
  if (!dir) return;
  try {
    await dir.removeEntry(`${id}.mp4`);
  } catch {
    // ignore missing file
  }
}

// ---------- Android Native Vault Sync ----------
async function refreshNativeVaultList() {
  try {
    const res = await fetch('/api/inapp-downloads/list', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { items?: DownloadItem[] };
    cachedItems = data.items || [];
    notifyListeners();

    const hasActive = cachedItems.some(
      (i) => i.status === 'downloading' || i.status === 'queued'
    );
    if (!hasActive && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  } catch {
    // ignore transient poll error
  }
}

function ensureNativePolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    void refreshNativeVaultList();
  }, 850);
}

// ---------- Public Vault API ----------
export async function initInAppVault(listener: VaultListener): Promise<() => void> {
  listeners.add(listener);
  const isNative = await detectNativeVault();
  if (isNative) {
    await refreshNativeVaultList();
    if (cachedItems.some((i) => i.status === 'downloading' || i.status === 'queued')) {
      ensureNativePolling();
    }
  } else {
    cachedItems = readLocalMeta();
    notifyListeners();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

function upsertWebItem(next: DownloadItem) {
  const idx = cachedItems.findIndex((i) => i.id === next.id);
  if (idx >= 0) {
    cachedItems = cachedItems.map((i, k) => (k === idx ? next : i));
  } else {
    cachedItems = [next, ...cachedItems];
  }
  writeLocalMeta(cachedItems);
  notifyListeners();
}

export async function startInAppDownload(payload: {
  title: string;
  posterUrl: string | null;
  release: StreamRelease;
}): Promise<DownloadItem | null> {
  const { title, posterUrl, release } = payload;
  const mirror = release.mirrors[0];
  if (!mirror) return null;

  const id = buildVaultItemId(title, release);
  const existing = cachedItems.find((i) => i.id === id);
  if (existing && (existing.status === 'completed' || existing.status === 'downloading')) {
    return existing;
  }

  const cleanFileName = (release.filename || `${title}_${release.quality}.mp4`)
    .replace(/[^\w.\- ]+/g, '_');
  const finalFilename = cleanFileName.endsWith('.mp4') ? cleanFileName : `${cleanFileName}.mp4`;

  const isNative = await detectNativeVault();
  if (isNative) {
    const downloadUrl = proxyDownloadUrl(mirror, finalFilename);
    const res = await fetch('/api/inapp-downloads/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        title,
        filename: finalFilename,
        quality: release.quality,
        codec: release.codec || '',
        posterUrl,
        sizeBytes: release.sizeBytes || 0,
        downloadUrl,
        url: mirror.url,
        cookie: mirror.headers?.Cookie || '',
        referer: mirror.headers?.Referer || '',
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { item?: DownloadItem };
    await refreshNativeVaultList();
    ensureNativePolling();
    return data.item || cachedItems.find((i) => i.id === id) || null;
  }

  // Request persistent private browser storage so offline downloads aren't evicted
  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  let shouldTranscodeWeb = false;
  if (isHevcCodec(release.codec) && !canBrowserPlayHevc()) {
    const caps = await fetchServerCapabilities();
    shouldTranscodeWeb = caps.transcodeH264;
  }

  const downloadUrl = proxyDownloadUrl(
    mirror,
    finalFilename,
    shouldTranscodeWeb ? { transcodeH264: true } : undefined
  );

  const controller = new AbortController();
  activeWebControllers.set(id, controller);

  const initial: DownloadItem = {
    id,
    title,
    filename: finalFilename,
    quality: release.quality,
    posterUrl,
    downloadUrl,
    sourceUrl: mirror.url,
    cookie: mirror.headers?.Cookie,
    referer: mirror.headers?.Referer,
    codec: shouldTranscodeWeb ? 'h264' : release.codec || null,
    sizeBytes: shouldTranscodeWeb ? null : release.sizeBytes,
    downloadedBytes: 0,
    progress: 0,
    status: 'downloading',
    storageType: 'opfs',
    addedAt: Date.now(),
  };
  upsertWebItem(initial);

  void runWebDownload(initial, controller);
  return initial;
}

async function runWebDownload(item: DownloadItem, controller: AbortController) {
  let writable: FileSystemWritableFileStream | null = null;
  const opfsDir = await getOpfsDir();
  const useOpfs = Boolean(opfsDir);

  try {
    const res = await fetch(item.downloadUrl, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const headerLength = Number(res.headers.get('content-length') || 0);
    const totalBytes = headerLength > 0 ? headerLength : item.sizeBytes || 0;

    if (useOpfs && opfsDir) {
      const handle = await opfsDir.getFileHandle(`${item.id}.mp4`, { create: true });
      writable = await handle.createWritable();
    }

    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastEmit = 0;

    if (res.body) {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          if (writable) {
            await writable.write(value as BufferSource);
          } else {
            chunks.push(value);
          }
          const now = Date.now();
          if (now - lastEmit > 300) {
            lastEmit = now;
            const pct = totalBytes > 0 ? Math.min(99, Math.round((received / totalBytes) * 100)) : 0;
            upsertWebItem({
              ...item,
              sizeBytes: totalBytes || item.sizeBytes,
              downloadedBytes: received,
              progress: pct,
              status: 'downloading',
              storageType: useOpfs ? 'opfs' : 'idb',
            });
          }
        }
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      received = buf.byteLength;
      if (writable) {
        await writable.write(buf as BufferSource);
      } else {
        chunks.push(buf);
      }
    }

    if (headerLength > 0 && received < headerLength * 0.99) {
      throw new Error('Download ended early before full file arrived');
    }

    if (writable) {
      await writable.close();
      writable = null;
    } else {
      const blob = new Blob(chunks as BlobPart[], { type: 'video/mp4' });
      await idbPutBlob(item.id, blob);
    }

    upsertWebItem({
      ...item,
      sizeBytes: received > 0 ? received : totalBytes || item.sizeBytes,
      downloadedBytes: received,
      progress: 100,
      status: 'completed',
      error: undefined,
      storageType: useOpfs ? 'opfs' : 'idb',
    });
  } catch (err) {
    if (writable) {
      try {
        await writable.abort();
      } catch {
        // ignore
      }
    }
    if (useOpfs) {
      await opfsDeleteFile(item.id);
    } else {
      await idbDeleteBlob(item.id);
    }

    if (controller.signal.aborted) {
      return;
    }
    upsertWebItem({
      ...item,
      status: 'failed',
      error: err instanceof Error ? err.message : 'Download failed',
    });
  } finally {
    activeWebControllers.delete(item.id);
  }
}

export async function retryInAppDownload(item: DownloadItem): Promise<void> {
  const isNative = await detectNativeVault();
  if (isNative) {
    await fetch('/api/inapp-downloads/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: item.id,
        title: item.title,
        filename: item.filename,
        quality: item.quality,
        codec: item.codec || '',
        posterUrl: item.posterUrl,
        sizeBytes: item.sizeBytes || 0,
        downloadUrl: item.downloadUrl,
        url: item.sourceUrl || '',
        cookie: item.cookie || '',
        referer: item.referer || '',
      }),
    });
    await refreshNativeVaultList();
    ensureNativePolling();
    return;
  }

  const controller = new AbortController();
  activeWebControllers.set(item.id, controller);
  const restarted: DownloadItem = {
    ...item,
    downloadedBytes: 0,
    progress: 0,
    status: 'downloading',
    error: undefined,
  };
  upsertWebItem(restarted);
  void runWebDownload(restarted, controller);
}

export async function cancelOrDeleteInAppDownload(id: string): Promise<void> {
  const isNative = await detectNativeVault();
  if (isNative) {
    await fetch(`/api/inapp-downloads/delete?id=${encodeURIComponent(id)}`, {
      method: 'POST',
    }).catch(() => {});
    await refreshNativeVaultList();
    return;
  }

  const ctrl = activeWebControllers.get(id);
  if (ctrl) {
    ctrl.abort();
    activeWebControllers.delete(id);
  }
  await opfsDeleteFile(id);
  await idbDeleteBlob(id);
  cachedItems = cachedItems.filter((i) => i.id !== id);
  writeLocalMeta(cachedItems);
  notifyListeners();
}

export async function resolveOfflinePlaybackUrl(
  item: DownloadItem
): Promise<{ url: string; revoke: () => void } | null> {
  if (item.status !== 'completed') return null;

  if (item.storageType === 'android-vault' || item.localStreamUrl) {
    return {
      url: item.localStreamUrl || `/api/inapp-downloads/stream?id=${encodeURIComponent(item.id)}`,
      revoke: () => {},
    };
  }

  if (item.storageType === 'opfs') {
    const dir = await getOpfsDir();
    if (dir) {
      try {
        const handle = await dir.getFileHandle(`${item.id}.mp4`);
        const file = await handle.getFile();
        if (file.size > 0) {
          const typedBlob = file.type === 'video/mp4' ? file : new Blob([file], { type: 'video/mp4' });
          const objectUrl = URL.createObjectURL(typedBlob);
          return { url: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
        }
      } catch {
        // fall through to idb check
      }
    }
  }

  const blob = await idbGetBlob(item.id);
  if (blob && blob.size > 0) {
    const typedBlob = blob.type === 'video/mp4' ? blob : new Blob([blob], { type: 'video/mp4' });
    const objectUrl = URL.createObjectURL(typedBlob);
    return { url: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
  }
  return null;
}
