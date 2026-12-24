import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  Copy,
  Download,
  Eye,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  Plus,
  Power,
  PowerOff,
  Radio,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Tv,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import type {
  AdminAccount,
  AppFeatureFlags,
  AppPowerMode,
  ServerDeviceStats,
  ServerMaintenanceStatus,
  TelegramJoinConfig,
  UpdatePopupConfig,
} from '../types';
import { formatBytes } from '../utils/media';
import {
  ADMIN_SERVER_OVERRIDE_KEY,
  CLOUD_API_ORIGIN,
  DEFAULT_SERVER_STATUS,
  DEFAULT_TELEGRAM_JOIN,
  DEFAULT_UPDATE_POPUP,
  addAdminAccount,
  changeCreatorPasskey,
  checkStatusEndpoint,
  fetchAdminAccounts,
  fetchCreatorAuthInfo,
  fetchCreatorDeviceStats,
  getRemoteApiBase,
  loginCreatorPasskey,
  removeAdminAccount,
  sendCreatorNotification,
  setupCreatorPasskey,
  subscribeAppStatus,
  syncExternalCreatorUrl,
  triggerCreatorPowerUrl,
  updateCreatorConfig,
} from '../lib/remoteControl';
import { MaintenanceScreen } from '../components/MaintenanceScreen';
import { TelegramJoinModal } from '../components/TelegramJoinModal';
import { UpdatePopupModal } from '../components/UpdatePopupModal';

type AdminTab = 'power' | 'features' | 'playlists' | 'users' | 'admins' | 'urls';
type PreviewMode = null | 'maintenance' | 'shutdown' | 'update' | 'telegram';

const PRIMARY_ADMIN_DEFAULT = 'sukunadeveloper67@gmail.com';
const MAINT_DEFAULT_TITLE = 'Scheduled Maintenance';
const MAINT_DEFAULT_MSG =
  'We are upgrading our streaming servers to deliver faster, smoother playback. Please check back shortly.';
const SHUTDOWN_DEFAULT_TITLE = 'Server Temporarily Stopped';
const SHUTDOWN_DEFAULT_MSG =
  'Netflex servers have been stopped by the administrator. Please check back later.';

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

