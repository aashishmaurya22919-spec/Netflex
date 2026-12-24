import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Cast,
  Loader2,
  Lock,
  Maximize,
  Minimize,
  Pause,
  Play,
  Radio,
  RotateCw,
  SkipBack,
  SkipForward,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { StreamMirror, TvChannel } from '../types';
import {
  fetchServerCapabilities,
  getCachedServerCapabilities,
  proxyImageUrl,
  proxyStreamUrl,
} from '../utils/media';
import { getClientPlatform, getRemoteApiBase } from '../lib/remoteControl';
import { TvBroadcastModal } from './TvBroadcastModal';

interface LiveTvPlayerModalProps {
  channel: TvChannel;
  channels: TvChannel[];
  channelIndex: number;
  playlistUrl?: string;
  allowCast?: boolean;
  onSelectChannel: (channel: TvChannel, playlistChannels?: TvChannel[]) => void;
  onUpdateChannels?: (channel: TvChannel, playlistChannels?: TvChannel[]) => void;
  onClose: () => void;
}

type LiveMode = 'direct' | 'proxy' | 'native' | 'transcode';
type AspectMode = 'fit' | 'fill' | 'stretch';

function inferStreamFormat(url: string): 'hls' | 'dash' | 'mp4' {
  const lower = url.toLowerCase();
  if (lower.includes('.mpd')) return 'dash';
  if (/\.(mp4|mkv|webm|mov)(\?|$)/.test(lower)) return 'mp4';
  return 'hls';
}

function extractHdneaToken(raw?: string | null): string {
  if (!raw) return '';
  const match = raw.match(/__hdnea__=[^\s&;"']+/);
  return match ? match[0] : '';
}

function isHdneaExpiringSoon(token?: string | null): boolean {
  if (!token) return true;
  const expMatch = token.match(/exp=(\d{9,12})/);
  if (!expMatch) return false;
  const expSec = Number(expMatch[1]);
  if (!Number.isFinite(expSec)) return false;
  return Date.now() / 1000 >= expSec - 30;
}

function appendRawQueryToken(uri: string, token: string): string {
  if (!token) return uri;
  const cleaned = uri
    .replace(/([?&])__hdnea__=[^&#]*(&?)/g, (_, p: string, trailing: string) =>
      p === '?' ? (trailing ? '?' : '') : trailing
    )
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '');
  const sep = cleaned.includes('?') ? '&' : '?';
  return `${cleaned}${sep}${token}`;
}

function isJioCdnUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'cdn.jio.com' || host.endsWith('.cdn.jio.com');
  } catch {
    return false;
  }
}

function shouldPreferDirectPlayback(ch: TvChannel): boolean {
  const url = (ch.streamUrl || '').trim();
  if (!url.startsWith('https://')) return false;
  if (ch.clearKeys && Object.keys(ch.clearKeys).length > 0) return true;
  if (extractHdneaToken(ch.cookie) || extractHdneaToken(url)) return true;
  if (isJioCdnUrl(url)) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'times-ott-live.akamaized.net') return true;
  } catch {
    // ignore
  }
  return false;
}

function computeInitialLiveMode(ch: TvChannel, isNativeAndroid = false): LiveMode {
  if (isNativeAndroid && isJioCdnUrl(ch.streamUrl)) {
    return 'proxy';
  }
  return shouldPreferDirectPlayback(ch) ? 'direct' : 'proxy';
}

function stripHdneaFromUrl(raw: string): string {
  return raw
    .replace(/([?&])__hdnea__=[^&#]*(&?)/g, (_, p: string, trailing: string) =>
      p === '?' ? (trailing ? '?' : '') : trailing
    )
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '');
}

function formatQualityBadge(height: number, channelName: string): string {
  if (height >= 2100) return '4K UHD';
  if (height >= 1000) return '1080p FHD';
  if (height >= 700) return '720p HD';
  if (height >= 480) return '480p SD';
  if (height > 0) return `${height}p`;
  if (/\bfhd\b|1080/i.test(channelName)) return '1080p FHD';
  if (/\bhd\b/i.test(channelName)) return '720p HD';
  return 'LIVE HD';
}

