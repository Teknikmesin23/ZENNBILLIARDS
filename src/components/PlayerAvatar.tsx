import React, { useEffect, useState } from 'react';
import { isValidCustomAvatarUrl } from '../game/avatarCrop.ts';
import { AVATAR_ASSETS, SHOP_CATALOG } from '../game/constants.ts';
import { isSpecialSvgAvatarId, TierAvatarArtwork } from './TierAvatarArtwork.tsx';

interface PlayerAvatarProps {
  avatarId: string;
  customAvatarUrl?: string;
  frameId?: string;
  username: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
}

const FRAME_STYLES: Record<
  string,
  {
    ringBg: string;
    outerShadow: string;
    badgeBg?: string;
    badgeSymbol?: string;
    animClass?: string;
  }
> = {
  frame_bronze: {
    ringBg: 'linear-gradient(135deg, #d97706 0%, #fef08a 45%, #78350f 100%)',
    outerShadow: '0 0 0 1px rgba(120, 53, 15, 0.35)',
  },
  frame_velvet_club: {
    ringBg: 'linear-gradient(135deg, #991b1b 0%, #fbbf24 48%, #450a0a 100%)',
    outerShadow: '0 0 8px rgba(153, 27, 27, 0.45)',
  },
  frame_emerald_ring: {
    ringBg: 'linear-gradient(135deg, #34d399 0%, #059669 52%, #022c22 100%)',
    outerShadow: '0 0 12px rgba(16, 185, 129, 0.48)',
    badgeBg: '#34d399',
    badgeSymbol: '◆',
  },
  frame_celestial_jade: {
    ringBg: 'linear-gradient(135deg, #fde047 0%, #1e3a8a 48%, #09090b 100%)',
    outerShadow: '0 0 16px rgba(59, 130, 246, 0.55), 0 0 6px rgba(253, 224, 71, 0.45)',
    badgeBg: '#fde047',
    badgeSymbol: '✦',
  },
  frame_silver_crest: {
    ringBg: 'linear-gradient(135deg, #f8fafc 0%, #93c5fd 50%, #475569 100%)',
    outerShadow: '0 0 8px rgba(148, 163, 184, 0.45)',
    badgeBg: '#e2e8f0',
    badgeSymbol: '✦',
  },
  frame_royal_gold: {
    ringBg: 'linear-gradient(135deg, #fef08a 0%, #f59e0b 52%, #78350f 100%)',
    outerShadow: '0 0 12px rgba(245, 158, 11, 0.5)',
    badgeBg: '#facc15',
    badgeSymbol: '★',
  },
  frame_platinum_prism: {
    ringBg: 'linear-gradient(135deg, #ffffff 0%, #38bdf8 48%, #0369a1 100%)',
    outerShadow: '0 0 14px rgba(56, 189, 248, 0.55)',
    badgeBg: '#7dd3fc',
    badgeSymbol: '◆',
  },
  frame_diamond_halo: {
    ringBg: 'linear-gradient(135deg, #e0f2fe 0%, #3b82f6 50%, #1e3a8a 100%)',
    outerShadow: '0 0 16px rgba(59, 130, 246, 0.65)',
    badgeBg: '#bae6fd',
    badgeSymbol: '❖',
    animClass: 'animate-tier-glow-diamond',
  },
  frame_obsidian: {
    ringBg: 'linear-gradient(135deg, #dc2626 0%, #fbbf24 50%, #7f1d1d 100%)',
    outerShadow: '0 2px 12px rgba(220, 38, 38, 0.45)',
    badgeBg: '#dc2626',
    badgeSymbol: '♦',
  },
  frame_master_sovereign: {
    ringBg: 'linear-gradient(135deg, #fde047 0%, #ef4444 50%, #7f1d1d 100%)',
    outerShadow: '0 0 18px rgba(239, 68, 68, 0.65)',
    badgeBg: '#fde047',
    badgeSymbol: '♛',
    animClass: 'animate-tier-glow-master',
  },
  frame_grandmaster_imperial: {
    ringBg: 'conic-gradient(from 0deg, #fef08a 0deg, #f59e0b 75deg, #dc2626 165deg, #ffffff 235deg, #fbbf24 310deg, #fef08a 360deg)',
    outerShadow: '0 0 20px rgba(250, 204, 21, 0.72), 0 0 8px rgba(239, 68, 68, 0.5)',
    badgeBg: '#fef08a',
    badgeSymbol: '♔',
    animClass: 'animate-tier-glow-gm',
  },
};