export const AdminApp: React.FC = () => {
  const [token, setToken] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('power');
  const [serverStatus, setServerStatus] = useState<ServerMaintenanceStatus>(DEFAULT_SERVER_STATUS);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envManaged, setEnvManaged] = useState(false);
  const [primaryAdminEmail, setPrimaryAdminEmail] = useState(PRIMARY_ADMIN_DEFAULT);
  const [currentAdminEmail, setCurrentAdminEmail] = useState(PRIMARY_ADMIN_DEFAULT);
  const [emailInput, setEmailInput] = useState('');
  const [passkeyInput, setPasskeyInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [connStatus, setConnStatus] = useState<'checking' | 'ok' | 'error'>('checking');
  const [connError, setConnError] = useState<string | null>(null);

  // Admin Accounts Management
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminCode, setNewAdminCode] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  // Server URL override for standalone AdminNet APK
  const [serverOriginInput, setServerOriginInput] = useState(() => {
    try {
      return localStorage.getItem(ADMIN_SERVER_OVERRIDE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [activeOriginLabel, setActiveOriginLabel] = useState(
    () => getRemoteApiBase() || (typeof window !== 'undefined' ? window.location.origin : CLOUD_API_ORIGIN)
  );

  // Power, Popups, Telegram & Maintenance Form
  const [modeInput, setModeInput] = useState<AppPowerMode>(DEFAULT_SERVER_STATUS.mode);
  const [maintTitle, setMaintTitle] = useState(DEFAULT_SERVER_STATUS.title);
  const [maintMessage, setMaintMessage] = useState(DEFAULT_SERVER_STATUS.message);
  const [maintEta, setMaintEta] = useState(DEFAULT_SERVER_STATUS.etaText || '');
  const [announcement, setAnnouncement] = useState(DEFAULT_SERVER_STATUS.announcement || '');
  const [externalUrl, setExternalUrl] = useState('');
  const [updatePopup, setUpdatePopup] = useState<UpdatePopupConfig>({ ...DEFAULT_UPDATE_POPUP });
  const [telegramCfg, setTelegramCfg] = useState<TelegramJoinConfig>({ ...DEFAULT_TELEGRAM_JOIN });
  const [features, setFeatures] = useState<AppFeatureFlags>(DEFAULT_SERVER_STATUS.features);
  const [tvPlaylists, setTvPlaylists] = useState<{ name: string; url: string }[]>(
    DEFAULT_SERVER_STATUS.tvPlaylists || []
  );
  const [newPlName, setNewPlName] = useState('');
  const [newPlUrl, setNewPlUrl] = useState('');

  // Push Notification Broadcast
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifUrl, setNotifUrl] = useState('');
  const [sendingNotif, setSendingNotif] = useState(false);

  // Public Status Endpoint Health Check
  const [statusCheckUrl, setStatusCheckUrl] = useState('');
  const [checkingStatusUrl, setCheckingStatusUrl] = useState(false);
  const [statusCheckResult, setStatusCheckResult] = useState<{
    ok: boolean;
    httpStatus: number;
    redirectedToLogin?: boolean;
    message: string;
  } | null>(null);

  // Prevent background polling from wiping unsaved form edits
  const hasHydratedFormRef = useRef(false);

  // Passkey Rotation
  const [newPasskeyInput, setNewPasskeyInput] = useState('');
  const [rotatingKey, setRotatingKey] = useState(false);

  // Action feedback, preview & stats
  const [saving, setSaving] = useState(false);
  const [syncingExt, setSyncingExt] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>(null);
  const [deviceStats, setDeviceStats] = useState<ServerDeviceStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [apkInfo, setApkInfo] = useState<{
    apkBytes: number;
    zipBytes: number;
    adminApkBytes: number;
    adminZipBytes: number;
  } | null>(null);

  const syncFormFromConfig = useCallback((s: ServerMaintenanceStatus) => {
    setModeInput(s.mode);
    setMaintTitle(s.title);
    setMaintMessage(s.message);
    setMaintEta(s.etaText || '');
    setAnnouncement(s.announcement || '');
    setExternalUrl(s.externalControlUrl || '');
    setUpdatePopup(s.updatePopup || { ...DEFAULT_UPDATE_POPUP });
    setTelegramCfg(s.telegram || { ...DEFAULT_TELEGRAM_JOIN });
    setFeatures(s.features);
    if (s.tvPlaylists && s.tvPlaylists.length > 0) {
      setTvPlaylists(s.tvPlaylists);
    }
  }, []);

  const persistToken = useCallback((nextToken: string | null) => {
    setToken(nextToken);
  }, []);

  useEffect(() => {
    const unsub = subscribeAppStatus((s) => {
      setServerStatus(s);
      if (!hasHydratedFormRef.current) {
        hasHydratedFormRef.current = true;
        syncFormFromConfig(s);
      }
    });
    return () => unsub();
  }, [activeOriginLabel, syncFormFromConfig]);

  const refreshAuthInfo = useCallback(() => {
    setConnStatus('checking');
    setConnError(null);
    void fetchCreatorAuthInfo()
      .then((info) => {
        setConnStatus('ok');
        setConnError(null);
        setNeedsSetup(!info.configured);
        setEnvManaged(info.envManaged);
        if (info.primaryAdminEmail) {
          setPrimaryAdminEmail(info.primaryAdminEmail);
        }
      })
      .catch((err) => {
        setConnStatus('error');
        setConnError(
          err instanceof Error ? err.message : 'Unable to reach Netflex Admin API server'
        );
      });
  }, []);

  useEffect(() => {
    refreshAuthInfo();
    const base = getRemoteApiBase();
    fetch(`${base}/api/android/apk-info`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setApkInfo({
            apkBytes: Number(d.apkBytes) || 0,
            zipBytes: Number(d.zipBytes) || 0,
            adminApkBytes: Number(d.adminApkBytes) || 0,
            adminZipBytes: Number(d.adminZipBytes) || 0,
          });
        }
      })
      .catch(() => {});
  }, [refreshAuthInfo, activeOriginLabel]);

  const loadAdmins = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetchAdminAccounts(token);
      setPrimaryAdminEmail(res.primaryAdminEmail);
      if (res.currentAdminEmail) setCurrentAdminEmail(res.currentAdminEmail);
      setAdmins(res.admins);
    } catch {
      // handled alongside stats
    }
  }, [token]);

  const loadStats = useCallback(async () => {
    if (!token) return;
    setLoadingStats(true);
    try {
      const data = await fetchCreatorDeviceStats(token);
      setDeviceStats(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('unauthorized') || msg.toLowerCase().includes('401')) {
        persistToken(null);
      }
    } finally {
      setLoadingStats(false);
    }
  }, [token, persistToken]);

  useEffect(() => {
    if (!token) return;
    void loadStats();
    void loadAdmins();
    const timer = setInterval(() => void loadStats(), 12_000);
    return () => clearInterval(timer);
  }, [token, loadStats, loadAdmins]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passkeyInput.trim()) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const result = needsSetup
        ? await setupCreatorPasskey(passkeyInput.trim())
        : await loginCreatorPasskey(passkeyInput.trim(), emailInput.trim() || undefined);
      persistToken(result.token);
      setCurrentAdminEmail(result.adminEmail || primaryAdminEmail);
      setServerStatus(result.config);
      syncFormFromConfig(result.config);
      hasHydratedFormRef.current = true;
      setPasskeyInput('');
      setNeedsSetup(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleQuickPower = async (target: 'on' | 'maintenance' | 'shutdown') => {
    if (!token) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const nextTitle =
        target === 'shutdown' && maintTitle.trim() === MAINT_DEFAULT_TITLE
          ? SHUTDOWN_DEFAULT_TITLE
          : target === 'maintenance' && maintTitle.trim() === SHUTDOWN_DEFAULT_TITLE
          ? MAINT_DEFAULT_TITLE
          : maintTitle;
      const nextMsg =
        target === 'shutdown' && maintMessage.trim() === MAINT_DEFAULT_MSG
          ? SHUTDOWN_DEFAULT_MSG
          : target === 'maintenance' && maintMessage.trim() === SHUTDOWN_DEFAULT_MSG
          ? MAINT_DEFAULT_MSG
          : maintMessage;

      const updated = await triggerCreatorPowerUrl(token, target, {
        title: nextTitle,
        message: nextMsg,
        etaText: maintEta,
        announcement,
        updatePopup,
        telegram: telegramCfg,
        features,
        tvPlaylists,
      });
      setServerStatus(updated);
      syncFormFromConfig(updated);
      setNotice(
        target === 'on'
          ? 'Netflex app is now ONLINE for all users.'
          : target === 'maintenance'
          ? 'Maintenance Popup pushed live to all users.'
          : 'Server Stop (Shutdown) Popup pushed live to all users.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed';
      setErrorMsg(msg);
      if (msg.toLowerCase().includes('unauthorized')) persistToken(null);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async (
    overridePlaylists?: { name: string; url: string }[],
    overrideUpdatePopup?: UpdatePopupConfig,
    overrideTelegram?: TelegramJoinConfig,
    successMessage?: string
  ) => {
    if (!token) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const updated = await updateCreatorConfig(token, {
        mode: modeInput,
        title: maintTitle,
        message: maintMessage,
        etaText: maintEta,
        announcement,
        externalControlUrl: externalUrl,
        updatePopup: overrideUpdatePopup || updatePopup,
        telegram: overrideTelegram || telegramCfg,
        features,
        tvPlaylists: overridePlaylists || tvPlaylists,
      });
      setServerStatus(updated);
      syncFormFromConfig(updated);
      setNotice(
        successMessage || 'All configuration & popup settings pushed live to Web & Android APK users.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleUpdatePopup = async (nextEnabled: boolean) => {
    const nextPopup = { ...updatePopup, enabled: nextEnabled };
    setUpdatePopup(nextPopup);
    await handleSaveConfig(
      undefined,
      nextPopup,
      undefined,
      nextEnabled
        ? `Update Popup (v${nextPopup.version}) is now LIVE for all users.`
        : 'Update Popup turned OFF.'
    );
  };

  const handleToggleFeature = async (key: keyof AppFeatureFlags) => {
    if (!token) return;
    const nextFeatures: AppFeatureFlags = { ...features, [key]: !features[key] };
    setFeatures(nextFeatures);
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const updated = await updateCreatorConfig(token, { features: nextFeatures });
      setServerStatus(updated);
      setNotice('Feature switch updated live across all Netflex user apps.');
    } catch (err) {
      setFeatures(features);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to toggle feature');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newPlName.trim();
    const url = newPlUrl.trim();
    if (
      !name ||
      (!url.startsWith('http://') && !url.startsWith('https://') && url !== 'builtin://verified-tv')
    ) {
      setErrorMsg('Enter a playlist name and valid http(s):// M3U URL.');
      return;
    }
    const next = [...tvPlaylists, { name, url }];
    setTvPlaylists(next);
    setNewPlName('');
    setNewPlUrl('');
    await handleSaveConfig(next);
  };

  const handleRemovePlaylist = async (idx: number) => {
    if (tvPlaylists.length <= 1) {
      setErrorMsg('Keep at least one Live TV playlist active.');
      return;
    }
    const next = tvPlaylists.filter((_, i) => i !== idx);
    setTvPlaylists(next);
    await handleSaveConfig(next);
  };

  const handleSyncExternal = async () => {
    if (!token) return;
    setSyncingExt(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const updated = await updateCreatorConfig(token, { externalControlUrl: externalUrl });
      if (externalUrl.trim()) {
        const synced = await syncExternalCreatorUrl(token);
        setServerStatus(synced);
        syncFormFromConfig(synced);
        setNotice('Synced configuration from External Control URL.');
      } else {
        setServerStatus(updated);
        syncFormFromConfig(updated);
        setNotice('Cleared External Control URL.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'External URL sync failed');
    } finally {
      setSyncingExt(false);
    }
  };

  const handleRotatePasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || newPasskeyInput.trim().length < 6) return;
    setRotatingKey(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await changeCreatorPasskey(token, newPasskeyInput.trim());
      persistToken(res.token);
      setServerStatus(res.config);
      setNewPasskeyInput('');
      setNotice('AdminNet passkey updated cleanly.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update passkey');
    } finally {
      setRotatingKey(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setAdminBusy(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await addAdminAccount(token, newAdminEmail.trim(), newAdminCode.trim());
      setAdmins(res.admins);
      setNotice(`Admin access saved for ${newAdminEmail.trim().toLowerCase()}.`);
      setNewAdminEmail('');
      setNewAdminCode('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add admin');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleRemoveAdmin = async (email: string) => {
    if (!token) return;
    setAdminBusy(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await removeAdminAccount(token, email);
      setAdmins(res.admins);
      setNotice(`Removed admin access for ${email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove admin');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleSaveServerOrigin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = serverOriginInput.trim().replace(/\/+$/, '');
    try {
      if (cleaned) {
        localStorage.setItem(ADMIN_SERVER_OVERRIDE_KEY, cleaned);
      } else {
        localStorage.removeItem(ADMIN_SERVER_OVERRIDE_KEY);
      }
      setActiveOriginLabel(
        getRemoteApiBase() ||
          (typeof window !== 'undefined' ? window.location.origin : CLOUD_API_ORIGIN)
      );
      refreshAuthInfo();
      setNotice(
        cleaned ? `Connected AdminNet target to ${cleaned}` : 'Reset target to default backend'
      );
    } catch {
      setErrorMsg('Unable to save server origin.');
    }
  };

  const copyText = (id: string, val: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const publicOrigin =
    getRemoteApiBase() ||
    (typeof window !== 'undefined' ? window.location.origin : CLOUD_API_ORIGIN);
  const statusBadgeColor =
    serverStatus.mode === 'online'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : serverStatus.mode === 'maintenance'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : 'bg-red-500/15 text-red-300 border-red-500/30';

  const exportableConfigJson = JSON.stringify(
    {
      mode: modeInput,
      title: maintTitle,
      message: maintMessage,
      etaText: maintEta,
      announcement,
      updatePopup,
      telegram: telegramCfg,
      features,
      tvPlaylists,
    },
    null,
    2
  );

  if (!token) {
    return (
      <div className="min-h-screen bg-[#0A0B0E] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-[#12141C] border border-white/10 p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#EF1923] flex items-center justify-center shadow-lg shadow-[#EF1923]/30 shrink-0">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white leading-tight">
                AdminNet Control
              </h1>
              <p className="text-xs text-zinc-400">
                Primary Owner: <span className="text-zinc-200">{primaryAdminEmail}</span>
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5 flex items-center justify-between gap-2 text-xs">
            <span className="text-zinc-400 truncate">Server: {activeOriginLabel}</span>
            <span
              className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${
                connStatus === 'error' ? 'bg-red-500/15 text-red-300 border-red-500/30' : statusBadgeColor
              }`}
            >
              {connStatus === 'checking'
                ? 'CHECKING'
                : connStatus === 'error'
                ? 'OFFLINE'
                : serverStatus.mode.toUpperCase()}
            </span>
          </div>

          {connStatus === 'error' && connError && (
            <div className="rounded-xl bg-amber-500/12 border border-amber-500/30 p-3.5 text-xs text-amber-200 space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5 text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Backend Connection Issue</span>
              </div>
              <p className="leading-relaxed text-amber-100/90">{connError}</p>
              <p className="text-[11px] text-amber-200/80">
                If using the standalone AdminNet APK before deploying publicly, paste your public Cloud Run URL below and tap Set.
              </p>
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {!needsSetup && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#EF1923]" />
                  <span>Admin Email (optional for Master Creator Key)</span>
                </label>
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder={primaryAdminEmail}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#EF1923]" />
                <span>
                  {needsSetup
                    ? 'First-Run Setup: Create Creator Code'
                    : 'Creator Code or Personal Admin Code'}
                </span>
              </label>
              <input
                type="password"
                value={passkeyInput}
                onChange={(e) => setPasskeyInput(e.target.value)}
                placeholder={
                  needsSetup ? 'Choose passkey (min 6 chars)' : 'Enter Creator Code or Admin Code'
                }
                className="w-full h-11 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
              />
            </div>

            {authError && <p className="text-xs text-red-400">{authError}</p>}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full h-11 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
            >
              {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{needsSetup ? 'Claim Admin Key & Sign In' : 'Unlock AdminNet'}</span>
            </button>
          </form>

          <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5 space-y-1.5 text-[11px] text-zinc-400 leading-relaxed">
            <div className="font-semibold text-zinc-200">How Creator / Admin Code Works</div>
            {envManaged ? (
              <p>
                Master Creator Code is read from your project&apos;s{' '}
                <code className="text-zinc-200">NETFLEX_CREATOR_KEY</code> secret. Enter it above (email optional) to unlock live Maintenance, Server Stop, Update Popup &amp; Telegram controls.
              </p>
            ) : needsSetup ? (
              <p>
                No Creator Code has been claimed yet. Choose a passkey above to bind owner access for{' '}
                <span className="text-zinc-200">{primaryAdminEmail}</span>.
              </p>
            ) : (
              <p>
                Enter your claimed Creator Code (email optional), or enter an added admin email + personal Admin Code.
              </p>
            )}
          </div>

          <div className="pt-4 border-t border-white/8 space-y-2.5">
            <div className="text-[11px] font-semibold text-zinc-300 flex items-center justify-between">
              <span>Install Android Apps (APK / ZIP)</span>
              <span className="text-zinc-500">v2.4.1</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <a
                href={`${publicOrigin}/api/admin/apk-zip`}
                download="AdminNet-APK.zip"
                className="h-10 px-3 rounded-xl bg-[#EF1923]/15 hover:bg-[#EF1923]/25 border border-[#EF1923]/40 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 tabular-nums"
              >
                <Download className="w-3.5 h-3.5 text-[#EF1923]" />
                <span>
                  AdminNet-APK.zip
                  {apkInfo?.adminZipBytes ? ` (${formatBytes(apkInfo.adminZipBytes)})` : ''}
                </span>
              </a>
              <a
                href={`${publicOrigin}/downloads/adminnet.apk`}
                download="adminnet.apk"
                className="h-10 px-3 rounded-xl bg-[#181B24] hover:bg-[#222634] border border-white/10 text-xs font-semibold text-zinc-100 inline-flex items-center justify-center gap-1.5 tabular-nums"
              >
                <Download className="w-3.5 h-3.5 text-[#EF1923]" />
                <span>
                  adminnet.apk
                  {apkInfo?.adminApkBytes ? ` (${formatBytes(apkInfo.adminApkBytes)})` : ''}
                </span>
              </a>
              <a
                href={
                  /^https?:\/\//i.test((updatePopup.downloadUrl || '').trim())
                    ? updatePopup.downloadUrl.trim()
                    : 'https://netflexappq.blogspot.com/?m=1'
                }
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-3 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 sm:col-span-2"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Latest Netflex APK (Live URL)</span>
              </a>
            </div>
          </div>

          <form onSubmit={handleSaveServerOrigin} className="pt-4 border-t border-white/8 space-y-2">
            <label className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1.5">
              <Server className="w-3 h-3" />
              <span>Backend Server Origin (optional override)</span>
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={serverOriginInput}
                onChange={(e) => setServerOriginInput(e.target.value)}
                placeholder={CLOUD_API_ORIGIN}
                className="flex-1 h-9 px-3 rounded-lg bg-[#0D0F14] border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:ring-1 focus:ring-[#EF1923]"
              />
              <button
                type="submit"
                className="h-9 px-3 rounded-lg bg-[#1C202B] hover:bg-[#252A38] text-xs font-semibold text-zinc-200"
              >
                Set
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0B0E] text-white flex flex-col">
      {/* Live Popup Preview Overlay */}
      {previewMode === 'maintenance' && (
        <div className="fixed inset-0 z-[100] bg-black/90 overflow-y-auto">
          <div className="fixed top-4 right-4 z-[110]">
            <button
              type="button"
              onClick={() => setPreviewMode(null)}
              className="h-10 px-4 rounded-xl bg-[#1A1D27] hover:bg-[#252A38] border border-white/20 text-xs font-semibold text-white"
            >
              Close Preview
            </button>
          </div>
          <MaintenanceScreen
            status={{
              ...serverStatus,
              mode: 'maintenance',
              maintenance: true,
              shutdown: false,
              title: maintTitle || MAINT_DEFAULT_TITLE,
              message: maintMessage || MAINT_DEFAULT_MSG,
              etaText: maintEta,
              telegram: telegramCfg,
            }}
            onRetryCheck={() => setPreviewMode(null)}
          />
        </div>
      )}
      {previewMode === 'shutdown' && (
        <div className="fixed inset-0 z-[100] bg-black/90 overflow-y-auto">
          <div className="fixed top-4 right-4 z-[110]">
            <button
              type="button"
              onClick={() => setPreviewMode(null)}
              className="h-10 px-4 rounded-xl bg-[#1A1D27] hover:bg-[#252A38] border border-white/20 text-xs font-semibold text-white"
            >
              Close Preview
            </button>
          </div>
          <MaintenanceScreen
            status={{
              ...serverStatus,
              mode: 'shutdown',
              maintenance: false,
              shutdown: true,
              title:
                maintTitle === MAINT_DEFAULT_TITLE ? SHUTDOWN_DEFAULT_TITLE : maintTitle,
              message:
                maintMessage === MAINT_DEFAULT_MSG ? SHUTDOWN_DEFAULT_MSG : maintMessage,
              etaText: maintEta,
              telegram: telegramCfg,
            }}
            onRetryCheck={() => setPreviewMode(null)}
          />
        </div>
      )}
      {previewMode === 'update' && (
        <div className="fixed inset-0 z-[100]">
          <UpdatePopupModal config={updatePopup} onDismiss={() => setPreviewMode(null)} />
        </div>
      )}
      {previewMode === 'telegram' && (
        <div className="fixed inset-0 z-[100]">
          <TelegramJoinModal
            config={telegramCfg}
            onConfirmJoined={() => setPreviewMode(null)}
          />
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0D0F14]/95 border-b border-white/8 px-4 md:px-8 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#EF1923] flex items-center justify-center shrink-0 shadow-md shadow-[#EF1923]/30">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display font-bold text-base sm:text-lg text-white">
                AdminNet
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusBadgeColor}`}
              >
                {serverStatus.mode === 'shutdown' ? 'SERVER STOPPED' : serverStatus.mode}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 truncate">
              Signed in as <span className="text-zinc-200">{currentAdminEmail}</span> · Primary:{' '}
              {primaryAdminEmail}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadStats()}
            className="h-9 px-3 rounded-xl bg-[#181B24] hover:bg-[#222633] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin text-[#EF1923]' : ''}`}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => persistToken(null)}
            className="h-9 px-3 rounded-xl bg-[#181B24] hover:bg-red-500/20 border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Lock</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 md:px-8 pt-6 pb-20 space-y-6">
        {/* Live Metrics Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-4 space-y-1">
            <span className="text-[11px] font-medium text-zinc-400">App Status</span>
            <p className="text-lg font-bold capitalize text-white">
              {serverStatus.mode === 'shutdown' ? 'Server Stopped' : serverStatus.mode}
            </p>
          </div>
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-4 space-y-1">
            <span className="text-[11px] font-medium text-zinc-400">Online Users (5m)</span>
            <p className="text-lg font-bold text-emerald-400 tabular-nums">
              {deviceStats ? deviceStats.onlineNow : '—'}
            </p>
          </div>
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-4 space-y-1">
            <span className="text-[11px] font-medium text-zinc-400">Update Popup</span>
            <p className="text-lg font-bold text-white tabular-nums">
              {serverStatus.updatePopup?.enabled
                ? `v${serverStatus.updatePopup.version} Live`
                : 'Off'}
            </p>
          </div>
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-4 space-y-1">
            <span className="text-[11px] font-medium text-zinc-400">Android APK / Web</span>
            <p className="text-lg font-bold text-white tabular-nums">
              {deviceStats ? `${deviceStats.androidDevices} / ${deviceStats.webDevices}` : '—'}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {(
            [
              { id: 'power', label: 'Power, Popups & Update', Icon: Power },
              { id: 'features', label: 'Feature Locks', Icon: Sliders },
              { id: 'playlists', label: 'Live TV Sources', Icon: Tv },
              { id: 'users', label: 'Users & APK Tracking', Icon: Users },
              { id: 'admins', label: 'Admins & Access', Icon: UserPlus },
              { id: 'urls', label: 'URLs, JSON & APKs', Icon: Link2 },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`h-10 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 shrink-0 transition-colors ${
                  active
                    ? 'bg-[#EF1923] text-white'
                    : 'bg-[#14161D] text-zinc-300 hover:bg-[#1E222D] border border-white/8'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {notice && (
          <div className="p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs font-medium text-emerald-300">
            {notice}
          </div>
        )}
        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-red-500/12 border border-red-500/30 text-xs font-medium text-red-300">
            {errorMsg}
          </div>
        )}

        {/* TAB 1: Power, Maintenance, Server Stop, Update Popup & Telegram */}
        {activeTab === 'power' && (
          <div className="space-y-5">
            {/* One-Click Server Power Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleQuickPower('on')}
                className={`p-4 rounded-2xl border text-left transition-all flex items-center gap-3 ${
                  serverStatus.mode === 'online'
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-white'
                    : 'bg-[#14161D] border-white/10 hover:border-emerald-500/40 text-zinc-200'
                }`}
              >
                <span className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                  <Power className="w-5 h-5" />
                </span>
                <div>
                  <div className="text-sm font-bold">Bring App ONLINE</div>
                  <div className="text-xs text-zinc-400">All streams enabled</div>
                </div>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleQuickPower('maintenance')}
                className={`p-4 rounded-2xl border text-left transition-all flex items-center gap-3 ${
                  serverStatus.mode === 'maintenance'
                    ? 'bg-amber-500/15 border-amber-500/45 text-white'
                    : 'bg-[#14161D] border-white/10 hover:border-amber-500/40 text-zinc-200'
                }`}
              >
                <span className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                  <Wrench className="w-5 h-5" />
                </span>
                <div>
                  <div className="text-sm font-bold">Maintenance Popup</div>
                  <div className="text-xs text-zinc-400">Displays maintenance screen</div>
                </div>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleQuickPower('shutdown')}
                className={`p-4 rounded-2xl border text-left transition-all flex items-center gap-3 ${
                  serverStatus.mode === 'shutdown'
                    ? 'bg-red-500/15 border-red-500/45 text-white'
                    : 'bg-[#14161D] border-white/10 hover:border-red-500/40 text-zinc-200'
                }`}
              >
                <span className="w-10 h-10 rounded-xl bg-red-500/20 text-red-400 flex items-center justify-center shrink-0">
                  <PowerOff className="w-5 h-5" />
                </span>
                <div>
                  <div className="text-sm font-bold">Server Stop Popup</div>
                  <div className="text-xs text-zinc-400">Locks app with stop notice</div>
                </div>
              </button>
            </div>

            {/* Maintenance & Server Stop Message Editor */}
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-white">
                  Maintenance / Server Stop Popup &amp; Announcement
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('maintenance')}
                    className="h-8 px-3 rounded-lg bg-[#1A1D27] hover:bg-[#232735] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-amber-400" />
                    <span>Preview Maintenance</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('shutdown')}
                    className="h-8 px-3 rounded-lg bg-[#1A1D27] hover:bg-[#232735] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#EF1923]" />
                    <span>Preview Server Stop</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">
                    Maintenance / Server Stop Heading
                  </label>
                  <input
                    type="text"
                    value={maintTitle}
                    onChange={(e) => setMaintTitle(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">
                    Estimated Return (ETA)
                  </label>
                  <input
                    type="text"
                    value={maintEta}
                    onChange={(e) => setMaintEta(e.target.value)}
                    placeholder="Back online in 15 mins"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300">
                  Popup Message (Shown when Maintenance or Server Stop is active)
                </label>
                <textarea
                  rows={3}
                  value={maintMessage}
                  onChange={(e) => setMaintMessage(e.target.value)}
                  className="w-full p-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300">
                  Top Announcement Banner (Shown inside User App while online)
                </label>
                <input
                  type="text"
                  value={announcement}
                  onChange={(e) => setAnnouncement(e.target.value)}
                  placeholder="Optional live ticker message for all users (leave blank to hide)"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
              </div>
            </div>

            {/* App Update Popup Manager */}
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-[#EF1923]/15 text-[#EF1923] flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-white">
                      App Update Popup
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Display a live update dialog across all Web &amp; Android APK users.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('update')}
                    className="h-9 px-3 rounded-xl bg-[#1A1D27] hover:bg-[#232735] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#EF1923]" />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleToggleUpdatePopup(!updatePopup.enabled)}
                    className={`h-9 px-4 rounded-xl text-xs font-semibold transition-colors ${
                      updatePopup.enabled
                        ? 'bg-emerald-500 text-black hover:bg-emerald-400'
                        : 'bg-[#EF1923] text-white hover:bg-[#D6151E]'
                    }`}
                  >
                    {updatePopup.enabled ? 'Update Popup ON (Turn Off)' : 'Push Update Popup Live'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Latest Version</label>
                  <input
                    type="text"
                    value={updatePopup.version}
                    onChange={(e) =>
                      setUpdatePopup((p) => ({ ...p, version: e.target.value }))
                    }
                    placeholder="3.0.0"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">
                    Min Version (Block Older)
                  </label>
                  <input
                    type="text"
                    value={updatePopup.minVersion || ''}
                    onChange={(e) =>
                      setUpdatePopup((p) => ({ ...p, minVersion: e.target.value }))
                    }
                    placeholder="e.g. 3.0.0"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Update Popup Title</label>
                  <input
                    type="text"
                    value={updatePopup.title}
                    onChange={(e) =>
                      setUpdatePopup((p) => ({ ...p, title: e.target.value }))
                    }
                    placeholder="Update Required"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300">
                  Release Notes / Update Message
                </label>
                <textarea
                  rows={2}
                  value={updatePopup.message}
                  onChange={(e) =>
                    setUpdatePopup((p) => ({ ...p, message: e.target.value }))
                  }
                  className="w-full p-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end">
                <div className="sm:col-span-8 space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">
                    Update Download / Redirect URL
                  </label>
                  <input
                    type="text"
                    value={updatePopup.downloadUrl}
                    onChange={(e) =>
                      setUpdatePopup((p) => ({ ...p, downloadUrl: e.target.value }))
                    }
                    placeholder="https://netflexappq.blogspot.com/?m=1"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                </div>
                <label className="sm:col-span-4 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 flex items-center justify-between gap-2 text-xs text-zinc-200 cursor-pointer">
                  <span>Block Old Versions (No Skip)</span>
                  <input
                    type="checkbox"
                    checked={updatePopup.forceUpdate}
                    onChange={(e) =>
                      setUpdatePopup((p) => ({ ...p, forceUpdate: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#EF1923]"
                  />
                </label>
              </div>
              <p className="text-[11px] text-zinc-400">
                When enabled, any app version lower than Min Version (or Latest Version if Force Update is checked) is locked with an un-dismissable Update Required screen, while updated users continue normally.
              </p>

              <div className="pt-4 border-t border-white/8 space-y-2.5">
                <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Public Phone Status Endpoint Check</span>
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={statusCheckUrl}
                    onChange={(e) => setStatusCheckUrl(e.target.value)}
                    placeholder={`${publicOrigin}/api/app/status`}
                    className="flex-1 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                  />
                  <button
                    type="button"
                    disabled={checkingStatusUrl}
                    onClick={() => {
                      if (!token) return;
                      setCheckingStatusUrl(true);
                      setStatusCheckResult(null);
                      const target = statusCheckUrl.trim() || `${publicOrigin}/api/app/status`;
                      void checkStatusEndpoint(token, target)
                        .then((r) => setStatusCheckResult(r))
                        .catch((err) =>
                          setStatusCheckResult({
                            ok: false,
                            httpStatus: 0,
                            message:
                              err instanceof Error ? err.message : 'Unable to test status URL.',
                          })
                        )
                        .finally(() => setCheckingStatusUrl(false));
                    }}
                    className="h-10 px-4 rounded-xl bg-[#1C202B] hover:bg-[#252A38] border border-white/12 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
                  >
                    {checkingStatusUrl ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    <span>Test Status URL</span>
                  </button>
                </div>
                {statusCheckResult && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2 border ${
                      statusCheckResult.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    {statusCheckResult.ok ? (
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{statusCheckResult.message}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Live Push Notification Sender */}
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                    <Bell className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-white">
                      Push Notification Broadcast
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Send an instant notification to all open web &amp; app users (e.g. new update or movie release).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={sendingNotif || (!notifTitle.trim() && !notifMessage.trim())}
                  onClick={() => {
                    if (!token) return;
                    setSendingNotif(true);
                    setErrorMsg(null);
                    setNotice(null);
                    void sendCreatorNotification(token, {
                      title: notifTitle.trim(),
                      message: notifMessage.trim(),
                      url: notifUrl.trim() || undefined,
                    })
                      .then((updated) => {
                        setServerStatus(updated);
                        setNotifTitle('');
                        setNotifMessage('');
                        setNotifUrl('');
                        setNotice('Notification sent live to all users!');
                      })
                      .catch((err) => {
                        setErrorMsg(err instanceof Error ? err.message : 'Failed to send notification');
                      })
                      .finally(() => setSendingNotif(false));
                  }}
                  className="h-9 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-xs font-semibold text-black inline-flex items-center gap-1.5 transition-colors"
                >
                  {sendingNotif ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>Send Notification Now</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Notification Title</label>
                  <input
                    type="text"
                    value={notifTitle}
                    onChange={(e) => setNotifTitle(e.target.value)}
                    placeholder="New App Update Ready!"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Optional Action Link</label>
                  <input
                    type="text"
                    value={notifUrl}
                    onChange={(e) => setNotifUrl(e.target.value)}
                    placeholder="https://netflexappq.blogspot.com/?m=1"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300">Message</label>
                <textarea
                  rows={2}
                  value={notifMessage}
                  onChange={(e) => setNotifMessage(e.target.value)}
                  placeholder="Update to the latest version for smoother Live TV & faster playback."
                  className="w-full p-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              {serverStatus.pushNotification && (
                <div className="rounded-xl bg-[#0D0F14] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="text-amber-400 font-semibold">Last Sent: </span>
                    <span className="text-white font-medium">{serverStatus.pushNotification.title}</span>
                    {serverStatus.pushNotification.message && (
                      <span className="text-zinc-400"> — {serverStatus.pushNotification.message}</span>
                    )}
                  </div>
                  <span className="text-[11px] text-zinc-500 shrink-0">
                    {formatRelativeTime(serverStatus.pushNotification.sentAt)}
                  </span>
                </div>
              )}
            </div>

            {/* First-Install Telegram Channel Gate */}
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-[#229ED9]/15 text-[#38BDF8] flex items-center justify-center shrink-0">
                    <Send className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-white">
                      First-Install Telegram Channel Popup
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Requires new users to join your Telegram channel on first app install.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('telegram')}
                    className="h-9 px-3 rounded-xl bg-[#1A1D27] hover:bg-[#232735] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Preview</span>
                  </button>
                  <label className="h-9 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 inline-flex items-center gap-2 text-xs font-semibold text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={telegramCfg.enabled}
                      onChange={(e) =>
                        setTelegramCfg((t) => ({ ...t, enabled: e.target.checked }))
                      }
                      className="w-4 h-4 accent-[#229ED9]"
                    />
                    <span>Required</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Telegram Channel URL</label>
                  <input
                    type="url"
                    value={telegramCfg.channelUrl}
                    onChange={(e) =>
                      setTelegramCfg((t) => ({ ...t, channelUrl: e.target.value }))
                    }
                    placeholder="https://t.me/NetFlex_in"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#229ED9]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Channel Handle</label>
                  <input
                    type="text"
                    value={telegramCfg.channelHandle}
                    onChange={(e) =>
                      setTelegramCfg((t) => ({ ...t, channelHandle: e.target.value }))
                    }
                    placeholder="@NetFlex_in"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#229ED9]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveConfig()}
                  className="h-11 px-6 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-2"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Save &amp; Broadcast All Settings Live</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Live Feature Controls */}
        {activeTab === 'features' && (
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Instant App Module Switches
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Disable or enable features in real time across every user device without rebuilding APKs.
              </p>
            </div>

            <div className="divide-y divide-white/8">
              {(
                [
                  {
                    key: 'liveTv',
                    title: 'Live TV Streaming',
                    desc: 'Allows users to open Live TV channels & playlists',
                  },
                  {
                    key: 'search',
                    title: 'Global Catalog Search',
                    desc: 'Allows users to search movies, series & anime',
                  },
                  {
                    key: 'downloads',
                    title: 'In-App Offline Downloads',
                    desc: 'Allows saving MP4 episodes into the user app vault',
                  },
                  {
                    key: 'casting',
                    title: 'TV Casting (Chromecast / QR / DLNA)',
                    desc: 'Shows TV Cast button inside the video player',
                  },
                  {
                    key: 'dramachi',
                    title: 'Dramachi Asian Dramas',
                    desc: 'Includes Dramachi Korean & Asian drama catalog results',
                  },
                ] as const
              ).map(({ key, title, desc }) => {
                const enabled = features[key];
                return (
                  <div key={key} className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-white">{title}</div>
                      <div className="text-xs text-zinc-400">{desc}</div>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleToggleFeature(key)}
                      className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
                        enabled ? 'bg-emerald-500' : 'bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: Live TV Playlist Manager */}
        {activeTab === 'playlists' && (
          <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-5">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Global Live TV M3U Playlists
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Playlists added here automatically appear in Live TV for all Netflex users.
              </p>
            </div>

            <form onSubmit={handleAddPlaylist} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={newPlName}
                onChange={(e) => setNewPlName(e.target.value)}
                placeholder="Playlist Name (e.g. Sports HD)"
                className="sm:col-span-4 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
              />
              <input
                type="text"
                value={newPlUrl}
                onChange={(e) => setNewPlUrl(e.target.value)}
                placeholder="https://example.com/playlist.m3u8"
                className="sm:col-span-6 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
              />
              <button
                type="submit"
                disabled={saving}
                className="sm:col-span-2 h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Add</span>
              </button>
            </form>

            <div className="space-y-2.5">
              {tvPlaylists.map((pl, idx) => (
                <div
                  key={`${pl.url}-${idx}`}
                  className="p-3.5 rounded-xl bg-[#0D0F14] border border-white/8 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Radio className="w-4 h-4 text-[#EF1923] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{pl.name}</div>
                      <div className="text-[11px] text-zinc-500 font-mono truncate">{pl.url}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={saving || tvPlaylists.length <= 1}
                    onClick={() => void handleRemovePlaylist(idx)}
                    aria-label={`Remove ${pl.name}`}
                    className="w-8 h-8 rounded-lg bg-[#181B24] hover:bg-red-500/20 disabled:opacity-40 text-zinc-400 hover:text-red-400 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: Full APK Tracking & Active Users */}
        {activeTab === 'users' && (
          <div className="space-y-5">
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#EF1923]" />
                  <h2 className="font-display text-base font-bold text-white">
                    Full APK &amp; ZIP Distribution Tracking
                  </h2>
                </div>
                <a
                  href={`${publicOrigin}/api/admin/apk-zip`}
                  download="AdminNet-APK.zip"
                  className="h-8 px-3 rounded-lg bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    AdminNet-APK.zip
                    {apkInfo?.adminZipBytes ? ` (${formatBytes(apkInfo.adminZipBytes)})` : ''}
                  </span>
                </a>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                  <div className="text-[11px] text-zinc-400">Total APK/ZIP Downloads</div>
                  <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                    {deviceStats?.apkStats?.totalApkDownloads ?? 0}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                  <div className="text-[11px] text-zinc-400">AdminNet ZIP / APK</div>
                  <div className="text-lg font-bold text-amber-300 tabular-nums mt-0.5">
                    {deviceStats?.apkStats?.downloadsByFile.adminZip ?? 0} /{' '}
                    {deviceStats?.apkStats?.downloadsByFile.adminApk ?? 0}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                  <div className="text-[11px] text-zinc-400">Netflex ZIP / APK</div>
                  <div className="text-lg font-bold text-sky-300 tabular-nums mt-0.5">
                    {deviceStats?.apkStats?.downloadsByFile.netflexZip ?? 0} /{' '}
                    {deviceStats?.apkStats?.downloadsByFile.netflexApk ?? 0}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0D0F14] border border-white/8 p-3.5">
                  <div className="text-[11px] text-zinc-400">Active / Installed APKs</div>
                  <div className="text-lg font-bold text-emerald-400 tabular-nums mt-0.5">
                    {deviceStats?.apkStats?.activeApkDevices ?? 0} /{' '}
                    {deviceStats?.apkStats?.totalApkDevices ?? 0}
                  </div>
                </div>
              </div>

              {deviceStats?.apkStats?.recentDownloads &&
                deviceStats.apkStats.recentDownloads.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-white/8">
                    <div className="text-xs font-semibold text-zinc-300">Recent Package Downloads</div>
                    <div className="divide-y divide-white/8">
                      {deviceStats.apkStats.recentDownloads.slice(0, 8).map((ev, i) => (
                        <div
                          key={`${ev.artifact}-${ev.downloadedAt}-${i}`}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Download className="w-3.5 h-3.5 text-[#EF1923] shrink-0" />
                            <span className="font-semibold text-white truncate">{ev.artifact}</span>
                            <span className="text-zinc-500 truncate">({ev.deviceLabel})</span>
                          </div>
                          <span className="text-zinc-400 shrink-0 tabular-nums">
                            {formatRelativeTime(ev.downloadedAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#EF1923]" />
                  <h2 className="font-display text-base font-bold text-white">
                    Connected Devices &amp; App Installs
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void loadStats()}
                  className="h-8 px-3 rounded-lg bg-[#1B1F2A] hover:bg-[#252A38] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {!deviceStats || deviceStats.recentDevices.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-400">
                  No active device heartbeats recorded yet. Open Netflex on Web or Android APK to monitor live presence.
                </div>
              ) : (
                <div className="divide-y divide-white/8">
                  {deviceStats.recentDevices.map((dev) => (
                    <div
                      key={dev.deviceId}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            dev.platform === 'android-apk'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-sky-500/15 text-sky-400'
                          }`}
                        >
                          {dev.platform === 'android-apk' ? (
                            <Smartphone className="w-4 h-4" />
                          ) : (
                            <Globe className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {dev.displayName || dev.label}
                            {dev.appVersion ? (
                              <span className="ml-2 text-[10px] font-mono text-zinc-400">
                                v{dev.appVersion}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-zinc-500 font-mono truncate">
                            {dev.platform} · {dev.deviceId} · {dev.heartbeatCount || 1} pings
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 text-xs">
                        <span
                          className={`px-2 py-0.5 rounded-md font-semibold ${
                            dev.online
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {dev.online ? 'Online' : formatRelativeTime(dev.lastSeen)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: Admins & Access Control */}
        {activeTab === 'admins' && (
          <div className="space-y-5">
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-[#EF1923]" />
                    <span>Add Admin Account / Set Personal Admin Code</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Primary Owner is{' '}
                    <span className="text-zinc-200 font-medium">{primaryAdminEmail}</span>. Add additional admin emails with their own personal Admin Code (min 6 chars).
                  </p>
                </div>
              </div>

              <form onSubmit={handleAddAdmin} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="newadmin@gmail.com"
                  className="sm:col-span-5 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newAdminCode}
                  onChange={(e) => setNewAdminCode(e.target.value)}
                  placeholder="Admin Code (min 6 chars)"
                  className="sm:col-span-5 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
                <button
                  type="submit"
                  disabled={adminBusy || !newAdminEmail.trim() || newAdminCode.trim().length < 6}
                  className="sm:col-span-2 h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
                >
                  {adminBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>Add Admin</span>
                </button>
              </form>
            </div>

            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-white">
                  Authorized Admin Accounts ({admins.length})
                </h2>
                <button
                  type="button"
                  onClick={() => void loadAdmins()}
                  className="h-8 px-3 rounded-lg bg-[#1B1F2A] hover:bg-[#252A38] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="divide-y divide-white/8">
                {admins.map((admin) => {
                  const isPrimary = admin.email === primaryAdminEmail;
                  const isSelf = admin.email === currentAdminEmail;
                  return (
                    <div
                      key={admin.email}
                      className="py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-white truncate">
                            {admin.email}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              isPrimary
                                ? 'bg-[#EF1923]/20 text-[#FF6B73] border border-[#EF1923]/30'
                                : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                            }`}
                          >
                            {isPrimary ? 'Primary Owner' : 'Admin'}
                          </span>
                          {isSelf && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                              Signed In
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {admin.hasPersonalCode
                            ? 'Personal Admin Code active'
                            : 'Uses Master Creator Code'}{' '}
                          · Added by {admin.addedBy} · {formatRelativeTime(admin.addedAt)}
                        </div>
                      </div>

                      {!isPrimary && !isSelf && (
                        <button
                          type="button"
                          disabled={adminBusy}
                          onClick={() => void handleRemoveAdmin(admin.email)}
                          aria-label={`Remove ${admin.email}`}
                          className="h-8 px-3 rounded-lg bg-[#181B24] hover:bg-red-500/20 disabled:opacity-40 text-xs font-semibold text-zinc-300 hover:text-red-300 inline-flex items-center gap-1.5 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: Creator URLs, Security, External JSON & APKs */}
        {activeTab === 'urls' && (
          <div className="space-y-5">
            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-white">
                Instant Creator Control URLs
              </h2>
              <p className="text-xs text-zinc-400">
                Hit any URL directly (append <code className="text-zinc-200">?key=YOUR_PASSKEY</code>) to switch modes from curl, browser bookmarks, or webhooks.
              </p>

              {(
                [
                  {
                    id: 'on',
                    label: 'Bring Online',
                    path: `${publicOrigin}/api/creator/on?key=<PASSKEY>`,
                  },
                  {
                    id: 'maint',
                    label: 'Enable Maintenance Popup',
                    path: `${publicOrigin}/api/creator/maintenance?key=<PASSKEY>`,
                  },
                  {
                    id: 'shut',
                    label: 'Server Stop Popup',
                    path: `${publicOrigin}/api/creator/shutdown?key=<PASSKEY>`,
                  },
                ] as const
              ).map((u) => (
                <div
                  key={u.id}
                  className="p-3 rounded-xl bg-[#0D0F14] border border-white/8 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white">{u.label}</div>
                    <div className="text-[11px] text-zinc-400 font-mono truncate">{u.path}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(u.id, u.path)}
                    className="h-8 px-3 rounded-lg bg-[#1A1D27] hover:bg-[#232734] text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0"
                  >
                    {copiedId === u.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-white">
                    External JSON Config URL Auto-Sync
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Optional public raw JSON URL (e.g. GitHub Gist) for syncing Maintenance, Server Stop, Update Popup &amp; Telegram settings.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('json', exportableConfigJson)}
                  className="h-9 px-3 rounded-xl bg-[#1A1D27] hover:bg-[#232734] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  {copiedId === 'json' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Copied Config JSON</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Current JSON</span>
                    </>
                  )}
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="url"
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://raw.githubusercontent.com/.../netflex-control.json"
                  className="flex-1 h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
                <button
                  type="button"
                  disabled={syncingExt}
                  onClick={() => void handleSyncExternal()}
                  className="h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
                >
                  {syncingExt && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save &amp; Sync Now</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <form
                onSubmit={handleRotatePasskey}
                className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-3"
              >
                <h2 className="font-display text-base font-bold text-white">
                  Personal Admin Code Security ({currentAdminEmail})
                </h2>
                {envManaged && (
                  <p className="text-[11px] text-zinc-400">
                    Master Creator Code is set via{' '}
                    <code className="text-zinc-200">NETFLEX_CREATOR_KEY</code>. You can still set or rotate your personal Admin Code below.
                  </p>
                )}
                <input
                  type="password"
                  value={newPasskeyInput}
                  onChange={(e) => setNewPasskeyInput(e.target.value)}
                  placeholder="New personal Admin Code (min 6 chars)"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
                <button
                  type="submit"
                  disabled={rotatingKey || newPasskeyInput.trim().length < 6}
                  className="h-10 px-4 rounded-xl bg-[#222634] hover:bg-[#2C3142] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-2"
                >
                  {rotatingKey && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Update Admin Code</span>
                </button>
              </form>

              <form
                onSubmit={handleSaveServerOrigin}
                className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-3"
              >
                <h2 className="font-display text-base font-bold text-white">
                  Target Backend Origin
                </h2>
                <input
                  type="url"
                  value={serverOriginInput}
                  onChange={(e) => setServerOriginInput(e.target.value)}
                  placeholder={CLOUD_API_ORIGIN}
                  className="w-full h-10 px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
                />
                <button
                  type="submit"
                  className="h-10 px-4 rounded-xl bg-[#222634] hover:bg-[#2C3142] text-xs font-semibold text-white"
                >
                  Apply Server URL
                </button>
              </form>
            </div>

            <div className="rounded-2xl bg-[#14161D] border border-white/8 p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-white">
                Android APKs &amp; ZIP Packages (AdminNet &amp; Netflex)
              </h2>
              <p className="text-xs text-zinc-400">
                Download standalone signed APKs or compressed ZIP bundles. Every download is tracked in Full APK Tracking.
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href={`${publicOrigin}/api/admin/apk-zip`}
                  download="AdminNet-APK.zip"
                  className="h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-2 tabular-nums"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    AdminNet-APK.zip
                    {apkInfo?.adminZipBytes ? ` (${formatBytes(apkInfo.adminZipBytes)})` : ''}
                  </span>
                </a>
                <a
                  href={`${publicOrigin}/downloads/adminnet.apk`}
                  download="adminnet.apk"
                  className="h-10 px-4 rounded-xl bg-[#1C202B] hover:bg-[#252A38] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-2 tabular-nums"
                >
                  <Download className="w-4 h-4 text-[#EF1923]" />
                  <span>
                    adminnet.apk
                    {apkInfo?.adminApkBytes ? ` (${formatBytes(apkInfo.adminApkBytes)})` : ''}
                  </span>
                </a>
                <a
                  href={
                    /^https?:\/\//i.test((updatePopup.downloadUrl || '').trim())
                      ? updatePopup.downloadUrl.trim()
                      : 'https://netflexappq.blogspot.com/?m=1'
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Latest Netflex APK (Live URL)</span>
                </a>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
