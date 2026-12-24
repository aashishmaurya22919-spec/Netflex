export type ProviderKind = 'moviebox' | 'dramachi' | 'addon' | `vega:${string}`;

export type MediaType = 'movie' | 'series';

export interface VegaProviderInfo {
  value: string;
  displayName: string;
  version: string;
  type: string;
  icon: string;
  disabled: boolean;
}

export interface VegaCatalogOption {
  title: string;
  filter: string;
}

export interface CatalogItem {
  id: string;
  provider: ProviderKind;
  title: string;
  mediaType: MediaType;
  year: string | null;
  posterUrl: string | null;
  backdropUrl?: string | null;
  rating?: string | null;
  genre?: string | null;
  seasonCount?: number | null;
}

export interface HeroBanner {
  id: string;
  provider: ProviderKind;
  title: string;
  subtitle?: string;
  tag: string;
  backdropUrl: string | null;
  posterUrl: string | null;
  mediaType: MediaType;
  year?: string | null;
  rating?: string | null;
  genre?: string | null;
}

export interface HomeSection {
  id: string;
  title: string;
  layout?: 'ranked' | 'standard';
  items: CatalogItem[];
}

export interface HomeFeedResponse {
  tab: string;
  hero: HeroBanner[];
  sections: HomeSection[];
}

export interface EpisodeInfo {
  season: number;
  number: number;
  title: string | null;
  thumbnailUrl?: string | null;
}

export interface SeasonInfo {
  number: number;
  episodes: EpisodeInfo[];
}

export interface AudioDubOption {
  subjectId: string;
  language: string;
  label: string;
}

export interface CastMember {
  id?: string;
  name: string;
  character?: string;
  avatarUrl?: string | null;
  role?: string;
}

export interface MediaDetails {
  id: string;
  provider: ProviderKind;
  title: string;
  mediaType: MediaType;
  year: string | null;
  description: string | null;
  imdbRating: string | null;
  director: string | null;
  stars: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  duration: string | null;
  genres: string[];
  country: string | null;
  seasons: SeasonInfo[];
  dubs: AudioDubOption[];
  cast?: CastMember[];
  related?: CatalogItem[];
}

export interface StreamMirror {
  label: string;
  url: string;
  headers: Record<string, string>;
  format: 'mp4' | 'dash' | 'hls';
}

export interface StreamRelease {
  id: string;
  filename: string;
  quality: string;
  codec: string | null;
  sizeBytes: number | null;
  season: number | null;
  episode: number | null;
  mirrors: StreamMirror[];
}

export interface SubtitleTrack {
  name: string;
  url: string;
}

export interface StreamsResponse {
  releases: StreamRelease[];
  subtitles: SubtitleTrack[];
}

export interface TvChannel {
  id: string;
  name: string;
  logo: string;
  group: string;
  streamUrl: string;
  referer?: string;
  userAgent?: string;
  cookie?: string;
  clearKeys?: Record<string, string>;
}

export interface StremioCatalogRef {
  type: string;
  id: string;
  name?: string;
}

export interface StremioAddon {
  id: string;
  name: string;
  description?: string;
  version?: string;
  manifestUrl: string;
  baseUrl: string;
  catalogs: StremioCatalogRef[];
}

export interface DownloadItem {
  id: string;
  title: string;
  filename: string;
  quality: string;
  posterUrl: string | null;
  downloadUrl: string;
  sourceUrl?: string;
  cookie?: string;
  referer?: string;
  codec?: string | null;
  sizeBytes: number | null;
  downloadedBytes?: number;
  progress?: number;
  status: 'queued' | 'downloading' | 'completed' | 'failed';
  error?: string;
  storageType?: 'android-vault' | 'opfs' | 'idb';
  localStreamUrl?: string;
  addedAt: number;
}

export interface WatchHistoryItem {
  id: string;
  provider: ProviderKind;
  title: string;
  mediaType: MediaType;
  posterUrl: string | null;
  year: string | null;
  season: number;
  episode: number;
  progressSeconds: number;
  durationSeconds: number;
  updatedAt: number;
}

export interface AppSettings {
  defaultQuality: '1080p' | '720p' | '480p' | '360p' | 'auto';
  preferredLanguage: 'Original' | 'Hindi' | 'English';
  autoPlayNextEpisode: boolean;
  enableDramachi: boolean;
  tvPlaylists: { name: string; url: string }[];
  addons: StremioAddon[];
}

