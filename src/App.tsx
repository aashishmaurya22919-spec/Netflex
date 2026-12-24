import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Film,
  History,
  Home,
  Link2,
  Megaphone,
  Menu,
  Play,
  RefreshCw,
  Search,
  Send,
  Share2,
  Tv,
  WifiOff,
} from 'lucide-react';
import type {
  AppSettings,
  AudioDubOption,
  CatalogItem,
  DownloadItem,
  HeroBanner,
  HomeFeedResponse,
  MediaDetails,
  MediaType,
  ProviderKind,
  ServerMaintenanceStatus,
  StreamRelease,
  SubtitleTrack,
  TvChannel,
  VegaProviderInfo,
  WatchHistoryItem,
} from './types';
import { PLATFORMS, PlatformIcon, PlatformRow, REPO_ICON_BY_PLATFORM } from './components/PlatformRow';
import { ProviderAvatar, ProviderPickerModal } from './components/ProviderPickerModal';
import { MediaCard } from './components/MediaCard';
import { DetailsModal } from './components/DetailsModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { LiveTvPlayerModal } from './components/LiveTvPlayerModal';
import { SearchView } from './components/SearchView';
import { LiveTvView } from './components/LiveTvView';
import { DownloadView } from './components/DownloadView';
import { WatchView } from './components/WatchView';
import { NetflexIntro } from './components/NetflexIntro';
import { MaintenanceScreen } from './components/MaintenanceScreen';
import { openTelegramExternal, TelegramJoinModal } from './components/TelegramJoinModal';
import { UpdatePopupModal } from './components/UpdatePopupModal';
import {
  APP_VERSION,
  DEFAULT_SERVER_STATUS,
  DEFAULT_TELEGRAM_JOIN,
  compareSemver,
  fetchAppStatusOnce,
  getClientPlatform,
  getRemoteApiBase,
  subscribeAppStatus,
} from './lib/remoteControl';
import {
  fetchMediaStreamsCached,
  fetchServerCapabilities,
  fetchVegaHomeFeed,
  fetchVegaProvidersList,
  parseDurationToSeconds,
  pickPreferredRelease,
  prefetchTitleData,
  proxyImageUrl,
  readCachedVegaHomeFeed,
  type VegaHomeFeedResponse,
} from './utils/media';
import {
  cancelOrDeleteInAppDownload,
  initInAppVault,
  resolveOfflinePlaybackUrl,
  retryInAppDownload,
  startInAppDownload,
} from './utils/inAppDownloads';

type NavDestination = 'home' | 'search' | 'livetv' | 'history';
const ADULT_CONTENT_PATTERN =
  /\b(18\+|adult|xxx|erotic|uncensored|ullu|altbalaji|kooku|hotshots|primeflix|desiflix|besharams|nuefliks|hunters|moodx)\b/i;
type CategoryTab =
  | 'home'
  | 'best'
  | 'kdrama'
  | 'cdrama'
  | 'thriller'
  | 'crime'
  | 'movies'
  | 'series'
  | 'anime'
  | 'asian';