export const LiveTvPlayerModal: React.FC<LiveTvPlayerModalProps> = ({
  channel,
  channels,
  channelIndex,
  playlistUrl,
  allowCast = true,
  onSelectChannel,
  onUpdateChannels,
  onClose,
}) => {
  const isNativeAndroid =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || Boolean(window.NetflexAndroid?.isNativeApp?.()));

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hlsRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shakaRef = useRef<any>(null);
  const destroyPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const authRefreshAttemptedRef = useRef(false);
  const stallAttemptsRef = useRef(0);
  const hideControlsTimerRef = useRef<number | null>(null);

  const hasClearKeys = Boolean(channel.clearKeys && Object.keys(channel.clearKeys).length > 0);
  const hdneaToken = useMemo(
    () => extractHdneaToken(channel.cookie) || extractHdneaToken(channel.streamUrl),
    [channel.cookie, channel.streamUrl]
  );

  const [reloadNonce, setReloadNonce] = useState(0);
  const [liveMode, setLiveMode] = useState<LiveMode>(() =>
    computeInitialLiveMode(channel, isNativeAndroid)
  );
  const triedModesRef = useRef<Set<LiveMode>>(
    new Set([computeInitialLiveMode(channel, isNativeAndroid)])
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [aspectMode, setAspectMode] = useState<AspectMode>('fit');
  const [isLocked, setIsLocked] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [videoHeight, setVideoHeight] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showChannelList, setShowChannelList] = useState(false);
  const [showCastModal, setShowCastModal] = useState(false);
  const [connectedTvName, setConnectedTvName] = useState<string | null>(null);
  const [lanHostOrigin, setLanHostOrigin] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(() => isNativeAndroid);
  const [isViewportPortrait, setIsViewportPortrait] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [canTranscodeH264, setCanTranscodeH264] = useState(
    () => getCachedServerCapabilities()?.transcodeH264 ?? false
  );

  const scheduleAutoHide = useCallback(() => {
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (showChannelList || showCastModal || Boolean(errorMsg) || !isPlaying) return;
    hideControlsTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 4200);
  }, [errorMsg, isPlaying, showCastModal, showChannelList]);

  useEffect(() => {
    if (controlsVisible) {
      scheduleAutoHide();
    }
    return () => {
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, [controlsVisible, scheduleAutoHide]);

  useEffect(() => {
    const syncViewport = () => {
      setIsViewportPortrait(window.innerHeight > window.innerWidth);
    };
    const onFsChange = () => {
      if (!isNativeAndroid) {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }
    };
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [isNativeAndroid]);

  const forceCssLandscape = !isNativeAndroid && isFullscreen && isViewportPortrait;

  const handleToggleFullscreen = useCallback(async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    if (isNativeAndroid) {
      window.NetflexAndroid?.setFullscreenLandscape?.(next);
      return;
    }
    const el = containerRef.current;
    try {
      const ori = (screen as unknown as {
        orientation?: { lock?: (m: string) => Promise<void>; unlock?: () => void };
      }).orientation;
      if (next) {
        if (!document.fullscreenElement && el?.requestFullscreen) {
          await el.requestFullscreen();
        }
        await ori?.lock?.('landscape')?.catch?.(() => {});
      } else {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
        ori?.unlock?.();
      }
    } catch {
      // CSS rotate-90 landscape fallback remains active via isFullscreen
    }
  }, [isFullscreen, isNativeAndroid]);

  useEffect(() => {
    const initial = computeInitialLiveMode(channel, isNativeAndroid);
    triedModesRef.current = new Set([initial]);
    authRefreshAttemptedRef.current = false;
    stallAttemptsRef.current = 0;
    setLiveMode(initial);
    setErrorMsg(null);
    setNotice(null);
    setVideoHeight(0);
    setIsLoading(true);
    setControlsVisible(true);
  }, [channel.id, channel.streamUrl, isNativeAndroid]);

  useEffect(() => {
    let alive = true;
    void fetchServerCapabilities().then((caps) => {
      if (alive) setCanTranscodeH264(caps.transcodeH264);
    });
    fetch('/api/tv-cast/lan-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { lanIp?: string; port?: number } | null) => {
        if (!alive || !info?.lanIp) return;
        const p = info.port || (window.location.port ? Number(window.location.port) : 3000);
        setLanHostOrigin(`http://${info.lanIp}:${p}`);
      })
      .catch(() => {});

    const bridge = typeof window !== 'undefined' ? window.NetflexAndroid : undefined;
    bridge?.setKeepScreenOn?.(true);
    if (bridge?.isNativeApp?.()) {
      bridge?.setFullscreenLandscape?.(true);
    }
    return () => {
      alive = false;
      bridge?.setPlaybackActive?.(false);
      bridge?.setKeepScreenOn?.(false);
      bridge?.setFullscreenLandscape?.(false);
    };
  }, []);

  const mirror = useMemo<StreamMirror>(() => {
    const headers: Record<string, string> = {};
    if (channel.referer) headers.Referer = channel.referer;
    if (channel.userAgent) headers['User-Agent'] = channel.userAgent;
    if (channel.cookie && !channel.cookie.toLowerCase().startsWith('error code:')) {
      headers.Cookie = channel.cookie;
    }
    return {
      label: channel.name,
      url: channel.streamUrl,
      headers,
      format: liveMode === 'transcode' ? 'mp4' : inferStreamFormat(channel.streamUrl),
    };
  }, [channel.cookie, channel.name, channel.referer, channel.streamUrl, channel.userAgent, liveMode]);

  const directSrc = useMemo(
    () => (hdneaToken ? appendRawQueryToken(channel.streamUrl, hdneaToken) : channel.streamUrl),
    [channel.streamUrl, hdneaToken]
  );

  const proxiedSrc = useMemo(
    () =>
      proxyStreamUrl(mirror, {
        transcodeH264: liveMode === 'transcode' && canTranscodeH264,
      }),
    [mirror, liveMode, canTranscodeH264]
  );

  const playbackSrc = liveMode === 'direct' ? directSrc : proxiedSrc;

  const lanSrc = useMemo(() => {
    if (!proxiedSrc) return '';
    if (proxiedSrc.startsWith('http')) return proxiedSrc;
    return `${lanHostOrigin || window.location.origin}${proxiedSrc.startsWith('/') ? '' : '/'}${proxiedSrc}`;
  }, [lanHostOrigin, proxiedSrc]);

  const handleChannelStep = useCallback(
    (dir: -1 | 1) => {
      if (channels.length <= 1) return;
      const nextIdx = (channelIndex + dir + channels.length) % channels.length;
      onSelectChannel(channels[nextIdx], channels);
    },
    [channelIndex, channels, onSelectChannel]
  );

  const handleTogglePlayPause = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
    setControlsVisible(true);
  }, []);

  const handleToggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const nextMuted = !v.muted;
    v.muted = nextMuted;
    setIsMuted(nextMuted);
    setControlsVisible(true);
  }, []);

  const handleCycleAspect = useCallback(() => {
    setAspectMode((prev) => (prev === 'fit' ? 'fill' : prev === 'fill' ? 'stretch' : 'fit'));
    setControlsVisible(true);
  }, []);

  const refreshChannelAuth = useCallback(async (): Promise<boolean> => {
    if (!onUpdateChannels) return false;
    const targetPlaylist =
      playlistUrl ||
      (isJioCdnUrl(channel.streamUrl) || hasClearKeys ? 'builtin://in-geo-locked' : '');
    if (!targetPlaylist) return false;

    try {
      const qs = `/api/tv/channels?playlist=${encodeURIComponent(targetPlaylist)}&refresh=1`;
      let refreshedList: TvChannel[] = [];
      const localRes = await fetch(qs).catch(() => null);
      if (localRes && localRes.ok) {
        const localData = (await localRes.json().catch(() => null)) as { channels?: TvChannel[] } | null;
        refreshedList = Array.isArray(localData?.channels) ? localData.channels : [];
      }
      if (refreshedList.length === 0 && getClientPlatform() === 'android-apk') {
        const remoteBase = getRemoteApiBase();
        if (remoteBase) {
          const remoteRes = await fetch(`${remoteBase}${qs}`).catch(() => null);
          if (remoteRes && remoteRes.ok) {
            const remoteData = (await remoteRes.json().catch(() => null)) as { channels?: TvChannel[] } | null;
            refreshedList = Array.isArray(remoteData?.channels) ? remoteData.channels : [];
          }
        }
      }
      if (refreshedList.length === 0) return false;

      const normTargetName = channel.name.trim().toLowerCase();
      const targetBaseUrl = stripHdneaFromUrl(channel.streamUrl);
      const updated =
        refreshedList.find((c) => c.id === channel.id) ||
        refreshedList.find((c) => stripHdneaFromUrl(c.streamUrl) === targetBaseUrl) ||
        refreshedList.find((c) => c.name.trim().toLowerCase() === normTargetName);
      if (!updated) return false;

      const updatedBaseUrl = stripHdneaFromUrl(updated.streamUrl);
      const changed =
        updated.cookie !== channel.cookie ||
        updated.streamUrl !== channel.streamUrl ||
        updatedBaseUrl !== targetBaseUrl;

      const mergedPlaylist =
        channels.length > 1 && channels.length !== refreshedList.length
          ? channels.map((existing) => {
              const exBase = stripHdneaFromUrl(existing.streamUrl);
              const exName = existing.name.trim().toLowerCase();
              return (
                refreshedList.find((r) => r.id === existing.id) ||
                refreshedList.find((r) => stripHdneaFromUrl(r.streamUrl) === exBase) ||
                refreshedList.find((r) => r.name.trim().toLowerCase() === exName) ||
                existing
              );
            })
          : refreshedList;

      onUpdateChannels(updated, mergedPlaylist);
      return changed || Boolean(updated.cookie || updated.streamUrl);
    } catch {
      return false;
    }
  }, [
    channel.cookie,
    channel.id,
    channel.name,
    channel.streamUrl,
    channels,
    hasClearKeys,
    onUpdateChannels,
    playlistUrl,
  ]);

  const handleFatalFallback = useCallback(
    (reason: string, opts?: { geoBlocked?: boolean; allowProxyFallback?: boolean }) => {
      if (opts?.geoBlocked) {
        setIsLoading(false);
        setNotice(null);
        setErrorMsg(reason);
        setControlsVisible(true);
        return;
      }

      if (liveMode === 'direct' && !triedModesRef.current.has('proxy')) {
        triedModesRef.current.add('proxy');
        setNotice('Switching to relay stream...');
        setLiveMode('proxy');
        return;
      }

      if (
        liveMode === 'proxy' &&
        !triedModesRef.current.has('direct') &&
        channel.streamUrl.startsWith('https://') &&
        mirror.format !== 'mp4'
      ) {
        triedModesRef.current.add('direct');
        setNotice('Switching to direct playback...');
        setLiveMode('direct');
        return;
      }

      const video = videoRef.current;
      const canNativeHls = Boolean(video?.canPlayType('application/vnd.apple.mpegurl'));
      if (
        (liveMode === 'proxy' || liveMode === 'direct') &&
        !triedModesRef.current.has('native') &&
        canNativeHls &&
        mirror.format === 'hls' &&
        !hasClearKeys
      ) {
        triedModesRef.current.add('native');
        setNotice('Switching to native HLS playback...');
        setLiveMode('native');
        return;
      }

      if (
        liveMode !== 'transcode' &&
        !triedModesRef.current.has('transcode') &&
        canTranscodeH264 &&
        !hasClearKeys &&
        mirror.format !== 'dash'
      ) {
        triedModesRef.current.add('transcode');
        setNotice('Adapting channel stream for browser playback...');
        setLiveMode('transcode');
        return;
      }

      setIsLoading(false);
      setNotice(null);
      setErrorMsg(reason);
      setControlsVisible(true);
    },
    [canTranscodeH264, channel.streamUrl, hasClearKeys, liveMode, mirror.format]
  );

  const handleReload = useCallback(async () => {
    const initial = computeInitialLiveMode(channel, isNativeAndroid);
    triedModesRef.current = new Set([initial]);
    authRefreshAttemptedRef.current = false;
    stallAttemptsRef.current = 0;
    setErrorMsg(null);
    setIsLoading(true);
    setNotice(
      isJioCdnUrl(channel.streamUrl) || hdneaToken
        ? 'Refreshing stream token...'
        : 'Reloading channel...'
    );
    setLiveMode(initial);
    if (isJioCdnUrl(channel.streamUrl) || hdneaToken || playlistUrl) {
      await refreshChannelAuth();
    }
    setReloadNonce((n) => n + 1);
  }, [channel, hdneaToken, isNativeAndroid, playlistUrl, refreshChannelAuth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showCastModal) setShowCastModal(false);
        else if (showChannelList) setShowChannelList(false);
        else if (!isLocked) onClose();
      } else if (e.key === ' ' && !isLocked) {
        e.preventDefault();
        handleTogglePlayPause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleTogglePlayPause, isLocked, onClose, showCastModal, showChannelList]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playbackSrc) return;

    let cancelled = false;
    setErrorMsg(null);
    setIsLoading(true);

    const tryAutoplay = () => {
      video
        .play()
        .then(() => {
          if (!cancelled) setIsMuted(video.muted);
        })
        .catch((err) => {
          if (cancelled) return;
          if (err && (err.name === 'NotAllowedError' || String(err).includes('NotAllowed'))) {
            video.muted = true;
            setIsMuted(true);
            video.play().catch(() => {});
            setNotice('Tap speaker button to unmute');
          }
        });
    };

    async function attachStream() {
      await destroyPromiseRef.current;
      if (!video || cancelled) return;

      if (
        !authRefreshAttemptedRef.current &&
        (isJioCdnUrl(channel.streamUrl) || hasClearKeys) &&
        (!hdneaToken || isHdneaExpiringSoon(hdneaToken))
      ) {
        authRefreshAttemptedRef.current = true;
        setNotice('Refreshing JioTV stream token...');
        const refreshed = await refreshChannelAuth();
        if (cancelled) return;
        if (refreshed) {
          setReloadNonce((n) => n + 1);
          return;
        }
      }

      if (liveMode === 'transcode' || mirror.format === 'mp4' || liveMode === 'native') {
        video.src = liveMode === 'native' && hdneaToken ? directSrc : proxiedSrc;
        video.load();
        tryAutoplay();
        return;
      }

      if (mirror.format === 'dash') {
        try {
          const shakaMod = await import('shaka-player');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const shaka = ((shakaMod as any).default?.Player ? (shakaMod as any).default : shakaMod) as typeof import('shaka-player').default;
          if (cancelled) return;

          shaka.polyfill.installAll();
          if (!shaka.Player.isBrowserSupported()) {
            handleFatalFallback('This device does not support encrypted DASH live playback.', {
              geoBlocked: true,
            });
            return;
          }

          const player = new shaka.Player();
          shakaRef.current = player;
          await player.attach(video);
          if (cancelled) {
            if (shakaRef.current === player) shakaRef.current = null;
            try {
              await player.destroy();
            } catch {
              // ignore
            }
            return;
          }

          const clearKeysConfig: Record<string, string> = {};
          if (channel.clearKeys) {
            for (const [kidHex, keyHex] of Object.entries(channel.clearKeys)) {
              const k = kidHex.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
              const v = keyHex.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
              if (k && v) clearKeysConfig[k] = v;
            }
          }

          player.configure({
            ...(Object.keys(clearKeysConfig).length > 0
              ? {
                  drm: {
                    clearKeys: clearKeysConfig,
                    preferredKeySystems: ['org.w3.clearkey'],
                  },
                }
              : {}),
            abr: {
              enabled: true,
              defaultBandwidthEstimate: 2200000,
            },
            streaming: {
              lowLatencyMode: false,
              bufferingGoal: 28,
              rebufferingGoal: 1.5,
              bufferBehind: 20,
              gapDetectionThreshold: 0.5,
              gapJumpTimerTime: 0.15,
              inaccurateManifestTolerance: 2,
              segmentPrefetchLimit: 4,
              retryParameters: {
                maxAttempts: 5,
                baseDelay: 350,
                backoffFactor: 1.5,
                fuzzFactor: 0.3,
                timeout: 16000,
              },
            },
            manifest: {
              dash: {
                ignoreMinBufferTime: true,
              },
              retryParameters: {
                maxAttempts: 4,
                baseDelay: 400,
                backoffFactor: 1.5,
                fuzzFactor: 0.3,
                timeout: 16000,
              },
            },
          });

          const netEngine = player.getNetworkingEngine();
          if (liveMode === 'direct' && hdneaToken && netEngine) {
            netEngine.registerRequestFilter((type, request) => {
              if (
                type === shaka.net.NetworkingEngine.RequestType.MANIFEST ||
                type === shaka.net.NetworkingEngine.RequestType.SEGMENT
              ) {
                request.uris = request.uris.map((uri) => appendRawQueryToken(uri, hdneaToken));
              }
            });
          }

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          player.addEventListener('buffering', (ev: any) => {
            if (cancelled) return;
            const buffering = Boolean(ev?.buffering);
            if (buffering) {
              setIsLoading(true);
            } else {
              setIsLoading(false);
              setNotice(null);
            }
          });

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const interpretShakaError = (err: any) => {
            if (cancelled) return;
            const code = Number(err?.code || 0);
            const data = Array.isArray(err?.data) ? err.data : [];
            const httpStatus = code === 1001 || code === 1003 ? Number(data[1] || 0) : 0;
            const errStr = JSON.stringify(err || '');
            const isGeoBlocked = httpStatus === 451 || errStr.includes('451');
            if (isGeoBlocked) {
              handleFatalFallback(
                'Geo-locked India channel (HTTP 451) — requires an Indian IP/network to play.',
                { geoBlocked: true }
              );
              return;
            }
            const isCorsOrNetwork = code === 1002;
            const isAuth =
              httpStatus === 401 ||
              httpStatus === 403 ||
              errStr.includes(' 403') ||
              errStr.includes('"403"');

            if (isAuth && !authRefreshAttemptedRef.current) {
              authRefreshAttemptedRef.current = true;
              setIsLoading(true);
              setNotice('Stream token expired — refreshing auth...');
              void refreshChannelAuth().then((refreshed) => {
                if (cancelled) return;
                if (refreshed) {
                  setReloadNonce((n) => n + 1);
                } else {
                  handleFatalFallback(
                    'Channel stream token expired or blocked (HTTP 403). Tap Reload or Next Channel.',
                    { allowProxyFallback: true }
                  );
                }
              });
              return;
            }

            handleFatalFallback(
              isAuth
                ? 'Channel stream token expired or blocked (HTTP 403). Tap Reload or Next Channel.'
                : `Channel stream could not be loaded${code ? ` (code ${code})` : ''}. Tap Next Channel or Reload.`,
              { allowProxyFallback: isNativeAndroid || isCorsOrNetwork || isAuth }
            );
          };

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          player.addEventListener('error', (ev: any) => {
            if (cancelled) return;
            interpretShakaError(ev?.detail || ev);
          });

          try {
            await player.load(playbackSrc);
            if (!cancelled) {
              tryAutoplay();
            }
          } catch (loadErr) {
            if (!cancelled) {
              interpretShakaError(loadErr);
            }
          }
        } catch {
          if (!cancelled) {
            handleFatalFallback('Failed to initialize live stream player.');
          }
        }
        return;
      }

      const { default: Hls } = await import('hls.js');
      if (cancelled) return;

      if (Hls.isSupported()) {
        let networkRecoveries = 0;
        let mediaRecoveries = 0;
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          progressive: true,
          startFragPrefetch: true,
          abrEwmaDefaultEstimate: 2800000,
          maxBufferLength: 36,
          maxMaxBufferLength: 75,
          maxBufferHole: 0.6,
          nudgeOffset: 0.1,
          nudgeMaxRetry: 5,
          backBufferLength: 20,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 16,
          manifestLoadingTimeOut: 16000,
          levelLoadingTimeOut: 16000,
          fragLoadingTimeOut: 20000,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 350,
          fragLoadingMaxRetryTimeout: 8000,
          ...(liveMode === 'direct' && hdneaToken
            ? {
                xhrSetup: (xhr: XMLHttpRequest, url: string) => {
                  const tokenized = appendRawQueryToken(url, hdneaToken);
                  if (tokenized !== url) {
                    xhr.open('GET', tokenized, true);
                  }
                },
              }
            : {}),
        });
        hlsRef.current = hls;
        hls.loadSource(playbackSrc);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!cancelled) tryAutoplay();
        });
        hls.on(
          Hls.Events.ERROR,
          (_ev: unknown, data: { fatal?: boolean; type?: string; response?: { code?: number } }) => {
            if (!data.fatal || cancelled) return;
            const httpCode = Number(data.response?.code || 0);
            if (httpCode === 451) {
              handleFatalFallback(
                'Geo-locked India channel (HTTP 451) — requires an Indian IP/network to play.',
                { geoBlocked: true }
              );
              return;
            }
            const isAuth = httpCode === 401 || httpCode === 403;
            if (isAuth && !authRefreshAttemptedRef.current) {
              authRefreshAttemptedRef.current = true;
              setIsLoading(true);
              setNotice('Stream token expired — refreshing auth...');
              void refreshChannelAuth().then((refreshed) => {
                if (cancelled) return;
                if (refreshed) {
                  setReloadNonce((n) => n + 1);
                } else {
                  handleFatalFallback(
                    'Channel stream token expired (HTTP 403). Tap Reload or Next Channel.',
                    { allowProxyFallback: true }
                  );
                }
              });
              return;
            }
            if (!isAuth && data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 4) {
              networkRecoveries += 1;
              try {
                hls.startLoad();
                return;
              } catch {
                // fall through
              }
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 4) {
              mediaRecoveries += 1;
              try {
                hls.recoverMediaError();
                return;
              } catch {
                // fall through
              }
            }
            handleFatalFallback(
              isAuth
                ? 'Channel stream token expired (HTTP 403). Tap Reload or Next Channel.'
                : 'This live channel is temporarily unavailable. Try Reload or Next Channel.',
              { allowProxyFallback: data.type === Hls.ErrorTypes.NETWORK_ERROR || isAuth }
            );
          }
        );
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = playbackSrc;
        tryAutoplay();
      } else {
        handleFatalFallback('Live HLS is not supported in this browser.');
      }
    }

    void attachStream();

    return () => {
      cancelled = true;
      const pendingDestroy = Promise.allSettled([
        (async () => {
          if (hlsRef.current) {
            try {
              hlsRef.current.destroy();
            } catch {
              // ignore
            }
            hlsRef.current = null;
          }
        })(),
        (async () => {
          if (shakaRef.current) {
            const prevShaka = shakaRef.current;
            shakaRef.current = null;
            try {
              await prevShaka.destroy();
            } catch {
              // ignore
            }
          }
        })(),
      ]).then(() => undefined);
      destroyPromiseRef.current = pendingDestroy;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
    };
  }, [
    channel.clearKeys,
    directSrc,
    hdneaToken,
    isNativeAndroid,
    liveMode,
    mirror.format,
    playbackSrc,
    proxiedSrc,
    reloadNonce,
    handleFatalFallback,
    refreshChannelAuth,
  ]);

  // Stall / infinite buffering watchdog
  useEffect(() => {
    if (!isLoading || errorMsg) return;
    const timer = window.setTimeout(() => {
      if (stallAttemptsRef.current < 1) {
        stallAttemptsRef.current += 1;
        setNotice('Buffering slow — recovering live stream...');
        if (hlsRef.current) {
          try {
            hlsRef.current.startLoad();
            return;
          } catch {
            // fall through
          }
        }
        if (shakaRef.current) {
          try {
            shakaRef.current.retryStreaming?.();
            return;
          } catch {
            // fall through
          }
        }
      }
      handleFatalFallback('Stream buffering timed out. Tap Reload or switch mode.', {
        allowProxyFallback: true,
      });
    }, 16000);
    return () => window.clearTimeout(timer);
  }, [isLoading, errorMsg, liveMode, reloadNonce, handleFatalFallback]);

  const handleStageTap = useCallback(() => {
    if (showChannelList) {
      setShowChannelList(false);
      return;
    }
    setControlsVisible((v) => !v);
  }, [showChannelList]);

  const logoSrc = channel.logo ? proxyImageUrl(channel.logo, 'raw') : null;
  const qualityBadge = formatQualityBadge(videoHeight, channel.name);
  const aspectLabel = aspectMode === 'fit' ? 'FIT' : aspectMode === 'fill' ? 'FILL' : '16:9';
  const videoFitClass =
    aspectMode === 'fit'
      ? 'object-contain'
      : aspectMode === 'fill'
      ? 'object-cover'
      : 'object-fill';

  return (
    <div
      ref={containerRef}
      className={
        forceCssLandscape
          ? 'fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90 w-[100dvh] h-[100vw] z-50 bg-black text-white overflow-hidden select-none'
          : 'fixed inset-0 z-50 bg-black text-white overflow-hidden select-none'
      }
      role="dialog"
      aria-modal="true"
      aria-label={`Live TV: ${channel.name}`}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') setControlsVisible(true);
      }}
    >
      {/* Edge-to-Edge Full-Screen Video Stage (no browser controls bar) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        preload="auto"
        onClick={handleStageTap}
        onPlaying={() => {
          stallAttemptsRef.current = 0;
          setIsLoading(false);
          setIsPlaying(true);
          setNotice(null);
          setErrorMsg(null);
          if (videoRef.current?.videoHeight) {
            setVideoHeight(videoRef.current.videoHeight);
          }
          window.NetflexAndroid?.setPlaybackActive?.(true);
        }}
        onCanPlay={() => {
          setIsLoading(false);
          setNotice(null);
          if (videoRef.current?.videoHeight) {
            setVideoHeight(videoRef.current.videoHeight);
          }
        }}
        onLoadedMetadata={(e) => {
          if (e.currentTarget.videoHeight) {
            setVideoHeight(e.currentTarget.videoHeight);
          }
        }}
        onLoadedData={() => {
          setIsLoading(false);
        }}
        onWaiting={() => {
          setIsLoading(true);
        }}
        onStalled={() => {
          setIsLoading(true);
        }}
        onPause={() => {
          setIsPlaying(false);
          setControlsVisible(true);
          window.NetflexAndroid?.setPlaybackActive?.(false);
        }}
        onVolumeChange={(e) => {
          setIsMuted(e.currentTarget.muted || e.currentTarget.volume === 0);
        }}
        onError={(e) => {
          if (!e.currentTarget.currentSrc) return;
          if (
            !errorMsg &&
            (liveMode === 'native' || liveMode === 'transcode' || mirror.format === 'mp4')
          ) {
            handleFatalFallback(
              'Channel stream failed to start. Try Reload or switch to another channel.'
            );
          }
        }}
        className={`w-full h-full bg-black ${videoFitClass}`}
      />

      {/* Locked Screen Minimal Tap-to-Unlock Pill */}
      {isLocked && controlsVisible && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-6 right-6 z-30"
        >
          <button
            type="button"
            onClick={() => {
              setIsLocked(false);
              setControlsVisible(true);
            }}
            aria-label="Unlock controls"
            className="h-11 px-4 rounded-full bg-black/75 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-xl backdrop-blur-md"
          >
            <Unlock className="w-4 h-4 text-[#EF1923]" />
            <span>Locked · Tap to Unlock</span>
          </button>
        </div>
      )}

      {/* Custom Cinematic Overlay HUD (matches reference player) */}
      {!isLocked && (
        <div
          className={`pointer-events-none absolute inset-0 z-10 flex flex-col justify-between transition-opacity duration-300 ${
            controlsVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {/* Top Gradient Scrim + Channel Info + Action Buttons */}
          <header
            onClick={(e) => e.stopPropagation()}
            className={`px-4 sm:px-6 pt-3 sm:pt-4 pb-10 bg-gradient-to-b from-black/90 via-black/50 to-transparent flex items-center justify-between gap-3 ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back to channels"
                className="w-11 h-11 rounded-full hover:bg-white/12 flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowLeft className="w-5 h-5 text-white" />
              </button>

              {logoSrc ? (
                <div className="w-10 h-10 rounded-xl bg-black/60 border border-white/15 p-1 flex items-center justify-center shrink-0 overflow-hidden">
                  <img
                    src={logoSrc}
                    alt=""
                    className="w-full h-full object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                </div>
              ) : (
                <div className="w-10 h-10 rounded-xl bg-black/60 border border-white/15 flex items-center justify-center shrink-0">
                  <Radio className="w-5 h-5 text-[#EF1923]" />
                </div>
              )}

              <div className="min-w-0">
                <h2 className="font-display text-sm sm:text-lg font-bold text-white leading-tight truncate">
                  {channel.name}
                </h2>
                <div className="mt-0.5 flex items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-[#EF1923] truncate">
                    LIVE <span className="mx-0.5">•</span> {channel.group}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/15 text-[11px] font-semibold text-white/95 leading-none shrink-0 tabular-nums">
                    {qualityBadge}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  void handleReload();
                }}
                aria-label="Reload channel"
                title="Reload Channel"
                className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 border border-white/10 flex items-center justify-center transition-colors"
              >
                <RotateCw className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
              </button>

              <button
                type="button"
                onClick={handleCycleAspect}
                aria-label={`Aspect ratio: ${aspectLabel}`}
                title="Toggle video fit"
                className="h-11 px-3 rounded-full bg-black/45 hover:bg-black/70 border border-white/10 text-[11px] sm:text-xs font-bold tracking-wider uppercase text-white flex items-center justify-center transition-colors"
              >
                {aspectLabel}
              </button>

              {allowCast && (
                <button
                  type="button"
                  onClick={() => setShowCastModal(true)}
                  aria-label="Cast live channel"
                  title="Cast to TV"
                  className={`w-11 h-11 rounded-full border flex items-center justify-center transition-colors ${
                    connectedTvName
                      ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300'
                      : 'bg-black/45 hover:bg-black/70 border-white/10 text-white'
                  }`}
                >
                  <Cast className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsLocked(true);
                  setControlsVisible(true);
                }}
                aria-label="Lock player screen"
                title="Lock Screen"
                className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 border border-white/10 flex items-center justify-center transition-colors"
              >
                <Lock className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
              </button>

              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 border border-white/10 flex items-center justify-center transition-colors"
              >
                {isFullscreen ? (
                  <Minimize className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
                ) : (
                  <Maximize className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
                )}
              </button>
            </div>
          </header>

          {/* Center Transport Controls: Prev | Big Red Play/Pause | Next */}
          {!errorMsg && (
            <div className="pointer-events-none flex items-center justify-center gap-5 sm:gap-7">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleChannelStep(-1);
                }}
                disabled={channels.length <= 1}
                aria-label="Previous channel"
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-black/60 hover:bg-black/80 border border-white/12 flex items-center justify-center transition-all shadow-lg ${
                  controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                } ${
                  channels.length <= 1 ? 'opacity-35 cursor-not-allowed' : 'active:scale-95'
                }`}
              >
                <SkipBack className="w-5 h-5 sm:w-6 sm:h-6 text-white fill-white" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePlayPause();
                }}
                aria-label={isPlaying ? 'Pause stream' : 'Play stream'}
                className={`w-16 h-16 sm:w-[74px] sm:h-[74px] rounded-full bg-black/65 hover:bg-black/85 border border-white/15 flex items-center justify-center transition-all shadow-2xl active:scale-95 ${
                  controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                {isPlaying ? (
                  <Pause className="w-7 h-7 sm:w-8 sm:h-8 text-[#EF1923] fill-[#EF1923]" />
                ) : (
                  <Play className="w-7 h-7 sm:w-8 sm:h-8 ml-0.5 text-[#EF1923] fill-[#EF1923]" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleChannelStep(1);
                }}
                disabled={channels.length <= 1}
                aria-label="Next channel"
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-black/60 hover:bg-black/80 border border-white/12 flex items-center justify-center transition-all shadow-lg ${
                  controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                } ${
                  channels.length <= 1 ? 'opacity-35 cursor-not-allowed' : 'active:scale-95'
                }`}
              >
                <SkipForward className="w-5 h-5 sm:w-6 sm:h-6 text-white fill-white" />
              </button>
            </div>
          )}

          {/* Bottom Gradient Scrim + LIVE BROADCAST + CHANNELS (N) + Mute */}
          <footer
            onClick={(e) => e.stopPropagation()}
            className={`px-4 sm:px-6 pt-10 pb-3.5 sm:pb-4 bg-gradient-to-t from-black/90 via-black/50 to-transparent flex items-center justify-between gap-3 ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#EF1923] animate-pulse shrink-0" />
              <span className="text-[11px] sm:text-xs font-bold tracking-[0.14em] uppercase text-white">
                LIVE BROADCAST
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {channels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowChannelList((v) => !v)}
                  aria-label={`Open channel list (${channels.length} channels)`}
                  className={`h-10 px-4 rounded-xl border text-xs font-bold tracking-wider uppercase tabular-nums transition-colors ${
                    showChannelList
                      ? 'bg-[#EF1923] border-[#EF1923] text-white'
                      : 'bg-black/55 hover:bg-black/75 border-white/15 text-white'
                  }`}
                >
                  CHANNELS ({channels.length})
                </button>
              )}

              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                title={isMuted ? 'Unmute' : 'Mute'}
                className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 border border-white/10 flex items-center justify-center transition-colors"
              >
                {isMuted ? (
                  <VolumeX className="w-5 h-5 text-[#EF1923]" />
                ) : (
                  <Volume2 className="w-5 h-5 text-white" />
                )}
              </button>
            </div>
          </footer>
        </div>
      )}

      {/* Non-blocking buffering status badge */}
      {(isLoading || notice) && !errorMsg && (
        <div className="pointer-events-none absolute top-16 sm:top-20 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-black/80 border border-white/15 text-xs text-zinc-200 inline-flex items-center gap-2">
          {isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EF1923]" />}
          <span>{notice || 'Connecting live stream...'}</span>
        </div>
      )}

      {/* Error Recovery Card */}
      {errorMsg && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-x-4 top-1/2 -translate-y-1/2 max-w-md mx-auto z-30 p-5 rounded-2xl bg-[#14161D]/95 border border-white/15 text-center space-y-4 shadow-2xl"
        >
          <AlertCircle className="w-8 h-8 text-[#EF1923] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">{channel.name}</p>
            <p className="text-xs text-zinc-300">{errorMsg}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                void handleReload();
              }}
              className="h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Reload</span>
            </button>
            {canTranscodeH264 &&
              !hasClearKeys &&
              mirror.format !== 'dash' &&
              liveMode !== 'transcode' && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setLiveMode('transcode');
                  }}
                  className="h-10 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white"
                >
                  Compatibility Mode
                </button>
              )}
            {channels.length > 1 && (
              <button
                type="button"
                onClick={() => handleChannelStep(1)}
                className="h-10 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white"
              >
                Next Channel
              </button>
            )}
          </div>
        </div>
      )}

      {/* Quick Channel Switcher Drawer */}
      {showChannelList && channels.length > 1 && (
        <aside
          onClick={(e) => e.stopPropagation()}
          className="absolute top-0 right-0 bottom-0 w-72 sm:w-80 bg-[#0D0F14]/98 border-l border-white/10 z-40 flex flex-col"
        >
          <div className="h-14 px-4 border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-200 tabular-nums">
              Channels ({channels.length})
            </span>
            <button
              type="button"
              onClick={() => setShowChannelList(false)}
              aria-label="Close channel list"
              className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {channels.map((ch, idx) => {
              const active = idx === channelIndex;
              return (
                <button
                  key={`${ch.id}-${idx}`}
                  type="button"
                  onClick={() => {
                    onSelectChannel(ch, channels);
                    setShowChannelList(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center gap-2.5 transition-colors ${
                    active ? 'bg-[#EF1923] text-white' : 'hover:bg-white/8 text-zinc-200'
                  }`}
                >
                  <span className="text-[11px] font-semibold opacity-70 w-7 shrink-0 tabular-nums">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{ch.name}</div>
                    <div className="text-[10px] opacity-75 truncate">{ch.group}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {showCastModal && (
        <TvBroadcastModal
          title={channel.name}
          streamUrl={proxiedSrc}
          rawStreamUrl={channel.streamUrl}
          lanStreamUrl={lanSrc}
          streamFormat={mirror.format}
          currentTime={0}
          duration={0}
          subtitles={[]}
          activeSubUrl=""
          videoEl={videoRef.current}
          connectedTvName={connectedTvName}
          onCastDeviceChange={setConnectedTvName}
          onPauseLocalVideo={() => videoRef.current?.pause()}
          onSeekLocalVideo={() => {}}
          onSelectSubtitle={() => {}}
          onClose={() => setShowCastModal(false)}
        />
      )}
    </div>
  );
};
