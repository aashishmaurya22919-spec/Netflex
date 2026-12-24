import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, Lock, Send } from 'lucide-react';
import type { TelegramJoinConfig } from '../types';

interface TelegramJoinModalProps {
  config: TelegramJoinConfig;
  onConfirmJoined: () => void;
}

export function openTelegramExternal(url: string) {
  const safeUrl =
    url.startsWith('https://') || url.startsWith('http://') || url.startsWith('tg:')
      ? url
      : 'https://t.me/NetFlex_in';
  try {
    if (window.NetflexAndroid?.openExternalUrl?.(safeUrl)) {
      return;
    }
  } catch {
    // fallback below
  }
  try {
    const a = document.createElement('a');
    a.href = safeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    window.location.href = safeUrl;
  }
}

export const TelegramJoinModal: React.FC<TelegramJoinModalProps> = ({
  config,
  onConfirmJoined,
}) => {
  const [hasClickedJoin, setHasClickedJoin] = useState(false);

  const channelUrl = config.channelUrl || 'https://t.me/NetFlex_in';
  const channelHandle = config.channelHandle || '@NetFlex_in';

  const handleJoinClick = () => {
    setHasClickedJoin(true);
    openTelegramExternal(channelUrl);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="telegram-join-title"
      className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#12141C] border border-white/12 p-6 sm:p-7 shadow-2xl space-y-5 text-center">
        <div className="flex items-center justify-center gap-2.5">
          <img
            src="/netflex-logo.png"
            alt="Netflex"
            className="w-8 h-8 rounded-lg object-cover"
          />
          <span className="font-display text-xl font-black tracking-tight text-white">
            Net<span className="text-[#E50914]">flex</span>
          </span>
        </div>

        <div className="w-14 h-14 rounded-2xl bg-[#229ED9]/18 border border-[#229ED9]/40 text-[#38BDF8] flex items-center justify-center mx-auto">
          <Send className="w-7 h-7 -translate-x-0.5 translate-y-0.5" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-wide text-[#38BDF8]">
            Daily Official Channel
          </p>
          <h2
            id="telegram-join-title"
            className="font-display text-2xl font-bold text-white leading-tight text-balance"
          >
            {config.title || 'Join Official Netflex Telegram'}
          </h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            {config.message ||
              'Join our official Telegram channel @NetFlex_in to unlock Netflex and receive latest server links, movie alerts, and app updates.'}
          </p>
        </div>

        <div className="rounded-xl bg-[#0B0D12] border border-white/10 px-4 py-3 flex items-center justify-between gap-3 text-left">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              Official Channel · {channelHandle}
            </div>
            <div className="text-xs font-mono text-zinc-400 truncate">
              {channelUrl}
            </div>
          </div>
          <ExternalLink className="w-4 h-4 text-[#38BDF8] shrink-0" />
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={handleJoinClick}
            className="w-full min-h-[46px] px-5 rounded-xl bg-[#229ED9] hover:bg-[#1B8CC2] text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Send className="w-4 h-4" />
            <span>Join {channelHandle} on Telegram</span>
          </button>

          <button
            type="button"
            disabled={!hasClickedJoin}
            onClick={onConfirmJoined}
            className={`w-full min-h-[46px] px-5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
              hasClickedJoin
                ? 'bg-[#EF1923] hover:bg-[#D6151E] text-white'
                : 'bg-[#1A1D27] border border-white/10 text-zinc-500 cursor-not-allowed'
            }`}
          >
            {hasClickedJoin ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            <span>
              {hasClickedJoin
                ? "I've Joined · Enter Netflex"
                : 'Tap Join Channel First to Continue'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
