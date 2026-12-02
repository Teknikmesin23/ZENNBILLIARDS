import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Check,
  Coins,
  Copy,
  Crown,
  Filter,
  Info,
  Loader2,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  canJoinGuild,
  getAvailableMemberActions,
  getGuildLevelInfo,
  getGuildRolePermissions,
  getNextGuildUpgrade,
  GUILD_CREATION_COST,
  GUILD_EMBLEMS,
  GUILD_LOCATIONS,
  GUILD_MAX_CAPACITY,
  GUILD_MIN_LEVEL_OPTIONS,
  normalizeGuildTag,
  sortGuildMembers,
  validateCreateGuildInput,
  validateGuildCapacityUpgrade,
} from '../game/guild.ts';
import { formatPlayerId, stripPlayerId } from '../game/playerId.ts';
import { getRankFromPoints, TIER_ORDER } from '../game/rank.ts';
import type {
  GuildAcceptanceMode,
  GuildDetail,
  GuildInvite,
  GuildMember,
  GuildSummary,
  GuildType,
  RankTier,
  UserProfile,
} from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import {
  createGuildViaSupabase,
  disbandGuildViaSupabase,
  fetchGuildDetailViaSupabase,
  fetchGuildLeaderboardViaSupabase,
  fetchMyGuildStateViaSupabase,
  inviteToGuildViaSupabase,
  joinGuildViaSupabase,
  leaveGuildViaSupabase,
  likePlayerViaSupabase,
  manageGuildMemberViaSupabase,
  respondGuildInviteViaSupabase,
  reviewGuildRequestViaSupabase,
  searchGuildsViaSupabase,
  upgradeGuildCapacityViaSupabase,
} from '../services/supabaseGuilds.ts';
import { GuildEmblem } from './GuildEmblem.tsx';
import { MemberBannerCard } from './MemberBannerCard.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { RankShieldIcon } from './RankBadge.tsx';

type GuildScreenMode = 'hub' | 'browse' | 'create' | 'leaderboard';
type GuildHubTab = 'overview' | 'members' | 'activity' | 'approvals';

interface PendingConfirmAction {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

interface GuildModalProps {
  profile: UserProfile;
  language: Language;
  isSupabaseAccount: boolean;
  onProfileUpdate: (next: UserProfile) => void;
  onMyGuildSynced?: (guild: GuildDetail | null, likesCount?: number) => void;
  onClose: () => void;
}

export const GuildModal: React.FC<GuildModalProps> = ({
  profile,
  language,
  isSupabaseAccount,
  onProfileUpdate,
  onMyGuildSynced,
  onClose,
}) => {
  const isId = language === 'id';

  const [mode, setMode] = useState<GuildScreenMode>(profile.guildId ? 'hub' : 'browse');
  const [hubTab, setHubTab] = useState<GuildHubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [myGuild, setMyGuild] = useState<GuildDetail | null>(null);
  const [incomingInvites, setIncomingInvites] = useState<GuildInvite[]>([]);
  const [guildList, setGuildList] = useState<GuildSummary[]>([]);
  const [selectedGuildSummary, setSelectedGuildSummary] = useState<GuildSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<GuildSummary[]>([]);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [likingUserId, setLikingUserId] = useState<string | null>(null);

  // Browse filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | GuildType>('all');
  const [filterAcceptance, setFilterAcceptance] = useState<'all' | GuildAcceptanceMode>('all');
  const [filterOpenOnly, setFilterOpenOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Invite form
  const [invitePlayerIdInput, setInvitePlayerIdInput] = useState('');

  // Create Guild form
  const [createName, setCreateName] = useState('');
  const [createTag, setCreateTag] = useState('');
  const [createEmblem, setCreateEmblem] = useState<string>(GUILD_EMBLEMS[0].id);
  const [createSlogan, setCreateSlogan] = useState(isId ? 'Selamat datang di meja!' : 'Welcome to the table!');
  const [createLocation, setCreateLocation] = useState<string>(() => {
    const candidate = profile.location?.region || profile.location?.city || '';
    if (!candidate || candidate.toUpperCase() === 'UTC' || candidate.toUpperCase() === 'GMT') {
      return 'Indonesia';
    }
    return candidate;
  });
  const [createType, setCreateType] = useState<GuildType>('competitive');
  const [createAcceptance, setCreateAcceptance] = useState<GuildAcceptanceMode>('auto');
  const [createMinLevel, setCreateMinLevel] = useState<number>(1);
  const [createMinTier, setCreateMinTier] = useState<RankTier | null>(null);

  const syncProfileGuildFields = useCallback(
    (guild: GuildDetail | null, likesCount?: number, updatedCoins?: number) => {
      const me = guild?.members.find((m) => m.userId === profile.uid);
      const nextProf: UserProfile = {
        ...profile,
        coins: typeof updatedCoins === 'number' ? updatedCoins : profile.coins,
        likesCount: typeof likesCount === 'number' ? likesCount : profile.likesCount,
        guildId: guild ? guild.id : null,
        guildName: guild ? guild.name : null,
        guildTag: guild ? guild.tag : null,
        guildRole: me ? me.role : null,
      };
      onProfileUpdate(nextProf);
      onMyGuildSynced?.(guild, likesCount);
    },
    [onMyGuildSynced, onProfileUpdate, profile],
  );

  const loadBrowseList = useCallback(async () => {
    if (!isSupabaseAccount) return;
    const res = await searchGuildsViaSupabase({
      query: searchQuery,
      guildType: filterType,
      acceptance: filterAcceptance,
      onlyOpen: filterOpenOnly,
      limit: 30,
    });
    if (res.ok) {
      setGuildList(res.guilds);
      setSelectedGuildSummary((prev) => {
        if (prev) {
          const updated = res.guilds.find((g) => g.id === prev.id);
          if (updated) return updated;
        }
        return res.guilds[0] ?? null;
      });
    } else if (res.error) {
      setFeedback({ type: 'error', text: res.error });
    }
  }, [filterAcceptance, filterOpenOnly, filterType, isSupabaseAccount, searchQuery]);

  const loadLeaderboard = useCallback(async () => {
    if (!isSupabaseAccount) return;
    const res = await fetchGuildLeaderboardViaSupabase(25);
    if (res.ok) {
      setLeaderboard(res.guilds);
    } else if (res.error) {
      setFeedback({ type: 'error', text: res.error });
    }
  }, [isSupabaseAccount]);

  const loadInitialState = useCallback(async () => {
    if (!isSupabaseAccount) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const myRes = await fetchMyGuildStateViaSupabase();
      if (myRes.ok) {
        setMyGuild(myRes.guild);
        setIncomingInvites(myRes.incomingInvites);
        syncProfileGuildFields(myRes.guild, myRes.likesCount);
        if (myRes.guild) {
          setMode('hub');
        } else {
          setMode((cur) => (cur === 'hub' ? 'browse' : cur));
        }
      } else if (myRes.error) {
        setFeedback({ type: 'error', text: myRes.error });
      }
      await loadBrowseList();
    } finally {
      setLoading(false);
    }
  }, [isSupabaseAccount, loadBrowseList, syncProfileGuildFields]);

  useEffect(() => {
    void loadInitialState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode === 'leaderboard') {
      void loadLeaderboard();
    }
  }, [loadLeaderboard, mode]);

  const runGuardedMutation = async (fn: () => Promise<void>) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await fn();
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const myMemberRecord = useMemo(
    () => myGuild?.members.find((m) => m.userId === profile.uid) ?? null,
    [myGuild, profile.uid],
  );
  const myRole = myMemberRecord?.role ?? null;
  const permissions = getGuildRolePermissions(myRole);
  const sortedMembers = useMemo(
    () => (myGuild ? sortGuildMembers(myGuild.members) : []),
    [myGuild],
  );

