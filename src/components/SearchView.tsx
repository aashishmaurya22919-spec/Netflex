import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { CatalogItem, VegaProviderInfo } from '../types';
import { fetchVegaProvidersList, searchVegaCatalog } from '../utils/media';
import { getClientPlatform, getRemoteApiBase } from '../lib/remoteControl';
import { ProviderAvatar } from './ProviderPickerModal';
import { MediaCard } from './MediaCard';

interface SearchViewProps {
  enableDramachi: boolean;
  vegaProviders?: VegaProviderInfo[];
  trendingItems?: CatalogItem[];
  onSelectItem: (item: CatalogItem) => void;
}

type SearchFilterType = 'all' | 'movie' | 'series' | 'hindi';

interface SearchProviderGroup {
  key: string;
  order: number;
  name: string;
  icon?: string;
  providerKey?: string;
  isNetflex?: boolean;
  isDramachi?: boolean;
  items: CatalogItem[];
}

const PRIORITY_VEGA_ORDER = [
  'netflixMirror',
  'primeMirror',
  'disneyMirror',
  'hotstar',
  'vegamovies',
  'hdhub4u',
  'moviesmod',
  'movies4u',
  'anime',
  'kissanime',
  'hianime',
  'gogoanime',
  '123anime',
  'filmyfly',
  'katmoviehd',
  'worldfree4u',
  'bollyflix',
  'cinevood',
  'multiMovies',
  'uhdmovies',
  'luxmovies',
  'prmovies',
  'dramacool',
  'kisskh',
];

function prioritizeVegaProviders(list: VegaProviderInfo[]): VegaProviderInfo[] {
  const rankMap = new Map<string, number>();
  PRIORITY_VEGA_ORDER.forEach((val, idx) => rankMap.set(val.toLowerCase(), idx));
  return [...list]
    .filter((vp) => !vp.disabled)
    .sort((a, b) => {
      const ra = rankMap.get(a.value.toLowerCase()) ?? 999;
      const rb = rankMap.get(b.value.toLowerCase()) ?? 999;
      if (ra !== rb) return ra - rb;
      return a.displayName.localeCompare(b.displayName);
    });
}

async function fetchMovieBoxSearch(
  query: string,
  prov: 'moviebox' | 'dramachi',
  signal: AbortSignal
): Promise<CatalogItem[]> {
  const qs = `/api/moviebox/search?q=${encodeURIComponent(query)}&provider=${encodeURIComponent(
    prov
  )}&page=1`;
  let res = await fetch(qs, { signal }).catch(() => null);
  if ((!res || !res.ok) && getClientPlatform() === 'android-apk') {
    const remoteBase = getRemoteApiBase();
    if (remoteBase) {
      res = await fetch(`${remoteBase}${qs}`, { signal }).catch(() => null);
    }
  }
  if (!res || !res.ok) return [];
  const data = (await res.json().catch(() => null)) as { items?: CatalogItem[] } | null;
  return Array.isArray(data?.items) ? data.items : [];
}

