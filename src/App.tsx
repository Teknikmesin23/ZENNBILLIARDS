import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { DailyRewardModal } from './components/DailyRewardModal.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { FriendsModal } from './components/FriendsModal.tsx';
import { GameView, type OnlineMatchInit } from './components/GameView.tsx';
import { GuildModal } from './components/GuildModal.tsx';
import { LeaderboardModal } from './components/LeaderboardModal.tsx';
import { LevelMilestoneModal } from './components/LevelMilestoneModal.tsx';
import { MainMenu } from './components/MainMenu.tsx';
import { PracticeSetupModal, type PracticeLaunchConfig, type PracticeSubMode } from './components/PracticeSetupModal.tsx';
import { PrivateRoomModal, type RoomStateView } from './components/PrivateRoomModal.tsx';
import { ProfileModal, type SaveProfilePayload } from './components/ProfileModal.tsx';
import { QuickMatchModal } from './components/QuickMatchModal.tsx';
import { RankedMatchModal } from './components/RankedMatchModal.tsx';
import { RankPromotionModal, type TierClaimResult } from './components/RankPromotionModal.tsx';
import { RankTiersModal } from './components/RankTiersModal.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { ShopModal } from './components/ShopModal.tsx';
import { SplashScreen } from './components/SplashScreen.tsx';
import { detectRankPromotionTransition, type RankPromotionTransition } from './game/backgrounds.ts';
import { DEFAULT_FREE_OWNED_ITEMS, SHOP_CATALOG } from './game/constants.ts';
import {
  isLevelMilestoneAvatarId,
  LEVEL_MILESTONES,
  MAX_ACCOUNT_LEVEL,
  type LevelMilestoneRewardDef,
} from './game/level.ts';
import { generateRandomPlayerId } from './game/playerId.ts';
import { computeQuickMatchClientSettlement } from './game/quickMatchAi.ts';
import { createEmptyPlayerStats } from './game/rank.ts';
import { extractRoomCode } from './game/roomCode.ts';
import type {
  AiDifficulty,
  GameVariant,
  GuildDetail,
  OnlineParticipantMeta,
  RankTier,
  ShopItemDef,
  UserProfile,
  UserSettings,
} from './game/types.ts';
import {
  applyLocalEquipBackground,
  applyLocalTierRewardClaim,
  clearStoredGuestSession,
  loadLocalSettings,
  saveLocalSettings,
  saveStoredGuestSession,
  saveStoredLocalGuestProfile,
} from './services/apiFallback.ts';
import { audioEngine } from './services/audio.ts';
import {
  claimTierRewardViaSupabase,
  DEFAULT_SETTINGS,
  equipProfileBackgroundViaSupabase,
  equipShopItemViaSupabase,
  loadSupabaseSettings,
  logoutSupabase,
  recordQuickAiMatchViaSupabase,
  refreshSupabaseSession,
  supabase,
  syncSupabaseUserProfile,
  testSupabaseConnection,
  updateSupabaseProfileFields,
  updateSupabaseSettings,
  uploadCustomAvatarToSupabaseStorage,
} from './services/supabase.ts';
import { fetchMyGuildStateViaSupabase } from './services/supabaseGuilds.ts';
import {
  respondSupabaseRoomInvite,
  restoreActiveSupabaseSession,
  subscribeSupabaseRoomInvites,
} from './services/supabaseRooms.ts';

type AppScreen = 'splash' | 'auth' | 'menu' | 'playing';
type ActiveModal =
  | null
  | 'private_room'
  | 'quick_match'
  | 'ranked'
  | 'practice_setup'
  | 'friends'
  | 'guild'
  | 'shop'
  | 'leaderboard'
  | 'profile'
  | 'rank'
  | 'settings'
  | 'daily_reward';

