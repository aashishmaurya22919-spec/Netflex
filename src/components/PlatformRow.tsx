import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { VegaProviderInfo } from '../types';

export interface PlatformOption {
  id: string;
  label: string;
  vegaProvider?: string;
  adultOnly?: boolean;
}

export const PLATFORMS: PlatformOption[] = [
  { id: 'netflix', label: 'Netflix', vegaProvider: 'netflixMirror' },
  { id: 'prime', label: 'Prime Video', vegaProvider: 'primeMirror' },
  { id: 'hotstar', label: 'JioHotstar', vegaProvider: 'disneyMirror' },
  { id: 'sonyliv', label: 'SonyLIV' },
  { id: 'zee5', label: 'ZEE5' },
  { id: 'shorttv', label: 'Story TV' },
  { id: 'crunchyroll', label: 'Crunchyroll' },
  { id: 'disney', label: 'Disney+', vegaProvider: 'disneyMirror' },
  { id: 'hbomax', label: 'HBO Max' },
  { id: 'apple', label: 'Apple TV+' },
];

interface PlatformRowProps {
  activePlatform: string | null;
  onSelectPlatform: (platformId: string | null) => void;
  vegaProviders?: VegaProviderInfo[];
  activeVegaProviderValue?: string | null;
  onSelectVegaProvider?: (provider: VegaProviderInfo | null) => void;
  familyMode?: boolean;
}

export const REPO_ICON_BY_PLATFORM: Record<string, string> = {
  netflix: '/vega-icons/netflixMirror.webp',
  prime: '/vega-icons/primeMirror.webp',
  disney: '/vega-icons/disneyMirror.webp',
};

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

function VegaTileIcon({ provider }: { provider: VegaProviderInfo }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [provider.icon]);

  if (provider.icon && !failed) {
    return (
      <img
        src={provider.icon}
        alt={provider.displayName}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover bg-[#151822]"
      />
    );
  }

  return (
    <div
      className={`w-full h-full bg-gradient-to-br ${getGradientClass(
        provider.value
      )} flex items-center justify-center font-display font-bold text-base text-white select-none`}
      aria-hidden="true"
    >
      {getInitials(provider.displayName)}
    </div>
  );
}

