import React from 'react';

export const TIER_AVATAR_IDS = [
  'avatar_tier_silver',
  'avatar_tier_gold',
  'avatar_tier_platinum',
  'avatar_tier_diamond',
  'avatar_tier_master',
  'avatar_tier_grandmaster',
] as const;

export const LEVEL_AVATAR_IDS = [
  'avatar_level_25',
  'avatar_level_50',
  'avatar_level_75',
  'avatar_level_100',
] as const;

export type TierAvatarId = (typeof TIER_AVATAR_IDS)[number];
export type LevelAvatarId = (typeof LEVEL_AVATAR_IDS)[number];

export function isTierAvatarId(id?: string): id is TierAvatarId {
  return Boolean(id && (TIER_AVATAR_IDS as readonly string[]).includes(id));
}

export function isLevelAvatarId(id?: string): id is LevelAvatarId {
  return Boolean(id && (LEVEL_AVATAR_IDS as readonly string[]).includes(id));
}

export function isSpecialSvgAvatarId(id?: string): boolean {
  return isTierAvatarId(id) || isLevelAvatarId(id);
}

interface TierAvatarArtworkProps {
  avatarId: string;
  className?: string;
}

export const TierAvatarArtwork: React.FC<TierAvatarArtworkProps> = ({
  avatarId,
  className = 'w-full h-full',
}) => {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');

  switch (avatarId) {
    case 'avatar_level_25':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="24%" r="78%">
              <stop offset="0%" stopColor="#065f46" />
              <stop offset="56%" stopColor="#071d17" />
              <stop offset="100%" stopColor="#040807" />
            </radialGradient>
            <linearGradient id={`eme-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a7f3d0" />
              <stop offset="48%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#047857" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          <polygon points="60,8 104,34 104,86 60,112 16,86 16,34" fill="none" stroke="#34d399" strokeOpacity="0.34" strokeWidth="1.4" />
          {/* Emerald Vanguard Coat */}
          <path d="M16 118 C21 84, 40 76, 60 76 C80 76, 99 84, 104 118 Z" fill="#071511" stroke={`url(#eme-${uid})`} strokeWidth="1.5" />
          <path d="M46 77 L60 106 L74 77 Z" fill="#030b09" />
          <polygon points="56.5,80 63.5,80 61.5,105 58.5,105" fill={`url(#eme-${uid})`} />
          {/* Head + Sleek Emerald Shades + Fedora */}
          <ellipse cx="60" cy="54" rx="15" ry="17" fill="#0c261f" stroke="#6ee7b7" strokeOpacity="0.55" strokeWidth="1.3" />
          <polygon points="45,49 75,49 72,54 48,54" fill="#040b09" stroke="#34d399" strokeWidth="1.1" />
          <path d="M33 43 Q60 33 87 43 Q60 47 33 43 Z" fill="#05130f" stroke={`url(#eme-${uid})`} strokeWidth="1.3" />
          <path d="M42 41 L48 23 Q60 19 72 23 L78 41 Z" fill="#091f19" stroke={`url(#eme-${uid})`} strokeWidth="1.4" />
          <rect x="43" y="36" width="34" height="3.5" rx="1.5" fill={`url(#eme-${uid})`} />
          {/* Faceted Emerald Emblem */}
          <polygon points="89,75 99,85 89,99 79,85" fill={`url(#eme-${uid})`} stroke="#ecfdf5" strokeWidth="1.2" />
          <text x="89" y="90" textAnchor="middle" fill="#022c22" fontSize="8" fontWeight="900">25</text>
        </svg>
      );

    case 'avatar_level_50':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#92400e" />
              <stop offset="52%" stopColor="#260c10" />
              <stop offset="100%" stopColor="#080406" />
            </radialGradient>
            <linearGradient id={`sov-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="45%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b91c1c" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          <circle cx="60" cy="56" r="48" fill="none" stroke="#fbbf24" strokeOpacity="0.4" strokeWidth="1.6" />
          <circle cx="60" cy="56" r="41" fill="none" stroke="#f87171" strokeOpacity="0.28" strokeWidth="1" strokeDasharray="5 4" />
          {/* Royal Sovereign Suit */}
          <path d="M14 118 C20 82, 39 74, 60 74 C81 74, 100 82, 106 118 Z" fill="#1b0a0d" stroke={`url(#sov-${uid})`} strokeWidth="1.8" />
          <path d="M45 75 L60 107 L75 75 Z" fill="#0d0507" />
          <polygon points="56,78 64,78 62,107 58,107" fill="#fbbf24" stroke="#7f1d1d" strokeWidth="0.6" />
          {/* Head & Gold Crowned Fedora */}
          <ellipse cx="60" cy="53" rx="15" ry="17" fill="#2c1215" stroke="#fcd34d" strokeOpacity="0.68" strokeWidth="1.3" />
          <polygon points="44,48 76,48 72,54 48,54" fill="#090405" stroke="#fbbf24" strokeWidth="1.2" />
          <path d="M39 40 L44 22 L53 31 L60 17 L67 31 L76 22 L81 40 Z" fill={`url(#sov-${uid})`} stroke="#fef3c7" strokeWidth="1.2" />
          {/* Royal Sovereign 9-Ball Seal */}
          <circle cx="89" cy="87" r="12" fill="#450a0a" stroke="#fbbf24" strokeWidth="1.8" />
          <text x="89" y="90.5" textAnchor="middle" fill="#fef08a" fontSize="9.5" fontWeight="900">50</text>
        </svg>
      );

    case 'avatar_level_75':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#1e40af" />
              <stop offset="52%" stopColor="#0a122e" />
              <stop offset="100%" stopColor="#040712" />
            </radialGradient>
            <linearGradient id={`cel-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="40%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#6366f1" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          {/* Celestial Starlight Halo */}
          <circle cx="60" cy="56" r="49" fill="none" stroke={`url(#cel-${uid})`} strokeOpacity="0.55" strokeWidth="1.8" />
          <polygon points="60,10 102,34 102,80 60,104 18,80 18,34" fill="none" stroke="#7dd3fc" strokeOpacity="0.28" strokeWidth="1.1" />
          <line x1="20" y1="22" x2="100" y2="94" stroke="#7dd3fc" strokeOpacity="0.34" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="100" y1="22" x2="20" y2="94" stroke="#7dd3fc" strokeOpacity="0.34" strokeWidth="2.2" strokeLinecap="round" />
          {/* Monarch Coat */}
          <path d="M13 118 C19 82, 39 74, 60 74 C81 74, 101 82, 107 118 Z" fill="#09112b" stroke={`url(#cel-${uid})`} strokeWidth="1.8" />
          <path d="M45 75 L60 108 L75 75 Z" fill="#040917" />
          <polygon points="56,78 64,78 61.5,108 58.5,108" fill={`url(#cel-${uid})`} />
          {/* Head + Celestial Visor + Starlight Crown */}
          <ellipse cx="60" cy="54" rx="15" ry="17" fill="#0f1d45" stroke="#bae6fd" strokeOpacity="0.72" strokeWidth="1.4" />
          <polygon points="44,49 76,49 72,55 48,55" fill="#020612" stroke="#38bdf8" strokeWidth="1.3" />
          <path d="M36 40 L43 20 L52 30 L60 14 L68 30 L77 20 L84 40 Z" fill={`url(#cel-${uid})`} stroke="#f0f9ff" strokeWidth="1.2" />
          <circle cx="60" cy="25" r="2.6" fill="#fde047" />
          {/* Celestial 75 Crest */}
          <polygon points="89,73 101,85 89,99 77,85" fill={`url(#cel-${uid})`} stroke="#ffffff" strokeWidth="1.4" />
          <text x="89" y="89" textAnchor="middle" fill="#082f49" fontSize="8.5" fontWeight="900">75</text>
        </svg>
      );

    case 'avatar_level_100':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#ca8a04" />
              <stop offset="42%" stopColor="#1b281c" />
              <stop offset="100%" stopColor="#050607" />
            </radialGradient>
            <linearGradient id={`zen-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="30%" stopColor="#fde047" />
              <stop offset="65%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          {/* Eternal Zenith Double Orbital Sunburst */}
          <circle cx="60" cy="56" r="51" fill="none" stroke={`url(#zen-${uid})`} strokeWidth="2.4" />
          <circle cx="60" cy="56" r="44" fill="none" stroke="#fef08a" strokeOpacity="0.52" strokeWidth="1.2" strokeDasharray="3 3" />
          <line x1="18" y1="20" x2="102" y2="96" stroke="#fde047" strokeOpacity="0.55" strokeWidth="3" strokeLinecap="round" />
          <line x1="102" y1="20" x2="18" y2="96" stroke="#34d399" strokeOpacity="0.48" strokeWidth="3" strokeLinecap="round" />
          {/* Zenn Eternal Don Tuxedo */}
          <path d="M11 118 C17 80, 38 72, 60 72 C82 72, 103 80, 109 118 Z" fill="#0d0f12" stroke={`url(#zen-${uid})`} strokeWidth="2.1" />
          <path d="M44 73 L60 109 L76 73 Z" fill="#06090b" />
          <polygon points="56,77 64,77 62,108 58,108" fill={`url(#zen-${uid})`} />
          {/* Eternal Don Portrait & Zenith Crown */}
          <ellipse cx="60" cy="54" rx="15" ry="17" fill="#17191f" stroke="#fde047" strokeOpacity="0.85" strokeWidth="1.5" />
          <polygon points="44,49 76,49 72,55 48,55" fill="#050608" stroke="#fde047" strokeWidth="1.5" />
          <path d="M33 39 L40 17 L50 29 L60 11 L70 29 L80 17 L87 39 Z" fill={`url(#zen-${uid})`} stroke="#ffffff" strokeWidth="1.3" />
          <circle cx="60" cy="24" r="3" fill="#10b981" stroke="#fef9c3" strokeWidth="1" />
          {/* Lv 100 Eternal Zenith Seal */}
          <circle cx="89" cy="87" r="13" fill="#090a0d" stroke={`url(#zen-${uid})`} strokeWidth="2.2" />
          <text x="89" y="90.5" textAnchor="middle" fill="#fef08a" fontSize="8" fontWeight="900">100</text>
        </svg>
      );

    case 'avatar_tier_silver':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="62%" stopColor="#111827" />
              <stop offset="100%" stopColor="#07090e" />
            </radialGradient>
            <linearGradient id={`metal-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#f8fafc" />
              <stop offset="45%" stopColor="#94a3b8" />
              <stop offset="100%" stopColor="#475569" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          <circle cx="60" cy="60" r="50" fill="none" stroke="#94a3b8" strokeOpacity="0.28" strokeWidth="1.5" />
          {/* Mafia Enforcer Shoulder Coat */}
          <path d="M18 118 C22 86, 40 78, 60 78 C80 78, 98 86, 102 118 Z" fill="#1e293b" stroke="#cbd5e1" strokeOpacity="0.32" strokeWidth="1.2" />
          <path d="M48 79 L60 104 L72 79 Z" fill="#0f172a" />
          <polygon points="57,82 63,82 61,106 59,106" fill={`url(#metal-${uid})`} />
          {/* Head & Fedora Hat Silhouette */}
          <ellipse cx="60" cy="56" rx="15" ry="17" fill="#1e293b" stroke="#cbd5e1" strokeOpacity="0.35" strokeWidth="1.2" />
          <path d="M34 45 Q60 36 86 45 Q60 49 34 45 Z" fill="#0f172a" stroke="#e2e8f0" strokeOpacity="0.5" strokeWidth="1" />
          <path d="M43 43 L48 27 Q60 24 72 27 L77 43 Z" fill="#1e293b" stroke={`url(#metal-${uid})`} strokeWidth="1.3" />
          <rect x="44" y="39" width="32" height="3.2" rx="1.5" fill={`url(#metal-${uid})`} />
          {/* Silver 8-Ball Badge Accent */}
          <circle cx="88" cy="88" r="11" fill="#090b10" stroke={`url(#metal-${uid})`} strokeWidth="1.8" />
          <text x="88" y="92" textAnchor="middle" fill="#e2e8f0" fontSize="11" fontWeight="900">8</text>
        </svg>
      );

    case 'avatar_tier_gold':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="25%" r="75%">
              <stop offset="0%" stopColor="#78350f" />
              <stop offset="55%" stopColor="#1c1409" />
              <stop offset="100%" stopColor="#090705" />
            </radialGradient>
            <linearGradient id={`gold-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="45%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          <circle cx="60" cy="54" r="46" fill="none" stroke="#fbbf24" strokeOpacity="0.32" strokeWidth="1.4" strokeDasharray="4 4" />
          {/* Tailored Gold-Lapel Capo Suit */}
          <path d="M16 118 C20 84, 39 76, 60 76 C81 76, 100 84, 104 118 Z" fill="#18120c" stroke={`url(#gold-${uid})`} strokeOpacity="0.5" strokeWidth="1.4" />
          <path d="M46 77 L60 107 L74 77 Z" fill="#0f0b07" />
          <polygon points="56,80 64,80 62,107 58,107" fill={`url(#gold-${uid})`} />
          {/* Head & Gold Shades */}
          <ellipse cx="60" cy="54" rx="15" ry="17" fill="#271c10" stroke="#fcd34d" strokeOpacity="0.45" strokeWidth="1.2" />
          <rect x="46" y="48" width="12" height="6" rx="2" fill="#090705" stroke={`url(#gold-${uid})`} strokeWidth="1.2" />
          <rect x="62" y="48" width="12" height="6" rx="2" fill="#090705" stroke={`url(#gold-${uid})`} strokeWidth="1.2" />
          <line x1="58" y1="51" x2="62" y2="51" stroke="#fbbf24" strokeWidth="1.3" />
          {/* Capo Fedora */}
          <path d="M32 43 Q60 34 88 43 Q60 47 32 43 Z" fill="#140e08" stroke={`url(#gold-${uid})`} strokeWidth="1.2" />
          <path d="M42 41 L47 24 Q60 20 73 24 L78 41 Z" fill="#1e150c" stroke={`url(#gold-${uid})`} strokeWidth="1.4" />
          <rect x="43" y="36" width="34" height="3.5" rx="1.5" fill={`url(#gold-${uid})`} />
          {/* Gold 9-Ball Crest */}
          <circle cx="88" cy="88" r="11.5" fill={`url(#gold-${uid})`} stroke="#fef3c7" strokeWidth="1.2" />
          <circle cx="88" cy="88" r="5" fill="#fffbeb" />
          <text x="88" y="91" textAnchor="middle" fill="#18120c" fontSize="8" fontWeight="900">9</text>
        </svg>
      );

    case 'avatar_tier_platinum':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="22%" r="76%">
              <stop offset="0%" stopColor="#0369a1" />
              <stop offset="56%" stopColor="#0b172a" />
              <stop offset="100%" stopColor="#050811" />
            </radialGradient>
            <linearGradient id={`plat-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="48%" stopColor="#7dd3fc" />
              <stop offset="100%" stopColor="#0284c7" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          {/* Prism Facet Halo */}
          <polygon points="60,8 106,36 106,84 60,112 14,84 14,36" fill="none" stroke={`url(#plat-${uid})`} strokeOpacity="0.4" strokeWidth="1.5" />
          {/* Crisp Mafia Tuxedo */}
          <path d="M16 118 C22 84, 40 76, 60 76 C80 76, 98 84, 104 118 Z" fill="#0f172a" stroke={`url(#plat-${uid})`} strokeOpacity="0.6" strokeWidth="1.5" />
          <path d="M46 77 L60 105 L74 77 Z" fill="#e0f2fe" fillOpacity="0.9" />
          <polygon points="56,79 64,79 62,104 58,104" fill="#0284c7" />
          {/* Head + Platinum Crest */}
          <ellipse cx="60" cy="54" rx="15" ry="17" fill="#162238" stroke="#7dd3fc" strokeOpacity="0.55" strokeWidth="1.3" />
          <path d="M33 43 Q60 33 87 43 Q60 47 33 43 Z" fill="#091120" stroke={`url(#plat-${uid})`} strokeWidth="1.3" />
          <path d="M42 41 L48 23 Q60 19 72 23 L78 41 Z" fill="#0f1d33" stroke={`url(#plat-${uid})`} strokeWidth="1.5" />
          <rect x="43" y="36" width="34" height="3.5" rx="1.5" fill={`url(#plat-${uid})`} />
          {/* Platinum Prism Emblem */}
          <polygon points="88,75 99,86 88,97 77,86" fill={`url(#plat-${uid})`} stroke="#ffffff" strokeWidth="1.2" />
          <text x="88" y="90" textAnchor="middle" fill="#082f49" fontSize="9" fontWeight="900">P</text>
        </svg>
      );

    case 'avatar_tier_diamond':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="24%" r="78%">
              <stop offset="0%" stopColor="#1d4ed8" />
              <stop offset="52%" stopColor="#0a132c" />
              <stop offset="100%" stopColor="#040712" />
            </radialGradient>
            <linearGradient id={`dia-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#f0f9ff" />
              <stop offset="40%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#1e40af" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          <circle cx="60" cy="56" r="48" fill="none" stroke="#60a5fa" strokeOpacity="0.45" strokeWidth="1.8" />
          <line x1="16" y1="26" x2="104" y2="26" stroke="#93c5fd" strokeOpacity="0.2" strokeWidth="1" />
          {/* Consigliere Coat */}
          <path d="M14 118 C20 82, 39 74, 60 74 C81 74, 100 82, 106 118 Z" fill="#0b1530" stroke={`url(#dia-${uid})`} strokeWidth="1.6" />
          <path d="M45 75 L60 107 L75 75 Z" fill="#060c1d" />
          <polygon points="56,78 64,78 61.5,107 58.5,107" fill={`url(#dia-${uid})`} />
          {/* Crossed Cue Glow */}
          <line x1="24" y1="22" x2="96" y2="94" stroke="#93c5fd" strokeOpacity="0.35" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="96" y1="22" x2="24" y2="94" stroke="#93c5fd" strokeOpacity="0.35" strokeWidth="2.4" strokeLinecap="round" />
          {/* Head & Diamond Visor */}
          <ellipse cx="60" cy="53" rx="15" ry="17" fill="#101f44" stroke="#bae6fd" strokeOpacity="0.65" strokeWidth="1.3" />
          <polygon points="44,48 76,48 72,54 48,54" fill="#030712" stroke="#93c5fd" strokeWidth="1.2" />
          <path d="M33 42 Q60 32 87 42 Q60 46 33 42 Z" fill="#081026" stroke={`url(#dia-${uid})`} strokeWidth="1.4" />
          <path d="M42 40 L48 22 Q60 17 72 22 L78 40 Z" fill="#0f1d42" stroke={`url(#dia-${uid})`} strokeWidth="1.5" />
          <rect x="43" y="35" width="34" height="3.5" rx="1.5" fill={`url(#dia-${uid})`} />
          {/* Sparkling Faceted Diamond Gem */}
          <polygon points="88,73 99,83 88,99 77,83" fill={`url(#dia-${uid})`} stroke="#ffffff" strokeWidth="1.4" />
          <polyline points="77,83 99,83" stroke="#e0f2fe" strokeWidth="1" />
        </svg>
      );

    case 'avatar_tier_master':
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#991b1b" />
              <stop offset="52%" stopColor="#1e090d" />
              <stop offset="100%" stopColor="#090406" />
            </radialGradient>
            <linearGradient id={`rub-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="45%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#7f1d1d" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          <circle cx="60" cy="56" r="49" fill="none" stroke="#f87171" strokeOpacity="0.48" strokeWidth="1.8" />
          <circle cx="60" cy="56" r="42" fill="none" stroke="#fde047" strokeOpacity="0.32" strokeWidth="1" strokeDasharray="6 4" />
          {/* Underboss Crimson Suit */}
          <path d="M14 118 C20 82, 38 74, 60 74 C82 74, 100 82, 106 118 Z" fill="#1a090d" stroke={`url(#rub-${uid})`} strokeWidth="1.7" />
          <path d="M45 75 L60 107 L75 75 Z" fill="#0d0406" />
          <polygon points="56,78 64,78 62,107 58,107" fill="#dc2626" stroke="#fde047" strokeWidth="0.7" />
          {/* Head & Crimson Gold Shades */}
          <ellipse cx="60" cy="53" rx="15" ry="17" fill="#290c12" stroke="#fca5a5" strokeOpacity="0.65" strokeWidth="1.4" />
          <polygon points="44,48 76,48 72,54 48,54" fill="#0c0406" stroke="#fde047" strokeWidth="1.3" />
          {/* Mafia Boss Hat with Sovereign Gold Band */}
          <path d="M31 42 Q60 31 89 42 Q60 46 31 42 Z" fill="#130508" stroke={`url(#rub-${uid})`} strokeWidth="1.5" />
          <path d="M41 40 L47 21 Q60 16 73 21 L79 40 Z" fill="#23090e" stroke={`url(#rub-${uid})`} strokeWidth="1.6" />
          <rect x="42" y="34" width="36" height="4" rx="1.5" fill="#fde047" />
          {/* Master Sovereign Crown Crest */}
          <circle cx="88" cy="87" r="12" fill="#450a0a" stroke="#fde047" strokeWidth="1.7" />
          <path d="M81 91 L82 83 L86 87 L88 81 L90 87 L94 83 L95 91 Z" fill="#fde047" />
        </svg>
      );

    case 'avatar_tier_grandmaster':
    default:
      return (
        <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#b45309" />
              <stop offset="42%" stopColor="#450a0a" />
              <stop offset="100%" stopColor="#070506" />
            </radialGradient>
            <linearGradient id={`imp-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="32%" stopColor="#fde047" />
              <stop offset="68%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#dc2626" />
            </linearGradient>
          </defs>
          <rect width="120" height="120" fill={`url(#bg-${uid})`} />
          {/* Radiant Imperial Sunburst */}
          <circle cx="60" cy="56" r="50" fill="none" stroke={`url(#imp-${uid})`} strokeWidth="2.2" />
          <circle cx="60" cy="56" r="43" fill="none" stroke="#fef08a" strokeOpacity="0.45" strokeWidth="1.1" strokeDasharray="3 3" />
          {/* Crossed Golden Cues Behind Don Silhouette */}
          <line x1="20" y1="20" x2="100" y2="96" stroke="#fde047" strokeOpacity="0.48" strokeWidth="3" strokeLinecap="round" />
          <line x1="100" y1="20" x2="20" y2="96" stroke="#fde047" strokeOpacity="0.48" strokeWidth="3" strokeLinecap="round" />
          {/* Imperial Don Tuxedo */}
          <path d="M12 118 C18 81, 38 73, 60 73 C82 73, 102 81, 108 118 Z" fill="#12090a" stroke={`url(#imp-${uid})`} strokeWidth="2" />
          <path d="M44 74 L60 108 L76 74 Z" fill="#1e0809" />
          <polygon points="56,77 64,77 62,108 58,108" fill={`url(#imp-${uid})`} />
          {/* Don Face + Golden Sunglasses + Imperial Crown */}
          <ellipse cx="60" cy="54" rx="15" ry="17" fill="#1c0d0e" stroke="#fde047" strokeOpacity="0.8" strokeWidth="1.5" />
          <polygon points="44,49 76,49 72,55 48,55" fill="#090506" stroke="#fde047" strokeWidth="1.5" />
          <path d="M36 39 L41 20 L51 30 L60 14 L69 30 L79 20 L84 39 Z" fill={`url(#imp-${uid})`} stroke="#fef9c3" strokeWidth="1.2" />
          <circle cx="60" cy="25" r="2.5" fill="#ef4444" stroke="#fffbeb" strokeWidth="0.8" />
          {/* Grandmaster Imperial 8-Ball Jewel */}
          <circle cx="89" cy="87" r="12.5" fill="#090708" stroke={`url(#imp-${uid})`} strokeWidth="2.2" />
          <circle cx="89" cy="87" r="5.2" fill="#fef08a" />
          <text x="89" y="90" textAnchor="middle" fill="#090708" fontSize="8.5" fontWeight="900">8</text>
        </svg>
      );
  }
};
