import React from 'react';
import {
  Clock,
  PowerOff,
  RefreshCw,
  Send,
  Wrench,
} from 'lucide-react';
import type { ServerMaintenanceStatus } from '../types';

interface MaintenanceScreenProps {
  status: ServerMaintenanceStatus;
  onRetryCheck: () => void;
}

function openSupportLink(url: string) {
  const safeUrl =
    url.startsWith('https://') || url.startsWith('http://') || url.startsWith('tg:')
      ? url
      : 'https://t.me/NetFlex_in';
  try {
    if (window.NetflexAndroid?.openExternalUrl?.(safeUrl)) return;
  } catch {
    // fallback below
  }
  try {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  } catch {
    window.location.href = safeUrl;
  }
}

export const MaintenanceScreen: React.FC<MaintenanceScreenProps> = ({
  status,
  onRetryCheck,
}) => {
  const isShutdown = status.mode === 'shutdown' || status.shutdown;
  const telegramUrl = status.telegram?.channelUrl || 'https://t.me/NetFlex_in';
  const telegramHandle = status.telegram?.channelHandle || '@NetFlex_in';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="maintenance-popup-title"
      className="min-h-screen bg-[#0A0B0E] text-white flex flex-col items-center justify-center p-5 relative overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[min(90vw,540px)] h-[min(90vw,540px)] rounded-full opacity-35"
        style={{
          background:
            'radial-gradient(circle, rgba(229,9,20,0.22) 0%, rgba(229,9,20,0.04) 55%, rgba(0,0,0,0) 75%)',
        }}
      />

      <div className="relative z-10 w-full max-w-lg rounded-2xl bg-[#12141C] border border-white/12 p-7 sm:p-9 shadow-2xl space-y-6 text-center">
        <div className="flex items-center justify-center gap-2.5">
          <img
            src="/netflex-logo.png"
            alt="Netflex"
            className="w-9 h-9 rounded-lg object-cover"
          />
          <span className="font-display text-2xl font-black tracking-tight">
            Net<span className="text-[#E50914]">flex</span>
          </span>
        </div>

        <div
          className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto ${
            isShutdown
              ? 'bg-[#E50914]/15 border-[#E50914]/35 text-[#E50914]'
              : 'bg-amber-500/15 border-amber-500/35 text-amber-400'
          }`}
        >
          {isShutdown ? <PowerOff className="w-7 h-7" /> : <Wrench className="w-7 h-7" />}
        </div>

        <div className="space-y-2.5">
          <p
            className={`text-xs font-semibold tracking-wide ${
              isShutdown ? 'text-[#E50914]' : 'text-amber-400'
            }`}
          >
            {isShutdown ? 'Server Stopped by Administrator' : 'Server Under Maintenance'}
          </p>
          <h1
            id="maintenance-popup-title"
            className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight text-balance"
          >
            {status.title ||
              (isShutdown ? 'Server Temporarily Stopped' : 'Scheduled Maintenance')}
          </h1>
          <p className="text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
            {status.message ||
              (isShutdown
                ? 'Netflex servers have been stopped by the administrator. Please check back later.'
                : 'We are upgrading our streaming servers to deliver faster, smoother playback. Please check back shortly.')}
          </p>
        </div>

        {status.etaText && (
          <div className="rounded-xl bg-[#0B0D12] border border-white/8 px-4 py-3 inline-flex items-center justify-center gap-2 text-xs font-semibold text-zinc-200">
            <Clock className="w-4 h-4 text-[#E50914]" />
            <span>{status.etaText}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onRetryCheck}
            className="w-full sm:w-auto min-h-[44px] px-6 rounded-xl bg-[#E50914] hover:bg-[#D6151E] text-xs font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Check Server Status</span>
          </button>

          <button
            type="button"
            onClick={() => openSupportLink(telegramUrl)}
            className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#1A1D27] hover:bg-[#232735] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Send className="w-4 h-4 text-[#38BDF8]" />
            <span>Telegram {telegramHandle}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
