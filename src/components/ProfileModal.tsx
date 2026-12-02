import React, { useEffect, useRef, useState } from 'react';
import { Award, BarChart3, Camera, Check, Copy, Eye, ImagePlus, Layers, Lock, Settings, Shield, Sparkles, ThumbsUp, Trash2, X, ZoomIn } from 'lucide-react';
import {
  AVATAR_EXPORT_SIZE,
  computeSquareCropRect,
  isValidCustomAvatarDataUrl,
  isValidCustomAvatarUrl,
  MAX_AVATAR_DATA_URL_LENGTH,
  validateAvatarUploadFile,
} from '../game/avatarCrop.ts';
import {
  getProfileBackground,
  normalizeOwnedBackgrounds,
  PROFILE_BACKGROUNDS,
  resolveEquippedBackground,
} from '../game/backgrounds.ts';
import { AVATAR_ASSETS, SHOP_CATALOG } from '../game/constants.ts';
import {
  getLevelProgressFromLifetimeXp,
  LEVEL_MILESTONES,
  normalizeClaimedLevelMilestones,
  resolveLifetimeXpFromProfile,
} from '../game/level.ts';
import { formatPlayerId, stripPlayerId } from '../game/playerId.ts';
import { getRankFromPoints, normalizePlayerStats } from '../game/rank.ts';
import type { UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { fetchSupabaseMatchHistory } from '../services/supabase.ts';
import { t, type Language } from '../services/i18n.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { ProfileBackgroundLayer } from './ProfileBackgroundLayer.tsx';
import { RankShieldIcon } from './RankBadge.tsx';
import { isSpecialSvgAvatarId, TierAvatarArtwork } from './TierAvatarArtwork.tsx';

interface MatchHistoryItem {
  matchId: string;
  opponentName: string;
  opponentAvatar: string;
  result: 'win' | 'loss';
  shots: number;
  duration: number;
  xpEarned: number;
  coinsEarned: number;
  ratingDelta: number;
  createdAt: string;
}

export interface SaveProfilePayload {
  username: string;
  avatar: string;
  customAvatarUrl: string;
  frame: string;
}

interface ProfileModalProps {
  profile: UserProfile;
  language?: Language;
  token: string;
  isSupabaseAccount?: boolean;
  initialTab?: 'stats' | 'customize';
  onSaveProfile: (payload: SaveProfilePayload) => Promise<void>;
  onQuickEquip?: (itemId: string) => void;
  onEquipBackground?: (backgroundId: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenRankTiers?: () => void;
  onOpenGuild?: () => void;
  onClose: () => void;
}

const CROP_VIEW_SIZE = 216;

export const ProfileModal: React.FC<ProfileModalProps> = ({
  profile,
  language = 'en',
  isSupabaseAccount = false,
  initialTab = 'stats',
  onSaveProfile,
  onQuickEquip,
  onEquipBackground,
  onOpenRankTiers,
  onOpenGuild,
  onClose,
}) => {
  const isId = language === 'id';
  const [activeTab, setActiveTab] = useState<'stats' | 'customize'>(initialTab);
  const [username, setUsername] = useState(profile.username);
  const [avatar, setAvatar] = useState(profile.avatar);
  const [frame, setFrame] = useState(profile.frame);
  const [customAvatarUrl, setCustomAvatarUrl] = useState(
    profile.customAvatarUrl && isValidCustomAvatarUrl(profile.customAvatarUrl)
      ? profile.customAvatarUrl
      : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [history, setHistory] = useState<MatchHistoryItem[]>([]);
  const [copiedId, setCopiedId] = useState(false);
  const [previewBackgroundId, setPreviewBackgroundId] = useState<string | null>(null);
  const [equippingBgId, setEquippingBgId] = useState<string | null>(null);
  const [bgFeedback, setBgFeedback] = useState<{ type: 'error' | 'ok'; message: string } | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Interactive circular cropper state
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [cropImgSize, setCropImgSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [cropZoom, setCropZoom] = useState<number>(1.1);
  const [cropOffset, setCropOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const cropImgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      if (isSupabaseAccount && profile.uid) {
        const sbHistory = await fetchSupabaseMatchHistory(profile.uid, 20).catch(() => []);
        if (active) {
          setHistory(sbHistory);
        }
      } else if (active) {
        setHistory([]);
      }
    };
    void loadHistory();
    return () => {
      active = false;
    };
  }, [isSupabaseAccount, profile.uid]);

  useEffect(() => {
    return () => {
      if (cropSourceUrl && cropSourceUrl.startsWith('blob:')) {
        URL.revokeObjectURL(cropSourceUrl);
      }
    };
  }, [cropSourceUrl]);

  const winRate = profile.matches > 0 ? Math.round((profile.wins / profile.matches) * 100) : 0;
  const stats = normalizePlayerStats(profile.stats);
  const rank = getRankFromPoints(profile.rankPoints ?? 0);
  const levelProgress = getLevelProgressFromLifetimeXp(resolveLifetimeXpFromProfile(profile));
  const claimedMilestoneSet = new Set(normalizeClaimedLevelMilestones(profile.claimedLevelMilestones));
  const ownedBackgrounds = normalizeOwnedBackgrounds(profile.ownedBackgrounds);
  const activeBackgroundId = resolveEquippedBackground(profile.equippedBackground, ownedBackgrounds);
  const displayedBackgroundId = previewBackgroundId || activeBackgroundId;
  const displayedBgDef = getProfileBackground(displayedBackgroundId);
  const ownedCatalogAvatars = SHOP_CATALOG.filter(
    (i) => i.category === 'avatar' && profile.ownedItems.includes(i.id),
  );
  const ownedMilestoneAvatars = LEVEL_MILESTONES.filter((m) =>
    profile.ownedItems.includes(m.avatarId),
  ).map((m) => ({
    id: m.avatarId,
    name: m.avatarName,
  }));
  const ownedAvatarOptions = [
    ...ownedCatalogAvatars.map((item) => ({ id: item.id, name: item.name })),
    ...ownedMilestoneAvatars.filter(
      (m) => !ownedCatalogAvatars.some((item) => item.id === m.id),
    ),
  ];
  const ownedFrames = SHOP_CATALOG.filter(
    (i) => i.category === 'frame' && profile.ownedItems.includes(i.id),
  );

  const handleEquipBg = async (bgId: string) => {
    if (!onEquipBackground || equippingBgId) return;
    audioEngine.playClick();
    setBgFeedback(null);
    setEquippingBgId(bgId);
    try {
      const res = await onEquipBackground(bgId);
      if (!res.ok) {
        setBgFeedback({
          type: 'error',
          message: res.error || (isId ? 'Gagal memasang background.' : 'Failed to equip background.'),
        });
      } else {
        setPreviewBackgroundId(null);
        setBgFeedback({
          type: 'ok',
          message: isId ? 'Background profil diperbarui.' : 'Profile background updated.',
        });
      }
    } finally {
      setEquippingBgId(null);
    }
  };

  const handleCopyId = async () => {
    audioEngine.playClick();
    try {
      await navigator.clipboard.writeText(stripPlayerId(profile.playerId));
    } catch {
      // Ignore clipboard failure
    }
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1800);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setSavedMsg(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateAvatarUploadFile(file);
    if (!validation.ok) {
      if (validation.code === 'FILE_TOO_LARGE') {
        setError(t(language, 'photoSizeError'));
      } else if (validation.code === 'UNSUPPORTED_FORMAT') {
        setError(t(language, 'photoFormatError'));
      } else {
        setError(t(language, 'photoProcessError'));
      }
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      cropImgRef.current = img;
      setCropImgSize({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
      setCropZoom(1.1);
      setCropOffset({ x: 0, y: 0 });
      setCropSourceUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objectUrl;
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setError(t(language, 'photoProcessError'));
    };
    img.src = objectUrl;
  };

  const handleApplyCrop = () => {
    const img = cropImgRef.current;
    if (!img) return;
    audioEngine.playClick();

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_EXPORT_SIZE;
    canvas.height = AVATAR_EXPORT_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError(t(language, 'photoProcessError'));
      return;
    }

    const rect = computeSquareCropRect(
      img.naturalWidth || cropImgSize.w,
      img.naturalHeight || cropImgSize.h,
      cropZoom,
      cropOffset.x,
      cropOffset.y,
    );

    ctx.fillStyle = '#0c0e13';
    ctx.fillRect(0, 0, AVATAR_EXPORT_SIZE, AVATAR_EXPORT_SIZE);
    ctx.drawImage(
      img,
      rect.sx,
      rect.sy,
      rect.sWidth,
      rect.sHeight,
      0,
      0,
      AVATAR_EXPORT_SIZE,
      AVATAR_EXPORT_SIZE,
    );

    let exported = '';
    for (const quality of [0.88, 0.78, 0.68, 0.56, 0.44]) {
      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (candidate.length <= MAX_AVATAR_DATA_URL_LENGTH && isValidCustomAvatarDataUrl(candidate)) {
        exported = candidate;
        break;
      }
    }

    if (!exported) {
      setError(t(language, 'photoProcessError'));
      return;
    }

    setCustomAvatarUrl(exported);
    setCropSourceUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
  };

  const handleCancelCrop = () => {
    setCropSourceUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    audioEngine.playClick();
    setError(null);
    setSavedMsg(null);
    const trimmed = username.trim();
    if (!/^[a-zA-Z0-9_ .]{2,24}$/.test(trimmed)) {
      setError(
        isId
          ? 'Nama pemain harus 2 sampai 24 karakter (huruf, angka, spasi, titik, atau garis bawah).'
          : 'Username must be 2 to 24 characters using letters, numbers, spaces, underscore, or period.',
      );
      return;
    }
    setSaving(true);
    try {
      await onSaveProfile({
        username: trimmed,
        avatar,
        customAvatarUrl,
        frame,
      });
      setSavedMsg(t(language, 'profileSaved'));
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message.replace(/[-–—]/g, ' ')
          : isId
            ? 'Gagal menyimpan profil.'
            : 'Failed to save profile.',
      );
    } finally {
      setSaving(false);
    }
  };

  const formatRate = (w: number, m: number) => (m > 0 ? `${Math.round((w / m) * 100)}%` : '0%');

  const cropPreviewScale = Math.max(CROP_VIEW_SIZE / Math.max(1, cropImgSize.w), CROP_VIEW_SIZE / Math.max(1, cropImgSize.h)) * cropZoom;
  const maxPanPx = Math.max(0, (Math.max(cropImgSize.w, cropImgSize.h) * cropPreviewScale - CROP_VIEW_SIZE) / 2);

  const providerLabel =
    profile.authProvider === 'google'
      ? 'Google'
      : profile.authProvider === 'email'
        ? 'Email'
        : isId
          ? 'Sesi Tamu'
          : 'Guest';

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'profile')}
        className="w-full max-w-2xl zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        {/* Sticky Clean Header */}
        <div className="flex items-center justify-between px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-3.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-black text-[#f8f5ee] truncate">{t(language, 'profile')}</h2>
            <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/12 text-[10px] font-bold text-amber-300 shrink-0">
              {providerLabel}
            </span>
          </div>
          <button
            type="button"
            aria-label={isId ? 'Tutup Profil' : 'Close Profile'}
            onClick={onClose}
            className="w-9 h-9 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-4">
          {/* Redesigned Luxury Player Dossier Banner */}
          <div
            data-testid="profile-dossier-card"
            className="relative overflow-hidden rounded-2xl border border-amber-400/40 bg-[#0b0d13] shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
          >
            <ProfileBackgroundLayer
              backgroundId={displayedBackgroundId}
              variant="hero"
              scrim
              className="absolute inset-0 rounded-2xl"
            />

            {/* Top Metallic Brass Bar Strip */}
            <div className="relative z-10 flex items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-gradient-to-r from-[#171923]/95 via-[#1f1c14]/90 to-[#171923]/95 border-b border-amber-400/25">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-display text-[10px] sm:text-[11px] font-black tracking-[0.14em] sm:tracking-[0.16em] text-amber-300 uppercase whitespace-nowrap">
                  ZENN <span className="text-[#f8f5ee]">DOSSIER</span>
                </span>
                <span className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/12 text-[9px] font-bold text-zinc-200 shrink-0">
                  {providerLabel}
                </span>
              </div>

              <button
                type="button"
                aria-label={t(language, 'customizeTab')}
                title={t(language, 'customizeTab')}
                onClick={() => {
                  audioEngine.playClick();
                  setActiveTab('customize');
                }}
                className="w-8 h-8 rounded-lg bg-black/50 hover:bg-amber-400/20 border border-white/15 hover:border-amber-300/45 flex items-center justify-center text-[#e2d6be] hover:text-amber-200 cursor-pointer transition-colors shrink-0"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>

            {previewBackgroundId && (
              <div className="relative z-10 mx-3 sm:mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/65 border border-amber-300/40 px-3 py-1.5 text-[11px]">
                <span className="font-bold text-amber-200 flex items-center gap-1.5 min-w-0">
                  <Eye className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="truncate">
                    {t(language, 'bgPreviewingBadge')}: {isId ? displayedBgDef.nameId : displayedBgDef.nameEn}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playClick();
                    setPreviewBackgroundId(null);
                  }}
                  className="text-amber-300 hover:text-amber-200 font-black cursor-pointer shrink-0 whitespace-nowrap"
                >
                  {t(language, 'bgStopPreviewBtn')}
                </button>
              </div>
            )}

            {/* Main Dossier Body (responsive across 320px mobile & desktop) */}
            <div className="relative z-10 p-3.5 sm:p-5 space-y-3">
              <div className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-5">
                <div className="flex items-start sm:items-center gap-2.5 sm:gap-4 min-w-0 flex-1">
                  {/* Left Avatar + LV Plaque */}
                  <div className="flex flex-col items-center gap-1.5 shrink-0">
                    <div className="sm:hidden">
                      <PlayerAvatar
                        avatarId={avatar}
                        customAvatarUrl={customAvatarUrl}
                        frameId={frame}
                        username={username || profile.username}
                        size="lg"
                      />
                    </div>
                    <div className="hidden sm:block">
                      <PlayerAvatar
                        avatarId={avatar}
                        customAvatarUrl={customAvatarUrl}
                        frameId={frame}
                        username={username || profile.username}
                        size="xl"
                      />
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-black/75 border border-amber-300/50 text-[10px] font-mono-tabular font-black text-amber-300 shadow whitespace-nowrap">
                      LV.{levelProgress.level}
                      {levelProgress.isMaxLevel ? ' MAX' : ''}
                    </span>
                  </div>

                  {/* Center Identity Info */}
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="font-display text-base sm:text-2xl font-black text-[#f8f5ee] leading-tight break-words line-clamp-2 drop-shadow-sm">
                      {username || profile.username}
                    </div>

                    {onOpenGuild ? (
                      <button
                        type="button"
                        onClick={() => {
                          audioEngine.playClick();
                          onOpenGuild();
                        }}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-black/45 hover:bg-amber-400/18 border border-amber-300/25 text-[11px] sm:text-xs font-bold text-left max-w-full cursor-pointer transition-colors"
                      >
                        <Shield className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        {profile.guildName && profile.guildTag ? (
                          <span className="text-amber-200 break-words leading-snug">
                            [{profile.guildTag}] {profile.guildName}
                          </span>
                        ) : (
                          <span className="text-[#c5b9a3] break-words leading-snug">{t(language, 'noGuildYetLabel')}</span>
                        )}
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs font-bold min-w-0">
                        <Shield className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        {profile.guildName && profile.guildTag ? (
                          <span className="text-amber-200 break-words leading-snug">
                            [{profile.guildTag}] {profile.guildName}
                          </span>
                        ) : (
                          <span className="text-[#c5b9a3] break-words leading-snug">{t(language, 'noGuildYetLabel')}</span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/50 border border-sky-300/30 text-xs font-mono-tabular font-black text-sky-200 whitespace-nowrap">
                        <ThumbsUp className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                        <span data-testid="profile-likes-count">{(profile.likesCount ?? 0).toLocaleString()}</span>
                        <span className="text-[10px] font-sans font-bold text-sky-200/80">
                          {t(language, 'likesLabel')}
                        </span>
                      </span>

                      <div className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/50 border border-white/15 text-xs font-mono-tabular font-bold text-[#e2d6be] whitespace-nowrap">
                        <span>
                          ID: <span className="text-amber-300">{formatPlayerId(profile.playerId)}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyId()}
                          aria-label={t(language, 'copyId')}
                          title={t(language, 'copyId')}
                          className="p-1 rounded hover:bg-white/15 text-[#f4f1ea] hover:text-amber-300 cursor-pointer transition-colors"
                        >
                          {copiedId ? <Check className="w-3.5 h-3.5 text-amber-300" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Rank Crest Medallion */}
                <div className="flex flex-col items-center gap-1.5 shrink-0">
                  {onOpenRankTiers ? (
                    <button
                      type="button"
                      data-testid="profile-rank-tiers-btn"
                      onClick={() => {
                        audioEngine.playClick();
                        onOpenRankTiers();
                      }}
                      title={`${rank.label} (${rank.points} RP)`}
                      aria-label={`${rank.label} — ${t(language, 'viewRankTiers')}`}
                      className="group flex flex-col items-center gap-1 cursor-pointer"
                    >
                      <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-black/60 group-hover:bg-black/80 border border-amber-300/45 group-hover:border-amber-300/85 flex items-center justify-center shadow-[0_0_24px_rgba(245,158,11,0.18)] transition-all">
                        <RankShieldIcon tier={rank.tier} className="w-8 h-8 sm:w-11 sm:h-11 drop-shadow" />
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-black/60 border border-amber-300/35 text-[9px] sm:text-[10px] font-bold text-amber-200 whitespace-nowrap">
                        <span className="sm:hidden">{isId ? 'Tier Rank' : 'Rank Tiers'}</span>
                        <span className="hidden sm:inline">{t(language, 'viewRankTiers')}</span>
                      </span>
                    </button>
                  ) : (
                    <div
                      title={`${rank.label} (${rank.points} RP)`}
                      aria-label={rank.label}
                      className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-black/60 border border-amber-300/40 flex items-center justify-center shadow-inner"
                    >
                      <RankShieldIcon tier={rank.tier} className="w-8 h-8 sm:w-11 sm:h-11 drop-shadow" />
                    </div>
                  )}
                </div>
              </div>

              {/* Dedicated Full-Width Mobile Player ID + Copy Strip (prevents wrapping on 320-430px) */}
              <div className="sm:hidden flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-black/55 border border-white/15">
                <div className="text-xs font-mono-tabular font-bold text-[#e2d6be] whitespace-nowrap">
                  ID: <span className="text-amber-300">{formatPlayerId(profile.playerId)}</span>
                </div>
                <button
                  type="button"
                  data-testid="profile-copy-id-mobile-btn"
                  onClick={() => void handleCopyId()}
                  aria-label={t(language, 'copyId')}
                  className="min-h-[36px] px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-[#f4f1ea] hover:text-amber-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                >
                  {copiedId ? <Check className="w-3.5 h-3.5 text-amber-300" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId ? t(language, 'copied') : t(language, 'copyId')}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Segmented Tabs */}
          <div className="grid grid-cols-2 gap-1.5 zenn-segmented-track">
            <button
              type="button"
              data-testid="profile-tab-stats"
              data-selected={activeTab === 'stats' ? 'true' : 'false'}
              onClick={() => {
                audioEngine.playClick();
                setActiveTab('stats');
              }}
              className="zenn-option-pill py-2.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{t(language, 'statsTab')}</span>
            </button>
            <button
              type="button"
              data-testid="profile-tab-customize"
              data-selected={activeTab === 'customize' ? 'true' : 'false'}
              onClick={() => {
                audioEngine.playClick();
                setActiveTab('customize');
              }}
              className="zenn-option-pill py-2.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{t(language, 'customizeTab')}</span>
            </button>
          </div>

          {activeTab === 'stats' && (
            <div className="space-y-4">
              {/* Lifetime XP & Max Level 100 Progression */}
              <div
                data-testid="profile-lifetime-xp-card"
                className="p-3.5 rounded-2xl neu-inset border border-amber-400/25 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-black text-[#f8f5ee]">
                      LV.{levelProgress.level}
                    </span>
                    {levelProgress.isMaxLevel && (
                      <span
                        data-testid="profile-max-level-pill"
                        className="px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/60 text-[10px] font-black uppercase tracking-wider text-amber-200"
                      >
                        {t(language, 'maxLevelBadge')}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono-tabular font-bold text-amber-300">
                    {t(language, 'lifetimeXpLabel')}: {levelProgress.lifetimeXp.toLocaleString()} XP
                  </div>
                </div>

                {levelProgress.isMaxLevel ? (
                  <div
                    data-testid="profile-max-level-banner"
                    className="px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500/20 via-emerald-500/15 to-amber-500/20 border border-amber-300/55 text-[11px] font-black tracking-wide text-amber-200 text-center"
                  >
                    {t(language, 'maxLevelStatusBadge')}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#d7c6a5]">
                      <span>
                        {levelProgress.xpIntoLevel.toLocaleString()} / {levelProgress.xpRequiredForNext.toLocaleString()} XP
                      </span>
                      <span className="text-amber-300 font-bold">
                        LV.{levelProgress.level + 1}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-black/55 border border-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-yellow-300 transition-all duration-500"
                        style={{ width: `${levelProgress.progressPct}%` }}
                      />
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-[#a69a87] leading-snug">
                  {t(language, 'rankedOnlyXpHint')}
                </p>
              </div>

              {/* Overall 4-stat grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="p-3 rounded-2xl neu-inset">
                  <div className="text-[11px] text-[#a69a87] font-semibold">{t(language, 'statsWins')}</div>
                  <div className="font-mono-tabular text-xl font-black text-sky-400 mt-0.5">{profile.wins}</div>
                </div>
                <div className="p-3 rounded-2xl neu-inset">
                  <div className="text-[11px] text-[#a69a87] font-semibold">{t(language, 'statsLosses')}</div>
                  <div className="font-mono-tabular text-xl font-black text-red-400 mt-0.5">{profile.losses}</div>
                </div>
                <div className="p-3 rounded-2xl neu-inset">
                  <div className="text-[11px] text-[#a69a87] font-semibold">{t(language, 'statsMatches')}</div>
                  <div className="font-mono-tabular text-xl font-black text-[#f8f5ee] mt-0.5">{profile.matches}</div>
                </div>
                <div className="p-3 rounded-2xl neu-inset">
                  <div className="text-[11px] text-[#a69a87] font-semibold">{t(language, 'statsWinRate')}</div>
                  <div className="font-mono-tabular text-xl font-black text-amber-300 mt-0.5">{winRate}%</div>
                </div>
              </div>

              {/* Mode Breakdown Grid with subtle win-rate bar */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  { label: t(language, 'stats8Ball'), data: stats.eightBall },
                  { label: t(language, 'stats9Ball'), data: stats.nineBall },
                  { label: t(language, 'statsRanked'), data: stats.ranked },
                  { label: t(language, 'statsVsPlayers'), data: stats.vsPlayers },
                  { label: t(language, 'statsVsBots'), data: stats.vsBots },
                ].map((row) => {
                  const pct = row.data.matches > 0 ? Math.round((row.data.wins / row.data.matches) * 100) : 0;
                  return (
                    <div
                      key={row.label}
                      className="p-3 rounded-2xl neu-inset text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#e2d6be]">{row.label}</span>
                        <span className="font-mono-tabular font-bold text-[#f8f5ee]">
                          {row.data.wins}W / {row.data.losses}L · {formatRate(row.data.wins, row.data.matches)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Exclusive Level Milestone Rewards (25, 50, 75, 100) */}
              <div
                data-testid="profile-level-rewards"
                className="p-4 rounded-2xl neu-inset border border-white/10 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5" />
                      <span>{t(language, 'levelRewardsTitle')}</span>
                    </h3>
                    <p className="text-[11px] text-[#a69a87] mt-0.5">
                      {t(language, 'levelRewardsSubtitle')}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono-tabular font-bold text-amber-200">
                    {LEVEL_MILESTONES.filter((m) => levelProgress.level >= m.level).length}/{LEVEL_MILESTONES.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {LEVEL_MILESTONES.map((m) => {
                    const reached = levelProgress.level >= m.level;
                    const avatarOwned = profile.ownedItems.includes(m.avatarId);
                    const bgOwned = ownedBackgrounds.includes(m.backgroundId);
                    const isClaimed = reached && (claimedMilestoneSet.has(m.level) || (avatarOwned && bgOwned));
                    const statusLabel = isClaimed
                      ? t(language, 'milestoneClaimed')
                      : reached
                        ? t(language, 'milestoneUnlocked')
                        : t(language, 'milestoneLocked');
                    const isAvatarEquipped = avatar === m.avatarId && !customAvatarUrl;
                    const isBgEquipped = activeBackgroundId === m.backgroundId;

                    return (
                      <div
                        key={m.level}
                        data-testid={`level-milestone-card-${m.level}`}
                        data-status={isClaimed ? 'claimed' : reached ? 'unlocked' : 'locked'}
                        className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                          reached
                            ? 'bg-white/[0.04] border-amber-400/35'
                            : 'bg-black/35 border-white/10 opacity-80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="px-2 py-0.5 rounded text-[10px] font-mono-tabular font-black border"
                              style={{
                                backgroundColor: `${m.accentHex}20`,
                                borderColor: `${m.accentHex}60`,
                                color: m.accentHex,
                              }}
                            >
                              LV.{m.level}
                            </span>
                            <span className="text-[10px] font-bold text-zinc-300">{m.rarity}</span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider border ${
                              isClaimed
                                ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                                : reached
                                  ? 'bg-amber-400/20 border-amber-300/50 text-amber-200'
                                  : 'bg-black/60 border-white/15 text-zinc-400'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <div className="w-11 h-11 rounded-full overflow-hidden border border-white/20 shrink-0">
                            <TierAvatarArtwork avatarId={m.avatarId} className="w-full h-full" />
                          </div>
                          <div className="relative flex-1 h-11 rounded-lg overflow-hidden border border-white/15 px-2.5 flex flex-col justify-center min-w-0">
                            <ProfileBackgroundLayer
                              backgroundId={m.backgroundId}
                              variant="swatch"
                              scrim
                              className="absolute inset-0 rounded-lg"
                            />
                            <div className="relative z-10 text-[11px] font-black text-white truncate drop-shadow-sm">
                              {m.avatarName}
                            </div>
                            <div className="relative z-10 text-[10px] font-semibold text-amber-200 truncate drop-shadow-sm">
                              {isId ? m.backgroundNameId : m.backgroundNameEn}
                            </div>
                          </div>
                        </div>

                        <div className="text-[10px] text-[#9b907e]">
                          {m.cumulativeXpRequired.toLocaleString()} XP · {t(language, 'notSoldInShopNote')}
                        </div>

                        {reached && (
                          <div className="flex items-center gap-1.5 pt-1 border-t border-white/8">
                            {avatarOwned && (
                              <button
                                type="button"
                                data-testid={`milestone-profile-equip-avatar-${m.level}`}
                                disabled={isAvatarEquipped}
                                onClick={() => {
                                  audioEngine.playClick();
                                  setAvatar(m.avatarId);
                                  setCustomAvatarUrl('');
                                  onQuickEquip?.(m.avatarId);
                                }}
                                className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 ${
                                  isAvatarEquipped
                                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 cursor-default'
                                    : 'neu-btn-gold cursor-pointer'
                                }`}
                              >
                                {isAvatarEquipped && <Check className="w-3 h-3" />}
                                <span>{isAvatarEquipped ? t(language, 'equippedLabel') : t(language, 'equipAvatarBtn')}</span>
                              </button>
                            )}
                            {bgOwned && onEquipBackground && (
                              <button
                                type="button"
                                data-testid={`milestone-profile-equip-bg-${m.level}`}
                                disabled={isBgEquipped || equippingBgId === m.backgroundId}
                                onClick={() => void handleEquipBg(m.backgroundId)}
                                className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 ${
                                  isBgEquipped
                                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 cursor-default'
                                    : 'neu-btn-blue cursor-pointer disabled:opacity-55'
                                }`}
                              >
                                {isBgEquipped && <Check className="w-3 h-3" />}
                                <span>{isBgEquipped ? t(language, 'equippedLabel') : t(language, 'equipBgBtn')}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Completed Match History */}
              <div className="space-y-2 pt-2 border-t border-white/10">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#a69a87]">
                  {t(language, 'recentMatches')} ({history.length})
                </h3>
                {history.length === 0 ? (
                  <div className="text-xs text-[#a69a87] py-4 text-center rounded-2xl neu-inset px-3">
                    {t(language, 'noCompletedMatches')}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {history.map((m) => (
                      <div
                        key={m.matchId}
                        className="flex items-center justify-between p-2.5 rounded-xl neu-inset text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${
                              m.result === 'win'
                                ? 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
                                : 'bg-red-500/15 text-red-400 border border-red-400/30'
                            }`}
                          >
                            {m.result}
                          </span>
                          <span className="text-[#f4f1ea] font-semibold">vs {m.opponentName}</span>
                        </div>
                        <div className="font-mono-tabular text-[#a69a87]">
                          {m.shots} {isId ? 'sodokan' : 'shots'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

        {activeTab === 'customize' && (
          <form onSubmit={handleSave} className="space-y-4">
            {/* Custom Photo Upload & Interactive Cropper */}
            <div className="p-3.5 sm:p-4 rounded-2xl neu-inset space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#d7c6a5] flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t(language, 'customPhotoTitle')}</span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    data-testid="avatar-upload-input"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    data-testid="avatar-upload-btn"
                    onClick={() => {
                      audioEngine.playClick();
                      fileInputRef.current?.click();
                    }}
                    className="px-3 py-1.5 rounded-lg neu-btn-blue text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>{customAvatarUrl ? t(language, 'replacePhoto') : t(language, 'uploadPhoto')}</span>
                  </button>
                  {customAvatarUrl && (
                    <button
                      type="button"
                      data-testid="avatar-remove-btn"
                      onClick={() => {
                        audioEngine.playClick();
                        setCustomAvatarUrl('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg neu-btn-crimson text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t(language, 'removePhoto')}</span>
                    </button>
                  )}
                </div>
              </div>

              {cropSourceUrl ? (
                <div data-testid="avatar-cropper" className="space-y-3 pt-1">
                  <div className="text-[11px] font-semibold text-amber-300 text-center">
                    {t(language, 'cropPhotoTitle')} · {t(language, 'cropDragHint')}
                  </div>
                  <div
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      dragRef.current = {
                        active: true,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: cropOffset.x,
                        origY: cropOffset.y,
                      };
                    }}
                    onPointerMove={(e) => {
                      if (!dragRef.current.active) return;
                      const dx = e.clientX - dragRef.current.startX;
                      const dy = e.clientY - dragRef.current.startY;
                      const denom = Math.max(24, maxPanPx || 60);
                      setCropOffset({
                        x: Math.max(-1, Math.min(1, dragRef.current.origX + dx / denom)),
                        y: Math.max(-1, Math.min(1, dragRef.current.origY + dy / denom)),
                      });
                    }}
                    onPointerUp={() => {
                      dragRef.current.active = false;
                    }}
                    className="relative mx-auto rounded-full overflow-hidden border-2 border-amber-400/75 shadow-lg cursor-grab active:cursor-grabbing touch-none bg-[#06070a]"
                    style={{ width: CROP_VIEW_SIZE, height: CROP_VIEW_SIZE }}
                  >
                    <img
                      src={cropSourceUrl}
                      alt={t(language, 'cropPhotoTitle')}
                      draggable={false}
                      className="absolute top-1/2 left-1/2 max-w-none select-none pointer-events-none"
                      style={{
                        width: cropImgSize.w * cropPreviewScale,
                        height: cropImgSize.h * cropPreviewScale,
                        transform: `translate(calc(-50% + ${cropOffset.x * maxPanPx}px), calc(-50% + ${cropOffset.y * maxPanPx}px))`,
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-3 px-2">
                    <ZoomIn className="w-4 h-4 text-amber-300 shrink-0" />
                    <span className="text-[11px] font-semibold text-[#a69a87] shrink-0">
                      {t(language, 'cropZoom')}
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={3.5}
                      step={0.05}
                      value={cropZoom}
                      onChange={(e) => setCropZoom(Number(e.target.value))}
                      className="w-full accent-amber-400 cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleCancelCrop}
                      className="px-3.5 py-1.5 rounded-lg neu-surface text-xs font-bold text-[#d7c6a5] cursor-pointer"
                    >
                      {t(language, 'cancelCrop')}
                    </button>
                    <button
                      type="button"
                      data-testid="avatar-apply-crop-btn"
                      onClick={handleApplyCrop}
                      className="px-4 py-1.5 rounded-lg neu-btn-gold text-xs font-bold cursor-pointer"
                    >
                      {t(language, 'applyCrop')}
                    </button>
                  </div>
                </div>
              ) : (
                !customAvatarUrl && (
                  <p className="text-[11px] text-[#a69a87]">{t(language, 'defaultAvatarHint')}</p>
                )
              )}
            </div>

            <div>
              <label htmlFor="profile-username" className="block text-xs font-bold text-[#d7c6a5] mb-1.5">
                {isId ? 'Ubah Nama Pemain' : 'Edit Username'}
              </label>
              <input
                id="profile-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username"
                maxLength={24}
                className="w-full px-3.5 py-2.5 rounded-xl neu-inset text-sm text-[#f4f1ea] placeholder:text-[#7c7264] focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <span className="block text-xs font-bold text-[#d7c6a5] mb-2">
                {isId ? 'Pilih Avatar Dimiliki' : 'Select Owned Avatar'}
              </span>
              <div className="flex flex-wrap gap-2.5">
                {ownedAvatarOptions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={item.name}
                    onClick={() => {
                      audioEngine.playClick();
                      setAvatar(item.id);
                    }}
                    className={`p-1 rounded-full border-2 transition-transform cursor-pointer ${
                      avatar === item.id && !customAvatarUrl
                        ? 'border-amber-400 scale-105'
                        : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                  >
                    {isSpecialSvgAvatarId(item.id) ? (
                      <TierAvatarArtwork
                        avatarId={item.id}
                        className="w-12 h-12 rounded-full overflow-hidden"
                      />
                    ) : (
                      <img
                        src={AVATAR_ASSETS[item.id]}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-full object-cover"
                      />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="flex items-center gap-1.5 text-xs font-bold text-[#d7c6a5] mb-2">
                <Award className="w-3.5 h-3.5 text-amber-400" />
                <span>{t(language, 'avatarBorderTitle')}</span>
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ownedFrames.map((item) => {
                  const selected = frame === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-selected={selected ? 'true' : 'false'}
                      onClick={() => {
                        audioEngine.playClick();
                        setFrame(item.id);
                      }}
                      className="zenn-option-card p-2 flex items-center gap-2 text-left text-xs font-bold cursor-pointer"
                    >
                      <PlayerAvatar
                        avatarId={avatar}
                        customAvatarUrl={customAvatarUrl}
                        frameId={item.id}
                        username={username || profile.username}
                        size="sm"
                      />
                      <span className="truncate">{item.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Profile Background Collection (7 Tiers) */}
            <div data-testid="profile-backgrounds-section" className="p-4 rounded-2xl neu-inset space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="flex items-center gap-1.5 text-xs font-bold text-[#f4e8ce]">
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t(language, 'profileBackgroundsTitle')}</span>
                  </span>
                  <p className="text-[11px] text-[#a69a87] mt-0.5">{t(language, 'profileBackgroundsDesc')}</p>
                </div>
                <span className="text-[11px] font-mono-tabular font-bold text-amber-300">
                  {ownedBackgrounds.length}/{PROFILE_BACKGROUNDS.length}
                </span>
              </div>

              {bgFeedback && (
                <div
                  data-testid="bg-collection-feedback"
                  className={`rounded-xl px-3 py-2 text-xs font-semibold border ${
                    bgFeedback.type === 'error'
                      ? 'bg-red-500/12 border-red-400/35 text-red-200'
                      : 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200'
                  }`}
                >
                  {bgFeedback.message}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PROFILE_BACKGROUNDS.map((bg) => {
                  const isOwned = ownedBackgrounds.includes(bg.id);
                  const isEquipped = activeBackgroundId === bg.id;
                  const isPreviewing = previewBackgroundId === bg.id;
                  const lockRequirementLabel = bg.requiredLevel
                    ? `LV.${bg.requiredLevel}`
                    : bg.unlockTier || '';

                  return (
                    <div
                      key={bg.id}
                      data-testid={`bg-card-${bg.id}`}
                      data-owned={isOwned ? 'true' : 'false'}
                      data-equipped={isEquipped ? 'true' : 'false'}
                      className={`rounded-xl border p-2.5 flex flex-col justify-between gap-2.5 transition-colors ${
                        isEquipped
                          ? 'bg-amber-400/[0.08] border-amber-300/65'
                          : isPreviewing
                            ? 'bg-sky-400/[0.08] border-sky-300/60'
                            : isOwned
                              ? 'bg-white/[0.03] border-white/14'
                              : 'bg-black/35 border-white/8 opacity-85'
                      }`}
                    >
                      {/* Visual Swatch Preview */}
                      <div className="relative h-20 rounded-xl overflow-hidden border border-white/12 p-2.5 flex flex-col justify-between">
                        <ProfileBackgroundLayer
                          backgroundId={bg.id}
                          variant="swatch"
                          scrim
                          className="absolute inset-0 rounded-xl"
                        />
                        <div className="relative z-10 flex items-center justify-between gap-1.5">
                          <span className="px-2 py-0.5 rounded bg-black/55 border border-white/15 text-[10px] font-bold text-[#f8f5ee]">
                            {bg.tierLabel}
                          </span>
                          {isEquipped ? (
                            <span className="px-2 py-0.5 rounded bg-amber-400 text-[#090a0d] text-[10px] font-black uppercase tracking-wider">
                              {t(language, 'bgActiveBadge')}
                            </span>
                          ) : isPreviewing ? (
                            <span className="px-2 py-0.5 rounded bg-sky-400 text-[#090a0d] text-[10px] font-black uppercase tracking-wider">
                              {t(language, 'bgPreviewingBadge')}
                            </span>
                          ) : isOwned ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                              {t(language, 'bgOwnedBadge')}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-black/60 border border-white/15 text-zinc-300 text-[10px] font-semibold inline-flex items-center gap-1">
                              <Lock className="w-2.5 h-2.5" />
                              <span>{lockRequirementLabel}</span>
                            </span>
                          )}
                        </div>
                        <div className="relative z-10 flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-black text-white truncate drop-shadow-sm">
                            {isId ? bg.nameId : bg.nameEn}
                          </span>
                          <span className="text-[10px] font-semibold text-amber-200 shrink-0 drop-shadow-sm">
                            {isId ? bg.effectLabelId : bg.effectLabelEn}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-[#b4a996] leading-snug line-clamp-2">
                        {isId ? bg.subtitleId : bg.subtitleEn}
                      </p>

                      {/* Action Row */}
                      <div className="flex items-center gap-2 pt-1 border-t border-white/8">
                        <button
                          type="button"
                          data-testid={`preview-bg-${bg.id}`}
                          onClick={() => {
                            audioEngine.playClick();
                            setPreviewBackgroundId((cur) => (cur === bg.id ? null : bg.id));
                          }}
                          className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                            isPreviewing
                              ? 'bg-sky-500/20 border border-sky-400/50 text-sky-200'
                              : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/12 text-zinc-200'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{isPreviewing ? t(language, 'bgStopPreviewBtn') : t(language, 'bgPreviewBtn')}</span>
                        </button>

                        {isOwned ? (
                          <button
                            type="button"
                            data-testid={`equip-bg-${bg.id}`}
                            disabled={isEquipped || !onEquipBackground || equippingBgId === bg.id}
                            onClick={() => void handleEquipBg(bg.id)}
                            className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 ${
                              isEquipped
                                ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 cursor-default'
                                : 'neu-btn-gold cursor-pointer disabled:opacity-60'
                            }`}
                          >
                            {isEquipped ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                            <span>{isEquipped ? t(language, 'bgEquippedBtn') : t(language, 'bgEquipBtn')}</span>
                          </button>
                        ) : (
                          <span className="flex-1 py-1.5 px-2.5 rounded-lg bg-black/35 border border-white/10 text-zinc-400 text-[11px] font-semibold flex items-center justify-center gap-1">
                            <Lock className="w-3 h-3" />
                            <span>
                              {bg.requiredLevel
                                ? lockRequirementLabel
                                : `${t(language, 'bgLockedTier')} ${lockRequirementLabel}`}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {error && <div className="text-xs font-semibold text-red-400">{error}</div>}
            {savedMsg && <div className="text-xs font-semibold text-amber-300">{savedMsg}</div>}

            <button
              type="submit"
              disabled={saving}
              data-testid="save-profile-btn"
              className="w-full sm:w-auto px-5 py-2.5 min-h-[42px] rounded-xl neu-btn-gold text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? t(language, 'saving') : t(language, 'saveChanges')}</span>
            </button>
          </form>
        )}
        </div>
      </div>
    </div>
  );
};
