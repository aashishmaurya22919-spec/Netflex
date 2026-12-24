import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Tv,
  X,
} from 'lucide-react';
import type { TvChannel } from '../types';
import { getClientPlatform, getRemoteApiBase } from '../lib/remoteControl';
import { TV_COUNTRIES } from '../data/tvCountries';

interface LiveTvViewProps {
  playlists: { name: string; url: string }[];
  onPlayChannel: (
    channel: TvChannel,
    playlistChannels?: TvChannel[],
    playlistUrl?: string
  ) => void;
}

interface CountryRegionOption {
  code: string;
  shortLabel: string;
  name: string;
  flag: string;
  playlistUrl: string;
  isSpecial?: boolean;
}

const GEO_INDIA_PLAYLIST_URL = 'builtin://in-geo-locked';
const COUNTRY_STORAGE_KEY = 'netflex_livetv_region_v2';

const GEO_INDIA_OPTION: CountryRegionOption = {
  code: 'IN (GEO)',
  shortLabel: 'IN (GEO)',
  name: 'India (Geo-Locked Channels)',
  flag: '🇮🇳',
  playlistUrl: GEO_INDIA_PLAYLIST_URL,
  isSpecial: true,
};

const COUNTRY_REGIONS: CountryRegionOption[] = TV_COUNTRIES.map((c) => ({
  code: c.code,
  shortLabel: c.code,
  name: c.name,
  flag: c.flag,
  playlistUrl: c.playlistUrl,
}));

const VALID_COUNTRY_URLS = new Set<string>([
  GEO_INDIA_PLAYLIST_URL,
  ...COUNTRY_REGIONS.map((c) => c.playlistUrl),
]);

function normalizeSavedPlaylistUrl(raw: string | null): string {
  if (!raw) return GEO_INDIA_PLAYLIST_URL;
  if (raw === 'https://iptv-org.github.io/iptv/countries/gb.m3u') {
    return 'https://iptv-org.github.io/iptv/countries/uk.m3u';
  }
  return VALID_COUNTRY_URLS.has(raw) ? raw : GEO_INDIA_PLAYLIST_URL;
}

function extractPrimaryGroups(rawGroup: string): string[] {
  if (!rawGroup) return ['General'];
  const parts = rawGroup
    .split(/[;|,/]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : ['General'];
}

function getChannelMonogram(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 3).toUpperCase() || 'TV';
}

const ChannelLogoTile = React.memo(({ channel }: { channel: TvChannel }) => {
  const [imgStage, setImgStage] = useState<'proxy' | 'raw' | 'fallback'>(
    channel.logo ? 'proxy' : 'fallback'
  );

  useEffect(() => {
    setImgStage(channel.logo ? 'proxy' : 'fallback');
  }, [channel.logo]);

  const imgSrc =
    imgStage === 'proxy' && channel.logo
      ? `/api/proxy/image?url=${encodeURIComponent(channel.logo)}`
      : imgStage === 'raw' && channel.logo
      ? channel.logo
      : null;

  return (
    <div className="relative w-full aspect-square rounded-xl bg-[#0A0C12] border border-white/5 flex items-center justify-center overflow-hidden p-2.5">
      <div className="flex flex-col items-center justify-center gap-1 text-zinc-500 select-none">
        <Tv className="w-6 h-6 text-zinc-600" />
        <span className="text-[11px] font-bold tracking-wider text-zinc-400">
          {getChannelMonogram(channel.name)}
        </span>
      </div>
      {imgSrc && (
        <img
          src={imgSrc}
          alt={channel.name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            setImgStage((prev) => (prev === 'proxy' ? 'raw' : 'fallback'));
          }}
          className="absolute inset-0 w-full h-full object-contain p-2.5 bg-[#0A0C12]"
        />
      )}
    </div>
  );
});

const ChannelCard = React.memo(
  ({
    channel,
    onSelect,
  }: {
    channel: TvChannel;
    onSelect: (ch: TvChannel) => void;
  }) => (
    <button
      type="button"
      onClick={() => onSelect(channel)}
      aria-label={`Watch ${channel.name}`}
      className="group rounded-2xl bg-[#131620] hover:bg-[#1B1F2E] active:scale-[0.97] border border-white/6 p-2 sm:p-2.5 flex flex-col items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF1923]"
    >
      <ChannelLogoTile channel={channel} />
      <span className="text-[11px] sm:text-xs font-medium text-zinc-200 group-hover:text-white truncate w-full text-center px-0.5 leading-tight">
        {channel.name}
      </span>
    </button>
  )
);

