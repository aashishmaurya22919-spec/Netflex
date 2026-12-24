import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import type {
  AppFeatureFlags,
  AppPowerMode,
  AppSettings,
  ServerDeviceStats,
  ServerMaintenanceStatus,
  StremioAddon,
} from '../types';
import { formatBytes } from '../utils/media';
import { PWAInstallButton } from './PWAInstallButton';
import {
  CLOUD_API_ORIGIN,
  fetchCreatorAuthInfo,
  fetchCreatorDeviceStats,
  loginCreatorPasskey,
  setupCreatorPasskey,
  syncExternalCreatorUrl,
  triggerCreatorPowerUrl,
  updateCreatorConfig,
} from '../lib/remoteControl';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onClearAllData: () => void;
  creatorToken: string | null;
  onCreatorAuthenticated: (token: string, nextStatus: ServerMaintenanceStatus) => void;
  onCreatorLogout: () => void;
  serverStatus: ServerMaintenanceStatus;
  onServerStatusUpdated: (next: ServerMaintenanceStatus) => void;
  initialTab?: SettingsTab;
}

export type SettingsTab = 'general' | 'creator' | 'providers' | 'tv' | 'addons' | 'apk';

function formatRelativeTime(ts: number | null | undefined): string {
  if (!ts) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearAllData,
  creatorToken,
  onCreatorAuthenticated,
  onCreatorLogout,
  serverStatus,
  onServerStatusUpdated,
  initialTab = 'general',
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [apkInfo, setApkInfo] = useState<{
    apkBytes: number;
    zipBytes: number;
    sourceVersion?: string;
  } | null>(null);

  const isAndroidApk =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || Boolean(window.NetflexAndroid?.isNativeApp?.()));

  const isCreatorUnlocked = Boolean(creatorToken);

  // Creator Auth & Setup State
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envManaged, setEnvManaged] = useState(false);
  const [passkeyInput, setPasskeyInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Creator Control Form State
  const [modeInput, setModeInput] = useState<AppPowerMode>(serverStatus.mode);
  const [maintTitle, setMaintTitle] = useState(serverStatus.title);
  const [maintMessage, setMaintMessage] = useState(serverStatus.message);
  const [maintEta, setMaintEta] = useState(serverStatus.etaText || '');
  const [announcement, setAnnouncement] = useState(serverStatus.announcement || '');
  const [externalUrl, setExternalUrl] = useState(serverStatus.externalControlUrl || '');
  const [features, setFeatures] = useState<AppFeatureFlags>(serverStatus.features);
  const [savingMaint, setSavingMaint] = useState(false);
  const [syncingExt, setSyncingExt] = useState(false);
  const [maintNotice, setMaintNotice] = useState<string | null>(null);
  const [maintError, setMaintError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live Device Stats
  const [deviceStats, setDeviceStats] = useState<ServerDeviceStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setModeInput(serverStatus.mode);
    setMaintTitle(serverStatus.title);
    setMaintMessage(serverStatus.message);
    setMaintEta(serverStatus.etaText || '');
    setAnnouncement(serverStatus.announcement || '');
    setExternalUrl(serverStatus.externalControlUrl || '');
    setFeatures(serverStatus.features);
  }, [serverStatus]);

  useEffect(() => {
    if (activeTab !== 'creator') return;
    void fetchCreatorAuthInfo()
      .then((info) => {
        setNeedsSetup(!info.configured);
        setEnvManaged(info.envManaged);
      })
      .catch(() => {});
  }, [activeTab]);

  const loadStats = async () => {
    if (!creatorToken) return;
    setLoadingStats(true);
    try {
      const data = await fetchCreatorDeviceStats(creatorToken);
      setDeviceStats(data);
    } catch {
      // ignore offline stats errors
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    if (!creatorToken || activeTab !== 'creator') return;
    void loadStats();
    const timer = setInterval(() => void loadStats(), 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creatorToken, activeTab]);

  useEffect(() => {
    if (isAndroidApk) return;
    fetch('/api/android/apk-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && (data.apkBytes || data.zipBytes)) {
          setApkInfo({
            apkBytes: Number(data.apkBytes) || 0,
            zipBytes: Number(data.zipBytes) || 0,
            sourceVersion:
              typeof data.sourceVersion === 'string' && data.sourceVersion.trim()
                ? data.sourceVersion.trim()
                : undefined,
          });
        }
      })
      .catch(() => {});
  }, [isAndroidApk]);

  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [newPlaylistUrl, setNewPlaylistUrl] = useState('');
  const [addonUrl, setAddonUrl] = useState('');
  const [installingAddon, setInstallingAddon] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);

  const handleCreatorAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passkeyInput.trim()) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const result = needsSetup
        ? await setupCreatorPasskey(passkeyInput.trim())
        : await loginCreatorPasskey(passkeyInput.trim());
      setPasskeyInput('');
      setNeedsSetup(false);
      onCreatorAuthenticated(result.token, result.config);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Creator authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleQuickPower = async (target: 'on' | 'maintenance' | 'shutdown') => {
    if (!creatorToken) return;
    setSavingMaint(true);
    setMaintNotice(null);
    setMaintError(null);
    try {
      const updated = await triggerCreatorPowerUrl(creatorToken, target, {
        title: maintTitle,
        message: maintMessage,
        etaText: maintEta,
        announcement,
        features,
      });
      onServerStatusUpdated(updated);
      setMaintNotice(
        target === 'on'
          ? 'App is now ONLINE across all Web & Android APK users.'
          : target === 'maintenance'
          ? 'Maintenance Mode activated via Creator Control URL.'
          : 'App SHUT DOWN activated via Creator Control URL.'
      );
    } catch (err) {
      setMaintError(err instanceof Error ? err.message : 'Failed to update app state');
    } finally {
      setSavingMaint(false);
    }
  };

  const handleSaveFullConfig = async () => {
    if (!creatorToken) return;
    setSavingMaint(true);
    setMaintNotice(null);
    setMaintError(null);
    try {
      const updated = await updateCreatorConfig(creatorToken, {
        mode: modeInput,
        title: maintTitle,
        message: maintMessage,
        etaText: maintEta,
        announcement,
        externalControlUrl: externalUrl,
        features,
      });
      onServerStatusUpdated(updated);
      setMaintNotice('All Creator Control settings saved & pushed live to clients.');
    } catch (err) {
      setMaintError(err instanceof Error ? err.message : 'Failed to save configuration');
    } finally {
      setSavingMaint(false);
    }
  };

  const handleSyncExternalNow = async () => {
    if (!creatorToken) return;
    setSyncingExt(true);
    setMaintNotice(null);
    setMaintError(null);
    try {
      const updated = await syncExternalCreatorUrl(creatorToken);
      onServerStatusUpdated(updated);
      setMaintNotice('Synced latest rules from External Control URL.');
    } catch (err) {
      setMaintError(err instanceof Error ? err.message : 'Failed to sync External Control URL');
    } finally {
      setSyncingExt(false);
    }
  };

  const copyActionUrl = async (id: string, urlText: string) => {
    try {
      await navigator.clipboard.writeText(urlText);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleAddPlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const url = newPlaylistUrl.trim();
    if (!url) return;
    const name = newPlaylistName.trim() || 'Custom Playlist';
    if (settings.tvPlaylists.some((p) => p.url === url)) return;
    onUpdateSettings({
      ...settings,
      tvPlaylists: [...settings.tvPlaylists, { name, url }],
    });
    setNewPlaylistName('');
    setNewPlaylistUrl('');
  };

  const handleInstallAddon = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = addonUrl.trim();
    if (!url) return;
    setInstallingAddon(true);
    setAddonError(null);
    try {
      const res = await fetch(`/api/addons/manifest?url=${encodeURIComponent(url)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to install addon');
      const addon = data as StremioAddon;
      if (!settings.addons.some((a) => a.manifestUrl === addon.manifestUrl)) {
        onUpdateSettings({
          ...settings,
          addons: [...settings.addons, addon],
        });
      }
      setAddonUrl('');
    } catch (err) {
      setAddonError(
        err instanceof Error ? err.message : 'Unable to reach addon manifest'
      );
    } finally {
      setInstallingAddon(false);
    }
  };

  const originForUrls =
    typeof window !== 'undefined' && window.location.hostname !== '127.0.0.1'
      ? window.location.origin
      : CLOUD_API_ORIGIN;

  const creatorActionUrls = [
    {
      id: 'on',
      label: 'Turn App ON URL',
      url: `${originForUrls}/api/creator/on?key=YOUR_CREATOR_KEY`,
      desc: 'Request this URL to bring the app live immediately',
    },
    {
      id: 'maintenance',
      label: 'Maintenance Mode URL',
      url: `${originForUrls}/api/creator/maintenance?key=YOUR_CREATOR_KEY`,
      desc: 'Request this URL to switch all users to Maintenance screen',
    },
    {
      id: 'shutdown',
      label: 'Shut Down App URL',
      url: `${originForUrls}/api/creator/shutdown?key=YOUR_CREATOR_KEY`,
      desc: 'Request this URL to shut down the app immediately',
    },
    {
      id: 'status',
      label: 'Live Status Feed URL',
      url: `${originForUrls}/api/app/status`,
      desc: 'Public JSON status endpoint read automatically by Web & APK',
    },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 md:px-8 pt-6 pb-28 md:pb-14 space-y-6">
      <div>
        <h1 className="font-display text-2xl md:text-3xl font-bold text-white">
          Settings
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Configure playback preferences, Creator Control URLs, Live TV playlists, and APK install.
        </p>
      </div>

      {/* Segmented Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            { id: 'general', label: 'General' },
            { id: 'creator', label: isCreatorUnlocked ? 'Creator Control (Unlocked)' : 'Creator Control URL' },
            { id: 'providers', label: 'Providers' },
            { id: 'tv', label: 'Live TV Playlists' },
            { id: 'addons', label: 'Stremio Addons' },
            { id: 'apk', label: 'Android APK & Install' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`h-10 px-4 rounded-xl text-xs font-semibold shrink-0 transition-colors whitespace-nowrap ${
              activeTab === t.id
                ? 'bg-[#EF1923] text-white'
                : 'bg-[#171A23] text-zinc-300 hover:bg-[#222634]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* General Tab */}
      {activeTab === 'general' && (
        <div className="space-y-4 rounded-2xl bg-[#14161D] border border-white/8 p-5">
          <div className="flex items-center justify-between gap-4 py-2 border-b border-white/8">
            <div>
              <div className="text-sm font-semibold text-white">
                Preferred Stream Quality
              </div>
              <div className="text-xs text-zinc-400">
                Default resolution selected when opening streams
              </div>
            </div>
            <select
              value={settings.defaultQuality}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  defaultQuality: e.target.value as AppSettings['defaultQuality'],
                })
              }
              className="h-10 px-3 rounded-lg bg-[#1D202A] border border-white/10 text-xs font-medium text-white"
            >
              <option value="auto">Auto (Best MP4)</option>
              <option value="1080p">1080p Full HD</option>
              <option value="720p">720p HD</option>
              <option value="480p">480p SD</option>
              <option value="360p">360p Data Saver</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 py-2 border-b border-white/8">
            <div>
              <div className="text-sm font-semibold text-white">
                Preferred Audio Track
              </div>
              <div className="text-xs text-zinc-400">
                Prioritize original audio or dubbed tracks
              </div>
            </div>
            <select
              value={settings.preferredLanguage}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  preferredLanguage: e.target.value as AppSettings['preferredLanguage'],
                })
              }
              className="h-10 px-3 rounded-lg bg-[#1D202A] border border-white/10 text-xs font-medium text-white"
            >
              <option value="Original">Original Audio</option>
              <option value="Hindi">Hindi Dub</option>
              <option value="English">English</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 py-2">
            <div>
              <div className="text-sm font-semibold text-white">
                Reset Local Library
              </div>
              <div className="text-xs text-zinc-400">
                Clear Watchlist, playback history, and downloads list
              </div>
            </div>
            <button
              type="button"
              onClick={onClearAllData}
              className="h-10 px-4 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-xs font-semibold text-red-300 transition-colors"
            >
              Clear All
            </button>
          </div>
        </div>
      )}

      {/* Creator Remote Control URL Tab */}
      {activeTab === 'creator' && (
        <div className="space-y-5">
          {/* Status & Passkey Card */}
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-[#EF1923]/15 text-[#EF1923] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-white">
                      Creator Remote Control
                    </h2>
                    {isCreatorUnlocked && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                        Unlocked
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Control Shutdown, Maintenance Mode, Feature Switches, and Live Announcements via Creator URL.
                  </p>
                </div>
              </div>

              {isCreatorUnlocked && (
                <button
                  type="button"
                  onClick={onCreatorLogout}
                  className="h-10 px-4 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-2 shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Lock Console</span>
                </button>
              )}
            </div>

            {!isCreatorUnlocked && (
              <form onSubmit={handleCreatorAuthSubmit} className="space-y-3 pt-2 border-t border-white/8">
                <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#EF1923]" />
                  <span>
                    {needsSetup
                      ? 'Create Your Creator Passkey (One-Time Setup)'
                      : envManaged
                      ? 'Enter Server NETFLEX_CREATOR_KEY Passkey'
                      : 'Enter Creator Passkey'}
                  </span>
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="password"
                    value={passkeyInput}
                    onChange={(e) => setPasskeyInput(e.target.value)}
                    placeholder={needsSetup ? 'Choose passkey (min 6 characters)' : 'Enter Creator Passkey'}
                    className="flex-1 h-11 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="h-11 px-5 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 shrink-0"
                  >
                    {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{needsSetup ? 'Claim Creator Control' : 'Unlock Controls'}</span>
                  </button>
                </div>
                {authError && <p className="text-xs text-red-400">{authError}</p>}
              </form>
            )}

            <div className="pt-3 border-t border-white/8 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-zinc-300">
                <Server className="w-4 h-4 text-[#EF1923]" />
                <span>Current App Power State:</span>
              </div>
              <span
                className={`font-semibold inline-flex items-center gap-1.5 ${
                  serverStatus.mode === 'shutdown'
                    ? 'text-red-400'
                    : serverStatus.mode === 'maintenance'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    serverStatus.mode === 'shutdown'
                      ? 'bg-red-400'
                      : serverStatus.mode === 'maintenance'
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                  }`}
                />
                {serverStatus.mode === 'shutdown'
                  ? 'Shut Down'
                  : serverStatus.mode === 'maintenance'
                  ? 'Under Maintenance'
                  : 'Online & Healthy'}
              </span>
            </div>
          </div>

          {isCreatorUnlocked && (
            <>
              {/* Direct Power Action Buttons */}
              <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Power className="w-5 h-5 text-[#EF1923]" />
                  <div>
                    <h3 className="font-display text-base font-bold text-white">
                      Instant App Power Switch
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Changes push in real time via SSE to every connected Web browser &amp; Android APK.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    disabled={savingMaint}
                    onClick={() => void handleQuickPower('on')}
                    className={`h-11 px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 border transition-colors ${
                      serverStatus.mode === 'online'
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#0D0F14] border-white/10 text-zinc-200 hover:bg-emerald-600/20'
                    }`}
                  >
                    <Power className="w-4 h-4" />
                    <span>Turn App ON</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingMaint}
                    onClick={() => void handleQuickPower('maintenance')}
                    className={`h-11 px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 border transition-colors ${
                      serverStatus.mode === 'maintenance'
                        ? 'bg-amber-600 border-amber-500 text-white'
                        : 'bg-[#0D0F14] border-white/10 text-zinc-200 hover:bg-amber-600/20'
                    }`}
                  >
                    <Wrench className="w-4 h-4" />
                    <span>Maintenance Mode</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingMaint}
                    onClick={() => void handleQuickPower('shutdown')}
                    className={`h-11 px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 border transition-colors ${
                      serverStatus.mode === 'shutdown'
                        ? 'bg-red-600 border-red-500 text-white'
                        : 'bg-[#0D0F14] border-white/10 text-zinc-200 hover:bg-red-600/20'
                    }`}
                  >
                    <PowerOff className="w-4 h-4" />
                    <span>Shut Down App</span>
                  </button>
                </div>

                {/* Action URLs Card */}
                <div className="pt-3 border-t border-white/8 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <Link2 className="w-4 h-4 text-[#EF1923]" />
                    <span>Creator Control URLs (Trigger remotely by requesting these URLs)</span>
                  </div>
                  <div className="space-y-2">
                    {creatorActionUrls.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl bg-[#0D0F14] border border-white/8 p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white">{item.label}</div>
                          <div className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                            {item.url}
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">{item.desc}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyActionUrl(item.id, item.url)}
                          className="h-9 px-3 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === item.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Remote Screen Message, External JSON Sync & Feature Switches */}
              <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
                <h3 className="font-display text-base font-bold text-white">
                  Customize Remote Screen, Features &amp; External JSON Sync
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300">Power Mode on Save</label>
                    <select
                      value={modeInput}
                      onChange={(e) => setModeInput(e.target.value as AppPowerMode)}
                      className="w-full h-10 px-3 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white"
                    >
                      <option value="online">Online (App Active)</option>
                      <option value="maintenance">Under Maintenance</option>
                      <option value="shutdown">Shut Down</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300">Estimated Return / Status Badge</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={maintEta}
                      onChange={(e) => setMaintEta(e.target.value)}
                      placeholder="Back online in ~15 minutes"
                      className="w-full h-10 px-3 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Screen Headline (Maintenance / Shutdown)</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={maintTitle}
                    onChange={(e) => setMaintTitle(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Message for Users</label>
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={maintMessage}
                    onChange={(e) => setMaintMessage(e.target.value)}
                    className="w-full p-3 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">
                    Global Top Notice Banner (Shown inside app when Online)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={announcement}
                    onChange={(e) => setAnnouncement(e.target.value)}
                    placeholder="Optional notice banner (leave empty to hide)"
                    className="w-full h-10 px-3 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>

                {/* Feature Switches */}
                <div className="pt-2 space-y-2">
                  <div className="text-xs font-semibold text-zinc-300">Remote App Feature Toggles</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { key: 'liveTv', label: 'Live TV Channels' },
                        { key: 'search', label: 'Search' },
                        { key: 'downloads', label: 'Downloads' },
                        { key: 'casting', label: 'TV Casting' },
                        { key: 'dramachi', label: 'Asian Dramachi' },
                      ] as const
                    ).map((f) => (
                      <label
                        key={f.key}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#0D0F14] border border-white/8 text-xs text-zinc-200 cursor-pointer"
                      >
                        <span>{f.label}</span>
                        <input
                          type="checkbox"
                          checked={features[f.key]}
                          onChange={(e) =>
                            setFeatures((prev) => ({ ...prev, [f.key]: e.target.checked }))
                          }
                          className="w-4 h-4 accent-[#EF1923]"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* External Creator JSON Sync URL */}
                <div className="pt-2 space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-[#EF1923]" />
                    <span>Optional External Control JSON URL (Auto-polled every 30s)</span>
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      placeholder="https://example.com/netflex-control.json"
                      className="flex-1 h-10 px-3 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                    />
                    <button
                      type="button"
                      disabled={syncingExt || !externalUrl.trim()}
                      onClick={() => void handleSyncExternalNow()}
                      className="h-10 px-4 rounded-xl bg-white/8 hover:bg-white/14 disabled:opacity-45 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingExt ? 'animate-spin' : ''}`} />
                      <span>Sync Now</span>
                    </button>
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    disabled={savingMaint}
                    onClick={() => void handleSaveFullConfig()}
                    className="h-11 px-6 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-2"
                  >
                    {savingMaint && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Save &amp; Push Live</span>
                  </button>
                </div>

                {maintNotice && <p className="text-xs text-emerald-400 font-medium">{maintNotice}</p>}
                {maintError && <p className="text-xs text-red-400 font-medium">{maintError}</p>}
              </div>

              {/* Active Users & Device Metrics */}
              <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Users className="w-5 h-5 text-[#EF1923]" />
                    <h3 className="font-display text-base font-bold text-white">
                      Total Users &amp; Live Devices
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadStats()}
                    disabled={loadingStats}
                    className="h-8 px-3 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                    <div className="text-[11px] text-zinc-400">Total Devices</div>
                    <div className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
                      {deviceStats?.totalDevices ?? 0}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                    <div className="text-[11px] text-zinc-400">Online Right Now</div>
                    <div className="mt-1 font-display text-2xl font-bold text-emerald-400 tabular-nums">
                      {deviceStats?.onlineNow ?? 0}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                    <div className="text-[11px] text-zinc-400">Web / APK Split</div>
                    <div className="mt-1 font-display text-base font-bold text-white tabular-nums">
                      {deviceStats?.webDevices ?? 0} Web · {deviceStats?.androidDevices ?? 0} APK
                    </div>
                  </div>
                </div>

                {deviceStats && deviceStats.recentDevices.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
                      <Activity className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Active &amp; Recent App Visitors</span>
                    </div>
                    <div className="divide-y divide-white/8 rounded-xl bg-[#0D0F14] border border-white/8 max-h-64 overflow-y-auto">
                      {deviceStats.recentDevices.map((d) => (
                        <div
                          key={d.deviceId}
                          className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                d.online ? 'bg-emerald-400' : 'bg-zinc-600'
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-white truncate">
                                {d.displayName || d.email || d.label}
                              </div>
                              <div className="text-[11px] text-zinc-500 truncate">
                                {d.platform === 'android-apk' ? 'Android APK' : 'Web Browser'} ·{' '}
                                {d.deviceId.slice(0, 12)}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                            {d.online ? 'Online' : formatRelativeTime(d.lastSeen)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'providers' && (
        <div className="space-y-4 rounded-2xl bg-[#14161D] border border-white/8 p-5">
          <div className="flex items-center justify-between gap-4 py-2 border-b border-white/8">
            <div>
              <div className="text-sm font-semibold text-white">
                Netflex Core Provider
              </div>
              <div className="text-xs text-zinc-400">
                Primary catalog for Movies, Series, Anime &amp; Trending feeds
              </div>
            </div>
            <span className="text-xs font-medium text-zinc-300">Active</span>
          </div>

          <div className="flex items-center justify-between gap-4 py-2">
            <div>
              <div className="text-sm font-semibold text-white">
                Dramachi Asian Drama Provider
              </div>
              <div className="text-xs text-zinc-400">
                Include Dramachi K-Dramas and C-Dramas in Search and Asian tab
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  ...settings,
                  enableDramachi: !settings.enableDramachi,
                })
              }
              className={`h-9 px-4 rounded-lg text-xs font-semibold transition-colors ${
                settings.enableDramachi
                  ? 'bg-[#EF1923] text-white'
                  : 'bg-[#1E222E] text-zinc-400'
              }`}
            >
              {settings.enableDramachi ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      )}

      {activeTab === 'tv' && (
        <div className="space-y-4 rounded-2xl bg-[#14161D] border border-white/8 p-5">
          <form onSubmit={handleAddPlaylist} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="Playlist Name"
              className="h-11 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
            />
            <input
              type="url"
              value={newPlaylistUrl}
              onChange={(e) => setNewPlaylistUrl(e.target.value)}
              placeholder="https://example.com/playlist.m3u"
              required
              className="h-11 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
            />
            <button
              type="submit"
              className="h-11 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Add M3U Playlist</span>
            </button>
          </form>

          <div className="space-y-2 pt-2">
            {settings.tvPlaylists.map((pl) => (
              <div
                key={pl.url}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#1A1D27] border border-white/8"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    {pl.name}
                  </div>
                  <div className="text-xs text-zinc-400 truncate font-mono">
                    {pl.url}
                  </div>
                </div>
                {settings.tvPlaylists.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        tvPlaylists: settings.tvPlaylists.filter(
                          (x) => x.url !== pl.url
                        ),
                      })
                    }
                    aria-label={`Remove ${pl.name}`}
                    className="w-9 h-9 rounded-lg hover:bg-red-500/20 text-zinc-400 hover:text-red-400 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'addons' && (
        <div className="space-y-4 rounded-2xl bg-[#14161D] border border-white/8 p-5">
          <form onSubmit={handleInstallAddon} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={addonUrl}
              onChange={(e) => setAddonUrl(e.target.value)}
              placeholder="https://v3-cinemeta.strem.io/manifest.json"
              className="flex-1 h-11 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
            />
            <button
              type="submit"
              disabled={installingAddon}
              className="h-11 px-5 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              {installingAddon ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>Install Addon</span>
            </button>
          </form>

          {addonError && <p className="text-xs text-red-400">{addonError}</p>}

          {settings.addons.length === 0 ? (
            <p className="text-xs text-zinc-400 py-2">
              No Stremio addons installed. Paste any manifest.json URL (such as Cinemeta) to browse its catalogs inside Search.
            </p>
          ) : (
            <div className="space-y-2 pt-2">
              {settings.addons.map((addon) => (
                <div
                  key={addon.manifestUrl}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#1A1D27] border border-white/8"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {addon.name}
                    </div>
                    <div className="text-xs text-zinc-400 truncate">
                      {addon.description || addon.manifestUrl}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        addons: settings.addons.filter(
                          (a) => a.manifestUrl !== addon.manifestUrl
                        ),
                      })
                    }
                    aria-label={`Remove ${addon.name}`}
                    className="w-9 h-9 rounded-lg hover:bg-red-500/20 text-zinc-400 hover:text-red-400 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'apk' && (
        <div className="space-y-4 rounded-2xl bg-[#14161D] border border-white/8 p-5">
          <div className="flex items-start gap-3.5 pb-4 border-b border-white/8">
            <div className="w-11 h-11 rounded-xl bg-[#EF1923]/15 text-[#EF1923] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-display font-bold text-white">
                Standalone Netflex Android APK (.zip)
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Download the self-contained <code className="text-zinc-200 font-mono">Netflex.apk</code> inside a ready-to-extract <code className="text-zinc-200 font-mono">.zip</code> package. All website UI assets, Google Cast SDK, Media3 ExoPlayer, and Local Receiver Server run natively inside the APK.
              </p>
            </div>
          </div>

          {isAndroidApk ? (
            <div className="rounded-xl bg-[#0D0F14] border border-white/10 p-4 text-xs text-zinc-300">
              You are running the native <span className="text-white font-semibold">Netflex Android v{window.NetflexAndroid?.getAppVersion?.() || '2.0.0'}</span> app with Google Cast SDK, Media3 ExoPlayer, QR TV Receiver Server, Picture-in-Picture, and offline downloads.
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={
                    (serverStatus.updatePopup?.downloadUrl &&
                      /^https?:\/\//i.test(serverStatus.updatePopup.downloadUrl.trim())
                      ? serverStatus.updatePopup.downloadUrl.trim()
                      : 'https://netflexappq.blogspot.com/?m=1')
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-5 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Latest APK</span>
                </a>

                <PWAInstallButton variant="card" />
              </div>

              <p className="text-xs text-zinc-400">
                Always downloads the latest released version configured by the administrator ({apkInfo?.sourceVersion ? `v${apkInfo.sourceVersion}` : 'v3.0.0'}).
              </p>
            </div>
          )}

          <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-4 space-y-2">
            <div className="text-xs font-semibold text-zinc-200">
              How to Install on Android
            </div>
            <ol className="text-xs text-zinc-400 leading-relaxed list-decimal list-inside space-y-1">
              <li>
                Download and unzip <code className="text-zinc-200 font-mono">Netflex-Android-APK.zip</code> (or download <code className="text-zinc-200 font-mono">Netflex.apk</code> directly).
              </li>
              <li>
                Tap <code className="text-zinc-200 font-mono">Netflex.apk</code> on your Android device and allow &ldquo;Install unknown apps&rdquo; if prompted.
              </li>
              <li>
                Open <span className="text-white font-medium">Netflex</span> — plays movies smoothly, streams Live TV, casts via Google Cast &amp; Browser QR TV Receiver, and responds immediately to your Creator Control URL.
              </li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
};
