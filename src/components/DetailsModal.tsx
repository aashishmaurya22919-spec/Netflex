import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Loader2, Play, User } from 'lucide-react';
import type {
  AudioDubOption,
  CastMember,
  CatalogItem,
  MediaDetails,
  MediaType,
  ProviderKind,
  StreamMirror,
  StreamRelease,
  SubtitleTrack,
} from '../types';
import {
  fetchAnimeH264Fallback,
  fetchEpisodeThumbsCached,
  fetchMediaDetailsCached,
  fetchMediaStreamsCached,
  isHevcCodec,
  parseDurationToSeconds,
  pickPreferredRelease,
  prefetchEpisodeStreams,
  proxyFrameUrl,
  proxyImageFallbackUrl,
  proxyImageUrl,
  type EpisodeThumbMeta,
} from '../utils/media';
import { VideoPlayerModal } from './VideoPlayerModal';
import { MediaCard } from './MediaCard';

interface DetailsModalProps {
  itemId: string;
  provider: ProviderKind;
  initialTitle?: string;
  initialPoster?: string | null;
  initialMediaType?: MediaType;
  preferredQuality?: '1080p' | '720p' | '480p' | '360p' | 'auto';
  allowCast?: boolean;
  catalogPool?: CatalogItem[];
  onSelectItem?: (item: CatalogItem) => void;
  onClose: () => void;
  onQueueDownload: (payload: {
    title: string;
    posterUrl: string | null;
    release: StreamRelease;
  }) => void;
  onProgress?: (
    details: MediaDetails,
    season: number,
    episode: number,
    progressSeconds: number,
    durationSeconds: number
  ) => void;
}

const CastAvatar: React.FC<{ member: CastMember }> = ({ member }) => {
  const [src, setSrc] = useState<string | null>(() =>
    proxyImageUrl(member.avatarUrl, 'thumb')
  );
  const [step, setStep] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(proxyImageUrl(member.avatarUrl, 'thumb'));
    setStep(0);
    setFailed(false);
  }, [member.avatarUrl]);

  const handleErr = () => {
    if (step === 0) {
      const fb = proxyImageFallbackUrl(member.avatarUrl);
      if (fb && fb !== src) {
        setStep(1);
        setSrc(fb);
        return;
      }
    }
    if (step <= 1 && member.avatarUrl && member.avatarUrl !== src) {
      setStep(2);
      setSrc(member.avatarUrl);
      return;
    }
    setFailed(true);
  };

  return (
    <div className="w-20 sm:w-24 shrink-0 flex flex-col items-center text-center">
      <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full overflow-hidden bg-[#1C1F2B] ring-1 ring-white/10 flex items-center justify-center shrink-0">
        {src && !failed ? (
          <img
            src={src}
            alt={member.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={handleErr}
            className="w-full h-full object-cover"
          />
        ) : (
          <User className="w-7 h-7 text-zinc-400" />
        )}
      </div>
      <div className="mt-2 text-xs font-semibold text-white line-clamp-2 leading-tight">
        {member.name}
      </div>
      {member.character && (
        <div className="mt-0.5 text-[11px] text-zinc-400 truncate w-full">
          {member.character}
        </div>
      )}
    </div>
  );
};

const EpisodeThumbImage: React.FC<{
  epThumbUrl?: string | null;
  frameMirror?: StreamMirror | null;
  episodeNumber: number;
  thumbsSettled?: boolean;
  eager?: boolean;
  fallbackSrc?: string | null;
  alt: string;
}> = ({ epThumbUrl, frameMirror, episodeNumber, thumbsSettled = true, eager = false, fallbackSrc, alt }) => {
  const frameCandidate = useMemo(() => {
    if (epThumbUrl || !thumbsSettled || !frameMirror?.url) return null;
    if (/sssrr\.org|crystaldrift|abyss/i.test(frameMirror.url)) return null;
    const seekSec = 140 + ((Math.max(1, episodeNumber) - 1) % 6) * 85;
    return proxyFrameUrl(frameMirror, seekSec);
  }, [epThumbUrl, thumbsSettled, frameMirror, episodeNumber]);

  const initialPrimary = epThumbUrl
    ? proxyImageUrl(epThumbUrl, 'thumb')
    : frameCandidate || fallbackSrc || null;

  const [src, setSrc] = useState<string | null>(initialPrimary);
  const [step, setStep] = useState(0);

  useEffect(() => {
    setSrc(initialPrimary);
    setStep(0);
  }, [initialPrimary]);

  const handleError = () => {
    if (epThumbUrl && step === 0) {
      const fb = proxyImageFallbackUrl(epThumbUrl);
      if (fb && fb !== src) {
        setStep(1);
        setSrc(fb);
        return;
      }
    }
    if (epThumbUrl && step <= 1 && epThumbUrl !== src) {
      setStep(2);
      setSrc(epThumbUrl);
      return;
    }
    if (fallbackSrc && src !== fallbackSrc) {
      setStep(3);
      setSrc(fallbackSrc);
      return;
    }
    setSrc(null);
  };

  if (!src) {
    return <div className="w-full h-full bg-[#191C26]" />;
  }
  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={handleError}
      className="w-full h-full object-cover"
    />
  );
};

