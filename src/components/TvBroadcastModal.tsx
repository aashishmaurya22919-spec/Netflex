import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Captions,
  Cast,
  Check,
  Copy,
  Loader2,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Square,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CastStateSnapshot, DiscoveredTvDevice, SubtitleTrack } from '../types';

interface TvBroadcastModalProps {
  title: string;
  streamUrl: string;
  rawStreamUrl: string;
  lanStreamUrl: string;
  streamFormat: 'hls' | 'mp4' | 'dash';
  currentTime: number;
  duration: number;
  subtitles: SubtitleTrack[];
  activeSubUrl: string;
  videoEl: HTMLVideoElement | null;
  connectedTvName: string | null;
  onCastDeviceChange: (deviceName: string | null) => void;
  onPauseLocalVideo: () => void;
  onSeekLocalVideo: (seconds: number) => void;
  onSelectSubtitle: (subUrl: string) => void;
  onClose: () => void;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export const TvBroadcastModal: React.FC<TvBroadcastModalProps> = ({
  title,
  streamUrl,
  rawStreamUrl,
  lanStreamUrl,
  streamFormat,
  currentTime,
  duration,
  subtitles,
  activeSubUrl,
  videoEl,
  connectedTvName,
  onCastDeviceChange,
  onPauseLocalVideo,
  onSeekLocalVideo,
  onSelectSubtitle,
  onClose,
}) => {
  const isNativeAndroid =
    typeof window !== 'undefined' && Boolean(window.NetflexAndroid?.isNativeApp?.());
  const hasNativeCast =
    typeof window !== 'undefined' && Boolean(window.NetflexCast?.isAvailable?.());

  const [devices, setDevices] = useState<DiscoveredTvDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [connectedDlnaTv, setConnectedDlnaTv] = useState<DiscoveredTvDevice | null>(null);
  const [startingBrowserCast, setStartingBrowserCast] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [castState, setCastState] = useState<CastStateSnapshot>(() => {
    if (hasNativeCast && window.NetflexCast?.getStateJson) {
      try {
        return JSON.parse(window.NetflexCast.getStateJson()) as CastStateSnapshot;
      } catch {
        // fallback below
      }
    }
    return {
      connected: false,
      mode: 'none',
      deviceName: connectedTvName,
      title,
      streamUrl: rawStreamUrl || streamUrl,
      isPlaying: false,
      isBuffering: false,
      positionSec: currentTime,
      durationSec: duration,
      volume: 1,
      muted: false,
      activeSubUrl,
      receiverUrl: null,
      qrSvgDataUri: null,
      sessionToken: null,
      error: null,
    };
  });

  const castMediaPayload = useMemo(
    () => ({
      title,
      streamUrl: streamUrl || lanStreamUrl || rawStreamUrl,
      rawStreamUrl: rawStreamUrl || lanStreamUrl || streamUrl,
      format: streamFormat,
      positionSec: currentTime,
      durationSec: duration,
      activeSubUrl,
      subtitles: subtitles.map((s) => ({ name: s.name, url: s.url })),
    }),
    [activeSubUrl, currentTime, duration, lanStreamUrl, rawStreamUrl, streamFormat, streamUrl, subtitles, title]
  );

  const buildAbsoluteStreamUrl = useCallback(
    (preferLan: boolean) => {
      const candidate = preferLan ? lanStreamUrl || streamUrl : streamUrl;
      if (!candidate) return '';
      if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
        return candidate;
      }
      if (typeof window !== 'undefined') {
        return `${window.location.origin}${candidate.startsWith('/') ? '' : '/'}${candidate}`;
      }
      return candidate;
    },
    [lanStreamUrl, streamUrl]
  );

