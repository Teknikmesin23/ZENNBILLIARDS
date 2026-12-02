import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Share2,
  Swords,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import { MAX_CUSTOM_ENTRY_FEE, PRESET_ENTRY_FEES, sanitizeEntryFee } from '../game/constants.ts';
import {
  classifyRoomJoinError,
  extractRoomCode,
  isValidRoomCode,
  type RoomJoinErrorCode,
} from '../game/roomCode.ts';
import type { GameVariant, MatchFormat, UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import {
  fetchMyWalletCoinsViaSupabase,
  isSupabaseConfigured,
  isSupabaseSessionActive,
} from '../services/supabase.ts';
import {
  createSupabaseRoomDirectly,
  joinRoomViaSupabase,
  leaveSupabaseRoom,
  listOpenSupabaseRooms,
  parseRoomErrorMessage,
  sendSupabaseRoomInvite,
  startSupabaseMatch,
  subscribeSupabaseRoom,
} from '../services/supabaseRooms.ts';
import { fetchSupabaseFriends } from '../services/supabaseFriends.ts';
import { t, type Language } from '../services/i18n.ts';
import type { OnlineMatchInit } from './GameView.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';

export interface RoomParticipant {
  uid: string;
  username: string;
  avatar: string;
  customAvatarUrl?: string;
  frame: string;
  level: number;
  rating: number;
  online: boolean;
  isBot?: boolean;
}

export interface RoomStateView {
  roomId: string;
  roomCode: string;
  hostId: string;
  guestId: string | null;
  participants?: string[];
  participantIds?: string[];
  seats?: (RoomParticipant | null)[];
  matchFormat?: MatchFormat;
  entryFee: number;
  gameVariant?: GameVariant;
  status: string;
  matchId?: string | null;
  host: RoomParticipant | null;
  guest: RoomParticipant | null;
  isSupabaseBridged?: boolean;
}

interface OpenRoomSummary {
  roomId: string;
  roomCode: string;
  entryFee: number;
  gameVariant: GameVariant;
  matchFormat: MatchFormat;
  seatsCount: number;
  maxSeats: number;
  createdAt: number;
  host: {
    username: string;
    avatar: string;
    customAvatarUrl?: string;
    frame: string;
    rating: number;
    online: boolean;
  } | null;
}

interface PrivateRoomModalProps {
  currentProfile: UserProfile;
  language?: Language;
  token: string;
  isSupabaseAccount: boolean;
  room: RoomStateView | null;
  initialJoinCode?: string;
  autoJoin?: boolean;
  inviteTarget?: { uid: string; username: string } | null;
  error: string | null;
  onTokenRefreshed?: (freshToken: string, updatedProfile?: UserProfile) => void;
  onWalletCoinsSync?: (coins: number) => void;
  onRoomChange: (room: RoomStateView | null) => void;
  onMatchStarted: (match: OnlineMatchInit) => void;
  onError: (msg: string | null) => void;
  onClose: () => void;
}

function mapJoinErrorCodeToCopy(code: RoomJoinErrorCode, lang: Language): string {
  switch (code) {
    case 'INVALID_FORMAT':
      return t(lang, 'roomInvalidFormat');
    case 'ROOM_NOT_FOUND':
      return t(lang, 'roomNotFound');
    case 'ROOM_FULL':
      return t(lang, 'roomFull');
    case 'ROOM_EXPIRED':
      return t(lang, 'roomExpired');
    case 'IN_PROGRESS':
      return t(lang, 'roomInProgress');
    case 'NOT_SIGNED_IN':
      return t(lang, 'roomNotSignedIn');
    case 'INSUFFICIENT_COINS':
      return t(lang, 'roomInsufficientCoins');
    case 'CONNECTION_FAILED':
      return t(lang, 'roomConnectionFailed');
    case 'SERVER_ERROR':
    default:
      return t(lang, 'roomServerError');
  }
}

export const PrivateRoomModal: React.FC<PrivateRoomModalProps> = ({
  currentProfile,
  language = 'en',
  room,
  initialJoinCode = '',
  autoJoin = false,
  inviteTarget = null,
  error,
  onWalletCoinsSync,
  onRoomChange,
  onMatchStarted,
  onError,
  onClose,
}) => {
  const initialExtracted = extractRoomCode(initialJoinCode);
  const [tab, setTab] = useState<'create' | 'join'>(initialExtracted ? 'join' : 'create');
  const [entryFee, setEntryFee] = useState<number>(0);
  const [customStakeInput, setCustomStakeInput] = useState<string>('');
  const [gameVariant, setGameVariant] = useState<GameVariant>('8ball');
  const [matchFormat, setMatchFormat] = useState<MatchFormat>('1v1');
  const [joinCode, setJoinCode] = useState(initialExtracted);
  const [openRooms, setOpenRooms] = useState<OpenRoomSummary[]>([]);
  const [loadingOpenRooms, setLoadingOpenRooms] = useState(false);
  const [busyAction, setBusyAction] = useState<'create' | 'join' | 'start' | null>(null);
  const [copied, setCopied] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [friends, setFriends] = useState<Array<{ player: RoomParticipant; status: string }>>([]);
  const [invitedUids, setInvitedUids] = useState<Set<string>>(new Set());

  const isId = language === 'id';
  const autoJoinedCodeRef = useRef<string>('');
  const startingMatchLockRef = useRef(false);
  const roomRef = useRef<RoomStateView | null>(room);
  roomRef.current = room;

  // Keep callback refs stable so Realtime subscriptions never tear down on parent re-renders
  const onRoomChangeRef = useRef(onRoomChange);
  onRoomChangeRef.current = onRoomChange;
  const onMatchStartedRef = useRef(onMatchStarted);
  onMatchStartedRef.current = onMatchStarted;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const languageRef = useRef(language);
  languageRef.current = language;

  const fetchOpenRooms = useCallback(async () => {
    setLoadingOpenRooms(true);
    try {
      if (!isSupabaseSessionActive()) {
        setOpenRooms([]);
        return;
      }
      const sbRooms = await listOpenSupabaseRooms().catch(() => []);
      setOpenRooms(sbRooms.sort((a, b) => b.createdAt - a.createdAt));
    } finally {
      setLoadingOpenRooms(false);
    }
  }, []);

  useEffect(() => {
    if (room || tab !== 'join') return;
    void fetchOpenRooms();
    const timer = window.setInterval(() => {
      void fetchOpenRooms();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [room, tab, fetchOpenRooms]);

  useEffect(() => {
    const code = extractRoomCode(initialJoinCode);
    if (code) {
      setJoinCode(code);
      setTab('join');
    }
  }, [initialJoinCode]);

  useEffect(() => {
    if (room?.hostId !== currentProfile.uid || !isSupabaseSessionActive()) return;
    void fetchSupabaseFriends(currentProfile.uid)
      .then((sbFriends) => {
        const list = sbFriends
          .filter((f) => f.status === 'accepted')
          .map((f) => ({
            status: f.status,
            player: {
              uid: f.player.uid,
              username: f.player.username,
              avatar: f.player.avatar,
              customAvatarUrl: f.player.customAvatarUrl,
              frame: f.player.frame,
              level: f.player.level,
              rating: f.player.rating,
              online: Boolean(f.player.online),
            },
          }));
        if (inviteTarget) {
          list.sort((a, b) =>
            a.player.uid === inviteTarget.uid ? -1 : b.player.uid === inviteTarget.uid ? 1 : 0,
          );
        }
        setFriends(list);
      })
      .catch(() => setFriends([]));
  }, [room?.roomId, room?.hostId, currentProfile.uid, inviteTarget]);

  const joinRoomByCode = useCallback(
    async (rawInput: string) => {
      const activeLang = languageRef.current;
      const cleaned = extractRoomCode(rawInput);
      if (!isValidRoomCode(cleaned)) {
        onErrorRef.current(t(activeLang, 'roomInvalidFormat'));
        return;
      }
      if (!isSupabaseConfigured() || !isSupabaseSessionActive()) {
        onErrorRef.current(t(activeLang, 'roomNotSignedIn'));
        return;
      }

      onErrorRef.current(null);
      setBusyAction('join');
      try {
        const sbResult = await joinRoomViaSupabase(cleaned, currentProfile);
        if (sbResult.ok) {
          onRoomChangeRef.current(sbResult.room);
          return;
        }
        const sbCode = classifyRoomJoinError({
          code: sbResult.code,
          message: sbResult.error,
          isBackendAvailable: true,
          isSignedIn: true,
        });
        onErrorRef.current(mapJoinErrorCodeToCopy(sbCode, activeLang));
      } catch (err) {
        const classified = classifyRoomJoinError({
          message: err instanceof Error ? err.message : '',
          isBackendAvailable: isSupabaseConfigured(),
          isSignedIn: isSupabaseSessionActive(),
        });
        onErrorRef.current(mapJoinErrorCodeToCopy(classified, activeLang));
      } finally {
        setBusyAction(null);
      }
    },
    [currentProfile],
  );

  useEffect(() => {
    const code = extractRoomCode(initialJoinCode);
    if (autoJoin && !room && isValidRoomCode(code) && autoJoinedCodeRef.current !== code) {
      autoJoinedCodeRef.current = code;
      void joinRoomByCode(code);
    }
  }, [autoJoin, initialJoinCode, joinRoomByCode, room]);

  const activeRoomIdentifier = room?.roomId || room?.roomCode || '';
  useEffect(() => {
    if (!activeRoomIdentifier || !isSupabaseSessionActive()) return undefined;

    const unsub = subscribeSupabaseRoom(
      activeRoomIdentifier,
      (sbRoom) => {
        const curRoom = roomRef.current;
        if (!curRoom) return;

        if (sbRoom.status === 'cancelled') {
          onRoomChangeRef.current(null);
          onErrorRef.current(t(languageRef.current, 'roomExpired'));
          return;
        }

        const prevIds = (
          curRoom.participantIds ||
          curRoom.participants ||
          [curRoom.hostId, ...(curRoom.guestId ? [curRoom.guestId] : [])]
        ).join(',');
        const nextIds = sbRoom.participantIds.join(',');
        const participantsChanged = nextIds !== prevIds || sbRoom.guestId !== curRoom.guestId;

        if (participantsChanged || sbRoom.status !== curRoom.status) {
          onRoomChangeRef.current({
            ...curRoom,
            guestId: sbRoom.guestId,
            guest: sbRoom.guest,
            participantIds: sbRoom.participantIds,
            participants: sbRoom.participantIds,
            seats: sbRoom.seats,
            matchFormat: sbRoom.matchFormat,
            status: sbRoom.status,
            isSupabaseBridged: true,
          });
        }
      },
      (err) => {
        onErrorRef.current(parseRoomErrorMessage(err, { hasSupabaseUser: true }));
      },
      {
        currentUid: currentProfile.uid,
        onMatchStarted: (sharedInit) => {
          if (startingMatchLockRef.current) return;
          startingMatchLockRef.current = true;
          try {
            if (sharedInit.entryFee > 0 && isSupabaseSessionActive()) {
              void fetchMyWalletCoinsViaSupabase(currentProfile.uid).then((c) => {
                if (typeof c === 'number') onWalletCoinsSync?.(c);
              });
            }
            const seatIdx = [
              sharedInit.playerA?.uid,
              sharedInit.playerB?.uid,
              sharedInit.playerA2?.uid,
              sharedInit.playerB2?.uid,
            ].findIndex((u) => u === currentProfile.uid);
            const yourSlot = seatIdx === 0 || seatIdx === 2 ? 'A' : 'B';
            onMatchStartedRef.current({
              ...sharedInit,
              yourSlot,
              yourSeatIndex: seatIdx >= 0 ? seatIdx : 1,
            });
          } finally {
            startingMatchLockRef.current = false;
          }
        },
      },
    );

    return () => unsub();
  }, [activeRoomIdentifier, currentProfile.uid]);

  const maxAllowed = Math.min(MAX_CUSTOM_ENTRY_FEE, Math.max(0, currentProfile.coins));
  const resolvedFee = sanitizeEntryFee(entryFee, MAX_CUSTOM_ENTRY_FEE);

  const handleCreateRoom = async () => {
    audioEngine.playClick();
    onError(null);
    if (resolvedFee > currentProfile.coins) {
      onError(t(language, 'roomInsufficientCoins'));
      return;
    }
    if (!isSupabaseConfigured() || !isSupabaseSessionActive()) {
      onError(
        parseRoomErrorMessage(new Error('NOT_AUTHENTICATED'), {
          isBackendAvailable: isSupabaseConfigured(),
          hasSupabaseUser: false,
        }),
      );
      return;
    }
    setBusyAction('create');
    try {
      const direct = await createSupabaseRoomDirectly({
        hostProfile: currentProfile,
        entryFee: resolvedFee,
        gameVariant,
        matchFormat,
      });
      onRoomChange(direct);
    } catch (sbErr) {
      onError(parseRoomErrorMessage(sbErr, { hasSupabaseUser: true }));
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    audioEngine.playClick();
    void joinRoomByCode(joinCode);
  };

  const handleLeaveRoom = async () => {
    audioEngine.playClick();
    if (room) {
      try {
        if (isSupabaseSessionActive()) {
          const leftRes = await leaveSupabaseRoom(room.roomId || room.roomCode).catch(() => ({ ok: false }));
          if ('coins' in leftRes && typeof leftRes.coins === 'number') {
            onWalletCoinsSync?.(leftRes.coins);
          }
        }
      } finally {
        onRoomChange(null);
      }
    }
    onClose();
  };

  const requiredSeats = room?.matchFormat === '2v2' ? 4 : 2;
  const humanCount = room?.participants?.length || room?.participantIds?.length || (room?.guestId ? 2 : 1);
  const allHumanSeatsFilled = humanCount >= requiredSeats;

  const handleStartMatch = async () => {
    if (!room || !allHumanSeatsFilled || busyAction) return;
    audioEngine.playClick();
    onError(null);
    setBusyAction('start');

    try {
      const fmt: MatchFormat = room.matchFormat === '2v2' ? '2v2' : '1v1';
      startingMatchLockRef.current = true;
      const pIds = room.participantIds || room.participants || [room.hostId, room.guestId || ''];
      const created = await startSupabaseMatch(
        room.roomCode,
        currentProfile,
        pIds,
        room.entryFee,
        room.gameVariant || '8ball',
        fmt,
        room.roomId,
      );
      if (typeof created.walletCoins === 'number') {
        onWalletCoinsSync?.(created.walletCoins);
      } else if (room.entryFee > 0 && isSupabaseSessionActive()) {
        void fetchMyWalletCoinsViaSupabase(currentProfile.uid).then((c) => {
          if (typeof c === 'number') onWalletCoinsSync?.(c);
        });
      }
      onMatchStarted({
        matchId: created.matchId,
        roomId: room.roomId,
        gameMode: 'private_room',
        matchFormat: fmt,
        entryFee: created.entryFee,
        yourSlot: 'A',
        yourSeatIndex: 0,
        reconnectToken: '',
        seq: created.seq,
        simulating: false,
        balls: created.balls,
        rules: created.rules,
        playerA: created.playerAInfo,
        playerB: created.playerBInfo,
        ...(created.playerA2Info ? { playerA2: created.playerA2Info } : {}),
        ...(created.playerB2Info ? { playerB2: created.playerB2Info } : {}),
        realtimeSync: true,
        realtimeRoomCode: room.roomCode,
      });
    } catch (err) {
      onError(parseRoomErrorMessage(err, { hasSupabaseUser: isSupabaseSessionActive() }));
    } finally {
      startingMatchLockRef.current = false;
      setBusyAction(null);
    }
  };

  const handleCopyCode = async () => {
    if (!room) return;
    audioEngine.playClick();
    try {
      await navigator.clipboard.writeText(room.roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShareNote(`${room.roomCode}`);
    }
  };

  const handleShareInvite = async () => {
    if (!room) return;
    audioEngine.playClick();
    const url = `${window.location.origin}/?room=${room.roomCode}`;
    const variantLabel = room.gameVariant === '9ball' ? t(language, 'nineBall') : t(language, 'eightBall');
    const text = `Join my ZENN BILLIARD (${variantLabel}) match! Room Code: ${room.roomCode}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'ZENN BILLIARD', text, url });
        return;
      } catch {
        // Fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      setShareNote(isId ? 'Tautan undangan disalin.' : 'Invitation link copied to clipboard.');
      setTimeout(() => setShareNote(null), 2500);
    } catch {
      setShareNote(`${room.roomCode}`);
    }
  };

  const handleInviteFriend = (friendUid: string) => {
    if (!room) return;
    audioEngine.playClick();
    if (isSupabaseSessionActive()) {
      void sendSupabaseRoomInvite({
        roomId: room.roomId,
        roomCode: room.roomCode,
        hostProfile: currentProfile,
        targetUid: friendUid,
        entryFee: room.entryFee,
        gameVariant: room.gameVariant,
        matchFormat: room.matchFormat,
      }).catch(() => {});
    }
    setInvitedUids((prev) => new Set(prev).add(friendUid));
  };

  const isHost = room?.hostId === currentProfile.uid;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'playWithFriends')}
        className="max-w-lg zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-zinc-100"
      >
        {/* Sticky Clean Header */}
        <div className="flex items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-white/10 shrink-0">
          <h2 className="font-display text-lg sm:text-xl font-black text-zinc-50 truncate">
            {room
              ? isId
                ? 'Ruang Tunggu Teman'
                : 'Friend Waiting Room'
              : isId
                ? 'Main Bersama Teman'
                : 'Play with Friends'}
          </h2>
          <button
            type="button"
            aria-label={isId ? 'Tutup Room' : 'Close Private Room'}
            onClick={() => void handleLeaveRoom()}
            className="w-9 h-9 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Luxury Body */}
        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-4">
          {error && (
            <div
              role="alert"
              data-testid="room-error-banner"
              className="p-3 rounded-xl bg-red-950/50 border border-red-500/35 text-xs text-red-200 font-semibold"
            >
              {error}
            </div>
          )}

          {!room ? (
            <>
              <div className="zenn-segmented-track grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  data-selected={tab === 'create' ? 'true' : 'false'}
                  onClick={() => {
                    audioEngine.playClick();
                    setTab('create');
                    onError(null);
                  }}
                  className="zenn-option-pill py-2 px-3 text-xs font-bold cursor-pointer"
                >
                  {isId ? 'BUAT ROOM' : 'CREATE ROOM'}
                </button>
                <button
                  type="button"
                  data-testid="tab-join-room"
                  data-selected={tab === 'join' ? 'true' : 'false'}
                  onClick={() => {
                    audioEngine.playClick();
                    setTab('join');
                    onError(null);
                  }}
                  className="zenn-option-pill py-2 px-3 text-xs font-bold cursor-pointer"
                >
                  {isId ? 'GABUNG / MEJA TERBUKA' : 'JOIN / OPEN TABLES'}
                </button>
              </div>

              {tab === 'create' ? (
                <div className="space-y-4">
                  <div>
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">
                      {isId ? 'Pilih Format Tim' : 'Select Match Format'}
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        data-testid="room-format-1v1"
                        data-selected={matchFormat === '1v1' ? 'true' : 'false'}
                        onClick={() => {
                          audioEngine.playClick();
                          setMatchFormat('1v1');
                        }}
                        className="zenn-option-card py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5 text-amber-400" />
                        <span>1v1 (2P)</span>
                      </button>
                      <button
                        type="button"
                        data-testid="room-format-2v2"
                        data-selected={matchFormat === '2v2' ? 'true' : 'false'}
                        onClick={() => {
                          audioEngine.playClick();
                          setMatchFormat('2v2');
                        }}
                        className="zenn-option-card py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Swords className="w-3.5 h-3.5 text-amber-400" />
                        <span>2v2 (4P)</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">
                      {isId ? 'Pilih Aturan Permainan' : 'Select Billiard Rules'}
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        data-testid="room-variant-8ball"
                        data-selected={gameVariant === '8ball' ? 'true' : 'false'}
                        onClick={() => {
                          audioEngine.playClick();
                          setGameVariant('8ball');
                        }}
                        className="zenn-option-card py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span className="w-5 h-5 rounded-full bg-zinc-950 border border-amber-400/70 text-white text-[10px] flex items-center justify-center font-mono-tabular">
                          8
                        </span>
                        <span>8 Ball</span>
                      </button>
                      <button
                        type="button"
                        data-testid="room-variant-9ball"
                        data-selected={gameVariant === '9ball' ? 'true' : 'false'}
                        onClick={() => {
                          audioEngine.playClick();
                          setGameVariant('9ball');
                        }}
                        className="zenn-option-card py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span className="w-5 h-5 rounded-full bg-yellow-400 text-zinc-950 text-[10px] flex items-center justify-center font-mono-tabular font-extrabold">
                          9
                        </span>
                        <span>9 Ball</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        {isId ? 'Taruhan Meja' : 'Table Stake'}
                      </span>
                      <span className="font-mono-tabular font-bold text-amber-300">
                        {resolvedFee === 0 ? t(language, 'freeMatch') : `${resolvedFee.toLocaleString()} Coins`}
                      </span>
                    </div>
                    <div className="zenn-segmented-track grid grid-cols-3 gap-1.5">
                      {PRESET_ENTRY_FEES.map((fee) => {
                        const selected = resolvedFee === fee;
                        return (
                          <button
                            key={fee}
                            type="button"
                            disabled={currentProfile.coins < fee}
                            data-selected={selected ? 'true' : 'false'}
                            onClick={() => {
                              audioEngine.playClick();
                              setEntryFee(fee);
                              setCustomStakeInput(fee === 0 ? '' : String(fee));
                            }}
                            className="zenn-option-pill py-2 text-xs font-mono-tabular font-bold disabled:opacity-40 cursor-pointer"
                          >
                            {fee === 0 ? t(language, 'freeMatch') : fee >= 1000 ? `${fee / 1000}K` : `${fee}`}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={maxAllowed}
                        step={100}
                        data-testid="room-custom-stake-input"
                        value={customStakeInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setCustomStakeInput(raw);
                          if (raw.trim() === '') {
                            setEntryFee(0);
                          } else {
                            setEntryFee(sanitizeEntryFee(Number(raw), maxAllowed));
                          }
                        }}
                        placeholder={`${t(language, 'customStake')} (0 to ${maxAllowed.toLocaleString()})`}
                        className="min-w-0 flex-1 px-3 py-2.5 rounded-xl neu-inset text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        disabled={currentProfile.coins < 100}
                        onClick={() => {
                          audioEngine.playClick();
                          const allIn = Math.min(MAX_CUSTOM_ENTRY_FEE, currentProfile.coins);
                          setEntryFee(allIn);
                          setCustomStakeInput(String(allIn));
                        }}
                        className="px-3.5 py-2.5 rounded-xl zenn-option-card text-[11px] font-bold text-amber-200 disabled:opacity-40 cursor-pointer"
                      >
                        MAX
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <form onSubmit={handleJoinSubmit} className="space-y-3">
                    <div>
                      <label
                        htmlFor="room-code-input"
                        className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2"
                      >
                        {isId ? 'Masukkan Kode Room' : 'Enter Room Code'}
                      </label>
                      <input
                        id="room-code-input"
                        type="text"
                        value={joinCode}
                        onChange={(e) => setJoinCode(extractRoomCode(e.target.value))}
                        placeholder="091D41F953CA"
                        className="w-full px-4 py-3 rounded-2xl neu-inset text-center font-mono-tabular text-base sm:text-xl tracking-[0.14em] font-bold text-amber-300 placeholder:text-zinc-600 uppercase focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <LiquidMetalButton
                      fullWidth
                      height={46}
                      type="submit"
                      disabled={!isValidRoomCode(joinCode) || busyAction !== null}
                      testId="join-room-btn"
                      icon={
                        busyAction === 'join' ? (
                          <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                        ) : undefined
                      }
                      label={
                        busyAction === 'join'
                          ? isId
                            ? 'Bergabung...'
                            : 'Joining Room...'
                          : isId
                            ? 'GABUNG DENGAN KODE'
                            : 'JOIN BY CODE'
                      }
                    />
                  </form>

                  {/* Live Open Tables Lobby */}
                  <div className="pt-2 border-t border-white/10 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        {t(language, 'openRooms')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void fetchOpenRooms()}
                        className="px-2.5 py-1 rounded-lg zenn-option-card text-[11px] font-bold text-zinc-200 flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${loadingOpenRooms ? 'animate-spin' : ''}`} />
                        <span>{t(language, 'refresh')}</span>
                      </button>
                    </div>

                    {openRooms.length === 0 ? (
                      <div className="p-3.5 rounded-xl neu-inset text-center text-[11px] text-zinc-400">
                        {t(language, 'noOpenRooms')}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-44 overflow-y-auto pr-0.5">
                        {openRooms.map((r) => (
                          <div
                            key={r.roomId}
                            data-testid={`open-room-${r.roomCode}`}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl neu-inset"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <PlayerAvatar
                                avatarId={r.host?.avatar || 'avatar_ace'}
                                customAvatarUrl={r.host?.customAvatarUrl}
                                frameId={r.host?.frame || 'frame_bronze'}
                                username={r.host?.username || 'Host'}
                                size="sm"
                                online={Boolean(r.host?.online)}
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-zinc-100 truncate">
                                  {r.host?.username || 'Host'}
                                </div>
                                <div className="text-[10px] font-mono-tabular text-amber-300">
                                  {r.gameVariant === '9ball' ? '9 Ball' : '8 Ball'} · {r.matchFormat.toUpperCase()} ·{' '}
                                  {r.entryFee === 0 ? t(language, 'freeMatch') : `${r.entryFee.toLocaleString()} Coins`} ·{' '}
                                  {r.seatsCount}/{r.maxSeats}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={busyAction !== null || currentProfile.coins < r.entryFee}
                              onClick={() => void joinRoomByCode(r.roomCode)}
                              className="px-3 py-1.5 rounded-xl neu-btn-gold text-[11px] font-bold shrink-0 disabled:opacity-45 cursor-pointer"
                            >
                              {t(language, 'joinNow')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {/* Room Code Display */}
              <div className="rounded-2xl neu-inset p-4 text-center space-y-2.5">
                <div className="text-xs text-zinc-400 font-semibold">
                  {room.matchFormat === '2v2' ? '2v2' : '1v1'} ·{' '}
                  {room.gameVariant === '9ball' ? '9 Ball' : '8 Ball'} ·{' '}
                  {room.entryFee > 0 ? `${room.entryFee.toLocaleString()} Coins` : t(language, 'freeMatch')}
                </div>
                <div
                  data-testid="room-code-display"
                  className="font-mono-tabular text-lg sm:text-2xl font-extrabold tracking-[0.12em] break-all text-amber-300"
                >
                  {room.roomCode}
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="px-3.5 py-1.5 rounded-xl zenn-option-card text-xs font-bold flex items-center gap-1.5 text-zinc-200 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-amber-300" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? t(language, 'copied') : t(language, 'copyCode')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareInvite()}
                    className="px-3.5 py-1.5 rounded-xl zenn-option-card text-xs font-bold flex items-center gap-1.5 text-amber-200 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{t(language, 'shareInvite')}</span>
                  </button>
                </div>
                {shareNote && <p className="text-[11px] font-semibold text-amber-300">{shareNote}</p>}
              </div>

              {/* 1v1 or 2v2 Human Seats (NO AI Auto Fill in Play with Friends) */}
              {room.matchFormat === '2v2' ? (
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-3">
                  {[
                    {
                      teamLabel: t(language, 'teamAlpha'),
                      tone: 'text-sky-300',
                      members: [room.seats?.[0] ?? room.host, room.seats?.[2] ?? null],
                    },
                    {
                      teamLabel: t(language, 'teamBravo'),
                      tone: 'text-red-300',
                      members: [room.seats?.[1] ?? room.guest, room.seats?.[3] ?? null],
                    },
                  ].map((team) => (
                    <div key={team.teamLabel} className="neu-inset rounded-2xl p-3 space-y-2">
                      <div className={`text-[10px] font-bold uppercase tracking-wider text-center ${team.tone}`}>
                        {team.teamLabel}
                      </div>
                      {team.members.map((member, mIdx) => (
                        <div
                          key={mIdx}
                          className="flex items-center gap-2 p-2 rounded-xl bg-black/35 border border-white/8"
                        >
                          {member ? (
                            <>
                              <PlayerAvatar
                                avatarId={member.avatar}
                                customAvatarUrl={member.customAvatarUrl}
                                frameId={member.frame}
                                username={member.username}
                                size="sm"
                                online={member.online}
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-zinc-100 truncate">{member.username}</div>
                              </div>
                            </>
                          ) : (
                            <div className="text-[11px] text-zinc-400 py-1 px-1">
                              {t(language, 'waitingOpponent')}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-3">
                  <div className="neu-inset rounded-2xl p-3.5 flex flex-col items-center text-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">Host</span>
                    {room.host && (
                      <>
                        <PlayerAvatar
                          avatarId={room.host.avatar}
                          customAvatarUrl={room.host.customAvatarUrl}
                          frameId={room.host.frame}
                          username={room.host.username}
                          size="lg"
                          online={room.host.online}
                        />
                        <div className="text-xs font-bold text-zinc-100 truncate max-w-full">{room.host.username}</div>
                      </>
                    )}
                  </div>

                  <div className="neu-inset rounded-2xl p-3.5 flex flex-col items-center justify-center text-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                      {isId ? 'Teman' : 'Friend'}
                    </span>
                    {room.guest ? (
                      <>
                        <PlayerAvatar
                          avatarId={room.guest.avatar}
                          customAvatarUrl={room.guest.customAvatarUrl}
                          frameId={room.guest.frame}
                          username={room.guest.username}
                          size="lg"
                          online={room.guest.online}
                        />
                        <div className="text-xs font-bold text-zinc-100 truncate max-w-full">{room.guest.username}</div>
                      </>
                    ) : (
                      <div className="py-5 space-y-1">
                        <div className="text-xs font-semibold text-zinc-300">{t(language, 'waitingOpponent')}</div>
                        <div className="text-[11px] text-zinc-400">
                          {isId ? 'Bagikan kode room di atas kepada teman' : 'Share the room code above with your friend'}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Invite Friends List */}
              {isHost && !allHumanSeatsFilled && friends.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-zinc-300">
                    {t(language, 'inviteFriend')}
                    {inviteTarget ? ` · ${inviteTarget.username}` : ''}
                  </div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {friends.map((f) => {
                      const highlighted = inviteTarget?.uid === f.player.uid;
                      return (
                        <div
                          key={f.player.uid}
                          className={`flex items-center justify-between p-2 rounded-xl border ${
                            highlighted
                              ? 'bg-amber-950/40 border-amber-400/50'
                              : 'neu-inset border-white/10'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <PlayerAvatar
                              avatarId={f.player.avatar}
                              username={f.player.username}
                              size="sm"
                              online={f.player.online}
                            />
                            <span className="text-xs font-bold text-zinc-100">{f.player.username}</span>
                          </div>
                          <button
                            type="button"
                            disabled={invitedUids.has(f.player.uid)}
                            onClick={() => handleInviteFriend(f.player.uid)}
                            className="px-2.5 py-1 rounded-lg neu-btn-gold disabled:opacity-45 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>{invitedUids.has(f.player.uid) ? t(language, 'friendSent') : t(language, 'inviteFriend')}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {!allHumanSeatsFilled && (
                <div className="text-center text-[11px] font-semibold text-amber-200 bg-amber-950/40 border border-amber-400/35 rounded-xl py-2 px-3">
                  {t(language, 'waitingHumanSeats')}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Docked Footer CTA */}
        {!room && tab === 'create' && (
          <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <LiquidMetalButton
              fullWidth
              height={46}
              disabled={busyAction !== null}
              onClick={() => void handleCreateRoom()}
              testId="create-room-btn"
              icon={
                busyAction === 'create' ? (
                  <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                ) : (
                  <Users className="w-4 h-4 text-amber-300" />
                )
              }
              label={
                busyAction === 'create'
                  ? isId
                    ? 'Membuat Room...'
                    : 'Creating Room...'
                  : isId
                    ? 'Buat Room Teman'
                    : 'Create Friend Room'
              }
            />
          </div>
        )}

        {room && (
          <div className="flex items-center gap-2 sm:gap-3 px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <button
              type="button"
              onClick={() => void handleLeaveRoom()}
              className="px-3.5 sm:px-5 py-3 rounded-2xl neu-surface text-zinc-200 font-bold text-xs sm:text-sm whitespace-nowrap cursor-pointer"
            >
              {t(language, 'leaveRoom')}
            </button>

            {isHost ? (
              <div className="flex-1 min-w-0">
                <LiquidMetalButton
                  fullWidth
                  height={46}
                  disabled={!allHumanSeatsFilled || busyAction !== null}
                  onClick={() => void handleStartMatch()}
                  testId="start-room-match-btn"
                  icon={
                    busyAction === 'start' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                    ) : (
                      <Play className="w-4 h-4 fill-current text-amber-300" />
                    )
                  }
                  label={
                    busyAction === 'start'
                      ? isId
                        ? 'Memulai...'
                        : 'Starting...'
                      : t(language, 'startMatch')
                  }
                />
              </div>
            ) : (
              <div className="flex-1 py-3 rounded-2xl neu-inset text-center text-xs text-zinc-300 font-bold">
                {isId ? 'Menunggu host memulai...' : 'Waiting for host to start...'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
