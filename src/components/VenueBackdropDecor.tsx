import React from 'react';

interface VenueBackdropDecorProps {
  venueId: string;
  compact?: boolean;
}

/**
 * Lightweight, zero-CPU architectural scenery silhouettes rendered strictly behind
 * the billiard table stage (or inside Shop venue preview cards). Tuned to keep
 * ball, felt, and aim visibility 100% crisp.
 */
export const VenueBackdropDecor: React.FC<VenueBackdropDecorProps> = ({ venueId, compact = false }) => {
  const op = compact ? 0.85 : 0.44;

  switch (venueId) {
    case 'venue_tropical_beach':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="trop-sun" cx="50%" cy="46%" r="50%">
              <stop offset="0%" stopColor="#fb923c" stopOpacity="0.48" />
              <stop offset="55%" stopColor="#f43f5e" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="600" cy="215" r="190" fill="url(#trop-sun)" />
          <line x1="0" y1="365" x2="1200" y2="365" stroke="rgba(45,212,191,0.2)" strokeWidth="2" />
          {/* Left & Right Palm Silhouettes */}
          <path d="M-10,680 Q45,420 125,210 Q85,260 20,270 Q95,210 150,180 Q130,120 75,115 Q145,105 180,155 Q230,105 275,125 Q215,140 190,185 Q245,215 265,255 Q205,220 165,215 Q85,430 42,680 Z" fill="#04151c" />
          <path d="M1210,680 Q1140,420 1060,210 Q1100,260 1165,270 Q1090,210 1035,180 Q1055,120 1110,115 Q1040,105 1005,155 Q955,105 910,125 Q970,140 995,185 Q940,215 920,255 Q980,220 1020,215 Q1100,430 1155,680 Z" fill="#04151c" />
        </svg>
      );

    case 'venue_rooftop_sunset':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          {/* Starfield & Crescent Glint */}
          {[
            [140, 80], [290, 55], [460, 110], [740, 70], [920, 95], [1080, 60], [210, 160], [990, 155],
          ].map(([cx, cy], idx) => (
            <circle key={idx} cx={cx} cy={cy} r={idx % 2 === 0 ? 1.8 : 1.2} fill="#fde68a" opacity="0.65" />
          ))}
          {/* Penthouse Skyline Silhouette */}
          <path
            d="M0,680 L0,430 L75,430 L75,350 L145,350 L145,460 L225,460 L225,310 L300,310 L300,490 L890,490 L890,330 L965,330 L965,440 L1045,440 L1045,295 L1120,295 L1120,415 L1200,415 L1200,680 Z"
            fill="#060812"
          />
          {/* Warm Penthouse Lit Windows */}
          <g fill="#fbbf24" opacity="0.45">
            <rect x="92" y="370" width="12" height="16" rx="1" />
            <rect x="114" y="370" width="12" height="16" rx="1" />
            <rect x="245" y="335" width="14" height="18" rx="1" />
            <rect x="245" y="365" width="14" height="18" rx="1" />
            <rect x="912" y="355" width="14" height="18" rx="1" />
            <rect x="1065" y="320" width="16" height="20" rx="1" />
            <rect x="1090" y="320" width="16" height="20" rx="1" />
          </g>
        </svg>
      );

    case 'venue_classic_club':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          {/* Mahogany Arched Wall Wainscoting & Brass Wall Sconces */}
          <rect x="30" y="36" width="160" height="608" rx="80" fill="none" stroke="rgba(234,179,8,0.22)" strokeWidth="2" />
          <rect x="1010" y="36" width="160" height="608" rx="80" fill="none" stroke="rgba(234,179,8,0.22)" strokeWidth="2" />
          <circle cx="110" cy="210" r="24" fill="rgba(245,158,11,0.18)" />
          <circle cx="1090" cy="210" r="24" fill="rgba(245,158,11,0.18)" />
          <line x1="0" y1="540" x2="1200" y2="540" stroke="rgba(217,119,6,0.18)" strokeWidth="2" />
        </svg>
      );

    case 'venue_emerald_palace':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          {/* Grand Gilded Columns & Royal Arches */}
          <rect x="44" y="0" width="46" height="680" fill="#03120d" stroke="rgba(250,204,21,0.22)" strokeWidth="1.5" />
          <rect x="1110" y="0" width="46" height="680" fill="#03120d" stroke="rgba(250,204,21,0.22)" strokeWidth="1.5" />
          <path d="M90,140 Q600,-40 1110,140" fill="none" stroke="rgba(52,211,153,0.25)" strokeWidth="2" />
          <path d="M130,175 Q600,15 1070,175" fill="none" stroke="rgba(250,204,21,0.18)" strokeWidth="1.2" />
        </svg>
      );

    case 'venue_neon_lounge':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          {/* Sleek Architectural VIP Edge Strips */}
          <line x1="36" y1="70" x2="36" y2="610" stroke="rgba(244,63,94,0.45)" strokeWidth="3" strokeLinecap="round" />
          <line x1="1164" y1="70" x2="1164" y2="610" stroke="rgba(34,211,238,0.45)" strokeWidth="3" strokeLinecap="round" />
          <polygon points="120,0 240,0 140,680 20,680" fill="rgba(244,63,94,0.05)" />
          <polygon points="960,0 1080,0 1180,680 1060,680" fill="rgba(34,211,238,0.05)" />
        </svg>
      );

    case 'venue_mountain_retreat':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          {/* Misty Alpine Ridges & Lodge Timber Framing */}
          <path d="M0,520 L190,285 L370,455 L560,240 L760,440 L970,270 L1200,475 L1200,680 L0,680 Z" fill="#081421" opacity="0.72" />
          <path d="M0,565 L140,395 L320,525 L520,380 L710,515 L910,365 L1200,545 L1200,680 L0,680 Z" fill="#050b13" />
          {/* Timber Ceiling Beam Accents */}
          <rect x="0" y="0" width="1200" height="22" fill="#1b1109" opacity="0.65" />
          <circle cx="240" cy="95" r="1.5" fill="#e0f2fe" opacity="0.75" />
          <circle cx="880" cy="80" r="1.8" fill="#e0f2fe" opacity="0.75" />
          <circle cx="640" cy="60" r="1.4" fill="#fde68a" opacity="0.7" />
        </svg>
      );

    case 'venue_tier_master':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          <rect x="38" y="0" width="44" height="680" fill="#180509" stroke="rgba(248,113,113,0.28)" strokeWidth="1.5" />
          <rect x="1118" y="0" width="44" height="680" fill="#180509" stroke="rgba(248,113,113,0.28)" strokeWidth="1.5" />
          <path d="M82,130 Q600,-30 1118,130" fill="none" stroke="rgba(248,113,113,0.3)" strokeWidth="2.2" />
          <circle cx="110" cy="190" r="22" fill="rgba(251,191,36,0.22)" />
          <circle cx="1090" cy="190" r="22" fill="rgba(251,191,36,0.22)" />
        </svg>
      );

    case 'venue_tier_grandmaster':
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          <polygon points="180,0 410,0 530,680 90,680" fill="rgba(253,224,71,0.045)" />
          <polygon points="790,0 1020,0 1110,680 670,680" fill="rgba(253,224,71,0.045)" />
          <rect x="36" y="0" width="52" height="680" fill="#140709" stroke="rgba(253,224,71,0.35)" strokeWidth="2" />
          <rect x="1112" y="0" width="52" height="680" fill="#140709" stroke="rgba(253,224,71,0.35)" strokeWidth="2" />
          <path d="M88,125 Q600,-45 1112,125" fill="none" stroke="rgba(253,224,71,0.34)" strokeWidth="2.5" />
          <rect x="24" y="28" width="1152" height="624" rx="28" fill="none" stroke="rgba(253,224,71,0.22)" strokeWidth="1.5" />
        </svg>
      );

    case 'venue_billiard_cafe':
    default:
      return (
        <svg
          viewBox="0 0 1200 680"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
          style={{ opacity: op }}
          aria-hidden="true"
        >
          {/* Warm Brass Mafia Lounge Pendant Beams & Panel Mouldings */}
          <polygon points="240,0 440,0 560,680 120,680" fill="rgba(245,158,11,0.035)" />
          <polygon points="760,0 960,0 1080,680 640,680" fill="rgba(245,158,11,0.035)" />
          <rect x="28" y="34" width="1144" height="612" rx="28" fill="none" stroke="rgba(232,199,130,0.12)" strokeWidth="1.5" />
        </svg>
      );
  }
};
