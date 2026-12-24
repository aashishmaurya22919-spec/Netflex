import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  fetchCrunchyrollHomeFeed,
  fetchMovieBoxDetails,
  fetchMovieBoxHomeFeed,
  fetchMovieBoxStreams,
  searchMovieBox,
} from './server/moviebox.ts';
import {
  fetchDramachiDetails,
  fetchDramachiStreams,
  fetchDramachiTrending,
  searchDramachi,
} from './server/dramachi.ts';
import { DEFAULT_TV_PLAYLISTS, fetchTvPlaylist } from './server/tv.ts';
import { fetchAddonCatalog, fetchAddonManifest } from './server/addons.ts';
import {
  handleDownloadProxy,
  handleFrameProxy,
  handleImageProxy,
  handleProbeProxy,
  handleStreamProxy,
  handleSubtitleProxy,
  hasFfmpegSupport,
} from './server/proxy.ts';
import {
  discoverLocalTvs,
  getLanIpAddress,
  handleDlnaCommand,
} from './server/tvCast.ts';
import {
  handleGetServerStats,
  handleUserHeartbeat,
  recordApkDownload,
  type TrackedApkArtifact,
} from './server/analytics.ts';
import {
  getActiveLatestDownloadUrl,
  getPublicAppStatus,
  handleAddAdmin,
  handleCreatorAuthInfo,
  handleCreatorChangePasskey,
  handleCreatorCheckStatusUrl,
  handleCreatorLogin,
  handleCreatorMe,
  handleCreatorPowerAction,
  handleCreatorSendNotification,
  handleCreatorSetup,
  handleCreatorSyncExternal,
  handleGetAppStatus,
  handleListAdmins,
  handleLiveStatusSse,
  handleRemoveAdmin,
  requireCreatorAuth,
} from './server/remoteControl.ts';
import {
  handleCastCommand,
  handleCastControllerEvents,
  handleCastProxy,
  handleCastReceiverEvents,
  handleCastReport,
  handleCastSubtitle,
  handleCreateBrowserCastSession,
  handleGetCastState,
  handleServeTvReceiver,
} from './server/browserCast.ts';
import {
  fetchVegaDetails,
  fetchVegaHome,
  fetchVegaStreams,
  listVegaProviders,
  searchAndResolveAnimeH264Fallback,
  searchVegaProvider,
} from './server/vega.ts';
import { getSeriesEpisodeThumbs } from './server/episodeThumbs.ts';
import type { CatalogItem } from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json());

  // Enable cross-origin calls from native Netflex.apk & AdminNet (adminnet.apk);
  // keep authenticated creator/admin routes scoped to trusted app/local APK origins (never *).
  app.use('/api', (req, res, next) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const isAuthenticatedPath =
      req.path.startsWith('/creator/') || req.path === '/server/stats';

    if (isAuthenticatedPath) {
      if (reqOrigin) {
        const hostHeader =
          (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
          req.get('host') ||
          '';
        const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
        let allowed = false;
        try {
          const parsed = new URL(reqOrigin);
          const isProjectPairedRunApp =
            parsed.protocol === 'https:' &&
            (parsed.hostname ===
              'ais-pre-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app' ||
              parsed.hostname ===
                'ais-dev-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app');
          if (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            (parsed.hostname === '127.0.0.1' ||
              parsed.hostname === 'localhost' ||
              isProjectPairedRunApp ||
              (hostHeader && parsed.host === hostHeader) ||
              (appUrl && reqOrigin === appUrl))
          ) {
            allowed = true;
          }
        } catch {
          allowed = false;
        }
        if (allowed) {
          res.setHeader('Access-Control-Allow-Origin', reqOrigin);
          res.setHeader('Vary', 'Origin');
        }
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Creator-Key');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // 1. MovieBox Home / Category Feed (home, series, anime, asian)
  app.get('/api/moviebox/home', async (req, res) => {
    const tab = typeof req.query.tab === 'string' ? req.query.tab : 'home';
    const page = Number(req.query.page || 1) || 1;
    try {
      const feed = await fetchMovieBoxHomeFeed(tab, page);
      if (tab === 'asian' || tab === 'cdrama') {
        try {
          const dramachiItems = await fetchDramachiTrending();
          if (dramachiItems.length > 0) {
            feed.sections.push({
              id: 'dramachi-popular',
              title: 'Dramachi · Asian & Chinese Dramas',
              items: dramachiItems,
            });
          }
        } catch {
          // optional Dramachi merge
        }
      }
      res.json(feed);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load catalog',
      });
    }
  });

  // 2. Platform-filtered search/collection
  app.get('/api/moviebox/platform', async (req, res) => {
    const platform = typeof req.query.name === 'string' ? req.query.name : 'prime';
    const platKey = platform.toLowerCase();

    if (platKey === 'sonyliv') {
      res.json({
        platform: platKey,
        hero: [],
        sections: [],
        items: [],
      });
      return;
    }

    if (platKey === 'shorttv' || platKey === 'crunchyroll') {
      try {
        const feed =
          platKey === 'shorttv'
            ? await fetchMovieBoxHomeFeed('shorttv', 1)
            : await fetchCrunchyrollHomeFeed();
        const seen = new Set<string>();
        const items: CatalogItem[] = [];
        for (const sec of feed.sections || []) {
          for (const item of sec.items || []) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              items.push(item);
            }
          }
        }
        res.json({
          platform: platKey,
          hero: feed.hero || [],
          sections: feed.sections || [],
          items,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Platform feed failed',
        });
      }
      return;
    }

    const queryMap: Record<string, string[]> = {
      prime: ['Mirzapur', 'Panchayat', 'Reacher', 'The Boys', 'Fallout', 'Farzi'],
      hotstar: ['Special Ops', 'Criminal Justice', 'Shogun', 'Aarya', 'Taaza Khabar', 'The Bear'],
      apple: ['Severance', 'Silo', 'Ted Lasso', 'Foundation', 'Slow Horses', 'The Morning Show'],
      hbomax: ['House of the Dragon', 'The Last of Us', 'The Penguin', 'Dune', 'Succession', 'Chernobyl'],
      zee5: ['Sunflower', 'Rangbaaz', 'Gadar 2', 'Pitchers', 'Abhay', 'Sirf Ek Bandaa Kaafi Hai'],
      netflix: ['Stranger Things', 'Squid Game', 'Money Heist', 'Wednesday', 'Dark', 'Sacred Games'],
      disney: ['Avengers', 'Mandalorian', 'Inside Out', 'Loki', 'Deadpool', 'Moana'],
    };

    const queries = queryMap[platKey] || [platform];
    try {
      const results = await Promise.allSettled(queries.map((q) => searchMovieBox(q, 1)));
      const seen = new Set<string>();
      const items: CatalogItem[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const item of r.value.slice(0, 8)) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              items.push(item);
            }
          }
        }
      }
      res.json({ platform, items });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Platform filter failed',
      });
    }
  });

  // 3. Multi-provider Search
  app.get('/api/moviebox/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Number(req.query.page || 1) || 1;
    const provider = typeof req.query.provider === 'string' ? req.query.provider : 'all';

    if (!q) {
      res.json({ items: [] });
      return;
    }

    try {
      const tasks: Promise<CatalogItem[]>[] = [];
      if (provider.startsWith('vega:')) {
        tasks.push(searchVegaProvider(provider, q, page));
      } else {
        if (provider === 'all' || provider === 'moviebox') {
          tasks.push(searchMovieBox(q, page));
        }
        if (provider === 'all' || provider === 'dramachi') {
          tasks.push(searchDramachi(q));
        }
      }

      const settled = await Promise.allSettled(tasks);
      const seen = new Set<string>();
      const items: CatalogItem[] = [];
      for (const r of settled) {
        if (r.status === 'fulfilled') {
          for (const it of r.value) {
            const key = `${it.provider}:${it.id}`;
            if (!seen.has(key)) {
              seen.add(key);
              items.push(it);
            }
          }
        }
      }
      res.json({ items });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Search failed',
      });
    }
  });

  // 4. Media Details
  app.get('/api/moviebox/details', async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const provider = typeof req.query.provider === 'string' ? req.query.provider : 'moviebox';
    if (!id) {
      res.status(400).json({ error: 'Missing id' });
      return;
    }
    try {
      const details = provider.startsWith('vega:')
        ? await fetchVegaDetails(provider, id)
        : provider === 'dramachi'
        ? await fetchDramachiDetails(id)
        : await fetchMovieBoxDetails(id);
      res.json(details);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load details',
      });
    }
  });

  // 5. Streams & Subtitles
  app.get('/api/moviebox/streams', async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const provider = typeof req.query.provider === 'string' ? req.query.provider : 'moviebox';
    const se = Number(req.query.se || 0) || 0;
    const ep = Number(req.query.ep || 0) || 0;

    if (!id) {
      res.status(400).json({ error: 'Missing id' });
      return;
    }
    try {
      if (provider.startsWith('vega:')) {
        const data = await fetchVegaStreams(provider, id, se, ep);
        res.json(data);
      } else if (provider === 'dramachi') {
        const releases = await fetchDramachiStreams(id, se || 1, ep || 1);
        res.json({ releases, subtitles: [] });
      } else {
        const data = await fetchMovieBoxStreams(id, se, ep);
        res.json(data);
      }
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load streams',
      });
    }
  });

  // 5b. Vega Providers (from Zenda-Cross/vega-providers)
  app.get('/api/vega/providers', (req, res) => {
    const includeAll = req.query.all === '1' || req.query.all === 'true';
    res.json({
      providers: listVegaProviders(includeAll),
    });
  });

  app.get('/api/vega/home', async (req, res) => {
    const provider = typeof req.query.provider === 'string' ? req.query.provider : '';
    const filter = typeof req.query.filter === 'string' ? req.query.filter : '';
    const page = Number(req.query.page || 1) || 1;
    if (!provider) {
      res.status(400).json({ error: 'Missing provider' });
      return;
    }
    try {
      const feed = await fetchVegaHome(provider, filter, page);
      res.json(feed);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load provider catalog',
      });
    }
  });

  app.get('/api/vega/search', async (req, res) => {
    const provider = typeof req.query.provider === 'string' ? req.query.provider : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Number(req.query.page || 1) || 1;
    if (!provider || !q) {
      res.json({ items: [] });
      return;
    }
    try {
      const items = await searchVegaProvider(provider, q, page);
      res.json({ items });
    } catch {
      res.json({ items: [] });
    }
  });

  app.get('/api/vega/details', async (req, res) => {
    const provider = typeof req.query.provider === 'string' ? req.query.provider : '';
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (!provider || !id) {
      res.status(400).json({ error: 'Missing provider or id' });
      return;
    }
    try {
      const details = await fetchVegaDetails(provider, id);
      res.json(details);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load provider details',
      });
    }
  });

  app.get('/api/vega/streams', async (req, res) => {
    const provider = typeof req.query.provider === 'string' ? req.query.provider : '';
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const se = Number(req.query.se || 0) || 0;
    const ep = Number(req.query.ep || 0) || 0;
    if (!provider || !id) {
      res.status(400).json({ error: 'Missing provider or id' });
      return;
    }
    try {
      const data = await fetchVegaStreams(provider, id, se, ep);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load provider streams',
      });
    }
  });

  // 6. Live TV Playlists & Channels (reads AdminNet-managed playlists first)
  app.get('/api/tv/playlists', (_req, res) => {
    const cfg = getPublicAppStatus();
    const playlists = cfg.tvPlaylists && cfg.tvPlaylists.length > 0
      ? cfg.tvPlaylists
      : DEFAULT_TV_PLAYLISTS;
    res.json({ playlists });
  });

  app.get('/api/tv/channels', async (req, res) => {
    const cfg = getPublicAppStatus();
    const playlists = cfg.tvPlaylists && cfg.tvPlaylists.length > 0
      ? cfg.tvPlaylists
      : DEFAULT_TV_PLAYLISTS;
    const playlistUrl =
      typeof req.query.playlist === 'string' && req.query.playlist.trim()
        ? req.query.playlist.trim()
        : playlists[0].url;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const channels = await fetchTvPlaylist(playlistUrl, forceRefresh);
      res.json({ channels });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load TV playlist',
      });
    }
  });

  // 7. Stremio Addons
  app.get('/api/addons/manifest', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url : '';
    if (!url) {
      res.status(400).json({ error: 'Missing addon manifest URL' });
      return;
    }
    try {
      const manifest = await fetchAddonManifest(url);
      res.json(manifest);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to load addon manifest',
      });
    }
  });

  app.get('/api/addons/catalog', async (req, res) => {
    const baseUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : '';
    const type = typeof req.query.type === 'string' ? req.query.type : 'movie';
    const id = typeof req.query.id === 'string' ? req.query.id : 'top';
    if (!baseUrl) {
      res.status(400).json({ error: 'Missing baseUrl' });
      return;
    }
    try {
      const items = await fetchAddonCatalog(baseUrl, type, id);
      res.json({ items });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load addon catalog',
      });
    }
  });

  // 8. Media Proxies (Image, Frame, Stream, Probe, Subtitle, Download) & Capabilities
  app.get('/api/proxy/image', handleImageProxy);
  app.get('/api/proxy/frame', handleFrameProxy);
  app.get('/api/proxy/stream', handleStreamProxy);
  app.get('/api/proxy/probe', handleProbeProxy);
  app.get('/api/proxy/subtitle', handleSubtitleProxy);
  app.get('/api/proxy/download', handleDownloadProxy);
  app.get('/api/series/episode-thumbs', async (req, res) => {
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const se = Number(req.query.se || 1) || 1;
    if (!title) {
      res.json({ episodes: {} });
      return;
    }
    try {
      const map = await getSeriesEpisodeThumbs(title, se);
      res.json({ episodes: map[se] || {} });
    } catch {
      res.json({ episodes: {} });
    }
  });
  app.get('/api/anime/h264-fallback', async (req, res) => {
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const se = Number(req.query.se || 1) || 1;
    const ep = Number(req.query.ep || 1) || 1;
    if (!title) {
      res.json({ releases: [], subtitles: [] });
      return;
    }
    try {
      const data = await searchAndResolveAnimeH264Fallback(title, se, ep);
      res.json(data);
    } catch {
      res.json({ releases: [], subtitles: [] });
    }
  });
  app.get('/api/inapp-downloads/capabilities', (_req, res) => {
    res.json({
      nativeVault: false,
      storageLabel: 'Browser App Vault',
      transcodeH264: hasFfmpegSupport(),
    });
  });

  // 8b. OTT TV Cast (Permission-gated local TV discovery & DLNA playback)
  app.get('/api/tv-cast/discover', async (_req, res) => {
    try {
      const devices = await discoverLocalTvs(1900);
      res.json({ devices, lanIp: getLanIpAddress() });
    } catch (err) {
      res.json({
        devices: [],
        lanIp: getLanIpAddress(),
        error: err instanceof Error ? err.message : 'Discovery failed',
      });
    }
  });
  app.get('/api/tv-cast/lan-info', (_req, res) => {
    res.json({ lanIp: getLanIpAddress(), port: PORT });
  });
  app.post('/api/tv-cast/dlna-command', handleDlnaCommand);

  // 8b-2. Secure Browser TV Cast Receiver, QR Code Session & Remote Sync
  app.get('/tv-receiver', handleServeTvReceiver);
  app.post('/api/cast/session', handleCreateBrowserCastSession);
  app.get('/api/cast/state', handleGetCastState);
  app.get('/api/cast/events', handleCastReceiverEvents);
  app.get('/api/cast/controller-events', handleCastControllerEvents);
  app.post('/api/cast/command', handleCastCommand);
  app.post('/api/cast/report', handleCastReport);
  app.get('/api/cast/proxy', handleCastProxy);
  app.get('/api/cast/subtitle', handleCastSubtitle);

  // 8c. Creator URL Remote Control (Shutdown / Maintenance / On / Features) & User Heartbeat
  app.get('/api/app/status', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    handleGetAppStatus(_req, res);
  });
  app.get('/api/app/live-status', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    handleLiveStatusSse(req, res);
  });

  app.get('/api/creator/auth-info', handleCreatorAuthInfo);
  app.post('/api/creator/setup', handleCreatorSetup);
  app.post('/api/creator/login', handleCreatorLogin);
  app.get('/api/creator/me', requireCreatorAuth, handleCreatorMe);
  app.get('/api/creator/admins', requireCreatorAuth, handleListAdmins);
  app.post('/api/creator/admins', requireCreatorAuth, handleAddAdmin);
  app.delete('/api/creator/admins', requireCreatorAuth, handleRemoveAdmin);
  app.post('/api/creator/admins/remove', requireCreatorAuth, handleRemoveAdmin);
  app.post('/api/creator/passkey', requireCreatorAuth, handleCreatorChangePasskey);

  // Direct Creator Action URLs (supports GET or POST with ?key=... or Bearer token)
  app.all('/api/creator/on', requireCreatorAuth, handleCreatorPowerAction('online'));
  app.all('/api/creator/online', requireCreatorAuth, handleCreatorPowerAction('online'));
  app.all('/api/creator/maintenance', requireCreatorAuth, handleCreatorPowerAction('maintenance'));
  app.all('/api/creator/shutdown', requireCreatorAuth, handleCreatorPowerAction('shutdown'));
  app.all('/api/creator/power', requireCreatorAuth, handleCreatorPowerAction());
  app.all('/api/creator/config', requireCreatorAuth, handleCreatorPowerAction());
  app.post('/api/creator/sync-external', requireCreatorAuth, handleCreatorSyncExternal);
  app.post('/api/creator/notify', requireCreatorAuth, handleCreatorSendNotification);
  app.post('/api/creator/check-status-url', requireCreatorAuth, handleCreatorCheckStatusUrl);

  app.post('/api/server/heartbeat', handleUserHeartbeat);
  app.get('/api/server/stats', requireCreatorAuth, handleGetServerStats);

  // 9. Android Native APKs (Netflex.apk + AdminNet adminnet.apk)
  app.get('/api/android/apk-info', (_req, res) => {
    const dlDir = path.resolve(process.cwd(), 'public', 'downloads');
    const apkPath = path.join(dlDir, 'Netflex.apk');
    const zipPath = path.join(dlDir, 'Netflex-Android-APK.zip');
    const adminApkPath = path.join(dlDir, 'adminnet.apk');
    const adminZipPath = path.join(dlDir, 'AdminNet-APK.zip');
    const apkBytes = fs.existsSync(apkPath) ? fs.statSync(apkPath).size : 0;
    const zipBytes = fs.existsSync(zipPath) ? fs.statSync(zipPath).size : 0;
    const adminApkBytes = fs.existsSync(adminApkPath) ? fs.statSync(adminApkPath).size : 0;
    const adminZipBytes = fs.existsSync(adminZipPath) ? fs.statSync(adminZipPath).size : 0;
    res.json({
      version: '2.9.0',
      builtApkVersion: '2.9.0',
      sourceVersion: '3.0.0',
      isOutdatedPrebuilt: true,
      externalDownloadUrl: 'https://netflexappq.blogspot.com/?m=1',
      packageId: 'com.netflex.app',
      apkFilename: 'Netflex.apk',
      apkBytes,
      apkUrl: '/downloads/Netflex.apk',
      zipFilename: 'Netflex-Android-APK.zip',
      zipBytes,
      zipUrl: '/api/android/apk-zip',
      adminPackageId: 'com.netflex.admin',
      adminApkFilename: 'adminnet.apk',
      adminApkBytes,
      adminApkUrl: '/downloads/adminnet.apk',
      adminZipBytes,
      adminZipUrl: '/api/admin/apk-zip',
    });
  });

  app.get('/downloads/:file', (req, res, next) => {
    const f = req.params.file;
    if (
      f === 'Netflex.apk' ||
      f === 'Netflex-Android-APK.zip' ||
      f === 'adminnet.apk' ||
      f === 'AdminNet-APK.zip'
    ) {
      if (
        (f === 'Netflex.apk' || f === 'Netflex-Android-APK.zip') &&
        req.query.legacy !== '1'
      ) {
        const latestUrl = getActiveLatestDownloadUrl();
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.redirect(302, latestUrl);
        return;
      }
      const filePath = path.resolve(process.cwd(), 'public', 'downloads', f);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: `${f} package not built yet` });
        return;
      }
      recordApkDownload(req, f as TrackedApkArtifact);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      if (f.endsWith('.apk')) {
        res.type('application/vnd.android.package-archive');
      } else if (f.endsWith('.zip')) {
        res.type('application/zip');
      }
      res.download(filePath, f);
      return;
    }
    next();
  });

  app.get('/api/android/apk-zip', (req, res) => {
    if (req.query.legacy !== '1') {
      const latestUrl = getActiveLatestDownloadUrl();
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.redirect(302, latestUrl);
      return;
    }
    const zipPath = path.resolve(process.cwd(), 'public', 'downloads', 'Netflex-Android-APK.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'Netflex APK zip package not found' });
      return;
    }
    recordApkDownload(req, 'Netflex-Android-APK.zip');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.download(zipPath, 'Netflex-Android-APK.zip');
  });

  app.get('/api/admin/apk', (req, res) => {
    const apkPath = path.resolve(process.cwd(), 'public', 'downloads', 'adminnet.apk');
    if (!fs.existsSync(apkPath)) {
      res.status(404).json({ error: 'adminnet.apk package not found' });
      return;
    }
    recordApkDownload(req, 'adminnet.apk');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('application/vnd.android.package-archive');
    res.download(apkPath, 'adminnet.apk');
  });

  app.get('/api/admin/apk-zip', (req, res) => {
    const zipPath = path.resolve(process.cwd(), 'public', 'downloads', 'AdminNet-APK.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'AdminNet APK zip package not found' });
      return;
    }
    recordApkDownload(req, 'AdminNet-APK.zip');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.download(zipPath, 'AdminNet-APK.zip');
  });

  app.get('/api/android/twa-manifest', (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
    const origin = `${proto}://${host}`;
    const twa = {
      packageId: 'com.netflex.app',
      host,
      name: 'Netflex',
      launcherName: 'Netflex',
      display: 'standalone',
      themeColor: '#0A0B0E',
      navigationColor: '#0A0B0E',
      backgroundColor: '#0A0B0E',
      enableNotifications: false,
      startUrl: '/',
      iconUrl: `${origin}/pwa-512x512.png`,
      maskableIconUrl: `${origin}/pwa-maskable-512x512.png`,
      webManifestUrl: `${origin}/manifest.webmanifest`,
      fallbackType: 'customtabs',
      orientation: 'portrait',
      appVersionName: '3.0.0',
      appVersionCode: 21,
    };
    res.setHeader('Content-Disposition', 'attachment; filename="twa-manifest.json"');
    res.setHeader('Content-Type', 'application/json');
    res.send(JSON.stringify(twa, null, 2));
  });

  app.get('/api/android/export-script', (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
    const origin = `${proto}://${host}`;
    const script = `#!/usr/bin/env bash
set -euo pipefail

# Netflex Android APK Builder (Trusted Web Activity via Bubblewrap)
# Requirements: Node.js 18+, JDK 17, and Android SDK (or let Bubblewrap download them automatically)

APP_DIR="netflex-android-apk"
MANIFEST_URL="${origin}/manifest.webmanifest"

echo "Initializing Netflex Android APK project from $MANIFEST_URL..."
mkdir -p "$APP_DIR"
cd "$APP_DIR"

npx --yes @bubblewrap/cli init --manifest="$MANIFEST_URL"
npx --yes @bubblewrap/cli build

echo ""
echo "Build complete! Your downloadable APK is ready:"
ls -lh app-release-signed.apk 2>/dev/null || ls -lh *.apk
`;
    res.setHeader('Content-Disposition', 'attachment; filename="build-netflex-apk.sh"');
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.send(script);
  });

  // Serve frontend (Vite middleware in dev, static dist/ in prod)
  if (!isProduction) {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(`
export class ErrorOverlay extends HTMLElement {}
export function createHotContext() {
  return { accept(){}, dispose(){}, prune(){}, invalidate(){}, on(){}, off(){}, send(){} };
}
export function injectQuery(url) { return url; }
export function updateStyle(id, css) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    el.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(el);
  }
  el.textContent = css;
}
export function removeStyle(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}
`);
    });
    app.get(['/admin', '/admin/', '/admin.html'], async (req, res, next) => {
      try {
        const adminHtmlPath = path.resolve(process.cwd(), 'admin.html');
        const template = fs.readFileSync(adminHtmlPath, 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(['/admin', '/admin/', '/admin.html'], (_req, res) => {
      const adminHtml = path.join(distDir, 'admin.html');
      if (fs.existsSync(adminHtml)) {
        res.sendFile(adminHtml);
      } else {
        res.status(404).send('AdminNet panel not built');
      }
    });
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Netflex server listening on http://0.0.0.0:${PORT}`);
    setImmediate(() => {
      void Promise.allSettled([
        fetchMovieBoxHomeFeed('home', 1),
        fetchMovieBoxHomeFeed('movies', 1),
        fetchMovieBoxHomeFeed('series', 1),
        fetchMovieBoxHomeFeed('anime', 1),
        fetchDramachiTrending(),
      ]);
    });
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
