import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Captions,
  Check,
  Download,
  Gauge,
  Globe,
  Loader2,
  Lock,
  LockOpen,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  RotateCcw,
  Server,
  Settings,
  SkipForward,
  SlidersHorizontal,
  Tv,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AudioDubOption,
  StreamMirror,
  StreamRelease,
  SubtitleTrack,
} from '../types';
import {
  fetchAnimeH264Fallback,
  fetchServerCapabilities,
  getCachedServerCapabilities,
  isHevcCodec as detectHevcCodec,
  proxyImageUrl,
  proxyProbeUrl,
  proxyStreamUrl,
  proxySubtitleUrl,
} from '../utils/media';
import { TvBroadcastModal } from './TvBroadcastModal';

interface VideoPlayerModalProps {
  title: string;
  subtitleLabel?: string;
  releases: StreamRelease[];
  initialRelease?: StreamRelease;
  subtitles?: SubtitleTrack[];
  dubs?: AudioDubOption[];
  currentSubjectId?: string;
  initialDurationSec?: number;
  hasNextEpisode?: boolean;
  onNextEpisode?: () => void;
  onClose: () => void;
  onProgress?: (seconds: number, duration: number) => void;
  onQueueDownload?: (release: StreamRelease) => void;
  onSwitchDub?: (dub: AudioDubOption) => Promise<void>;
  allowCast?: boolean;
  inlineMode?: boolean;
  isFullscreenExpanded?: boolean;
  onToggleFullscreenExpanded?: (next: boolean) => void;
  embeddedState?: 'loading' | 'error' | null;
  embeddedMessage?: string;
  onRetryResolve?: () => void;
  posterUrl?: string | null;
  isAnime?: boolean;
  seasonNumber?: number;
  episodeNumber?: number;
}

type FitMode = 'contain' | 'cover' | 'zoom';
type ActiveMenu =
  | 'speed'
  | 'quality'
  | 'servers'
  | 'subtitles'
  | 'audio'
  | 'sound'
  | 'more'
  | null;

function isHevcCodec(codec?: string | null, url?: string | null): boolean {
  return detectHevcCodec(codec, url);
}

function cleanQualityText(raw?: string | null): string {
  const base = (raw || '')
    .replace(/\(?\d+(?:\.\d+)?\s*(?:KB|MB|GB|B)\)?/gi, '')
    .replace(/[·•|-]+\s*$/g, '')
    .trim();
  const resMatch = base.match(/\b(2160|1440|1080|720|480|360)p?\b/i);
  if (resMatch) return `${resMatch[1]}p`;
  if (
    !base ||
    base === '0' ||
    base === '0p' ||
    base.toLowerCase() === 'unknown' ||
    /^s\d+$/i.test(base) ||
    /^episode\s*\d+$/i.test(base)
  ) {
    return 'Auto';
  }
  return base;
}

function browserSupportsHevc(video: HTMLVideoElement): boolean {
  return (
    video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') !== '' ||
    video.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') !== '' ||
    video.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') !== '' ||
    video.canPlayType('video/mp4; codecs="hev1.1.6.L120.90"') !== ''
  );
}

function browserSupportsDashHevc(): boolean {
  if (typeof window === 'undefined' || !('MediaSource' in window)) return false;
  try {
    return (
      MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L120.90"') ||
      MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"') ||
      MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"')
    );
  } catch {
    return false;
  }
}

