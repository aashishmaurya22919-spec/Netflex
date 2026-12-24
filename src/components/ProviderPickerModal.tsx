import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2, Search, X } from 'lucide-react';
import type { VegaProviderInfo } from '../types';
import { prefetchVegaProviderHome } from '../utils/media';
import { PLATFORMS, PlatformIcon } from './PlatformRow';

interface ProviderPickerModalProps {
  open: boolean;
  activePlatform?: string | null;
  activeProviderValue: string | null;
  providers: VegaProviderInfo[];
  familyMode?: boolean;
  showAll: boolean;
  loading: boolean;
  onToggleShowAll: (showAll: boolean) => void;
  onSelectPlatform?: (platformId: string | null) => void;
  onSelectProvider: (provider: VegaProviderInfo | null) => void;
  onClose: () => void;
}

const DUPLICATE_VEGA_VALUES = new Set(['netflixMirror', 'primeMirror', 'disneyMirror']);

const FALLBACK_GRADIENTS = [
  'from-red-600 to-rose-900',
  'from-sky-600 to-indigo-900',
  'from-emerald-600 to-teal-900',
  'from-amber-600 to-orange-900',
  'from-violet-600 to-purple-900',
  'from-cyan-600 to-blue-900',
];

function getInitials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'VG';
}

function getGradientClass(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_GRADIENTS[hash % FALLBACK_GRADIENTS.length];
}