export function AppContent() {
  const params = new URLSearchParams(window.location.search);
  const autoStart = params.get('autostart') === '1';
  let storedOAuthRoom = '';
  try {
    storedOAuthRoom = window.sessionStorage.getItem('zenn_pending_room') || '';
  } catch {
    storedOAuthRoom = '';
  }
  const inviteRoomParam = extractRoomCode(params.get('room') || storedOAuthRoom || '');

  const initialVariant: GameVariant = params.get('variant') === '9ball' ? '9ball' : '8ball';
  const rawSub = params.get('submode');
  const initialSubMode: PracticeSubMode =
    rawSub === 'solo' ||
    rawSub === 'local_2p' ||
    rawSub === 'local_2v2_ai' ||
    rawSub === 'local_2v2_pass' ||
    rawSub === 'vs_ai'
      ? rawSub
      : 'vs_ai';
  const rawAi = params.get('ai');
  const initialAiDiff: AiDifficulty =
    rawAi === 'club' || rawAi === 'semipro' || rawAi === 'pro' ? rawAi : 'pro';

  const [screen, setScreen] = useState<AppScreen>(autoStart ? 'playing' : 'splash');
  const [token, setToken] = useState<string>('');
  const [isSupabaseAccount, setIsSupabaseAccount] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(
    autoStart
      ? {
          uid: 'practice_autostart',
          playerId: generateRandomPlayerId(),
          username: 'Practice_Pro',
          avatar: 'avatar_ace',
          frame: 'frame_bronze',
          equippedCue: 'cue_basic',
          equippedTable: 'table_tournament_blue',
          equippedVenue: 'venue_billiard_cafe',
          equippedEffect: 'effect_classic',
          ownedItems: [...DEFAULT_FREE_OWNED_ITEMS],
          level: 1,
          xp: 0,
          coins: 15000,
          rating: 1000,
          rankPoints: 0,
          highestRankPoints: 0,
          wins: 0,
          losses: 0,
          matches: 0,
          stats: createEmptyPlayerStats(),
          dailyStreak: 0,
          lastDailyClaim: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
      : null,
  );
  const profileRef = useRef<UserProfile | null>(profile);
  profileRef.current = profile;

  const [settings, setSettings] = useState<UserSettings>(() => loadLocalSettings(DEFAULT_SETTINGS));
  const [modal, setModal] = useState<ActiveModal>(null);
  const [pendingGuildBadgeCount, setPendingGuildBadgeCount] = useState(0);
  const [profileInitialTab, setProfileInitialTab] = useState<'stats' | 'customize'>('stats');
  const [promotionBanner, setPromotionBanner] = useState<RankPromotionTransition | null>(null);
  const lastObservedRankRef = useRef<number | null>(null);
  const [milestoneQueue, setMilestoneQueue] = useState<LevelMilestoneRewardDef[]>([]);
  const lastObservedLevelRef = useRef<number | null>(null);
  const shownMilestoneLevelsRef = useRef<Set<number>>(new Set());
  const [practiceInitialSubMode, setPracticeInitialSubMode] = useState<PracticeSubMode>('vs_ai');
  const [shopTab, setShopTab] = useState<ShopItemDef['category']>('cue');
  const [practiceConfig, setPracticeConfig] = useState<PracticeLaunchConfig>({
    variant: initialVariant,
    subMode: initialSubMode,
    aiDifficulty: initialAiDiff,
  });
  const wsStatus: 'connected' | 'connecting' | 'disconnected' = isSupabaseAccount ? 'connected' : 'disconnected';

  // Multiplayer Room / Active Match State
  const [room, setRoom] = useState<RoomStateView | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [inviteFriendTarget, setInviteFriendTarget] = useState<{ uid: string; username: string } | null>(null);
  const [pendingRoomCode, setPendingRoomCode] = useState<string>(inviteRoomParam);
  const [autoJoinRoom, setAutoJoinRoom] = useState<boolean>(Boolean(inviteRoomParam));
  const [activeOnlineMatch, setActiveOnlineMatch] = useState<OnlineMatchInit | null>(null);
  const activeOnlineMatchRef = useRef<OnlineMatchInit | null>(activeOnlineMatch);
  activeOnlineMatchRef.current = activeOnlineMatch;
  const roomStateRef = useRef<RoomStateView | null>(room);
  roomStateRef.current = room;
  const [pendingInvite, setPendingInvite] = useState<{
    inviteId?: string;
    roomCode: string;
    entryFee: number;
    from: { uid: string; username: string; avatar: string };
  } | null>(null);

  const refreshMyGuildSummary = useCallback(async (uid: string) => {
    try {
      const res = await fetchMyGuildStateViaSupabase();
      if (!res.ok) return;
      const myMember = res.guild?.members.find((m) => m.userId === uid);
      const isManager =
        res.myRole === 'leader' || res.myRole === 'acting_leader' || res.myRole === 'admin';
      const badgeCount =
        res.incomingInvites.length + (isManager ? res.guild?.pendingRequests.length ?? 0 : 0);
      setPendingGuildBadgeCount(badgeCount);
      setProfile((prev) =>
        prev && prev.uid === uid
          ? {
              ...prev,
              likesCount: res.likesCount,
              guildId: res.guild ? res.guild.id : null,
              guildName: res.guild ? res.guild.name : null,
              guildTag: res.guild ? res.guild.tag : null,
              guildRole: myMember ? myMember.role : null,
            }
          : prev,
      );
    } catch {
      // Silently ignore if guild migration is not yet applied in Supabase
    }
  }, []);

  // Sync body[data-state] for observability
  useEffect(() => {
    document.body.dataset.state = screen;
  }, [screen]);

  // Startup Supabase connection check
  useEffect(() => {
    void testSupabaseConnection();
  }, []);

  // Keep audio engine synced with user settings
  useEffect(() => {
    audioEngine.setSfxEnabled(settings.sfxEnabled);
    audioEngine.setMusicEnabled(settings.musicEnabled);
    audioEngine.setMusicVolume(settings.musicVolume ?? 0.35);
  }, [settings.sfxEnabled, settings.musicEnabled, settings.musicVolume]);

  // Subscribe to Supabase cross-device room invites
  useEffect(() => {
    if (!isSupabaseAccount || !profile?.uid) return undefined;
    return subscribeSupabaseRoomInvites(profile.uid, (inv) => {
      audioEngine.playNotification();
      setPendingInvite({
        inviteId: inv.inviteId,
        roomCode: inv.roomCode,
        entryFee: inv.entryFee,
        from: {
          uid: inv.hostId,
          username: inv.hostName,
          avatar: inv.hostAvatar,
        },
      });
    });
  }, [isSupabaseAccount, profile?.uid]);

  const finishAuthentication = useCallback(
    async (authToken: string, initialProfile: UserProfile, supabaseBacked: boolean) => {
      audioEngine.unlock();
      setIsSupabaseAccount(supabaseBacked);
      try {
        window.sessionStorage.removeItem('zenn_pending_room');
      } catch {
        // Ignore storage errors
      }

      const activeToken = authToken;
      const syncedProfile = initialProfile;

      setToken(activeToken);
      if (!supabaseBacked && activeToken) {
        saveStoredGuestSession(activeToken, syncedProfile);
      }

      const localSet = loadLocalSettings(DEFAULT_SETTINGS);
      if (supabaseBacked) {
        const loadedSettings = await loadSupabaseSettings(syncedProfile.uid);
        const mergedSettings = { ...localSet, ...loadedSettings };
        setSettings(mergedSettings);
        saveLocalSettings(mergedSettings);
      } else {
        setSettings(localSet);
      }

      lastObservedRankRef.current = syncedProfile.rankPoints ?? 0;
      lastObservedLevelRef.current = Math.min(MAX_ACCOUNT_LEVEL, Math.max(1, syncedProfile.level || 1));
      shownMilestoneLevelsRef.current = new Set(syncedProfile.claimedLevelMilestones || []);
      setPromotionBanner(null);
      setMilestoneQueue([]);
      setProfile(syncedProfile);
      setScreen('menu');

      if (supabaseBacked) {
        void refreshMyGuildSummary(syncedProfile.uid);
      } else {
        setPendingGuildBadgeCount(0);
      }

      if (inviteRoomParam) {
        setPendingRoomCode(inviteRoomParam);
        setAutoJoinRoom(true);
        setModal('private_room');
      } else if (supabaseBacked) {
        const restored = await restoreActiveSupabaseSession(syncedProfile.uid);
        if (restored.activeMatch && !activeOnlineMatchRef.current) {
          setRoom(null);
          setModal(null);
          setActiveOnlineMatch(restored.activeMatch as OnlineMatchInit);
          setScreen('playing');
        } else if (restored.activeRoom && !roomStateRef.current && !activeOnlineMatchRef.current) {
          setRoom(restored.activeRoom);
          setModal('private_room');
        }
      }
    },
    [inviteRoomParam, refreshMyGuildSummary],
  );

  // Handle splash completion & check active Supabase session (Google, Email, or Anonymous)
  const handleSplashComplete = useCallback(async () => {
    if (supabase) {
      try {
        const session = await refreshSupabaseSession();
        if (session?.user && session.access_token) {
          const prof = await syncSupabaseUserProfile(session.user);
          await finishAuthentication(session.access_token, prof, true);
          return;
        }
      } catch {
        // Auth succeeded; AuthScreen detects session and offers Retry Profile Sync
      }
    }
    clearStoredGuestSession();
    setScreen((cur) => (cur === 'splash' ? 'auth' : cur));
  }, [finishAuthentication]);

  const handleUpdateSettings = (next: UserSettings) => {
    setSettings(next);
    saveLocalSettings(next);
    if (isSupabaseAccount && profile) {
      void updateSupabaseSettings(profile.uid, next).catch(() => {});
    }
  };

  const handleSaveProfile = async (payload: SaveProfilePayload) => {
    if (!profile) return;
    let finalCustomAvatarUrl = payload.customAvatarUrl;
    if (isSupabaseAccount && finalCustomAvatarUrl.startsWith('data:image/')) {
      const uploadedUrl = await uploadCustomAvatarToSupabaseStorage(profile.uid, finalCustomAvatarUrl);
      if (uploadedUrl) {
        finalCustomAvatarUrl = uploadedUrl;
      }
    }

    let updated: UserProfile = {
      ...profile,
      username: payload.username,
      avatar: payload.avatar,
      customAvatarUrl: finalCustomAvatarUrl,
      frame: payload.frame,
    };

    if (isSupabaseAccount) {
      const supaUpdated = await updateSupabaseProfileFields(profile.uid, {
        username: payload.username,
        avatar: payload.avatar,
        customAvatarUrl: finalCustomAvatarUrl,
        frame: payload.frame,
      });
      if (supaUpdated) {
        updated = supaUpdated;
      }
    }

    setProfile(updated);
    if (!isSupabaseAccount && token) {
      saveStoredGuestSession(token, updated);
    }
    if (!isSupabaseAccount && updated.uid.startsWith('local_guest_')) {
      saveStoredLocalGuestProfile(updated);
    }
  };

  const handleQuickEquip = useCallback(
    (itemId: string) => {
      const isMilestoneAvatar = isLevelMilestoneAvatarId(itemId);
      const item = SHOP_CATALOG.find((entry) => entry.id === itemId);
      if (!item && !isMilestoneAvatar) return;

      const cur = profileRef.current;
      setProfile((prev) => {
        if (!prev) return prev;
        if (isMilestoneAvatar) {
          if (!prev.ownedItems.includes(itemId)) return prev;
          const next: UserProfile = {
            ...prev,
            avatar: itemId,
            customAvatarUrl: '',
            updatedAt: new Date().toISOString(),
          };
          if (!isSupabaseAccount && next.uid.startsWith('local_guest_')) {
            saveStoredLocalGuestProfile(next);
          }
          return next;
        }
        if (!item) return prev;
        if ((item.price > 0 || item.unlockTier) && !prev.ownedItems.includes(item.id)) return prev;
        const ownedItems = prev.ownedItems.includes(item.id)
          ? prev.ownedItems
          : [...prev.ownedItems, item.id];
        const next: UserProfile = { ...prev, ownedItems };
        if (item.category === 'cue') next.equippedCue = item.id;
        if (item.category === 'table') next.equippedTable = item.id;
        if (item.category === 'venue') next.equippedVenue = item.id;
        if (item.category === 'avatar') {
          next.avatar = item.id;
          next.customAvatarUrl = '';
        }
        if (item.category === 'frame') next.frame = item.id;
        if (item.category === 'effect') next.equippedEffect = item.id;

        if (!isSupabaseAccount && next.uid.startsWith('local_guest_')) {
          saveStoredLocalGuestProfile(next);
        }
        return next;
      });

      if (isSupabaseAccount) {
        void equipShopItemViaSupabase(itemId, cur ?? undefined)
          .then((res) => {
            if (res.ok) setProfile(res.profile);
          })
          .catch(() => {});
      }
    },
    [isSupabaseAccount],
  );

  const handleClaimTierReward = useCallback(
    async (tier: RankTier): Promise<TierClaimResult> => {
      const cur = profileRef.current;
      if (!cur) return { ok: false, error: 'Profile unavailable' };

      if (isSupabaseAccount) {
        const res = await claimTierRewardViaSupabase(tier, cur);
        if (res.ok) {
          setProfile(res.profile);
          return { ok: true, unlockedBackgroundId: res.reward.backgroundId };
        }
        return { ok: false, error: res.error };
      }

      const localRes = applyLocalTierRewardClaim(cur, tier);
      if (localRes.ok) {
        setProfile(localRes.profile);
        if (token) {
          saveStoredGuestSession(token, localRes.profile);
        }
        return { ok: true, unlockedBackgroundId: localRes.reward.backgroundId };
      }
      return { ok: false, error: localRes.error };
    },
    [isSupabaseAccount, token],
  );

  const handleEquipBackground = useCallback(
    async (backgroundId: string): Promise<{ ok: boolean; error?: string }> => {
      const cur = profileRef.current;
      if (!cur) return { ok: false, error: 'Profile unavailable' };

      if (isSupabaseAccount) {
        const res = await equipProfileBackgroundViaSupabase(backgroundId, cur);
        if (res.ok) {
          setProfile(res.profile);
          return { ok: true };
        }
        return { ok: false, error: res.error };
      }

      const localRes = applyLocalEquipBackground(cur, backgroundId);
      if (localRes.ok) {
        setProfile(localRes.profile);
        if (token) saveStoredGuestSession(token, localRes.profile);
        if (localRes.profile.uid.startsWith('local_guest_')) {
          saveStoredLocalGuestProfile(localRes.profile);
        }
        return { ok: true };
      }
      return { ok: false, error: localRes.error };
    },
    [isSupabaseAccount, token],
  );

  const handleEquipTierLoadout = useCallback(
    (avatarId: string, frameId: string) => {
      const cur = profileRef.current;
      if (!cur) return;
      if (!cur.ownedItems.includes(avatarId) || !cur.ownedItems.includes(frameId)) return;

      const updated: UserProfile = {
        ...cur,
        avatar: avatarId,
        customAvatarUrl: '',
        frame: frameId,
        updatedAt: new Date().toISOString(),
      };
      setProfile(updated);

      if (isSupabaseAccount) {
        void updateSupabaseProfileFields(cur.uid, {
          avatar: avatarId,
          customAvatarUrl: '',
          frame: frameId,
        })
          .then((prof) => {
            if (prof) setProfile(prof);
          })
          .catch(() => {});
      } else {
        if (token) saveStoredGuestSession(token, updated);
        if (updated.uid.startsWith('local_guest_')) {
          saveStoredLocalGuestProfile(updated);
        }
      }
    },
    [isSupabaseAccount, token],
  );

  const handleSettleQuickMatch = useCallback(
    async (payload: {
      won: boolean;
      entryFee: number;
      opponent: OnlineParticipantMeta;
      shots: number;
      durationSec: number;
      sessionId?: string;
    }): Promise<{
      ok?: boolean;
      alreadySettled?: boolean;
      error?: string;
      xpEarned: number;
      coinsEarned: number;
      baseCoinsEarned?: number;
      betCoinsWon?: number;
      ratingDelta: number;
    }> => {
      const curProf = profileRef.current;
      if (!curProf) {
        return { ok: false, error: 'Profile unavailable', xpEarned: 0, coinsEarned: 0, baseCoinsEarned: 0, betCoinsWon: 0, ratingDelta: 0 };
      }

      if (isSupabaseAccount) {
        const resolvedSessionId = payload.sessionId ?? practiceConfig.sessionId;
        const matchId =
          resolvedSessionId || `qm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const rpcRes = await recordQuickAiMatchViaSupabase({
          matchId,
          sessionId: resolvedSessionId,
          won: payload.won,
          entryFee: payload.entryFee,
          shots: payload.shots,
          duration: payload.durationSec,
          opponentName: payload.opponent.username,
          opponentAvatar: payload.opponent.avatar,
          opponentRating: payload.opponent.rating,
          gameVariant: practiceConfig.variant,
          currentProfile: curProf,
        });
        if (rpcRes.ok && rpcRes.profile) {
          setProfile(rpcRes.profile);
          if (curProf.guildId) {
            void refreshMyGuildSummary(curProf.uid);
          }
          return {
            ok: true,
            alreadySettled: rpcRes.alreadySettled,
            xpEarned: rpcRes.xpEarned || 0,
            coinsEarned: rpcRes.coinsEarned || 0,
            baseCoinsEarned: rpcRes.baseCoinsEarned,
            betCoinsWon: rpcRes.betCoinsWon,
            ratingDelta: rpcRes.ratingDelta || 0,
          };
        }
        return {
          ok: false,
          error: rpcRes.error || 'Match settlement failed on server.',
          xpEarned: 0,
          coinsEarned: 0,
          baseCoinsEarned: 0,
          betCoinsWon: 0,
          ratingDelta: 0,
        };
      }

      const settled = computeQuickMatchClientSettlement(
        curProf,
        payload.opponent.rating,
        payload.won,
        payload.entryFee,
        payload.shots,
      );
      setProfile(settled.nextProfile);
      if (!isSupabaseAccount && token) {
        saveStoredGuestSession(token, settled.nextProfile);
      }
      if (!isSupabaseAccount && settled.nextProfile.uid.startsWith('local_guest_')) {
        saveStoredLocalGuestProfile(settled.nextProfile);
      }
      return {
        ok: true,
        xpEarned: settled.xpEarned,
        coinsEarned: settled.coinsEarned,
        baseCoinsEarned: settled.baseCoinsEarned,
        betCoinsWon: settled.betPotWon,
        ratingDelta: settled.ratingDelta,
      };
    },
    [isSupabaseAccount, practiceConfig.sessionId, practiceConfig.variant, refreshMyGuildSummary, token],
  );

  const handleLogout = async () => {
    clearStoredGuestSession();
    if (isSupabaseAccount) {
      await logoutSupabase();
    }
    setToken('');
    setIsSupabaseAccount(false);
    setPendingGuildBadgeCount(0);
    lastObservedRankRef.current = null;
    lastObservedLevelRef.current = null;
    shownMilestoneLevelsRef.current = new Set();
    setPromotionBanner(null);
    setMilestoneQueue([]);
    setProfile(null);
    setActiveOnlineMatch(null);
    setRoom(null);
    setInviteFriendTarget(null);
    setModal(null);
    setScreen('auth');
  };

  if (screen === 'splash') {
    return <SplashScreen onComplete={handleSplashComplete} />;
  }

  if (screen === 'auth' || !profile) {
    return (
      <AuthScreen
        language={settings.language}
        onLanguageChange={(lang) => handleUpdateSettings({ ...settings, language: lang })}
        onAuthenticated={finishAuthentication}
      />
    );
  }

  if (screen === 'playing') {
    return (
      <GameView
        profile={profile}
        settings={settings}
        onlineMatch={activeOnlineMatch}
        practiceConfig={practiceConfig}
        onQuickEquip={handleQuickEquip}
        onSettleQuickMatch={handleSettleQuickMatch}
        onUpdateSettings={handleUpdateSettings}
        onOnlineMatchUpdate={(nextMatch) => {
          setActiveOnlineMatch(nextMatch);
        }}
        onProfileUpdate={(next) => {
          const prevPoints = lastObservedRankRef.current;
          const transition = detectRankPromotionTransition(prevPoints, next.rankPoints);
          lastObservedRankRef.current = next.rankPoints ?? 0;
          if (transition) {
            setPromotionBanner(transition);
          }

          const prevLevel = lastObservedLevelRef.current ?? next.level;
          const nextLevel = Math.min(MAX_ACCOUNT_LEVEL, Math.max(1, next.level || 1));
          lastObservedLevelRef.current = nextLevel;
          if (nextLevel > prevLevel) {
            const unlockedNow = LEVEL_MILESTONES.filter(
              (m) =>
                prevLevel < m.level &&
                nextLevel >= m.level &&
                !shownMilestoneLevelsRef.current.has(m.level),
            );
            if (unlockedNow.length > 0) {
              unlockedNow.forEach((m) => shownMilestoneLevelsRef.current.add(m.level));
              setMilestoneQueue((cur) => [...cur, ...unlockedNow]);
            }
          }

          setProfile(next);
          if (isSupabaseAccount && next.guildId && next.matches !== profile.matches) {
            void refreshMyGuildSummary(next.uid);
          }
          if (!isSupabaseAccount && token) {
            saveStoredGuestSession(token, next);
          }
        }}
        onExitToMenu={() => {
          setActiveOnlineMatch(null);
          setScreen('menu');
        }}
        onPlayAgainRanked={() => {
          setActiveOnlineMatch(null);
          setScreen('menu');
          setModal('ranked');
        }}
        onInviteFriendFromResult={() => {
          setActiveOnlineMatch(null);
          setScreen('menu');
          setAutoJoinRoom(false);
          setInviteFriendTarget(null);
          setModal('private_room');
        }}
      />
    );
  }

  return (
    <>
      <MainMenu
        profile={profile}
        settings={settings}
        wsStatus={wsStatus}
        pendingInvite={pendingInvite}
        onAcceptInvite={(code) => {
          if (pendingInvite?.inviteId) {
            void respondSupabaseRoomInvite(pendingInvite.inviteId, 'accepted').catch(() => {});
          }
          setPendingInvite(null);
          setRoomError(null);
          setPendingRoomCode(extractRoomCode(code));
          setAutoJoinRoom(true);
          setModal('private_room');
        }}
        onDismissInvite={() => {
          if (pendingInvite?.inviteId) {
            void respondSupabaseRoomInvite(pendingInvite.inviteId, 'declined').catch(() => {});
          }
          setPendingInvite(null);
        }}
        onOpenPrivateRoom={() => {
          setRoomError(null);
          setAutoJoinRoom(false);
          setInviteFriendTarget(null);
          setModal('private_room');
        }}
        onOpenQuickMatch={() => {
          setModal('quick_match');
        }}
        onOpenRanked={() => {
          setModal('ranked');
        }}
        onOpenPracticeArena={(initialSub = 'vs_ai') => {
          setPracticeInitialSubMode(initialSub);
          setModal('practice_setup');
        }}
        onOpenFriends={() => setModal('friends')}
        onOpenGuild={() => setModal('guild')}
        pendingGuildBadgeCount={pendingGuildBadgeCount}
        onOpenShop={(initialTab = 'cue') => {
          setShopTab(initialTab);
          setModal('shop');
        }}
        onOpenLeaderboard={() => setModal('leaderboard')}
        onOpenProfile={() => {
          setProfileInitialTab('stats');
          setModal('profile');
        }}
        onOpenSettings={() => setModal('settings')}
        onOpenDailyReward={() => setModal('daily_reward')}
        onOpenRankTiers={() => setModal('rank')}
      />

      {modal === 'private_room' && (
        <PrivateRoomModal
          currentProfile={profile}
          language={settings.language}
          token={token}
          isSupabaseAccount={isSupabaseAccount}
          room={room}
          initialJoinCode={pendingRoomCode}
          autoJoin={autoJoinRoom}
          inviteTarget={inviteFriendTarget}
          error={roomError}
          onTokenRefreshed={(freshTok, updatedProf) => {
            setToken(freshTok);
            if (updatedProf) {
              setProfile(updatedProf);
              if (!isSupabaseAccount) {
                saveStoredGuestSession(freshTok, updatedProf);
              }
            }
          }}
          onWalletCoinsSync={(coins) => {
            setProfile((prev) => (prev ? { ...prev, coins } : prev));
          }}
          onRoomChange={setRoom}
          onMatchStarted={(match) => {
            setRoom(null);
            setAutoJoinRoom(false);
            setPendingRoomCode('');
            setInviteFriendTarget(null);
            setModal(null);
            setActiveOnlineMatch(match);
            setScreen('playing');
          }}
          onError={setRoomError}
          onClose={() => {
            setRoom(null);
            setPendingRoomCode('');
            setAutoJoinRoom(false);
            setInviteFriendTarget(null);
            setModal(null);
          }}
        />
      )}

      {modal === 'quick_match' && (
        <QuickMatchModal
          token={token}
          playerCoins={profile.coins}
          playerProfile={profile}
          language={settings.language}
          onWalletCoinsSync={(coins) => {
            setProfile((prev) => (prev ? { ...prev, coins } : prev));
          }}
          onStartServerMatch={(matchPayload) => {
            setActiveOnlineMatch(matchPayload as unknown as OnlineMatchInit);
            setModal(null);
            setScreen('playing');
          }}
          onStartQuickMatch={(cfg) => {
            setPracticeConfig({
              variant: cfg.variant,
              subMode: 'vs_ai',
              aiDifficulty: 'pro',
              isQuickMatch: true,
              entryFee: cfg.entryFee,
              opponent: cfg.opponent,
              sessionId: cfg.sessionId,
            });
            setActiveOnlineMatch(null);
            setModal(null);
            setScreen('playing');
          }}
          onOpenPrivateRoom={() => {
            setRoomError(null);
            setAutoJoinRoom(false);
            setInviteFriendTarget(null);
            setModal('private_room');
          }}
          onClose={() => {
            setModal(null);
          }}
        />
      )}

      {modal === 'practice_setup' && (
        <PracticeSetupModal
          profile={profile}
          settings={settings}
          initialSubMode={practiceInitialSubMode}
          onStart={(cfg) => {
            setPracticeConfig(cfg);
            setActiveOnlineMatch(null);
            setModal(null);
            setScreen('playing');
          }}
          onQuickEquip={handleQuickEquip}
          onOpenArsenal={() => {
            setShopTab('cue');
            setModal('shop');
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'friends' && (
        <FriendsModal
          currentUid={profile.uid}
          currentPlayerId={profile.playerId}
          currentLocation={profile.location}
          language={settings.language}
          token={token}
          isSupabaseAccount={isSupabaseAccount}
          onLocationUpdated={(loc) => {
            setProfile((prev) => (prev ? { ...prev, location: loc } : prev));
          }}
          onInviteToPrivateRoom={(target) => {
            setRoomError(null);
            setAutoJoinRoom(false);
            setInviteFriendTarget(target || null);
            setModal('private_room');
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'shop' && (
        <ShopModal
          profile={profile}
          language={settings.language}
          token={token}
          isSupabaseAccount={isSupabaseAccount}
          initialCategory={shopTab}
          onProfileUpdate={(next) => {
            setProfile(next);
            if (!isSupabaseAccount && token) {
              saveStoredGuestSession(token, next);
            }
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'ranked' && (
        <RankedMatchModal
          token={token}
          profile={profile}
          language={settings.language}
          onStartServerMatch={(matchPayload) => {
            setActiveOnlineMatch(matchPayload as unknown as OnlineMatchInit);
            setModal(null);
            setScreen('playing');
          }}
          onOpenRankTiers={() => setModal('rank')}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'leaderboard' && (
        <LeaderboardModal
          currentUid={profile.uid}
          language={settings.language}
          token={token}
          isSupabaseAccount={isSupabaseAccount}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'guild' && (
        <GuildModal
          profile={profile}
          language={settings.language}
          isSupabaseAccount={isSupabaseAccount}
          onProfileUpdate={(next) => {
            setProfile(next);
            if (!isSupabaseAccount && token) {
              saveStoredGuestSession(token, next);
            }
          }}
          onMyGuildSynced={(guild: GuildDetail | null, likesCount?: number) => {
            const isManager =
              guild && profile
                ? guild.members.some(
                    (m) =>
                      m.userId === profile.uid &&
                      (m.role === 'leader' || m.role === 'acting_leader' || m.role === 'admin'),
                  )
                : false;
            setPendingGuildBadgeCount(isManager && guild ? guild.pendingRequests.length : 0);
            if (typeof likesCount === 'number') {
              setProfile((prev) => (prev ? { ...prev, likesCount } : prev));
            }
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'profile' && (
        <ProfileModal
          profile={profile}
          language={settings.language}
          token={token}
          isSupabaseAccount={isSupabaseAccount}
          initialTab={profileInitialTab}
          onSaveProfile={handleSaveProfile}
          onQuickEquip={handleQuickEquip}
          onEquipBackground={handleEquipBackground}
          onOpenRankTiers={() => setModal('rank')}
          onOpenGuild={() => setModal('guild')}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'settings' && (
        <SettingsModal
          profile={profile}
          settings={settings}
          isSupabaseAccount={isSupabaseAccount}
          onUpdateSettings={handleUpdateSettings}
          onEditProfile={() => {
            setProfileInitialTab('customize');
            setModal('profile');
          }}
          onLogout={handleLogout}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'daily_reward' && (
        <DailyRewardModal
          profile={profile}
          language={settings.language}
          token={token}
          isSupabaseAccount={isSupabaseAccount}
          onProfileUpdate={(next) => {
            setProfile(next);
            if (!isSupabaseAccount && token) {
              saveStoredGuestSession(token, next);
            }
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'rank' && (
        <RankTiersModal
          language={settings.language}
          profile={profile}
          isSupabaseAccount={isSupabaseAccount}
          onClaimTierReward={handleClaimTierReward}
          onEquipTierLoadout={handleEquipTierLoadout}
          onEquipBackground={handleEquipBackground}
          onOpenRanked={() => setModal('ranked')}
          onOpenLeaderboard={() => setModal('leaderboard')}
          onClose={() => setModal(null)}
        />
      )}

      {promotionBanner && (
        <RankPromotionModal
          transition={promotionBanner}
          profile={profile}
          language={settings.language}
          onClaimTierReward={handleClaimTierReward}
          onEquipBackground={handleEquipBackground}
          onViewCollection={() => {
            setPromotionBanner(null);
            setProfileInitialTab('customize');
            setModal('profile');
          }}
          onClose={() => setPromotionBanner(null)}
        />
      )}

      {!promotionBanner && milestoneQueue.length > 0 && (
        <LevelMilestoneModal
          milestone={milestoneQueue[0]}
          profile={profile}
          language={settings.language}
          onEquipAvatar={handleQuickEquip}
          onEquipBackground={handleEquipBackground}
          onViewCollection={() => {
            setMilestoneQueue((cur) => cur.slice(1));
            setProfileInitialTab('stats');
            setModal('profile');
          }}
          onClose={() => setMilestoneQueue((cur) => cur.slice(1))}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
