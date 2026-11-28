import React from 'react';
import { getRankFromPoints, RANK_STEPS } from '../game/rank.ts';
import type { RankTier } from '../game/types.ts';
import { t, type Language } from '../services/i18n.ts';

interface RankBadgeProps {
  rankPoints?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showPoints?: boolean;
  showProgress?: boolean;
  language?: Language;
  className?: string;
}

export const TIER_VISUALS: Record<
  RankTier,
  {
    primary: string;
    secondary: string;
    trim: string;
    pillBg: string;
    pillBorder: string;
    pillText: string;
    barFill: string;
  }
> = {
  Silver: {
    primary: '#94a3b8',
    secondary: '#475569',
    trim: '#f1f5f9',
    pillBg: 'bg-zinc-900/90',
    pillBorder: 'border-zinc-400/40',
    pillText: 'text-zinc-200',
    barFill: 'bg-zinc-400',
  },
  Gold: {
    primary: '#f59e0b',
    secondary: '#b45309',
    trim: '#fef08a',
    pillBg: 'bg-amber-950/55',
    pillBorder: 'border-amber-400/45',
    pillText: 'text-amber-200',
    barFill: 'bg-amber-400',
  },
  Platinum: {
    primary: '#38bdf8',
    secondary: '#0369a1',
    trim: '#e0f2fe',
    pillBg: 'bg-sky-950/55',
    pillBorder: 'border-sky-400/45',
    pillText: 'text-sky-200',
    barFill: 'bg-sky-400',
  },
  Diamond: {
    primary: '#60a5fa',
    secondary: '#1d4ed8',
    trim: '#e0f2fe',
    pillBg: 'bg-blue-950/60',
    pillBorder: 'border-blue-400/45',
    pillText: 'text-blue-200',
    barFill: 'bg-blue-400',
  },
  Master: {
    primary: '#ef4444',
    secondary: '#7f1d1d',
    trim: '#fde047',
    pillBg: 'bg-red-950/60',
    pillBorder: 'border-red-500/45',
    pillText: 'text-red-200',
    barFill: 'bg-gradient-to-r from-red-500 to-amber-400',
  },
  Grandmaster: {
    primary: '#fbbf24',
    secondary: '#991b1b',
    trim: '#fffbeb',
    pillBg: 'bg-gradient-to-r from-red-950/80 via-amber-950/75 to-red-950/80',
    pillBorder: 'border-amber-300/60',
    pillText: 'text-amber-200',
    barFill: 'bg-gradient-to-r from-amber-300 via-yellow-200 to-red-500',
  },
};

export const RankShieldIcon: React.FC<{ tier: RankTier; className?: string }> = ({ tier, className = 'w-4 h-4' }) => {
  const vis = TIER_VISUALS[tier];
  return (
    <svg viewBox="0 0 24 24" fill="none" className={`${className} shrink-0`} aria-hidden="true">
      <path
        d="M12 2L20 5.5V11.8C20 16.6 16.6 20.6 12 22C7.4 20.6 4 16.6 4 11.8V5.5L12 2Z"
        fill={vis.primary}
        stroke={vis.secondary}
        strokeWidth="1.6"
      />
      <path
        d="M12 4.3L17.8 6.9V11.6C17.8 15.2 15.3 18.3 12 19.5C8.7 18.3 6.2 15.2 6.2 11.6V6.9L12 4.3Z"
        fill={vis.secondary}
        opacity="0.28"
      />
      {tier === 'Grandmaster' ? (
        <>
          <path
            d="M6.8 15.2L8.2 8.8L10.8 11.2L12 7.2L13.2 11.2L15.8 8.8L17.2 15.2H6.8Z"
            fill={vis.trim}
          />
          <circle cx="12" cy="13.1" r="1.2" fill={vis.secondary} />
        </>
      ) : tier === 'Master' ? (
        <path
          d="M7.5 14.5L8.6 9.2L11.2 11.4L12 8.2L12.8 11.4L15.4 9.2L16.5 14.5H7.5Z"
          fill={vis.trim}
        />
      ) : tier === 'Diamond' ? (
        <path d="M12 7L16.2 11.5L12 16.8L7.8 11.5L12 7Z" fill={vis.trim} />
      ) : (
        <path
          d="M12 7.2L13.4 10.2L16.6 10.6L14.2 12.8L14.8 16L12 14.4L9.2 16L9.8 12.8L7.4 10.6L10.6 10.2L12 7.2Z"
          fill={vis.trim}
        />
      )}
    </svg>
  );
};