  const handleCreateGuild = async (e: React.FormEvent) => {
    e.preventDefault();
    audioEngine.playClick();
    if (!isSupabaseAccount) {
      setFeedback({
        type: 'error',
        text: isId
          ? 'Masuk dengan akun Google atau Email untuk membuat Guild permanen lintas perangkat.'
          : 'Sign in with a Google or Email account to create a cross-device Guild.',
      });
      return;
    }

    const validation = validateCreateGuildInput(
      {
        name: createName,
        tag: createTag,
        emblemId: createEmblem,
        slogan: createSlogan,
        location: createLocation,
        guildType: createType,
        acceptanceMode: createAcceptance,
        minLevel: createMinLevel,
        minTier: createMinTier,
      },
      profile.coins,
      myGuild?.id ?? profile.guildId,
    );

    if (!validation.ok || !validation.value) {
      setFeedback({ type: 'error', text: validation.error || 'Invalid guild details.' });
      return;
    }

    await runGuardedMutation(async () => {
      const res = await createGuildViaSupabase(validation.value!);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error });
        return;
      }
      setMyGuild(res.guild);
      syncProfileGuildFields(res.guild, profile.likesCount, res.coins);
      setMode('hub');
      setHubTab('overview');
      setFeedback({
        type: 'ok',
        text: isId
          ? `Guild [${res.guild.tag}] ${res.guild.name} berhasil didirikan (${GUILD_CREATION_COST.toLocaleString()} koin)!`
          : `Guild [${res.guild.tag}] ${res.guild.name} created (${GUILD_CREATION_COST.toLocaleString()} coins)!`,
      });
    });
  };

  const handleJoinSelectedGuild = async (guild: GuildSummary) => {
    audioEngine.playClick();
    if (!isSupabaseAccount) {
      setFeedback({
        type: 'error',
        text: isId ? 'Masuk terlebih dahulu untuk bergabung ke Guild.' : 'Please sign in first to join a Guild.',
      });
      return;
    }

    await runGuardedMutation(async () => {
      const res = await joinGuildViaSupabase(guild.id);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error });
        return;
      }
      if (res.joined && res.guild) {
        setMyGuild(res.guild);
        syncProfileGuildFields(res.guild, profile.likesCount);
        setMode('hub');
        setHubTab('overview');
        setFeedback({
          type: 'ok',
          text: isId ? `Berhasil bergabung ke ${res.guild.name}!` : `Joined ${res.guild.name}!`,
        });
      } else if (res.pending) {
        await loadBrowseList();
        setFeedback({
          type: 'ok',
          text: isId
            ? 'Permintaan bergabung terkirim. Menunggu persetujuan Leader/Admin.'
            : 'Join request submitted. Waiting for Leader/Admin approval.',
        });
      }
    });
  };

  const handleRespondInvite = async (invite: GuildInvite, accept: boolean) => {
    audioEngine.playClick();
    await runGuardedMutation(async () => {
      const res = await respondGuildInviteViaSupabase(invite.id, accept);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error });
        return;
      }
      setIncomingInvites((prev) => prev.filter((i) => i.id !== invite.id));
      if (res.accepted && res.guild) {
        setMyGuild(res.guild);
        syncProfileGuildFields(res.guild, profile.likesCount);
        setMode('hub');
        setHubTab('overview');
        setFeedback({
          type: 'ok',
          text: isId ? `Bergabung ke guild ${res.guild.name}!` : `Joined guild ${res.guild.name}!`,
        });
      } else {
        setFeedback({
          type: 'ok',
          text: isId ? 'Undangan guild ditolak.' : 'Guild invite declined.',
        });
      }
    });
  };

  const handleUpgradeCapacity = () => {
    if (!myGuild) return;
    audioEngine.playClick();
    const check = validateGuildCapacityUpgrade(myGuild.capacity, myRole, profile.coins);
    if (!check.ok) {
      setFeedback({ type: 'error', text: check.error });
      return;
    }

    setConfirmAction({
      title: isId ? 'Upgrade Kapasitas Guild' : 'Upgrade Guild Capacity',
      body: isId
        ? `Tingkatkan kapasitas dari ${myGuild.capacity} menjadi ${check.nextCapacity} anggota dengan biaya ${check.cost.toLocaleString()} koin?`
        : `Upgrade guild capacity from ${myGuild.capacity} to ${check.nextCapacity} slots for ${check.cost.toLocaleString()} coins?`,
      confirmLabel: isId ? `Bayar ${check.cost.toLocaleString()} Koin` : `Pay ${check.cost.toLocaleString()} Coins`,
      onConfirm: async () => {
        await runGuardedMutation(async () => {
          const res = await upgradeGuildCapacityViaSupabase(myGuild.id);
          if (!res.ok) {
            setFeedback({ type: 'error', text: res.error });
            return;
          }
          setMyGuild(res.guild);
          syncProfileGuildFields(res.guild, profile.likesCount, res.coins);
          setFeedback({
            type: 'ok',
            text: isId
              ? `Kapasitas guild ditingkatkan menjadi ${res.capacity} anggota!`
              : `Guild capacity upgraded to ${res.capacity} members!`,
          });
        });
      },
    });
  };

  const handleMemberAction = (
    target: GuildMember,
    action: 'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick',
  ) => {
    if (!myGuild) return;
    const execute = async () => {
      await runGuardedMutation(async () => {
        const res = await manageGuildMemberViaSupabase(myGuild.id, target.userId, action);
        if (!res.ok) {
          setFeedback({ type: 'error', text: res.error });
          return;
        }
        if (res.guild) {
          setMyGuild(res.guild);
          syncProfileGuildFields(res.guild, profile.likesCount);
        }
        setFeedback({
          type: 'ok',
          text: isId ? `Status anggota ${target.username} diperbarui.` : `Updated ${target.username}'s guild role.`,
        });
      });
    };

    if (action === 'transfer_ownership') {
      setConfirmAction({
        title: t(language, 'guildActionTransfer'),
        body: isId
          ? `Anda yakin ingin menyerahkan kepemilikan penuh Guild kepada ${target.username}? Status Anda akan berubah menjadi Admin.`
          : `Transfer full Guild ownership to ${target.username}? Your role will become Admin.`,
        confirmLabel: t(language, 'guildActionTransfer'),
        danger: true,
        onConfirm: execute,
      });
      return;
    }

    if (action === 'kick') {
      setConfirmAction({
        title: t(language, 'guildActionKick'),
        body: isId
          ? `Keluarkan ${target.username} dari guild?`
          : `Remove ${target.username} from the guild?`,
        confirmLabel: t(language, 'guildActionKick'),
        danger: true,
        onConfirm: execute,
      });
      return;
    }

    void execute();
  };

  const handleReviewRequest = async (requestId: string, approve: boolean) => {
    audioEngine.playClick();
    await runGuardedMutation(async () => {
      const res = await reviewGuildRequestViaSupabase(requestId, approve);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error });
        return;
      }
      if (res.guild) {
        setMyGuild(res.guild);
        syncProfileGuildFields(res.guild, profile.likesCount);
      }
      setFeedback({
        type: 'ok',
        text: approve
          ? isId
            ? 'Pemain diterima ke dalam guild.'
            : 'Player accepted into the guild.'
          : isId
            ? 'Permintaan ditolak.'
            : 'Join request declined.',
      });
    });
  };

  const handleInvitePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myGuild) return;
    audioEngine.playClick();
    const digits = stripPlayerId(invitePlayerIdInput);
    if (digits.length !== 9) {
      setFeedback({
        type: 'error',
        text: isId ? 'Masukkan 9 digit Player ID yang valid.' : 'Enter a valid 9-digit Player ID.',
      });
      return;
    }
    await runGuardedMutation(async () => {
      const res = await inviteToGuildViaSupabase(myGuild.id, digits);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'Failed to send invite' });
        return;
      }
      setInvitePlayerIdInput('');
      setFeedback({
        type: 'ok',
        text: isId
          ? `Undangan guild dikirim ke Player ID ${formatPlayerId(digits)}.`
          : `Guild invite sent to Player ID ${formatPlayerId(digits)}.`,
      });
    });
  };

  const handleLikeMember = async (targetUserId: string) => {
    if (!myGuild || likingUserId) return;
    setLikingUserId(targetUserId);
    try {
      const res = await likePlayerViaSupabase(targetUserId);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error });
        return;
      }
      setMyGuild((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.map((m) =>
                m.userId === targetUserId
                  ? { ...m, likesCount: res.likesCount, likedByMe: true }
                  : m,
              ),
            }
          : prev,
      );
    } finally {
      setLikingUserId(null);
    }
  };

  const handleLeaveGuild = () => {
    if (!myGuild) return;
    audioEngine.playClick();
    setConfirmAction({
      title: t(language, 'guildLeaveBtn'),
      body: isId
        ? `Apakah Anda yakin ingin keluar dari [${myGuild.tag}] ${myGuild.name}?`
        : `Are you sure you want to leave [${myGuild.tag}] ${myGuild.name}?`,
      confirmLabel: t(language, 'guildLeaveBtn'),
      danger: true,
      onConfirm: async () => {
        await runGuardedMutation(async () => {
          const res = await leaveGuildViaSupabase(myGuild.id);
          if (!res.ok) {
            setFeedback({ type: 'error', text: res.error || 'Failed to leave guild' });
            return;
          }
          setMyGuild(null);
          syncProfileGuildFields(null, profile.likesCount);
          setMode('browse');
          await loadBrowseList();
          setFeedback({
            type: 'ok',
            text: isId ? 'Anda telah keluar dari guild.' : 'You left the guild.',
          });
        });
      },
    });
  };

  const handleDisbandGuild = () => {
    if (!myGuild) return;
    audioEngine.playClick();
    setConfirmAction({
      title: t(language, 'guildDisbandBtn'),
      body: isId
        ? `Bubarkan permanen guild [${myGuild.tag}] ${myGuild.name}? Seluruh anggota akan dikeluarkan dan tindakan ini tidak dapat dibatalkan.`
        : `Permanently disband [${myGuild.tag}] ${myGuild.name}? All members will be removed and this cannot be undone.`,
      confirmLabel: t(language, 'guildDisbandBtn'),
      danger: true,
      onConfirm: async () => {
        await runGuardedMutation(async () => {
          const res = await disbandGuildViaSupabase(myGuild.id);
          if (!res.ok) {
            setFeedback({ type: 'error', text: res.error || 'Failed to disband guild' });
            return;
          }
          setMyGuild(null);
          syncProfileGuildFields(null, profile.likesCount);
          setMode('browse');
          await loadBrowseList();
          setFeedback({
            type: 'ok',
            text: isId ? 'Guild berhasil dibubarkan.' : 'Guild has been disbanded.',
          });
        });
      },
    });
  };

  const handleCopyGuildCode = async (code: string) => {
    audioEngine.playClick();
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Ignore clipboard failure
    }
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1600);
  };

  const renderGuildTypeBadge = (type: GuildType) =>
    type === 'competitive' ? (
      <span className="px-2 py-0.5 rounded bg-gradient-to-r from-amber-500/25 to-red-600/25 border border-amber-400/45 text-[10px] font-black uppercase tracking-wider text-amber-200">
        {t(language, 'guildTypeCompetitive')}
      </span>
    ) : (
      <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-[10px] font-black uppercase tracking-wider text-sky-200">
        {t(language, 'guildTypeCasual')}
      </span>
    );

  const selectedEligibility = useMemo(() => {
    if (!selectedGuildSummary) return null;
    return canJoinGuild(selectedGuildSummary, {
      level: profile.level,
      rankPoints: profile.rankPoints,
      guildId: myGuild?.id ?? profile.guildId ?? null,
    });
  }, [myGuild?.id, profile.guildId, profile.level, profile.rankPoints, selectedGuildSummary]);

  const guildLevelInfo = myGuild ? getGuildLevelInfo(myGuild.activityPoints) : null;
  const nextUpgrade = myGuild ? getNextGuildUpgrade(myGuild.capacity) : null;
  const pendingReqCount = myGuild?.pendingRequests.length ?? 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/82 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'guildHubTitle')}
        className="w-full max-w-5xl zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        {/* Top Header */}
        <div className="px-3.5 sm:px-6 pt-4 pb-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-300/35 flex items-center justify-center text-amber-300 shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg sm:text-xl font-black text-[#f8f5ee] truncate">
                {t(language, 'guildHubTitle')}
              </h2>
              <p className="text-[11px] text-[#a69a87] truncate">{t(language, 'guildHubSubtitle')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="px-3 py-1.5 rounded-xl bg-black/50 border border-amber-400/35 flex items-center gap-1.5 text-xs font-mono-tabular font-black text-amber-300">
              <Coins className="w-3.5 h-3.5" />
              <span data-testid="guild-modal-coins">{profile.coins.toLocaleString()}</span>
            </div>

            <button
              type="button"
              aria-label={isId ? 'Tutup Guild' : 'Close Guild'}
              onClick={onClose}
              className="w-9 h-9 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <div className="px-3.5 sm:px-6 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-black/25">
          <div className="flex flex-wrap items-center gap-1.5">
            {myGuild && (
              <button
                type="button"
                data-testid="guild-nav-hub"
                onClick={() => {
                  audioEngine.playClick();
                  setMode('hub');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  mode === 'hub'
                    ? 'neu-btn-gold'
                    : 'bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#f4f1ea]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>[{myGuild.tag}] {myGuild.name}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="guild-nav-browse"
              onClick={() => {
                audioEngine.playClick();
                setMode('browse');
                void loadBrowseList();
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === 'browse'
                  ? 'neu-btn-gold'
                  : 'bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#f4f1ea]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>{t(language, 'guildBrowseTab')}</span>
            </button>

            {!myGuild && (
              <button
                type="button"
                data-testid="guild-nav-create"
                onClick={() => {
                  audioEngine.playClick();
                  setFeedback(null);
                  setMode('create');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  mode === 'create'
                    ? 'neu-btn-gold'
                    : 'bg-amber-400/15 hover:bg-amber-400/25 border border-amber-300/40 text-amber-200'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(language, 'guildCreateBtn')}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="guild-nav-leaderboard"
              onClick={() => {
                audioEngine.playClick();
                setMode('leaderboard');
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === 'leaderboard'
                  ? 'neu-btn-gold'
                  : 'bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#f4f1ea]'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              <span>{t(language, 'guildLeaderboardTab')}</span>
            </button>
          </div>

          <button
            type="button"
            aria-label={t(language, 'refresh')}
            onClick={() => {
              audioEngine.playClick();
              if (mode === 'leaderboard') void loadLeaderboard();
              else void loadInitialState();
            }}
            className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/12 text-xs font-semibold text-zinc-200 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t(language, 'refresh')}</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-4">
          {!isSupabaseAccount && (
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-xs text-amber-100 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">
                  {isId ? 'Akun Google atau Email Diperlukan untuk Guild Online' : 'Google or Email Account Required for Persistent Guilds'}
                </div>
                <p className="text-[#d7c6a5] mt-0.5">
                  {isId
                    ? 'Masuk dengan Google atau Email di Supabase agar guild, anggota, dan kapasitas Anda tersimpan permanen lintas perangkat.'
                    : 'Sign in with a Google or Email account so your guild, members, and upgrades persist across devices.'}
                </p>
              </div>
            </div>
          )}

          {feedback && (
            <div
              data-testid="guild-feedback-banner"
              className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border flex items-center justify-between gap-2 ${
                feedback.type === 'error'
                  ? 'bg-red-500/14 border-red-400/40 text-red-200'
                  : 'bg-emerald-500/14 border-emerald-400/40 text-emerald-200'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setFeedback(null)}
                className="opacity-75 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#a69a87]">
              <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
              <span>{isId ? 'Memuat data Guild...' : 'Loading Guild club data...'}</span>
            </div>
          ) : (
            <>
              {/* ======================== BROWSE / DAFTAR GUILD ======================== */}
              {mode === 'browse' && (
                <div className="space-y-4">
                  {/* Incoming Guild Invites */}
                  {incomingInvites.length > 0 && (
                    <div className="p-3.5 rounded-2xl border border-amber-400/40 bg-amber-500/10 space-y-2.5">
                      <div className="text-xs font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{t(language, 'guildInvitesTitle')} ({incomingInvites.length})</span>
                      </div>
                      <div className="space-y-2">
                        {incomingInvites.map((inv) => (
                          <div
                            key={inv.id}
                            className="p-2.5 rounded-xl bg-black/45 border border-white/12 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <GuildEmblem emblemId={inv.emblemId} className="w-9 h-9" />
                              <div className="min-w-0">
                                <div className="text-xs font-black text-[#f8f5ee] truncate">
                                  [{inv.guildTag}] {inv.guildName}
                                </div>
                                <div className="text-[11px] text-[#a69a87]">
                                  {isId ? 'Diundang oleh' : 'Invited by'} {inv.invitedByName} · {inv.memberCount}/{inv.capacity}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busy || Boolean(myGuild)}
                                onClick={() => void handleRespondInvite(inv, true)}
                                className="px-3 py-1.5 rounded-lg neu-btn-gold text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                {t(language, 'guildAcceptBtn')}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleRespondInvite(inv, false)}
                                className="px-3 py-1.5 rounded-lg neu-inset text-xs font-semibold text-zinc-300 cursor-pointer"
                              >
                                {t(language, 'guildRejectBtn')}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Search & Filter Controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[140px]">
                      <Search className="w-4 h-4 text-[#a69a87] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void loadBrowseList();
                        }}
                        placeholder={t(language, 'guildSearchPlaceholder')}
                        className="w-full pl-9 pr-3 py-2 rounded-xl neu-inset text-xs text-[#f4f1ea] placeholder:text-[#7c7264] focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        audioEngine.playClick();
                        setShowFilters((s) => !s);
                      }}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        showFilters
                          ? 'bg-amber-400/20 border-amber-300/50 text-amber-200'
                          : 'bg-white/[0.06] border-white/12 text-zinc-200'
                      }`}
                    >
                      <Filter className="w-3.5 h-3.5" />
                      <span>Filter</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        audioEngine.playClick();
                        void loadBrowseList();
                      }}
                      className="px-3.5 py-2 rounded-xl neu-btn-gold text-xs font-black cursor-pointer"
                    >
                      {isId ? 'Cari' : 'Search'}
                    </button>
                  </div>

                  {showFilters && (
                    <div className="p-3 rounded-2xl neu-inset grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-[#a69a87] mb-1">
                          {t(language, 'guildTypeLabel')}
                        </label>
                        <select
                          value={filterType}
                          onChange={(e) => setFilterType(e.target.value as 'all' | GuildType)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d0f14] border border-white/15 text-xs text-[#f4f1ea]"
                        >
                          <option value="all">{t(language, 'guildFilterAll')}</option>
                          <option value="competitive">{t(language, 'guildTypeCompetitive')}</option>
                          <option value="casual">{t(language, 'guildTypeCasual')}</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-[#a69a87] mb-1">
                          {t(language, 'guildApprovalLabel')}
                        </label>
                        <select
                          value={filterAcceptance}
                          onChange={(e) => setFilterAcceptance(e.target.value as 'all' | GuildAcceptanceMode)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d0f14] border border-white/15 text-xs text-[#f4f1ea]"
                        >
                          <option value="all">{t(language, 'guildFilterAll')}</option>
                          <option value="auto">{t(language, 'guildAcceptAuto')}</option>
                          <option value="manual">{t(language, 'guildAcceptManual')}</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 pt-4 cursor-pointer font-semibold text-zinc-200">
                        <input
                          type="checkbox"
                          checked={filterOpenOnly}
                          onChange={(e) => setFilterOpenOnly(e.target.checked)}
                          className="accent-amber-400"
                        />
                        <span>{t(language, 'guildOnlyOpenSlots')}</span>
                      </label>
                    </div>
                  )}

                  {/* Split Guild Table + Right Inspector */}
                  {guildList.length === 0 ? (
                    <div className="p-8 rounded-2xl neu-inset text-center space-y-3">
                      <Shield className="w-10 h-10 text-amber-400/60 mx-auto" />
                      <p className="text-xs text-[#b4a996] max-w-md mx-auto">
                        {t(language, 'guildNoGuildEmpty')}
                      </p>
                      {!myGuild && (
                        <button
                          type="button"
                          onClick={() => {
                            audioEngine.playClick();
                            setMode('create');
                          }}
                          className="px-4 py-2 rounded-xl neu-btn-gold text-xs font-black cursor-pointer inline-flex items-center gap-1.5"
                        >
                          <Plus className="w-4 h-4" />
                          <span>
                            {t(language, 'guildCreateBtn')} ·{' '}
                            {GUILD_CREATION_COST.toLocaleString(isId ? 'id-ID' : 'en-US')}
                          </span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_0.95fr] gap-3.5">
                      {/* Left Guild List */}
                      <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                        {guildList.map((g) => {
                          const lvl = getGuildLevelInfo(g.activityPoints);
                          const selected = selectedGuildSummary?.id === g.id;
                          return (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => {
                                audioEngine.playClick();
                                setSelectedGuildSummary(g);
                              }}
                              className={`w-full text-left p-2.5 sm:p-3 rounded-2xl border transition-all flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 cursor-pointer ${
                                selected
                                  ? 'bg-amber-400/12 border-amber-400/70 shadow-[0_0_18px_rgba(245,158,11,0.16)]'
                                  : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/10'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <GuildEmblem emblemId={g.emblemId} className="w-10 h-10" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-display text-sm font-black text-[#f8f5ee] truncate">
                                      [{g.tag}] {g.name}
                                    </span>
                                    {renderGuildTypeBadge(g.guildType)}
                                  </div>
                                  <div className="text-[11px] text-[#a69a87] flex items-center gap-2.5 mt-0.5">
                                    <span className="font-mono-tabular font-bold text-amber-300">Lv.{lvl.level}</span>
                                    <span>{g.location}</span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-3 shrink-0 text-right">
                                <div className="text-xs font-mono-tabular font-bold text-[#f4f1ea]">
                                  <div>
                                    {g.memberCount}/{g.capacity}
                                  </div>
                                  <div className="text-[10px] text-[#a69a87]">
                                    {g.acceptanceMode === 'auto'
                                      ? t(language, 'guildAcceptAuto')
                                      : t(language, 'guildAcceptManual')}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1">
                                  <span className="text-[11px] font-mono-tabular font-bold text-zinc-300">
                                    Lv.{g.minLevel}
                                  </span>
                                  {g.minTier && (
                                    <span title={g.minTier} aria-label={g.minTier}>
                                      <RankShieldIcon tier={g.minTier} className="w-4 h-4" />
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Right Selected Guild Inspector */}
                      {selectedGuildSummary && (
                        <div className="p-4 rounded-2xl border border-white/14 bg-[#0d0f15] flex flex-col justify-between gap-4">
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[11px] font-mono-tabular text-[#a69a87]">
                                ID: {selectedGuildSummary.guildCode}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopyGuildCode(selectedGuildSummary.guildCode)}
                                className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/12 text-[10px] font-bold text-zinc-200 flex items-center gap-1 cursor-pointer"
                              >
                                {copiedCode ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                                <span>{copiedCode ? t(language, 'copied') : t(language, 'copyCode')}</span>
                              </button>
                            </div>

                            <div className="flex items-center gap-3">
                              <GuildEmblem emblemId={selectedGuildSummary.emblemId} className="w-14 h-14" />
                              <div className="min-w-0">
                                <div className="font-display text-lg font-black text-[#f8f5ee] truncate">
                                  [{selectedGuildSummary.tag}] {selectedGuildSummary.name}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300 font-bold mt-0.5">
                                  <span>LV.{getGuildLevelInfo(selectedGuildSummary.activityPoints).level}</span>
                                  <span>·</span>
                                  <span className="font-mono-tabular">
                                    {selectedGuildSummary.activityPoints.toLocaleString()} XP
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 text-[11px] text-[#a69a87] mt-0.5">
                                  <MapPin className="w-3 h-3" />
                                  <span>{selectedGuildSummary.location}</span>
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div className="p-2.5 rounded-xl neu-inset">
                                <div className="text-[10px] uppercase text-[#a69a87] font-bold">
                                  {t(language, 'guildRoleLeader')}
                                </div>
                                <div className="font-bold text-[#f8f5ee] truncate mt-0.5">
                                  {selectedGuildSummary.leaderName}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-xl neu-inset">
                                <div className="text-[10px] uppercase text-[#a69a87] font-bold">
                                  {t(language, 'guildCapacityTitle')}
                                </div>
                                <div className="font-mono-tabular font-bold text-amber-300 mt-0.5">
                                  {selectedGuildSummary.memberCount} / {selectedGuildSummary.capacity}
                                </div>
                              </div>
                            </div>

                            <div className="p-3 rounded-xl neu-inset space-y-1">
                              <div className="text-[10px] uppercase font-bold text-[#a69a87]">
                                {t(language, 'guildSloganLabel')}
                              </div>
                              <p className="text-xs text-[#e2d6be] italic">
                                "{selectedGuildSummary.slogan || 'Welcome to the table!'}"
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              {renderGuildTypeBadge(selectedGuildSummary.guildType)}
                              <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/12 font-semibold text-zinc-200">
                                {selectedGuildSummary.acceptanceMode === 'auto'
                                  ? t(language, 'guildAcceptAuto')
                                  : t(language, 'guildAcceptManual')}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/12 font-semibold text-zinc-200 inline-flex items-center gap-1">
                                Min Lv.{selectedGuildSummary.minLevel}
                                {selectedGuildSummary.minTier && (
                                  <RankShieldIcon tier={selectedGuildSummary.minTier} className="w-3.5 h-3.5" />
                                )}
                              </span>
                            </div>
                          </div>

                          <div>
                            {selectedGuildSummary.hasPendingRequest ? (
                              <button
                                type="button"
                                disabled
                                className="w-full py-2.5 rounded-xl bg-white/[0.06] border border-white/12 text-xs font-bold text-amber-200 opacity-75"
                              >
                                {t(language, 'guildPendingBtn')}
                              </button>
                            ) : selectedEligibility && !selectedEligibility.allowed ? (
                              <button
                                type="button"
                                disabled
                                className="w-full py-2.5 rounded-xl bg-white/[0.05] border border-white/12 text-xs font-bold text-zinc-400 opacity-75"
                              >
                                {selectedEligibility.reasonCode === 'GUILD_FULL'
                                  ? t(language, 'guildFullBtn')
                                  : selectedEligibility.reasonCode === 'ALREADY_IN_GUILD'
                                    ? isId
                                      ? 'Anda Sudah Memiliki Guild'
                                      : 'Already in a Guild'
                                    : t(language, 'guildRequirementNotMet')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleJoinSelectedGuild(selectedGuildSummary)}
                                className="w-full py-2.5 rounded-xl neu-btn-gold text-xs font-black cursor-pointer disabled:opacity-60"
                              >
                                {selectedGuildSummary.acceptanceMode === 'auto'
                                  ? t(language, 'guildJoinBtn')
                                  : t(language, 'guildApplyBtn')}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ======================== BUAT GUILD ======================== */}
              {mode === 'create' && (
                <form
                  onSubmit={(e) => void handleCreateGuild(e)}
                  data-testid="create-guild-form"
                  className="grid grid-cols-1 lg:grid-cols-[0.9fr_1.35fr] gap-4"
                >
                  {/* Left Emblem & Identity Card */}
                  <div className="p-4 sm:p-5 rounded-2xl border border-amber-400/25 bg-[#0d1017] flex flex-col justify-between gap-4">
                    <div className="space-y-4">
                      <div className="flex flex-col items-center text-center gap-2">
                        <GuildEmblem emblemId={createEmblem} className="w-24 h-24 drop-shadow-lg" />
                        <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                          {isId ? 'Pilih Emblem Guild Orisinal' : 'Select Original Guild Emblem'}
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-2">
                        {GUILD_EMBLEMS.map((emb) => {
                          const selected = createEmblem === emb.id;
                          return (
                            <button
                              key={emb.id}
                              type="button"
                              aria-label={isId ? emb.nameId : emb.nameEn}
                              title={isId ? emb.nameId : emb.nameEn}
                              onClick={() => {
                                audioEngine.playClick();
                                setCreateEmblem(emb.id);
                              }}
                              className={`p-1.5 rounded-xl border flex items-center justify-center cursor-pointer transition-all ${
                                selected
                                  ? 'bg-amber-400/20 border-amber-300 scale-105'
                                  : 'bg-white/[0.03] border-white/10 opacity-75 hover:opacity-100'
                              }`}
                            >
                              <GuildEmblem emblemId={emb.id} className="w-9 h-9" />
                            </button>
                          );
                        })}
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs font-bold text-[#d7c6a5] mb-1">
                          <label htmlFor="guild-name-input">{t(language, 'guildNameLabel')}</label>
                          <span className="font-mono-tabular text-[11px] text-amber-300">
                            {createName.trim().length}/12
                          </span>
                        </div>
                        <input
                          id="guild-name-input"
                          data-testid="guild-name-input"
                          type="text"
                          value={createName}
                          onChange={(e) => setCreateName(e.target.value)}
                          maxLength={12}
                          placeholder={isId ? 'Diantara 3–12 karakter' : '3–12 characters'}
                          className="w-full px-3 py-2 rounded-xl neu-inset text-sm text-[#f4f1ea] placeholder:text-[#7c7264] focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label htmlFor="guild-location-select" className="block text-xs font-bold text-[#d7c6a5] mb-1">
                          {t(language, 'guildLocationLabel')}
                        </label>
                        <select
                          id="guild-location-select"
                          value={createLocation}
                          onChange={(e) => setCreateLocation(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#090b10] border border-white/15 text-xs font-semibold text-[#f4f1ea]"
                        >
                          {Array.from(new Set([createLocation, ...GUILD_LOCATIONS])).map((loc) => (
                            <option key={loc} value={loc}>
                              {loc}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-black/45 border border-white/10 text-[11px] text-[#a69a87] text-center">
                      {isId
                        ? 'Kapasitas awal: 5 anggota · Dapat di-upgrade hingga 15 anggota'
                        : 'Starter capacity: 5 members · Upgradable up to 15 members'}
                    </div>
                  </div>

                  {/* Right Settings & Coin Fee Panel (Coins ONLY, NO Diamonds, NO fake Global Chat checkbox) */}
                  <div className="space-y-3.5">
                    <div className="p-4 rounded-2xl border border-white/12 bg-[#0d1017] space-y-3">
                      <div className="text-xs font-black uppercase tracking-wider text-amber-300">
                        {t(language, 'guildApprovalLabel')} & {t(language, 'guildTypeLabel')}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <span className="block text-[11px] font-bold text-[#d7c6a5] mb-1">
                            {t(language, 'guildTypeLabel')}
                          </span>
                          <div className="grid grid-cols-2 gap-1.5 zenn-segmented-track">
                            {(['competitive', 'casual'] as const).map((gt) => (
                              <button
                                key={gt}
                                type="button"
                                data-selected={createType === gt ? 'true' : 'false'}
                                onClick={() => {
                                  audioEngine.playClick();
                                  setCreateType(gt);
                                }}
                                className="zenn-option-pill py-1.5 text-xs font-bold cursor-pointer"
                              >
                                {gt === 'competitive'
                                  ? t(language, 'guildTypeCompetitive')
                                  : t(language, 'guildTypeCasual')}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <span className="block text-[11px] font-bold text-[#d7c6a5] mb-1">
                            {t(language, 'guildAutoAcceptLabel')}
                          </span>
                          <div className="grid grid-cols-2 gap-1.5 zenn-segmented-track">
                            {(['auto', 'manual'] as const).map((acc) => (
                              <button
                                key={acc}
                                type="button"
                                data-selected={createAcceptance === acc ? 'true' : 'false'}
                                onClick={() => {
                                  audioEngine.playClick();
                                  setCreateAcceptance(acc);
                                }}
                                className="zenn-option-pill py-1.5 text-xs font-bold cursor-pointer"
                              >
                                {acc === 'auto'
                                  ? t(language, 'guildAcceptAuto')
                                  : t(language, 'guildAcceptManual')}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label htmlFor="guild-min-level" className="block text-[11px] font-bold text-[#d7c6a5] mb-1">
                            {t(language, 'guildMinLevelLabel')}
                          </label>
                          <select
                            id="guild-min-level"
                            value={createMinLevel}
                            onChange={(e) => setCreateMinLevel(Number(e.target.value))}
                            className="w-full px-3 py-2 rounded-xl bg-[#090b10] border border-white/15 text-xs font-semibold text-[#f4f1ea]"
                          >
                            {GUILD_MIN_LEVEL_OPTIONS.map((lvl) => (
                              <option key={lvl} value={lvl}>
                                {lvl === 1 ? 'Default (Lv.1)' : `Lv.${lvl}+`}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label htmlFor="guild-min-tier" className="block text-[11px] font-bold text-[#d7c6a5] mb-1">
                            {t(language, 'guildMinTierLabel')}
                          </label>
                          <select
                            id="guild-min-tier"
                            value={createMinTier || ''}
                            onChange={(e) =>
                              setCreateMinTier(e.target.value ? (e.target.value as RankTier) : null)
                            }
                            className="w-full px-3 py-2 rounded-xl bg-[#090b10] border border-white/15 text-xs font-semibold text-[#f4f1ea]"
                          >
                            <option value="">{t(language, 'guildAnyTier')}</option>
                            {TIER_ORDER.map((tier) => (
                              <option key={tier} value={tier}>
                                {tier}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl border border-white/12 bg-[#0d1017] space-y-2">
                      <div className="flex items-center justify-between">
                        <label htmlFor="guild-tag-input" className="text-xs font-black uppercase tracking-wider text-amber-300">
                          {t(language, 'guildTagLabel')}
                        </label>
                        <span className="text-[11px] font-mono-tabular text-[#a69a87]">
                          [{createTag || 'TAG'}]
                        </span>
                      </div>
                      <input
                        id="guild-tag-input"
                        data-testid="guild-tag-input"
                        type="text"
                        value={createTag}
                        onChange={(e) => setCreateTag(normalizeGuildTag(e.target.value))}
                        maxLength={4}
                        placeholder="ZENN"
                        className="w-full px-3 py-2 rounded-xl neu-inset text-sm font-mono-tabular uppercase tracking-widest text-[#f4f1ea] placeholder:text-[#7c7264] focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div className="p-4 rounded-2xl border border-white/12 bg-[#0d1017] space-y-2">
                      <label htmlFor="guild-slogan-input" className="block text-xs font-black uppercase tracking-wider text-amber-300">
                        {t(language, 'guildSloganLabel')}
                      </label>
                      <input
                        id="guild-slogan-input"
                        type="text"
                        value={createSlogan}
                        onChange={(e) => setCreateSlogan(e.target.value)}
                        maxLength={120}
                        placeholder={isId ? 'Selamat datang!' : 'Welcome to the table!'}
                        className="w-full px-3 py-2 rounded-xl neu-inset text-xs text-[#f4f1ea] placeholder:text-[#7c7264] focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    {/* Coins-Only Creation Action */}
                    <div className="p-4 rounded-2xl border border-amber-400/35 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#d7c6a5]">
                          {t(language, 'guildCostLabel')}
                        </div>
                        <div className="font-mono-tabular text-base font-black text-amber-300 flex items-center gap-1.5">
                          <Coins className="w-4 h-4" />
                          <span>{GUILD_CREATION_COST.toLocaleString()}</span>
                        </div>
                      </div>

                      <button
                        type="submit"
                        data-testid="submit-create-guild-btn"
                        disabled={busy || !isSupabaseAccount}
                        className="w-full sm:w-auto min-h-[42px] px-5 py-2.5 rounded-xl neu-btn-gold text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                        <span>
                          {t(language, 'guildCreateBtn')} ·{' '}
                          {GUILD_CREATION_COST.toLocaleString(isId ? 'id-ID' : 'en-US')}
                        </span>
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* ======================== MY GUILD HUB ======================== */}
              {mode === 'hub' && myGuild && guildLevelInfo && (
                <div className="space-y-4">
                  {/* Guild Hero Summary */}
                  <div className="p-4 rounded-2xl border border-amber-400/35 bg-gradient-to-br from-[#141720] via-[#0e1017] to-[#0a0c11] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <GuildEmblem emblemId={myGuild.emblemId} className="w-16 h-16" />
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-display text-lg sm:text-xl font-black text-[#f8f5ee] truncate">
                            [{myGuild.tag}] {myGuild.name}
                          </h3>
                          {renderGuildTypeBadge(myGuild.guildType)}
                        </div>
                        <p className="text-xs text-[#cbbba0] italic truncate">"{myGuild.slogan}"</p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#a69a87]">
                          <span className="font-mono-tabular font-bold text-amber-300">
                            Lv.{guildLevelInfo.level} · {myGuild.activityPoints.toLocaleString()} XP
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3" />
                            {myGuild.location}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono-tabular">
                            ID: {myGuild.guildCode}
                            <button
                              type="button"
                              aria-label={t(language, 'copyCode')}
                              onClick={() => void handleCopyGuildCode(myGuild.guildCode)}
                              className="p-0.5 rounded hover:bg-white/10 text-amber-300 cursor-pointer"
                            >
                              {copiedCode ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                            </button>
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="px-3.5 py-2 rounded-xl neu-inset text-center">
                        <div className="text-[10px] uppercase font-bold text-[#a69a87]">
                          {t(language, 'guildMembersTab')}
                        </div>
                        <div className="font-mono-tabular text-base font-black text-amber-300">
                          {myGuild.memberCount}/{myGuild.capacity}
                        </div>
                      </div>
                      {permissions.canUpgradeCapacity && nextUpgrade && (
                        <button
                          type="button"
                          data-testid="upgrade-guild-capacity-btn"
                          disabled={busy}
                          onClick={handleUpgradeCapacity}
                          className="px-3 py-2 rounded-xl neu-btn-gold text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Plus className="w-4 h-4" />
                          <span>
                            {myGuild.capacity === 5 ? '10' : '15'} ({nextUpgrade.cost.toLocaleString()})
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Guild Hub Sub-Tabs */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 zenn-segmented-track">
                    <button
                      type="button"
                      data-selected={hubTab === 'overview' ? 'true' : 'false'}
                      onClick={() => {
                        audioEngine.playClick();
                        setHubTab('overview');
                      }}
                      className="zenn-option-pill py-2 px-1.5 sm:px-2 text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t(language, 'guildOverviewTab')}</span>
                    </button>
                    <button
                      type="button"
                      data-selected={hubTab === 'members' ? 'true' : 'false'}
                      onClick={() => {
                        audioEngine.playClick();
                        setHubTab('members');
                      }}
                      className="zenn-option-pill py-2 px-1.5 sm:px-2 text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t(language, 'guildMembersTab')} ({myGuild.memberCount})</span>
                    </button>
                    <button
                      type="button"
                      data-selected={hubTab === 'activity' ? 'true' : 'false'}
                      onClick={() => {
                        audioEngine.playClick();
                        setHubTab('activity');
                      }}
                      className="zenn-option-pill py-2 px-1.5 sm:px-2 text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Activity className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t(language, 'guildActivityTab')}</span>
                    </button>
                    <button
                      type="button"
                      data-selected={hubTab === 'approvals' ? 'true' : 'false'}
                      onClick={() => {
                        audioEngine.playClick();
                        setHubTab('approvals');
                      }}
                      className="zenn-option-pill py-2 px-1.5 sm:px-2 text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {t(language, 'guildApprovalsTab')}
                        {pendingReqCount > 0 ? ` (${pendingReqCount})` : ''}
                      </span>
                    </button>
                  </div>

                  {/* HUB TAB: OVERVIEW */}
                  {hubTab === 'overview' && (
                    <div className="space-y-4">
                      {/* Level Progress & Stats */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        <div className="p-4 rounded-2xl neu-inset space-y-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-[#e2d6be]">
                              {isId ? 'Level & Aktivitas Nyata' : 'Guild Level & Real Activity'}
                            </span>
                            <span className="font-mono-tabular font-black text-amber-300">
                              Lv.{guildLevelInfo.level} ({guildLevelInfo.points.toLocaleString()} XP)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-black/60 border border-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all"
                              style={{ width: `${guildLevelInfo.progressPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-[#a69a87]">
                            <span>
                              {isId ? 'Online saat ini:' : 'Online now:'}{' '}
                              <strong className="text-sky-300">{myGuild.onlineCount ?? 1}</strong>
                            </span>
                            <span>
                              {guildLevelInfo.nextThreshold !== null
                                ? `${guildLevelInfo.nextThreshold.toLocaleString()} XP ${isId ? 'ke level berikut' : 'next level'}`
                                : isId
                                  ? 'Level Maksimal'
                                  : 'Max Level'}
                            </span>
                          </div>
                        </div>

                        {/* Slot Capacity & Upgrade Card */}
                        <div className="p-4 rounded-2xl neu-inset space-y-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-[#e2d6be]">{t(language, 'guildCapacityTitle')}</span>
                            <span className="font-mono-tabular font-black text-amber-300">
                              {myGuild.memberCount} / {myGuild.capacity} (Max {GUILD_MAX_CAPACITY})
                            </span>
                          </div>
                          <div className="text-[11px] text-[#a69a87] flex items-center justify-between">
                            <span>
                              {t(language, 'guildSlotsAvailable')}:{' '}
                              <strong className="text-[#f8f5ee]">
                                {Math.max(0, myGuild.capacity - myGuild.memberCount)}
                              </strong>
                            </span>
                            <span>{t(language, 'guildMaxCapacityLabel')}</span>
                          </div>
                          {nextUpgrade ? (
                            permissions.canUpgradeCapacity ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={handleUpgradeCapacity}
                                className="w-full py-2 rounded-xl neu-btn-gold text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>
                                  {myGuild.capacity === 5
                                    ? t(language, 'guildUpgradeTo10')
                                    : t(language, 'guildUpgradeTo15')}{' '}
                                  · {nextUpgrade.cost.toLocaleString()} {isId ? 'Koin' : 'Coins'}
                                </span>
                              </button>
                            ) : (
                              <div className="text-[11px] text-zinc-400">
                                {isId
                                  ? `Upgrade berikutnya (${nextUpgrade.toCapacity} slot · ${nextUpgrade.cost.toLocaleString()} koin) hanya oleh Leader.`
                                  : `Next upgrade (${nextUpgrade.toCapacity} slots · ${nextUpgrade.cost.toLocaleString()} coins) requires Leader.`}
                              </div>
                            )
                          ) : (
                            <div className="py-1.5 px-3 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300 text-center">
                              {t(language, 'guildMaxReached')}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Invite by 9-Digit Player ID (Managers only) */}
                      {permissions.canInvitePlayers && (
                        <form
                          onSubmit={(e) => void handleInvitePlayer(e)}
                          className="p-4 rounded-2xl neu-inset flex flex-wrap items-center gap-2.5"
                        >
                          <UserPlus className="w-4 h-4 text-amber-300 shrink-0" />
                          <input
                            type="text"
                            value={invitePlayerIdInput}
                            onChange={(e) => setInvitePlayerIdInput(e.target.value)}
                            placeholder={t(language, 'guildInvitePlaceholder')}
                            className="min-w-0 w-full sm:w-auto sm:flex-1 px-3 py-2 rounded-xl bg-black/45 border border-white/12 text-xs font-mono-tabular text-[#f4f1ea] placeholder:text-[#7c7264] focus:outline-none focus:border-amber-400"
                          />
                          <button
                            type="submit"
                            disabled={busy || myGuild.memberCount >= myGuild.capacity}
                            className="px-4 py-2 rounded-xl neu-btn-gold text-xs font-black cursor-pointer disabled:opacity-50"
                          >
                            {t(language, 'guildInviteBtn')}
                          </button>
                        </form>
                      )}

                      {/* Leave / Disband Controls */}
                      <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] text-[#a69a87]">
                          {myRole === 'leader'
                            ? isId
                              ? 'Sebagai Leader, transfer kepemilikan ke anggota lain terlebih dahulu sebelum keluar, atau bubarkan guild.'
                              : 'As Leader, transfer ownership to another member before leaving, or disband the guild.'
                            : isId
                              ? 'Anda dapat keluar dari guild kapan saja.'
                              : 'You can leave this guild at any time.'}
                        </div>

                        <div className="flex items-center gap-2">
                          {permissions.canLeaveDirectly && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleLeaveGuild}
                              className="px-3.5 py-2 rounded-xl neu-btn-crimson text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>{t(language, 'guildLeaveBtn')}</span>
                            </button>
                          )}
                          {permissions.canDisbandGuild && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleDisbandGuild}
                              className="px-3.5 py-2 rounded-xl neu-btn-crimson text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{t(language, 'guildDisbandBtn')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* HUB TAB: MEMBERS */}
                  {hubTab === 'members' && (
                    <div className="space-y-2.5">
                      {sortedMembers.map((member) => (
                        <MemberBannerCard
                          key={member.userId}
                          member={member}
                          guildTag={myGuild.tag}
                          isSelf={member.userId === profile.uid}
                          language={language}
                          availableActions={getAvailableMemberActions(myRole, profile.uid, member)}
                          onLike={handleLikeMember}
                          likingBusy={likingUserId === member.userId}
                          onAction={handleMemberAction}
                        />
                      ))}
                    </div>
                  )}

                  {/* HUB TAB: REAL ACTIVITY */}
                  {hubTab === 'activity' && (
                    <div className="space-y-3">
                      {myGuild.activityLogs.length === 0 ? (
                        <div className="p-6 rounded-2xl neu-inset text-center text-xs text-[#a69a87]">
                          {t(language, 'guildNoActivityYet')}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {myGuild.activityLogs.map((log) => (
                            <div
                              key={log.id}
                              className="p-3 rounded-xl neu-inset flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Zap className="w-4 h-4 text-amber-300 shrink-0" />
                                <div className="min-w-0">
                                  <div className="font-bold text-[#f8f5ee] truncate">
                                    {log.username} ·{' '}
                                    <span className={log.won ? 'text-emerald-300' : 'text-zinc-300'}>
                                      {log.won
                                        ? isId
                                          ? 'Menang'
                                          : 'Win'
                                        : isId
                                          ? 'Bertanding'
                                          : 'Match Played'}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-[#a69a87]">
                                    {log.gameMode === 'online_ranked'
                                      ? 'Ranked'
                                      : log.gameMode === 'quick_match'
                                        ? 'Quick Match'
                                        : 'Friend Room'}
                                  </div>
                                </div>
                              </div>
                              <div className="font-mono-tabular font-black text-amber-300 shrink-0">
                                +{log.pointsDelta} XP
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* HUB TAB: APPROVALS */}
                  {hubTab === 'approvals' && (
                    <div className="space-y-2.5">
                      {!permissions.canReviewRequests ? (
                        <div className="p-6 rounded-2xl neu-inset text-center text-xs text-[#a69a87]">
                          {isId
                            ? 'Hanya Leader, Ketua Sementara, dan Admin yang dapat meninjau permintaan bergabung.'
                            : 'Only Leader, Acting Leader, and Admin can review join requests.'}
                        </div>
                      ) : myGuild.pendingRequests.length === 0 ? (
                        <div className="p-6 rounded-2xl neu-inset text-center text-xs text-[#a69a87]">
                          {t(language, 'guildNoRequestsYet')}
                        </div>
                      ) : (
                        myGuild.pendingRequests.map((req) => {
                          const reqRank = getRankFromPoints(req.rankPoints ?? 0);
                          return (
                            <div
                              key={req.id}
                              className="p-3 rounded-2xl neu-inset flex flex-wrap items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <PlayerAvatar
                                  avatarId={req.avatar}
                                  customAvatarUrl={req.customAvatarUrl}
                                  frameId={req.frame}
                                  username={req.username}
                                  size="md"
                                />
                                <div className="min-w-0">
                                  <div className="font-display text-sm font-black text-[#f8f5ee] truncate">
                                    {req.username}
                                  </div>
                                  <div className="text-[11px] text-[#a69a87] flex items-center gap-2">
                                    <span className="font-mono-tabular text-amber-300 font-bold">
                                      LV.{req.level}
                                    </span>
                                    <span>ID: {formatPlayerId(req.playerId)}</span>
                                    <span title={reqRank.label}>
                                      <RankShieldIcon tier={reqRank.tier} className="w-4 h-4" />
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busy || myGuild.memberCount >= myGuild.capacity}
                                  onClick={() => void handleReviewRequest(req.id, true)}
                                  className="px-3.5 py-1.5 rounded-xl neu-btn-gold text-xs font-black cursor-pointer disabled:opacity-50"
                                >
                                  {t(language, 'guildAcceptBtn')}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleReviewRequest(req.id, false)}
                                  className="px-3.5 py-1.5 rounded-xl neu-inset text-xs font-bold text-zinc-300 cursor-pointer"
                                >
                                  {t(language, 'guildRejectBtn')}
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ======================== LEADERBOARD GUILD ======================== */}
              {mode === 'leaderboard' && (
                <div className="space-y-2.5">
                  {leaderboard.length === 0 ? (
                    <div className="p-6 rounded-2xl neu-inset text-center text-xs text-[#a69a87]">
                      {t(language, 'guildNoGuildEmpty')}
                    </div>
                  ) : (
                    leaderboard.map((g, idx) => {
                      const lvl = getGuildLevelInfo(g.activityPoints);
                      return (
                        <div
                          key={g.id}
                          className="p-3 rounded-2xl neu-inset flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-xl flex items-center justify-center font-mono-tabular text-xs font-black shrink-0 ${
                                idx === 0
                                  ? 'bg-amber-400 text-[#090a0d]'
                                  : idx === 1
                                    ? 'bg-zinc-300 text-[#090a0d]'
                                    : idx === 2
                                      ? 'bg-amber-700 text-amber-100'
                                      : 'bg-white/[0.06] text-zinc-300'
                              }`}
                            >
                              #{idx + 1}
                            </div>
                            <GuildEmblem emblemId={g.emblemId} className="w-10 h-10" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-display text-sm font-black text-[#f8f5ee] truncate">
                                  [{g.tag}] {g.name}
                                </span>
                                {renderGuildTypeBadge(g.guildType)}
                              </div>
                              <div className="text-[11px] text-[#a69a87] flex items-center gap-2.5">
                                <span className="inline-flex items-center gap-1">
                                  <Crown className="w-3 h-3 text-amber-300" />
                                  {g.leaderName}
                                </span>
                                <span>
                                  {g.memberCount}/{g.capacity}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono-tabular text-sm font-black text-amber-300">
                              {g.activityPoints.toLocaleString()} XP
                            </div>
                            <div className="text-[11px] font-bold text-[#a69a87]">Lv.{lvl.level}</div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Custom Confirmation Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl border border-amber-400/40 bg-[#12151f] p-5 space-y-4 shadow-2xl text-[#f4f1ea]"
          >
            <h3 className="font-display text-lg font-black text-[#f8f5ee]">{confirmAction.title}</h3>
            <p className="text-xs text-[#cbbba0] leading-relaxed">{confirmAction.body}</p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl neu-inset text-xs font-bold text-zinc-300 cursor-pointer"
              >
                {t(language, 'cancelCrop')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const fn = confirmAction.onConfirm;
                  setConfirmAction(null);
                  await fn();
                }}
                className={`px-4 py-2 rounded-xl text-xs font-black cursor-pointer ${
                  confirmAction.danger ? 'neu-btn-crimson' : 'neu-btn-gold'
                }`}
              >
                {confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