export function ProviderAvatar({
  icon,
  name,
  providerKey,
  sizeClass = 'w-11 h-11',
  roundedClass = 'rounded-xl',
}: {
  icon?: string | null;
  name: string;
  providerKey: string;
  sizeClass?: string;
  roundedClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [icon]);

  if (icon && !imgFailed) {
    return (
      <div
        className={`${sizeClass} ${roundedClass} shrink-0 overflow-hidden bg-[#191C26] ring-1 ring-white/10`}
      >
        <img
          src={icon}
          alt={name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} ${roundedClass} shrink-0 bg-gradient-to-br ${getGradientClass(
        providerKey
      )} ring-1 ring-white/15 flex items-center justify-center font-display font-bold text-sm text-white select-none`}
      aria-hidden="true"
    >
      {getInitials(name)}
    </div>
  );
}

export const ProviderPickerModal: React.FC<ProviderPickerModalProps> = ({
  open,
  activePlatform = null,
  activeProviderValue,
  providers,
  familyMode = false,
  loading,
  onSelectPlatform,
  onSelectProvider,
  onClose,
}) => {
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const visiblePlatforms = useMemo(
    () => (familyMode ? PLATFORMS.filter((p) => !p.adultOnly) : PLATFORMS),
    [familyMode]
  );

  const uniqueVegaProviders = useMemo(() => {
    const brandLabels = new Set(visiblePlatforms.map((p) => p.label.toLowerCase()));
    return providers.filter(
      (vp) =>
        !DUPLICATE_VEGA_VALUES.has(vp.value) &&
        !brandLabels.has(vp.displayName.trim().toLowerCase())
    );
  }, [providers, visiblePlatforms]);

  const filteredPlatforms = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return visiblePlatforms;
    return visiblePlatforms.filter(
      (p) => p.label.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)
    );
  }, [search, visiblePlatforms]);

  const filteredVega = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return uniqueVegaProviders;
    return uniqueVegaProviders.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.value.toLowerCase().includes(q) ||
        p.type.toLowerCase().includes(q)
    );
  }, [search, uniqueVegaProviders]);

  const totalOttCount = visiblePlatforms.length + uniqueVegaProviders.length;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0A0B0E] text-white flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="All Platforms"
    >
      {/* Full-Screen Top Bar: Back + All Platforms left, Red OTT Count right */}
      <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-white/8 flex items-center justify-between gap-3 bg-[#0A0B0E]">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-10 h-10 -ml-2 rounded-full hover:bg-white/10 text-white flex items-center justify-center transition-colors shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight truncate">
            All Platforms
          </h2>
        </div>

        <span className="text-sm font-bold text-[#EF1923] tabular-nums whitespace-nowrap shrink-0">
          {totalOttCount}+ OTTs
        </span>
      </header>

      {/* Scrollable 2-Column All Platforms Grid */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pt-3.5 pb-24 space-y-4 max-w-6xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search OTT platform or source..."
              className="w-full h-11 pl-10 pr-9 rounded-xl bg-[#14161D] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#EF1923]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg hover:bg-white/10 text-zinc-400 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {(activePlatform || activeProviderValue) && (
            <button
              type="button"
              onClick={() => {
                onSelectPlatform?.(null);
                onSelectProvider(null);
                onClose();
              }}
              className="h-11 px-3.5 rounded-xl bg-[#181B24] hover:bg-[#222634] border border-white/10 text-xs font-semibold text-white whitespace-nowrap shrink-0"
            >
              Reset Home
            </button>
          )}
        </div>

        {loading && filteredVega.length === 0 && filteredPlatforms.length === 0 ? (
          <div className="py-16 flex items-center justify-center gap-2.5 text-sm text-zinc-400">
            <Loader2 className="w-5 h-5 animate-spin text-[#EF1923]" />
            <span>Loading platforms...</span>
          </div>
        ) : filteredPlatforms.length === 0 && filteredVega.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <p className="text-sm text-zinc-400">No platforms match "{search}"</p>
            <button
              type="button"
              onClick={() => setSearch('')}
              className="h-10 px-4 rounded-xl bg-[#181B24] text-xs font-semibold text-white"
            >
              Show All Platforms
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
            {filteredPlatforms.map((p) => {
              const isActive =
                (Boolean(p.vegaProvider) && activeProviderValue === p.vegaProvider) ||
                (!activeProviderValue && activePlatform === p.id);
              return (
                <button
                  key={`all-plat-${p.id}`}
                  type="button"
                  onClick={() => {
                    onSelectPlatform?.(p.id);
                    onClose();
                  }}
                  className={`rounded-2xl border py-5 px-3 flex flex-col items-center justify-center gap-3 text-center transition-all active:scale-[0.98] ${
                    isActive
                      ? 'bg-[#EF1923]/14 border-[#EF1923] ring-1 ring-[#EF1923]/50'
                      : 'bg-[#14161D] hover:bg-[#1B1E28] border-white/8 hover:border-white/20'
                  }`}
                >
                  <div className="w-16 h-16 rounded-2xl overflow-hidden ring-1 ring-white/10 shrink-0">
                    <PlatformIcon id={p.id} />
                  </div>
                  <span className="text-sm font-medium text-zinc-100 truncate w-full px-1">
                    {p.label}
                  </span>
                </button>
              );
            })}

            {filteredVega.map((vp) => {
              const isActive = activeProviderValue === vp.value;
              return (
                <button
                  key={`all-vega-${vp.value}`}
                  type="button"
                  onPointerDown={() => prefetchVegaProviderHome(vp.value)}
                  onClick={() => {
                    onSelectProvider(vp);
                    onClose();
                  }}
                  className={`rounded-2xl border py-5 px-3 flex flex-col items-center justify-center gap-3 text-center transition-all active:scale-[0.98] ${
                    isActive
                      ? 'bg-[#EF1923]/14 border-[#EF1923] ring-1 ring-[#EF1923]/50'
                      : 'bg-[#14161D] hover:bg-[#1B1E28] border-white/8 hover:border-white/20'
                  }`}
                >
                  <ProviderAvatar
                    icon={vp.icon}
                    name={vp.displayName}
                    providerKey={vp.value}
                    sizeClass="w-16 h-16"
                    roundedClass="rounded-2xl"
                  />
                  <span className="text-sm font-medium text-zinc-100 truncate w-full px-1">
                    {vp.displayName}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
