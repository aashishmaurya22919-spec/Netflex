import React from 'react';
import {
  Bookmark,
  Clock,
  Download,
  Film,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { CatalogItem, DownloadItem, WatchHistoryItem } from '../types';
import { formatBytes, proxyImageUrl } from '../utils/media';
import { MediaCard } from './MediaCard';
import { PWAInstallButton } from './PWAInstallButton';

interface DownloadViewProps {
  downloads: DownloadItem[];
  favorites: CatalogItem[];
  history: WatchHistoryItem[];
  latestApkUrl?: string;
  onSelectItem: (item: CatalogItem) => void;
  onPlayOffline: (item: DownloadItem) => void;
  onRetryDownload: (item: DownloadItem) => void;
  onRemoveDownload: (id: string) => void;
  onClearHistory: () => void;
}

export const DownloadView: React.FC<DownloadViewProps> = ({
  downloads,
  favorites,
  history,
  latestApkUrl = 'https://netflexappq.blogspot.com/?m=1',
  onSelectItem,
  onPlayOffline,
  onRetryDownload,
  onRemoveDownload,
  onClearHistory,
}) => {
  const isAndroidApk =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost' ||
      window.location.protocol === 'file:' ||
      Boolean(window.NetflexAndroid?.isNativeApp?.()));

  const completedCount = downloads.filter((d) => d.status === 'completed').length;
  const totalBytes = downloads.reduce(
    (sum, d) => sum + (d.status === 'completed' ? d.downloadedBytes || d.sizeBytes || 0 : 0),
    0
  );

  if (isAndroidApk) {
    return (
      <div className="max-w-7xl mx-auto px-4 md:px-8 pt-6 pb-28 md:pb-14">
        {downloads.length > 0 && (
          <div className="space-y-2.5">
            {downloads.map((dl) => {
              const img = proxyImageUrl(dl.posterUrl);
              const isDownloading = dl.status === 'downloading' || dl.status === 'queued';
              const isCompleted = dl.status === 'completed';
              const isFailed = dl.status === 'failed';
              const pct = Math.max(0, Math.min(100, dl.progress ?? 0));
              const downloadedLabel = dl.downloadedBytes ? formatBytes(dl.downloadedBytes) : '';
              const totalLabel = dl.sizeBytes ? formatBytes(dl.sizeBytes) : '';

              return (
                <div
                  key={dl.id}
                  className="p-3.5 rounded-xl bg-[#14161D] border border-white/8 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-16 rounded-lg overflow-hidden bg-[#1B1E28] shrink-0 flex items-center justify-center">
                        {img ? (
                          <img
                            src={img}
                            alt={dl.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Film className="w-4 h-4 text-zinc-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-white truncate">
                          {dl.title}
                        </h3>
                        <p className="text-xs text-zinc-400 truncate mt-0.5 tabular-nums">
                          {dl.quality}
                          {isDownloading
                            ? ` · ${pct}%`
                            : totalLabel || downloadedLabel
                            ? ` · ${totalLabel || downloadedLabel}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isDownloading && (
                        <button
                          type="button"
                          onClick={() => onRemoveDownload(dl.id)}
                          aria-label={`Cancel ${dl.title}`}
                          className="h-9 px-3 rounded-lg bg-[#1D202B] hover:bg-red-500/20 text-xs font-medium text-zinc-200 hover:text-red-300 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EF1923]" />
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isFailed && (
                        <button
                          type="button"
                          onClick={() => onRetryDownload(dl)}
                          aria-label={`Retry ${dl.title}`}
                          className="h-9 w-9 rounded-lg bg-[#222634] hover:bg-[#2C3142] text-white inline-flex items-center justify-center transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#EF1923]" />
                        </button>
                      )}
                      {isCompleted && (
                        <button
                          type="button"
                          onClick={() => onPlayOffline(dl)}
                          aria-label={`Play ${dl.title}`}
                          className="h-9 px-3.5 rounded-lg bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Play</span>
                        </button>
                      )}
                      {!isDownloading && (
                        <button
                          type="button"
                          onClick={() => onRemoveDownload(dl.id)}
                          aria-label={`Delete ${dl.title}`}
                          className="w-9 h-9 rounded-lg bg-[#1D202B] hover:bg-red-500/20 text-zinc-400 hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  {isDownloading && (
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#EF1923] rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-8 pt-6 pb-28 md:pb-14 space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-white">
            Downloads &amp; Library
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Videos save privately inside Netflex for offline playback — hidden from device Gallery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <PWAInstallButton variant="header" />
          <a
            href={latestApkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-3.5 rounded-lg bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Latest APK</span>
          </a>
        </div>
      </div>

      {/* Private In-App Vault Downloads */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#EF1923]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Saved in App
            </h2>
          </div>
          {completedCount > 0 && (
            <span className="text-xs text-zinc-400 tabular-nums">
              {completedCount} {completedCount === 1 ? 'video' : 'videos'}
              {totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ''}
            </span>
          )}
        </div>

        {downloads.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#14161D] border border-white/8 text-sm text-zinc-400">
            No offline videos yet. Open any movie or episode and tap Download to store it inside the app.
          </div>
        ) : (
          <div className="space-y-2.5">
            {downloads.map((dl) => {
              const img = proxyImageUrl(dl.posterUrl);
              const isDownloading = dl.status === 'downloading' || dl.status === 'queued';
              const isCompleted = dl.status === 'completed';
              const isFailed = dl.status === 'failed';
              const pct = Math.max(0, Math.min(100, dl.progress ?? 0));
              const downloadedLabel = dl.downloadedBytes ? formatBytes(dl.downloadedBytes) : '';
              const totalLabel = dl.sizeBytes ? formatBytes(dl.sizeBytes) : '';

              return (
                <div
                  key={dl.id}
                  className="p-3.5 rounded-xl bg-[#14161D] border border-white/8 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-16 rounded-lg overflow-hidden bg-[#1B1E28] shrink-0 flex items-center justify-center">
                        {img ? (
                          <img
                            src={img}
                            alt={dl.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Film className="w-4 h-4 text-zinc-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-white truncate">
                          {dl.title}
                        </h3>
                        <p className="text-xs text-zinc-400 truncate mt-0.5 tabular-nums">
                          {dl.quality}
                          {isDownloading
                            ? totalLabel
                              ? ` · Downloading ${pct}%${downloadedLabel ? ` (${downloadedLabel} / ${totalLabel})` : ''}`
                              : ` · Converting & Saving${downloadedLabel ? ` (${downloadedLabel})` : '...'}`
                            : isFailed
                            ? ` · ${dl.error || 'Download interrupted'}`
                            : totalLabel || downloadedLabel
                            ? ` · ${totalLabel || downloadedLabel} · Offline Ready`
                            : ' · Offline Ready'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isDownloading && (
                        <button
                          type="button"
                          onClick={() => onRemoveDownload(dl.id)}
                          aria-label={`Cancel ${dl.title}`}
                          className="h-9 px-3 rounded-lg bg-[#1D202B] hover:bg-red-500/20 text-xs font-medium text-zinc-200 hover:text-red-300 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EF1923]" />
                          <span>Cancel</span>
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {isFailed && (
                        <button
                          type="button"
                          onClick={() => onRetryDownload(dl)}
                          className="h-9 px-3 rounded-lg bg-[#222634] hover:bg-[#2C3142] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#EF1923]" />
                          <span>Retry</span>
                        </button>
                      )}

                      {isCompleted && (
                        <button
                          type="button"
                          onClick={() => onPlayOffline(dl)}
                          className="h-9 px-3.5 rounded-lg bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Play Offline</span>
                        </button>
                      )}

                      {!isDownloading && (
                        <button
                          type="button"
                          onClick={() => onRemoveDownload(dl.id)}
                          aria-label={`Delete ${dl.title}`}
                          className="w-9 h-9 rounded-lg bg-[#1D202B] hover:bg-red-500/20 text-zinc-400 hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isDownloading && (
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#EF1923] rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Watchlist */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Bookmark className="w-4 h-4 text-[#EF1923]" />
          <h2 className="font-display text-lg font-semibold text-white">
            Watchlist
          </h2>
        </div>

        {favorites.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#14161D] border border-white/8 text-sm text-zinc-400">
            Your Watchlist is empty. Bookmark movies or shows from Details &amp; Play.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5 md:gap-5">
            {favorites.map((item) => (
              <MediaCard
                key={`${item.provider}-${item.id}`}
                item={item}
                layout="grid"
                onSelect={onSelectItem}
              />
            ))}
          </div>
        )}
      </section>

      {/* Continue Watching / History */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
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
            Playback history will appear here once you watch a title.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5 md:gap-5">
            {history.map((h) => (
              <MediaCard
                key={`${h.provider}-${h.id}`}
                item={{
                  id: h.id,
                  provider: h.provider,
                  title: h.title,
                  mediaType: h.mediaType,
                  year:
                    h.season > 0
                      ? `S${h.season}E${h.episode}`
                      : h.year,
                  posterUrl: h.posterUrl,
                }}
                layout="grid"
                onSelect={onSelectItem}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