export interface DiscoveredTvDevice {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  host: string;
  locationUrl: string;
  controlUrl: string;
  serviceType: string;
  kind?: 'dlna' | 'chromecast' | 'dial' | 'browser';
  protocolLabel?: string;
}

export interface CastStateSnapshot {
  connected: boolean;
  mode: 'none' | 'chromecast' | 'browser' | 'dlna';
  deviceName: string | null;
  title: string | null;
  streamUrl: string | null;
  isPlaying: boolean;
  isBuffering: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  activeSubUrl: string;
  receiverUrl: string | null;
  qrSvgDataUri: string | null;
  sessionToken: string | null;
  error: string | null;
  reconnecting?: boolean;
  updatedAt?: number;
}

export type AppPowerMode = 'online' | 'maintenance' | 'shutdown';

export interface AppFeatureFlags {
  liveTv: boolean;
  search: boolean;
  downloads: boolean;
  casting: boolean;
  dramachi: boolean;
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

export interface ServerMaintenanceStatus {
  mode: AppPowerMode;
  maintenance: boolean;
  shutdown: boolean;
  title: string;
  message: string;
  etaText?: string;
  announcement?: string;
  externalControlUrl?: string;
  updatePopup?: UpdatePopupConfig;
  telegram?: TelegramJoinConfig;
  pushNotification?: PushNotificationPayload | null;
  features: AppFeatureFlags;
  tvPlaylists?: { name: string; url: string }[];
  addons?: StremioAddon[];
  updatedBy?: string;
  updatedAt?: number | null;
}

export interface AdminAccount {
  email: string;
  role: 'owner' | 'admin';
  hasPersonalCode: boolean;
  addedAt: number;
  addedBy: string;
}

export interface ServerDeviceStats {
  totalDevices: number;
  onlineNow: number;
  webDevices: number;
  androidDevices: number;
  recentDevices: {
    deviceId: string;
    platform: 'web' | 'android-apk';
    label: string;
    email?: string;
    displayName?: string;
    appVersion?: string;
    firstSeen?: number;
    heartbeatCount?: number;
    lastSeen: number;
    online: boolean;
  }[];
  apkStats?: {
    totalApkDownloads: number;
    activeApkDevices: number;
    totalApkDevices: number;
    downloadsByFile: {
      netflexApk: number;
      netflexZip: number;
      adminApk: number;
      adminZip: number;
    };
    recentDownloads: {
      artifact: string;
      deviceLabel: string;
      downloadedAt: number;
    }[];
  };
}

export interface NetflexAndroidBridge {
  isNativeApp?: () => boolean;
  getAppVersion?: () => string;
  setKeepScreenOn?: (keepOn: boolean) => void;
  setScreenBrightness?: (value: number) => void;
  setFullscreenLandscape?: (fullscreen: boolean) => void;
  setPlaybackActive?: (playing: boolean) => void;
  enterPip?: () => boolean;
  hasCastPermissions?: () => boolean;
  requestCastPermissions?: () => boolean;
  openWirelessCastSettings?: () => boolean;
  shareStreamToTvApp?: (url: string, title: string) => boolean;
  openExternalUrl?: (url: string) => boolean;
  hasJoinedTelegram?: () => boolean;
  markTelegramJoined?: () => void;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => void;
  showSystemNotification?: (id: string, title: string, message: string, url?: string) => boolean;
}

export interface NetflexCastBridge {
  isAvailable?: () => boolean;
  isGoogleCastSdkAvailable?: () => boolean;
  startDiscovery?: () => void;
  getDiscoveredDevicesJson?: () => string;
  openGoogleCastChooser?: (payloadJson: string) => boolean;
  connectGoogleCastRoute?: (routeId: string, payloadJson: string) => boolean;
  startBrowserCastSession?: (payloadJson: string) => string;
  updateBrowserCastMedia?: (payloadJson: string) => boolean;
  sendCommand?: (commandJson: string) => boolean;
  disconnect?: () => void;
  getStateJson?: () => string;
}

declare global {
  interface Window {
    NetflexAndroid?: NetflexAndroidBridge;
    NetflexCast?: NetflexCastBridge;
    __netflexHandleBack?: () => boolean;
    __netflexExitWatchFullscreen?: () => boolean;
  }
}

