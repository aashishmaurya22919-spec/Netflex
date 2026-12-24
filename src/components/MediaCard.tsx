import React, { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import type { CatalogItem } from '../types';
import { prefetchTitleData, proxyImageFallbackUrl, proxyImageUrl } from '../utils/media';

interface MediaCardProps {
  item: CatalogItem;
  onSelect: (item: CatalogItem) => void;
  layout?: 'carousel' | 'grid';
  eager?: boolean;
  rank?: number;
}

export const MediaCard: React.FC<MediaCardProps> = React.memo(({
  item,
  onSelect,
  layout = 'carousel',
  eager = false,
  rank,
}) => {
  const [src, setSrc] = useState<string | null>(() =>
    proxyImageUrl(item.posterUrl, 'thumb')
  );
  const [fallbackStep, setFallbackStep] = useState(0);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setSrc(proxyImageUrl(item.posterUrl, 'thumb'));
    setFallbackStep(0);
    setImgError(false);
  }, [item.posterUrl]);

  const handleImageError = () => {
    if (fallbackStep === 0) {
      const rawProxy = proxyImageFallbackUrl(item.posterUrl);
      if (rawProxy && rawProxy !== src) {
        setFallbackStep(1);
        setSrc(rawProxy);
        return;
      }
    }
    if (fallbackStep <= 1 && item.posterUrl && item.posterUrl !== src) {
      setFallbackStep(2);
      setSrc(item.posterUrl);
      return;
    }
    setImgError(true);
  };

  return (
    <button
      type="button"
      onPointerDown={() => prefetchTitleData(item.id, item.provider, item.mediaType)}
      onMouseEnter={() => prefetchTitleData(item.id, item.provider, item.mediaType)}
      onClick={() => onSelect(item)}
      className={`group text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-xl transform-gpu transition-transform duration-150 active:scale-[0.97] [contain:layout_style] ${
        layout === 'carousel'
          ? rank !== undefined
            ? 'w-[146px] sm:w-[172px] md:w-[194px] shrink-0'
            : 'w-[122px] sm:w-[144px] md:w-[162px] shrink-0'
          : 'w-full'
      }`}
    >
      <div className={rank !== undefined ? 'flex items-end' : ''}>
        {rank !== undefined && (
          <span
            aria-hidden="true"
            className="font-display font-black italic leading-[0.82] tracking-tighter select-none text-[54px] sm:text-[66px] md:text-[74px] text-white/15 group-hover:text-[#EF1923]/80 transition-colors -mr-2.5 z-10 pb-1 tabular-nums drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]"
            style={{ WebkitTextStroke: '1.5px rgba(255,255,255,0.42)' }}
          >
            {rank}
          </span>
        )}
        <div className="relative flex-1 aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#14161D] ring-1 ring-white/10 group-hover:ring-[#EF1923]/60 transition-[box-shadow,border-color]">
          {src && !imgError ? (
            <img
              src={src}
              alt={item.title}
              loading={eager ? 'eager' : 'lazy'}
              fetchPriority={eager ? 'high' : 'low'}
              decoding="async"
              referrerPolicy="no-referrer"
              onError={handleImageError}
              className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#1C1F2A] via-[#12141B] to-[#0A0B0E] flex flex-col items-center justify-center p-3 text-center">
              <Film className="w-7 h-7 text-zinc-500 mb-2" />
              <span className="text-xs font-medium text-zinc-300 line-clamp-3">
                {item.title}
              </span>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
          {(item.rating || item.mediaType === 'series') && (
            <div className="pointer-events-none absolute top-2 inset-x-2 flex items-center justify-between gap-1">
              {item.rating ? (
                <span className="px-1.5 py-0.5 rounded bg-black/75 border border-amber-400/35 text-[10px] font-bold text-amber-300 tabular-nums leading-none">
                  ★ {item.rating}
                </span>
              ) : (
                <span />
              )}
              {item.mediaType === 'series' && (
                <span className="px-1.5 py-0.5 rounded bg-[#EF1923]/90 text-[9px] font-bold uppercase tracking-wider text-white leading-none">
                  Series
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <h3 className={`mt-2.5 text-[13px] md:text-sm font-semibold text-white truncate leading-snug group-hover:text-[#E50914] transition-colors ${rank !== undefined ? 'pl-5' : ''}`}>
        {item.title}
      </h3>
      <p className={`mt-0.5 text-xs text-zinc-400 tabular-nums truncate ${rank !== undefined ? 'pl-5' : ''}`}>
        {item.year || (item.mediaType === 'series' ? 'Series' : 'Movie')}
      </p>
    </button>
  );
});