function dedupeItems(items: CatalogItem[]): CatalogItem[] {
  const seen = new Set<string>();
  const out: CatalogItem[] = [];
  for (const it of items) {
    if (!it?.id) continue;
    const key = `${it.provider}:${it.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

const HINDI_MATCH_RE =
  /\bhindi\b|dubbed|dual[\s-]?audio|bollywood|vega|hdhub|filmy|katmovie|bolly|desire|worldfree|movies4u|uhd|luxmovies/i;

export const SearchView: React.FC<SearchViewProps> = ({
  enableDramachi,
  vegaProviders = [],
  trendingItems = [],
  onSelectItem,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilterType>('all');
  const [groups, setGroups] = useState<SearchProviderGroup[]>([]);
  const [searchingInitial, setSearchingInitial] = useState(false);
  const [searchingMoreProviders, setSearchingMoreProviders] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [resolvedProviders, setResolvedProviders] = useState<VegaProviderInfo[]>(vegaProviders);

  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRunIdRef = useRef(0);

  useEffect(() => {
    if (vegaProviders.length > 0) {
      setResolvedProviders(vegaProviders);
    }
  }, [vegaProviders]);

  useEffect(() => {
    if (vegaProviders.length > 0) return;
    let alive = true;
    void fetchVegaProvidersList(true)
      .then((list) => {
        if (alive && list.length > 0) {
          setResolvedProviders(list);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [vegaProviders.length]);

  const runMultiOttSearch = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      searchAbortRef.current?.abort();
      searchRunIdRef.current += 1;
      setGroups([]);
      setSearchingInitial(false);
      setSearchingMoreProviders(false);
      setHasSearched(false);
      return;
    }

    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    const runId = ++searchRunIdRef.current;

    setHasSearched(true);
    setGroups([]);
    setSearchingInitial(true);
    setSearchingMoreProviders(true);

    let vegaList = resolvedProviders;
    if (vegaList.length === 0) {
      vegaList = await fetchVegaProvidersList(true).catch(() => []);
      if (runId !== searchRunIdRef.current || ctrl.signal.aborted) return;
      if (vegaList.length > 0) setResolvedProviders(vegaList);
    }

    const orderedVega = prioritizeVegaProviders(vegaList);

    type SearchTask = {
      key: string;
      order: number;
      name: string;
      icon?: string;
      providerKey?: string;
      isNetflex?: boolean;
      isDramachi?: boolean;
      run: () => Promise<CatalogItem[]>;
    };

    const tasks: SearchTask[] = [
      {
        key: 'moviebox',
        order: 0,
        name: 'Netflex',
        isNetflex: true,
        run: () => fetchMovieBoxSearch(trimmed, 'moviebox', ctrl.signal),
      },
      ...(enableDramachi
        ? [
            {
              key: 'dramachi',
              order: 1,
              name: 'Dramachi',
              isDramachi: true,
              run: () => fetchMovieBoxSearch(trimmed, 'dramachi', ctrl.signal),
            },
          ]
        : []),
      ...orderedVega.map((vp, idx) => ({
        key: `vega:${vp.value}`,
        order: 2 + idx,
        name: vp.displayName,
        icon: vp.icon,
        providerKey: vp.value,
        run: () =>
          Promise.race([
            searchVegaCatalog(vp.value, trimmed, 1).catch(() => [] as CatalogItem[]),
            new Promise<CatalogItem[]>((resolve) => setTimeout(() => resolve([]), 7500)),
          ]),
      })),
    ];

    const addGroupIfNonEmpty = (task: SearchTask, rawItems: CatalogItem[]) => {
      if (runId !== searchRunIdRef.current || ctrl.signal.aborted) return;
      const items = dedupeItems(rawItems);
      if (items.length === 0) return;
      setSearchingInitial(false);
      setGroups((prev) => {
        if (prev.some((g) => g.key === task.key)) return prev;
        return [
          ...prev,
          {
            key: task.key,
            order: task.order,
            name: task.name,
            icon: task.icon,
            providerKey: task.providerKey,
            isNetflex: task.isNetflex,
            isDramachi: task.isDramachi,
            items,
          },
        ].sort((a, b) => a.order - b.order);
      });
    };

    const concurrency = 6;
    let cursor = 0;

    const worker = async () => {
      while (cursor < tasks.length) {
        if (runId !== searchRunIdRef.current || ctrl.signal.aborted) return;
        const idx = cursor++;
        const task = tasks[idx];
        try {
          const items = await task.run();
          addGroupIfNonEmpty(task, items);
        } catch {
          // ignore individual provider search failure
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(concurrency, tasks.length) },
      () => worker()
    );
    await Promise.all(workers);

    if (runId === searchRunIdRef.current && !ctrl.signal.aborted) {
      setSearchingInitial(false);
      setSearchingMoreProviders(false);
    }
  };

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      searchAbortRef.current?.abort();
      searchRunIdRef.current += 1;
      setGroups([]);
      setSearchingInitial(false);
      setSearchingMoreProviders(false);
      setHasSearched(false);
      return;
    }
    const t = setTimeout(() => {
      void runMultiOttSearch(trimmed);
    }, 320);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, enableDramachi]);

  const filteredGroups = useMemo(() => {
    if (filter === 'all') return groups;
    return groups
      .map((g) => {
        if (filter === 'movie') {
          return { ...g, items: g.items.filter((it) => it.mediaType === 'movie') };
        }
        if (filter === 'series') {
          return { ...g, items: g.items.filter((it) => it.mediaType === 'series') };
        }
        const providerIsHindi = HINDI_MATCH_RE.test(`${g.name} ${g.providerKey || ''}`);
        return {
          ...g,
          items: providerIsHindi
            ? g.items
            : g.items.filter((it) => HINDI_MATCH_RE.test(`${it.title} ${it.genre || ''}`)),
        };
      })
      .filter((g) => g.items.length > 0);
  }, [groups, filter]);

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-8 pt-4 pb-28 md:pb-14 space-y-5">
      {/* Clean Search Input + Type Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runMultiOttSearch(query);
        }}
        className="space-y-3.5"
      >
        <div className="relative w-full">
          <Search className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search movies, TV shows, anime..."
            aria-label="Search movies, TV shows, anime"
            className="w-full h-12 pl-11 pr-11 rounded-full bg-[#151821] border border-white/15 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setGroups([]);
                setHasSearched(false);
              }}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'movie', label: 'Movies' },
              { id: 'series', label: 'Series' },
              { id: 'hindi', label: 'Hindi' },
            ] as const
          ).map((btn) => {
            const active = filter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilter(btn.id)}
                className={`min-h-[38px] px-4 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#EF1923] text-white shadow-sm shadow-[#EF1923]/30'
                    : 'bg-[#181B24] text-zinc-300 border border-white/10 hover:bg-[#222634] hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      </form>

      {/* Progressive Multi-OTT Results */}
      {!hasSearched ? (
        <div className="space-y-6 pt-1">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Explore
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {['Movies', 'Anime', 'Web Series', 'Hindi Dubbed', 'K-Drama', 'Action', 'Comedy', 'South Movies'].map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => {
                    setQuery(term);
                    void runMultiOttSearch(term);
                  }}
                  className="h-9 px-3.5 rounded-full bg-[#181B24] hover:bg-[#232736] border border-white/10 text-xs font-medium text-zinc-200 hover:text-white transition-colors"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>

          {trendingItems.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-base sm:text-lg font-bold text-white">
                Trending Now
              </h2>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5 md:gap-5">
                {trendingItems.slice(0, 18).map((item) => (
                  <MediaCard
                    key={`trend-${item.provider}-${item.id}`}
                    item={item}
                    layout="grid"
                    onSelect={onSelectItem}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      ) : searchingInitial && filteredGroups.length === 0 ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400 text-sm">
          <Loader2 className="w-6 h-6 animate-spin text-[#EF1923]" />
          <span>Searching all OTT sources...</span>
        </div>
      ) : !searchingMoreProviders && filteredGroups.length === 0 ? (
        <div className="py-14 text-center rounded-2xl bg-[#14161D] border border-white/8">
          <p className="text-sm font-medium text-zinc-300">
            No titles found for &ldquo;{query}&rdquo;.
          </p>
          <p className="text-xs text-zinc-500 mt-1">
            {filter !== 'all'
              ? 'Try switching filter to All or entering another keyword.'
              : 'Try checking the spelling or searching another title.'}
          </p>
        </div>
      ) : (
        <div className="space-y-7">
          {searchingMoreProviders && (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EF1923]" />
              <span>Checking more OTT sources...</span>
            </div>
          )}

          {filteredGroups.map((group) => (
            <section key={group.key} className="space-y-3">
              <div className="flex items-center gap-2.5">
                {group.isNetflex ? (
                  <img
                    src="/netflex-logo.png"
                    alt="Netflex"
                    className="w-7 h-7 rounded-lg object-cover ring-1 ring-white/15 shrink-0"
                  />
                ) : group.isDramachi ? (
                  <span className="w-7 h-7 rounded-lg bg-[#EF1923] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    D
                  </span>
                ) : (
                  <span className="rounded-lg overflow-hidden ring-1 ring-white/15 shrink-0">
                    <ProviderAvatar
                      icon={group.icon}
                      name={group.name}
                      providerKey={group.providerKey || group.key}
                      sizeClass="w-7 h-7"
                      roundedClass="rounded-lg"
                    />
                  </span>
                )}
                <h2 className="font-display text-lg font-bold text-white truncate">
                  {group.name}
                </h2>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 md:gap-4">
                {group.items.map((item, idx) => (
                  <MediaCard
                    key={`${group.key}-${item.id}-${idx}`}
                    item={item}
                    layout="grid"
                    onSelect={onSelectItem}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
