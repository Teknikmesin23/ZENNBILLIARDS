import React from 'react';
import { getGuildEmblem } from '../game/guild.ts';

interface GuildEmblemProps {
  emblemId?: string | null;
  className?: string;
}

export const GuildEmblem: React.FC<GuildEmblemProps> = ({ emblemId, className = 'w-11 h-11' }) => {
  const def = getGuildEmblem(emblemId);
  const gradId = `zenn-guild-grad-${def.id}`;
  const innerId = `zenn-guild-inner-${def.id}`;

  return (
    <svg viewBox="0 0 96 96" fill="none" className={`${className} shrink-0`} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="12" y1="8" x2="84" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={def.trim} />
          <stop offset="50%" stopColor={def.primary} />
          <stop offset="100%" stopColor={def.secondary} />
        </linearGradient>
        <linearGradient id={innerId} x1="48" y1="16" x2="48" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#171922" />
          <stop offset="100%" stopColor="#090b10" />
        </linearGradient>
      </defs>

      {/* Outer Metallic Shield */}
      <path
        d="M48 8L82 22V48C82 68 67.5 82.8 48 89C28.5 82.8 14 68 14 48V22L48 8Z"
        fill={`url(#${gradId})`}
        stroke={def.trim}
        strokeWidth="2.2"
      />
      {/* Inner Obsidian Face */}
      <path
        d="M48 14.5L75.5 26V47.5C75.5 64 63.5 76.2 48 81.6C32.5 76.2 20.5 64 20.5 47.5V26L48 14.5Z"
        fill={`url(#${innerId})`}
        stroke={def.primary}
        strokeOpacity="0.6"
        strokeWidth="1.4"
      />

      {/* Original Vector Center Motif per Emblem */}
      {def.id === 'emblem_lion_sovereign' && (
        <g>
          <path
            d="M31 44L35 30L42 36L48 27L54 36L61 30L65 44L59 61L48 68L37 61L31 44Z"
            fill={def.primary}
            stroke={def.trim}
            strokeWidth="1.5"
          />
          <path d="M40 46L44 43L48 48L52 43L56 46L52 57H44L40 46Z" fill="#0c0f16" />
          <circle cx="43.5" cy="43" r="1.8" fill={def.trim} />
          <circle cx="52.5" cy="43" r="1.8" fill={def.trim} />
        </g>
      )}

      {def.id === 'emblem_crowned_eight' && (
        <g>
          <path d="M35 33L39 24L45 29L48 22L51 29L57 24L61 33H35Z" fill={def.trim} />
          <circle cx="48" cy="52" r="16" fill="#0d0f14" stroke={def.primary} strokeWidth="2.4" />
          <circle cx="48" cy="52" r="7.2" fill="#f8fafc" />
          <text
            x="48"
            y="55.5"
            textAnchor="middle"
            fontSize="10"
            fontWeight="900"
            fill="#090b10"
            fontFamily="sans-serif"
          >
            8
          </text>
        </g>
      )}

      {def.id === 'emblem_obsidian_eagle' && (
        <g>
          <path
            d="M25 38L42 42L48 29L54 42L71 38L60 54L65 65L48 59L31 65L36 54L25 38Z"
            fill={def.primary}
            stroke={def.trim}
            strokeWidth="1.4"
          />
          <path d="M45 45L48 39L51 45L48 54L45 45Z" fill={def.trim} />
        </g>
      )}

      {def.id === 'emblem_twin_cues' && (
        <g>
          <line x1="30" y1="65" x2="66" y2="29" stroke={def.trim} strokeWidth="3.5" strokeLinecap="round" />
          <line x1="66" y1="65" x2="30" y2="29" stroke={def.primary} strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="48" cy="47" r="7" fill={def.secondary} stroke={def.trim} strokeWidth="2" />
          <polygon points="48,42 52,47 48,52 44,47" fill={def.trim} />
        </g>
      )}

      {def.id === 'emblem_sapphire_wolf' && (
        <g>
          <path
            d="M34 31L42 38H54L62 31L66 47L48 67L30 47L34 31Z"
            fill={def.primary}
            stroke={def.trim}
            strokeWidth="1.6"
          />
          <path d="M40 45L45 47L41 51L40 45ZM56 45L51 47L55 51L56 45Z" fill="#082f49" />
          <polygon points="48,54 51,58 48,62 45,58" fill={def.trim} />
        </g>
      )}

      {def.id === 'emblem_diamond_ace' && (
        <g>
          <polygon
            points="48,26 67,48 48,70 29,48"
            fill={def.primary}
            stroke={def.trim}
            strokeWidth="2"
          />
          <polygon points="48,34 59,48 48,62 37,48" fill={def.trim} opacity="0.88" />
          <polygon points="48,41 53,48 48,55 43,48" fill={def.secondary} />
        </g>
      )}

      {def.id === 'emblem_crimson_viper' && (
        <g>
          <path
            d="M35 61C34 50 43 47 49 42C55 37 54 29 46 29C40 29 37 33 38 38"
            stroke={def.primary}
            strokeWidth="5"
            strokeLinecap="round"
          />
          <path
            d="M46 29C54 28 62 33 61 42C60 51 48 54 45 63"
            stroke={def.trim}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="52" cy="34" r="2.2" fill={def.trim} />
        </g>
      )}

      {def.id === 'emblem_onyx_phoenix' && (
        <g>
          <path
            d="M27 40C35 39 42 44 48 31C54 44 61 39 69 40C64 52 57 57 48 67C39 57 32 52 27 40Z"
            fill={def.primary}
            stroke={def.trim}
            strokeWidth="1.6"
          />
          <path d="M44 45L48 37L52 45L48 57L44 45Z" fill={def.secondary} />
        </g>
      )}
    </svg>
  );
};
