import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'header'
            ? 'h-9 px-3.5 rounded-lg bg-[#1A1D27] hover:bg-[#232734] border border-white/12 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0'
            : 'h-11 px-5 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap'
        }
      >
        <Download className="w-3.5 h-3.5" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS || variant === 'card') {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={
            variant === 'header'
              ? 'h-9 px-3.5 rounded-lg bg-[#1A1D27] hover:bg-[#232734] border border-white/12 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0'
              : 'h-11 px-5 rounded-xl bg-[#1C202B] hover:bg-[#252A38] border border-white/12 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap'
          }
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>{isIOS ? 'Install on iOS' : 'How to Install App'}</span>
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowGuide(false);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl bg-[#14161D] border border-white/12 p-6 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-lg font-bold text-white">
                  Install Netflex App
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install guide"
                  className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {isIOS ? (
                <ol className="mt-3 space-y-2 text-sm text-zinc-300 list-decimal list-inside">
                  <li>
                    Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                  </li>
                  <li>
                    Scroll down and select <strong>Add to Home Screen</strong>.
                  </li>
                  <li>
                    Tap <strong>Add</strong> to launch Netflex full-screen.
                  </li>
                </ol>
              ) : (
                <ol className="mt-3 space-y-2 text-sm text-zinc-300 list-decimal list-inside">
                  <li>
                    Open this page in <strong>Android Chrome</strong> or desktop
                    Chrome/Edge.
                  </li>
                  <li>
                    Tap the browser menu (⋮) and choose{' '}
                    <strong>Install app</strong> /{' '}
                    <strong>Add to Home screen</strong>.
                  </li>
                  <li>
                    Or open <strong>Settings → Android APK &amp; Install</strong>{' '}
                    to export an APK build script or generate via PWABuilder.
                  </li>
                </ol>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full h-10 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-xs font-semibold text-white"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