export const DetailsModal: React.FC<DetailsModalProps> = ({
  itemId,
  provider,
  initialTitle,
  initialPoster,
  initialMediaType,
  preferredQuality = 'auto',
  allowCast = true,
  catalogPool = [],
  onSelectItem,
  onClose,
  onQueueDownload,
  onProgress,
}) => {
  const [activeId, setActiveId] = useState(itemId);
  const [details, setDetails] = useState<MediaDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const [selectedSeason, setSelectedSeason] = useState(1);
  const [selectedEpisode, setSelectedEpisode] = useState(1);

  const [releases, setReleases] = useState<StreamRelease[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(true);
  const [streamsError, setStreamsError] = useState<string | null>(null);
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const [episodeThumbsMap, setEpisodeThumbsMap] = useState<Record<number, EpisodeThumbMeta>>({});
  const [thumbsSettled, setThumbsSettled] = useState(false);
  const [episodeMirrorMap, setEpisodeMirrorMap] = useState<Record<string, StreamMirror>>({});

  const resolvedStreamKeyRef = useRef<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveId(itemId);
    setIsPlayerFullscreen(false);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [itemId, provider]);

  useEffect(() => {
    window.__netflexExitWatchFullscreen = () => {
      if (!isPlayerFullscreen) return false;
      setIsPlayerFullscreen(false);
      return true;
    };
    return () => {
      delete window.__netflexExitWatchFullscreen;
    };
  }, [isPlayerFullscreen]);

  useEffect(() => {
    let cancelled = false;
    const isVega = provider.startsWith('vega:');
    const initSe = initialMediaType === 'series' ? 1 : 0;
    const initEp = initialMediaType === 'series' ? 1 : 0;
    const initStreamKey = `${activeId}:${initSe}:${initEp}`;
    resolvedStreamKeyRef.current = null;

    async function load() {
      setLoadingDetails(true);
      setDetailsError(null);
      setReleases([]);
      setSubtitles([]);
      setLoadingStreams(true);
      setStreamsError(null);

      const detailsPromise = fetchMediaDetailsCached(activeId, provider);
      let initialStreamErr: unknown = null;
      const initialStreamsPromise = !isVega
        ? fetchMediaStreamsCached(activeId, provider, initSe, initEp).catch((e) => {
            initialStreamErr = e;
            return null;
          })
        : null;

      try {
        const data = await detailsPromise;
        if (cancelled) return;

        let nextSe = 0;
        let nextEp = 0;
        if (data.mediaType === 'series' && data.seasons.length > 0) {
          nextSe = data.seasons[0].number;
          nextEp = data.seasons[0].episodes[0]?.number || 1;
        } else if (data.mediaType === 'series') {
          nextSe = 1;
          nextEp = 1;
        }
        const resolvedKey = `${data.id}:${nextSe}:${nextEp}`;

        setSelectedSeason(nextSe);
        setSelectedEpisode(nextEp);
        if (initialStreamsPromise && resolvedKey === initStreamKey) {
          resolvedStreamKeyRef.current = resolvedKey;
        }
        setDetails(data);
        setLoadingDetails(false);

        if (initialStreamsPromise && resolvedKey === initStreamKey) {
          let sData = await initialStreamsPromise;
          if (!cancelled) {
            const isAnimeLike =
              provider.includes('anime') ||
              (data.genres || []).some((g) => /anime|animation/i.test(g));
            if (
              isAnimeLike &&
              (!sData ||
                !sData.releases?.length ||
                sData.releases.every((r) => isHevcCodec(r.codec, r.mirrors[0]?.url)))
            ) {
              const fb = await fetchAnimeH264Fallback(
                data.title || initialTitle || '',
                nextSe || 1,
                nextEp || 1
              );
              if (!cancelled && fb.releases.length > 0) {
                sData = {
                  releases: [...(sData?.releases || []), ...fb.releases],
                  subtitles: sData?.subtitles?.length ? sData.subtitles : fb.subtitles,
                };
              }
            }
            if (sData && sData.releases?.length) {
              setReleases(sData.releases);
              setSubtitles(sData.subtitles || []);
              const pref =
                pickPreferredRelease(sData.releases, preferredQuality) || sData.releases[0];
              if (pref?.mirrors[0]) {
                setEpisodeMirrorMap((prev) => ({
                  ...prev,
                  [`${nextSe}-${nextEp}`]: pref.mirrors[0],
                }));
              }
            } else if (initialStreamErr) {
              setStreamsError(
                initialStreamErr instanceof Error
                  ? initialStreamErr.message
                  : 'Failed to resolve streams'
              );
            }
            setLoadingStreams(false);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setDetailsError(
            err instanceof Error ? err.message : 'Failed to load details'
          );
          setLoadingStreams(false);
          setLoadingDetails(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeId, provider, initialMediaType, initialTitle, preferredQuality]);

  useEffect(() => {
    if (!details) return;
    const se = details.mediaType === 'series' ? selectedSeason : 0;
    const ep = details.mediaType === 'series' ? selectedEpisode : 0;
    const currentKey = `${details.id}:${se}:${ep}`;
    if (resolvedStreamKeyRef.current === currentKey) {
      return;
    }

    let cancelled = false;
    async function loadStreams() {
      setLoadingStreams(true);
      setStreamsError(null);
      const isAnimeLike =
        provider.includes('anime') ||
        (details!.genres || []).some((g) => /anime|animation/i.test(g));
      try {
        let data = await fetchMediaStreamsCached(details!.id, provider, se, ep);
        if (
          !cancelled &&
          isAnimeLike &&
          (!data.releases ||
            data.releases.length === 0 ||
            data.releases.every((r) => isHevcCodec(r.codec, r.mirrors[0]?.url)))
        ) {
          const fb = await fetchAnimeH264Fallback(details!.title, se || 1, ep || 1);
          if (!cancelled && fb.releases.length > 0) {
            data = {
              releases: [...(data.releases || []), ...fb.releases],
              subtitles: data.subtitles?.length ? data.subtitles : fb.subtitles,
            };
          }
        }
        if (cancelled) return;
        resolvedStreamKeyRef.current = currentKey;
        setReleases(data.releases || []);
        setSubtitles(data.subtitles || []);
        if (data.releases?.length) {
          const pref = pickPreferredRelease(data.releases, preferredQuality) || data.releases[0];
          if (pref?.mirrors[0]) {
            setEpisodeMirrorMap((prev) => ({
              ...prev,
              [`${se}-${ep}`]: pref.mirrors[0],
            }));
          }
        }
      } catch (err) {
        if (isAnimeLike) {
          const fb = await fetchAnimeH264Fallback(details!.title, se || 1, ep || 1).catch(
            () => null
          );
          if (!cancelled && fb?.releases?.length) {
            resolvedStreamKeyRef.current = currentKey;
            setReleases(fb.releases);
            setSubtitles(fb.subtitles || []);
            setLoadingStreams(false);
            return;
          }
        }
        if (!cancelled) {
          setStreamsError(
            err instanceof Error ? err.message : 'Failed to resolve streams'
          );
          setReleases([]);
        }
      } finally {
        if (!cancelled) setLoadingStreams(false);
      }
    }
    void loadStreams();
    return () => {
      cancelled = true;
    };
  }, [details, provider, selectedSeason, selectedEpisode, preferredQuality]);

  useEffect(() => {
    setEpisodeThumbsMap({});
    setThumbsSettled(false);
    setEpisodeMirrorMap({});
  }, [activeId, provider]);

  useEffect(() => {
    const isLikelySeries =
      details?.mediaType === 'series' || (!details && initialMediaType !== 'movie');
    if (!isLikelySeries) return;
    const seasonToFetch = details ? selectedSeason : 1;
    if (seasonToFetch <= 0) return;
    const titleForThumbs =
      details?.title && details.title !== 'Untitled' ? details.title : initialTitle || '';
    if (!titleForThumbs) return;
    let cancelled = false;
    setThumbsSettled(false);
    void fetchEpisodeThumbsCached(titleForThumbs, seasonToFetch)
      .then((map) => {
        if (!cancelled) {
          setEpisodeThumbsMap(map);
          setThumbsSettled(true);
        }
      })
      .catch(() => {
        if (!cancelled) setThumbsSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [details, initialTitle, initialMediaType, selectedSeason]);

  const handleRetryStreams = useCallback(() => {
    if (!details) return;
    resolvedStreamKeyRef.current = null;
    setLoadingStreams(true);
    setStreamsError(null);
    const se = details.mediaType === 'series' ? selectedSeason : 0;
    const ep = details.mediaType === 'series' ? selectedEpisode : 0;
    const isAnimeLike =
      provider.includes('anime') ||
      (details.genres || []).some((g) => /anime|animation/i.test(g));
    void fetchMediaStreamsCached(details.id, provider, se, ep, true)
      .then(async (data) => {
        if ((!data.releases || data.releases.length === 0) && isAnimeLike) {
          const fb = await fetchAnimeH264Fallback(details.title, se || 1, ep || 1);
          if (fb.releases.length > 0) return fb;
        }
        return data;
      })
      .then((data) => {
        resolvedStreamKeyRef.current = `${details.id}:${se}:${ep}`;
        setReleases(data.releases || []);
        setSubtitles(data.subtitles || []);
      })
      .catch(async (err) => {
        if (isAnimeLike) {
          const fb = await fetchAnimeH264Fallback(details.title, se || 1, ep || 1).catch(
            () => null
          );
          if (fb?.releases?.length) {
            setReleases(fb.releases);
            setSubtitles(fb.subtitles || []);
            return;
          }
        }
        setStreamsError(
          err instanceof Error ? err.message : 'Failed to resolve streams'
        );
      })
      .finally(() => setLoadingStreams(false));
  }, [details, provider, selectedSeason, selectedEpisode]);

  const displayTitle =
    (details?.title && details.title !== 'Untitled'
      ? details.title
      : initialTitle || details?.title) || 'Loading...';

  const backdropSrc = proxyImageUrl(
    details?.backdropUrl || details?.posterUrl || initialPoster,
    'hero'
  );
  const posterSrc = proxyImageUrl(details?.posterUrl || initialPoster, 'thumb');
  const episodeThumbSrc =
    proxyImageUrl(details?.backdropUrl || details?.posterUrl || initialPoster, 'thumb') ||
    posterSrc;

  const currentSeasonObj = details?.seasons.find(
    (s) => s.number === selectedSeason
  );
  const currentEpisodes = currentSeasonObj?.episodes || [];

  const primaryRelease =
    pickPreferredRelease(releases, preferredQuality) || releases[0];

  const nextEpisodeCandidate = useMemo(() => {
    if (!details || details.mediaType !== 'series') return null;
    const seasons = details.seasons || [];
    const curS = seasons.find((s) => s.number === selectedSeason);
    if (curS) {
      const nextInSeason = curS.episodes.find(
        (ep) => ep.number === selectedEpisode + 1
      );
      if (nextInSeason) {
        return { season: selectedSeason, episode: nextInSeason.number };
      }
    }
    const nextSeasonObj = seasons.find((s) => s.number === selectedSeason + 1);
    if (nextSeasonObj && nextSeasonObj.episodes.length > 0) {
      return {
        season: nextSeasonObj.number,
        episode: nextSeasonObj.episodes[0].number,
      };
    }
    return null;
  }, [details, selectedSeason, selectedEpisode]);

  useEffect(() => {
    if (!details || loadingStreams || releases.length === 0 || !nextEpisodeCandidate) return;
    const timer = window.setTimeout(() => {
      prefetchEpisodeStreams(
        details.id,
        provider,
        nextEpisodeCandidate.season,
        nextEpisodeCandidate.episode
      );
    }, 550);
    return () => window.clearTimeout(timer);
  }, [details, provider, loadingStreams, releases.length, nextEpisodeCandidate]);

  const castMembers = useMemo<CastMember[]>(() => {
    if (details?.cast && details.cast.length > 0) {
      return details.cast;
    }
    if (details?.stars) {
      return details.stars
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .slice(0, 12)
        .map((name) => ({ name }));
    }
    return [];
  }, [details]);

  const recommendations = useMemo<CatalogItem[]>(() => {
    const merged: CatalogItem[] = [];
    const seen = new Set<string>();
    const excludeKeys = new Set<string>([
      `${provider}:${activeId}`,
      details ? `${details.provider}:${details.id}` : '',
    ]);

    const addIfUnique = (it: CatalogItem) => {
      if (!it?.id) return;
      const k = `${it.provider}:${it.id}`;
      if (excludeKeys.has(k) || seen.has(k)) return;
      seen.add(k);
      merged.push(it);
    };

    for (const r of details?.related || []) {
      addIfUnique(r);
    }

    const activeGenres = (details?.genres || []).map((g) => g.toLowerCase());
    const scoredPool = catalogPool
      .filter((it) => {
        const k = `${it.provider}:${it.id}`;
        return !excludeKeys.has(k) && !seen.has(k);
      })
      .map((it) => {
        let score = 0;
        if (it.provider === provider) score += 3;
        if (details?.mediaType && it.mediaType === details.mediaType) score += 2;
        const gLower = (it.genre || '').toLowerCase();
        for (const ag of activeGenres) {
          if (ag && gLower.includes(ag)) score += 3;
        }
        return { it, score };
      })
      .sort((a, b) => b.score - a.score);

    for (const entry of scoredPool) {
      addIfUnique(entry.it);
      if (merged.length >= 30) break;
    }

    return merged.slice(0, 30);
  }, [details, provider, activeId, catalogPool]);

  const embeddedState: 'loading' | 'error' | null =
    streamsError || (!loadingStreams && !primaryRelease)
      ? 'error'
      : loadingStreams && releases.length === 0
      ? 'loading'
      : null;

  const embeddedMessage = loadingStreams
    ? 'Loading stream...'
    : streamsError || 'No playable stream returned right now.';

  const seasonCode = `S${String(selectedSeason).padStart(2, '0')}E${String(
    selectedEpisode
  ).padStart(2, '0')}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0A0B0E] text-white flex flex-col overflow-hidden animate-modal-in"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
    >
      {/* Clean Hero Backdrop (opens fullscreen player directly — no inline mini-player) */}
      {!isPlayerFullscreen ? (
        <div className="w-full bg-black border-b border-white/8 shrink-0">
          <div className="max-w-6xl mx-auto w-full relative aspect-video sm:aspect-[21/9] max-h-[42vh] overflow-hidden bg-[#0E1016]">
            {(details?.backdropUrl || details?.posterUrl || initialPoster) && (
              <img
                src={proxyImageUrl(details?.backdropUrl || details?.posterUrl || initialPoster) || ''}
                alt={displayTitle}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-80"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0B0E] via-[#0A0B0E]/35 to-black/60" />

            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="absolute top-3 left-3 sm:top-4 sm:left-4 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md text-white flex items-center justify-center transition-colors z-10"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4">
              <button
                type="button"
                onClick={() => {
                  if (streamsError) {
                    handleRetryStreams();
                  }
                  setIsPlayerFullscreen(true);
                }}
                className="h-12 sm:h-14 px-7 sm:px-9 rounded-full bg-[#E50914] hover:bg-[#D6151E] text-white font-display font-bold text-sm sm:text-base inline-flex items-center gap-2.5 shadow-2xl shadow-[#E50914]/40 transition-transform active:scale-95"
              >
                {loadingStreams && !primaryRelease ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Play className="w-5 h-5 fill-current" />
                )}
                <span>
                  {details?.mediaType === 'series'
                    ? `Play ${seasonCode}`
                    : 'Play Now'}
                </span>
              </button>
              {primaryRelease && (
                <button
                  type="button"
                  onClick={() =>
                    onQueueDownload({
                      title: displayTitle,
                      posterUrl: details?.posterUrl || initialPoster || null,
                      release: primaryRelease,
                    })
                  }
                  className="h-9 px-4 rounded-full bg-black/55 hover:bg-white/20 border border-white/15 backdrop-blur-md text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <VideoPlayerModal
          allowCast={allowCast}
          title={displayTitle}
          subtitleLabel={
            details?.mediaType === 'series'
              ? `${seasonCode} · Season ${selectedSeason}`
              : details?.year || undefined
          }
          posterUrl={details?.backdropUrl || details?.posterUrl || initialPoster}
          isAnime={
            provider.includes('anime') ||
            (details?.genres || []).some((g) => /anime|animation/i.test(g))
          }
          seasonNumber={details?.mediaType === 'series' ? selectedSeason : 0}
          episodeNumber={details?.mediaType === 'series' ? selectedEpisode : 0}
          releases={releases}
          initialRelease={primaryRelease}
          subtitles={subtitles}
          dubs={details?.dubs}
          currentSubjectId={details?.id}
          initialDurationSec={parseDurationToSeconds(details?.duration)}
          hasNextEpisode={Boolean(nextEpisodeCandidate)}
          onNextEpisode={
            nextEpisodeCandidate
              ? () => {
                  setSelectedSeason(nextEpisodeCandidate.season);
                  setSelectedEpisode(nextEpisodeCandidate.episode);
                }
              : undefined
          }
          embeddedState={embeddedState}
          embeddedMessage={embeddedMessage}
          onRetryResolve={handleRetryStreams}
          onClose={() => setIsPlayerFullscreen(false)}
          onQueueDownload={(release) =>
            onQueueDownload({
              title: displayTitle,
              posterUrl: details?.posterUrl || initialPoster || null,
              release,
            })
          }
          onSwitchDub={async (dub: AudioDubOption) => {
            setActiveId(dub.subjectId);
          }}
          onProgress={(progressSeconds, durationSeconds) => {
            if (!details || !onProgress) return;
            onProgress(
              details,
              selectedSeason,
              selectedEpisode,
              progressSeconds,
              durationSeconds
            );
          }}
        />
      )}

      {/* Scrollable Watch Details Below Player */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 pt-4 pb-20 space-y-6">
          {/* Title & Metadata (No Bookmark icon) */}
          <div className="space-y-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white leading-tight">
              {displayTitle}
            </h1>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-zinc-300 tabular-nums">
              {details?.year && <span>{details.year}</span>}
              {details?.imdbRating && details.imdbRating !== '0' && (
                <>
                  {details.year && <span aria-hidden="true" className="text-zinc-500">·</span>}
                  <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                    ★ <span className="text-zinc-200">{details.imdbRating}</span>
                  </span>
                </>
              )}
              {details?.mediaType === 'series' && details.seasons.length > 0 && (
                <>
                  {(details.year || (details.imdbRating && details.imdbRating !== '0')) && (
                    <span aria-hidden="true" className="text-zinc-500">·</span>
                  )}
                  <span>
                    {details.seasons.length} Season{details.seasons.length > 1 ? 's' : ''}
                  </span>
                </>
              )}
              {details?.mediaType === 'movie' && details.duration && (
                <>
                  {(details.year || (details.imdbRating && details.imdbRating !== '0')) && (
                    <span aria-hidden="true" className="text-zinc-500">·</span>
                  )}
                  <span>{details.duration}</span>
                </>
              )}
              {details?.country && (
                <>
                  <span aria-hidden="true" className="text-zinc-500">·</span>
                  <span>{details.country}</span>
                </>
              )}
            </div>

            {details && details.genres.length > 0 && (
              <p className="text-xs text-zinc-400">
                {details.genres.join(' · ')}
              </p>
            )}

            {details?.description && (
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-4xl">
                {details.description}
              </p>
            )}
          </div>

          {loadingDetails && (
            <div className="space-y-5 pt-1" aria-label="Loading details">
              <div className="space-y-2">
                <div className="h-3.5 w-48 rounded bg-white/8 animate-pulse" />
                <div className="h-3.5 w-full max-w-2xl rounded bg-white/6 animate-pulse" />
                <div className="h-3.5 w-2/3 max-w-xl rounded bg-white/6 animate-pulse" />
              </div>
              <div className="flex items-center gap-2.5 overflow-hidden">
                {[0, 1, 2].map((i) => (
                  <div
                    key={`sk-se-${i}`}
                    className="h-10 w-24 rounded-full bg-white/8 animate-pulse shrink-0"
                  />
                ))}
              </div>
              <div className="flex items-start gap-3 overflow-hidden">
                {[0, 1, 2, 3].map((i) => (
                  <div key={`sk-ep-${i}`} className="w-40 sm:w-44 shrink-0 space-y-2">
                    <div className="aspect-video w-full rounded-xl bg-white/8 animate-pulse" />
                    <div className="h-3.5 w-28 rounded bg-white/8 animate-pulse" />
                    <div className="h-3 w-14 rounded bg-white/6 animate-pulse" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {detailsError && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-xs sm:text-sm text-red-300">
              {detailsError}
            </div>
          )}

          {/* Season Tabs + Horizontal Episode Cards */}
          {details && details.mediaType === 'series' && details.seasons.length > 0 && (
            <section className="space-y-4 pt-1">
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
                {details.seasons.map((s) => {
                  const active = s.number === selectedSeason;
                  return (
                    <button
                      key={s.number}
                      type="button"
                      onClick={() => {
                        setSelectedSeason(s.number);
                        setSelectedEpisode(s.episodes[0]?.number || 1);
                      }}
                      className={`min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-[#EF1923] text-white shadow-md shadow-[#EF1923]/25'
                          : 'bg-[#1A1D26] text-zinc-300 hover:bg-[#242836] border border-white/10'
                      }`}
                    >
                      Season {s.number}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm sm:text-base font-display font-bold text-white">
                  <span>
                    {currentEpisodes.length} Episode{currentEpisodes.length !== 1 ? 's' : ''}
                  </span>
                  <span aria-hidden="true" className="text-zinc-500">·</span>
                  <span className="text-[#EF1923] text-xs sm:text-sm font-semibold tabular-nums">
                    {seasonCode} Playing
                  </span>
                </div>

                <div className="flex items-start gap-3 overflow-x-auto no-scrollbar pb-2">
                  {currentEpisodes.map((ep, epIdx) => {
                    const active = ep.number === selectedEpisode;
                    const epCode = `S${String(ep.season).padStart(2, '0')}E${String(
                      ep.number
                    ).padStart(2, '0')}`;
                    const fetchedMeta = episodeThumbsMap[ep.number];
                    const customTitle = fetchedMeta?.title;
                    const epLabel =
                      ep.title &&
                      ep.title.trim().toLowerCase() !== `episode ${ep.number}`
                        ? ep.title
                        : customTitle || `Episode ${ep.number}`;
                    const epThumbUrl = ep.thumbnailUrl || fetchedMeta?.thumbnailUrl || null;
                    const knownMirror =
                      episodeMirrorMap[`${ep.season}-${ep.number}`] ||
                      (active ? primaryRelease?.mirrors[0] : null) ||
                      null;

                    return (
                      <button
                        key={`${ep.season}-${ep.number}`}
                        type="button"
                        onClick={() => {
                          setSelectedEpisode(ep.number);
                          setIsPlayerFullscreen(true);
                        }}
                        className="w-40 sm:w-44 shrink-0 text-left group focus-visible:outline-none"
                      >
                        <div
                          className={`relative aspect-video w-full rounded-xl overflow-hidden bg-[#161922] transition-all ${
                            active
                              ? 'ring-2 ring-[#EF1923]'
                              : 'ring-1 ring-white/10 group-hover:ring-white/30'
                          }`}
                        >
                          <EpisodeThumbImage
                            epThumbUrl={epThumbUrl}
                            frameMirror={knownMirror}
                            episodeNumber={ep.number}
                            thumbsSettled={thumbsSettled}
                            eager={epIdx < 8}
                            fallbackSrc={episodeThumbSrc}
                            alt={epLabel}
                          />
                          <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/85 to-transparent" />
                          <span className="absolute bottom-1.5 left-2 text-[11px] font-bold text-white tabular-nums drop-shadow">
                            {epCode}
                          </span>
                        </div>
                        <div
                          className={`mt-2 text-xs sm:text-sm font-semibold truncate ${
                            active ? 'text-[#EF1923]' : 'text-white'
                          }`}
                        >
                          {epLabel}
                        </div>
                        {details.duration && (
                          <div className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                            {details.duration}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* Cast Section */}
          {castMembers.length > 0 && (
            <section className="space-y-3 pt-1">
              <h2 className="font-display text-base sm:text-lg font-bold text-white">
                Cast
              </h2>
              <div className="flex items-start gap-4 overflow-x-auto no-scrollbar pb-1">
                {castMembers.map((member, idx) => (
                  <CastAvatar
                    key={`${member.id || member.name}-${idx}`}
                    member={member}
                  />
                ))}
              </div>
            </section>
          )}

          {/* You May Also Like Section */}
          {recommendations.length > 0 && (
            <section className="space-y-3.5 pt-1">
              <h2 className="font-display text-base sm:text-lg font-bold text-white">
                You May Also Like
              </h2>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 md:gap-4">
                {recommendations.map((rec, idx) => (
                  <MediaCard
                    key={`rec-${rec.provider}-${rec.id}-${idx}`}
                    item={rec}
                    layout="grid"
                    onSelect={(picked) => {
                      if (onSelectItem) {
                        onSelectItem(picked);
                      } else {
                        setActiveId(picked.id);
                      }
                      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
