import React from 'react';
import { Download, Sparkles, X } from 'lucide-react';
import type { UpdatePopupConfig } from '../types';
import { resolveRemoteAssetUrl } from '../lib/remoteControl';

interface UpdatePopupModalProps {
  config: UpdatePopupConfig;
  onDismiss: () => void;
}

function triggerUpdateDownload(rawUrl: string) {
  const resolved = resolveRemoteAssetUrl(rawUrl || 'https://netflexappq.blogspot.com/?m=1');
  if (!resolved) return;
  try {
    if (window.NetflexAndroid?.openExternalUrl?.(resolved)) {
      return;
    }
  } catch {
    // fallback below
  }
  try {
    const a = document.createElement('a');
    a.href = resolved;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    window.location.href = resolved;
  }
}

export const UpdatePopupModal: React.FC<UpdatePopupModalProps> = ({
  config,
  onDismiss,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="netflex-update-title"
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="relative w-full max-w-md rounded-2xl bg-[#12141C] border border-white/12 p-6 sm:p-7 shadow-2xl space-y-5 text-center">
        {!config.forceUpdate && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close update notice"
            className="absolute top-4 right-4 w-10 h-10 rounded-xl bg-white/5 hover:bg-white/12 text-zinc-400 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="w-14 h-14 rounded-2xl bg-[#EF1923]/15 border border-[#EF1923]/35 text-[#EF1923] flex items-center justify-center mx-auto">
          <Sparkles className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#EF1923] tabular-nums">
            {config.forceUpdate ? 'Update Required' : 'Update Available'} · v{config.version || '3.0.0'}
          </p>
          <h2
            id="netflex-update-title"
            className="font-display text-2xl font-bold text-white leading-tight text-balance"
          >
            {config.title || (config.forceUpdate ? 'Update Required to Continue' : 'New Netflex Update Available')}
          </h2>
          <p className="text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
            {config.message ||
              (config.forceUpdate
                ? 'This older version of the app is no longer supported. Please update to the latest version to continue.'
                : 'A new update is available with improved providers, smoother playback, and important fixes.')}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => triggerUpdateDownload(config.downloadUrl)}
            className="flex-1 min-h-[46px] px-5 rounded-xl bg-[#EF1923] hover:bg-[#D6151E] text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Update Now</span>
          </button>

          {!config.forceUpdate && (
            <button
              type="button"
              onClick={onDismiss}
              className="sm:w-28 min-h-[46px] px-4 rounded-xl bg-[#1A1D27] hover:bg-[#232735] border border-white/10 text-sm font-semibold text-zinc-200 transition-colors"
            >
              Later
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