export const LiveTvView: React.FC<LiveTvViewProps> = ({
  onPlayChannel,
}) => {
  const allSources = useMemo<CountryRegionOption[]>(
    () => [GEO_INDIA_OPTION, ...COUNTRY_REGIONS],
    []
  );

  const [selectedUrl, setSelectedUrl] = useState<string>(() => {
    try {
      const saved = normalizeSavedPlaylistUrl(localStorage.getItem(COUNTRY_STORAGE_KEY));
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
    return GEO_INDIA_PLAYLIST_URL;
  });

  const activeSource = useMemo(() => {
    return (
      allSources.find((s) => s.playlistUrl === selectedUrl) ||
      GEO_INDIA_OPTION
    );
  }, [allSources, selectedUrl]);

  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [channels, setChannels] = useState<TvChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [activeGroup, setActiveGroup] = useState('All');
  const [reloadTick, setReloadTick] = useState(0);
  const [visibleCount, setVisibleCount] = useState(60);
  const forceRefreshNextRef = useRef(false);
  const activeCountryBtnRef = useRef<HTMLButtonElement | null>(null);
  const loadMoreTvRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!countryPickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCountryPickerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    const raf = requestAnimationFrame(() => {
      activeCountryBtnRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      cancelAnimationFrame(raf);
    };
  }, [countryPickerOpen]);

  const selectRegion = (url: string) => {
    setSelectedUrl(url);
    setCountryPickerOpen(false);
    setCountrySearch('');
    setFilterText('');
    setActiveGroup('All');
    try {
      localStorage.setItem(COUNTRY_STORAGE_KEY, url);
    } catch {
      // ignore storage errors
    }
  };

  const loadChannels = useCallback(
    async (url: string, signal?: { cancelled: boolean }, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const qs = `/api/tv/channels?playlist=${encodeURIComponent(url)}${forceRefresh ? '&refresh=1' : ''}`;
        let list: TvChannel[] = [];
        let ok = false;
        const localRes = await fetch(qs).catch(() => null);
        if (localRes && localRes.ok) {
          const localData = (await localRes.json().catch(() => null)) as { channels?: TvChannel[] } | null;
          list = Array.isArray(localData?.channels) ? localData.channels : [];
          ok = true;
        }
        const needsGeoRescue = url === GEO_INDIA_PLAYLIST_URL && list.length < 800;
        if ((!ok || list.length === 0 || needsGeoRescue) && getClientPlatform() === 'android-apk') {
          const remoteBase = getRemoteApiBase();
          if (remoteBase) {
            const remoteRes = await fetch(`${remoteBase}${qs}`).catch(() => null);
            if (remoteRes && remoteRes.ok) {
              const remoteData = (await remoteRes.json().catch(() => null)) as { channels?: TvChannel[] } | null;
              const remoteList = Array.isArray(remoteData?.channels) ? remoteData.channels : [];
              if (remoteList.length > list.length || !ok) {
                list = remoteList;
                ok = true;
              }
            }
          }
        }
        if (!ok) {
          throw new Error('Unable to fetch IPTV playlist');
        }
        if (signal?.cancelled) return;
        setChannels(list);
        setActiveGroup('All');
      } catch (err) {
        if (signal?.cancelled) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load TV channels'
        );
        setChannels([]);
      } finally {
        if (!signal?.cancelled) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const state = { cancelled: false };
    const force = forceRefreshNextRef.current;
    forceRefreshNextRef.current = false;
    void loadChannels(activeSource.playlistUrl, state, force);
    return () => {
      state.cancelled = true;
    };
  }, [activeSource.playlistUrl, reloadTick, loadChannels]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) {
      for (const grp of extractPrimaryGroups(c.group)) {
        counts.set(grp, (counts.get(grp) || 0) + 1);
      }
    }
    const sorted = Array.from(counts.keys())
      .filter((g) => g.toLowerCase() !== 'all')
      .sort((a, b) => a.localeCompare(b));
    return ['All', ...sorted];
  }, [channels]);

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return channels.filter((c) => {
      const itemGroups = extractPrimaryGroups(c.group);
      const matchesGroup =
        activeGroup === 'All' || itemGroups.includes(activeGroup);
      const matchesQuery =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q);
      return matchesGroup && matchesQuery;
    });
  }, [channels, activeGroup, filterText]);

  useEffect(() => {
    setVisibleCount(60);
  }, [filtered]);

  useEffect(() => {
    const el = loadMoreTvRef.current;
    if (!el || visibleCount >= filtered.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filtered.length, prev + 60));
        }
      },
      { rootMargin: '400px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visibleCount, filtered.length]);

  const handleSelectChannelCard = useCallback(
    (ch: TvChannel) => {
      onPlayChannel(ch, filtered, activeSource.playlistUrl);
    },
    [onPlayChannel, filtered, activeSource.playlistUrl]
  );

  const visibleCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return COUNTRY_REGIONS;
    return COUNTRY_REGIONS.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q)
    );
  }, [countrySearch]);

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-8 pt-4 sm:pt-6 pb-28 md:pb-14 space-y-4 sm:space-y-5">
      {/* Top Header Row: Red accent + Live TV + inline count on left, Country Switcher on right */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className="w-[3px] h-5 sm:h-6 rounded-full bg-[#EF1923] shrink-0"
            />
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight whitespace-nowrap">
              Live TV
            </h1>
          </div>
          <span className="text-xs sm:text-sm text-zinc-400 tabular-nums whitespace-nowrap truncate">
            {loading && channels.length === 0
              ? 'Loading...'
              : `${filtered.length} channels`}
          </span>
        </div>

        {/* Right Corner Country Switcher */}
        <button
          type="button"
          onClick={() => setCountryPickerOpen(true)}
          aria-expanded={countryPickerOpen}
          aria-label="Select Live TV country"
          className="min-h-[44px] px-3 sm:px-3.5 rounded-full bg-[#161923] hover:bg-[#1E2230] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 sm:gap-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF1923]"
        >
          <Globe className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span aria-hidden="true" className="text-sm leading-none">
            {activeSource.flag}
          </span>
          <span className="max-w-[96px] truncate">{activeSource.shortLabel}</span>
          <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
        </button>
      </div>

      {/* Centered 250-Country Select Modal matching reference video */}
      {countryPickerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setCountryPickerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="select-country-title"
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#161822] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Title Header */}
            <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-2">
              <h2
                id="select-country-title"
                className="font-display text-lg font-semibold text-white"
              >
                Select Country
              </h2>
              <button
                type="button"
                onClick={() => {
                  forceRefreshNextRef.current = true;
                  setReloadTick((n) => n + 1);
                  setCountryPickerOpen(false);
                }}
                title="Refresh current channels"
                aria-label="Refresh current channels"
                className="w-9 h-9 rounded-xl hover:bg-white/8 text-zinc-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Country Search Input */}
            <div className="px-4 pb-3 border-b border-white/8">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={countrySearch}
                  onChange={(e) => setCountrySearch(e.target.value)}
                  placeholder="Search country or code (e.g. IN, US, UK)..."
                  aria-label="Search country"
                  className="w-full h-10 pl-8 pr-3 rounded-xl bg-[#0D0F16] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#EF1923]"
                />
              </div>
            </div>

            {/* Full 250-Country Scrollable List (Geo-Locked India pinned at top, then A-Z) */}
            <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-0.5">
              {(!countrySearch.trim() ||
                'india geo locked in'.includes(countrySearch.trim().toLowerCase())) && (() => {
                const selected = activeSource.playlistUrl === GEO_INDIA_PLAYLIST_URL;
                return (
                  <button
                    key="in-geo-top"
                    ref={selected ? activeCountryBtnRef : undefined}
                    type="button"
                    onClick={() => selectRegion(GEO_INDIA_PLAYLIST_URL)}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors ${
                      selected
                        ? 'bg-[#3C1118] text-[#FF4D58]'
                        : 'bg-white/[0.03] hover:bg-white/5 text-zinc-100'
                    }`}
                  >
                    <span className="text-lg leading-none shrink-0" aria-hidden="true">
                      🇮🇳
                    </span>
                    <span className="text-sm font-semibold flex-1 truncate">
                      India (Geo-Locked)
                    </span>
                    <span
                      className={`text-xs font-semibold tabular-nums shrink-0 ${
                        selected ? 'text-[#FF4D58]' : 'text-zinc-400'
                      }`}
                    >
                      IN (GEO)
                    </span>
                    {selected && (
                      <Check className="w-4 h-4 text-[#FF4D58] shrink-0" />
                    )}
                  </button>
                );
              })()}
              {visibleCountries.map((country) => {
                const selected = country.playlistUrl === activeSource.playlistUrl;
                return (
                  <button
                    key={country.code}
                    ref={selected ? activeCountryBtnRef : undefined}
                    type="button"
                    onClick={() => selectRegion(country.playlistUrl)}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors ${
                      selected
                        ? 'bg-[#3C1118] text-[#FF4D58]'
                        : 'hover:bg-white/5 text-zinc-100'
                    }`}
                  >
                    <span className="text-lg leading-none shrink-0" aria-hidden="true">
                      {country.flag}
                    </span>
                    <span className="text-sm font-medium flex-1 truncate">
                      {country.name}
                    </span>
                    <span
                      className={`text-xs font-semibold tabular-nums shrink-0 ${
                        selected ? 'text-[#FF4D58]' : 'text-zinc-400'
                      }`}
                    >
                      {country.code}
                    </span>
                    {selected && (
                      <Check className="w-4 h-4 text-[#FF4D58] shrink-0" />
                    )}
                  </button>
                );
              })}
              {visibleCountries.length === 0 && (
                <div className="py-10 text-center text-xs text-zinc-500">
                  No matching countries found.
                </div>
              )}
            </div>

            {/* Footer with Close action matching reference video */}
            <div className="px-4 py-2.5 border-t border-white/8 flex items-center justify-between gap-2 bg-[#13151E]">
              <span className="text-[11px] text-zinc-500 tabular-nums">
                {visibleCountries.length} of {COUNTRY_REGIONS.length} countries
              </span>
              <button
                type="button"
                onClick={() => setCountryPickerOpen(false)}
                className="min-h-[40px] px-4 rounded-xl text-sm font-semibold text-zinc-200 hover:bg-white/8 hover:text-white transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Width Channel Search Input */}
      <div className="relative">
        <Search className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Search channel..."
          aria-label="Search channel"
          className="w-full h-12 pl-11 pr-10 rounded-2xl bg-[#131620] border border-white/8 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
        />
        {filterText && (
          <button
            type="button"
            onClick={() => setFilterText('')}
            aria-label="Clear channel search"
            className="w-9 h-9 rounded-lg text-zinc-400 hover:text-white flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Horizontal Category Filter Row */}
      {groups.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {groups.map((grp) => {
            const active = activeGroup === grp;
            return (
              <button
                key={grp}
                type="button"
                onClick={() => setActiveGroup(grp)}
                className={`min-h-[44px] px-4 rounded-full text-xs font-semibold shrink-0 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF1923] ${
                  active
                    ? 'bg-[#EF1923] text-white shadow-md shadow-[#EF1923]/25'
                    : 'bg-[#161923] hover:bg-[#1E2230] text-zinc-300 border border-white/8'
                }`}
              >
                {grp}
              </button>
            );
          })}
        </div>
      )}

      {/* Channel Grid */}
      {loading ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
          {Array.from({ length: 12 }).map((_, i) => (
            <div
              key={`tv-skel-${i}`}
              className="rounded-2xl bg-[#131620] border border-white/6 p-2.5 space-y-2 animate-pulse"
            >
              <div className="w-full aspect-square rounded-xl bg-[#0A0C12]" />
              <div className="h-3 w-3/4 mx-auto rounded bg-white/8" />
            </div>
          ))}
          <div className="col-span-full pt-2 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#EF1923]" />
            <span>Loading {activeSource.name} channels...</span>
          </div>
        </div>
      ) : error ? (
        <div className="p-5 rounded-2xl bg-[#131620] border border-red-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-red-300">{error}</div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                forceRefreshNextRef.current = true;
                setReloadTick((n) => n + 1);
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
            {activeSource.playlistUrl !== GEO_INDIA_PLAYLIST_URL && (
              <button
                type="button"
                onClick={() => selectRegion(GEO_INDIA_PLAYLIST_URL)}
                className="min-h-[40px] px-4 rounded-xl bg-[#1B1F2E] hover:bg-[#23283B] text-xs font-semibold text-zinc-200"
              >
                Geo-Locked India
              </button>
            )}
            {activeSource.playlistUrl !== 'https://iptv-org.github.io/iptv/countries/in.m3u' && (
              <button
                type="button"
                onClick={() => selectRegion('https://iptv-org.github.io/iptv/countries/in.m3u')}
                className="min-h-[40px] px-4 rounded-xl bg-[#1B1F2E] hover:bg-[#23283B] text-xs font-semibold text-zinc-200"
              >
                India IPTV
              </button>
            )}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-12 px-4 text-center rounded-2xl bg-[#131620] border border-white/8 space-y-3">
          <Tv className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-300">
            {channels.length === 0
              ? `No live channels available for ${activeSource.name} right now.`
              : 'No matching channels found.'}
          </p>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {(filterText || activeGroup !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setFilterText('');
                  setActiveGroup('All');
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#1B1F2E] text-xs font-semibold text-zinc-200 hover:text-white"
              >
                Show All Channels
              </button>
            )}
            {channels.length === 0 && activeSource.playlistUrl !== GEO_INDIA_PLAYLIST_URL && (
              <button
                type="button"
                onClick={() => selectRegion(GEO_INDIA_PLAYLIST_URL)}
                className="min-h-[40px] px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white"
              >
                Switch to Geo-Locked India
              </button>
            )}
            {channels.length === 0 && (
              <button
                type="button"
                onClick={() => setCountryPickerOpen(true)}
                className="min-h-[40px] px-4 rounded-xl bg-[#1B1F2E] text-xs font-semibold text-zinc-200 hover:text-white"
              >
                Choose Another Country
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
            {filtered.slice(0, visibleCount).map((ch, idx) => (
              <ChannelCard
                key={`${ch.id}-${idx}`}
                channel={ch}
                onSelect={handleSelectChannelCard}
              />
            ))}
          </div>
          {visibleCount < filtered.length && (
            <div ref={loadMoreTvRef} className="h-6" aria-hidden="true" />
          )}
        </>
      )}
    </div>
  );
};
