import React from 'react';
import { getProfileBackground } from '../game/backgrounds.ts';

interface ProfileBackgroundLayerProps {
  backgroundId?: string | null;
  variant?: 'plate' | 'card' | 'swatch' | 'hero';
  scrim?: boolean;
  className?: string;
}

export const ProfileBackgroundLayer: React.FC<ProfileBackgroundLayerProps> = ({
  backgroundId,
  variant = 'card',
  scrim = false,
  className = '',
}) => {
  const bg = getProfileBackground(backgroundId);
  const isImperial = bg.id === 'bg_grandmaster';
  const isMaster = bg.id === 'bg_master';
  const isCrystal = bg.id === 'bg_diamond';

  return (
    <div
      aria-hidden="true"
      data-bg-id={bg.id}
      className={`pointer-events-none select-none overflow-hidden zenn-bg-surface ${bg.cssClass} ${className}`}
    >
      {/* Subtle geometric accent per tier */}
      {(isImperial || isMaster) && (
        <div
          className="absolute inset-0 z-[2] opacity-75"
          style={{
            backgroundImage: isImperial
              ? 'radial-gradient(circle at 86% 24%, rgba(253, 224, 71, 0.34) 0%, transparent 48%), radial-gradient(circle at 12% 88%, rgba(220, 38, 38, 0.3) 0%, transparent 45%)'
              : 'radial-gradient(circle at 86% 22%, rgba(248, 113, 113, 0.32) 0%, transparent 48%)',
          }}
        />
      )}

      {isCrystal && variant !== 'plate' && (
        <div
          className="absolute inset-0 z-[2] opacity-55"
          style={{
            backgroundImage:
              'linear-gradient(125deg, transparent 28%, rgba(191, 219, 254, 0.22) 38%, transparent 48%)',
          }}
        />
      )}

      {/* Subtle brass/tier hairline rim on the inside edge */}
      <div
        className="absolute inset-0 z-[3] rounded-[inherit]"
        style={{
          boxShadow: `inset 0 0 0 1px ${bg.accentHex}52, inset 0 1px 0 rgba(255, 255, 255, 0.16)`,
        }}
      />

      {/* Contrast scrim when rendering behind text/avatar/stats */}
      {scrim && (
        <div
          className={
            variant === 'plate'
              ? 'absolute inset-0 z-[4] bg-gradient-to-r from-[#06070a]/50 via-[#06070a]/22 to-[#06070a]/38'
              : variant === 'swatch'
                ? 'absolute inset-0 z-[4] bg-gradient-to-t from-[#06070a]/55 via-transparent to-[#06070a]/25'
                : variant === 'hero'
                  ? 'absolute inset-0 z-[4] bg-gradient-to-t from-[#06070a]/62 via-[#06070a]/16 to-[#06070a]/25'
                  : 'absolute inset-0 z-[4] bg-gradient-to-r from-[#06070a]/52 via-[#06070a]/18 to-[#06070a]/34'
          }
        />
      )}
    </div>
  );
};
