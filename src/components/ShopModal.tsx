import React, { useMemo, useRef, useState } from 'react';
import { Check, Coins, Lock, Sparkles, X } from 'lucide-react';
import {
  getCueStats,
  isShopItemLockedByTier,
  RANKED_EQUALIZED_CUE_STATS,
  SHOP_CATALOG,
} from '../game/constants.ts';
import type { ShopItemDef, ShopRarity, UserProfile } from '../game/types.ts';
import { applyLocalShopPurchase } from '../services/apiFallback.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import {
  equipShopItemViaSupabase,
  isSupabaseSessionActive,
  purchaseShopItemViaSupabase,
} from '../services/supabase.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { isTierAvatarId, TierAvatarArtwork } from './TierAvatarArtwork.tsx';
import { VenueBackdropDecor } from './VenueBackdropDecor.tsx';

interface ShopModalProps {
  profile: UserProfile;
  language?: Language;
  token: string;
  isSupabaseAccount?: boolean;
  initialCategory?: ShopItemDef['category'];
  onProfileUpdate: (profile: UserProfile, purchasedNew?: boolean) => void;
  onClose: () => void;
}

const CueSvgGraphic: React.FC<{ item: ShopItemDef; compact?: boolean }> = ({ item, compact }) => {
  const style = item.cueStyle || 'classic';
  const wrap = item.wrapColor || '#18181b';
  const gradShaftId = `cue-shaft-${item.id}-${compact ? 'c' : 'f'}`;
  const gradButtId = `cue-butt-${item.id}-${compact ? 'c' : 'f'}`;
  const gradSheenId = `cue-sheen-${item.id}-${compact ? 'c' : 'f'}`;

  return (
    <svg
      viewBox="0 0 420 34"
      className={compact ? 'w-full h-7' : 'w-full h-11 drop-shadow-[0_8px_12px_rgba(0,0,0,0.42)]'}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradShaftId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={item.primaryColor} />
          <stop offset="72%" stopColor={item.primaryColor} />
          <stop offset="100%" stopColor={item.accentColor} stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id={gradButtId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={item.secondaryColor} />
          <stop offset="60%" stopColor={wrap} />
          <stop offset="100%" stopColor={item.secondaryColor} />
        </linearGradient>
        <linearGradient id={gradSheenId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.48" />
          <stop offset="38%" stopColor="#ffffff" stopOpacity="0.06" />
          <stop offset="72%" stopColor="#000000" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.46" />
        </linearGradient>
      </defs>

      {/* Chalked Tip & Pro Ferrule */}
      <rect x="6" y="14.2" width="6.5" height="5.6" rx="1.6" fill="#0284c7" />
      <rect x="12.5" y="13.8" width="12.5" height="6.4" rx="0.8" fill="#f8fafc" />
      <rect x="12.5" y="13.8" width="12.5" height="6.4" fill={`url(#${gradSheenId})`} />

      {/* Tapered Shaft */}
      <polygon points="25,13.9 216,11.4 216,22.6 25,20.1" fill={`url(#${gradShaftId})`} />

      {/* Carbon Micro-Weave Bands */}
      {style === 'carbon' && (
        <g stroke="#020617" strokeOpacity="0.45" strokeWidth="1.2">
          <line x1="60" y1="13.5" x2="66" y2="20.5" />
          <line x1="88" y1="13.1" x2="94" y2="20.9" />
          <line x1="116" y1="12.7" x2="122" y2="21.3" />
          <line x1="144" y1="12.3" x2="150" y2="21.7" />
          <line x1="172" y1="11.9" x2="178" y2="22.1" />
        </g>
      )}

      {/* Precision Sighting Ring Near Ferrule */}
      {(style === 'carbon' || style === 'titanium' || style === 'gem') && (
        <rect x="27" y="13.8" width="3.2" height="6.4" fill={item.accentColor} opacity="0.92" />
      )}

      {/* Joint Collar Twin Rings */}
      <rect x="216" y="11" width="3" height="12" fill={item.accentColor} />
      <rect x="219" y="11" width="5" height="12" fill="#090b10" />
      <rect x="224" y="11" width="3" height="12" fill={item.accentColor} />

      {/* Forearm & Butt */}
      <polygon points="227,10.9 406,8.2 406,25.8 227,23.1" fill={`url(#${gradButtId})`} />

      {/* Forearm Splices & Craft Inlays */}
      {(style === 'burl' || style === 'royal' || style === 'classic') && (
        <g>
          <polygon points="231,11.6 266,15 231,18.4" fill={item.accentColor} opacity="0.72" />
          <polygon points="231,16 266,19 231,22.4" fill={item.primaryColor} opacity="0.58" />
          <polygon points="244,15 251,16.9 244,18.8 237,16.9" fill="#fef3c7" opacity="0.88" />
        </g>
      )}

      {style === 'gem' && (
        <g>
          <polygon points="242,17 251,13.5 260,17 251,20.5" fill={item.accentColor} />
          <polygon points="366,17 375,13 384,17 375,21" fill={item.accentColor} />
        </g>
      )}

      {style === 'pearl' && (
        <g>
          <ellipse cx="250" cy="17" rx="10" ry="3.2" fill="#f8fafc" opacity="0.9" />
          <ellipse cx="372" cy="17" rx="11" ry="3.4" fill="#e0f2fe" opacity="0.92" />
        </g>
      )}

      {style === 'titanium' && (
        <g>
          <rect x="234" y="11" width="6" height="12" fill="#cbd5e1" opacity="0.88" />
          <rect x="358" y="9" width="5" height="16" fill="#e2e8f0" opacity="0.85" />
          <rect x="366" y="8.8" width="5" height="16.4" fill="#94a3b8" opacity="0.85" />
        </g>
      )}

      {/* Custom Grip Wrap */}
      <polygon points="274,10.3 348,9.2 348,24.8 274,23.7" fill={wrap} />
      <line x1="274" y1="10.3" x2="274" y2="23.7" stroke={item.accentColor} strokeWidth="1.2" opacity="0.85" />
      <line x1="348" y1="9.2" x2="348" y2="24.8" stroke={item.accentColor} strokeWidth="1.2" opacity="0.85" />

      {/* Butt Sleeve Rings & Rubber Bumper */}
      <rect x="392" y="8.4" width="6" height="17.2" fill={item.accentColor} />
      <rect x="398" y="8.4" width="8" height="17.2" rx="1.5" fill="#f8fafc" opacity="0.9" />
      <rect x="406" y="10.4" width="5" height="13.2" rx="2" fill="#090b10" />

      {/* Cylindrical Lighting Pass across whole stick */}
      <polygon points="25,13.9 216,11.4 216,22.6 25,20.1" fill={`url(#${gradSheenId})`} />
      <polygon points="227,10.9 406,8.2 406,25.8 227,23.1" fill={`url(#${gradSheenId})`} />
    </svg>
  );
};

function getMiniRailBackground(item: ShopItemDef): string {
  const railTone = item.tableMeta?.railTone || item.secondaryColor;
  const texture = item.tableMeta?.texture || 'felt';
  if (texture === 'carbon') {
    return `repeating-linear-gradient(45deg, rgba(255,255,255,0.06) 0 4px, rgba(0,0,0,0.22) 4px 8px), linear-gradient(155deg, ${railTone} 0%, ${item.secondaryColor} 100%)`;
  }
  if (texture === 'marble') {
    return `linear-gradient(125deg, rgba(255,255,255,0.45) 0%, rgba(148,163,184,0.12) 48%, rgba(255,255,255,0.35) 100%), linear-gradient(135deg, ${railTone} 0%, ${item.secondaryColor} 100%)`;
  }
  if (texture === 'walnut' || texture === 'emerald') {
    return `repeating-linear-gradient(90deg, rgba(255,255,255,0.03) 0 8px, rgba(0,0,0,0.08) 8px 18px), linear-gradient(135deg, ${railTone} 0%, ${item.secondaryColor} 100%)`;
  }
  return `linear-gradient(145deg, ${railTone} 0%, ${item.secondaryColor} 100%)`;
}

const TablePreviewMini: React.FC<{ item: ShopItemDef; compact?: boolean }> = ({ item, compact = false }) => {
  const feltGlow = item.tableMeta?.feltGlow || item.primaryColor;
  const trimTone = item.tableMeta?.trimTone || item.accentColor;

  return (
    <div
      className={
        compact
          ? 'relative w-full h-12 rounded-xl p-1.5 shadow-md border'
          : 'relative w-full max-w-[290px] h-36 rounded-2xl p-3.5 shadow-[0_14px_26px_rgba(0,0,0,0.65)] border'
      }
      style={{
        background: getMiniRailBackground(item),
        borderColor: `${item.accentColor}77`,
      }}
    >
      {/* Metallic Corner Hardware Plates */}
      {[
        compact ? 'top-0 left-0 rounded-tl-xl w-2.5 h-2.5' : 'top-0 left-0 rounded-tl-2xl w-5 h-5',
        compact ? 'top-0 right-0 rounded-tr-xl w-2.5 h-2.5' : 'top-0 right-0 rounded-tr-2xl w-5 h-5',
        compact ? 'bottom-0 left-0 rounded-bl-xl w-2.5 h-2.5' : 'bottom-0 left-0 rounded-bl-2xl w-5 h-5',
        compact ? 'bottom-0 right-0 rounded-br-xl w-2.5 h-2.5' : 'bottom-0 right-0 rounded-br-2xl w-5 h-5',
      ].map((pos, idx) => (
        <span
          key={idx}
          className={`absolute ${pos}`}
          style={{
            background: `linear-gradient(135deg, ${trimTone}, ${item.accentColor})`,
          }}
        />
      ))}

      {/* Rail Diamond Sights (Showcase) */}
      {!compact &&
        [24, 38, 62, 76].map((pct) => (
          <React.Fragment key={pct}>
            <span
              className="absolute top-1.5 w-1.5 h-1.5 rotate-45 -translate-x-1/2"
              style={{ left: `${pct}%`, backgroundColor: trimTone }}
            />
            <span
              className="absolute bottom-1.5 w-1.5 h-1.5 rotate-45 -translate-x-1/2"
              style={{ left: `${pct}%`, backgroundColor: trimTone }}
            />
          </React.Fragment>
        ))}

      {/* Recessed Cloth Bed with Cushion Shadow */}
      <div
        className="w-full h-full rounded-lg relative overflow-hidden border border-black/60 shadow-[inset_0_3px_10px_rgba(0,0,0,0.65)] flex items-center justify-center"
        style={{
          background: `radial-gradient(ellipse at 50% 42%, ${feltGlow} 0%, ${item.primaryColor} 78%)`,
        }}
      >
        <div className="absolute left-1/4 inset-y-0 w-px bg-white/25" />
        {!compact && (
          <div className="absolute left-1/4 top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-10 rounded-l-full border-l border-white/20" />
        )}
        {[
          'top-0 left-0',
          'top-0 left-1/2 -translate-x-1/2',
          'top-0 right-0',
          'bottom-0 left-0',
          'bottom-0 left-1/2 -translate-x-1/2',
          'bottom-0 right-0',
        ].map((pos, idx) => (
          <span
            key={idx}
            className={`absolute ${compact ? 'w-2 h-2' : 'w-3 h-3'} rounded-full bg-zinc-950 border border-white/25 ${pos}`}
          />
        ))}
        <div className={`flex items-center ${compact ? 'gap-1' : 'gap-2'}`}>
          <span
            className={`${compact ? 'w-2.5 h-2.5' : 'w-4 h-4'} rounded-full shadow-[0_2px_4px_rgba(0,0,0,0.55)]`}
            style={{ background: 'radial-gradient(circle at 35% 30%, #ffffff 0%, #cbd5e1 100%)' }}
          />
          <span
            className={`${compact ? 'w-2.5 h-2.5' : 'w-4 h-4'} rounded-full shadow-[0_2px_4px_rgba(0,0,0,0.55)]`}
            style={{ background: 'radial-gradient(circle at 35% 30%, #fef08a 0%, #eab308 70%, #854d0e 100%)' }}
          />
          <span
            className={`${compact ? 'w-2.5 h-2.5' : 'w-4 h-4'} rounded-full border border-white/30 shadow-[0_2px_4px_rgba(0,0,0,0.6)]`}
            style={{ background: 'radial-gradient(circle at 35% 30%, #3f3f46 0%, #09090b 80%)' }}
          />
        </div>
      </div>
    </div>
  );
};

const VenuePreviewMini: React.FC<{ item: ShopItemDef; compact?: boolean }> = ({ item, compact = false }) => (
  <div
    className={`relative w-full overflow-hidden border flex flex-col justify-between ${
      compact
        ? 'h-12 rounded-xl px-2.5 py-1.5'
        : 'max-w-[290px] h-36 rounded-2xl p-3.5 shadow-[0_14px_26px_rgba(0,0,0,0.65)]'
    } ${item.venueMeta?.backdropClass || ''}`}
    style={{
      borderColor: `${item.accentColor}66`,
    }}
  >
    <VenueBackdropDecor venueId={item.id} compact />
    <div className="relative z-10 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-100 drop-shadow">
      <span className="truncate">{item.venueMeta?.atmosphereLabel || item.name}</span>
      <span
        className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/40"
        style={{ backgroundColor: item.accentColor }}
      />
    </div>
    {!compact && (
      <div className="relative z-10 mx-auto w-32 h-14 rounded-xl border-[5px] border-[#3b1f12] bg-gradient-to-br from-[#065f46] to-[#022c22] shadow-[0_10px_20px_rgba(0,0,0,0.65)] flex items-center justify-center gap-1.5">
        <span className="w-3 h-3 rounded-full bg-white shadow" />
        <span className="w-3 h-3 rounded-full bg-amber-400 shadow" />
        <span className="w-3 h-3 rounded-full bg-zinc-950 border border-white/40 shadow" />
      </div>
    )}
    <div className="relative z-10 text-[10px] font-semibold text-zinc-200/95 truncate drop-shadow">
      {compact ? item.name : item.venueMeta?.atmosphereLabel || item.name}
    </div>
  </div>
);

function getRarityBadgeInfo(
  rarity: ShopRarity | undefined,
  lang: Language,
): { label: string; className: string } {
  const effective = rarity || 'Standard';
  switch (effective) {
    case 'Limited Edition':
      return {
        label: t(lang, 'rarityLimitedEdition'),
        className: 'bg-gradient-to-r from-amber-500/30 via-rose-500/25 to-amber-500/30 border-amber-300/70 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.28)]',
      };
    case 'Tier Exclusive':
      return {
        label: t(lang, 'rarityTierExclusive'),
        className: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
      };
    case 'Legendary':
      return {
        label: t(lang, 'rarityLegendary'),
        className: 'bg-amber-500/20 border-amber-400/55 text-amber-200',
      };
    case 'Elite':
      return {
        label: t(lang, 'rarityElite'),
        className: 'bg-violet-500/20 border-violet-400/50 text-violet-200',
      };
    case 'Premium':
      return {
        label: t(lang, 'rarityPremium'),
        className: 'bg-emerald-500/18 border-emerald-400/45 text-emerald-200',
      };
    case 'Standard':
    default:
      return {
        label: t(lang, 'rarityStandard'),
        className: 'bg-white/[0.06] border-white/15 text-zinc-300',
      };
  }
}

export const ShopModal: React.FC<ShopModalProps> = ({
  profile,
  language = 'en',
  isSupabaseAccount = false,
  initialCategory = 'cue',
  onProfileUpdate,
  onClose,
}) => {
  const isId = language === 'id';
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const scrollGridRef = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState<ShopItemDef['category']>(initialCategory);
  const [selectedId, setSelectedId] = useState<string>(() =>
    initialCategory === 'table'
      ? profile.equippedTable
      : initialCategory === 'venue'
        ? profile.equippedVenue || 'venue_billiard_cafe'
        : profile.equippedCue,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const categories: Array<{ id: ShopItemDef['category']; label: string }> = [
    { id: 'cue', label: isId ? 'Stik Biliar' : 'Cue Sticks' },
    { id: 'table', label: isId ? 'Meja Biliar' : 'Billiard Tables' },
    { id: 'venue', label: isId ? 'Suasana' : 'Venues' },
    { id: 'avatar', label: 'Avatars' },
    { id: 'frame', label: isId ? 'Bingkai' : 'Frames' },
    { id: 'effect', label: isId ? 'Efek Pukulan' : 'Impact Effects' },
  ];

  const items = useMemo(
    () => SHOP_CATALOG.filter((i) => i.category === category),
    [category],
  );

  const effectiveTableId = SHOP_CATALOG.some((i) => i.id === profile.equippedTable)
    ? profile.equippedTable
    : 'table_tournament_blue';
  const effectiveVenueId = SHOP_CATALOG.some((i) => i.id === profile.equippedVenue)
    ? profile.equippedVenue!
    : 'venue_billiard_cafe';
  const effectiveFrameId = SHOP_CATALOG.some((i) => i.id === profile.frame)
    ? profile.frame
    : 'frame_bronze';
  const effectiveEffectId = SHOP_CATALOG.some((i) => i.id === profile.equippedEffect)
    ? profile.equippedEffect
    : 'effect_classic';

  const previewItem =
    items.find((i) => i.id === selectedId) ||
    items.find((i) =>
      category === 'cue'
        ? i.id === profile.equippedCue
        : category === 'table'
          ? i.id === effectiveTableId
          : category === 'venue'
            ? i.id === effectiveVenueId
            : false,
    ) ||
    items[0];

  const isOwned = (item: ShopItemDef) =>
    (!item.unlockTier && item.price === 0) || profile.ownedItems.includes(item.id);

  const isEquipped = (item: ShopItemDef) => {
    if (item.category === 'cue') return profile.equippedCue === item.id;
    if (item.category === 'table') return effectiveTableId === item.id;
    if (item.category === 'venue') return effectiveVenueId === item.id;
    if (item.category === 'avatar') return profile.avatar === item.id;
    if (item.category === 'frame') return effectiveFrameId === item.id;
    return effectiveEffectId === item.id;
  };

  const handleBuyOrEquip = async (item: ShopItemDef) => {
    audioEngine.playClick();
    setSelectedId(item.id);
    setError(null);
    setBusyId(item.id);
    const owned = isOwned(item);

    try {
      if (isSupabaseAccount || isSupabaseSessionActive()) {
        const sbRes = owned
          ? await equipShopItemViaSupabase(item.id, profile)
          : await purchaseShopItemViaSupabase(item.id, profile);
        if (sbRes.ok) {
          onProfileUpdate(sbRes.profile, !owned);
        } else {
          setError(sbRes.error);
        }
        return;
      }

      const localRes = applyLocalShopPurchase(profile, item.id);
      if (localRes.ok) {
        onProfileUpdate(localRes.profile, !owned);
      } else {
        setError(localRes.error);
      }
    } catch {
      setError(isId ? 'Gagal terhubung saat memperbarui perlengkapan.' : 'Connection error while updating inventory.');
    } finally {
      setBusyId(null);
    }
  };

  const equippedCueStats = getCueStats(profile.equippedCue);
  const previewCueStats = previewItem?.category === 'cue' ? getCueStats(previewItem.id) : null;
  const previewOwned = previewItem ? isOwned(previewItem) : false;
  const previewEquipped = previewItem ? isEquipped(previewItem) : false;
  const previewLockedByRank = previewItem
    ? !previewOwned && isShopItemLockedByTier(previewItem, profile.ownedItems, previewItem.id)
    : false;
  const previewCanAfford = previewItem ? !previewLockedByRank && profile.coins >= previewItem.price : false;
  const previewRarityBadge = previewItem ? getRarityBadgeInfo(previewItem.rarity, language) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'armoryStudio')}
        className="w-full max-w-4xl zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        <div className="flex items-center justify-between gap-2 px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <h2 className="font-display text-base sm:text-xl font-black text-zinc-50 truncate">
              {t(language, 'armoryStudio')}
            </h2>
            <div className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-xl bg-amber-950/45 border border-amber-400/35 text-xs font-mono-tabular font-bold text-amber-200 shrink-0">
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              <span>{profile.coins.toLocaleString()}</span>
            </div>
          </div>
          <button
            type="button"
            aria-label={isId ? 'Tutup Toko' : 'Close Shop'}
            onClick={onClose}
            className="w-9 h-9 rounded-full neu-inset text-zinc-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category Tabs */}
        <div className="px-3.5 sm:px-6 pt-3 shrink-0">
          <div className="grid grid-cols-2 min-[340px]:grid-cols-3 sm:grid-cols-6 gap-1.5 zenn-segmented-track">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                data-selected={category === cat.id ? 'true' : 'false'}
                onClick={() => {
                  audioEngine.playClick();
                  setCategory(cat.id);
                  if (scrollBodyRef.current) scrollBodyRef.current.scrollTop = 0;
                  if (scrollGridRef.current) scrollGridRef.current.scrollTop = 0;
                  const equippedForCat =
                    cat.id === 'cue'
                      ? profile.equippedCue
                      : cat.id === 'table'
                        ? effectiveTableId
                        : cat.id === 'venue'
                          ? effectiveVenueId
                          : cat.id === 'avatar'
                            ? profile.avatar
                            : cat.id === 'frame'
                              ? effectiveFrameId
                              : effectiveEffectId;
                  const first =
                    SHOP_CATALOG.find((i) => i.id === equippedForCat) ||
                    SHOP_CATALOG.find((i) => i.category === cat.id);
                  if (first) setSelectedId(first.id);
                }}
                className="zenn-option-pill py-2 px-2 text-[11px] sm:text-xs font-bold whitespace-nowrap truncate cursor-pointer text-center"
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        <div
          ref={scrollBodyRef}
          className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 flex flex-col gap-3.5 sm:gap-4 md:overflow-hidden"
        >
          {/* Interactive Showcase (pinned above scrollable grid on md+ desktop, scrolls cleanly on mobile) */}
          {previewItem && (category === 'cue' || category === 'table' || category === 'venue') && (
            <div className="shrink-0 bg-[#161820] border border-white/10 rounded-2xl p-3 sm:p-4 grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 items-center">
              <div className="md:col-span-6 flex flex-col items-center justify-center bg-[#0c0e13] border border-white/8 rounded-xl p-3 min-h-[116px] sm:min-h-[146px]">
                {category === 'cue' ? (
                  <div className="w-full space-y-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-zinc-100">{previewItem.name}</span>
                      <span className="font-mono-tabular font-bold text-amber-300">
                        {previewCueStats?.tier} Spec
                      </span>
                    </div>
                    <CueSvgGraphic item={previewItem} />
                  </div>
                ) : category === 'venue' ? (
                  <VenuePreviewMini item={previewItem} />
                ) : (
                  <TablePreviewMini item={previewItem} />
                )}
              </div>

              <div className="md:col-span-6 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="font-display font-black text-base text-zinc-50 truncate">
                        {previewItem.name}
                      </div>
                      {previewRarityBadge && (
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-wider shrink-0 ${previewRarityBadge.className}`}
                        >
                          {previewRarityBadge.label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 leading-snug mt-0.5">{previewItem.description}</p>
                  </div>
                  <span
                    data-testid="shop-preview-ownership"
                    className={`shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 border ${
                      previewEquipped
                        ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                        : previewOwned
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                          : 'bg-zinc-900/90 border-white/15 text-zinc-300'
                    }`}
                  >
                    {!previewOwned && <Lock className="w-3 h-3 text-amber-400" />}
                    <span>
                      {previewEquipped
                        ? isId
                          ? 'Dipakai'
                          : 'Equipped'
                        : previewOwned
                          ? isId
                            ? 'Dimiliki'
                            : 'Owned'
                          : isId
                            ? 'Terkunci'
                            : 'Locked'}
                    </span>
                  </span>
                </div>

                {previewCueStats ? (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                      {(
                        [
                          { key: 'force', label: 'Force', val: previewCueStats.force, cur: equippedCueStats.force },
                          { key: 'aim', label: 'Aim Sight', val: previewCueStats.aim, cur: equippedCueStats.aim },
                          { key: 'spin', label: 'Spin Curve', val: previewCueStats.spin, cur: equippedCueStats.spin },
                          { key: 'control', label: 'Control', val: previewCueStats.control, cur: equippedCueStats.control },
                        ] as const
                      ).map((stat) => {
                        const delta = stat.val - stat.cur;
                        return (
                          <div key={stat.key} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                              <span className="text-zinc-400">{stat.label}</span>
                              <span>
                                <span className="font-bold text-zinc-100">{stat.val}</span>
                                {delta !== 0 && (
                                  <span className={`ml-1 text-[10px] ${delta > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                    ({delta > 0 ? `+${delta}` : delta})
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-[#0a0b0f] border border-white/8 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-zinc-400 to-amber-400 transition-all duration-300"
                                style={{ width: `${stat.val}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div
                      data-testid="shop-ranked-equalization-note"
                      className="rounded-xl bg-sky-500/8 border border-sky-400/25 px-2.5 py-1.5 text-[10px] text-sky-200/90 leading-snug"
                    >
                      <span className="font-bold">{t(language, 'rankedCueEqualizationTitle')}</span>:{' '}
                      <span>
                        {t(language, 'rankedCueEqualizationBody').replace(
                          '78/78/78/78',
                          `${RANKED_EQUALIZED_CUE_STATS.force}/${RANKED_EQUALIZED_CUE_STATS.aim}/${RANKED_EQUALIZED_CUE_STATS.spin}/${RANKED_EQUALIZED_CUE_STATS.control}`,
                        )}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between pt-1 text-xs text-zinc-300 font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {category === 'venue'
                          ? isId
                            ? 'Pratinjau Suasana Arena'
                            : 'Room & Lighting Atmosphere'
                          : isId
                            ? 'Pratinjau Meja & Kain (Visual Saja)'
                            : '2.5D Table & Cloth (Visual Only)'}
                      </span>
                    </span>
                    <span className="font-mono-tabular text-amber-300">
                      {previewOwned
                        ? isId
                          ? 'Terbuka'
                          : 'Unlocked'
                        : previewLockedByRank
                          ? `${t(language, 'unlockAtTier')} ${previewItem.unlockTier}`
                          : `${previewItem.price.toLocaleString()} Coins`}
                    </span>
                  </div>
                )}

                <div className="pt-1 flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-[11px] font-mono-tabular text-zinc-400">
                    {previewLockedByRank
                      ? `${t(language, 'unlockAtTier')} ${previewItem.unlockTier}`
                      : previewItem.price === 0 && !previewItem.unlockTier
                        ? isId
                          ? 'Gratis untuk semua pemain'
                          : 'Included starter gear'
                        : previewOwned
                          ? isId
                            ? 'Tersimpan di akun Anda'
                            : 'Saved to your account'
                          : previewCanAfford
                            ? isId
                              ? `Harga: ${previewItem.price.toLocaleString()} Koin`
                              : `Unlock for ${previewItem.price.toLocaleString()} Coins`
                            : isId
                              ? `Kurang ${(previewItem.price - profile.coins).toLocaleString()} Koin`
                              : `Need ${(previewItem.price - profile.coins).toLocaleString()} more Coins`}
                  </span>

                  <button
                    type="button"
                    data-testid="shop-showcase-action"
                    disabled={
                      previewEquipped ||
                      busyId === previewItem.id ||
                      previewLockedByRank ||
                      (!previewOwned && !previewCanAfford)
                    }
                    onClick={() => void handleBuyOrEquip(previewItem)}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      previewEquipped
                        ? 'bg-zinc-800 border border-white/15 text-amber-300 cursor-default'
                        : previewOwned
                          ? 'neu-btn-blue'
                          : previewCanAfford
                            ? 'neu-btn-gold'
                            : 'bg-[#1a1c24] text-zinc-500 border border-white/8 cursor-not-allowed'
                    }`}
                  >
                    {previewEquipped ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{isId ? 'Sedang Dipakai' : 'Equipped'}</span>
                      </>
                    ) : previewOwned ? (
                      <span>{isId ? 'Pakai Sekarang' : 'Equip Now'}</span>
                    ) : previewLockedByRank ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>{`${t(language, 'unlockAtTier')} ${previewItem.unlockTier}`}</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>
                          {isId
                            ? `Beli · ${previewItem.price.toLocaleString()}`
                            : `Buy · ${previewItem.price.toLocaleString()}`}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="shrink-0 p-3 rounded-xl bg-red-950/50 border border-red-500/35 text-xs text-red-200 font-semibold">
              {error}
            </div>
          )}

          {/* Scrollable Catalog Grid */}
          <div ref={scrollGridRef} className="md:flex-1 md:min-h-0 md:overflow-y-auto md:pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pb-1">
              {items.map((item) => {
                const owned = isOwned(item);
                const equipped = isEquipped(item);
                const selected = previewItem?.id === item.id;
                const lockedByRank = !owned && isShopItemLockedByTier(item, profile.ownedItems, item.id);
                const canAfford = !lockedByRank && profile.coins >= item.price;
                const stats = item.cueStats;
                const rarityBadge = getRarityBadgeInfo(item.rarity, language);

                return (
                  <div
                    key={item.id}
                    data-testid={`shop-card-${item.id}`}
                    onClick={() => setSelectedId(item.id)}
                    data-selected={equipped || selected ? 'true' : 'false'}
                    className={`zenn-option-card p-3.5 cursor-pointer flex flex-col justify-between gap-2.5 ${
                      item.isLimitedEdition
                        ? 'border-amber-300/60 shadow-[0_0_22px_rgba(251,191,36,0.16)]'
                        : ''
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="h-14 rounded-xl bg-[#090a0d] border border-white/10 flex items-center justify-center overflow-hidden p-1.5 relative">
                        <span
                          className={`absolute top-1 left-1 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider border ${rarityBadge.className}`}
                        >
                          {rarityBadge.label}
                        </span>
                        {isTierAvatarId(item.id) ? (
                          <TierAvatarArtwork
                            avatarId={item.id}
                            className="w-11 h-11 rounded-full border-2 border-amber-400 overflow-hidden"
                          />
                        ) : item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded-full object-cover border-2 border-amber-400"
                          />
                        ) : item.category === 'frame' ? (
                          <PlayerAvatar
                            avatarId={profile.avatar}
                            customAvatarUrl={profile.customAvatarUrl}
                            frameId={item.id}
                            username={profile.username}
                            size="sm"
                          />
                        ) : item.category === 'cue' ? (
                          <CueSvgGraphic item={item} compact />
                        ) : item.category === 'table' ? (
                          <TablePreviewMini item={item} compact />
                        ) : item.category === 'venue' ? (
                          <VenuePreviewMini item={item} compact />
                        ) : (
                          <div
                            className="w-10 h-10 rounded-full border-4"
                            style={{ backgroundColor: item.primaryColor, borderColor: item.accentColor }}
                          />
                        )}
                      </div>

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-zinc-100 truncate">{item.name}</span>
                        {stats ? (
                          <span className="text-[10px] font-mono-tabular font-bold text-amber-300 shrink-0">
                            {stats.tier}
                          </span>
                        ) : item.unlockTier ? (
                          <span className="text-[10px] font-mono-tabular font-bold text-amber-300 shrink-0">
                            {item.unlockTier}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug line-clamp-2">
                        {item.description}
                      </p>
                    </div>

                    {stats && (
                      <div className="grid grid-cols-4 gap-1 text-[10px] font-mono-tabular text-zinc-400 font-semibold pt-1">
                        <span>F:{stats.force}</span>
                        <span>A:{stats.aim}</span>
                        <span>S:{stats.spin}</span>
                        <span>C:{stats.control}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8">
                    <span
                      className={`text-xs font-mono-tabular font-bold flex items-center gap-1 ${
                        owned ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {!owned && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                      <span>
                        {owned
                          ? item.price === 0 && !item.unlockTier
                            ? isId
                              ? 'Bawaan'
                              : 'Starter'
                            : isId
                              ? 'Dimiliki'
                              : 'Owned'
                          : lockedByRank
                            ? `${t(language, 'unlockAtTier')} ${item.unlockTier}`
                            : `${item.price.toLocaleString()} Coins`}
                      </span>
                    </span>

                    <button
                      type="button"
                      disabled={equipped || busyId === item.id || lockedByRank || (!owned && !canAfford)}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleBuyOrEquip(item);
                      }}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                        equipped
                          ? 'bg-zinc-800 border border-white/15 text-amber-300 cursor-default'
                          : owned
                            ? 'neu-btn-blue'
                            : canAfford
                              ? 'neu-btn-gold'
                              : 'bg-[#1a1c24] text-zinc-500 border border-white/8 cursor-not-allowed'
                      }`}
                    >
                      {equipped ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>{isId ? 'Dipakai' : 'Equipped'}</span>
                        </>
                      ) : owned ? (
                        <span>{isId ? 'Pakai' : 'Equip'}</span>
                      ) : lockedByRank ? (
                        <>
                          <Lock className="w-3 h-3" />
                          <span>{isId ? 'Tier' : 'Tier'}</span>
                        </>
                      ) : (
                        <span>{isId ? 'Beli' : 'Buy'}</span>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