export const RankEmblem: React.FC<{ tier: RankTier; className?: string }> = ({
  tier,
  className = 'w-28 h-28',
}) => {
  const vis = TIER_VISUALS[tier];
  const gradId = `zenn-crest-${tier.toLowerCase()}`;
  const innerGradId = `zenn-crest-inner-${tier.toLowerCase()}`;

  return (
    <svg viewBox="0 0 120 120" fill="none" className={`${className} shrink-0`} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="20" y1="10" x2="100" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={vis.trim} />
          <stop offset="45%" stopColor={vis.primary} />
          <stop offset="100%" stopColor={vis.secondary} />
        </linearGradient>
        <linearGradient id={innerGradId} x1="60" y1="18" x2="60" y2="102" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1b1e28" />
          <stop offset="100%" stopColor="#090b10" />
        </linearGradient>
      </defs>

      {/* Outer Ornamental Wings */}
      <path
        d="M14 42L32 34V54L18 60L14 42ZM106 42L88 34V54L102 60L106 42Z"
        fill={vis.secondary}
        opacity="0.72"
      />
      <path
        d="M20 65L33 60V74L23 78L20 65ZM100 65L87 60V74L97 78L100 65Z"
        fill={vis.primary}
        opacity="0.45"
      />

      {/* Top Crown Accent */}
      <path
        d="M44 20L52 10L60 17L68 10L76 20H44Z"
        fill={tier === 'Grandmaster' || tier === 'Master' || tier === 'Gold' ? '#fbbf24' : vis.trim}
        opacity={tier === 'Silver' ? 0.5 : 0.95}
      />

      {/* Primary Shield Chassis */}
      <path
        d="M60 16L96 31V60.5C96 84 80.5 101.8 60 109C39.5 101.8 24 84 24 60.5V31L60 16Z"
        fill={`url(#${gradId})`}
        stroke={vis.trim}
        strokeWidth="2.2"
      />
      <path
        d="M60 23.5L89 35.8V59.8C89 79.4 76.4 94.3 60 100.5C43.6 94.3 31 79.4 31 59.8V35.8L60 23.5Z"
        fill={`url(#${innerGradId})`}
        stroke={vis.primary}
        strokeOpacity="0.65"
        strokeWidth="1.5"
      />

      {/* Subtle Billiard Cue Crossbars inside Shield */}
      <path
        d="M39 81L81 39M81 81L39 39"
        stroke={vis.primary}
        strokeOpacity="0.22"
        strokeWidth="2.4"
        strokeLinecap="round"
      />

      {/* Center Rank Motif */}
      {tier === 'Grandmaster' ? (
        <g>
          <path
            d="M39 71L45 45L55 55L60 39L65 55L75 45L81 71H39Z"
            fill={vis.trim}
            stroke={vis.primary}
            strokeWidth="1.5"
          />
          <polygon points="60,55 66,62 60,69 54,62" fill="#ef4444" />
        </g>
      ) : tier === 'Master' ? (
        <g>
          <path
            d="M41 70L47 47L55.5 56L60 42L64.5 56L73 47L79 70H41Z"
            fill={vis.trim}
            stroke={vis.primary}
            strokeWidth="1.5"
          />
          <circle cx="60" cy="63" r="3.5" fill={vis.primary} />
        </g>
      ) : tier === 'Diamond' ? (
        <g>
          <polygon
            points="60,37 78,58 60,82 42,58"
            fill={vis.primary}
            stroke={vis.trim}
            strokeWidth="2"
          />
          <polygon points="60,44 70,58 60,74 50,58" fill={vis.trim} opacity="0.82" />
        </g>
      ) : tier === 'Platinum' ? (
        <g>
          <polygon
            points="60,38 76,58 60,79 44,58"
            fill={vis.secondary}
            stroke={vis.trim}
            strokeWidth="2"
          />
          <polygon points="60,46 69,58 60,71 51,58" fill={vis.trim} />
        </g>
      ) : (
        <path
          d="M60 39L65.8 51.6L79.5 53.3L69.4 62.7L72 76.2L60 69.5L48 76.2L50.6 62.7L40.5 53.3L54.2 51.6L60 39Z"
          fill={vis.trim}
          stroke={vis.primary}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
};

export const RankBadge: React.FC<RankBadgeProps> = ({
  rankPoints = 0,
  size = 'sm',
  showPoints = false,
  showProgress = false,
  language = 'en',
  className = '',
}) => {
  const rank = getRankFromPoints(rankPoints);
  const nextStep = !rank.isMaxRank ? RANK_STEPS[rank.index + 1] : undefined;
  const vis = TIER_VISUALS[rank.tier];

  if (showProgress) {
    return (
      <div className={`rounded-2xl border ${vis.pillBorder} ${vis.pillBg} p-3 space-y-2 ${className}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <RankShieldIcon tier={rank.tier} className={size === 'lg' ? 'w-7 h-7' : 'w-5 h-5'} />
            <div className="min-w-0">
              <div className={`font-display font-black leading-tight ${vis.pillText} ${size === 'lg' ? 'text-base' : 'text-sm'}`}>
                {rank.label}
              </div>
              <div className="text-[11px] font-mono-tabular text-zinc-400">
                {rank.points.toLocaleString()} RP
              </div>
            </div>
          </div>
          {nextStep ? (
            <div className="text-right shrink-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {nextStep.label}
              </div>
              <div className="text-[11px] font-mono-tabular font-semibold text-amber-300">
                {rank.pointsToNext} {t(language, 'pointsToNextRank')}
              </div>
            </div>
          ) : (
            <span className="text-[10px] font-bold uppercase tracking-wider text-red-200 bg-red-950/60 border border-red-400/35 px-2 py-0.5 rounded-lg">
              {t(language, 'maxDivisionReached')}
            </span>
          )}
        </div>
        <div className="w-full h-2 rounded-full bg-[#090a0d] border border-white/10 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${vis.barFill}`}
            style={{ width: `${rank.progressPct}%` }}
          />
        </div>
      </div>
    );
  }

  const sizeClasses =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[10px] gap-1 rounded-md'
      : size === 'md'
        ? 'px-2.5 py-1 text-xs gap-1.5 rounded-xl'
        : size === 'lg'
          ? 'px-3 py-1.5 text-sm gap-2 rounded-xl'
          : 'px-2 py-0.5 text-[11px] gap-1 rounded-lg';

  const iconSize = size === 'xs' ? 'w-3 h-3' : size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5';

  return (
    <span
      className={`inline-flex items-center font-bold border ${vis.pillBg} ${vis.pillBorder} ${vis.pillText} ${sizeClasses} ${className}`}
    >
      <RankShieldIcon tier={rank.tier} className={iconSize} />
      <span className="whitespace-nowrap">{rank.label}</span>
      {showPoints && (
        <span className="font-mono-tabular opacity-80 whitespace-nowrap">
          {rank.points.toLocaleString()} RP
        </span>
      )}
    </span>
  );
};