function PlatformIconWithRepoFallback({
  src,
  alt,
  fallback,
}: {
  src: string;
  alt: string;
  fallback: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      loading="eager"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function PlatformIcon({ id }: { id: string }) {
  const repoSrc = REPO_ICON_BY_PLATFORM[id];

  switch (id) {
    case 'netflix': {
      const svgFallback = (
        <svg viewBox="0 0 100 100" className="w-full h-full bg-white" aria-hidden="true">
          <rect width="100" height="100" fill="#FFFFFF" />
          <defs>
            <clipPath id="nfArchClip">
              <path d="M8,28 H92 V70 Q50,62 8,70 Z" />
            </clipPath>
          </defs>
          <g clipPath="url(#nfArchClip)" fill="#E50914">
            {/* N */}
            <path d="M12,33 H16.2 L20.8,51 V33 H24.6 V69 H20.6 L15.8,50 V69 H12 Z" />
            {/* E */}
            <path d="M27.4,33 H37.8 V39.2 H31.6 V47.6 H36.8 V53.4 H31.6 V61.8 H38 V68 H27.4 Z" />
            {/* T */}
            <path d="M39.5,33 H50.8 V39.2 H47.2 V68 H43.1 V39.2 H39.5 Z" />
            {/* F */}
            <path d="M52.8,33 H63 V39.2 H57 V47.8 H62 V53.6 H57 V68 H52.8 Z" />
            {/* L */}
            <path d="M65,33 H69.2 V61.6 H74.6 V68 H65 Z" />
            {/* I */}
            <path d="M76.5,33 H80.7 V68 H76.5 Z" />
            {/* X */}
            <path d="M82.4,33 H86.9 L89.5,45.5 L92.1,33 H96.5 L91.8,50.2 L96.8,69 H92.3 L89.4,55.5 L86.5,69 H82 L87.1,50.2 Z" transform="translate(-5.5 0) scale(0.96 1)" />
          </g>
        </svg>
      );
      return repoSrc ? (
        <PlatformIconWithRepoFallback src={repoSrc} alt="Netflix" fallback={svgFallback} />
      ) : (
        svgFallback
      );
    }

    case 'hbomax':
      return (
        <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
          <defs>
            <linearGradient id="hboBg" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#7C14FF" />
              <stop offset="48%" stopColor="#49009E" />
              <stop offset="100%" stopColor="#120028" />
            </linearGradient>
          </defs>
          <rect width="100" height="100" fill="url(#hboBg)" />
          <g fill="#FFFFFF">
            {/* H */}
            <path d="M23,24 H30.2 V33.6 H37.4 V24 H44.6 V49.5 H37.4 V39.8 H30.2 V49.5 H23 Z" />
            {/* B */}
            <path d="M46.8,24 H58.2 C62.5,24 65.2,26.5 65.2,30.3 C65.2,33.1 63.6,35.2 61.1,36 C64.2,36.8 66,39.2 66,42.6 C66,46.9 62.9,49.5 58.2,49.5 H46.8 Z M53.5,33.8 H56.8 C58.3,33.8 59.1,32.9 59.1,31.5 C59.1,30.1 58.3,29.3 56.8,29.3 H53.5 Z M53.5,44.2 H57.2 C58.9,44.2 59.8,43.2 59.8,41.6 C59.8,40 58.9,39.1 57.2,39.1 H53.5 Z" />
            {/* O with signature inner dot */}
            <path
              fillRule="evenodd"
              d="M78,23.5 C85.8,23.5 91.5,29.2 91.5,36.8 C91.5,44.3 85.8,50 78,50 C70.2,50 64.5,44.3 64.5,36.8 C64.5,29.2 70.2,23.5 78,23.5 Z M78,30.2 C74.3,30.2 71.6,33 71.6,36.8 C71.6,40.5 74.3,43.3 78,43.3 C81.7,43.3 84.4,40.5 84.4,36.8 C84.4,33 81.7,30.2 78,30.2 Z"
              transform="translate(-9 0)"
            />
            <circle cx="69" cy="36.8" r="3.4" />
            {/* max */}
            <text
              x="49"
              y="72"
              textAnchor="middle"
              fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif"
              fontWeight="800"
              fontSize="26"
              letterSpacing="-1"
            >
              max
            </text>
            <text
              x="81"
              y="56"
              fontFamily="system-ui, sans-serif"
              fontWeight="700"
              fontSize="4.2"
            >
              TM
            </text>
          </g>
        </svg>
      );

    case 'apple':
      return (
        <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
          <defs>
            <linearGradient id="appleTileBg" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#2E2E30" />
              <stop offset="100%" stopColor="#161618" />
            </linearGradient>
          </defs>
          <rect width="100" height="100" fill="url(#appleTileBg)" />
          <g fill="#FFFFFF">
            <path
              d="M40.6,58.8c-1.8,2.7-3.7,5.3-6.6,5.4c-2.9,0.1-3.8-1.7-7.1-1.7c-3.3,0-4.3,1.7-7.1,1.8c-2.8,0.1-5-2.9-6.8-5.5c-3.7-5.4-6.5-15.2-2.7-21.8c1.9-3.3,5.3-5.4,8.9-5.4c2.8,0,5.4,1.9,7.1,1.9c1.7,0,4.9-2.3,8.3-2c1.4,0.1,5.4,0.6,7.9,4.3c-0.2,0.1-4.7,2.8-4.7,8.3c0.1,6.5,5.7,8.7,5.8,8.7C43.5,53,42.7,56,40.6,58.8z M33.3,31c1.6-1.9,2.6-4.5,2.3-7.1c-2.2,0.1-4.9,1.5-6.5,3.3c-1.4,1.6-2.7,4.3-2.3,6.8C29.3,34.2,31.8,32.8,33.3,31z"
              transform="translate(7 4)"
            />
            <text
              x="66"
              y="67"
              textAnchor="middle"
              fontFamily="system-ui, -apple-system, 'SF Pro Display', 'Segoe UI', sans-serif"
              fontWeight="600"
              fontSize="36"
              letterSpacing="-1.5"
            >
              tv
            </text>
          </g>
        </svg>
      );

    case 'hotstar':
      return (
        <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
          <defs>
            <linearGradient id="jioHsBg" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0090FF" />
              <stop offset="45%" stopColor="#264DFF" />
              <stop offset="76%" stopColor="#891DFF" />
              <stop offset="100%" stopColor="#C414B8" />
            </linearGradient>
            <radialGradient id="jioStarGlow" cx="50%" cy="45%" r="55%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="72%" stopColor="#F5F3FF" />
              <stop offset="100%" stopColor="#D4B483" />
            </radialGradient>
          </defs>
          <rect width="100" height="100" fill="url(#jioHsBg)" />
          {/* Signature JioHotstar gleaming 7-point burst */}
          <path
            d="M50,20 L51.4,34.5 L68.5,19.5 L54.6,37.8 L63.5,41.6 L53.4,43 L48.5,58 L48,43.2 L37.8,44.2 L45.2,39 L33.5,32 L46.2,35.2 Z"
            fill="url(#jioStarGlow)"
            stroke="#E9D8A6"
            strokeWidth="0.6"
            strokeLinejoin="round"
          />
          <text
            x="50"
            y="74"
            textAnchor="middle"
            fill="#FFFFFF"
            fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif"
            fontWeight="600"
            fontSize="16.5"
            letterSpacing="-0.3"
          >
            JioHotstar
          </text>
        </svg>
      );

    case 'prime': {
      const svgFallback = (
        <svg viewBox="0 0 100 100" className="w-full h-full bg-white" aria-hidden="true">
          <rect width="100" height="100" fill="#FFFFFF" />
          <text
            x="50"
            y="49"
            textAnchor="middle"
            fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif"
            fontWeight="800"
            fontSize="16.5"
            letterSpacing="-0.5"
          >
            <tspan fill="#00A8E1">prime </tspan>
            <tspan fill="#1B2735">video</tspan>
          </text>
          {/* Iconic Amazon curved arrow smile */}
          <path
            d="M25,57 C39,67.5 59,68 74,57.5"
            fill="none"
            stroke="#00A8E1"
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          <path
            d="M68.5,56.2 L76.2,56.2 L73.4,63.2"
            fill="none"
            stroke="#00A8E1"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
      return repoSrc ? (
        <PlatformIconWithRepoFallback src={repoSrc} alt="Prime Video" fallback={svgFallback} />
      ) : (
        svgFallback
      );
    }

    case 'sonyliv':
      return (
        <img
          src="/ott-icons/sonyliv.png"
          alt="Sony LIV"
          loading="eager"
          decoding="async"
          className="w-full h-full object-cover"
        />
      );

    case 'disney': {
      const svgFallback = (
        <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
          <defs>
            <radialGradient id="disneyRadial" cx="50%" cy="76%" r="72%">
              <stop offset="0%" stopColor="#0E49B5" />
              <stop offset="55%" stopColor="#071F5A" />
              <stop offset="100%" stopColor="#030A22" />
            </radialGradient>
            <linearGradient id="disneyArc" x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor="#0E49B5" stopOpacity="0" />
              <stop offset="45%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#FFFFFF" />
            </linearGradient>
          </defs>
          <rect width="100" height="100" fill="url(#disneyRadial)" />
          {/* Signature Disney+ glow arc */}
          <path
            d="M19,52 C32,26 68,26 83,46"
            fill="none"
            stroke="url(#disneyArc)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <text
            x="43"
            y="66"
            textAnchor="middle"
            fill="#FFFFFF"
            fontFamily="Georgia, 'Times New Roman', serif"
            fontStyle="italic"
            fontWeight="700"
            fontSize="21"
          >
            Disney
          </text>
          <path
            d="M82,53 V65 M76,59 H88"
            stroke="#FFFFFF"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </svg>
      );
      return repoSrc ? (
        <PlatformIconWithRepoFallback src={repoSrc} alt="Disney+" fallback={svgFallback} />
      ) : (
        svgFallback
      );
    }

    case 'zee5':
      return (
        <img
          src="/ott-icons/zee5.png"
          alt="ZEE5"
          loading="eager"
          decoding="async"
          className="w-full h-full object-cover"
        />
      );

    case 'shorttv':
      return (
        <img
          src="/ott-icons/storytv.png"
          alt="Story TV"
          loading="eager"
          decoding="async"
          className="w-full h-full object-cover"
        />
      );

    case 'crunchyroll':
      return (
        <img
          src="/ott-icons/crunchyroll.png"
          alt="Crunchyroll"
          loading="eager"
          decoding="async"
          className="w-full h-full object-cover"
        />
      );

    default:
      return null;
  }
}

const REPEATED_VEGA_VALUES = new Set(['netflixMirror', 'primeMirror', 'disneyMirror']);

export const PlatformRow: React.FC<PlatformRowProps> = ({
  activePlatform,
  onSelectPlatform,
  vegaProviders = [],
  activeVegaProviderValue = null,
  onSelectVegaProvider,
  familyMode = false,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const visiblePlatforms = familyMode
    ? PLATFORMS.filter((p) => !p.adultOnly)
    : PLATFORMS;
  const uniqueVegaProviders = vegaProviders.filter(
    (vp) => !REPEATED_VEGA_VALUES.has(vp.value)
  );

  const scrollByAmount = (dir: -1 | 1) => {
    scrollerRef.current?.scrollBy({ left: dir * 320, behavior: 'smooth' });
  };

  return (
    <div className="relative group/slider w-full">
      <button
        type="button"
        onClick={() => scrollByAmount(-1)}
        aria-label="Scroll providers left"
        className="hidden md:flex opacity-0 group-hover/slider:opacity-100 focus-visible:opacity-100 transition-opacity absolute left-0 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-[#0A0B0E]/90 border border-white/15 text-white items-center justify-center shadow-lg hover:bg-[#171A23]"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      <div
        ref={scrollerRef}
        className="flex items-center gap-3 overflow-x-auto no-scrollbar py-1 scroll-smooth"
      >
        {visiblePlatforms.map((p) => {
          const isActive =
            (Boolean(p.vegaProvider) && activeVegaProviderValue === p.vegaProvider) ||
            (!activeVegaProviderValue && activePlatform === p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectPlatform(isActive ? null : p.id)}
              title={p.label}
              aria-label={`Filter by ${p.label}`}
              aria-pressed={isActive}
              className="group shrink-0 focus-visible:outline-none"
            >
              <span
                className={`block w-16 h-16 md:w-[72px] md:h-[72px] rounded-2xl overflow-hidden transition-all duration-150 ${
                  isActive
                    ? 'ring-2 ring-[#EF1923] scale-[1.03]'
                    : 'ring-1 ring-white/10 group-hover:ring-white/30 group-hover:scale-[1.02]'
                }`}
              >
                <PlatformIcon id={p.id} />
              </span>
            </button>
          );
        })}

        {uniqueVegaProviders.map((vp) => {
          const isActive = activeVegaProviderValue === vp.value;
          return (
            <button
              key={`vega-${vp.value}`}
              type="button"
              onClick={() => onSelectVegaProvider?.(isActive ? null : vp)}
              title={vp.displayName}
              aria-label={`Browse ${vp.displayName}`}
              aria-pressed={isActive}
              className="group shrink-0 focus-visible:outline-none"
            >
              <span
                className={`block w-16 h-16 md:w-[72px] md:h-[72px] rounded-2xl overflow-hidden transition-all duration-150 bg-[#151822] ${
                  isActive
                    ? 'ring-2 ring-[#EF1923] scale-[1.03]'
                    : 'ring-1 ring-white/10 group-hover:ring-white/30 group-hover:scale-[1.02]'
                }`}
              >
                <VegaTileIcon provider={vp} />
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => scrollByAmount(1)}
        aria-label="Scroll providers right"
        className="hidden md:flex opacity-0 group-hover/slider:opacity-100 focus-visible:opacity-100 transition-opacity absolute right-0 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-[#0A0B0E]/90 border border-white/15 text-white items-center justify-center shadow-lg hover:bg-[#171A23]"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
};