const DEFAULT_SETTINGS: AppSettings = {
  defaultQuality: 'auto',
  preferredLanguage: 'Original',
  autoPlayNextEpisode: true,
  enableDramachi: true,
  tvPlaylists: [
    {
      name: 'Popular Live TV',
      url: 'builtin://verified-tv',
    },
    {
      name: 'Global Movies TV',
      url: 'https://iptv-org.github.io/iptv/categories/movies.m3u',
    },
    {
      name: 'India & Hindi Live',
      url: 'https://iptv-org.github.io/iptv/languages/hin.m3u',
    },
    {
      name: 'Live News Channels',
      url: 'https://iptv-org.github.io/iptv/categories/news.m3u',
    },
    {
      name: 'Music & Entertainment',
      url: 'https://iptv-org.github.io/iptv/categories/music.m3u',
    },
  ],
  addons: [],
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem('netflex_device_id_v1');
    if (existing && /^[a-zA-Z0-9_-]{6,80}$/.test(existing)) return existing;
    const next = `nf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem('netflex_device_id_v1', next);
    return next;
  } catch {
    return `nf_ephemeral_${Date.now().toString(36)}`;
  }
}

export default function App() {
  return <NetflexMainApp />;
}

const TG_JOINED_DAY_STORAGE_KEY = 'netflex_tg_joined_day_v2';
const UPDATE_DISMISSED_STORAGE_KEY = 'netflex_update_dismissed_v1';
const FAMILY_MODE_STORAGE_KEY = 'netflex_family_mode_v1';

function getLocalDayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function readTelegramJoinedToday(): boolean {
  const today = getLocalDayKey();
  try {
    if (typeof window !== 'undefined' && window.NetflexAndroid?.isNativeApp?.()) {
      return (
        Boolean(window.NetflexAndroid?.hasJoinedTelegram?.()) ||
        localStorage.getItem(TG_JOINED_DAY_STORAGE_KEY) === today
      );
    }
    return localStorage.getItem(TG_JOINED_DAY_STORAGE_KEY) === today;
  } catch {
    return false;
  }
}

function NetflexMainApp() {
  const [showIntro, setShowIntro] = useState(true);
  const [activeNav, setActiveNav] = useState<NavDestination>('home');
  const [historySubTab, setHistorySubTab] = useState<'history' | 'downloads'>('history');
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [familyMode, setFamilyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(FAMILY_MODE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [activeCategory, setActiveCategory] = useState<CategoryTab>('home');

  const [serverStatus, setServerStatus] = useState<ServerMaintenanceStatus>(
    DEFAULT_SERVER_STATUS
  );
  const [statusTick, setStatusTick] = useState(0);
  const [telegramJoinedToday, setTelegramJoinedToday] = useState<boolean>(() =>
    readTelegramJoinedToday()
  );
  const [dismissedUpdateVer, setDismissedUpdateVer] = useState<string>(() => {
    try {
      return localStorage.getItem(UPDATE_DISMISSED_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const [homeFeed, setHomeFeed] = useState<HomeFeedResponse | null>(null);
  const [loadingHome, setLoadingHome] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroImgFallback, setHeroImgFallback] = useState(0);

  const [activePlatform, setActivePlatform] = useState<string | null>(null);
  const [activeOttBrandId, setActiveOttBrandId] = useState<string | null>(null);
  const [platformItems, setPlatformItems] = useState<CatalogItem[]>([]);
  const [platformFeedPayload, setPlatformFeedPayload] = useState<{
    hero?: HeroBanner[];
    sections?: HomeFeedResponse['sections'];
  } | null>(null);
  const [loadingPlatform, setLoadingPlatform] = useState(false);
  const [sonyLiveChannels, setSonyLiveChannels] = useState<TvChannel[]>([]);
  const [loadingSonyLive, setLoadingSonyLive] = useState(false);
  const [sonyFilter, setSonyFilter] = useState<'all' | 'sports' | 'entertainment'>('all');

  const [providerPickerOpen, setProviderPickerOpen] = useState(false);
  const [showAllProviders, setShowAllProviders] = useState(true);
  const [vegaProviders, setVegaProviders] = useState<VegaProviderInfo[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [activeVegaProvider, setActiveVegaProvider] = useState<VegaProviderInfo | null>(null);
  const [vegaHomeFeed, setVegaHomeFeed] = useState<VegaHomeFeedResponse | null>(null);
  const [loadingVegaHome, setLoadingVegaHome] = useState(false);
  const [vegaHomeError, setVegaHomeError] = useState<string | null>(null);
  const [vegaFilter, setVegaFilter] = useState('');
  const [loadingMoreVega, setLoadingMoreVega] = useState(false);
  const [vegaHasMore, setVegaHasMore] = useState(true);
  const vegaPageRef = useRef(1);
  const loadMoreVegaRef = useRef<HTMLDivElement | null>(null);
  const heroTouchStartXRef = useRef<number | null>(null);

  const [selectedTitle, setSelectedTitle] = useState<{
    id: string;
    provider: ProviderKind;
    title?: string;
    posterUrl?: string | null;
    mediaType?: MediaType;
  } | null>(null);

  const [playerState, setPlayerState] = useState<{
    title: string;
    subtitleLabel?: string;
    releases: StreamRelease[];
    selectedRelease?: StreamRelease;
    subtitles?: SubtitleTrack[];
    directStreamUrl?: string;
    directStreamHeaders?: Record<string, string>;
    liveChannels?: TvChannel[];
    liveChannelIndex?: number;
    livePlaylistUrl?: string;
    revokeUrl?: () => void;
    mediaMeta?: {
      details: MediaDetails;
      season: number;
      episode: number;
    };
  } | null>(null);

  const [favorites, setFavorites] = useState<CatalogItem[]>(() =>
    readStorage<CatalogItem[]>('moviebox_favorites', [])
  );
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [history, setHistory] = useState<WatchHistoryItem[]>(() =>
    readStorage<WatchHistoryItem[]>('moviebox_history', [])
  );
  const [settings] = useState<AppSettings>(() =>
    readStorage<AppSettings>('moviebox_settings', DEFAULT_SETTINGS)
  );

  const isAndroidApk =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost' ||
      window.location.protocol === 'file:' ||
      Boolean(window.NetflexAndroid?.isNativeApp?.()));

  // Re-check daily Telegram check-in whenever day changes or app comes back to foreground
  useEffect(() => {
    const syncDailyTelegram = () => {
      setTelegramJoinedToday(readTelegramJoinedToday());
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncDailyTelegram();
    };
    window.addEventListener('focus', syncDailyTelegram);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', syncDailyTelegram);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Remote Creator Control URL Subscription (SSE + live poll across Web & Android APK)
  useEffect(() => {
    const unsub = subscribeAppStatus((nextStatus) => {
      setServerStatus(nextStatus);
    });
    return () => unsub();
  }, [statusTick]);

  // Server Device / User Presence Heartbeat
  useEffect(() => {
    const deviceId = getOrCreateDeviceId();
    const platform = getClientPlatform();
    const sendHeartbeat = () => {
      const apiBase = getRemoteApiBase();
      const targetUrl = apiBase
        ? `${apiBase}/api/server/heartbeat`
        : '/api/server/heartbeat';
      void fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          platform,
          appVersion:
            window.NetflexAndroid?.getAppVersion?.() ||
            (isAndroidApk ? '3.0.0' : '3.0.0-web'),
        }),
      }).catch(() => {});
    };
    sendHeartbeat();
    const timer = setInterval(sendHeartbeat, 45_000);
    return () => clearInterval(timer);
  }, [isAndroidApk]);

  useEffect(() => {
    void fetchServerCapabilities();
    let cleanup: (() => void) | undefined;
    void initInAppVault((items) => {
      setDownloads(items);
    }).then((unsub) => {
      cleanup = unsub;
    });
    return () => {
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('moviebox_favorites', JSON.stringify(favorites));
  }, [favorites]);

  useEffect(() => {
    localStorage.setItem('moviebox_history', JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(FAMILY_MODE_STORAGE_KEY, familyMode ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }, [familyMode]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const navStateRef = useRef({
    hasPlayer: false,
    hasDetails: false,
    hasProviderPicker: false,
    hasMore: false,
    hasVegaProvider: false,
    hasPlatform: false,
    activeNav: 'home' as NavDestination,
  });

  useEffect(() => {
    navStateRef.current = {
      hasPlayer: Boolean(playerState),
      hasDetails: Boolean(selectedTitle),
      hasProviderPicker: providerPickerOpen,
      hasMore: moreOpen,
      hasVegaProvider: Boolean(activeVegaProvider),
      hasPlatform: Boolean(activePlatform),
      activeNav,
    };
  }, [
    playerState,
    selectedTitle,
    providerPickerOpen,
    moreOpen,
    activeVegaProvider,
    activePlatform,
    activeNav,
  ]);

  useEffect(() => {
    window.__netflexHandleBack = () => {
      const st = navStateRef.current;
      if (st.hasPlayer) {
        setPlayerState((prev) => {
          prev?.revokeUrl?.();
          return null;
        });
        return true;
      }
      if (st.hasDetails) {
        if (window.__netflexExitWatchFullscreen?.()) {
          return true;
        }
        setSelectedTitle(null);
        return true;
      }
      if (st.hasProviderPicker) {
        setProviderPickerOpen(false);
        return true;
      }
      if (st.hasMore) {
        setMoreOpen(false);
        return true;
      }
      if (st.hasPlatform || st.hasVegaProvider) {
        setActivePlatform(null);
        setActiveOttBrandId(null);
        setActiveVegaProvider(null);
        setVegaHomeFeed(null);
        setVegaFilter('');
        vegaPageRef.current = 1;
        setVegaHasMore(true);
        setHeroIdx(0);
        setHeroImgFallback(0);
        return true;
      }
      if (st.activeNav !== 'home') {
        setActiveNav('home');
        return true;
      }
      return false;
    };
    return () => {
      delete window.__netflexHandleBack;
    };
  }, []);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const feedCacheRef = useRef<Partial<Record<CategoryTab, HomeFeedResponse>>>({});

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const fetchHomeFeedWithFallback = useCallback(
    async (tab: CategoryTab, signal?: AbortSignal): Promise<HomeFeedResponse | null> => {
      const qs = `/api/moviebox/home?tab=${encodeURIComponent(tab)}`;
      const isValidFeed = (d: HomeFeedResponse | null): d is HomeFeedResponse =>
        Boolean(d && ((d.sections?.length || 0) > 0 || (d.hero?.length || 0) > 0));

      try {
        const res = await fetch(qs, { signal });
        if (res.ok) {
          const parsed = (await res.json().catch(() => null)) as HomeFeedResponse | null;
          if (isValidFeed(parsed)) return parsed;
        }
      } catch (err) {
        if (signal?.aborted) throw err;
      }

      if (
        typeof window !== 'undefined' &&
        (window.location.hostname === '127.0.0.1' || Boolean(window.NetflexAndroid?.isNativeApp?.()))
      ) {
        const remoteBase = getRemoteApiBase();
        if (remoteBase) {
          const rRes = await fetch(`${remoteBase}${qs}`, {
            headers: { Accept: 'application/json' },
            signal,
          }).catch(() => null);
          if (rRes?.ok) {
            const rText = await rRes.text().catch(() => '');
            if (rText.trim() && !rText.trim().startsWith('<')) {
              try {
                const parsed = JSON.parse(rText) as HomeFeedResponse;
                if (isValidFeed(parsed)) return parsed;
              } catch {
                // ignore parse error
              }
            }
          }
        }
      }
      return null;
    },
    []
  );

  const loadHomeTab = useCallback(
    async (tab: CategoryTab, force = false) => {
      setHeroIdx(0);
      const memCached = !force ? feedCacheRef.current[tab] : undefined;
      if (memCached && ((memCached.sections?.length || 0) > 0 || (memCached.hero?.length || 0) > 0)) {
        setHomeFeed(memCached);
        setLoadingHome(false);
        setHomeError(null);
        return;
      }

      let servedStale = false;
      if (!force) {
        try {
          const rawDisk = localStorage.getItem(`netflex_feed_v3_${tab}`);
          if (rawDisk) {
            const parsed = JSON.parse(rawDisk) as { ts: number; data: HomeFeedResponse };
            const validCached =
              parsed?.data &&
              ((parsed.data.sections?.length || 0) > 0 || (parsed.data.hero?.length || 0) > 0);
            if (validCached) {
              feedCacheRef.current[tab] = parsed.data;
              setHomeFeed(parsed.data);
              setLoadingHome(false);
              setHomeError(null);
              servedStale = true;
              const age = Date.now() - parsed.ts;
              if (age < 3 * 60 * 1000) {
                return;
              }
              if (age < 15 * 60 * 1000) {
                void fetchHomeFeedWithFallback(tab)
                  .then((data) => {
                    if (!data) return;
                    feedCacheRef.current[tab] = data;
                    setHomeFeed((prev) => (activeCategory === tab ? data : prev));
                    try {
                      localStorage.setItem(
                        `netflex_feed_v3_${tab}`,
                        JSON.stringify({ ts: Date.now(), data })
                      );
                    } catch {
                      // ignore quota errors
                    }
                  })
                  .catch(() => {});
                return;
              }
            }
          }
        } catch {
          // ignore storage errors
        }
      }

      if (!servedStale) {
        setLoadingHome(true);
      }
      setHomeError(null);
      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), 24000);
      try {
        let data = await fetchHomeFeedWithFallback(tab, ctrl.signal);
        if (!data && !ctrl.signal.aborted) {
          await new Promise((r) => setTimeout(r, 700));
          if (!ctrl.signal.aborted) {
            data = await fetchHomeFeedWithFallback(tab, ctrl.signal);
          }
        }
        if (!data) throw new Error('Unable to connect to Netflex catalog');
        feedCacheRef.current[tab] = data;
        setHomeFeed(data);
        try {
          localStorage.setItem(
            `netflex_feed_v3_${tab}`,
            JSON.stringify({ ts: Date.now(), data })
          );
        } catch {
          // ignore quota errors
        }
      } catch (err) {
        if (!servedStale) {
          setHomeError(err instanceof Error ? err.message : 'Failed to load catalog');
        }
      } finally {
        clearTimeout(timeoutId);
        setLoadingHome(false);
      }
    },
    [activeCategory, fetchHomeFeedWithFallback]
  );

  useEffect(() => {
    void loadHomeTab(activeCategory);
  }, [activeCategory, loadHomeTab]);

  // Idle-scheduled light tab prefetching (no background Vega scraping flood)
  const hasPrimaryHomeFeed = Boolean(homeFeed && (homeFeed.sections?.length || 0) > 0);
  useEffect(() => {
    if (!hasPrimaryHomeFeed) return;
    let cancelled = false;
    const runIdlePrefetch = async () => {
      for (const tab of ['best', 'kdrama'] as CategoryTab[]) {
        if (cancelled) return;
        if (!feedCacheRef.current[tab]) {
          try {
            const data = await fetchHomeFeedWithFallback(tab);
            if (data && !cancelled) {
              feedCacheRef.current[tab] = data;
              try {
                localStorage.setItem(
                  `netflex_feed_v3_${tab}`,
                  JSON.stringify({ ts: Date.now(), data })
                );
              } catch {
                // ignore quota errors
              }
            }
          } catch {
            // ignore prefetch failure
          }
        }
      }
    };

    const timer = setTimeout(() => {
      const ric = (window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }).requestIdleCallback;
      if (ric) {
        ric(() => {
          if (!cancelled) void runIdlePrefetch();
        }, { timeout: 2500 });
      } else {
        void runIdlePrefetch();
      }
    }, 3200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hasPrimaryHomeFeed, fetchHomeFeedWithFallback]);

  useEffect(() => {
    if (!activePlatform || activePlatform === 'sonyliv') {
      setPlatformItems([]);
      setPlatformFeedPayload(null);
      setLoadingPlatform(false);
      return;
    }
    let cancelled = false;
    async function loadPlatform() {
      setLoadingPlatform(true);
      try {
        const qs = `/api/moviebox/platform?name=${encodeURIComponent(activePlatform!)}`;
        type PlatformApiResp = {
          items?: CatalogItem[];
          hero?: HeroBanner[];
          sections?: HomeFeedResponse['sections'];
        };
        let payload: PlatformApiResp | null = null;
        const res = await fetch(qs).catch(() => null);
        if (res?.ok) {
          payload = (await res.json().catch(() => null)) as PlatformApiResp | null;
        }
        const hasData = Boolean(
          payload && ((payload.sections?.length || 0) > 0 || (payload.items?.length || 0) > 0)
        );
        if (
          !hasData &&
          typeof window !== 'undefined' &&
          (window.location.hostname === '127.0.0.1' || Boolean(window.NetflexAndroid?.isNativeApp?.()))
        ) {
          const remoteBase = getRemoteApiBase();
          if (remoteBase) {
            const rRes = await fetch(`${remoteBase}${qs}`).catch(() => null);
            if (rRes?.ok) {
              const rData = (await rRes.json().catch(() => null)) as PlatformApiResp | null;
              if (rData && ((rData.sections?.length || 0) > 0 || (rData.items?.length || 0) > 0)) {
                payload = rData;
              }
            }
          }
        }
        if (!cancelled) {
          setPlatformItems(payload?.items || []);
          setPlatformFeedPayload(
            payload?.sections?.length
              ? { hero: payload.hero || [], sections: payload.sections }
              : null
          );
        }
      } catch {
        if (!cancelled) {
          setPlatformItems([]);
          setPlatformFeedPayload(null);
        }
      } finally {
        if (!cancelled) setLoadingPlatform(false);
      }
    }
    loadPlatform();
    return () => {
      cancelled = true;
    };
  }, [activePlatform]);

  // Load live SonyLIV & Sony Sports channels inside SonyLIV OTT view
  useEffect(() => {
    if (activePlatform !== 'sonyliv') {
      setLoadingSonyLive(false);
      return;
    }
    let cancelled = false;
    async function loadSonyChannels() {
      setLoadingSonyLive(true);
      const playlistUrl = 'builtin://in-geo-locked';
      const qs = `/api/tv/channels?playlist=${encodeURIComponent(playlistUrl)}`;
      let allChannels: TvChannel[] = [];
      try {
        const res = await fetch(qs).catch(() => null);
        if (res?.ok) {
          const data = (await res.json().catch(() => null)) as { channels?: TvChannel[] } | null;
          allChannels = data?.channels || [];
        }
        if (
          allChannels.length === 0 &&
          typeof window !== 'undefined' &&
          (window.location.hostname === '127.0.0.1' || Boolean(window.NetflexAndroid?.isNativeApp?.()))
        ) {
          const remoteBase = getRemoteApiBase();
          if (remoteBase) {
            const rRes = await fetch(`${remoteBase}${qs}`).catch(() => null);
            if (rRes?.ok) {
              const rData = (await rRes.json().catch(() => null)) as { channels?: TvChannel[] } | null;
              allChannels = rData?.channels || [];
            }
          }
        }
      } catch {
        // ignore network errors
      }
      if (cancelled) return;
      const sonyFiltered = allChannels.filter(
        (c) =>
          /\bsony\b|\bset\s*hd\b|\bset\s*india\b/i.test(c.name) ||
          /sony/i.test(c.group || '')
      );
      const rankSony = (ch: TvChannel): number => {
        const n = ch.name.toLowerCase();
        if (n.includes('set hd') || n === 'set') return 0;
        if (n.includes('sports ten 1') || n.includes('sports 1')) return 1;
        if (n.includes('sports ten 2') || n.includes('sports 2')) return 2;
        if (n.includes('sports ten 3') || n.includes('sports 3')) return 3;
        if (n.includes('sports ten 5') || n.includes('sports 5')) return 4;
        if (n.includes('sports')) return 5;
        if (n.includes('sab')) return 6;
        if (n.includes('max')) return 7;
        if (n.includes('pix')) return 8;
        if (n.includes('bbc')) return 9;
        return 12;
      };
      sonyFiltered.sort((a, b) => rankSony(a) - rankSony(b));
      setSonyLiveChannels(sonyFiltered);
      setLoadingSonyLive(false);
    }
    void loadSonyChannels();
    return () => {
      cancelled = true;
    };
  }, [activePlatform]);

  // Fetch Vega provider catalog list (42 active by default or all 70)
  useEffect(() => {
    let cancelled = false;
    setLoadingProviders(true);
    void fetchVegaProvidersList(showAllProviders)
      .then((list) => {
        if (!cancelled) setVegaProviders(list);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingProviders(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showAllProviders]);

  const vegaReqIdRef = useRef(0);

  const loadVegaProviderFeed = useCallback(
    async (provider: VegaProviderInfo, filter: string, force = false) => {
      const reqId = ++vegaReqIdRef.current;
      vegaPageRef.current = 1;
      setVegaHasMore(true);
      setLoadingMoreVega(false);
      setVegaHomeError(null);
      setHeroIdx(0);
      setHeroImgFallback(0);

      const isMirrorFamily = ['netflixMirror', 'primeMirror', 'disneyMirror'].includes(provider.value);
      const cached = !force ? readCachedVegaHomeFeed(provider.value, filter, 1) : null;
      if (cached) {
        setVegaHomeFeed(cached.data);
        setLoadingVegaHome(false);
        const firstCount = cached.data.sections?.[0]?.items?.length || 0;
        if (filter !== '' && !isMirrorFamily && firstCount > 22) {
          vegaPageRef.current = 2;
        }
        setVegaHasMore(firstCount >= 8);
        if (cached.fresh) return;
      } else {
        setLoadingVegaHome(true);
      }

      try {
        const data = await fetchVegaHomeFeed(provider.value, filter, 1);
        if (vegaReqIdRef.current !== reqId) return;
        setVegaHomeFeed(data);
        setVegaHomeError(null);
        const firstCount = data.sections?.[0]?.items?.length || 0;
        if (filter !== '' && !isMirrorFamily && firstCount > 22) {
          vegaPageRef.current = 2;
        }
        setVegaHasMore(firstCount >= 8);
      } catch (err) {
        if (vegaReqIdRef.current !== reqId) return;
        if (!cached) {
          setVegaHomeFeed(null);
          setVegaHomeError(
            err instanceof Error ? err.message : 'Unable to load provider catalog'
          );
        }
      } finally {
        if (vegaReqIdRef.current === reqId) {
          setLoadingVegaHome(false);
        }
      }
    },
    []
  );

  const handleLoadMoreVega = useCallback(async () => {
    if (!activeVegaProvider || loadingMoreVega || !vegaHasMore) return;
    const reqId = vegaReqIdRef.current;
    const nextPage = vegaPageRef.current + 1;
    setLoadingMoreVega(true);
    try {
      const data = await fetchVegaHomeFeed(activeVegaProvider.value, vegaFilter, nextPage);
      if (vegaReqIdRef.current !== reqId) return;
      const incomingSections = data.sections || [];
      const incomingItems = incomingSections.flatMap((s) => s.items || []);
      if (incomingItems.length === 0) {
        setVegaHasMore(false);
        return;
      }
      vegaPageRef.current = nextPage;
      let addedCount = 0;
      setVegaHomeFeed((prev) => {
        if (!prev) return data;
        const nextSections = [...(prev.sections || [])];
        if (nextSections.length === 0) {
          addedCount = incomingItems.length;
          return { ...prev, sections: incomingSections };
        }
        const existingIds = new Set(
          nextSections.flatMap((sec) => sec.items.map((it) => `${it.provider}:${it.id}`))
        );
        const uniqueNew = incomingItems.filter((it) => {
          const key = `${it.provider}:${it.id}`;
          if (existingIds.has(key)) return false;
          existingIds.add(key);
          return true;
        });
        addedCount = uniqueNew.length;
        if (uniqueNew.length === 0) return prev;
        const targetIdx = nextSections.length - 1;
        nextSections[targetIdx] = {
          ...nextSections[targetIdx],
          items: [...nextSections[targetIdx].items, ...uniqueNew],
        };
        return { ...prev, sections: nextSections };
      });
      setVegaHasMore(addedCount >= 6);
    } catch {
      setVegaHasMore(false);
    } finally {
      if (vegaReqIdRef.current === reqId) {
        setLoadingMoreVega(false);
      }
    }
  }, [activeVegaProvider, loadingMoreVega, vegaFilter, vegaHasMore]);

  useEffect(() => {
    if (!activeVegaProvider) {
      vegaReqIdRef.current += 1;
      vegaPageRef.current = 1;
      setVegaHasMore(true);
      setLoadingMoreVega(false);
      setVegaHomeFeed(null);
      setVegaHomeError(null);
      setLoadingVegaHome(false);
      return;
    }
    void loadVegaProviderFeed(activeVegaProvider, vegaFilter);
  }, [activeVegaProvider, vegaFilter, loadVegaProviderFeed]);

  const handleSelectVegaProvider = useCallback(
    (provider: VegaProviderInfo | null, brandId: string | null = null) => {
      setActiveVegaProvider(provider);
      setVegaFilter('');
      vegaPageRef.current = 1;
      setVegaHasMore(true);
      setHeroIdx(0);
      setHeroImgFallback(0);
      if (provider) {
        setActivePlatform(null);
        setActiveOttBrandId(brandId);
      } else {
        setActiveOttBrandId(null);
      }
    },
    []
  );

  const handleExitOttMode = useCallback(() => {
    setActivePlatform(null);
    setActiveOttBrandId(null);
    setActiveVegaProvider(null);
    setVegaHomeFeed(null);
    setVegaFilter('');
    setSonyFilter('all');
    vegaPageRef.current = 1;
    setVegaHasMore(true);
    setHeroIdx(0);
    setHeroImgFallback(0);
  }, []);

  const handleSelectOttPlatform = useCallback(
    (p: string | null) => {
      if (!p) {
        handleExitOttMode();
        return;
      }
      const plat = PLATFORMS.find((x) => x.id === p);
      if (plat?.vegaProvider) {
        const vegaMatch: VegaProviderInfo =
          vegaProviders.find((vp) => vp.value === plat.vegaProvider) || {
            value: plat.vegaProvider,
            displayName: plat.label,
            version: '1.0',
            icon: REPO_ICON_BY_PLATFORM[p] || '',
            type: 'vega',
            disabled: false,
          };
        handleSelectVegaProvider(vegaMatch, p);
        return;
      }
      setActiveVegaProvider(null);
      setActiveOttBrandId(p);
      setActivePlatform(p);
      setSonyFilter('all');
      setHeroIdx(0);
      setHeroImgFallback(0);
    },
    [handleExitOttMode, handleSelectVegaProvider, vegaProviders]
  );

  useEffect(() => {
    const el = loadMoreVegaRef.current;
    if (
      !el ||
      !activeVegaProvider ||
      vegaFilter === '' ||
      !vegaHasMore ||
      loadingMoreVega ||
      ['netflixMirror', 'primeMirror', 'disneyMirror'].includes(activeVegaProvider.value)
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void handleLoadMoreVega();
        }
      },
      { rootMargin: '500px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeVegaProvider, vegaFilter, vegaHasMore, loadingMoreVega, handleLoadMoreVega]);

  const toggleFavorite = useCallback((item: CatalogItem) => {
    setFavorites((prev) => {
      const exists = prev.some(
        (f) => f.id === item.id && f.provider === item.provider
      );
      if (exists) {
        return prev.filter(
          (f) => !(f.id === item.id && f.provider === item.provider)
        );
      }
      return [item, ...prev];
    });
  }, []);

  const handleQueueDownload = useCallback(
    ({
      title,
      posterUrl,
      release,
    }: {
      title: string;
      posterUrl: string | null;
      release: StreamRelease;
    }) => {
      void startInAppDownload({ title, posterUrl, release });
    },
    []
  );

  const handlePlayOffline = useCallback(async (item: DownloadItem) => {
    const resolved = await resolveOfflinePlaybackUrl(item);
    if (!resolved) return;

    const offlineRelease: StreamRelease = {
      id: `offline-${item.id}`,
      filename: item.filename,
      quality: item.quality || 'Offline MP4',
      codec: item.codec || null,
      sizeBytes: item.sizeBytes,
      season: null,
      episode: null,
      mirrors: [
        {
          label: 'Saved in App',
          url: resolved.url,
          headers: {},
          format: 'mp4',
        },
      ],
    };

    const releases: StreamRelease[] = [offlineRelease];
    if (item.sourceUrl) {
      releases.push({
        id: `offline-fallback-${item.id}`,
        filename: item.filename,
        quality: item.quality || 'Stream',
        codec: item.codec || null,
        sizeBytes: item.sizeBytes,
        season: null,
        episode: null,
        mirrors: [
          {
            label: `${item.quality || 'HD'} Online Fallback`,
            url: item.sourceUrl,
            headers: {
              ...(item.cookie ? { Cookie: item.cookie } : {}),
              ...(item.referer ? { Referer: item.referer } : {}),
            },
            format: 'mp4',
          },
        ],
      });
    }

    setPlayerState({
      title: item.title,
      subtitleLabel: `Saved in App · ${item.quality}`,
      releases,
      selectedRelease: offlineRelease,
      revokeUrl: resolved.revoke,
    });
  }, []);

  const handlePlayChannel = useCallback(
    (channel: TvChannel, playlistChannels?: TvChannel[], playlistUrl?: string) => {
      const list = playlistChannels && playlistChannels.length > 0 ? playlistChannels : [channel];
      const idx = Math.max(
        0,
        list.findIndex((c) => c.id === channel.id && c.streamUrl === channel.streamUrl)
      );
      const headers: Record<string, string> = {};
      if (channel.referer) headers.Referer = channel.referer;
      if (channel.userAgent) headers['User-Agent'] = channel.userAgent;
      if (channel.cookie) headers.Cookie = channel.cookie;

      setPlayerState((prev) => ({
        title: channel.name,
        subtitleLabel: `Live TV · ${channel.group}`,
        releases: [],
        directStreamUrl: channel.streamUrl,
        directStreamHeaders: headers,
        liveChannels: list,
        liveChannelIndex: idx,
        livePlaylistUrl: playlistUrl ?? prev?.livePlaylistUrl,
      }));
    },
    []
  );

  const handleUpdateLiveChannel = useCallback(
    (updatedChannel: TvChannel, updatedList?: TvChannel[]) => {
      setPlayerState((prev) => {
        if (!prev) return null;
        const baseList =
          updatedList && updatedList.length > 0
            ? updatedList
            : (prev.liveChannels || [updatedChannel]).map((ch) =>
                ch.id === updatedChannel.id ? updatedChannel : ch
              );
        let idx = baseList.findIndex(
          (c) => c.id === updatedChannel.id && c.streamUrl === updatedChannel.streamUrl
        );
        if (idx < 0) {
          idx = baseList.findIndex((c) => c.id === updatedChannel.id);
        }
        const safeIdx = Math.max(0, idx >= 0 ? idx : prev.liveChannelIndex || 0);
        const resolvedChannel = baseList[safeIdx] || updatedChannel;
        const headers: Record<string, string> = {};
        if (resolvedChannel.referer) headers.Referer = resolvedChannel.referer;
        if (resolvedChannel.userAgent) headers['User-Agent'] = resolvedChannel.userAgent;
        if (resolvedChannel.cookie) headers.Cookie = resolvedChannel.cookie;

        return {
          ...prev,
          title: resolvedChannel.name,
          subtitleLabel: `Live TV · ${resolvedChannel.group}`,
          directStreamUrl: resolvedChannel.streamUrl,
          directStreamHeaders: headers,
          liveChannels: baseList,
          liveChannelIndex: safeIdx,
        };
      });
    },
    []
  );

  const handleSelectItem = useCallback((sel: CatalogItem) => {
    setSelectedTitle({
      id: sel.id,
      provider: sel.provider,
      title: sel.title,
      posterUrl: sel.posterUrl,
      mediaType: sel.mediaType,
    });
  }, []);

  const activePlatformObj = PLATFORMS.find((p) => p.id === activePlatform);
  const activePlatformLabel = activePlatformObj?.label || activePlatform;

  const resolvedOttBrandId = useMemo(() => {
    if (activeOttBrandId) return activeOttBrandId;
    if (activePlatform) return activePlatform;
    if (activeVegaProvider?.value === 'netflixMirror') return 'netflix';
    if (activeVegaProvider?.value === 'primeMirror') return 'prime';
    if (activeVegaProvider?.value === 'disneyMirror') return 'disney';
    return null;
  }, [activeOttBrandId, activePlatform, activeVegaProvider]);

  const resolvedOttLabel = useMemo(() => {
    if (resolvedOttBrandId) {
      const plat = PLATFORMS.find((p) => p.id === resolvedOttBrandId);
      if (plat) return plat.label;
    }
    return activeVegaProvider?.displayName || activePlatformLabel || null;
  }, [resolvedOttBrandId, activeVegaProvider, activePlatformLabel]);

  const platformFeed = useMemo<HomeFeedResponse | null>(() => {
    if (!activePlatform || activeVegaProvider) return null;
    if (platformFeedPayload?.sections && platformFeedPayload.sections.length > 0) {
      return {
        tab: activePlatform,
        hero: platformFeedPayload.hero || [],
        sections: platformFeedPayload.sections,
      };
    }
    const brandName = activePlatformLabel || 'OTT';
    const heroItems = platformItems.slice(0, 6).map((item) => ({
      id: item.id,
      provider: item.provider,
      mediaType: item.mediaType,
      tag: `${brandName} Spotlight`,
      title: item.title,
      year: item.year || '',
      rating: item.rating || '',
      genre: item.mediaType === 'series' ? 'Series' : 'Film',
      backdropUrl: item.posterUrl,
      posterUrl: item.posterUrl,
    }));

    const sections: HomeFeedResponse['sections'] = [];
    if (platformItems.length > 0) {
      sections.push({
        id: `${activePlatform}-top10`,
        title: `Top 10 on ${brandName}`,
        layout: 'ranked',
        items: platformItems.slice(0, 10),
      });
      const movies = platformItems.filter((it) => it.mediaType === 'movie');
      if (movies.length > 0) {
        sections.push({
          id: `${activePlatform}-movies`,
          title: `Popular Movies on ${brandName}`,
          items: movies,
        });
      }
      const series = platformItems.filter((it) => it.mediaType === 'series');
      if (series.length > 0) {
        sections.push({
          id: `${activePlatform}-series`,
          title: `Series & Originals`,
          items: series,
        });
      }
    }
    return {
      tab: activePlatform,
      hero: heroItems,
      sections,
    };
  }, [activePlatform, activeVegaProvider, activePlatformLabel, platformItems, platformFeedPayload]);

  const visibleVegaProviders = useMemo(
    () =>
      familyMode
        ? vegaProviders.filter(
            (vp) =>
              !ADULT_CONTENT_PATTERN.test(vp.displayName) &&
              !ADULT_CONTENT_PATTERN.test(vp.value)
          )
        : vegaProviders,
    [familyMode, vegaProviders]
  );

  const isInOttAppMode = Boolean(activeVegaProvider || activePlatform);
  const rawEffectiveFeed = activeVegaProvider
    ? vegaHomeFeed
    : activePlatform
    ? platformFeed
    : homeFeed;
  const effectiveFeed = useMemo(() => {
    if (!rawEffectiveFeed || !familyMode) return rawEffectiveFeed;
    return {
      ...rawEffectiveFeed,
      hero: (rawEffectiveFeed.hero || []).filter(
        (h) => !ADULT_CONTENT_PATTERN.test(`${h.title} ${h.genre || ''} ${h.tag || ''}`)
      ),
      sections: (rawEffectiveFeed.sections || [])
        .filter((s) => !ADULT_CONTENT_PATTERN.test(s.title))
        .map((s) => ({
          ...s,
          items: s.items.filter((it) => !ADULT_CONTENT_PATTERN.test(it.title)),
        }))
        .filter((s) => s.items.length > 0),
    };
  }, [rawEffectiveFeed, familyMode]);
  const effectiveLoadingHome = activeVegaProvider
    ? loadingVegaHome
    : activePlatform
    ? loadingPlatform
    : loadingHome;
  const effectiveHomeError = activeVegaProvider
    ? vegaHomeError
    : activePlatform
    ? null
    : homeError;

  const catalogPool = useMemo<CatalogItem[]>(() => {
    const out: CatalogItem[] = [];
    const seen = new Set<string>();
    const add = (it?: CatalogItem | null) => {
      if (!it?.id) return;
      if (familyMode && ADULT_CONTENT_PATTERN.test(it.title)) return;
      const k = `${it.provider}:${it.id}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(it);
    };
    for (const sec of vegaHomeFeed?.sections || []) {
      for (const it of sec.items || []) add(it);
    }
    for (const sec of homeFeed?.sections || []) {
      for (const it of sec.items || []) add(it);
    }
    for (const it of platformItems) add(it);
    for (const cached of Object.values(feedCacheRef.current)) {
      if (!cached) continue;
      for (const sec of cached.sections || []) {
        for (const it of sec.items || []) add(it);
      }
    }
    return out;
  }, [vegaHomeFeed, homeFeed, platformItems, familyMode]);

  const isSonyLivMode = activePlatform === 'sonyliv';
  const inOttMode = Boolean(activePlatform || activeVegaProvider);

  useEffect(() => {
    if (inOttMode) return;
    const firstHero = homeFeed?.hero?.[0];
    if (!firstHero?.id) return;
    prefetchTitleData(firstHero.id, firstHero.provider, firstHero.mediaType);
  }, [inOttMode, homeFeed]);

  const filteredSonyChannels = useMemo(() => {
    if (!isSonyLivMode) return [];
    if (sonyFilter === 'sports') {
      return sonyLiveChannels.filter((c) => /sport|ten\s*[1-5]/i.test(`${c.name} ${c.group || ''}`));
    }
    if (sonyFilter === 'entertainment') {
      return sonyLiveChannels.filter((c) => !/sport|ten\s*[1-5]/i.test(`${c.name} ${c.group || ''}`));
    }
    return sonyLiveChannels;
  }, [isSonyLivMode, sonyLiveChannels, sonyFilter]);

  const sonyHeroChannels = useMemo(() => {
    if (!isSonyLivMode || sonyLiveChannels.length === 0) return [];
    const preferred = sonyLiveChannels.filter((c) => /sports\s*ten\s*1|set\s*hd|sports\s*ten\s*2|sab/i.test(c.name));
    return (preferred.length > 0 ? preferred : sonyLiveChannels).slice(0, 4);
  }, [isSonyLivMode, sonyLiveChannels]);

  const heroes = isSonyLivMode ? [] : (effectiveFeed?.hero || []);
  const heroesCount = heroes.length;

  const installedAppVersion = useMemo(() => {
    try {
      const nativeVer = window.NetflexAndroid?.getAppVersion?.();
      if (typeof nativeVer === 'string' && nativeVer.trim()) {
        return nativeVer.trim();
      }
    } catch {
      // fallback to web bundle version
    }
    return APP_VERSION;
  }, []);

  const updateCfg = serverStatus.updatePopup;
  const latestApkUrl = useMemo(() => {
    const raw = (updateCfg?.downloadUrl || '').trim();
    if (raw.startsWith('https://') || raw.startsWith('http://')) {
      return raw;
    }
    return 'https://netflexappq.blogspot.com/?m=1';
  }, [updateCfg?.downloadUrl]);
  const targetUpdateVer = updateCfg?.version || APP_VERSION;
  const minRequiredVer = (updateCfg?.minVersion || '').trim();
  const isBelowMinVersion = Boolean(
    updateCfg?.enabled && minRequiredVer && compareSemver(installedAppVersion, minRequiredVer) < 0
  );
  const isBelowLatestVersion = Boolean(
    updateCfg?.enabled && compareSemver(installedAppVersion, targetUpdateVer) < 0
  );
  const isUpdateHardBlocked = Boolean(
    updateCfg?.enabled && (isBelowMinVersion || (updateCfg.forceUpdate && isBelowLatestVersion))
  );

  const telegramCfg = serverStatus.telegram || DEFAULT_TELEGRAM_JOIN;
  const shouldShowTelegramJoin =
    !isUpdateHardBlocked &&
    !showIntro &&
    telegramCfg.enabled !== false &&
    !telegramJoinedToday;

  const shouldShowUpdatePopup = isUpdateHardBlocked
    ? true
    : !showIntro &&
      !shouldShowTelegramJoin &&
      Boolean(updateCfg?.enabled) &&
      isBelowLatestVersion &&
      dismissedUpdateVer !== targetUpdateVer;

  // Ask OS notification permission once on first user interaction (Web/PWA; APK handles native POST_NOTIFICATIONS)
  useEffect(() => {
    if (typeof window === 'undefined' || window.NetflexAndroid?.isNativeApp?.()) return;
    if (!('Notification' in window) || Notification.permission !== 'default') return;
    const askOnce = () => {
      try {
        void Notification.requestPermission().catch(() => {});
      } catch {
        // ignore permission errors
      }
    };
    window.addEventListener('pointerdown', askOnce, { once: true, passive: true });
    return () => window.removeEventListener('pointerdown', askOnce);
  }, []);

  // Deliver live Push Notifications strictly to the Phone / OS Notification Tray (never inside app UI)
  useEffect(() => {
    const pn = serverStatus.pushNotification;
    if (!pn?.id) return;
    const seenKey = 'netflex_last_seen_notif_id_v1';
    try {
      if (localStorage.getItem(seenKey) === pn.id) return;
    } catch {
      // continue attempting delivery
    }

    const markSeen = () => {
      try {
        localStorage.setItem(seenKey, pn.id);
      } catch {
        // ignore storage errors
      }
    };

    const safeUrl = (() => {
      const raw = (pn.url || '').trim();
      if (!raw) return '';
      if (raw.startsWith('https://') || raw.startsWith('http://') || raw.startsWith('tg:')) {
        return raw;
      }
      return '';
    })();

    // Native Android APK: show real phone notification shade alert
    if (typeof window !== 'undefined' && window.NetflexAndroid?.showSystemNotification) {
      try {
        if (window.NetflexAndroid.hasNotificationPermission?.() === false) {
          window.NetflexAndroid.requestNotificationPermission?.();
          return;
        }
        const shown = window.NetflexAndroid.showSystemNotification(
          pn.id,
          pn.title,
          pn.message,
          safeUrl
        );
        if (shown) markSeen();
      } catch {
        // ignore bridge errors
      }
      return;
    }

    // Web / PWA: show OS / browser notification via Service Worker or Notification API
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const showWebNotif = async () => {
      try {
        if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistration === 'function') {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && typeof reg.showNotification === 'function') {
            await reg.showNotification(pn.title, {
              body: pn.message,
              icon: '/netflex-logo.png',
              badge: '/netflex-logo.png',
              tag: pn.id,
              data: safeUrl ? { url: safeUrl } : undefined,
            });
            markSeen();
            return;
          }
        }
      } catch {
        // fall through to direct Notification API
      }
      try {
        const n = new Notification(pn.title, {
          body: pn.message,
          icon: '/netflex-logo.png',
          tag: pn.id,
        });
        if (safeUrl) {
          n.onclick = () => {
            try {
              window.location.href = safeUrl;
            } catch {
              // ignore
            }
            n.close();
          };
        }
        markSeen();
      } catch {
        // ignore notification errors
      }
    };

    void showWebNotif();
  }, [serverStatus.pushNotification]);

  // Automatic Hero Trending Carousel Rotation
  useEffect(() => {
    if (activeNav !== 'home') return;
    if (heroesCount <= 1) return;
    if (
      selectedTitle ||
      playerState ||
      providerPickerOpen ||
      showIntro ||
      shouldShowTelegramJoin ||
      shouldShowUpdatePopup
    ) {
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroImgFallback(0);
      setHeroIdx((i) => (i + 1) % heroesCount);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [
    activeNav,
    heroesCount,
    selectedTitle,
    playerState,
    providerPickerOpen,
    showIntro,
    shouldShowTelegramJoin,
    shouldShowUpdatePopup,
  ]);

  // Maintenance / Shutdown Gate controlled remotely by AdminNet (adminnet.apk)
  if (serverStatus.maintenance || serverStatus.shutdown || serverStatus.mode !== 'online') {
    return (
      <MaintenanceScreen
        status={serverStatus}
        onRetryCheck={() => {
          setStatusTick((t) => t + 1);
          void fetchAppStatusOnce().then(setServerStatus).catch(() => {});
        }}
      />
    );
  }

  const activeHero = heroes[heroIdx % Math.max(heroes.length, 1)] || null;
  const rawHeroUrl = activeHero?.backdropUrl || activeHero?.posterUrl || null;
  const heroBg =
    heroImgFallback === 0
      ? proxyImageUrl(rawHeroUrl, 'hero')
      : heroImgFallback === 1
      ? proxyImageUrl(rawHeroUrl, 'raw')
      : rawHeroUrl;

  const handleConfirmTelegramJoined = () => {
    const today = getLocalDayKey();
    try {
      localStorage.setItem(TG_JOINED_DAY_STORAGE_KEY, today);
      window.NetflexAndroid?.markTelegramJoined?.();
    } catch {
      // ignore storage errors
    }
    setTelegramJoinedToday(true);
  };

  const handleDismissUpdate = () => {
    const ver = updateCfg?.version || '2.4.0';
    try {
      localStorage.setItem(UPDATE_DISMISSED_STORAGE_KEY, ver);
    } catch {
      // ignore storage errors
    }
    setDismissedUpdateVer(ver);
  };

  return (
    <div className="min-h-screen bg-[#0A0B0E] text-white flex flex-col">
      {!isUpdateHardBlocked && showIntro && <NetflexIntro onDone={() => setShowIntro(false)} />}

      {/* First-Time Install Telegram Channel Join Gate */}
      {shouldShowTelegramJoin && (
        <TelegramJoinModal
          config={telegramCfg}
          onConfirmJoined={handleConfirmTelegramJoined}
        />
      )}

      {/* Remote AdminNet Update Popup (immediately locks older APKs on Update Required) */}
      {shouldShowUpdatePopup && updateCfg && (
        <UpdatePopupModal
          config={{ ...updateCfg, forceUpdate: isUpdateHardBlocked }}
          onDismiss={handleDismissUpdate}
        />
      )}

      {/* Optional Global Announcement Banner controlled by AdminNet */}
      {serverStatus.mode === 'online' && serverStatus.announcement && (
        <div className="bg-[#151822] border-b border-white/10 text-zinc-200 px-4 py-2 flex items-center justify-center gap-2 text-xs font-medium z-30">
          <Megaphone className="w-3.5 h-3.5 text-[#EF1923] shrink-0" />
          <span className="truncate">{serverStatus.announcement}</span>
        </div>
      )}

      {/* Desktop Top Navigation Bar */}
      <header className="hidden md:flex sticky top-0 z-30 items-center justify-between gap-8 px-8 h-16 bg-[#0A0B0E]/95 border-b border-white/8">
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            setActiveNav('home');
          }}
          className="font-display text-xl font-black tracking-tight text-white whitespace-nowrap shrink-0 inline-flex items-center gap-2.5"
        >
          <img
            src="/netflex-logo.png"
            alt=""
            className="w-7 h-7 rounded-md object-cover shrink-0"
          />
          <span>
            Net<span className="text-[#E50914]">flex</span>
          </span>
        </a>

        <nav className="flex items-center gap-7 text-sm font-medium">
          {(
            [
              { id: 'home', label: 'Home', sub: null },
              { id: 'search', label: 'Search', sub: null },
              { id: 'livetv', label: 'Live TV', sub: null },
              { id: 'history', label: 'History', sub: 'history' },
              { id: 'downloads', label: 'Downloads', sub: 'downloads' },
            ] as const
          ).map((item) => {
            const active =
              !moreOpen &&
              (item.id === 'downloads'
                ? activeNav === 'history' && historySubTab === 'downloads'
                : item.id === 'history'
                ? activeNav === 'history' && historySubTab === 'history'
                : activeNav === item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  if (item.id === 'downloads') {
                    setActiveNav('history');
                    setHistorySubTab('downloads');
                  } else if (item.id === 'history') {
                    setActiveNav('history');
                    setHistorySubTab('history');
                  } else {
                    setActiveNav(item.id);
                  }
                }}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'text-white font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-[#EF1923] rounded-full" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setProviderPickerOpen(true)}
            className={`h-9 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-2 transition-colors ${
              activeVegaProvider
                ? 'bg-[#EF1923]/15 border-[#EF1923]/60 text-white'
                : 'bg-[#171A23] hover:bg-[#212533] border-white/12 text-zinc-200'
            }`}
          >
            {activeVegaProvider ? (
              <ProviderAvatar
                icon={activeVegaProvider.icon}
                name={activeVegaProvider.displayName}
                providerKey={activeVegaProvider.value}
                sizeClass="w-5 h-5"
                roundedClass="rounded-md"
              />
            ) : (
              <span className="inline-flex items-center -space-x-1.5 shrink-0" aria-hidden="true">
                <img
                  src="/vega-icons/netflixMirror.webp"
                  alt=""
                  className="w-5 h-5 rounded-md object-cover ring-1 ring-[#0A0B0E] bg-[#151822]"
                />
                <img
                  src="/vega-icons/primeMirror.webp"
                  alt=""
                  className="w-5 h-5 rounded-md object-cover ring-1 ring-[#0A0B0E] bg-[#151822]"
                />
                <img
                  src="/vega-icons/disneyMirror.webp"
                  alt=""
                  className="w-5 h-5 rounded-md object-cover ring-1 ring-[#0A0B0E] bg-[#151822]"
                />
              </span>
            )}
            <span className="max-w-[116px] truncate">
              {activeVegaProvider ? activeVegaProvider.displayName : 'Provider'}
            </span>
            <span className="text-[10px] text-zinc-400 tabular-nums">
              {visibleVegaProviders.length > 0 ? visibleVegaProviders.length : '69'}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          </button>

          {!isAndroidApk && (
            <a
              href={latestApkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-3.5 rounded-lg bg-[#1A1D27] hover:bg-[#232734] border border-white/12 text-xs font-semibold text-white whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#EF1923]" />
              <span>Get APK</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => openTelegramExternal(telegramCfg.channelUrl || 'https://t.me/NetFlex_in')}
            className="h-9 px-3.5 rounded-lg bg-[#1A1D27] hover:bg-[#232734] border border-white/12 text-xs font-semibold text-white whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors"
          >
            <Send className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Join</span>
          </button>

          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`h-9 px-3.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
              moreOpen
                ? 'bg-[#EF1923] border-[#EF1923] text-white'
                : 'bg-[#1A1D27] hover:bg-[#232734] border-white/12 text-zinc-200'
            }`}
          >
            <Menu className="w-3.5 h-3.5" />
            <span>More</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeNav === 'home' && (
          <div className="pb-28 md:pb-16">
            {/* Top App Header: Standalone OTT App Header when inside an OTT, or Netflex Provider Bar on Home */}
            {isInOttAppMode ? (
              <div className="sticky top-0 md:top-16 z-20 px-4 md:px-8 h-14 bg-[#0A0B0E]/96 border-b border-white/8 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={handleExitOttMode}
                    aria-label="Back to Netflex Home"
                    className="min-w-[44px] min-h-[44px] -ml-2 rounded-full hover:bg-white/8 text-white flex items-center justify-center transition-colors shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  {resolvedOttBrandId ? (
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-lg overflow-hidden ring-1 ring-white/15 shrink-0">
                        <PlatformIcon id={resolvedOttBrandId} />
                      </span>
                      <span className="font-display text-lg font-extrabold tracking-tight truncate">
                        {resolvedOttBrandId === 'prime' ? (
                          <>
                            <span className="text-[#00A8E1]">prime</span>{' '}
                            <span className="text-white font-semibold">video</span>
                          </>
                        ) : resolvedOttBrandId === 'netflix' ? (
                          <span className="text-[#E50914]">Netflix</span>
                        ) : resolvedOttBrandId === 'hotstar' ? (
                          <span className="text-white">
                            Jio<span className="text-sky-400">Hotstar</span>
                          </span>
                        ) : resolvedOttBrandId === 'disney' ? (
                          <span className="text-white">
                            Disney<span className="text-sky-400">+</span>
                          </span>
                        ) : resolvedOttBrandId === 'hbomax' ? (
                          <span className="text-white">
                            HBO <span className="text-purple-400">Max</span>
                          </span>
                        ) : resolvedOttBrandId === 'sonyliv' ? (
                          <span className="text-white">
                            Sony<span className="text-amber-400">LIV</span>
                          </span>
                        ) : resolvedOttBrandId === 'zee5' ? (
                          <span className="text-white">
                            ZEE<span className="text-fuchsia-400">5</span>
                          </span>
                        ) : resolvedOttBrandId === 'shorttv' ? (
                          <span className="text-white">
                            Story <span className="text-[#EF1923]">TV</span>
                          </span>
                        ) : resolvedOttBrandId === 'crunchyroll' ? (
                          <span className="text-[#F47521]">Crunchyroll</span>
                        ) : (
                          <span className="text-white">{resolvedOttLabel}</span>
                        )}
                      </span>
                    </div>
                  ) : activeVegaProvider ? (
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProviderAvatar
                        icon={activeVegaProvider.icon}
                        name={activeVegaProvider.displayName}
                        providerKey={activeVegaProvider.value}
                        sizeClass="w-8 h-8"
                        roundedClass="rounded-lg"
                      />
                      <span className="font-display text-base sm:text-lg font-bold text-white truncate">
                        {activeVegaProvider.displayName}
                      </span>
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => setActiveNav('search')}
                  aria-label={`Search in ${resolvedOttLabel || 'app'}`}
                  className="min-w-[44px] min-h-[44px] -mr-2 rounded-full hover:bg-white/8 text-zinc-200 hover:text-white flex items-center justify-center transition-colors shrink-0"
                >
                  <Search className="w-5 h-5" />
                </button>
              </div>
            ) : null}

            {/* Hero Trending Banner (Auto-Rotating, Swipeable, Floating Glass Top Header) */}
            {!isSonyLivMode ? (
            <section
              onTouchStart={(e) => {
                heroTouchStartXRef.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const startX = heroTouchStartXRef.current;
                heroTouchStartXRef.current = null;
                if (startX === null || heroes.length <= 1) return;
                const endX = e.changedTouches[0]?.clientX ?? startX;
                const dx = endX - startX;
                if (Math.abs(dx) < 42) return;
                setHeroImgFallback(0);
                setHeroIdx((i) =>
                  dx < 0 ? (i + 1) % heroes.length : (i - 1 + heroes.length) % heroes.length
                );
              }}
              className="relative w-full min-h-[410px] sm:min-h-[460px] md:min-h-[500px] flex items-end overflow-hidden bg-[#101218]"
            >
              {/* Mobile Floating Header Bar over Trending Poster */}
              {!isInOttAppMode && (
                <div className="md:hidden absolute top-3 inset-x-3 z-20 rounded-full bg-[#14161D]/92 border border-white/15 px-1.5 py-1.5 flex items-center justify-between gap-2 shadow-[0_8px_28px_rgba(0,0,0,0.45)]">
                  <button
                    type="button"
                    onClick={() => {
                      setHeroImgFallback(0);
                      setHeroIdx(0);
                    }}
                    className="rounded-full bg-[#12141A]/75 border border-[#E50914]/75 px-3 py-1.5 inline-flex items-center gap-2 shrink-0"
                  >
                    <img
                      src="/netflex-logo.png"
                      alt="Netflex"
                      className="w-6 h-6 rounded-md object-cover shrink-0"
                    />
                    <span className="font-display text-[15px] font-black tracking-tight uppercase leading-none">
                      <span className="text-[#E50914]">NET</span>
                      <span className="text-white">FLEX</span>
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isAndroidApk && (
                      <a
                        href={latestApkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-full bg-white/10 hover:bg-white/18 border border-white/20 px-3 py-1.5 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[#EF1923]" />
                        <span>APK</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        openTelegramExternal(telegramCfg.channelUrl || 'https://t.me/NetFlex_in')
                      }
                      aria-label="Join Netflex Telegram channel"
                      className="rounded-full bg-white/10 hover:bg-white/18 border border-white/20 px-3.5 py-1.5 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Send className="w-3.5 h-3.5 text-[#38BDF8] fill-[#38BDF8]" />
                      <span>Join</span>
                    </button>
                  </div>
                </div>
              )}
              {heroBg && (
                <img
                  key={`hero-img-${activeHero?.id || heroIdx}`}
                  src={heroBg}
                  alt={activeHero?.title || 'Trending'}
                  fetchPriority="high"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (heroImgFallback < 2) setHeroImgFallback((n) => n + 1);
                  }}
                  className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01] transition-opacity duration-500"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A0B0E] via-[#0A0B0E]/55 to-black/25" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#0A0B0E]/85 via-[#0A0B0E]/30 to-transparent" />

              <div className="relative z-10 w-full max-w-7xl mx-auto px-4 md:px-8 pb-7 pt-24">
                {activeHero ? (
                  <div className="max-w-2xl space-y-3">
                    {!isInOttAppMode && (
                      <div className="inline-flex items-center gap-2">
                        <span className="inline-block bg-[#EF1923] text-white text-[11px] font-bold tracking-wider uppercase px-2.5 py-1 rounded">
                          {activeHero.tag}
                        </span>
                      </div>
                    )}

                    <h1 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold text-white leading-[1.08] tracking-tight [text-wrap:balance]">
                      {activeHero.title}
                    </h1>

                    {(activeHero.year || activeHero.rating || activeHero.genre) && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-zinc-300 tabular-nums">
                        {activeHero.year && <span>{activeHero.year}</span>}
                        {activeHero.rating && (
                          <>
                            {activeHero.year && <span aria-hidden="true">·</span>}
                            <span>★ {activeHero.rating}</span>
                          </>
                        )}
                        {activeHero.genre && (
                          <>
                            {(activeHero.year || activeHero.rating) && (
                              <span aria-hidden="true">·</span>
                            )}
                            <span className="truncate max-w-xs">{activeHero.genre}</span>
                          </>
                        )}
                      </div>
                    )}

                    <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onPointerDown={() =>
                          prefetchTitleData(activeHero.id, activeHero.provider, activeHero.mediaType)
                        }
                        onMouseEnter={() =>
                          prefetchTitleData(activeHero.id, activeHero.provider, activeHero.mediaType)
                        }
                        onClick={() =>
                          setSelectedTitle({
                            id: activeHero.id,
                            provider: activeHero.provider,
                            title: activeHero.title,
                            posterUrl: activeHero.posterUrl,
                            mediaType: activeHero.mediaType,
                          })
                        }
                        className="h-12 px-6 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] active:scale-[0.98] text-white font-semibold text-sm inline-flex items-center gap-2.5 shadow-lg shadow-[#EF1923]/25 transition-all whitespace-nowrap"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Play</span>
                      </button>

                      {heroes.length > 1 && (
                        <div className="flex items-center gap-1.5 py-1" aria-label="Featured titles">
                          {heroes.map((h, i) => {
                            const current = i === heroIdx % heroes.length;
                            return (
                              <button
                                key={`hero-dot-${h.id}-${i}`}
                                type="button"
                                aria-label={`Feature ${i + 1}: ${h.title}`}
                                onClick={() => {
                                  setHeroImgFallback(0);
                                  setHeroIdx(i);
                                }}
                                className={`h-1.5 rounded-full transition-all duration-300 ${
                                  current
                                    ? 'w-7 bg-[#EF1923]'
                                    : 'w-2 bg-white/30 hover:bg-white/55'
                                }`}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : effectiveLoadingHome ? (
                  <div className="h-44 flex items-end">
                    <div className="space-y-3 w-full max-w-md">
                      <div className="w-20 h-5 bg-white/10 rounded animate-pulse" />
                      <div className="w-3/4 h-10 bg-white/10 rounded animate-pulse" />
                      <div className="w-44 h-12 bg-[#EF1923]/40 rounded-xl animate-pulse" />
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
            ) : null}

            {/* Controls & Catalog Container */}
            <div className="max-w-7xl mx-auto px-4 md:px-8 space-y-6 mt-2">
              {!isInOttAppMode && (
                <>
                  <div className="flex items-center justify-between px-0.5 pt-1">
                    <h2 className="font-display text-lg font-bold text-white tracking-tight">
                      OTT
                    </h2>
                    <button
                      type="button"
                      onClick={() => setProviderPickerOpen(true)}
                      className="inline-flex items-center gap-0.5 text-xs sm:text-sm font-bold text-[#EF1923] hover:text-[#FF3B44] transition-colors"
                    >
                      <span>See All</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <PlatformRow
                    activePlatform={activePlatform}
                    vegaProviders={visibleVegaProviders}
                    activeVegaProviderValue={activeVegaProvider?.value || null}
                    familyMode={familyMode}
                    onSelectVegaProvider={(vp) => handleSelectVegaProvider(vp, null)}
                    onSelectPlatform={handleSelectOttPlatform}
                  />

                  {/* Category Segmented Tabs: Home | Best of Best | K-Drama | C-Drama | Thriller | Crime | Movies | Series | Anime | Asian */}
                  <div className="flex items-center gap-2 sm:gap-2.5 pt-1 overflow-x-auto no-scrollbar pb-1">
                    {(
                      [
                        { id: 'home', label: 'Home' },
                        { id: 'best', label: 'Best of Best' },
                        { id: 'kdrama', label: 'K-Drama' },
                        { id: 'cdrama', label: 'C-Drama' },
                        { id: 'thriller', label: 'Thriller' },
                        { id: 'crime', label: 'Crime' },
                        { id: 'movies', label: 'Movies' },
                        { id: 'series', label: 'Series' },
                        { id: 'anime', label: 'Anime' },
                        { id: 'asian', label: 'Asian' },
                      ] as const
                    ).map((tab) => {
                      const active = activeCategory === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveCategory(tab.id)}
                          className={`h-10 px-4 sm:px-5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 flex items-center justify-center ${
                            active
                              ? 'bg-[#EF1923] text-white shadow-md shadow-[#EF1923]/25'
                              : 'bg-[#171A23] text-zinc-300 border border-white/8 hover:bg-[#212533] hover:text-white'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Active Vega Provider Sub-Catalogs & Pager */}
              {activeVegaProvider && (() => {
                const rawCats = vegaHomeFeed?.catalogs || [];
                const rawGenres = vegaHomeFeed?.genres || [];
                const moodOrder = (title: string) => {
                  if (/k[\s-]?drama|korean/i.test(title)) return 0;
                  if (/c[\s-]?drama|chinese/i.test(title)) return 1;
                  if (/thriller/i.test(title)) return 2;
                  if (/crime/i.test(title)) return 3;
                  if (/romance|romantic/i.test(title)) return 4;
                  if (/\bdrama\b/i.test(title)) return 5;
                  if (/\bhorror\b/i.test(title)) return 6;
                  return 12;
                };
                const sortedGenres = [...rawGenres].sort(
                  (a, b) => moodOrder(a.title) - moodOrder(b.title)
                );
                const seenFilters = new Set<string>();
                const dedupedCats = rawCats.filter((c) => {
                  if (!c.filter || seenFilters.has(c.filter)) return false;
                  seenFilters.add(c.filter);
                  return true;
                });
                const dedupedGenres = sortedGenres
                  .filter((g) => {
                    if (!g.filter || seenFilters.has(g.filter)) return false;
                    seenFilters.add(g.filter);
                    return true;
                  })
                  .slice(0, 8);

                if (dedupedCats.length === 0 && dedupedGenres.length === 0) return null;

                return (
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                      <button
                        type="button"
                        onClick={() => {
                          setVegaFilter('');
                          vegaPageRef.current = 1;
                          setVegaHasMore(true);
                        }}
                        className={`h-10 px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          vegaFilter === ''
                            ? 'bg-[#EF1923] text-white'
                            : 'bg-[#1A1C24] text-zinc-300 hover:bg-[#232632] hover:text-white'
                        }`}
                      >
                        Featured
                      </button>
                      {dedupedCats.map((cat) => {
                        const active = vegaFilter === cat.filter;
                        return (
                          <button
                            key={`vcat-${cat.filter}-${cat.title}`}
                            type="button"
                            onClick={() => {
                              setVegaFilter(cat.filter);
                              vegaPageRef.current = 1;
                              setVegaHasMore(true);
                            }}
                            className={`h-10 px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                              active
                                ? 'bg-[#EF1923] text-white'
                                : 'bg-[#1A1C24] text-zinc-300 hover:bg-[#232632] hover:text-white'
                            }`}
                          >
                            {cat.title}
                          </button>
                        );
                      })}
                      {dedupedGenres.map((gen) => {
                        const active = vegaFilter === gen.filter;
                        return (
                          <button
                            key={`vgen-${gen.filter}-${gen.title}`}
                            type="button"
                            onClick={() => {
                              setVegaFilter(gen.filter);
                              vegaPageRef.current = 1;
                              setVegaHasMore(true);
                            }}
                            className={`h-10 px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                              active
                                ? 'bg-[#EF1923] text-white'
                                : 'bg-[#151821] border border-white/10 text-zinc-300 hover:text-white'
                            }`}
                          >
                            {gen.title}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Catalog Rows */}
              {effectiveLoadingHome ? (
                <div className="py-16 flex flex-col items-center justify-center gap-4 text-zinc-400">
                  <div className="relative w-14 h-14 flex items-center justify-center">
                    <span className="absolute inset-0 rounded-full border-2 border-white/10 border-t-[#EF1923] animate-spin" />
                    <img
                      src="/netflex-logo.png"
                      alt=""
                      className="w-10 h-10 rounded-lg object-cover"
                    />
                  </div>
                  <span className="text-sm text-zinc-300 font-medium">
                    {activeVegaProvider
                      ? `Loading ${activeVegaProvider.displayName}...`
                      : 'Loading catalog...'}
                  </span>
                </div>
              ) : effectiveHomeError ? (
                <div className="p-6 rounded-2xl bg-[#14161D] border border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {activeVegaProvider
                        ? `${activeVegaProvider.displayName} could not be reached`
                        : 'Could not reach catalog server'}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-1">{effectiveHomeError}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeVegaProvider && (
                      <button
                        type="button"
                        onClick={() => setProviderPickerOpen(true)}
                        className="h-10 px-4 rounded-xl bg-[#1A1D27] hover:bg-[#232735] text-xs font-semibold text-zinc-200"
                      >
                        Switch Provider
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        activeVegaProvider
                          ? void loadVegaProviderFeed(activeVegaProvider, vegaFilter, true)
                          : void loadHomeTab(activeCategory, true)
                      }
                      className="h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-2"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-8 pt-1">
                  {/* SonyLIV OTT: Live TV Sony & Sony Sports Channels ONLY */}
                  {isSonyLivMode && (
                    <section className="space-y-5 pt-2">
                      {/* Live TV Spotlight Hero Card */}
                      {sonyHeroChannels.length > 0 && (() => {
                        const spotlight = sonyHeroChannels[0];
                        return (
                          <div className="relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#171A26] via-[#12141C] to-[#0D0E14] border border-white/10 p-5 sm:p-7 shadow-[0_14px_40px_rgba(0,0,0,0.45)]">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                              <div className="flex items-center gap-4 min-w-0">
                                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white/95 p-2 flex items-center justify-center overflow-hidden shrink-0 shadow-lg">
                                  {spotlight.logo ? (
                                    <img
                                      src={proxyImageUrl(spotlight.logo) || spotlight.logo}
                                      alt={spotlight.name}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-contain"
                                    />
                                  ) : (
                                    <Tv className="w-8 h-8 text-zinc-700" />
                                  )}
                                </div>
                                <div className="min-w-0 space-y-1.5">
                                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-[#EF1923]/20 border border-[#EF1923]/45 text-[10px] font-bold uppercase tracking-wider text-[#FF5A63]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#EF1923] animate-pulse" />
                                    SonyLIV Live TV
                                  </div>
                                  <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-white truncate">
                                    {spotlight.name}
                                  </h1>
                                  <p className="text-xs sm:text-sm text-zinc-400 truncate">
                                    {spotlight.group || 'Sony Network'} · Live Broadcast Stream
                                  </p>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  handlePlayChannel(
                                    spotlight,
                                    sonyLiveChannels,
                                    'builtin://in-geo-locked'
                                  )
                                }
                                className="h-12 px-6 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] active:scale-[0.98] text-white font-semibold text-sm inline-flex items-center justify-center gap-2.5 shadow-lg shadow-[#EF1923]/30 transition-all whitespace-nowrap shrink-0"
                              >
                                <Play className="w-4 h-4 fill-current" />
                                <span>Watch Live</span>
                              </button>
                            </div>

                            {sonyHeroChannels.length > 1 && (
                              <div className="mt-4 pt-4 border-t border-white/8 flex items-center gap-2 overflow-x-auto no-scrollbar">
                                {sonyHeroChannels.map((hc) => (
                                  <button
                                    key={`sony-hero-pill-${hc.id}-${hc.name}`}
                                    type="button"
                                    onClick={() =>
                                      handlePlayChannel(
                                        hc,
                                        sonyLiveChannels,
                                        'builtin://in-geo-locked'
                                      )
                                    }
                                    className="h-9 px-3 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 shrink-0 transition-colors"
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#EF1923]" />
                                    <span className="truncate max-w-[140px]">{hc.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Header + Category Filter Pills */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span aria-hidden="true" className="w-1 h-4 rounded-full bg-[#EF1923] shrink-0" />
                          <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                            SonyLIV &amp; Sony Sports · Live Channels
                          </h2>
                          <span className="text-[11px] font-medium text-zinc-400 tabular-nums shrink-0">
                            {loadingSonyLive ? 'Loading...' : `${filteredSonyChannels.length} channels`}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                          {(
                            [
                              { id: 'all', label: 'All Channels' },
                              { id: 'sports', label: 'Sony Sports' },
                              { id: 'entertainment', label: 'Entertainment & Movies' },
                            ] as const
                          ).map((tab) => {
                            const active = sonyFilter === tab.id;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => setSonyFilter(tab.id)}
                                className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                  active
                                    ? 'bg-[#EF1923] text-white shadow-md shadow-[#EF1923]/25'
                                    : 'bg-[#171A23] text-zinc-300 border border-white/8 hover:bg-[#212533] hover:text-white'
                                }`}
                              >
                                {tab.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {loadingSonyLive && sonyLiveChannels.length === 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
                          {Array.from({ length: 10 }).map((_, idx) => (
                            <div
                              key={`sony-sk-${idx}`}
                              className="h-32 rounded-2xl bg-[#14161D] border border-white/8 animate-pulse"
                            />
                          ))}
                        </div>
                      ) : filteredSonyChannels.length === 0 ? (
                        <div className="py-12 rounded-2xl bg-[#14161D] border border-white/8 text-center text-sm text-zinc-400 space-y-2">
                          <Tv className="w-8 h-8 text-zinc-500 mx-auto" />
                          <p>No live channels available in this category right now.</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
                          {filteredSonyChannels.map((ch) => (
                            <button
                              key={`sony-ch-${ch.id}-${ch.name}`}
                              type="button"
                              onClick={() =>
                                handlePlayChannel(
                                  ch,
                                  sonyLiveChannels,
                                  'builtin://in-geo-locked'
                                )
                              }
                              className="group rounded-2xl bg-[#14161D] hover:bg-[#1B1E28] border border-white/10 hover:border-[#EF1923]/60 p-3.5 flex flex-col justify-between gap-3 text-left transform-gpu transition-all active:scale-[0.98]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="w-12 h-12 rounded-xl bg-white/95 p-1.5 flex items-center justify-center overflow-hidden shrink-0">
                                  {ch.logo ? (
                                    <img
                                      src={proxyImageUrl(ch.logo) || ch.logo}
                                      alt={ch.name}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-contain"
                                    />
                                  ) : (
                                    <Tv className="w-5 h-5 text-zinc-700" />
                                  )}
                                </div>
                                <span className="w-9 h-9 rounded-full bg-[#EF1923] group-hover:bg-[#FF2B35] text-white flex items-center justify-center shadow-md shadow-[#EF1923]/30 shrink-0 transition-colors">
                                  <Play className="w-4 h-4 fill-current ml-0.5" />
                                </span>
                              </div>
                              <div className="min-w-0">
                                <h3 className="text-xs sm:text-sm font-semibold text-white truncate">
                                  {ch.name}
                                </h3>
                                <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                                  {ch.group || 'Sony Network'}
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {!isSonyLivMode && (() => {
                    const useGridLayout = Boolean(
                      (activeVegaProvider && vegaFilter !== '') ||
                        (isInOttAppMode && (effectiveFeed?.sections?.length || 0) === 1)
                    );
                    return (effectiveFeed?.sections || []).map((section, idx) => (
                      <section key={`${section.id}-${idx}`} className="cv-section space-y-3.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              aria-hidden="true"
                              className={`w-1 h-4 rounded-full shrink-0 ${
                                section.layout === 'ranked' ? 'bg-amber-400' : 'bg-[#EF1923]'
                              }`}
                            />
                            <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                              {section.title}
                            </h2>
                          </div>
                          <span className="text-[11px] font-medium text-zinc-400 tabular-nums shrink-0">
                            {section.layout === 'ranked'
                              ? `Top ${section.items.length}`
                              : `${section.items.length} titles`}
                          </span>
                        </div>

                        {useGridLayout && section.layout !== 'ranked' ? (
                          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 sm:gap-4">
                            {section.items.map((item, itemIdx) => (
                              <MediaCard
                                key={`${section.id}-${idx}-${item.provider}-${item.id}-${itemIdx}`}
                                item={item}
                                layout="grid"
                                eager={idx === 0 && itemIdx < 9}
                                onSelect={handleSelectItem}
                              />
                            ))}
                          </div>
                        ) : (
                          <div className="flex items-start gap-3.5 md:gap-4 overflow-x-auto no-scrollbar pb-2">
                            {section.items.map((item, itemIdx) => (
                              <MediaCard
                                key={`${section.id}-${idx}-${item.provider}-${item.id}-${itemIdx}`}
                                item={item}
                                rank={section.layout === 'ranked' ? itemIdx + 1 : undefined}
                                eager={idx < 2 && itemIdx < 6}
                                onSelect={handleSelectItem}
                              />
                            ))}
                          </div>
                        )}
                      </section>
                    ));
                  })()}

                  {!isSonyLivMode &&
                    activeVegaProvider &&
                    vegaFilter !== '' &&
                    vegaHasMore &&
                    !['netflixMirror', 'primeMirror', 'disneyMirror'].includes(
                      activeVegaProvider.value
                    ) &&
                    (effectiveFeed?.sections || []).length > 0 && (
                      <div ref={loadMoreVegaRef} className="py-2 flex items-center justify-center">
                        {loadingMoreVega && (
                          <span className="w-5 h-5 rounded-full border-2 border-white/15 border-t-[#EF1923] animate-spin" />
                        )}
                      </div>
                    )}

                  {!isSonyLivMode && (effectiveFeed?.sections || []).length === 0 && (
                    <div className="py-12 text-center text-sm text-zinc-400 space-y-3">
                      <Film className="w-8 h-8 text-zinc-600 mx-auto" />
                      <p>No titles returned for this section right now.</p>
                      {activeVegaProvider && (
                        <button
                          type="button"
                          onClick={() => setProviderPickerOpen(true)}
                          className="h-10 px-4 rounded-xl bg-[#1A1D27] hover:bg-[#232735] text-xs font-semibold text-white"
                        >
                          Try Another Provider
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeNav === 'search' && (
          serverStatus.features.search ? (
            <SearchView
              enableDramachi={settings.enableDramachi && serverStatus.features.dramachi}
              vegaProviders={visibleVegaProviders}
              trendingItems={catalogPool}
              onSelectItem={handleSelectItem}
            />
          ) : (
            <div className="max-w-xl mx-auto px-6 py-20 text-center text-sm text-zinc-400">
              Search is temporarily paused by administrator.
            </div>
          )
        )}

        {activeNav === 'livetv' && (
          serverStatus.features.liveTv ? (
            <LiveTvView
              playlists={
                serverStatus.tvPlaylists && serverStatus.tvPlaylists.length > 0
                  ? serverStatus.tvPlaylists
                  : settings.tvPlaylists
              }
              onPlayChannel={handlePlayChannel}
            />
          ) : (
            <div className="max-w-xl mx-auto px-6 py-20 text-center text-sm text-zinc-400">
              Live TV is temporarily paused by administrator.
            </div>
          )
        )}

        {activeNav === 'history' && (
          <div>
            {/* History & Downloads Side-by-Side Switcher */}
            <div className="max-w-7xl mx-auto px-4 md:px-8 pt-5">
              <div className="inline-flex items-center gap-1.5 p-1 rounded-2xl bg-[#14161D] border border-white/10">
                <button
                  type="button"
                  onClick={() => setHistorySubTab('history')}
                  className={`h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                    historySubTab === 'history'
                      ? 'bg-[#EF1923] text-white shadow-sm'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>History</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistorySubTab('downloads')}
                  className={`h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors tabular-nums ${
                    historySubTab === 'downloads'
                      ? 'bg-[#EF1923] text-white shadow-sm'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Downloads{downloads.length > 0 ? ` (${downloads.length})` : ''}
                  </span>
                </button>
              </div>
            </div>

            {historySubTab === 'history' ? (
              <WatchView
                favorites={favorites}
                history={history}
                onSelectItem={handleSelectItem}
                onRemoveFavorite={toggleFavorite}
                onClearHistory={() => setHistory([])}
                onBrowseHome={() => setActiveNav('home')}
              />
            ) : serverStatus.features.downloads ? (
              <DownloadView
                downloads={downloads}
                favorites={favorites}
                history={history}
                latestApkUrl={latestApkUrl}
                onSelectItem={handleSelectItem}
                onPlayOffline={(item) => void handlePlayOffline(item)}
                onRetryDownload={(item) => void retryInAppDownload(item)}
                onRemoveDownload={(id) => void cancelOrDeleteInAppDownload(id)}
                onClearHistory={() => setHistory([])}
              />
            ) : (
              <div className="max-w-xl mx-auto px-6 py-20 text-center text-sm text-zinc-400">
                Offline downloads are temporarily paused by administrator.
              </div>
            )}
          </div>
        )}
      </main>

      {/* More Overlay Sheet (Family mode, Share app, More of Netflex) */}
      {moreOpen && (
        <>
          <div
            onClick={() => setMoreOpen(false)}
            className="fixed inset-0 z-40 bg-black/80"
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="More options"
            className="fixed bottom-[88px] md:bottom-auto md:top-20 inset-x-3 md:inset-x-auto md:right-8 md:w-[400px] z-50 space-y-4 max-h-[75vh] overflow-y-auto no-scrollbar"
          >
            {/* Card 1: Family mode & Share app */}
            <div className="rounded-[26px] bg-[#1B1D24] border border-white/15 divide-y divide-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.75)] overflow-hidden">
              {/* Row 1: Family mode */}
              <div className="px-4 py-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl border border-white/25 bg-white/5 flex items-center justify-center shrink-0 text-white">
                    <Home className="w-[18px] h-[18px]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-white leading-tight">
                      Family mode
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5 truncate">
                      {familyMode ? 'Kid-safe filter active' : 'Everything is shown'}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={familyMode}
                  aria-label="Toggle Family mode"
                  onClick={() => setFamilyMode((v) => !v)}
                  className={`w-14 h-8 rounded-full border p-1 transition-colors flex items-center shrink-0 ${
                    familyMode
                      ? 'bg-[#E50914] border-[#E50914] justify-end'
                      : 'bg-black/45 border-white/30 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-zinc-200 shadow-sm" />
                </button>
              </div>

              {/* Row 2: Share app */}
              {(() => {
                const shareUrl = 'https://apk-drop-download-hub.lovable.app/';
                const handleCopyShare = () => {
                  try {
                    if (navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(shareUrl);
                    } else {
                      const ta = document.createElement('textarea');
                      ta.value = shareUrl;
                      ta.style.position = 'fixed';
                      ta.style.opacity = '0';
                      document.body.appendChild(ta);
                      ta.select();
                      document.execCommand('copy');
                      document.body.removeChild(ta);
                    }
                  } catch {
                    // ignore
                  }
                  setShareCopied(true);
                  window.setTimeout(() => setShareCopied(false), 1800);
                };
                return (
                  <div className="px-4 py-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <Share2 className="w-5 h-5 text-white shrink-0 ml-2 mr-1" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="text-[15px] font-semibold text-white leading-tight">
                          Share app
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyShare}
                          className="max-w-full rounded-full bg-black/35 border border-white/15 px-3 py-1.5 inline-flex items-center gap-2 text-xs text-zinc-200 hover:border-white/30 transition-colors"
                        >
                          <Link2 className="w-3.5 h-3.5 text-white shrink-0" />
                          <span className="truncate">{shareUrl}</span>
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleCopyShare}
                      aria-label="Copy share link"
                      className="w-9 h-9 rounded-xl hover:bg-white/10 text-zinc-300 hover:text-white flex items-center justify-center shrink-0 transition-colors"
                    >
                      {shareCopied ? (
                        <Check className="w-5 h-5 text-emerald-400" />
                      ) : (
                        <Copy className="w-5 h-5" />
                      )}
                    </button>
                  </div>
                );
              })()}
            </div>

            {/* Section Title: MORE PRODUCTS OF NETFLEX */}
            <div className="text-center text-[11px] font-bold tracking-[0.22em] uppercase text-zinc-400 pt-1">
              MORE PRODUCTS OF <span className="text-[#E50914] font-extrabold">NETFLEX</span>
            </div>

            {/* Card 2: MatchDekho Official Website Card */}
            <div className="rounded-[26px] bg-[#1B1D24] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.75)] overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  openTelegramExternal('https://matchdekhoq.blogspot.com');
                }}
                className="w-full px-4 py-4 flex items-center justify-between gap-3 hover:bg-white/5 text-left transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-14 h-14 rounded-2xl bg-black/60 border border-white/15 overflow-hidden flex items-center justify-center shrink-0">
                    <img
                      src="/matchdekho-icon.png"
                      alt="MatchDekho"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-bold text-white leading-tight truncate">
                      MatchDekho
                    </div>
                    <div className="text-xs text-zinc-400 leading-snug mt-0.5 truncate">
                      Official Website
                    </div>
                    <div className="text-xs text-zinc-400 leading-snug truncate">
                      Live TV and sport, free
                    </div>
                  </div>
                </div>
                <span className="text-[11px] sm:text-xs font-medium text-[#EF1923] shrink-0 inline-flex items-center gap-1.5">
                  <span>matchdekhoq.blogspot.com</span>
                  <ExternalLink className="w-4 h-4 text-zinc-300 shrink-0" />
                </span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Mobile Floating Bottom Navigation Dock */}
      <div className="md:hidden fixed bottom-3 inset-x-3 z-50 pb-safe pointer-events-none">
        <nav
          aria-label="Primary mobile navigation"
          className="pointer-events-auto rounded-[28px] bg-[#14161D]/96 border border-white/15 shadow-[0_14px_38px_rgba(0,0,0,0.65)] p-1.5 grid grid-cols-5 items-center"
        >
          {(
            [
              { id: 'home', label: 'Home', Icon: Home },
              { id: 'search', label: 'Search', Icon: Search },
              { id: 'livetv', label: 'Live TV', Icon: Tv },
              { id: 'history', label: 'History', Icon: History },
              { id: 'more', label: 'More', Icon: Menu },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = id === 'more' ? moreOpen : !moreOpen && activeNav === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (id === 'more') {
                    setMoreOpen((v) => !v);
                    return;
                  }
                  setMoreOpen(false);
                  if (id === 'home' && activeNav === 'home' && isInOttAppMode) {
                    handleExitOttMode();
                    return;
                  }
                  setActiveNav(id);
                }}
                className={`flex flex-col items-center justify-center min-h-[54px] rounded-[22px] gap-0.5 transition-all focus-visible:outline-none ${
                  active
                    ? 'bg-[#090A0D]/95 text-[#E50914] shadow-inner'
                    : 'text-zinc-300/85 hover:text-white'
                }`}
              >
                <Icon className="w-[21px] h-[21px]" strokeWidth={active ? 2.4 : 1.9} />
                <span
                  className={`text-[11px] tracking-tight leading-none ${
                    active ? 'text-[#E50914] font-semibold' : 'text-zinc-300/90 font-medium'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Full-Screen Unified Watch & Details Screen */}
      {selectedTitle && (
        <DetailsModal
          itemId={selectedTitle.id}
          provider={selectedTitle.provider}
          initialTitle={selectedTitle.title}
          initialPoster={selectedTitle.posterUrl}
          initialMediaType={selectedTitle.mediaType}
          preferredQuality={settings.defaultQuality}
          catalogPool={catalogPool}
          allowCast={serverStatus.features.casting}
          onSelectItem={handleSelectItem}
          onClose={() => setSelectedTitle(null)}
          onQueueDownload={handleQueueDownload}
          onProgress={(details, season, episode, progressSeconds, durationSeconds) => {
            setHistory((prev) => {
              const filtered = prev.filter(
                (h) => !(h.id === details.id && h.provider === details.provider)
              );
              const entry: WatchHistoryItem = {
                id: details.id,
                provider: details.provider,
                title: details.title,
                mediaType: details.mediaType,
                posterUrl: details.posterUrl,
                year: details.year,
                season,
                episode,
                progressSeconds,
                durationSeconds,
                updatedAt: Date.now(),
              };
              return [entry, ...filtered].slice(0, 40);
            });
          }}
        />
      )}

      {/* Live TV Player Overlay vs VOD Native Video Player Overlay */}
      {playerState && playerState.directStreamUrl && (() => {
        const list =
          playerState.liveChannels && playerState.liveChannels.length > 0
            ? playerState.liveChannels
            : [
                {
                  id: 'live',
                  name: playerState.title,
                  logo: '',
                  group: 'Live TV',
                  streamUrl: playerState.directStreamUrl,
                },
              ];
        const idx = Math.max(0, playerState.liveChannelIndex || 0);
        const currentChannel = list[idx] || list[0];
        return (
          <LiveTvPlayerModal
            channel={currentChannel}
            channels={list}
            channelIndex={idx}
            playlistUrl={playerState.livePlaylistUrl}
            allowCast={serverStatus.features.casting}
            onSelectChannel={(ch, playlist) =>
              handlePlayChannel(ch, playlist, playerState.livePlaylistUrl)
            }
            onUpdateChannels={handleUpdateLiveChannel}
            onClose={() => {
              playerState.revokeUrl?.();
              setPlayerState(null);
            }}
          />
        );
      })()}

      {playerState && !playerState.directStreamUrl && (() => {
        const meta = playerState.mediaMeta;
        const nextEpCandidate = (() => {
          if (!meta || meta.details.mediaType !== 'series') return null;
          const seasons = meta.details.seasons || [];
          const curSeasonObj = seasons.find((s) => s.number === meta.season);
          if (curSeasonObj) {
            const nextInSeason = curSeasonObj.episodes.find((ep) => ep.number === meta.episode + 1);
            if (nextInSeason) return { season: meta.season, episode: nextInSeason.number };
          }
          const nextSeasonObj = seasons.find((s) => s.number === meta.season + 1);
          if (nextSeasonObj && nextSeasonObj.episodes.length > 0) {
            return { season: nextSeasonObj.number, episode: nextSeasonObj.episodes[0].number };
          }
          return null;
        })();

        return (
          <VideoPlayerModal
            title={playerState.title}
            subtitleLabel={playerState.subtitleLabel}
            releases={playerState.releases}
            initialRelease={playerState.selectedRelease}
            subtitles={playerState.subtitles}
            dubs={meta?.details.dubs}
            currentSubjectId={meta?.details.id}
            initialDurationSec={parseDurationToSeconds(meta?.details.duration)}
            isAnime={
              Boolean(
                meta?.details.provider?.includes('anime') ||
                  (meta?.details.genres || []).some((g) => /anime|animation/i.test(g))
              )
            }
            seasonNumber={meta?.details.mediaType === 'series' ? meta.season : 0}
            episodeNumber={meta?.details.mediaType === 'series' ? meta.episode : 0}
            allowCast={serverStatus.features.casting}
            hasNextEpisode={Boolean(nextEpCandidate)}
            onNextEpisode={
              nextEpCandidate && meta
                ? async () => {
                    const data = await fetchMediaStreamsCached(
                      meta.details.id,
                      meta.details.provider,
                      nextEpCandidate.season,
                      nextEpCandidate.episode
                    ).catch(() => null);
                    if (!data || !data.releases?.length) return;
                    const pref =
                      pickPreferredRelease(data.releases, settings.defaultQuality) || data.releases[0];
                    setPlayerState({
                      title: meta.details.title,
                      subtitleLabel: `S${nextEpCandidate.season} · E${nextEpCandidate.episode}`,
                      releases: data.releases,
                      selectedRelease: pref,
                      subtitles: data.subtitles || [],
                      mediaMeta: {
                        details: meta.details,
                        season: nextEpCandidate.season,
                        episode: nextEpCandidate.episode,
                      },
                    });
                  }
                : undefined
            }
            onClose={() => {
              playerState.revokeUrl?.();
              setPlayerState(null);
            }}
            onQueueDownload={(release) =>
              handleQueueDownload({
                title: playerState.title,
                posterUrl: playerState.mediaMeta?.details.posterUrl || null,
                release,
              })
            }
            onSwitchDub={async (dub: AudioDubOption) => {
              const curMeta = playerState.mediaMeta;
              if (!curMeta) return;
              const data = await fetchMediaStreamsCached(
                dub.subjectId,
                curMeta.details.provider,
                curMeta.season,
                curMeta.episode
              ).catch(() => null);
              if (!data) return;
              const nextReleases = data.releases || [];
              if (nextReleases.length === 0) return;
              const preferredRelease =
                pickPreferredRelease(nextReleases, settings.defaultQuality) || nextReleases[0];

              setPlayerState((prev) =>
                prev
                  ? {
                      ...prev,
                      releases: nextReleases,
                      selectedRelease: preferredRelease,
                      subtitles: data.subtitles ?? prev.subtitles,
                      mediaMeta: prev.mediaMeta
                        ? {
                            ...prev.mediaMeta,
                            details: {
                              ...prev.mediaMeta.details,
                              id: dub.subjectId,
                            },
                          }
                        : undefined,
                    }
                  : null
              );
            }}
            onProgress={(progressSeconds, durationSeconds) => {
              if (!playerState.mediaMeta) return;
              const { details, season, episode } = playerState.mediaMeta;
              setHistory((prev) => {
                const filtered = prev.filter(
                  (h) => !(h.id === details.id && h.provider === details.provider)
                );
                const entry: WatchHistoryItem = {
                  id: details.id,
                  provider: details.provider,
                  title: details.title,
                  mediaType: details.mediaType,
                  posterUrl: details.posterUrl,
                  year: details.year,
                  season,
                  episode,
                  progressSeconds,
                  durationSeconds,
                  updatedAt: Date.now(),
                };
                return [entry, ...filtered].slice(0, 24);
              });
            }}
          />
        );
      })()}

      {/* Full-Screen All Platforms Picker */}
      <ProviderPickerModal
        open={providerPickerOpen}
        activePlatform={activePlatform}
        activeProviderValue={activeVegaProvider?.value || null}
        providers={visibleVegaProviders}
        familyMode={familyMode}
        showAll={showAllProviders}
        loading={loadingProviders}
        onToggleShowAll={setShowAllProviders}
        onSelectPlatform={handleSelectOttPlatform}
        onSelectProvider={handleSelectVegaProvider}
        onClose={() => setProviderPickerOpen(false)}
      />

      {/* Offline Indicator */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600/95 px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5" />
          <span>Offline Mode — Cached content active</span>
        </div>
      )}
    </div>
  );
}
