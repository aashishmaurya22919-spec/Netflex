import React, { useEffect, useRef, useState } from 'react';

interface NetflexIntroProps {
  onDone: () => void;
}

const INTRO_LOGO_SRC = '/netflex-logo.png';

export const NetflexIntro: React.FC<NetflexIntroProps> = ({ onDone }) => {
  const finishedRef = useRef(false);
  const [exiting, setExiting] = useState(false);

  const finishIntro = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    setTimeout(() => {
      onDone();
    }, 320);
  };

  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const durationMs = reducedMotion ? 500 : 1350;

    const timer = setTimeout(finishIntro, durationMs);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  return (
    <div
      onClick={finishIntro}
      role="presentation"
      className={`fixed inset-0 z-[100] w-full h-[100dvh] bg-black flex flex-col items-center justify-center overflow-hidden select-none transition-opacity duration-300 ease-out ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Ambient crimson cinema aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[min(86vw,440px)] h-[min(86vw,440px)] rounded-full animate-netflex-aura"
        style={{
          background:
            'radial-gradient(circle, rgba(229,9,20,0.34) 0%, rgba(160,6,14,0.12) 48%, rgba(0,0,0,0) 74%)',
        }}
      />

      {/* Centered Netflex Logo + Specular Sweep */}
      <div className="relative flex flex-col items-center justify-center animate-netflex-logo">
        <div className="relative w-48 h-48 sm:w-56 sm:h-56 md:w-64 md:h-64 overflow-hidden rounded-[22%]">
          <img
            src={INTRO_LOGO_SRC}
            alt="Netflex"
            decoding="sync"
            fetchPriority="high"
            className="w-full h-full object-contain pointer-events-none select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent animate-netflex-sheen"
          />
        </div>

        {/* Sleek loading progress sweep */}
        <div
          aria-hidden="true"
          className="mt-6 w-36 sm:w-44 h-[2px] rounded-full bg-white/10 overflow-hidden"
        >
          <div className="w-full h-full rounded-full bg-gradient-to-r from-[#9E060E] via-[#FF2432] to-[#E50914] animate-netflex-bar" />
        </div>
      </div>
    </div>
  );
};