function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const secs = Math.floor(totalSeconds);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  title,
  subtitleLabel,
  releases,
  initialRelease,
  subtitles = [],
  dubs = [],
  currentSubjectId,
  initialDurationSec = 0,
  hasNextEpisode = false,
  onNextEpisode,
  onClose,
  onProgress,
  onQueueDownload,
  onSwitchDub,
  allowCast = true,
  inlineMode = false,
  isFullscreenExpanded,
  onToggleFullscreenExpanded,
  embeddedState = null,
  embeddedMessage,
  onRetryResolve,
  posterUrl,
  isAnime = false,
  seasonNumber = 0,
  episodeNumber = 0,
}) => {
  const isNativeAndroid =
    typeof window !== 'undefined' && Boolean(window.NetflexAndroid?.isNativeApp?.());

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);

  const triedIndicesRef = useRef<Set<number>>(new Set());
  const animeFallbackTriedRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdSpeedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdSpeedActiveRef = useRef<{ active: boolean; prevSpeed: number }>({
    active: false,
    prevSpeed: 1,
  });
  const preserveSeekRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const gestureRef = useRef<{
    type: 'brightness' | 'volume' | null;
    startY: number;
    startVal: number;
    moved: boolean;
  }>({ type: null, startY: 0, startVal: 1, moved: false });

  const [fallbackStreams, setFallbackStreams] = useState<{
    releases: StreamRelease[];
    subtitles: SubtitleTrack[];
  } | null>(null);
  const effectiveReleases = fallbackStreams?.releases?.length ? fallbackStreams.releases : releases;
  const effectiveSubtitles = fallbackStreams?.subtitles?.length
    ? fallbackStreams.subtitles
    : subtitles;

  const [selectedReleaseIdx, setSelectedReleaseIdx] = useState(() => {
    if (!initialRelease) return 0;
    const found = releases.findIndex((r) => r.id === initialRelease.id);
    return found >= 0 ? found : 0;
  });
  const [reloadNonce, setReloadNonce] = useState(0);
  const [activeSubUrl, setActiveSubUrl] = useState<string>(subtitles[0]?.url || '');
  const [isBuffering, setIsBuffering] = useState(true);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() =>
    initialDurationSec > 0 ? initialDurationSec : 0
  );
  const [bufferedPct, setBufferedPct] = useState(0);
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number | null>(null);

  const hasRevealedOnReadyRef = useRef(false);

  const [showControls, setShowControls] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [lockReveal, setLockReveal] = useState(false);
  const [activeMenu, setActiveMenu] = useState<ActiveMenu>(null);
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [connectedTvName, setConnectedTvName] = useState<string | null>(null);

  useEffect(() => {
    const syncSnapshot = (raw?: string | null) => {
      if (!raw) return;
      try {
        const snap = JSON.parse(raw) as { connected?: boolean; deviceName?: string | null };
        if (snap.connected && snap.deviceName) {
          setConnectedTvName(snap.deviceName);
          if (videoRef.current && !videoRef.current.paused) {
            videoRef.current.pause();
          }
        } else if (snap.connected === false) {
          setConnectedTvName((prev) => (prev ? null : prev));
        }
      } catch {
        // Ignore malformed bridge events
      }
    };

    try {
      const initial = window.NetflexCast?.getStateJson?.();
      if (initial) syncSnapshot(initial);
    } catch {
      // Ignore bridge read failures
    }

    const onCastEvent = (ev: Event) => {
      const ce = ev as CustomEvent<unknown>;
      if (typeof ce.detail === 'string') {
        syncSnapshot(ce.detail);
      } else if (ce.detail && typeof ce.detail === 'object') {
        const snap = ce.detail as { connected?: boolean; deviceName?: string | null };
        if (snap.connected && snap.deviceName) {
          setConnectedTvName(snap.deviceName);
          if (videoRef.current && !videoRef.current.paused) {
            videoRef.current.pause();
          }
        } else if (snap.connected === false) {
          setConnectedTvName(null);
        }
      }
    };
    window.addEventListener('netflex:cast-state', onCastEvent);
    return () => window.removeEventListener('netflex:cast-state', onCastEvent);
  }, []);

  const [brightness, setBrightness] = useState(0.9);
  const [volume, setVolume] = useState(1); // 0 -> 3.0 (100% normal, 200%-300% MegaBoost)
  const [speed, setSpeed] = useState(1);
  const [isHold2x, setIsHold2x] = useState(false);
  const [fitMode, setFitMode] = useState<FitMode>('contain');
  const [isFullscreen, setIsFullscreen] = useState(() =>
    inlineMode ? Boolean(isFullscreenExpanded) : true
  );
  const [isViewportPortrait, setIsViewportPortrait] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [hudText, setHudText] = useState<string | null>(null);
  const [switchingDub, setSwitchingDub] = useState(false);
  const [seekRipple, setSeekRipple] = useState<'left' | 'right' | null>(null);

  const [switchNotice, setSwitchNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPipMode, setIsPipMode] = useState(false);
  const [lanHostOrigin, setLanHostOrigin] = useState<string>('');
  const [capsReady, setCapsReady] = useState(() => getCachedServerCapabilities() !== null);
  const [canTranscodeH264, setCanTranscodeH264] = useState(
    () => getCachedServerCapabilities()?.transcodeH264 ?? false
  );
  const [forceTranscodeKey, setForceTranscodeKey] = useState<string | null>(null);
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [probedDuration, setProbedDuration] = useState(0);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hlsRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dashPlayerRef = useRef<any>(null);
  const [hlsLevels, setHlsLevels] = useState<Array<{ idx: number; height: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<
    Array<{ id: number; name: string; lang?: string }>
  >([]);
  const [selectedHlsAudio, setSelectedHlsAudio] = useState<number>(0);
  const [dashLevels, setDashLevels] = useState<Array<{ idx: number; height: number; label: string }>>(
    []
  );
  const [selectedDashLevel, setSelectedDashLevel] = useState<number>(-1);
  const audioOnlyCheckRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProgressEmitRef = useRef<number>(0);
  const lastTimeUiRef = useRef<number>(0);
  const audioBoostRef = useRef<{
    video: HTMLVideoElement;
    ctx: AudioContext;
    gain: GainNode;
  } | null>(null);

  const clearWaitingTimer = useCallback(() => {
    if (waitingTimerRef.current) {
      clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    fetchServerCapabilities().then((caps) => {
      if (!alive) return;
      setCanTranscodeH264(caps.transcodeH264);
      setCapsReady(true);
    });
    fetch('/api/tv-cast/lan-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { lanIp?: string; port?: number } | null) => {
        if (!alive || !info?.lanIp) return;
        const p = info.port || (window.location.port ? Number(window.location.port) : 3000);
        setLanHostOrigin(`http://${info.lanIp}:${p}`);
      })
      .catch(() => {});
    return () => {
      alive = false;
      clearWaitingTimer();
    };
  }, [clearWaitingTimer]);

  useEffect(() => {
    if (!inlineMode || isFullscreenExpanded === undefined) return;
    setIsFullscreen(isFullscreenExpanded);
    if (isNativeAndroid) {
      window.NetflexAndroid?.setFullscreenLandscape?.(isFullscreenExpanded);
    }
  }, [inlineMode, isFullscreenExpanded, isNativeAndroid]);

  // Native Android APK integration: keep screen awake, landscape fullscreen (modal or expanded), PiP listener
  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.NetflexAndroid : undefined;
    bridge?.setKeepScreenOn?.(true);
    if (bridge?.isNativeApp?.() && !inlineMode) {
      bridge?.setFullscreenLandscape?.(true);
      setIsFullscreen(true);
    }

    const onPipChange = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      const active = Boolean(detail?.active);
      setIsPipMode(active);
      if (active) {
        setShowControls(false);
        setActiveMenu(null);
      }
    };
    const onFsChange = () => {
      if (!bridge?.isNativeApp?.()) {
        const fsActive = Boolean(document.fullscreenElement);
        setIsFullscreen(fsActive);
        if (inlineMode) {
          onToggleFullscreenExpanded?.(fsActive);
        }
      }
    };
    const onResize = () => {
      setIsViewportPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener('netflex:pip', onPipChange);
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);

    return () => {
      window.removeEventListener('netflex:pip', onPipChange);
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      bridge?.setPlaybackActive?.(false);
      bridge?.setKeepScreenOn?.(false);
      bridge?.setFullscreenLandscape?.(false);
      bridge?.setScreenBrightness?.(-1);
    };
  }, [inlineMode, onToggleFullscreenExpanded]);

  const forceCssLandscape = !isNativeAndroid && isFullscreen && isViewportPortrait;

  useEffect(() => {
    window.NetflexAndroid?.setPlaybackActive?.(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    if (isVideoReady) {
      window.NetflexAndroid?.setScreenBrightness?.(brightness);
    }
  }, [brightness, isVideoReady]);

  useEffect(() => {
    triedIndicesRef.current.clear();
    animeFallbackTriedRef.current = false;
    setFallbackStreams(null);
    setForceTranscodeKey(null);
    setTranscodeStartSec(0);
    setProbedDuration(0);
    if (!initialRelease) {
      setSelectedReleaseIdx(0);
      return;
    }
    const idx = releases.findIndex((r) => r.id === initialRelease.id);
    setSelectedReleaseIdx(idx >= 0 ? idx : 0);
  }, [releases, initialRelease, title, seasonNumber, episodeNumber]);

  useEffect(() => {
    if (effectiveSubtitles.length > 0 && !activeSubUrl) {
      setActiveSubUrl(effectiveSubtitles[0].url);
    }
  }, [effectiveSubtitles, activeSubUrl]);

  const activeRelease = effectiveReleases[selectedReleaseIdx];
  const activeMirror: StreamMirror | null = activeRelease?.mirrors[0] || null;
  const currentMirrorKey = activeMirror ? `${activeRelease?.id || 'vod'}:${activeMirror.url}` : '';
  const isLocalAsset = Boolean(
    activeMirror &&
      (activeMirror.url.startsWith('blob:') || activeMirror.url.startsWith('/api/inapp-downloads/'))
  );
  const dashIdMatch = activeRelease?.id?.match(/-(\d+)$/);
  const targetHeight = dashIdMatch
    ? Number(dashIdMatch[1]) || 0
    : activeRelease
    ? parseInt(activeRelease.quality, 10) || 0
    : 0;

  const nativeHevcSupported = useMemo(() => {
    if (videoRef.current) return browserSupportsHevc(videoRef.current);
    if (typeof document !== 'undefined') return browserSupportsHevc(document.createElement('video'));
    return false;
  }, []);
  const dashHevcSupported = browserSupportsDashHevc();
  const needsTranscode = Boolean(
    capsReady &&
      canTranscodeH264 &&
      activeMirror &&
      !isLocalAsset &&
      activeMirror.format !== 'hls' &&
      (forceTranscodeKey === currentMirrorKey ||
        (isHevcCodec(activeRelease?.codec, activeMirror.url) &&
          (activeMirror.format === 'dash' ? !dashHevcSupported : !nativeHevcSupported)))
  );

  const computedSrc = activeMirror
    ? isLocalAsset
      ? activeMirror.url
      : needsTranscode
      ? proxyStreamUrl(activeMirror, {
          transcodeH264: true,
          startSec: transcodeStartSec,
          maxHeight: targetHeight || undefined,
        })
      : proxyStreamUrl(activeMirror)
    : '';

  const lanComputedSrc = computedSrc
    ? computedSrc.startsWith('http')
      ? computedSrc
      : `${lanHostOrigin || window.location.origin}${computedSrc.startsWith('/') ? '' : '/'}${computedSrc}`
    : '';

  const flashHud = useCallback((text: string) => {
    setHudText(text);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setHudText(null), 1500);
  }, []);

  const scheduleAutoHide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (!isPlaying || !isVideoReady || activeMenu !== null || showBroadcastModal || isLocked) {
      return;
    }
    hideTimerRef.current = setTimeout(() => {
      setShowControls(false);
    }, 4000);
  }, [isPlaying, isVideoReady, activeMenu, showBroadcastModal, isLocked]);

  useEffect(() => {
    scheduleAutoHide();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [scheduleAutoHide, showControls]);

  useEffect(() => {
    if (!switchNotice) return;
    const t = setTimeout(() => setSwitchNotice(null), 3500);
    return () => clearTimeout(t);
  }, [switchNotice]);

  const tryFallbackOrShowError = useCallback(
    (fallbackMsg: string) => {
      if (
        canTranscodeH264 &&
        activeMirror &&
        !isLocalAsset &&
        activeMirror.format !== 'hls' &&
        forceTranscodeKey !== currentMirrorKey
      ) {
        setSwitchNotice('Converting stream for compatible playback...');
        setForceTranscodeKey(currentMirrorKey);
        return;
      }

      const isPreviewMirror = (r: StreamRelease) =>
        (r.mirrors[0]?.url || '').toLowerCase().includes('/preview/') ||
        r.quality.toLowerCase().includes('15m preview');

      if (effectiveReleases.length > 1) {
        triedIndicesRef.current.add(selectedReleaseIdx);
        const hasAnyFull = effectiveReleases.some((r) => !isPreviewMirror(r));
        const candidateIdx =
          canTranscodeH264 || (videoRef.current && browserSupportsHevc(videoRef.current))
            ? effectiveReleases.findIndex(
                (r, idx) => !triedIndicesRef.current.has(idx) && (!hasAnyFull || !isPreviewMirror(r))
              )
            : effectiveReleases.findIndex(
                (r, idx) =>
                  !triedIndicesRef.current.has(idx) &&
                  (!hasAnyFull || !isPreviewMirror(r)) &&
                  (r.mirrors[0]?.format === 'mp4' || r.mirrors[0]?.format === 'hls') &&
                  !isHevcCodec(r.codec, r.mirrors[0]?.url)
              );

        const anyUntriedIdx =
          candidateIdx >= 0
            ? candidateIdx
            : effectiveReleases.findIndex(
                (r, idx) => !triedIndicesRef.current.has(idx) && (!hasAnyFull || !isPreviewMirror(r))
              );

        if (anyUntriedIdx >= 0) {
          const next = effectiveReleases[anyUntriedIdx];
          setTranscodeStartSec(0);
          setProbedDuration(0);
          setSwitchNotice(`Switched to ${cleanQualityText(next.quality)}`);
          setSelectedReleaseIdx(anyUntriedIdx);
          return;
        }
      }

      const shouldTryAnimeFallback =
        !animeFallbackTriedRef.current &&
        !isLocalAsset &&
        (isAnime ||
          isHevcCodec(activeRelease?.codec, activeMirror?.url) ||
          subtitleLabel?.toLowerCase().includes('ep') ||
          false);

      if (shouldTryAnimeFallback) {
        animeFallbackTriedRef.current = true;
        setIsBuffering(true);
        setSwitchNotice('Switching to compatible H.264 anime stream...');
        void fetchAnimeH264Fallback(title, seasonNumber || 1, episodeNumber || 1)
          .then((res) => {
            if (res.releases && res.releases.length > 0) {
              triedIndicesRef.current.clear();
              setForceTranscodeKey(null);
              setTranscodeStartSec(0);
              setProbedDuration(0);
              setFallbackStreams(res);
              setSelectedReleaseIdx(0);
              setErrorMsg(null);
            } else {
              setIsBuffering(false);
              setErrorMsg(fallbackMsg);
            }
          })
          .catch(() => {
            setIsBuffering(false);
            setErrorMsg(fallbackMsg);
          });
        return;
      }

      const vid = videoRef.current;
      if (
        activeRelease &&
        isHevcCodec(activeRelease.codec, activeMirror?.url) &&
        vid &&
        !browserSupportsHevc(vid) &&
        !canTranscodeH264
      ) {
        setErrorMsg(
          'This stream uses HEVC (H.265) video which this device decoder did not accept. Try another quality or download inside the app.'
        );
      } else {
        setErrorMsg(fallbackMsg);
      }
      setIsBuffering(false);
    },
    [
      activeMirror,
      activeRelease,
      canTranscodeH264,
      currentMirrorKey,
      effectiveReleases,
      episodeNumber,
      forceTranscodeKey,
      isAnime,
      isLocalAsset,
      seasonNumber,
      selectedReleaseIdx,
      subtitleLabel,
      title,
    ]
  );

  const resumeStorageKey =
    seasonNumber > 0 || episodeNumber > 0
      ? `netflex_resume_${title}_s${seasonNumber}e${episodeNumber}`
      : `netflex_resume_${title}`;

  useEffect(() => {
    if (!needsTranscode || !activeMirror) return;
    let alive = true;
    const delayMs = isVideoReady ? 150 : 1500;
    const timer = setTimeout(() => {
      if (!alive) return;
      fetch(proxyProbeUrl(activeMirror))
        .then(async (r) => (r.ok ? r.json() : null))
        .then((info: { duration?: number } | null) => {
          if (!alive || !info?.duration || info.duration <= 0) return;
          setProbedDuration(info.duration);
          setDuration(info.duration);
          if (transcodeStartSec === 0 && preserveSeekRef.current === null) {
            try {
              const raw = localStorage.getItem(resumeStorageKey);
              const saved = raw ? Math.floor(Number(raw)) : 0;
              if (saved > 10 && info.duration > saved + 15) {
                setTranscodeStartSec(saved);
                setCurrentTime(saved);
              }
            } catch {
              // ignore
            }
          }
        })
        .catch(() => {});
    }, delayMs);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [needsTranscode, activeMirror, resumeStorageKey, isVideoReady, transcodeStartSec]);

  useEffect(() => {
    const dp = dashPlayerRef.current;
    if (!dp || needsTranscode || activeMirror?.format !== 'dash' || !targetHeight) return;
    try {
      const reps = dp.getRepresentationsByType?.('video') || [];
      if (reps.length > 1) {
        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < reps.length; i++) {
          const diff = Math.abs((reps[i]?.height || 0) - targetHeight);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        dp.updateSettings?.({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
        dp.setRepresentationForTypeByIndex?.('video', bestIdx, true);
      }
    } catch {
      // ignore
    }
  }, [targetHeight, activeMirror?.format, needsTranscode]);

  const shouldWaitForCaps = Boolean(
    !capsReady &&
      activeMirror &&
      activeMirror.format !== 'hls' &&
      isHevcCodec(activeRelease?.codec, activeMirror.url)
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeMirror || shouldWaitForCaps) return;

    hasRevealedOnReadyRef.current = false;
    setErrorMsg(null);
    setIsBuffering(true);
    setIsVideoReady(false);
    setShowControls(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setHlsAudioTracks([]);
    setSelectedHlsAudio(0);
    setDashLevels([]);
    setSelectedDashLevel(-1);
    if (probedDuration <= 0) {
      setDuration(initialDurationSec > 0 ? initialDurationSec : 0);
    }
    setCurrentTime(needsTranscode ? transcodeStartSec : 0);
    setBufferedPct(0);
    setIsPlaying(false);
    clearWaitingTimer();
    if (audioOnlyCheckRef.current) {
      clearTimeout(audioOnlyCheckRef.current);
      audioOnlyCheckRef.current = null;
    }

    let cancelled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let hls: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let dashPlayer: any = null;

    async function setupPlayer() {
      if (!video || !activeMirror) return;
      if (needsTranscode) {
        video.src = computedSrc;
        video.play().catch((err) => {
          if (err && (err.name === 'NotAllowedError' || String(err).includes('NotAllowed'))) {
            video.muted = true;
            setVolume(0);
            video.play().catch(() => {});
            setSwitchNotice('Tap volume slider to unmute audio');
          }
        });
        return;
      }

      if (activeMirror.format === 'hls') {
        const { default: Hls } = await import('hls.js');
        if (cancelled) return;
        if (Hls.isSupported()) {
          let networkRecoveries = 0;
          let mediaRecoveries = 0;
          hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            progressive: true,
            startFragPrefetch: true,
            capLevelToPlayerSize: false,
            abrEwmaDefaultEstimate: 3500000,
            abrBandWidthFactor: 0.85,
            abrBandWidthUpFactor: 0.7,
            maxBufferLength: 40,
            maxMaxBufferLength: 90,
            maxBufferHole: 0.4,
            nudgeOffset: 0.1,
            nudgeMaxRetry: 5,
            backBufferLength: 25,
            manifestLoadingTimeOut: 10000,
            levelLoadingTimeOut: 10000,
            fragLoadingTimeOut: 12000,
            fragLoadingMaxRetry: 4,
            manifestLoadingMaxRetry: 3,
            levelLoadingMaxRetry: 3,
            fragLoadingRetryDelay: 350,
            fragLoadingMaxRetryTimeout: 8000,
          });
          hlsRef.current = hls;
          hls.loadSource(computedSrc);
          hls.attachMedia(video);
          const syncHlsTracks = () => {
            if (cancelled || !hls) return;
            const rawLvls = (hls.levels || []) as Array<{ height?: number; name?: string }>;
            const seenH = new Set<string>();
            const parsedLvls = rawLvls
              .map((lv, idx) => ({
                idx,
                height: Number(lv.height || 0),
                label: lv.height
                  ? `${lv.height}p`
                  : lv.name
                  ? cleanQualityText(lv.name)
                  : `Level ${idx + 1}`,
              }))
              .filter((lv) => {
                const k = lv.height > 0 ? String(lv.height) : lv.label;
                if (seenH.has(k)) return false;
                seenH.add(k);
                return true;
              })
              .sort((a, b) => b.height - a.height);
            if (parsedLvls.length > 0) {
              setHlsLevels(parsedLvls);
              setSelectedHlsLevel(typeof hls.currentLevel === 'number' ? hls.currentLevel : -1);
            }
            if (Array.isArray(hls.audioTracks) && hls.audioTracks.length > 1) {
              setHlsAudioTracks(
                hls.audioTracks.map(
                  (t: { id?: number; name?: string; lang?: string }, idx: number) => ({
                    id: typeof t.id === 'number' ? t.id : idx,
                    name: t.name || t.lang || `Audio ${idx + 1}`,
                    lang: t.lang,
                  })
                )
              );
              setSelectedHlsAudio(typeof hls.audioTrack === 'number' ? hls.audioTrack : 0);
            }
          };
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            syncHlsTracks();
            video.play().catch((err) => {
              if (err && (err.name === 'NotAllowedError' || String(err).includes('NotAllowed'))) {
                video.muted = true;
                setVolume(0);
                video.play().catch(() => {});
                setSwitchNotice('Tap volume slider to unmute audio');
              }
            });
          });
          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, syncHlsTracks);
          hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => {
            if (!cancelled && hls && typeof hls.audioTrack === 'number') {
              setSelectedHlsAudio(hls.audioTrack);
            }
          });
          hls.on(
            Hls.Events.ERROR,
            (_ev: unknown, data: { fatal?: boolean; type?: string }) => {
              if (!data.fatal || cancelled) return;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 3) {
                networkRecoveries += 1;
                try {
                  hls?.startLoad();
                  return;
                } catch {
                  // fall through
                }
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
                mediaRecoveries += 1;
                try {
                  hls?.recoverMediaError();
                  return;
                } catch {
                  // fall through
                }
              }
              tryFallbackOrShowError(
                'This stream could not be loaded. Try another quality or retry.'
              );
            }
          );
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = computedSrc;
          video.play().catch(() => {});
        } else {
          setErrorMsg('HLS playback is not supported in this browser.');
          setIsBuffering(false);
        }
      } else if (activeMirror.format === 'dash') {
        try {
          const dashjs = await import('dashjs');
          if (cancelled) return;
          dashPlayer = dashjs.MediaPlayer().create();
          dashPlayerRef.current = dashPlayer;
          dashPlayer.updateSettings({
            streaming: {
              buffer: {
                bufferTimeDefault: 18,
                bufferTimeAtTopQuality: 28,
                fastSwitchEnabled: true,
              },
              abr: {
                initialBitrate: { video: 900 },
                ...(targetHeight > 0 ? { autoSwitchBitrate: { video: false } } : {}),
              },
            },
          });
          dashPlayer.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
            if (cancelled) return;
            try {
              const reps = (dashPlayer.getRepresentationsByType('video') || []) as Array<{
                height?: number;
              }>;
              const seenRep = new Set<number>();
              const parsedDash = reps
                .map((rep, idx) => ({
                  idx,
                  height: Number(rep?.height || 0),
                  label: rep?.height ? `${rep.height}p` : `Track ${idx + 1}`,
                }))
                .filter((l) => {
                  if (l.height > 0 && seenRep.has(l.height)) return false;
                  if (l.height > 0) seenRep.add(l.height);
                  return true;
                })
                .sort((a, b) => b.height - a.height);
              setDashLevels(parsedDash);

              if (targetHeight > 0 && reps.length > 0) {
                let bestIdx = 0;
                let bestDiff = Infinity;
                for (let i = 0; i < reps.length; i++) {
                  const diff = Math.abs((reps[i]?.height || 0) - targetHeight);
                  if (diff < bestDiff) {
                    bestDiff = diff;
                    bestIdx = i;
                  }
                }
                dashPlayer.setRepresentationForTypeByIndex('video', bestIdx, true);
                setSelectedDashLevel(bestIdx);
              }
            } catch {
              // ignore
            }
          });
          dashPlayer.initialize(video, computedSrc, true);
          dashPlayer.on(dashjs.MediaPlayer.events.ERROR, () => {
            if (!cancelled) {
              tryFallbackOrShowError(
                'DASH stream playback failed. Select MP4 stream quality or retry.'
              );
            }
          });
        } catch {
          if (!cancelled) {
            tryFallbackOrShowError('Failed to initialize DASH player.');
          }
        }
      } else {
        video.src = computedSrc;
        video.play().catch(() => {});
      }
    }

    setupPlayer();

    return () => {
      cancelled = true;
      hlsRef.current = null;
      dashPlayerRef.current = null;
      if (audioOnlyCheckRef.current) {
        clearTimeout(audioOnlyCheckRef.current);
        audioOnlyCheckRef.current = null;
      }
      if (hls) hls.destroy();
      if (dashPlayer) {
        try {
          dashPlayer.destroy?.();
        } catch {
          try {
            dashPlayer.reset?.();
          } catch {
            // ignore
          }
        }
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
    };
  }, [
    shouldWaitForCaps,
    computedSrc,
    activeMirror?.format,
    needsTranscode,
    transcodeStartSec,
    reloadNonce,
    tryFallbackOrShowError,
  ]);

  const formatVolumeHud = useCallback((vol: number) => {
    const pct = Math.round(vol * 100);
    if (pct >= 250) return `Volume ${pct}% · MegaBoost`;
    if (pct > 105) return `Volume ${pct}% · Boost`;
    return `Volume ${pct}%`;
  }, []);

  const applyVolumeToVideo = useCallback((vid: HTMLVideoElement | null, vol: number) => {
    if (!vid) return;
    vid.volume = Math.max(0, Math.min(1, vol));
    vid.muted = vol <= 0.01;

    if (vol > 1.01) {
      try {
        if (!audioBoostRef.current || audioBoostRef.current.video !== vid) {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            if (audioBoostRef.current) {
              audioBoostRef.current.ctx.close().catch(() => {});
              audioBoostRef.current = null;
            }
            const ctx = new AudioCtx();
            const source = ctx.createMediaElementSource(vid);
            const gain = ctx.createGain();
            const compressor = ctx.createDynamicsCompressor();
            compressor.threshold.setValueAtTime(-6, ctx.currentTime);
            compressor.knee.setValueAtTime(14, ctx.currentTime);
            compressor.ratio.setValueAtTime(5, ctx.currentTime);
            compressor.attack.setValueAtTime(0.003, ctx.currentTime);
            compressor.release.setValueAtTime(0.15, ctx.currentTime);
            source.connect(gain);
            gain.connect(compressor);
            compressor.connect(ctx.destination);
            audioBoostRef.current = { video: vid, ctx, gain };
          }
        }
        if (audioBoostRef.current) {
          const { ctx, gain } = audioBoostRef.current;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          gain.gain.setValueAtTime(Math.max(1, Math.min(3, vol)), ctx.currentTime);
        }
      } catch {
        // fallback 100%
      }
    } else if (audioBoostRef.current) {
      try {
        const { ctx, gain } = audioBoostRef.current;
        gain.gain.setValueAtTime(1, ctx.currentTime);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      if (audioBoostRef.current) {
        audioBoostRef.current.ctx.close().catch(() => {});
        audioBoostRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    applyVolumeToVideo(videoRef.current, volume);
  }, [volume, applyVolumeToVideo]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = speed;
  }, [speed]);

  const togglePlay = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid
        .play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {});
    } else {
      vid.pause();
      setIsPlaying(false);
      setShowControls(true);
    }
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  const seekToTime = useCallback(
    (targetSeconds: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const maxDur = probedDuration || duration || (Number.isFinite(vid.duration) ? vid.duration : 0);
      const clamped = Math.max(
        0,
        maxDur > 0 ? Math.min(maxDur - 1, targetSeconds) : Math.max(0, targetSeconds)
      );
      if (needsTranscode) {
        setTranscodeStartSec(Math.floor(clamped));
        setCurrentTime(Math.floor(clamped));
        setIsBuffering(true);
      } else {
        vid.currentTime = clamped;
        setCurrentTime(clamped);
      }
      scheduleAutoHide();
    },
    [duration, needsTranscode, probedDuration, scheduleAutoHide]
  );

  const seekBy = useCallback(
    (delta: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const effectiveCur = needsTranscode ? transcodeStartSec + vid.currentTime : vid.currentTime;
      seekToTime(effectiveCur + delta);
      flashHud(delta > 0 ? `+${delta}s` : `${delta}s`);
    },
    [flashHud, needsTranscode, seekToTime, transcodeStartSec]
  );

  const cycleFitMode = () => {
    setFitMode((prev) => {
      const next: FitMode = prev === 'contain' ? 'cover' : prev === 'cover' ? 'zoom' : 'contain';
      flashHud(next === 'contain' ? 'Fit Screen' : next === 'cover' ? 'Fill Screen' : 'Zoom');
      return next;
    });
    scheduleAutoHide();
  };

  const handleToggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    const next = !isFullscreen;
    onToggleFullscreenExpanded?.(next);
    if (isNativeAndroid) {
      window.NetflexAndroid?.setFullscreenLandscape?.(next);
      setIsFullscreen(next);
      flashHud(next ? 'Landscape Fullscreen' : 'Portrait View');
      scheduleAutoHide();
      return;
    }

    try {
      if (next && !document.fullscreenElement && container?.requestFullscreen) {
        await container.requestFullscreen();
        setIsFullscreen(true);
        flashHud('Fullscreen');
        const ori = (screen as unknown as { orientation?: { lock?: (m: string) => Promise<void> } }).orientation;
        ori?.lock?.('landscape')?.catch?.(() => {});
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
        setIsFullscreen(false);
        const ori = (screen as unknown as { orientation?: { unlock?: () => void } }).orientation;
        ori?.unlock?.();
      } else {
        setIsFullscreen(next);
      }
    } catch {
      setIsFullscreen(next);
    }
    scheduleAutoHide();
  }, [flashHud, isFullscreen, isNativeAndroid, onToggleFullscreenExpanded, scheduleAutoHide]);

  const handleTogglePip = async () => {
    const vid = videoRef.current;
    try {
      if (window.NetflexAndroid?.enterPip?.()) {
        return;
      }
      if (vid && 'requestPictureInPicture' in vid) {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await vid.requestPictureInPicture();
        }
      } else {
        flashHud('PiP requires browser or APK support');
      }
    } catch {
      flashHud('PiP unavailable in this frame');
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showBroadcastModal) setShowBroadcastModal(false);
        else if (activeMenu) setActiveMenu(null);
        else if (inlineMode && isFullscreen) void handleToggleFullscreen();
        else onClose();
      } else if (e.key === ' ' && !isLocked) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' && !isLocked) {
        seekBy(-10);
      } else if (e.key === 'ArrowRight' && !isLocked) {
        seekBy(10);
      } else if ((e.key === 'f' || e.key === 'F') && !isLocked) {
        void handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeMenu, handleToggleFullscreen, inlineMode, isFullscreen, showBroadcastModal, isLocked, onClose, seekBy, togglePlay]);

  const computeTimeFromPointer = (clientX: number, clientY: number): number | null => {
    const bar = seekBarRef.current;
    const totalDur = probedDuration || duration;
    if (!bar || !totalDur) return null;
    const rect = bar.getBoundingClientRect();
    const pct = forceCssLandscape
      ? Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(rect.height, 1)))
      : Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    return pct * totalDur;
  };

  const handleSurfaceTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isVideoReady || isLocked || activeMenu || showBroadcastModal) return;
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const rect = e.currentTarget.getBoundingClientRect();
    const isLeft = forceCssLandscape
      ? touch.clientY < rect.top + rect.height * 0.45
      : touch.clientX < rect.left + rect.width * 0.45;
    const isRight = forceCssLandscape
      ? touch.clientY > rect.top + rect.height * 0.55
      : touch.clientX > rect.left + rect.width * 0.55;
    gestureRef.current = {
      type: isLeft ? 'brightness' : isRight ? 'volume' : null,
      startY: forceCssLandscape ? touch.clientX : touch.clientY,
      startVal: isLeft ? brightness : volume,
      moved: false,
    };

    if (holdSpeedTimerRef.current) clearTimeout(holdSpeedTimerRef.current);
    holdSpeedTimerRef.current = setTimeout(() => {
      if (!gestureRef.current.moved && isPlaying) {
        holdSpeedActiveRef.current = { active: true, prevSpeed: speed };
        setSpeed(2);
        setIsHold2x(true);
      }
    }, 520);
  };

  const handleSurfaceTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isVideoReady || isLocked || !gestureRef.current.type || e.touches.length !== 1) return;
    const dy = forceCssLandscape
      ? e.touches[0].clientX - gestureRef.current.startY
      : gestureRef.current.startY - e.touches[0].clientY;
    if (Math.abs(dy) < 12 && !gestureRef.current.moved) return;
    gestureRef.current.moved = true;
    if (holdSpeedTimerRef.current) {
      clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }
    const height = e.currentTarget.clientHeight || window.innerHeight;
    if (gestureRef.current.type === 'brightness') {
      const delta = dy / (height * 0.55);
      const next = Math.max(0.12, Math.min(1, gestureRef.current.startVal + delta));
      setBrightness(next);
      flashHud(`Brightness ${Math.round(next * 100)}%`);
    } else {
      const delta = (dy / (height * 0.55)) * 3;
      const next = Math.max(0, Math.min(3, gestureRef.current.startVal + delta));
      setVolume(next);
      flashHud(formatVolumeHud(next));
    }
  };

  const handleSurfaceTouchEnd = () => {
    if (holdSpeedTimerRef.current) {
      clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }
    if (holdSpeedActiveRef.current.active) {
      setSpeed(holdSpeedActiveRef.current.prevSpeed);
      holdSpeedActiveRef.current.active = false;
      setIsHold2x(false);
    }
  };

  const handleSurfaceTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isVideoReady) return;
    if (gestureRef.current.moved) {
      gestureRef.current.moved = false;
      return;
    }
    if (isLocked) {
      setLockReveal(true);
      setTimeout(() => setLockReveal(false), 2600);
      return;
    }
    if (activeMenu) {
      setActiveMenu(null);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = forceCssLandscape
      ? (e.clientY - rect.top) / Math.max(rect.height, 1)
      : (e.clientX - rect.left) / Math.max(rect.width, 1);
    const side: 'left' | 'right' | 'center' =
      relX < 0.32 ? 'left' : relX > 0.68 ? 'right' : 'center';
    const now = Date.now();

    if (
      side !== 'center' &&
      lastTapRef.current.side === side &&
      now - lastTapRef.current.time < 300
    ) {
      seekBy(side === 'left' ? -10 : 10);
      setSeekRipple(side);
      setTimeout(() => setSeekRipple(null), 500);
      lastTapRef.current = { time: 0, side: 'center' };
      return;
    }

    lastTapRef.current = { time: now, side };
    setShowControls((prev) => !prev);
  };

  const markReadyIfValid = useCallback(
    (vid: HTMLVideoElement) => {
      const hasFrame = vid.videoWidth > 0 && vid.videoHeight > 0;
      const hasValidDuration =
        needsTranscode ||
        probedDuration > 0 ||
        (Number.isFinite(vid.duration) && vid.duration > 0);

      if (hasFrame && hasValidDuration) {
        if (audioOnlyCheckRef.current) {
          clearTimeout(audioOnlyCheckRef.current);
          audioOnlyCheckRef.current = null;
        }
        setIsBuffering(false);
        setIsVideoReady(true);
        if (!hasRevealedOnReadyRef.current) {
          hasRevealedOnReadyRef.current = true;
          setShowControls(true);
        }
      } else if (vid.readyState >= 2 && !hasFrame && !audioOnlyCheckRef.current) {
        audioOnlyCheckRef.current = setTimeout(() => {
          audioOnlyCheckRef.current = null;
          const curVid = videoRef.current;
          if (curVid && curVid.videoWidth === 0 && !errorMsg) {
            tryFallbackOrShowError(
              'Video track could not be decoded on this device. Switching stream...'
            );
          }
        }, 1500);
      }
    },
    [errorMsg, needsTranscode, probedDuration, tryFallbackOrShowError]
  );

  const effectiveDuration = probedDuration > 0 ? probedDuration : duration;
  const displayTime = scrubPreviewSec !== null ? scrubPreviewSec : currentTime;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, (displayTime / effectiveDuration) * 100) : 0;
  const volPct = Math.round(volume * 100);
  const qualityBadgeLabel =
    activeMirror?.format === 'hls' && hlsLevels.length > 1
      ? selectedHlsLevel >= 0
        ? hlsLevels.find((l) => l.idx === selectedHlsLevel)?.label || 'Auto'
        : 'Auto'
      : activeMirror?.format === 'dash' && dashLevels.length > 1
      ? selectedDashLevel >= 0
        ? dashLevels.find((l) => l.idx === selectedDashLevel)?.label || 'Auto'
        : 'Auto'
      : cleanQualityText(activeRelease?.quality);
  const hasAudioChoices =
    (dubs.length > 1 && Boolean(onSwitchDub)) || hlsAudioTracks.length > 1;
  const fitLabel =
    fitMode === 'contain' ? 'Fit' : fitMode === 'cover' ? 'Fill' : 'Zoom';
  const serverBadgeLabel =
    activeMirror?.label ||
    (effectiveReleases.length > 1 ? `All (${effectiveReleases.length})` : 'All');
  const resolvedPosterBg = proxyImageUrl(posterUrl, 'hero');

  return (
    <div
      ref={containerRef}
      className={
        inlineMode && !isFullscreen
          ? 'relative w-full aspect-video bg-black select-none overflow-hidden'
          : forceCssLandscape
          ? 'fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90 w-[100dvh] h-[100vw] z-[70] bg-black select-none overflow-hidden'
          : 'fixed inset-0 z-[70] bg-black select-none overflow-hidden'
      }
      role={inlineMode && !isFullscreen ? undefined : 'dialog'}
      aria-modal={inlineMode && !isFullscreen ? undefined : 'true'}
      aria-label={`Playing ${title}`}
    >
      {/* Video Surface */}
      <div
        onTouchStart={handleSurfaceTouchStart}
        onTouchMove={handleSurfaceTouchMove}
        onTouchEnd={handleSurfaceTouchEnd}
        onClick={handleSurfaceTap}
        className="relative w-full h-full flex items-center justify-center bg-black cursor-pointer"
      >
        <video
          ref={videoRef}
          autoPlay
          preload="auto"
          playsInline
          onLoadStart={() => setIsBuffering(true)}
          onWaiting={() => {
            if (!isVideoReady) {
              setIsBuffering(true);
              return;
            }
            if (!waitingTimerRef.current) {
              waitingTimerRef.current = setTimeout(() => {
                waitingTimerRef.current = null;
                setIsBuffering(true);
              }, 550);
            }
          }}
          onLoadedData={(e) => markReadyIfValid(e.currentTarget)}
          onCanPlay={(e) => {
            clearWaitingTimer();
            const vid = e.currentTarget;
            markReadyIfValid(vid);
            if (vid.paused && !errorMsg) {
              vid.play().catch(() => {});
            }
          }}
          onPlay={() => setIsPlaying(true)}
          onPlaying={(e) => {
            clearWaitingTimer();
            setIsPlaying(true);
            markReadyIfValid(e.currentTarget);
          }}
          onPause={() => {
            clearWaitingTimer();
            setIsPlaying(false);
          }}
          onEnded={() => {
            clearWaitingTimer();
            setIsPlaying(false);
            setShowControls(true);
          }}
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            if (Number.isFinite(vid.duration) && vid.duration > 0) {
              setDuration(vid.duration);
            }
            applyVolumeToVideo(vid, volume);
            vid.playbackRate = speed;

            if (preserveSeekRef.current !== null) {
              const targetSeek = preserveSeekRef.current;
              preserveSeekRef.current = null;
              if (needsTranscode) {
                setTranscodeStartSec(Math.floor(targetSeek));
              } else if (vid.duration > targetSeek + 2) {
                vid.currentTime = targetSeek;
              }
              return;
            }
            if (needsTranscode) return;
            try {
              const raw = localStorage.getItem(resumeStorageKey);
              const saved = raw ? Number(raw) : 0;
              if (saved > 5 && vid.duration > saved + 15) {
                vid.currentTime = saved;
                setCurrentTime(saved);
              }
            } catch {
              // ignore
            }
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => {
            clearWaitingTimer();
            if (isBuffering && isVideoReady) setIsBuffering(false);
            const vid = e.currentTarget;
            const totalCur = needsTranscode ? transcodeStartSec + vid.currentTime : vid.currentTime;
            const totalDur =
              probedDuration > 0
                ? probedDuration
                : Number.isFinite(vid.duration) && vid.duration > 0
                ? vid.duration
                : duration;
            const now = Date.now();
            if (showControls || scrubPreviewSec !== null || now - lastTimeUiRef.current >= 1000) {
              lastTimeUiRef.current = now;
              setCurrentTime(totalCur);
              if (vid.buffered.length > 0 && totalDur > 0) {
                const end =
                  (needsTranscode ? transcodeStartSec : 0) +
                  vid.buffered.end(vid.buffered.length - 1);
                setBufferedPct(Math.min(100, (end / totalDur) * 100));
              }
            }
            if (vid.videoWidth > 0 && !isVideoReady) {
              markReadyIfValid(vid);
            }
            if (now - lastProgressEmitRef.current >= 4000) {
              lastProgressEmitRef.current = now;
              if (totalCur > 5 && totalDur > 30) {
                try {
                  if (totalCur / totalDur > 0.96) {
                    localStorage.removeItem(resumeStorageKey);
                  } else {
                    localStorage.setItem(
                      resumeStorageKey,
                      String(Math.floor(totalCur))
                    );
                  }
                } catch {
                  // ignore
                }
              }
              if (onProgress && totalDur > 0) {
                onProgress(totalCur, totalDur);
              }
            }
          }}
          onError={() => {
            if (!errorMsg) {
              tryFallbackOrShowError(
                'Video playback encountered a codec or network issue. Try switching quality or downloading.'
              );
            }
          }}
          style={{ filter: `brightness(${brightness})` }}
          className={`w-full h-full transition-transform duration-200 ${
            fitMode === 'cover'
              ? 'object-cover'
              : fitMode === 'zoom'
              ? 'object-cover scale-[1.12]'
              : 'object-contain'
          }`}
        >
          {activeSubUrl && (
            <track
              key={activeSubUrl}
              kind="subtitles"
              src={proxySubtitleUrl(activeSubUrl)}
              default
              label="Subtitles"
            />
          )}
        </video>

        {/* Double-tap seek ripples */}
        {seekRipple === 'left' && (
          <div className="pointer-events-none absolute left-10 top-1/2 -translate-y-1/2 px-4 py-2 rounded-full bg-black/75 border border-white/15 text-sm font-semibold text-white">
            -10s
          </div>
        )}
        {seekRipple === 'right' && (
          <div className="pointer-events-none absolute right-10 top-1/2 -translate-y-1/2 px-4 py-2 rounded-full bg-black/75 border border-white/15 text-sm font-semibold text-white">
            +10s
          </div>
        )}

        {/* Hold 2x Speed Indicator */}
        {isHold2x && !isPipMode && (
          <div className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full bg-black/80 border border-white/15 text-xs font-bold text-white shadow-lg">
            2.0x Speed &gt;&gt;
          </div>
        )}

        {/* Pre-Playback Loading Screen / Embedded Stream Resolve State */}
        {(embeddedState || isBuffering || !isVideoReady || switchingDub) &&
          !errorMsg &&
          !isPipMode && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 z-20 bg-black/45">
              {inlineMode && (!isVideoReady || Boolean(embeddedState)) && resolvedPosterBg && (
                <img
                  src={resolvedPosterBg}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-35 -z-10"
                />
              )}
              {(!isVideoReady || Boolean(embeddedState)) && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto absolute top-0 left-0 right-0 flex items-center justify-between gap-3 px-3.5 sm:px-6 pt-3 pb-6 bg-gradient-to-b from-black/85 to-transparent"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={inlineMode && isFullscreen ? () => void handleToggleFullscreen() : onClose}
                      aria-label="Back"
                      className="w-10 h-10 rounded-full bg-black/50 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-display font-semibold text-white truncate">
                        {title}
                      </h2>
                      {subtitleLabel && (
                        <p className="text-[11px] text-zinc-300 truncate">{subtitleLabel}</p>
                      )}
                    </div>
                  </div>
                  {inlineMode && (
                    <button
                      type="button"
                      onClick={() => void handleToggleFullscreen()}
                      aria-label="Toggle Fullscreen"
                      className="w-9 h-9 rounded-full bg-black/50 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors"
                    >
                      {isFullscreen ? (
                        <Minimize className="w-4 h-4" />
                      ) : (
                        <Maximize className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>
              )}

              {embeddedState === 'error' ? (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto flex flex-col items-center gap-2.5 px-5 text-center max-w-xs"
                >
                  <AlertCircle className="w-7 h-7 text-[#EF1923]" />
                  <p className="text-xs text-zinc-200 leading-snug">
                    {embeddedMessage || 'Unable to resolve stream right now.'}
                  </p>
                  {onRetryResolve && (
                    <button
                      type="button"
                      onClick={onRetryResolve}
                      className="h-9 px-4 rounded-full bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {!isVideoReady || switchingDub || embeddedState === 'loading' ? (
                    <div className="relative w-14 h-14 flex items-center justify-center">
                      <span className="absolute inset-0 rounded-full border-2 border-white/15 border-t-[#E50914] animate-spin" />
                      <img
                        src="/netflex-logo.png"
                        alt=""
                        className="w-9 h-9 rounded-lg object-cover"
                      />
                    </div>
                  ) : (
                    <Loader2 className="w-9 h-9 animate-spin text-[#E50914]" />
                  )}
                  <span className="text-xs font-medium text-zinc-200 bg-black/75 px-3.5 py-1 rounded-full">
                    {embeddedState === 'loading'
                      ? embeddedMessage || 'Loading stream...'
                      : switchingDub
                      ? 'Switching audio language...'
                      : !isVideoReady
                      ? 'Loading stream...'
                      : 'Buffering...'}
                  </span>
                </>
              )}
            </div>
          )}
      </div>

      {/* Screen Lock Unlock Bar */}
      {isLocked && lockReveal && !isPipMode && isVideoReady && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsLocked(false);
            setShowControls(true);
            flashHud('Unlocked');
          }}
          className="absolute bottom-8 left-1/2 -translate-x-1/2 z-30 h-11 px-4 rounded-full bg-black/85 border border-white/20 text-xs font-semibold text-white inline-flex items-center gap-2 shadow-xl backdrop-blur-md"
        >
          <LockOpen className="w-4 h-4 text-[#E50914]" />
          <span>Screen Locked · Tap to Unlock</span>
        </button>
      )}

      {/* Full MovieBox + YouTube HUD Overlay */}
      {(isVideoReady || Boolean(errorMsg)) && !isLocked && !isPipMode && (
        <div
          className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
            showControls || hudText || switchNotice || errorMsg ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {/* TOP BAR */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`flex items-center justify-between gap-2 px-3 sm:px-6 pt-3 pb-5 bg-gradient-to-b from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
              showControls ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={inlineMode && isFullscreen ? () => void handleToggleFullscreen() : onClose}
                aria-label="Back"
                className="w-10 h-10 rounded-full hover:bg-white/15 text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs sm:text-base font-display font-semibold text-white truncate max-w-[36vw] sm:max-w-[42vw]">
                    {title}
                  </h2>
                  <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-bold text-white shrink-0">
                    {qualityBadgeLabel}
                  </span>
                </div>
                {subtitleLabel && (
                  <p className="text-[11px] text-zinc-300 truncate">{subtitleLabel}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {hasNextEpisode && onNextEpisode && (
                <button
                  type="button"
                  onClick={() => {
                    onNextEpisode();
                    flashHud('Loading Next Episode...');
                  }}
                  className="h-8 px-2.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] font-semibold text-white inline-flex items-center gap-1 transition-colors"
                  title="Next Episode"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Next</span>
                </button>
              )}

              {activeMirror &&
                activeMirror.format === 'mp4' &&
                !isLocalAsset &&
                onQueueDownload &&
                activeRelease && (
                  <button
                    type="button"
                    onClick={() => {
                      onQueueDownload(activeRelease);
                      flashHud('Downloading inside App');
                      scheduleAutoHide();
                    }}
                    aria-label="Download in App"
                    title="Save inside Netflex app"
                    className="w-9 h-9 rounded-full hover:bg-white/15 text-white flex items-center justify-center transition-colors"
                  >
                    <Download className="w-4 h-4 sm:w-5 sm:h-5" />
                  </button>
                )}

              {allowCast && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveMenu(null);
                    setShowBroadcastModal(true);
                  }}
                  aria-label="Cast to TV"
                  title="Cast to TV"
                  className={`relative h-9 px-2.5 sm:px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
                    connectedTvName
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  <Tv className="w-4 h-4" />
                  <span className="hidden sm:inline max-w-[110px] truncate">
                    {connectedTvName || 'Cast'}
                  </span>
                  {connectedTvName && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveMenu((m) => (m === 'subtitles' ? null : 'subtitles'))}
                aria-label="Subtitles"
                title="Subtitles (CC)"
                className={`w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors ${
                  activeSubUrl || activeMenu === 'subtitles' ? 'text-[#E50914]' : 'text-white'
                }`}
              >
                <Captions className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              <button
                type="button"
                onClick={handleTogglePip}
                aria-label="Picture in Picture"
                title="Picture-in-Picture"
                className="w-9 h-9 rounded-full hover:bg-white/15 text-white flex items-center justify-center transition-colors"
              >
                <PictureInPicture2 className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              <button
                type="button"
                onClick={() => setActiveMenu((m) => (m === 'more' ? null : 'more'))}
                aria-label="All player settings"
                title="All Player Options"
                className={`w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors ${
                  activeMenu === 'more' ? 'text-[#E50914]' : 'text-white'
                }`}
              >
                <Settings className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>

          {/* Center Dynamic HUD / Switch Notice */}
          {(hudText || switchNotice) && (
            <div className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1 rounded-full bg-black/80 border border-white/15 text-xs font-semibold text-white backdrop-blur-sm tabular-nums shadow-lg">
              {hudText || switchNotice}
            </div>
          )}

          {/* CENTER PLAYBACK TRANSPORT CONTROLS (Brightness & Volume controlled via touch swipe) */}
          <div
            className={`relative flex-1 min-h-0 flex items-center justify-center px-3 sm:px-7 transition-opacity duration-200 ${
              showControls ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {/* Center -10s | Play/Pause | +10s */}
            <div className="flex items-center justify-center gap-5 sm:gap-12">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(-10);
                }}
                aria-label="Rewind 10 seconds"
                className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/45 hover:bg-black/70 text-white flex items-center justify-center active:scale-90 transition-all ${
                  showControls ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-8 sm:h-8" fill="none">
                  <path
                    d="M18 7a11 11 0 1 1-9.8 6"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <path
                    d="M13 4.5L9 7.5l3.5 3"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <text
                    x="18"
                    y="22.5"
                    textAnchor="middle"
                    fill="currentColor"
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="system-ui, sans-serif"
                  >
                    10
                  </text>
                </svg>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className={`relative w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/55 hover:bg-black/75 flex items-center justify-center active:scale-95 transition-all ${
                  showControls ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <svg viewBox="0 0 64 64" className="absolute inset-0 w-full h-full -rotate-45">
                  <circle
                    cx="32"
                    cy="32"
                    r="28"
                    fill="none"
                    stroke="#E50914"
                    strokeWidth="3.5"
                    strokeDasharray="140 176"
                    strokeLinecap="round"
                  />
                </svg>
                {isPlaying ? (
                  <Pause className="w-7 h-7 sm:w-8 sm:h-8 text-white fill-white" />
                ) : (
                  <Play className="w-7 h-7 sm:w-8 sm:h-8 text-white fill-white ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(10);
                }}
                aria-label="Forward 10 seconds"
                className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/45 hover:bg-black/70 text-white flex items-center justify-center active:scale-90 transition-all ${
                  showControls ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-8 sm:h-8" fill="none">
                  <path
                    d="M18 7a11 11 0 1 0 9.8 6"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <path
                    d="M23 4.5L27 7.5l-3.5 3"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <text
                    x="18"
                    y="22.5"
                    textAnchor="middle"
                    fill="currentColor"
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="system-ui, sans-serif"
                  >
                    10
                  </text>
                </svg>
              </button>
            </div>
          </div>

          {/* BOTTOM SCRUB BAR & TRANSPORT CONTROLS */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`px-3 sm:px-6 pb-3 sm:pb-5 pt-6 bg-gradient-to-t from-black/95 via-black/65 to-transparent space-y-2 transition-opacity duration-200 ${
              showControls ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            {/* Interactive Progress / Seek Bar */}
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-medium text-zinc-200 tabular-nums shrink-0 w-11 text-right">
                {formatTime(displayTime)}
              </span>

              <div
                ref={seekBarRef}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const sec = computeTimeFromPointer(e.clientX, e.clientY);
                  if (sec !== null) setScrubPreviewSec(sec);
                }}
                onPointerMove={(e) => {
                  if (e.buttons !== 1) return;
                  const sec = computeTimeFromPointer(e.clientX, e.clientY);
                  if (sec !== null) setScrubPreviewSec(sec);
                }}
                onPointerUp={(e) => {
                  const sec = computeTimeFromPointer(e.clientX, e.clientY);
                  setScrubPreviewSec(null);
                  if (sec !== null) seekToTime(sec);
                }}
                className="relative flex-1 h-7 flex items-center cursor-pointer touch-none group"
              >
                <div className="relative w-full h-1.5 group-hover:h-2 rounded-full bg-white/25 overflow-hidden transition-all">
                  <div
                    style={{ width: `${bufferedPct}%` }}
                    className="absolute inset-y-0 left-0 bg-white/35"
                  />
                  <div
                    style={{ width: `${progressPct}%` }}
                    className="absolute inset-y-0 left-0 bg-[#E50914]"
                  />
                </div>
                <span
                  style={{ left: `calc(${progressPct}% - 7px)` }}
                  className="w-3.5 h-3.5 rounded-full bg-[#E50914] ring-2 ring-white shadow absolute pointer-events-none"
                />
              </div>

              <span className="text-[11px] font-medium text-zinc-400 tabular-nums shrink-0 w-11">
                {effectiveDuration > 0 ? formatTime(effectiveDuration) : '--:--'}
              </span>
            </div>

            {/* Unified Full-Screen Cinema Action Pills Row */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => {
                    setIsLocked(true);
                    setShowControls(false);
                    setLockReveal(true);
                    setTimeout(() => setLockReveal(false), 1800);
                  }}
                  aria-label="Lock screen"
                  className="h-8 px-2.5 rounded-full hover:bg-white/15 text-zinc-200 inline-flex items-center gap-1 transition-colors shrink-0"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Lock</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveMenu((m) => (m === 'speed' ? null : 'speed'))}
                  className="h-8 px-2.5 rounded-full hover:bg-white/15 text-zinc-200 inline-flex items-center gap-1 transition-colors tabular-nums shrink-0"
                >
                  <Gauge className="w-3.5 h-3.5" />
                  <span>{speed}x</span>
                </button>

                <button
                  type="button"
                  onClick={cycleFitMode}
                  className="h-8 px-2.5 rounded-full hover:bg-white/15 text-zinc-200 inline-flex items-center gap-1 transition-colors shrink-0"
                >
                  <RectangleHorizontal className="w-3.5 h-3.5" />
                  <span>{fitLabel}</span>
                </button>

                {effectiveReleases.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setActiveMenu((m) => (m === 'servers' ? null : 'servers'))}
                    className="h-8 px-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white font-semibold inline-flex items-center gap-1 transition-colors shrink-0"
                  >
                    <Server className="w-3.5 h-3.5" />
                    <span className="max-w-[78px] truncate">{serverBadgeLabel}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {(effectiveReleases.length > 0 || hlsLevels.length > 0 || dashLevels.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setActiveMenu((m) => (m === 'quality' ? null : 'quality'))}
                    className="h-8 px-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white font-semibold inline-flex items-center gap-1 transition-colors"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{qualityBadgeLabel}</span>
                  </button>
                )}

                {hasAudioChoices && (
                  <button
                    type="button"
                    onClick={() => setActiveMenu((m) => (m === 'audio' ? null : 'audio'))}
                    className="h-8 px-2.5 rounded-full hover:bg-white/15 text-[#EF1923] font-semibold inline-flex items-center gap-1 transition-colors"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Audio</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleToggleFullscreen()}
                  aria-label="Toggle Fullscreen"
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full hover:bg-white/15 text-white flex items-center justify-center transition-colors"
                >
                  {isFullscreen ? (
                    <Minimize className="w-4 h-4" />
                  ) : (
                    <Maximize className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* POPOVER SETTINGS DRAWERS */}
          {activeMenu && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`pointer-events-auto absolute right-3 sm:right-6 z-30 w-64 sm:w-72 overflow-y-auto rounded-2xl bg-[#14161D]/95 border border-white/15 p-3 shadow-2xl backdrop-blur-md space-y-1.5 ${
                inlineMode && !isFullscreen
                  ? 'bottom-16 max-h-[calc(100%-4rem)]'
                  : 'bottom-20 max-h-[65vh]'
              }`}
            >
              <div className="flex items-center justify-between px-2 py-1 border-b border-white/10 mb-1">
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                  {activeMenu === 'quality'
                    ? 'Video Quality'
                    : activeMenu === 'servers'
                    ? 'Servers / Sources'
                    : activeMenu === 'subtitles'
                    ? 'Subtitles (CC)'
                    : activeMenu === 'audio'
                    ? 'Audio Track / Dub'
                    : activeMenu === 'speed'
                    ? 'Playback Speed'
                    : activeMenu === 'sound'
                    ? 'Sound MegaBoost'
                    : 'Player Options'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveMenu(null)}
                  className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {activeMenu === 'servers' &&
                effectiveReleases.map((rel, idx) => {
                  const selected = idx === selectedReleaseIdx;
                  const mir = rel.mirrors[0];
                  const qLabel = cleanQualityText(rel.quality);
                  return (
                    <button
                      key={`srv-${rel.id}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          preserveSeekRef.current = needsTranscode
                            ? transcodeStartSec + videoRef.current.currentTime
                            : videoRef.current.currentTime;
                        }
                        setSelectedReleaseIdx(idx);
                        setActiveMenu(null);
                        flashHud(`${mir?.label || 'Server'} · ${qLabel}`);
                      }}
                      className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                        selected
                          ? 'bg-[#E50914] text-white'
                          : 'text-zinc-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">
                        {mir?.label || `Server ${idx + 1}`} · {qLabel}
                      </span>
                      {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}

              {activeMenu === 'speed' &&
                [0.5, 0.75, 1, 1.25, 1.5, 2].map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => {
                      setSpeed(sp);
                      flashHud(`${sp}x Speed`);
                      setActiveMenu(null);
                    }}
                    className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between ${
                      speed === sp
                        ? 'bg-[#E50914] text-white'
                        : 'text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    <span>{sp === 1 ? '1.0x (Normal)' : `${sp}x`}</span>
                    {speed === sp && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}

              {activeMenu === 'quality' && (() => {
                if (activeMirror?.format === 'hls' && hlsLevels.length > 1) {
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (hlsRef.current) {
                            hlsRef.current.currentLevel = -1;
                            hlsRef.current.nextLevel = -1;
                            hlsRef.current.loadLevel = -1;
                          }
                          setSelectedHlsLevel(-1);
                          setActiveMenu(null);
                          flashHud('Quality: Auto');
                        }}
                        className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                          selectedHlsLevel === -1
                            ? 'bg-[#E50914] text-white'
                            : 'text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        <span>Auto</span>
                        {selectedHlsLevel === -1 && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                      {hlsLevels.map((lvl) => (
                        <button
                          key={`hls-q-${lvl.idx}`}
                          type="button"
                          onClick={() => {
                            if (hlsRef.current) {
                              hlsRef.current.currentLevel = lvl.idx;
                              hlsRef.current.nextLevel = lvl.idx;
                              hlsRef.current.loadLevel = lvl.idx;
                            }
                            setSelectedHlsLevel(lvl.idx);
                            setActiveMenu(null);
                            flashHud(lvl.label);
                          }}
                          className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                            selectedHlsLevel === lvl.idx
                              ? 'bg-[#E50914] text-white'
                              : 'text-zinc-200 hover:bg-white/10'
                          }`}
                        >
                          <span>{lvl.label}</span>
                          {selectedHlsLevel === lvl.idx && (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          )}
                        </button>
                      ))}
                    </>
                  );
                }

                if (activeMirror?.format === 'dash' && dashLevels.length > 1) {
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            dashPlayerRef.current?.updateSettings?.({
                              streaming: { abr: { autoSwitchBitrate: { video: true } } },
                            });
                          } catch {
                            // ignore
                          }
                          setSelectedDashLevel(-1);
                          setActiveMenu(null);
                          flashHud('Quality: Auto');
                        }}
                        className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                          selectedDashLevel === -1
                            ? 'bg-[#E50914] text-white'
                            : 'text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        <span>Auto</span>
                        {selectedDashLevel === -1 && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                      {dashLevels.map((lvl) => (
                        <button
                          key={`dash-q-${lvl.idx}`}
                          type="button"
                          onClick={() => {
                            try {
                              dashPlayerRef.current?.updateSettings?.({
                                streaming: { abr: { autoSwitchBitrate: { video: false } } },
                              });
                              dashPlayerRef.current?.setRepresentationForTypeByIndex?.(
                                'video',
                                lvl.idx,
                                true
                              );
                            } catch {
                              // ignore
                            }
                            setSelectedDashLevel(lvl.idx);
                            setActiveMenu(null);
                            flashHud(lvl.label);
                          }}
                          className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                            selectedDashLevel === lvl.idx
                              ? 'bg-[#E50914] text-white'
                              : 'text-zinc-200 hover:bg-white/10'
                          }`}
                        >
                          <span>{lvl.label}</span>
                          {selectedDashLevel === lvl.idx && (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          )}
                        </button>
                      ))}
                    </>
                  );
                }

                const seenQ = new Set<string>();
                const dedupedByQuality = effectiveReleases
                  .map((rel, idx) => ({ rel, idx, label: cleanQualityText(rel.quality) }))
                  .sort((a, b) => (parseInt(b.label, 10) || 0) - (parseInt(a.label, 10) || 0))
                  .filter((entry) => {
                    const k = entry.label.toLowerCase();
                    if (k === 'auto') return true;
                    if (seenQ.has(k) && entry.idx !== selectedReleaseIdx) return false;
                    seenQ.add(k);
                    return true;
                  });

                return dedupedByQuality.map(({ rel, idx, label }) => {
                  const selected = idx === selectedReleaseIdx;
                  return (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          preserveSeekRef.current = needsTranscode
                            ? transcodeStartSec + videoRef.current.currentTime
                            : videoRef.current.currentTime;
                        }
                        setSelectedReleaseIdx(idx);
                        setActiveMenu(null);
                        flashHud(label);
                      }}
                      className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                        selected
                          ? 'bg-[#E50914] text-white'
                          : 'text-zinc-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">{label}</span>
                      {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                });
              })()}

              {activeMenu === 'subtitles' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSubUrl('');
                      setActiveMenu(null);
                      flashHud('Subtitles Off');
                    }}
                    className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between ${
                      !activeSubUrl
                        ? 'bg-[#E50914] text-white'
                        : 'text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    <span>Off</span>
                    {!activeSubUrl && <Check className="w-3.5 h-3.5" />}
                  </button>
                  {effectiveSubtitles.map((sub, idx) => {
                    const selected = activeSubUrl === sub.url;
                    return (
                      <button
                        key={`${sub.url}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveSubUrl(sub.url);
                          setActiveMenu(null);
                          flashHud(`CC: ${sub.name}`);
                        }}
                        className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-[#E50914] text-white'
                            : 'text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{sub.name}</span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                  {effectiveSubtitles.length === 0 && (
                    <p className="px-3 py-2 text-[11px] text-zinc-400">
                      No external subtitle tracks available for this source.
                    </p>
                  )}
                </>
              )}

              {activeMenu === 'audio' && (
                <>
                  {hlsAudioTracks.map((trk) => {
                    const selected = selectedHlsAudio === trk.id;
                    return (
                      <button
                        key={`hls-aud-${trk.id}`}
                        type="button"
                        onClick={() => {
                          if (hlsRef.current) hlsRef.current.audioTrack = trk.id;
                          setSelectedHlsAudio(trk.id);
                          setActiveMenu(null);
                          flashHud(`Audio: ${trk.name}`);
                        }}
                        className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-[#E50914] text-white'
                            : 'text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{trk.name}</span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                  {dubs.map((d) => {
                    const selected = currentSubjectId === d.subjectId;
                    return (
                      <button
                        key={d.subjectId}
                        type="button"
                        disabled={switchingDub}
                        onClick={async () => {
                          if (!onSwitchDub || selected) return;
                          setActiveMenu(null);
                          setSwitchingDub(true);
                          try {
                            await onSwitchDub(d);
                          } finally {
                            setSwitchingDub(false);
                          }
                        }}
                        className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-[#E50914] text-white'
                            : 'text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{d.language || d.label}</span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}

              {activeMenu === 'sound' && (
                <div className="p-2 space-y-2">
                  <div className="flex justify-between text-xs text-zinc-300">
                    <span>Boost Level</span>
                    <span className="font-bold text-white">{volPct}%</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[1, 2, 3].map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          setVolume(lvl);
                          flashHud(formatVolumeHud(lvl));
                        }}
                        className={`h-8 rounded-lg text-xs font-semibold ${
                          Math.abs(volume - lvl) < 0.2
                            ? 'bg-[#E50914] text-white'
                            : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                        }`}
                      >
                        {lvl * 100}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeMenu === 'more' && (
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setActiveMenu('quality')}
                    className="w-full px-3 py-2 rounded-lg text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>Quality ({qualityBadgeLabel})</span>
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('speed')}
                    className="w-full px-3 py-2 rounded-lg text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>Playback Speed ({speed}x)</span>
                    <Gauge className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('sound')}
                    className="w-full px-3 py-2 rounded-lg text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>Volume MegaBoost ({volPct}%)</span>
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                  {hasAudioChoices && (
                    <button
                      type="button"
                      onClick={() => setActiveMenu('audio')}
                      className="w-full px-3 py-2 rounded-lg text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                    >
                      <span>Audio Language</span>
                      <Globe className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMenu(null);
                      setReloadNonce((n) => n + 1);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>Reload Stream</span>
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ERROR CARD */}
          {errorMsg && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute inset-x-4 top-1/2 -translate-y-1/2 max-w-md mx-auto z-30 p-5 rounded-2xl bg-[#14161D]/95 border border-white/15 text-center space-y-4 shadow-2xl"
            >
              <AlertCircle className="w-8 h-8 text-[#E50914] mx-auto" />
              <p className="text-xs text-zinc-300">{errorMsg}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="h-9 px-4 rounded-lg bg-[#E50914] hover:bg-[#c80812] text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-lg bg-white/12 hover:bg-white/20 text-xs font-semibold text-white"
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showBroadcastModal && activeMirror && (
        <TvBroadcastModal
          title={title}
          streamUrl={computedSrc}
          rawStreamUrl={activeMirror.url}
          lanStreamUrl={lanComputedSrc}
          streamFormat={activeMirror.format}
          currentTime={
            videoRef.current
              ? (needsTranscode ? transcodeStartSec : 0) + videoRef.current.currentTime
              : 0
          }
          duration={effectiveDuration}
          subtitles={effectiveSubtitles}
          activeSubUrl={activeSubUrl}
          videoEl={videoRef.current}
          connectedTvName={connectedTvName}
          onCastDeviceChange={setConnectedTvName}
          onPauseLocalVideo={() => videoRef.current?.pause()}
          onSeekLocalVideo={(sec) => seekToTime(sec)}
          onSelectSubtitle={setActiveSubUrl}
          onClose={() => setShowBroadcastModal(false)}
        />
      )}
    </div>
  );
};