  useEffect(() => {
    if (!hasNativeCast) return;
    const onNativeState = (e: Event) => {
      const detail = (e as CustomEvent<CastStateSnapshot>).detail;
      if (!detail) return;
      setCastState(detail);
      if (detail.connected && detail.deviceName) {
        onCastDeviceChange(detail.deviceName);
      } else if (!detail.connected && detail.mode === 'none') {
        onCastDeviceChange(null);
      }
      if (detail.error) setErrorMsg(detail.error);
    };
    const onNativeDevices = (e: Event) => {
      const detail = (e as CustomEvent<{ devices?: DiscoveredTvDevice[] }>).detail;
      if (Array.isArray(detail?.devices)) setDevices(detail.devices);
    };
    window.addEventListener('netflex:cast-state', onNativeState);
    window.addEventListener('netflex:cast-devices', onNativeDevices);
    return () => {
      window.removeEventListener('netflex:cast-state', onNativeState);
      window.removeEventListener('netflex:cast-devices', onNativeDevices);
    };
  }, [hasNativeCast, onCastDeviceChange]);

  useEffect(() => {
    if (hasNativeCast || castState.mode !== 'browser' || !castState.sessionToken) return;
    const token = castState.sessionToken;
    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/cast/controller-events?token=${encodeURIComponent(token)}`);
      es.onmessage = (ev) => {
        try {
          const next = JSON.parse(ev.data) as CastStateSnapshot;
          setCastState(next);
          if (next.deviceName && next.connected) onCastDeviceChange(next.deviceName);
          if (next.error) setErrorMsg(next.error);
        } catch {
          // ignore
        }
      };
    } catch {
      // fallback polling below
    }
    const timer = setInterval(() => {
      void fetch(`/api/cast/state?token=${encodeURIComponent(token)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((next: CastStateSnapshot | null) => {
          if (next) setCastState(next);
        })
        .catch(() => {});
    }, 2500);
    return () => {
      clearInterval(timer);
      es?.close();
    };
  }, [castState.mode, castState.sessionToken, hasNativeCast, onCastDeviceChange]);

  const scanDevices = useCallback(async () => {
    setScanning(true);
    setErrorMsg(null);
    if (hasNativeCast && window.NetflexCast) {
      try {
        window.NetflexCast.startDiscovery?.();
        const raw = window.NetflexCast.getDiscoveredDevicesJson?.();
        if (raw) {
          const parsed = JSON.parse(raw) as { devices?: DiscoveredTvDevice[] };
          if (Array.isArray(parsed.devices)) setDevices(parsed.devices);
        }
      } catch {
        // continue with server scan
      }
    }
    try {
      const res = await fetch('/api/tv-cast/discover');
      const data = (await res.json()) as { devices?: DiscoveredTvDevice[] };
      if (Array.isArray(data.devices) && data.devices.length > 0) {
        setDevices((prev) => {
          const seen = new Set(prev.map((d) => d.id));
          const merged = [...prev];
          for (const d of data.devices || []) {
            if (!seen.has(d.id)) {
              seen.add(d.id);
              merged.push(d);
            }
          }
          return merged;
        });
      }
    } catch {
      // ignore discovery error
    } finally {
      setScanning(false);
    }
  }, [hasNativeCast]);

  useEffect(() => {
    void scanDevices();
  }, [scanDevices]);

  const handleNativeOrBrowserCast = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (hasNativeCast && window.NetflexCast?.openGoogleCastChooser) {
      const ok = window.NetflexCast.openGoogleCastChooser(JSON.stringify(castMediaPayload));
      if (ok) {
        onPauseLocalVideo();
        setStatusMsg('Select your TV from the device list.');
        return;
      }
    }
    try {
      const remoteVid = videoEl as (HTMLVideoElement & {
        remote?: { prompt?: () => Promise<void> };
        webkitShowPlaybackTargetPicker?: () => void;
      }) | null;
      if (remoteVid?.remote?.prompt) {
        await remoteVid.remote.prompt();
        onCastDeviceChange('TV');
        setStatusMsg('Casting started.');
        return;
      }
      if (remoteVid?.webkitShowPlaybackTargetPicker) {
        remoteVid.webkitShowPlaybackTargetPicker();
        return;
      }
    } catch {
      // fallback below
    }
    if (isNativeAndroid && window.NetflexAndroid?.openWirelessCastSettings) {
      window.NetflexAndroid.openWirelessCastSettings();
      return;
    }
    setErrorMsg('Direct cast is not available in this browser. Use QR Code / TV Link below.');
  };

  const handleStartQrCast = async () => {
    setStartingBrowserCast(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (hasNativeCast && window.NetflexCast?.startBrowserCastSession) {
        const raw = window.NetflexCast.startBrowserCastSession(JSON.stringify(castMediaPayload));
        const next = JSON.parse(raw) as CastStateSnapshot;
        setCastState(next);
        onPauseLocalVideo();
        onCastDeviceChange(next.deviceName || 'Smart TV');
        setStatusMsg('Scan the QR code or open the link on your TV browser.');
      } else {
        const res = await fetch('/api/cast/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(castMediaPayload),
        });
        const next = (await res.json()) as CastStateSnapshot;
        if (!res.ok) throw new Error('Could not start TV link');
        setCastState(next);
        onPauseLocalVideo();
        onCastDeviceChange(next.deviceName || 'Smart TV');
        setStatusMsg('Scan the QR code or open the link on your TV browser.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start TV Cast');
    } finally {
      setStartingBrowserCast(false);
    }
  };

  const handleConnectTv = async (tv: DiscoveredTvDevice) => {
    setConnectingId(tv.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (tv.kind === 'chromecast' && hasNativeCast && window.NetflexCast) {
        if (tv.id.startsWith('mr:') && window.NetflexCast.connectGoogleCastRoute) {
          const ok = window.NetflexCast.connectGoogleCastRoute(tv.id, JSON.stringify(castMediaPayload));
          if (ok) {
            onPauseLocalVideo();
            onCastDeviceChange(tv.name);
            setStatusMsg(`Connecting to ${tv.name}...`);
            return;
          }
        }
        window.NetflexCast.openGoogleCastChooser?.(JSON.stringify(castMediaPayload));
        return;
      }

      if (tv.kind === 'dial' || tv.kind === 'chromecast') {
        await handleStartQrCast();
        return;
      }

      const res = await fetch('/api/tv-cast/dlna-command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          controlUrl: tv.controlUrl,
          serviceType: tv.serviceType,
          command: 'load',
          streamUrl: buildAbsoluteStreamUrl(true),
          title,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Could not connect to ${tv.name}`);
      }
      setConnectedDlnaTv(tv);
      setCastState((prev) => ({
        ...prev,
        connected: true,
        mode: 'dlna',
        deviceName: tv.name,
        title,
        isPlaying: true,
      }));
      onCastDeviceChange(tv.name);
      onPauseLocalVideo();
      setStatusMsg(`Playing on ${tv.name}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Could not connect to ${tv.name}`);
    } finally {
      setConnectingId(null);
    }
  };

  const sendCommand = async (cmd: Record<string, unknown>) => {
    setErrorMsg(null);
    const action = String(cmd.action || '');

    if (connectedDlnaTv && castState.mode === 'dlna') {
      if (action === 'play' || action === 'pause' || action === 'stop') {
        await fetch('/api/tv-cast/dlna-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            controlUrl: connectedDlnaTv.controlUrl,
            serviceType: connectedDlnaTv.serviceType,
            command: action,
          }),
        }).catch(() => {});
        if (action === 'stop') {
          setConnectedDlnaTv(null);
          setCastState((p) => ({ ...p, connected: false, mode: 'none', deviceName: null }));
          onCastDeviceChange(null);
        } else {
          setCastState((p) => ({ ...p, isPlaying: action === 'play' }));
        }
      }
      return;
    }

    if (hasNativeCast && window.NetflexCast?.sendCommand) {
      window.NetflexCast.sendCommand(JSON.stringify(cmd));
      if (action === 'stop') {
        if (castState.positionSec > 2 && duration > 0) onSeekLocalVideo(castState.positionSec);
        onCastDeviceChange(null);
      }
      if (action === 'setSubtitle' && typeof cmd.subtitleUrl === 'string') {
        onSelectSubtitle(cmd.subtitleUrl);
      }
      return;
    }

    if (castState.sessionToken) {
      try {
        const res = await fetch(`/api/cast/command?token=${encodeURIComponent(castState.sessionToken)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cmd),
        });
        const data = await res.json();
        if (res.ok && data.state) setCastState(data.state as CastStateSnapshot);
        if (action === 'stop') {
          if (castState.positionSec > 2 && duration > 0) onSeekLocalVideo(castState.positionSec);
          onCastDeviceChange(null);
        }
        if (action === 'setSubtitle' && typeof cmd.subtitleUrl === 'string') {
          onSelectSubtitle(cmd.subtitleUrl);
        }
      } catch {
        setErrorMsg('Unable to reach TV');
      }
    }
  };

  const handleCopyUrl = async () => {
    if (!castState.receiverUrl) return;
    try {
      await navigator.clipboard.writeText(castState.receiverUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore
    }
  };

  const activeDuration = Math.max(castState.durationSec || 0, duration || 0);
  const activePos = Math.min(castState.positionSec || 0, activeDuration || castState.positionSec || 0);
  const isSessionActive = Boolean(castState.connected || castState.receiverUrl || connectedDlnaTv);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#14161E] border border-white/12 p-5 shadow-2xl space-y-4 text-white"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
              <Cast className={`w-4.5 h-4.5 text-white ${scanning ? 'animate-pulse' : ''}`} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-white truncate">
                Cast to TV
              </h3>
              <p className="text-xs text-zinc-400 truncate">
                {castState.connected && (castState.deviceName || connectedTvName)
                  ? `Connected to ${castState.deviceName || connectedTvName}`
                  : scanning
                  ? 'Searching for devices...'
                  : 'Connect to a TV on the same Wi-Fi'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-white/8 hover:bg-white/15 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {statusMsg && (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Active Remote Controls */}
        {isSessionActive && (
          <div className="rounded-2xl bg-[#0C0E14] border border-white/10 p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-emerald-400">
                  {castState.deviceName || connectedTvName || 'Connected TV'}
                </div>
                <div className="text-[11px] text-zinc-400 truncate">{title}</div>
              </div>
              <button
                type="button"
                onClick={() => void sendCommand({ action: 'stop' })}
                className="h-8 px-3 rounded-lg bg-red-500/20 hover:bg-red-500/35 text-xs font-semibold text-red-200 inline-flex items-center gap-1.5 shrink-0"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Disconnect</span>
              </button>
            </div>

            {castState.mode === 'browser' && castState.receiverUrl && (
              <div className="rounded-xl bg-[#161923] p-3 flex flex-col items-center gap-2.5 text-center">
                {castState.qrSvgDataUri && (
                  <div className="p-2 rounded-lg bg-white">
                    <img
                      src={castState.qrSvgDataUri}
                      alt="QR Code"
                      className="w-28 h-28 block"
                    />
                  </div>
                )}
                <p className="text-[11px] font-mono text-zinc-300 break-all px-1">
                  {castState.receiverUrl}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUrl ? 'Copied' : 'Copy Link'}</span>
                </button>
              </div>
            )}

            {castState.mode !== 'dlna' && (
              <div className="space-y-3">
                {activeDuration > 0 && (
                  <div className="space-y-1">
                    <input
                      type="range"
                      min={0}
                      max={activeDuration}
                      step={1}
                      value={activePos}
                      onChange={(e) =>
                        void sendCommand({ action: 'seek', positionSec: Number(e.target.value) })
                      }
                      className="w-full accent-[#E50914]"
                    />
                    <div className="flex justify-between text-[11px] text-zinc-400 tabular-nums">
                      <span>{formatClock(activePos)}</span>
                      <span>{formatClock(activeDuration)}</span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void sendCommand({ action: 'seekBy', deltaSec: -10 })}
                    className="h-9 px-3 rounded-lg bg-white/8 hover:bg-white/16 text-xs font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>10s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void sendCommand({ action: castState.isPlaying ? 'pause' : 'play' })
                    }
                    className="h-10 px-5 rounded-lg bg-[#E50914] hover:bg-[#D6151E] text-xs font-bold text-white inline-flex items-center gap-1.5"
                  >
                    {castState.isPlaying ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4 fill-current" />
                    )}
                    <span>{castState.isPlaying ? 'Pause' : 'Play'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendCommand({ action: 'seekBy', deltaSec: 10 })}
                    className="h-9 px-3 rounded-lg bg-white/8 hover:bg-white/16 text-xs font-medium inline-flex items-center gap-1"
                  >
                    <span>10s</span>
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      void sendCommand({ action: 'mute', muted: !castState.muted })
                    }
                    aria-label="Mute"
                    className="w-8 h-8 rounded-lg bg-white/8 hover:bg-white/15 flex items-center justify-center shrink-0"
                  >
                    {castState.muted || castState.volume <= 0.01 ? (
                      <VolumeX className="w-4 h-4 text-zinc-300" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-white" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={castState.muted ? 0 : castState.volume}
                    onChange={(e) =>
                      void sendCommand({
                        action: 'setVolume',
                        volume: Number(e.target.value),
                      })
                    }
                    className="flex-1 accent-[#E50914]"
                  />
                </div>

                {subtitles.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                    <span className="text-xs text-zinc-300 inline-flex items-center gap-1.5">
                      <Captions className="w-4 h-4" />
                      <span>Subtitles</span>
                    </span>
                    <select
                      value={castState.activeSubUrl || ''}
                      onChange={(e) =>
                        void sendCommand({
                          action: 'setSubtitle',
                          subtitleUrl: e.target.value,
                        })
                      }
                      className="h-8 px-2 rounded-lg bg-[#1A1E2A] border border-white/12 text-xs text-white max-w-[180px]"
                    >
                      <option value="">Off</option>
                      {subtitles.map((sub, i) => (
                        <option key={`${sub.url}-${i}`} value={sub.url}>
                          {sub.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Quick Cast Device List */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-semibold text-zinc-400">Available TVs</span>
            <button
              type="button"
              onClick={() => void scanDevices()}
              disabled={scanning}
              className="text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              <span>{scanning ? 'Scanning' : 'Refresh'}</span>
            </button>
          </div>

          {devices.length > 0 ? (
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {devices.map((tv) => {
                const isConnected =
                  connectedDlnaTv?.id === tv.id ||
                  (castState.connected && castState.deviceName === tv.name);
                const isBusy = connectingId === tv.id;
                return (
                  <button
                    key={tv.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleConnectTv(tv)}
                    className={`w-full p-3 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors ${
                      isConnected
                        ? 'bg-emerald-500/10 border-emerald-500/35'
                        : 'bg-[#1C1F2A] border-white/8 hover:bg-[#232735]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Tv className={`w-4.5 h-4.5 shrink-0 ${isConnected ? 'text-emerald-400' : 'text-zinc-300'}`} />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white truncate">{tv.name}</div>
                        {tv.manufacturer && (
                          <div className="text-[11px] text-zinc-400 truncate">{tv.manufacturer}</div>
                        )}
                      </div>
                    </div>
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin text-zinc-300 shrink-0" />
                    ) : isConnected ? (
                      <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl bg-[#0E1016] border border-white/8 px-3 py-4 text-center text-xs text-zinc-400">
              {scanning ? 'Looking for TVs on your Wi-Fi...' : 'No TV found automatically. Use the options below.'}
            </div>
          )}
        </div>

        {/* Simple Standard Cast Actions */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={() => void handleNativeOrBrowserCast()}
            className="w-full h-11 rounded-xl bg-[#E50914] hover:bg-[#D6151E] text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Cast className="w-4 h-4" />
            <span>Cast to Device</span>
          </button>

          <button
            type="button"
            disabled={startingBrowserCast}
            onClick={() => void handleStartQrCast()}
            className="w-full h-10 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-2 transition-colors"
          >
            {startingBrowserCast ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <QrCode className="w-3.5 h-3.5" />
            )}
            <span>Connect via TV Browser / QR Code</span>
          </button>
        </div>
      </div>
    </div>
  );
};