export const PlayerAvatar: React.FC<PlayerAvatarProps> = ({
  avatarId,
  customAvatarUrl = '',
  frameId = 'frame_bronze',
  username,
  size = 'md',
  online,
}) => {
  const [imgError, setImgError] = useState(false);

  const hasValidCustom = Boolean(customAvatarUrl && isValidCustomAvatarUrl(customAvatarUrl));
  const useTierSvg = !hasValidCustom && isSpecialSvgAvatarId(avatarId);
  const src = hasValidCustom ? customAvatarUrl : AVATAR_ASSETS[avatarId] || AVATAR_ASSETS.avatar_ace;

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const frameItem = SHOP_CATALOG.find((i) => i.id === frameId);
  const frameStyle = FRAME_STYLES[frameId] || {
    ringBg: `linear-gradient(135deg, ${frameItem?.accentColor || '#eab308'}, ${frameItem?.primaryColor || '#1d4ed8'})`,
    outerShadow: '0 0 0 1px rgba(30, 58, 138, 0.3)',
  };

  const dims =
    size === 'sm'
      ? 'w-9 h-9 text-xs p-[2.5px]'
      : size === 'md'
        ? 'w-11 h-11 text-sm p-[3px]'
        : size === 'lg'
          ? 'w-16 h-16 text-lg p-[3.5px]'
          : 'w-20 h-20 text-xl p-[4px]';

  const emblemSize =
    size === 'sm'
      ? 'w-3.5 h-3.5 text-[7px] -top-0.5 -right-0.5'
      : size === 'md'
        ? 'w-4 h-4 text-[8px] -top-0.5 -right-0.5'
        : 'w-5 h-5 text-[10px] -top-1 -right-0.5';

  return (
    <div className="relative inline-flex shrink-0">
      {/* Outer decorative frame ring wraps cleanly OUTSIDE the portrait so the center/face is never covered */}
      <div
        className={`${dims} ${frameStyle.animClass || ''} rounded-full flex items-center justify-center shrink-0`}
        style={{
          background: frameStyle.ringBg,
          boxShadow: frameStyle.outerShadow,
        }}
      >
        <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-[#0e1015] font-bold text-amber-200 ring-1 ring-white/25">
          {useTierSvg ? (
            <TierAvatarArtwork avatarId={avatarId} className="w-full h-full" />
          ) : !imgError && src ? (
            <img
              src={src}
              alt={username}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <span>{username.slice(0, 2).toUpperCase()}</span>
          )}
        </div>
      </div>

      {frameStyle.badgeSymbol && (
        <span
          aria-hidden="true"
          className={`absolute ${emblemSize} rounded-full border border-slate-900/40 flex items-center justify-center font-black shadow-sm pointer-events-none select-none`}
          style={{
            backgroundColor: frameStyle.badgeBg || '#facc15',
            color: frameId === 'frame_obsidian' ? '#fef08a' : '#0f172a',
          }}
        >
          {frameStyle.badgeSymbol}
        </span>
      )}

      {online !== undefined && (
        <span
          aria-label={online ? 'Online' : 'Offline'}
          className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0e1015] ${
            online ? 'bg-sky-400' : 'bg-zinc-600'
          }`}
        />
      )}
    </div>
  );
};
