import React from 'react';
import {
  Bookmark,
  Clock,
  Film,
  Play,
  Trash2,
} from 'lucide-react';
import type { CatalogItem, WatchHistoryItem } from '../types';
import { proxyImageUrl } from '../utils/media';
import { MediaCard } from './MediaCard';

interface WatchViewProps {
  favorites: CatalogItem[];
  history: WatchHistoryItem[];
  onSelectItem: (item: CatalogItem) => void;
  onRemoveFavorite: (item: CatalogItem) => void;
  onClearHistory: () => void;
  onBrowseHome: () => void;
}

function formatDurationBadge(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h ${remM}m`;
}

export const WatchView: React.FC<WatchViewProps> = ({
  favorites,
  history,
  onSelectItem,
  onRemoveFavorite,
  onClearHistory,
  onBrowseHome,
}) => {
  return (
    <div className="max-w-7xl mx-auto px-4 md:px-8 pt-6 pb-28 md:pb-14 space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-white">
            Watch &amp; My List
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Resume playback where you left off or manage your saved movies and series.
          </p>
        </div>

        <button
          type="button"
          onClick={onBrowseHome}
          className="h-10 px-4 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-2 self-start sm:self-auto transition-colors"
        >
          <Film className="w-4 h-4" />
          <span>Browse Titles</span>
        </button>
      </div>

      {/* Continue Watching */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#EF1923]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Continue Watching
            </h2>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="text-xs font-medium text-zinc-400 hover:text-white transition-colors"
            >
              Clear History
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#14161D] border border-white/8 text-sm text-zinc-400">
            Start watching any movie or episode and your resume progress will appear here automatically.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 md:gap-5">
            {history.map((h) => {
              const pct =
                h.durationSeconds > 0
                  ? Math.max(4, Math.min(100, Math.round((h.progressSeconds / h.durationSeconds) * 100)))
                  : 12;
              const img = proxyImageUrl(h.posterUrl);
              return (
                <button
                  key={`${h.provider}-${h.id}`}
                  type="button"
                  onClick={() =>
                    onSelectItem({
                      id: h.id,
                      provider: h.provider,
                      title: h.title,
                      mediaType: h.mediaType,
                      year: h.year,
                      posterUrl: h.posterUrl,
                    })
                  }
                  className="group relative rounded-xl bg-[#14161D] border border-white/8 overflow-hidden text-left hover:border-white/25 transition-all"
                >
                  <div className="aspect-[2/3] w-full bg-[#191C26] relative overflow-hidden">
                    {img ? (
                      <img
                        src={img}
                        alt={h.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600">
                        <Film className="w-8 h-8" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                    <div className="absolute inset-0 flex items-center justify-center opacity-85 group-hover:opacity-100 transition-opacity">
                      <span className="w-11 h-11 rounded-full bg-[#EF1923] text-white flex items-center justify-center shadow-lg">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </span>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                      <div
                        className="h-full bg-[#EF1923]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <div className="p-2.5 space-y-0.5">
                    <h3 className="text-xs font-semibold text-white truncate">
                      {h.title}
                    </h3>
                    <p className="text-[11px] text-zinc-400 truncate tabular-nums">
                      {h.season > 0 ? `S${h.season} · E${h.episode}` : h.year || 'Movie'}
                      {h.progressSeconds > 0 ? ` · ${formatDurationBadge(h.progressSeconds)} watched` : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* My Watchlist */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-[#EF1923]" />
            <h2 className="font-display text-lg font-semibold text-white">
              My Watchlist ({favorites.length})
            </h2>
          </div>
        </div>

        {favorites.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#14161D] border border-white/8 text-sm text-zinc-400">
            No saved titles yet. Open any movie or series and tap Add to Watchlist to save it here.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5 md:gap-5">
            {favorites.map((item) => (
              <div key={`${item.provider}-${item.id}`} className="relative group">
                <MediaCard
                  item={item}
                  layout="grid"
                  onSelect={onSelectItem}
                />
                <button
                  type="button"
                  aria-label={`Remove ${item.title} from Watchlist`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveFavorite(item);
                  }}
                  className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/75 hover:bg-[#EF1923] text-zinc-200 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
