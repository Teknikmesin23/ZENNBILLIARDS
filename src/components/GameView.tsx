import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Clock,
  Coins,
  Crosshair,
  Flag,
  HelpCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  Palette,
  Plus,
  RotateCcw,
  RotateCw,
  Send,
  Settings,
  Smile,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  BALL_COLORS,
  BILLIARD_EMOTES,
  getCueStats,
  getEffectiveCueStats,
  getVenueMeta,
  PHYSICS_PARAMS,
  QUICK_CHAT_PAIRS,
  SHOP_CATALOG,
  TURN_DURATION_MS,
} from '../game/constants.ts';
import {
  formatKeyLabel,
  matchesBinding,
  normalizeKeyBindings,
  shouldIgnoreHotkey,
} from '../game/controls.ts';
import { chooseAiCueBallPlacement, computeAiShotPlan } from '../game/ai.ts';
import {
  applyCueShot,
  areBallsMoving,
  findSafeCueBallSpot,
  isValidCueBallPlacement,
  stepPhysicsFrame,
} from '../game/physics.ts';
import {
  createInitialRulesState,
  createRackForVariant,
  getLowestObjectBallNumber,
} from '../game/rack.ts';
import { evaluateShotOutcome, evaluateTurnTimeout, getPlayerGroup } from '../game/rules.ts';
import {
  resolveMatchOutcomeByIdentity,
  resolveViewerPlacementById,
} from '../game/matchResult.ts';
import type {
  BallState,
  BallSuit,
  MatchFormat,
  MatchRulesState,
  OnlineParticipantMeta,
  PhysicsEvent,
  PlayerSlot,
  ShotInput,
  ShotTelemetry,
  UserProfile,
  UserSettings,
} from '../game/types.ts';
import { calculateEloDelta, computeMatchRewards } from '../game/elo.ts';
import {
  applyLevelMilestonesToProfile,
  applyRankedXpProgress,
  getLevelFromLifetimeXp,
  MAX_ACCOUNT_LEVEL,
  resolveLifetimeXpFromProfile,
} from '../game/level.ts';
import {
  applyCompletedMatchToStats,
  formatRankedRpReason,
  getRankFromPoints,
} from '../game/rank.ts';
import {
  canSettleRankedMatchRp,
  createRefereeActionId,
  extractShotInputFromRefereeAction,
  formatRankedRefereeErrorMessage,
  isSequenceConflictCode,
  type RankedRefereeNormalizedState,
} from '../game/rankedReferee.ts';
import { audioEngine, triggerHaptic } from '../services/audio.ts';
import {
  invokeRankedReferee,
  isSupabaseSessionActive,
  settleNonRankedMatchViaSupabase,
  settleOnlineMatchViaSupabase,
} from '../services/supabase.ts';
import {
  buildShotAction,
  cancelEscrowedMatchViaSupabase,
  clearSupabaseMatchCache,
  fetchAuthoritativeMatchOutcome,
  loadSupabaseMatch,
  pushSupabaseAimState,
  pushSupabaseMatchAction,
  requestSupabaseRematch,
  respondSupabaseRematch,
  subscribeSupabaseMatch,
  type SupabaseMatchDoc,
} from '../services/supabaseRooms.ts';
import {
  useFullscreenState,
  useViewportPlayLayout,
} from '../services/fullscreen.ts';
import { computeCenteredTableHudGeometry } from '../game/viewportLayout.ts';
import { t } from '../services/i18n.ts';
import { BilliardCanvas } from './BilliardCanvas.tsx';
import { MatchmakingSpinStage } from './MatchmakingSpinStage.tsx';
import { MatchResultModal, type MatchResultSummary } from './MatchResultModal.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { PowerBar } from './PowerBar.tsx';
import type { PracticeLaunchConfig } from './PracticeSetupModal.tsx';
import { RankShieldIcon } from './RankBadge.tsx';
import { SpinControl } from './SpinControl.tsx';
import { VenueBackdropDecor } from './VenueBackdropDecor.tsx';

export type { OnlineParticipantMeta };

export interface OnlineMatchInit {
  matchId: string;
  roomId: string | null;
  gameMode: 'quick_match' | 'private_room' | 'online_ranked';
  matchFormat?: MatchFormat;
  entryFee: number;
  yourSlot: PlayerSlot;
  yourSeatIndex?: number;
  reconnectToken: string;
  seq: number;
  simulating: boolean;
  balls: BallState[];
  rules: MatchRulesState;
  turnDeadlineAt?: number | null;
  serverNow?: number;
  realtimeSync?: boolean;
  realtimeRoomCode?: string;
  serverVerified?: boolean;
  playerA: OnlineParticipantMeta;
  playerB: OnlineParticipantMeta;
  playerA2?: OnlineParticipantMeta;
  playerB2?: OnlineParticipantMeta;
}

interface GameViewProps {
  profile: UserProfile;
  settings: UserSettings;
  onlineMatch: OnlineMatchInit | null;
  practiceConfig?: PracticeLaunchConfig;
  onQuickEquip?: (itemId: string) => void;
  onSettleQuickMatch?: (payload: {
    won: boolean;
    entryFee: number;
    opponent: OnlineParticipantMeta;
    shots: number;
    durationSec: number;
    sessionId?: string;
  }) => Promise<{
    ok?: boolean;
    alreadySettled?: boolean;
    error?: string;
    xpEarned: number;
    coinsEarned: number;
    baseCoinsEarned?: number;
    betCoinsWon?: number;
    ratingDelta: number;
  }>;
  onUpdateSettings: (next: UserSettings) => void;
  onOnlineMatchUpdate?: (nextMatch: OnlineMatchInit) => void;
  onProfileUpdate: (next: UserProfile) => void;
  onExitToMenu: () => void;
  onPlayAgainRanked?: () => void;
  onInviteFriendFromResult: () => void;
}

interface ChatBubble {
  senderUid: string;
  senderName: string;
  text: string;
  emote: string;
  timestamp: number;
}

export const GameView: React.FC<GameViewProps> = ({
  profile,
  settings,
  onlineMatch,
  practiceConfig,
  onQuickEquip,
  onSettleQuickMatch,
  onUpdateSettings,
  onOnlineMatchUpdate,
  onProfileUpdate,
  onExitToMenu,
  onPlayAgainRanked,
  onInviteFriendFromResult,
}) => {
  const isOnline = Boolean(onlineMatch);
  const isOnlineRanked = Boolean(isOnline && onlineMatch?.gameMode === 'online_ranked');
  const isQuickMatchAi = Boolean(!isOnline && practiceConfig?.isQuickMatch && practiceConfig?.opponent);
  const quickMatchFee = isQuickMatchAi ? practiceConfig?.entryFee || 0 : 0;
  const viewerPlacement = onlineMatch
    ? resolveViewerPlacementById({
        currentUserId: profile.uid,
        playerAId: onlineMatch.playerA?.uid,
        playerA2Id: onlineMatch.playerA2?.uid,
        playerBId: onlineMatch.playerB?.uid,
        playerB2Id: onlineMatch.playerB2?.uid,
        fallbackSlot: onlineMatch.yourSlot,
        fallbackSeat: onlineMatch.yourSeatIndex,
      })
    : { slot: 'A' as PlayerSlot, seatIndex: 0, matchedByUserId: true };
  const yourSlot: PlayerSlot = viewerPlacement.slot;
  const activeVariant = onlineMatch
    ? onlineMatch.rules.gameVariant
    : practiceConfig?.variant || '8ball';
  const subMode = isOnline ? 'online' : practiceConfig?.subMode || 'solo';
  const aiDifficulty = practiceConfig?.aiDifficulty || 'pro';
  const localFormat: MatchFormat = isOnline
    ? onlineMatch?.matchFormat || onlineMatch?.rules.matchFormat || '1v1'
    : subMode === 'local_2v2_ai' || subMode === 'local_2v2_pass'
      ? '2v2'
      : '1v1';
  const is2v2 = localFormat === '2v2';
  const yourSeatIndex = onlineMatch ? viewerPlacement.seatIndex : 0;

  const ballsRef = useRef<BallState[]>(
    onlineMatch
      ? onlineMatch.balls.map((b) => ({ ...b }))
      : createRackForVariant(activeVariant),
  );
  const pendingEventsRef = useRef<PhysicsEvent[]>([]);
  const strikeFlashRef = useRef<number>(0);

  const [rules, setRules] = useState<MatchRulesState>(() =>
    onlineMatch
      ? { ...onlineMatch.rules }
      : createInitialRulesState('A', activeVariant, localFormat),
  );
  const rulesRef = useRef(rules);
  rulesRef.current = rules;

  const [simulating, setSimulating] = useState<boolean>(
    onlineMatch ? onlineMatch.simulating : false,
  );
  const [aimAngle, setAimAngle] = useState(0);
  const aimAngleRef = useRef(0);
  const updateAimAngleLocal = useCallback((nextAngle: number) => {
    aimAngleRef.current = nextAngle;
    setAimAngle(nextAngle);
  }, []);
  const [power, setPower] = useState(0);
  const powerRef = useRef(0);
  powerRef.current = power;
  const [spinX, setSpinX] = useState(0);
  const [spinY, setSpinY] = useState(0);
  const [pocketedSnapshot, setPocketedSnapshot] = useState<number[]>([]);
  const [resultSummary, setResultSummary] = useState<MatchResultSummary | null>(null);
  const [practiceStartMs, setPracticeStartMs] = useState<number>(() => Date.now());
  const practiceStartMsRef = useRef(practiceStartMs);
  practiceStartMsRef.current = practiceStartMs;
  const gameRootRef = useRef<HTMLDivElement>(null);
  const hudLeftRef = useRef<HTMLDivElement>(null);
  const hudRightRef = useRef<HTMLDivElement>(null);
  const [tableBounds, setTableBounds] = useState<{
    left: number;
    width: number;
    rootWidth: number;
  } | null>(null);
  const [hudEdgeWidths, setHudEdgeWidths] = useState<{ left: number; right: number }>({
    left: 48,
    right: 260,
  });
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [controlsGuideOpen, setControlsGuideOpen] = useState(false);
  const [matchSettingsOpen, setMatchSettingsOpen] = useState(false);
  const [rotateHintDismissed, setRotateHintDismissed] = useState(false);
  const layoutMode = useViewportPlayLayout();
  const { isFullscreen, toggleFullscreen, canToggleFullscreen } = useFullscreenState(gameRootRef);

  const handleTableBoundsChange = useCallback(
    (bounds: { left: number; top: number; width: number; height: number }) => {
      const rootRect = gameRootRef.current?.getBoundingClientRect();
      if (!rootRect || rootRect.width <= 0) return;
      const relLeft = Math.max(0, Math.round(bounds.left - rootRect.left));
      const w = Math.round(bounds.width);
      const rw = Math.round(rootRect.width);
      setTableBounds((prev) =>
        prev &&
        Math.abs(prev.left - relLeft) < 2 &&
        Math.abs(prev.width - w) < 2 &&
        Math.abs(prev.rootWidth - rw) < 2
          ? prev
          : { left: relLeft, width: w, rootWidth: rw },
      );
    },
    [],
  );

  // 30s turn countdown & AI educational strategy preview
  const [turnDeadlineAt, setTurnDeadlineAt] = useState<number | null>(() => {
    if (onlineMatch) {
      return onlineMatch.turnDeadlineAt ?? onlineMatch.rules.turnDeadlineAt ?? (Date.now() + TURN_DURATION_MS + 1800);
    }
    if ((practiceConfig?.subMode || 'solo') === 'solo') return null;
    return Date.now() + TURN_DURATION_MS;
  });
  const serverClockOffsetRef = useRef<number>(
    onlineMatch?.serverNow ? onlineMatch.serverNow - Date.now() : 0,
  );
  const [secondsLeft, setSecondsLeft] = useState<number>(30);
  const [timeoutFlash, setTimeoutFlash] = useState<string | null>(null);
  const timeoutFlashTimerRef = useRef<number | null>(null);
  const flashTimeoutBanner = useCallback((message: string) => {
    setTimeoutFlash(message);
    if (timeoutFlashTimerRef.current !== null) {
      window.clearTimeout(timeoutFlashTimerRef.current);
    }
    timeoutFlashTimerRef.current = window.setTimeout(() => {
      timeoutFlashTimerRef.current = null;
      setTimeoutFlash(null);
    }, 2200);
  }, []);
  const activeSettlementRetryRef = useRef<(() => Promise<void>) | null>(null);
  const turnTimeoutDispatchedRef = useRef<number | null>(null);
  const [aiPreview, setAiPreview] = useState<{
    showGuide: boolean;
    targetBallId: number | null;
    reasonEn: string;
    reasonId: string;
  } | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const onProfileUpdateRef = useRef(onProfileUpdate);
  onProfileUpdateRef.current = onProfileUpdate;
  const onOnlineMatchUpdateRef = useRef(onOnlineMatchUpdate);
  onOnlineMatchUpdateRef.current = onOnlineMatchUpdate;
  const onSettleQuickMatchRef = useRef(onSettleQuickMatch);
  onSettleQuickMatchRef.current = onSettleQuickMatch;
  const quickMatchSettledRef = useRef<boolean>(false);

  // Expose live game state on document.body for testability
  useEffect(() => {
    document.body.dataset.state = resultSummary ? 'gameover' : 'playing';
    return () => {
      delete document.body.dataset.state;
    };
  }, [resultSummary]);

  // VS Intro banner (shown on online match table entry; QuickMatch already runs the full roulette spin in its modal)
  const [showVsBanner, setShowVsBanner] = useState<boolean>(Boolean(onlineMatch));

  // Chat & Emote state
  const [chatOpen, setChatOpen] = useState(false);
  const [chatTab, setChatTab] = useState<'emoji' | 'chat'>('emoji');
  const [chatMuted, setChatMuted] = useState(false);
  const chatMutedRef = useRef(chatMuted);
  chatMutedRef.current = chatMuted;
  const [chatInput, setChatInput] = useState('');
  const [chatHistory, setChatHistory] = useState<ChatBubble[]>([]);
  const [selfBubble, setSelfBubble] = useState<ChatBubble | null>(null);
  const [opponentBubble, setOpponentBubble] = useState<ChatBubble | null>(null);
  const selfBubbleTimerRef = useRef<number | null>(null);
  const oppBubbleTimerRef = useRef<number | null>(null);
  const botReactTimerRef = useRef<number | null>(null);
  const botReactAtRef = useRef<number>(0);
  const prevTurnRef = useRef<PlayerSlot | null>(null);

  const localTelemetryRef = useRef<ShotTelemetry>({
    firstContactBallId: null,
    pocketedBallIds: [],
    railContactAfterFirstHit: false,
    cushionHitCount: 0,
  });

  const [opponentAim, setOpponentAim] = useState<{
    angle: number;
    power: number;
    spinX: number;
    spinY: number;
    strikeSeq: number;
  }>({
    angle: 0,
    power: 0,
    spinX: 0,
    spinY: 0,
    strikeSeq: 0,
  });

  const activeMatchIdRef = useRef<string | null>(onlineMatch?.matchId || null);
  const realtimeSeqRef = useRef<number>(onlineMatch?.seq || 1);
  const localPublishedSeqsRef = useRef<Set<number>>(new Set());
  const realtimeLastAimAtRef = useRef<number>(0);
  const realtimeAimTsRef = useRef<number>(0);
  const realtimeWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const realtimeMatchStartMsRef = useRef<number>(Date.now());
  const realtimeSettledRef = useRef<boolean>(false);
  const settledMatchIdsRef = useRef<Set<string>>(new Set());
  const soundPlayedMatchIdsRef = useRef<Set<string>>(new Set());
  const realtimeMatchDocRef = useRef<SupabaseMatchDoc | null>(null);
  const [rankedError, setRankedError] = useState<string | null>(null);
  const [rankedSyncing, setRankedSyncing] = useState<boolean>(false);
  const [rankedSyncBannerVisible, setRankedSyncBannerVisible] = useState<boolean>(false);
  const [hasFailedRankedShot, setHasFailedRankedShot] = useState<boolean>(false);
  const rankedActionInFlightRef = useRef<boolean>(false);
  const rankedStateFetchInFlightRef = useRef<boolean>(false);
  const rankedBotLoopActiveRef = useRef<boolean>(false);
  const rankedServerVerifiedRef = useRef<boolean>(Boolean(onlineMatch?.serverVerified));
  const lastAnimatedRefereeSeqRef = useRef<number>(onlineMatch?.seq || 1);
  const failedRankedShotRef = useRef<{
    matchId: string;
    actionId: string;
    expectedSeq: number;
    shot: {
      angle: number;
      power: number;
      spinX: number;
      spinY: number;
      cueBallPos?: { x: number; y: number };
    };
  } | null>(null);
  const pendingRankedOutcomeRef = useRef<{
    res: RankedRefereeNormalizedState;
    deadlineMs: number;
  } | null>(null);

  useEffect(() => {
    if (!rankedSyncing) {
      setRankedSyncBannerVisible(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setRankedSyncBannerVisible(true);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [rankedSyncing]);
  const pendingRealtimeResolutionRef = useRef<{
    docData: SupabaseMatchDoc;
    turnDeadlineAt: number;
    deadlineMs: number;
  } | null>(null);

  const enqueueRealtimeWrite = useCallback((task: () => Promise<unknown>) => {
    realtimeWriteQueueRef.current = realtimeWriteQueueRef.current.then(
      async () => {
        await task();
      },
      async () => {
        await task();
      },
    );
  }, []);

  useEffect(() => {
    if (onlineMatch) {
      activeMatchIdRef.current = onlineMatch.matchId;
      realtimeSeqRef.current = onlineMatch.seq || 1;
      lastAnimatedRefereeSeqRef.current = onlineMatch.seq || 1;
      pendingRankedOutcomeRef.current = null;
      pendingRealtimeResolutionRef.current = null;
      realtimeAimTsRef.current = 0;
      realtimeMatchStartMsRef.current = Date.now();
      realtimeSettledRef.current = settledMatchIdsRef.current.has(onlineMatch.matchId);
      realtimeMatchDocRef.current = null;
      turnTimeoutDispatchedRef.current = null;
      setOpponentAim({ angle: 0, power: 0, spinX: 0, spinY: 0, strikeSeq: 0 });
      if (typeof onlineMatch.serverNow === 'number') {
        serverClockOffsetRef.current = onlineMatch.serverNow - Date.now();
      } else {
        serverClockOffsetRef.current = 0;
      }
      ballsRef.current = onlineMatch.balls.map((b) => ({ ...b }));
      setRules({ ...onlineMatch.rules });
      setSimulating(onlineMatch.simulating);
      setTurnDeadlineAt(
        onlineMatch.turnDeadlineAt ?? onlineMatch.rules.turnDeadlineAt ?? Date.now() + TURN_DURATION_MS + 1800,
      );
      setSecondsLeft(30);
      setAiPreview(null);
      setResultSummary(null);
      activeSettlementRetryRef.current = null;
      setRankedError(null);
      setRankedSyncing(false);
      setHasFailedRankedShot(false);
      failedRankedShotRef.current = null;
      rankedActionInFlightRef.current = false;
      rankedStateFetchInFlightRef.current = false;
      rankedBotLoopActiveRef.current = false;
      rankedServerVerifiedRef.current = Boolean(onlineMatch.serverVerified);
      setShowVsBanner(true);
      const tmr = window.setTimeout(() => setShowVsBanner(false), 2000);
      return () => window.clearTimeout(tmr);
    }
    if (practiceConfig?.isQuickMatch && practiceConfig?.opponent) {
      quickMatchSettledRef.current = false;
      activeSettlementRetryRef.current = null;
      turnTimeoutDispatchedRef.current = null;
      setPracticeStartMs(Date.now());
      setTurnDeadlineAt(Date.now() + TURN_DURATION_MS);
      setSecondsLeft(30);
      setAiPreview(null);
      setShowVsBanner(false);
      return undefined;
    }
    turnTimeoutDispatchedRef.current = null;
    setAiPreview(null);
    setTurnDeadlineAt(subMode === 'solo' ? null : Date.now() + TURN_DURATION_MS);
    setSecondsLeft(30);
    return undefined;
  }, [onlineMatch, practiceConfig, subMode]);

  const lastPocketedKeyRef = useRef<string>('');
  const syncPocketedSnapshot = useCallback(() => {
    const ids = ballsRef.current.filter((b) => b.pocketed).map((b) => b.id);
    const key = ids.join(',');
    if (key !== lastPocketedKeyRef.current) {
      lastPocketedKeyRef.current = key;
      setPocketedSnapshot(ids);
    }
  }, []);

  // Reset practice / quick match rack
  const resetPracticeMatch = useCallback(() => {
    audioEngine.playClick();
    quickMatchSettledRef.current = false;
    activeSettlementRetryRef.current = null;
    turnTimeoutDispatchedRef.current = null;
    ballsRef.current = createRackForVariant(activeVariant);
    setRules(createInitialRulesState('A', activeVariant, localFormat));
    setSimulating(false);
    setResultSummary(null);
    setAiPreview(null);
    if (timeoutFlashTimerRef.current !== null) {
      window.clearTimeout(timeoutFlashTimerRef.current);
      timeoutFlashTimerRef.current = null;
    }
    setTimeoutFlash(null);
    updateAimAngleLocal(0);
    setPower(0);
    setSpinX(0);
    setSpinY(0);
    setPracticeStartMs(Date.now());
    setTurnDeadlineAt(subMode === 'solo' ? null : Date.now() + TURN_DURATION_MS);
    setSecondsLeft(30);
    syncPocketedSnapshot();
  }, [activeVariant, localFormat, subMode, syncPocketedSnapshot, updateAimAngleLocal]);

  const applyAuthoritativeMatchDoc = useCallback(
    (docData: SupabaseMatchDoc) => {
      if (!onlineMatch || !onlineMatch.realtimeSync || docData.status !== 'completed') return;
      if (docData.matchId && docData.matchId !== onlineMatch.matchId) return;

      realtimeMatchDocRef.current = docData;
      if (Array.isArray(docData.balls) && docData.balls.length > 0) {
        ballsRef.current = docData.balls.map((b) => ({ ...b }));
      }
      if (docData.rules) {
        setRules({ ...docData.rules });
      }
      setSimulating(false);
      syncPocketedSnapshot();

      const curProfile = profileRef.current;
      const outcome = resolveMatchOutcomeByIdentity({
        currentUserId: curProfile.uid,
        winnerId: docData.winnerId,
        playerAId: onlineMatch.playerA.uid,
        playerA2Id: onlineMatch.playerA2?.uid,
        playerBId: onlineMatch.playerB.uid,
        playerB2Id: onlineMatch.playerB2?.uid,
        requireVerifiedWinnerId: true,
      });

      const dur = Math.max(1, Math.round((Date.now() - realtimeMatchStartMsRef.current) / 1000));
      const winReason = docData.winReason || docData.rules?.winReason || 'Match Complete';
      const isRankedOnline = onlineMatch.gameMode === 'online_ranked';
      const shotCountA = docData.rules?.shotCountA ?? rulesRef.current.shotCountA;
      const pottedCountA = docData.rules?.pottedCountA ?? rulesRef.current.pottedCountA;
      const shotCountB = docData.rules?.shotCountB ?? rulesRef.current.shotCountB;
      const pottedCountB = docData.rules?.pottedCountB ?? rulesRef.current.pottedCountB;

      if (!outcome.verified || !outcome.winningTeam || !outcome.viewerTeam) {
        setResultSummary((prev) => ({
          isPractice: false,
          isRanked: isRankedOnline,
          rankedSettlementPaused: prev?.rankedSettlementPaused ?? false,
          rankedSettlementNote: prev?.rankedSettlementNote,
          rankDelta: prev?.rankDelta ?? 0,
          newRankPoints: prev?.newRankPoints ?? (curProfile.rankPoints ?? 0),
          matchFormat: localFormat,
          winnerId: null,
          viewerUid: curProfile.uid,
          winnerVerificationStatus: 'pending',
          winnerSlot: null,
          yourSlot: outcome.viewerTeam ?? yourSlot,
          winReason,
          durationSec: prev?.durationSec ?? dur,
          playerA: {
            uid: onlineMatch.playerA.uid,
            username: onlineMatch.playerA.username,
            avatar: onlineMatch.playerA.avatar,
            customAvatarUrl: onlineMatch.playerA.customAvatarUrl,
            frame: onlineMatch.playerA.frame,
            shots: shotCountA,
            potted: pottedCountA,
          },
          playerB: {
            uid: onlineMatch.playerB.uid,
            username: onlineMatch.playerB.username,
            avatar: onlineMatch.playerB.avatar,
            customAvatarUrl: onlineMatch.playerB.customAvatarUrl,
            frame: onlineMatch.playerB.frame,
            shots: shotCountB,
            potted: pottedCountB,
          },
          ...(onlineMatch.playerA2 ? { playerA2: onlineMatch.playerA2 } : {}),
          ...(onlineMatch.playerB2 ? { playerB2: onlineMatch.playerB2 } : {}),
          xpEarned: 0,
          coinsEarned: 0,
          ratingDelta: 0,
          rematchRequestedByOpponent: prev?.rematchRequestedByOpponent ?? false,
          rematchRequestedByYou: prev?.rematchRequestedByYou ?? false,
          rematchStatus: prev?.rematchStatus ?? 'idle',
        }));
        return;
      }

      const winnerSlot: PlayerSlot = outcome.winningTeam;
      const viewerSlot: PlayerSlot = outcome.viewerTeam;
      const won = outcome.status === 'win';
      const oppMeta = viewerSlot === 'A' ? onlineMatch.playerB : onlineMatch.playerA;
      const oppRating = oppMeta.rating;
      const myShots = viewerSlot === 'A' ? shotCountA : shotCountB;
      const delta = calculateEloDelta(curProfile.rating, oppRating, won);
      const rew = computeMatchRewards(
        won,
        onlineMatch.entryFee,
        myShots,
        onlineMatch.gameMode,
        Boolean(oppMeta.isBot),
        curProfile.rankPoints ?? 0,
        localFormat,
        false,
        false,
      );

      if (!soundPlayedMatchIdsRef.current.has(onlineMatch.matchId)) {
        soundPlayedMatchIdsRef.current.add(onlineMatch.matchId);
        if (won) audioEngine.playVictory();
        else audioEngine.playDefeat();
      }

      const alreadySettled =
        realtimeSettledRef.current || settledMatchIdsRef.current.has(onlineMatch.matchId);
      const supabaseActive = isSupabaseSessionActive();

      setResultSummary((prev) => ({
        isPractice: false,
        isRanked: isRankedOnline,
        settlementStatus: prev?.settlementStatus ?? (supabaseActive ? 'settling' : 'offline'),
        settlementError: prev?.settlementError,
        retryingSettlement: prev?.retryingSettlement ?? false,
        rankedSettlementPaused: prev?.rankedSettlementPaused ?? false,
        rankedSettlementNote: prev?.rankedSettlementNote,
        rankDelta: prev?.rankDelta ?? 0,
        rpBefore: prev?.rpBefore ?? (curProfile.rankPoints ?? 0),
        newRankPoints: prev?.newRankPoints ?? (curProfile.rankPoints ?? 0),
        rpReason: prev?.rpReason,
        matchFormat: localFormat,
        winnerId: outcome.winnerId,
        viewerUid: curProfile.uid,
        winnerVerificationStatus: 'verified',
        winnerSlot,
        yourSlot: viewerSlot,
        winReason,
        durationSec: prev?.durationSec ?? dur,
        playerA: {
          uid: onlineMatch.playerA.uid,
          username: onlineMatch.playerA.username,
          avatar: onlineMatch.playerA.avatar,
          customAvatarUrl: onlineMatch.playerA.customAvatarUrl,
          frame: onlineMatch.playerA.frame,
          shots: shotCountA,
          potted: pottedCountA,
        },
        playerB: {
          uid: onlineMatch.playerB.uid,
          username: onlineMatch.playerB.username,
          avatar: onlineMatch.playerB.avatar,
          customAvatarUrl: onlineMatch.playerB.customAvatarUrl,
          frame: onlineMatch.playerB.frame,
          shots: shotCountB,
          potted: pottedCountB,
        },
        ...(onlineMatch.playerA2 ? { playerA2: onlineMatch.playerA2 } : {}),
        ...(onlineMatch.playerB2 ? { playerB2: onlineMatch.playerB2 } : {}),
        xpEarned: prev?.xpEarned ?? 0,
        coinsEarned:
          prev?.coinsEarned ?? (supabaseActive || isRankedOnline ? 0 : rew.coinsEarned),
        baseCoinsEarned:
          prev?.baseCoinsEarned ?? (supabaseActive || isRankedOnline ? 0 : rew.baseCoinsEarned),
        betCoinsWon:
          prev?.betCoinsWon ?? (supabaseActive || isRankedOnline ? 0 : rew.betPotWon),
        ratingDelta:
          prev?.ratingDelta ?? (supabaseActive || isRankedOnline ? 0 : delta),
        rematchRequestedByOpponent: prev?.rematchRequestedByOpponent ?? false,
        rematchRequestedByYou: prev?.rematchRequestedByYou ?? false,
        rematchStatus: prev?.rematchStatus ?? 'idle',
      }));

      if (alreadySettled) return;
      realtimeSettledRef.current = true;
      settledMatchIdsRef.current.add(onlineMatch.matchId);

      if (!isRankedOnline && !supabaseActive) {
        const optimisticProfile: UserProfile = {
          ...curProfile,
          coins: Math.max(0, curProfile.coins + rew.coinsEarned - onlineMatch.entryFee),
          rating: Math.max(100, curProfile.rating + delta),
          matches: curProfile.matches + 1,
          wins: curProfile.wins + (won ? 1 : 0),
          losses: curProfile.losses + (won ? 0 : 1),
          stats: applyCompletedMatchToStats(curProfile.stats, {
            variant: activeVariant,
            isRanked: false,
            isBotOpponent: Boolean(oppMeta.isBot),
            won,
          }),
          updatedAt: new Date().toISOString(),
        };
        onProfileUpdateRef.current(optimisticProfile);
      }

      if (supabaseActive) {
        if (
          onlineMatch.gameMode === 'online_ranked' ||
          onlineMatch.gameMode === 'quick_match' ||
          onlineMatch.gameMode === 'private_room'
        ) {
          const attemptOnlineSettle = async (attempt = 0): Promise<void> => {
            try {
              const settled = await settleOnlineMatchViaSupabase({
                matchId: onlineMatch.matchId,
                winnerSlot,
                winReason,
                shots: myShots,
                duration: dur,
                isBot: Boolean(oppMeta.isBot),
              });
              if (!settled.ok) {
                if (
                  attempt < 4 &&
                  (settled.error?.toLowerCase().includes('not completed yet') ||
                    settled.error?.toLowerCase().includes('belum selesai'))
                ) {
                  await new Promise((r) => window.setTimeout(r, 600));
                  return attemptOnlineSettle(attempt + 1);
                }
                const errMsg =
                  settled.error ||
                  (settingsRef.current.language === 'id'
                    ? 'Gagal mengonfirmasi hasil ke server.'
                    : 'Failed to verify match settlement with server.');
                setResultSummary((prev) =>
                  prev
                    ? {
                        ...prev,
                        settlementStatus: 'failed',
                        settlementError: errMsg,
                        retryingSettlement: false,
                        ...(isRankedOnline
                          ? {
                              isRanked: true,
                              rankedSettlementPaused: true,
                              rankedSettlementNote: errMsg,
                              rankDelta: 0,
                              coinsEarned: 0,
                              baseCoinsEarned: 0,
                              betCoinsWon: 0,
                              xpEarned: 0,
                              ratingDelta: 0,
                            }
                          : {
                              coinsEarned: 0,
                              baseCoinsEarned: 0,
                              betCoinsWon: 0,
                              xpEarned: 0,
                              ratingDelta: 0,
                            }),
                      }
                    : prev,
                );
                return;
              }
              const latest = profileRef.current;
              const authoritativeWon =
                typeof settled.won === 'boolean' ? settled.won : won;
              const rpBefore =
                typeof settled.rpBefore === 'number' ? settled.rpBefore : latest.rankPoints ?? 0;
              const nextRankPts =
                typeof settled.rankPoints === 'number'
                  ? settled.rankPoints
                  : latest.rankPoints ?? 0;
              const rpDelta =
                typeof settled.rankPointsDelta === 'number'
                  ? settled.rankPointsDelta
                  : nextRankPts - rpBefore;
              const nextCoins =
                typeof settled.coins === 'number' ? settled.coins : latest.coins;
              const verifiedRanked = isRankedOnline && Boolean(settled.serverVerified);
              const verifiedXpEarned = verifiedRanked
                ? settled.xpEarned ??
                  computeMatchRewards(
                    authoritativeWon,
                    onlineMatch.entryFee,
                    myShots,
                    'online_ranked',
                    Boolean(oppMeta.isBot),
                    rpBefore,
                    localFormat,
                    false,
                    true,
                  ).xpEarned
                : 0;
              const prevLifetimeXp = resolveLifetimeXpFromProfile(latest);
              const xpProg = applyRankedXpProgress(prevLifetimeXp, verifiedXpEarned);
              const resolvedLifetimeXp =
                typeof settled.lifetimeXp === 'number'
                  ? Math.max(prevLifetimeXp, settled.lifetimeXp)
                  : xpProg.nextLifetimeXp;
              const resolvedLevel = Math.min(
                MAX_ACCOUNT_LEVEL,
                typeof settled.level === 'number'
                  ? settled.level
                  : getLevelFromLifetimeXp(resolvedLifetimeXp),
              );
              const milestoneUpdated = applyLevelMilestonesToProfile(
                {
                  ...latest,
                  level: resolvedLevel,
                  xp: resolvedLifetimeXp,
                  lifetimeXp: resolvedLifetimeXp,
                  ...(settled.ownedItems ? { ownedItems: settled.ownedItems } : {}),
                  ...(settled.ownedBackgrounds ? { ownedBackgrounds: settled.ownedBackgrounds } : {}),
                  ...(settled.claimedLevelMilestones
                    ? { claimedLevelMilestones: settled.claimedLevelMilestones }
                    : {}),
                },
                resolvedLevel,
              ).profile;
              const rpReason = isRankedOnline
                ? formatRankedRpReason({
                    won: authoritativeWon,
                    rpDelta,
                    playerRankBefore: rpBefore,
                    opponentRankPoints: oppMeta.rankPoints,
                    isBotOpponent: Boolean(oppMeta.isBot),
                    serverVerified: true,
                    language: settingsRef.current.language,
                  })
                : undefined;
              const shouldIncrementStats = !settled.alreadySettled;
              onProfileUpdateRef.current({
                ...milestoneUpdated,
                ...(shouldIncrementStats
                  ? {
                      wins: latest.wins + (authoritativeWon ? 1 : 0),
                      losses: latest.losses + (authoritativeWon ? 0 : 1),
                      matches: latest.matches + 1,
                      rating: isRankedOnline
                        ? latest.rating
                        : Math.max(100, latest.rating + delta),
                      stats: applyCompletedMatchToStats(latest.stats, {
                        variant: activeVariant,
                        isRanked: isRankedOnline,
                        isBotOpponent: Boolean(oppMeta.isBot),
                        won: authoritativeWon,
                      }),
                    }
                  : {}),
                coins: nextCoins,
                rankPoints: nextRankPts,
                highestRankPoints: Math.max(latest.highestRankPoints ?? 0, nextRankPts),
                updatedAt: new Date().toISOString(),
              });
              const resolvedCoinsDelta =
                typeof settled.coinsDelta === 'number' && settled.coinsDelta >= 0
                  ? settled.coinsDelta
                  : rew.coinsEarned;
              setResultSummary((prev) =>
                prev
                  ? {
                      ...prev,
                      isRanked: isRankedOnline,
                      settlementStatus: 'settled',
                      settlementError: undefined,
                      retryingSettlement: false,
                      rankedSettlementPaused: false,
                      rpBefore,
                      rankDelta: rpDelta,
                      newRankPoints: nextRankPts,
                      rpReason,
                      xpEarned: verifiedXpEarned,
                      baseCoinsEarned:
                        typeof settled.baseCoinsDelta === 'number'
                          ? settled.baseCoinsDelta
                          : rew.baseCoinsEarned,
                      betCoinsWon:
                        typeof settled.betPotWon === 'number'
                          ? settled.betPotWon
                          : rew.betPotWon,
                      coinsEarned: resolvedCoinsDelta,
                      ratingDelta: isRankedOnline ? 0 : delta,
                    }
                  : prev,
              );
            } catch (err) {
              const errMsg =
                err instanceof Error
                  ? err.message
                  : settingsRef.current.language === 'id'
                    ? 'Koneksi ke server terputus saat mencatat hasil.'
                    : 'Network error while verifying match rewards.';
              setResultSummary((prev) =>
                prev
                  ? {
                      ...prev,
                      settlementStatus: 'failed',
                      settlementError: errMsg,
                      retryingSettlement: false,
                      ...(isRankedOnline ? { rankedSettlementPaused: true, rankDelta: 0 } : {}),
                      coinsEarned: 0,
                      xpEarned: 0,
                    }
                  : prev,
              );
            }
          };

          activeSettlementRetryRef.current = async () => {
            setResultSummary((prev) =>
              prev
                ? { ...prev, settlementStatus: 'settling', retryingSettlement: true, settlementError: undefined }
                : prev,
            );
            await attemptOnlineSettle(0);
          };
          void attemptOnlineSettle(0);
        } else {
          const attemptNonRankedSettle = async () => {
            try {
              const settled = await settleNonRankedMatchViaSupabase({
                matchId: onlineMatch.matchId,
                won,
                shots: myShots,
                duration: dur,
                opponentName: oppMeta.username,
                opponentAvatar: oppMeta.avatar,
                opponentRating: oppRating,
                isBot: Boolean(oppMeta.isBot),
                gameVariant: activeVariant,
              });
              if (settled.ok) {
                if (settled.profile) {
                  onProfileUpdateRef.current(settled.profile);
                }
                setResultSummary((prev) =>
                  prev
                    ? {
                        ...prev,
                        settlementStatus: 'settled',
                        settlementError: undefined,
                        retryingSettlement: false,
                        xpEarned: 0,
                        baseCoinsEarned:
                          typeof settled.baseCoinsEarned === 'number'
                            ? settled.baseCoinsEarned
                            : rew.baseCoinsEarned,
                        betCoinsWon:
                          typeof settled.betCoinsWon === 'number'
                            ? settled.betCoinsWon
                            : rew.betPotWon,
                        coinsEarned:
                          typeof settled.coinsEarned === 'number'
                            ? settled.coinsEarned
                            : rew.coinsEarned,
                        ratingDelta: delta,
                      }
                    : prev,
                );
              } else {
                setResultSummary((prev) =>
                  prev
                    ? {
                        ...prev,
                        settlementStatus: 'failed',
                        settlementError:
                          settled.error ||
                          (settingsRef.current.language === 'id'
                            ? 'Gagal mencatat hasil pertandingan.'
                            : 'Failed to settle match rewards.'),
                        retryingSettlement: false,
                      }
                    : prev,
                );
              }
            } catch (err) {
              setResultSummary((prev) =>
                prev
                  ? {
                      ...prev,
                      settlementStatus: 'failed',
                      settlementError:
                        err instanceof Error ? err.message : 'Network settlement error',
                      retryingSettlement: false,
                    }
                  : prev,
              );
            }
          };
          activeSettlementRetryRef.current = async () => {
            setResultSummary((prev) =>
              prev
                ? { ...prev, settlementStatus: 'settling', retryingSettlement: true, settlementError: undefined }
                : prev,
            );
            await attemptNonRankedSettle();
          };
          void attemptNonRankedSettle();
        }
      }
    },
    [onlineMatch, localFormat, activeVariant, yourSlot, syncPocketedSnapshot],
  );

  // Authoritative Online Ranked Match Finalization via `ranked-referee` v2
  const finalizeRankedMatchFromReferee = useCallback(
    (res: RankedRefereeNormalizedState) => {
      if (!onlineMatch || onlineMatch.gameMode !== 'online_ranked' || res.status !== 'completed') return;

      const curProfile = profileRef.current;
      const mappedWinnerId =
        res.winnerId === 'bot' && onlineMatch.playerB?.isBot
          ? onlineMatch.playerB.uid
          : res.winnerId ||
            (res.winnerSlot === 'A'
              ? onlineMatch.playerA.uid
              : res.winnerSlot === 'B'
                ? onlineMatch.playerB.uid
                : '');

      const outcome = resolveMatchOutcomeByIdentity({
        currentUserId: curProfile.uid,
        winnerId: mappedWinnerId,
        winningTeam: res.winnerSlot,
        playerAId: onlineMatch.playerA.uid,
        playerA2Id: onlineMatch.playerA2?.uid,
        playerBId: onlineMatch.playerB.uid,
        playerB2Id: onlineMatch.playerB2?.uid,
        requireVerifiedWinnerId: !mappedWinnerId && res.winnerSlot === null,
      });

      const dur = Math.max(1, Math.round((Date.now() - realtimeMatchStartMsRef.current) / 1000));
      const winReason = res.winReason || res.rules?.winReason || 'Ranked Match Complete';
      const shotCountA = res.rules?.shotCountA ?? rulesRef.current.shotCountA;
      const pottedCountA = res.rules?.pottedCountA ?? rulesRef.current.pottedCountA;
      const shotCountB = res.rules?.shotCountB ?? rulesRef.current.shotCountB;
      const pottedCountB = res.rules?.pottedCountB ?? rulesRef.current.pottedCountB;
      const verifiedWinnerSlot: PlayerSlot = outcome.winningTeam ?? res.winnerSlot ?? 'A';
      const viewerSlot: PlayerSlot = outcome.viewerTeam ?? yourSlot;
      const won = outcome.verified ? outcome.status === 'win' : verifiedWinnerSlot === viewerSlot;
      const oppMeta = viewerSlot === 'A' ? onlineMatch.playerB : onlineMatch.playerA;
      const myShots = Math.max(1, viewerSlot === 'A' ? shotCountA : shotCountB);
      const rpBefore = curProfile.rankPoints ?? 0;
      const rpEligible = canSettleRankedMatchRp({
        gameMode: 'online_ranked',
        status: res.status,
        serverVerified: res.serverVerified || rankedServerVerifiedRef.current,
      });

      if (!soundPlayedMatchIdsRef.current.has(onlineMatch.matchId)) {
        soundPlayedMatchIdsRef.current.add(onlineMatch.matchId);
        if (won) audioEngine.playVictory();
        else audioEngine.playDefeat();
      }

      const rew = computeMatchRewards(
        won,
        onlineMatch.entryFee,
        myShots,
        'online_ranked',
        Boolean(oppMeta.isBot),
        rpBefore,
        '1v1',
        false,
        rpEligible,
      );

      const supabaseActive = isSupabaseSessionActive();
      setResultSummary((prev) => ({
        isPractice: false,
        isRanked: true,
        settlementStatus:
          prev?.settlementStatus ??
          (!rpEligible ? 'settled' : supabaseActive ? 'settling' : 'offline'),
        settlementError: prev?.settlementError,
        retryingSettlement: prev?.retryingSettlement ?? false,
        rankedSettlementPaused: prev?.rankedSettlementPaused ?? !rpEligible,
        rankedSettlementNote:
          prev?.rankedSettlementNote ??
          (!rpEligible
            ? formatRankedRefereeErrorMessage('NOT_SERVER_VERIFIED', '', settingsRef.current.language)
            : undefined),
        rankDelta: prev?.rankDelta ?? 0,
        rpBefore: prev?.rpBefore ?? rpBefore,
        newRankPoints: prev?.newRankPoints ?? rpBefore,
        rpReason:
          prev?.rpReason ??
          (!rpEligible
            ? formatRankedRpReason({
                won,
                rpDelta: 0,
                playerRankBefore: rpBefore,
                serverVerified: false,
                language: settingsRef.current.language,
              })
            : undefined),
        matchFormat: '1v1',
        winnerId: outcome.winnerId || mappedWinnerId || null,
        viewerUid: curProfile.uid,
        winnerVerificationStatus: outcome.verified || Boolean(res.winnerSlot) ? 'verified' : 'pending',
        winnerSlot: verifiedWinnerSlot,
        yourSlot: viewerSlot,
        winReason,
        durationSec: prev?.durationSec ?? dur,
        playerA: {
          uid: onlineMatch.playerA.uid,
          username: onlineMatch.playerA.username,
          avatar: onlineMatch.playerA.avatar,
          customAvatarUrl: onlineMatch.playerA.customAvatarUrl,
          frame: onlineMatch.playerA.frame,
          shots: shotCountA,
          potted: pottedCountA,
        },
        playerB: {
          uid: onlineMatch.playerB.uid,
          username: onlineMatch.playerB.username,
          avatar: onlineMatch.playerB.avatar,
          customAvatarUrl: onlineMatch.playerB.customAvatarUrl,
          frame: onlineMatch.playerB.frame,
          shots: shotCountB,
          potted: pottedCountB,
        },
        xpEarned: prev?.xpEarned ?? 0,
        coinsEarned: prev?.coinsEarned ?? 0,
        baseCoinsEarned: prev?.baseCoinsEarned ?? 0,
        betCoinsWon: prev?.betCoinsWon ?? 0,
        ratingDelta: 0,
        rematchRequestedByOpponent: false,
        rematchRequestedByYou: false,
        rematchStatus: 'idle',
      }));

      if (!rpEligible) return;
      const alreadySettled =
        realtimeSettledRef.current || settledMatchIdsRef.current.has(onlineMatch.matchId);
      if (alreadySettled || !supabaseActive) return;

      realtimeSettledRef.current = true;
      settledMatchIdsRef.current.add(onlineMatch.matchId);

      const attemptRankedSettle = async (attempt = 0): Promise<void> => {
        try {
          const settled = await settleOnlineMatchViaSupabase({
            matchId: onlineMatch.matchId,
            winnerSlot: verifiedWinnerSlot,
            winReason,
            shots: myShots,
            duration: dur,
            isBot: Boolean(oppMeta.isBot),
          });
          if (!settled.ok) {
            if (attempt < 4 && settled.error?.toLowerCase().includes('not completed yet')) {
              await new Promise((r) => window.setTimeout(r, 600));
              return attemptRankedSettle(attempt + 1);
            }
            const errMsg =
              settled.error ||
              (settingsRef.current.language === 'id'
                ? 'Settlement RP gagal diverifikasi di server.'
                : 'Failed to verify Ranked RP settlement on server.');
            setResultSummary((prev) =>
              prev
                ? {
                    ...prev,
                    isRanked: true,
                    settlementStatus: 'failed',
                    settlementError: errMsg,
                    retryingSettlement: false,
                    rankedSettlementPaused: true,
                    rankedSettlementNote: errMsg,
                    rankDelta: 0,
                    rpBefore,
                    newRankPoints: rpBefore,
                    xpEarned: 0,
                    coinsEarned: 0,
                    baseCoinsEarned: 0,
                    betCoinsWon: 0,
                  }
                : prev,
            );
            return;
          }

          const latest = profileRef.current;
          const authoritativeWon = typeof settled.won === 'boolean' ? settled.won : won;
          const beforePts =
            typeof settled.rpBefore === 'number' ? settled.rpBefore : latest.rankPoints ?? 0;
          const nextRankPts = typeof settled.rankPoints === 'number' ? settled.rankPoints : beforePts;
          const rpDelta =
            typeof settled.rankPointsDelta === 'number' ? settled.rankPointsDelta : nextRankPts - beforePts;
          const nextCoins = typeof settled.coins === 'number' ? settled.coins : latest.coins;
          const verifiedXpEarned = settled.serverVerified === false
            ? 0
            : settled.xpEarned ?? rew.xpEarned;
          const prevLifetimeXp = resolveLifetimeXpFromProfile(latest);
          const xpProg = applyRankedXpProgress(prevLifetimeXp, verifiedXpEarned);
          const resolvedLifetimeXp =
            typeof settled.lifetimeXp === 'number'
              ? Math.max(prevLifetimeXp, settled.lifetimeXp)
              : xpProg.nextLifetimeXp;
          const resolvedLevel = Math.min(
            MAX_ACCOUNT_LEVEL,
            typeof settled.level === 'number'
              ? settled.level
              : getLevelFromLifetimeXp(resolvedLifetimeXp),
          );
          const milestoneProfile = applyLevelMilestonesToProfile(
            {
              ...latest,
              level: resolvedLevel,
              xp: resolvedLifetimeXp,
              lifetimeXp: resolvedLifetimeXp,
              ...(settled.ownedItems ? { ownedItems: settled.ownedItems } : {}),
              ...(settled.ownedBackgrounds ? { ownedBackgrounds: settled.ownedBackgrounds } : {}),
              ...(settled.claimedLevelMilestones
                ? { claimedLevelMilestones: settled.claimedLevelMilestones }
                : {}),
            },
            resolvedLevel,
          ).profile;
          const rpReason = formatRankedRpReason({
            won: authoritativeWon,
            rpDelta,
            playerRankBefore: beforePts,
            opponentRankPoints: oppMeta.rankPoints,
            isBotOpponent: Boolean(oppMeta.isBot),
            serverVerified: true,
            language: settingsRef.current.language,
          });
          const shouldIncrementStats = !settled.alreadySettled;

          onProfileUpdateRef.current({
            ...milestoneProfile,
            ...(shouldIncrementStats
              ? {
                  wins: latest.wins + (authoritativeWon ? 1 : 0),
                  losses: latest.losses + (authoritativeWon ? 0 : 1),
                  matches: latest.matches + 1,
                  stats: applyCompletedMatchToStats(latest.stats, {
                    variant: activeVariant,
                    isRanked: true,
                    isBotOpponent: Boolean(oppMeta.isBot),
                    won: authoritativeWon,
                  }),
                }
              : {}),
            coins: nextCoins,
            rankPoints: nextRankPts,
            highestRankPoints: Math.max(latest.highestRankPoints ?? 0, nextRankPts),
            updatedAt: new Date().toISOString(),
          });

          setResultSummary((prev) =>
            prev
              ? {
                  ...prev,
                  isRanked: true,
                  settlementStatus: 'settled',
                  settlementError: undefined,
                  retryingSettlement: false,
                  rankedSettlementPaused: false,
                  rpBefore: beforePts,
                  rankDelta: rpDelta,
                  newRankPoints: nextRankPts,
                  rpReason,
                  xpEarned: verifiedXpEarned,
                  baseCoinsEarned:
                    typeof settled.baseCoinsDelta === 'number'
                      ? settled.baseCoinsDelta
                      : rew.baseCoinsEarned,
                  betCoinsWon:
                    typeof settled.betPotWon === 'number' ? settled.betPotWon : rew.betPotWon,
                  coinsEarned:
                    typeof settled.coinsDelta === 'number' && settled.coinsDelta >= 0
                      ? settled.coinsDelta
                      : rew.coinsEarned,
                }
              : prev,
          );
        } catch (err) {
          setResultSummary((prev) =>
            prev
              ? {
                  ...prev,
                  settlementStatus: 'failed',
                  settlementError:
                    err instanceof Error ? err.message : 'Network error during Ranked settlement.',
                  retryingSettlement: false,
                  rankedSettlementPaused: true,
                  rankDelta: 0,
                  xpEarned: 0,
                  coinsEarned: 0,
                }
              : prev,
          );
        }
      };

      activeSettlementRetryRef.current = async () => {
        setResultSummary((prev) =>
          prev
            ? { ...prev, settlementStatus: 'settling', retryingSettlement: true, settlementError: undefined }
            : prev,
        );
        await attemptRankedSettle(0);
      };
      void attemptRankedSettle(0);
    },
    [onlineMatch, activeVariant, yourSlot],
  );

  const commitRefereeOutcomeImmediately = useCallback(
    (res: RankedRefereeNormalizedState) => {
      if (res.seq > 0 && res.seq < realtimeSeqRef.current) {
        return;
      }
      if (res.seq > 0) {
        realtimeSeqRef.current = res.seq;
        lastAnimatedRefereeSeqRef.current = Math.max(lastAnimatedRefereeSeqRef.current, res.seq);
      }
      if (typeof res.serverNow === 'number') {
        serverClockOffsetRef.current = res.serverNow - Date.now();
      }
      if (res.serverVerified) {
        rankedServerVerifiedRef.current = true;
      }
      failedRankedShotRef.current = null;
      setHasFailedRankedShot(false);
      setRankedError(null);
      if (res.balls && res.balls.length > 0) {
        ballsRef.current = res.balls.map((b) => ({ ...b }));
        syncPocketedSnapshot();
      }
      if (res.rules) {
        setRules({ ...res.rules });
      }
      pendingRankedOutcomeRef.current = null;
      setSimulating(false);
      setPower(0);
      setSpinX(0);
      setSpinY(0);
      setAiPreview(null);
      setOpponentAim((prev) => ({ ...prev, power: 0 }));
      turnTimeoutDispatchedRef.current = null;
      if (res.turnDeadlineAt !== null) {
        setTurnDeadlineAt(res.turnDeadlineAt);
      } else if (res.rules?.turnDeadlineAt) {
        setTurnDeadlineAt(res.rules.turnDeadlineAt);
      }
      if (res.status === 'completed') {
        finalizeRankedMatchFromReferee(res);
      }
    },
    [finalizeRankedMatchFromReferee, syncPocketedSnapshot],
  );

  const adoptRefereeState = useCallback(
    (res: RankedRefereeNormalizedState) => {
      if (res.seq > 0 && res.seq < realtimeSeqRef.current) {
        return;
      }
      if (res.seq > 0) {
        realtimeSeqRef.current = res.seq;
      }
      if (typeof res.serverNow === 'number') {
        serverClockOffsetRef.current = res.serverNow - Date.now();
      }
      if (res.serverVerified) {
        rankedServerVerifiedRef.current = true;
      }
      failedRankedShotRef.current = null;
      setHasFailedRankedShot(false);
      setRankedError(null);

      const lastActionKind = String(res.lastAction?.action || res.lastAction?.type || '').toLowerCase();
      const shotToReplay =
        res.seq > lastAnimatedRefereeSeqRef.current &&
        (lastActionKind === 'shot' || lastActionKind === 'bot_step')
          ? extractShotInputFromRefereeAction(res.lastAction)
          : null;

      if (shotToReplay && ballsRef.current.length > 0 && res.balls && res.balls.length > 0) {
        // Flush any earlier pending replay snapshot cleanly before launching next shot
        if (pendingRankedOutcomeRef.current?.res.balls) {
          ballsRef.current = pendingRankedOutcomeRef.current.res.balls.map((b) => ({ ...b }));
        }
        lastAnimatedRefereeSeqRef.current = res.seq;

        const cue = ballsRef.current.find((b) => b.id === 0);
        if (cue) {
          if (shotToReplay.cueBallPos) {
            cue.x = shotToReplay.cueBallPos.x;
            cue.y = shotToReplay.cueBallPos.y;
          } else if (cue.pocketed) {
            const safe = findSafeCueBallSpot(ballsRef.current, rulesRef.current.headstringOnly);
            cue.x = safe.x;
            cue.y = safe.y;
          }
          cue.pocketed = false;
          cue.pocketAnimProgress = 0;
          pendingEventsRef.current.push({
            type: 'cue',
            intensity: shotToReplay.power,
            x: cue.x,
            y: cue.y,
          });
        }

        strikeFlashRef.current = 1;
        setOpponentAim((prev) => ({
          ...prev,
          angle: shotToReplay.angle,
          power: 0,
          strikeSeq: prev.strikeSeq + 1,
        }));
        audioEngine.playCueHit(shotToReplay.power);
        triggerHaptic(
          settingsRef.current.vibrationEnabled,
          Math.round(10 + shotToReplay.power * 25),
        );
        applyCueShot(
          ballsRef.current,
          shotToReplay,
          rulesRef.current.headstringOnly,
          getEffectiveCueStats(profileRef.current.equippedCue, true),
          true,
        );
        localTelemetryRef.current = {
          firstContactBallId: null,
          pocketedBallIds: [],
          railContactAfterFirstHit: false,
          cushionHitCount: 0,
        };
        pendingRankedOutcomeRef.current = {
          res,
          deadlineMs: Date.now() + 3600,
        };
        setPower(0);
        setSpinX(0);
        setSpinY(0);
        setAiPreview(null);
        setSimulating(true);
        return;
      }

      commitRefereeOutcomeImmediately(res);
    },
    [commitRefereeOutcomeImmediately],
  );

  const runRankedBotLoop = useCallback(
    async (matchId: string) => {
      if (rankedBotLoopActiveRef.current || !onlineMatch || onlineMatch.gameMode !== 'online_ranked') {
        return;
      }
      rankedBotLoopActiveRef.current = true;
      try {
        let shouldContinue = true;
        let stepCount = 0;
        while (shouldContinue && stepCount < 25 && activeMatchIdRef.current === matchId) {
          // Wait for previous local shot replay to finish rolling cleanly before triggering next bot shot
          let waitTries = 0;
          while (pendingRankedOutcomeRef.current !== null && waitTries < 36 && activeMatchIdRef.current === matchId) {
            waitTries += 1;
            await new Promise((resolve) => setTimeout(resolve, 120));
          }
          stepCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 680));
          if (activeMatchIdRef.current !== matchId) break;

          const res = await invokeRankedReferee('bot_step', {
            matchId,
            expectedSeq: realtimeSeqRef.current,
            actionId: createRefereeActionId(),
          });

          if (!res.ok) {
            if (isSequenceConflictCode(res.code, res.error)) {
              const resync = await invokeRankedReferee('state', { matchId });
              if (resync.ok) {
                adoptRefereeState(resync);
                shouldContinue = Boolean(resync.botNext && resync.status !== 'completed');
                continue;
              }
            }
            setRankedError(
              formatRankedRefereeErrorMessage(res.code, res.error, settingsRef.current.language),
            );
            break;
          }

          adoptRefereeState(res);
          shouldContinue = Boolean(res.botNext && res.status !== 'completed');
        }
      } finally {
        rankedBotLoopActiveRef.current = false;
      }
    },
    [adoptRefereeState, onlineMatch],
  );

  // Authoritative state hydration on mount / reconnect for Online 1v1 Ranked
  useEffect(() => {
    if (!isOnlineRanked || !onlineMatch?.matchId) return undefined;
    let cancelled = false;
    setRankedSyncing(true);
    setRankedError(null);
    void invokeRankedReferee('state', { matchId: onlineMatch.matchId })
      .then((res) => {
        if (cancelled) return;
        setRankedSyncing(false);
        if (!res.ok) {
          setRankedError(
            formatRankedRefereeErrorMessage(res.code, res.error, settingsRef.current.language),
          );
          return;
        }
        commitRefereeOutcomeImmediately(res);
        if (res.botNext && res.status !== 'completed') {
          void runRankedBotLoop(onlineMatch.matchId);
        }
      })
      .catch(() => {
        if (!cancelled) setRankedSyncing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOnlineRanked, onlineMatch?.matchId, commitRefereeOutcomeImmediately, runRankedBotLoop]);

  // Listen to Supabase Realtime match updates during cross-device bridged matches
  useEffect(() => {
    if (!onlineMatch || (!onlineMatch.realtimeSync && !isOnlineRanked)) return;

    const unsub = subscribeSupabaseMatch(onlineMatch.matchId, (docData) => {
      realtimeMatchDocRef.current = docData;
      const aim = docData.aimState;
      const isRemoteAim =
        aim &&
        aim.timestamp > realtimeAimTsRef.current &&
        (is2v2
          ? aim.actorSlot !== yourSlot ||
            (rulesRef.current.activeSeatIndex ?? (yourSlot === 'A' ? 0 : 1)) !== yourSeatIndex
          : aim.actorSlot !== yourSlot);

      if (aim && isRemoteAim) {
        realtimeAimTsRef.current = aim.timestamp;
        setOpponentAim((prev) => ({
          angle: typeof aim.angle === 'number' ? aim.angle : prev.angle,
          power: typeof aim.power === 'number' ? aim.power : prev.power,
          spinX: typeof aim.spinX === 'number' ? aim.spinX : prev.spinX,
          spinY: typeof aim.spinY === 'number' ? aim.spinY : prev.spinY,
          strikeSeq:
            typeof aim.strikeSeq === 'number' && aim.strikeSeq > prev.strikeSeq
              ? aim.strikeSeq
              : prev.strikeSeq,
        }));
        if (
          aim.cueBallPos &&
          rulesRef.current.ballInHand &&
          Number.isFinite(aim.cueBallPos.x) &&
          Number.isFinite(aim.cueBallPos.y)
        ) {
          const cue = ballsRef.current.find((b) => b.id === 0);
          if (cue) {
            cue.x = aim.cueBallPos.x;
            cue.y = aim.cueBallPos.y;
            cue.pocketed = false;
            cue.pocketAnimProgress = 0;
          }
        }
        if (typeof aim.aiReasonEn === 'string') {
          setAiPreview({
            showGuide: true,
            targetBallId: typeof aim.targetBallId === 'number' ? aim.targetBallId : null,
            reasonEn: aim.aiReasonEn,
            reasonId: aim.aiReasonId || aim.aiReasonEn,
          });
        }
      }

      if (isOnlineRanked) {
        const action = docData.lastAction;
        if (action?.type === 'chat') {
          const senderUid = String(action.senderUid || '');
          const bubble: ChatBubble = {
            senderUid,
            senderName: String(action.senderName || 'Player'),
            text: String(action.text || ''),
            emote: String(action.emote || ''),
            timestamp: Number(action.timestamp || Date.now()),
          };
          const myUid = profileRef.current.uid;
          if (senderUid !== myUid && !chatMutedRef.current) {
            setChatHistory((prev) => [...prev.slice(-24), bubble]);
            if (bubble.emote && !bubble.text) audioEngine.playReactionPop();
            else audioEngine.playChatChime();
            setOpponentBubble(bubble);
            if (oppBubbleTimerRef.current) window.clearTimeout(oppBubbleTimerRef.current);
            oppBubbleTimerRef.current = window.setTimeout(() => {
              setOpponentBubble((cur) => (cur?.timestamp === bubble.timestamp ? null : cur));
            }, 3600);
          }
        }
        const incomingSeq = Math.max(Number(docData.seq || 0), Number(docData.lastAction?.seq || 0));
        if (
          !rankedActionInFlightRef.current &&
          !rankedStateFetchInFlightRef.current &&
          rulesRef.current.phase !== 'gameover' &&
          (incomingSeq > realtimeSeqRef.current || docData.status === 'completed')
        ) {
          rankedStateFetchInFlightRef.current = true;
          void invokeRankedReferee('state', { matchId: onlineMatch.matchId })
            .then((res) => {
              if (!res.ok) return;
              adoptRefereeState(res);
              if (res.botNext && res.status !== 'completed') {
                void runRankedBotLoop(onlineMatch.matchId);
              }
            })
            .finally(() => {
              rankedStateFetchInFlightRef.current = false;
            });
        }
        return;
      }

      const action = docData.lastAction;
      if (action && action.seq > realtimeSeqRef.current) {
        realtimeSeqRef.current = action.seq;
        const isSelfAction = localPublishedSeqsRef.current.has(action.seq);

        if (action.type === 'aim' && !isSelfAction) {
          setOpponentAim((prev) => ({
            ...prev,
            angle: typeof action.angle === 'number' ? action.angle : prev.angle,
            spinX: typeof action.spinX === 'number' ? action.spinX : prev.spinX,
            spinY: typeof action.spinY === 'number' ? action.spinY : prev.spinY,
            power: typeof action.power === 'number' ? action.power : prev.power,
          }));
          if (typeof action.aiReasonEn === 'string') {
            setAiPreview({
              showGuide: true,
              targetBallId: typeof action.targetBallId === 'number' ? action.targetBallId : null,
              reasonEn: action.aiReasonEn,
              reasonId: action.aiReasonId || action.aiReasonEn,
            });
          }
        } else if (action.type === 'place_cue_ball' && !isSelfAction) {
          const cue = ballsRef.current.find((b) => b.id === 0);
          if (cue && typeof action.x === 'number' && typeof action.y === 'number') {
            cue.x = action.x;
            cue.y = action.y;
            cue.pocketed = false;
            cue.pocketAnimProgress = 0;
          }
        } else if (action.type === 'shot' && !isSelfAction) {
          const shot: ShotInput = {
            angle: Number(action.angle || 0),
            power: Number(action.power || 0.5),
            spinX: Number(action.spinX || 0),
            spinY: Number(action.spinY || 0),
            cueBallPos:
              typeof action.cueBallX === 'number' && typeof action.cueBallY === 'number'
                ? { x: action.cueBallX, y: action.cueBallY }
                : undefined,
          };
          const cue = ballsRef.current.find((b) => b.id === 0);
          if (cue) {
            pendingEventsRef.current.push({ type: 'cue', intensity: shot.power, x: cue.x, y: cue.y });
          }
          strikeFlashRef.current = 1;
          setOpponentAim((prev) => ({
            ...prev,
            angle: shot.angle,
            power: 0,
            strikeSeq: prev.strikeSeq + 1,
          }));
          audioEngine.playCueHit(shot.power);
          triggerHaptic(settingsRef.current.vibrationEnabled, Math.round(10 + shot.power * 25));
          const oppCue =
            action.cueId ||
            (action.actorSlot === 'A' ? onlineMatch.playerA.equippedCue : onlineMatch.playerB.equippedCue);
          applyCueShot(ballsRef.current, shot, docData.rules.headstringOnly, getCueStats(oppCue), isOnlineRanked);
          localTelemetryRef.current = {
            firstContactBallId: null,
            pocketedBallIds: [],
            railContactAfterFirstHit: false,
            cushionHitCount: 0,
          };
          setAiPreview((prev) => (prev ? { ...prev, showGuide: false } : null));
          setPower(0);
          setSimulating(true);
        } else if (action.type === 'turn_resolved' && !isSelfAction) {
          const nextDeadline =
            docData.rules.turnDeadlineAt ?? action.turnDeadlineAt ?? Date.now() + TURN_DURATION_MS;
          if (simulatingRef.current) {
            pendingRealtimeResolutionRef.current = {
              docData,
              turnDeadlineAt: nextDeadline,
              deadlineMs: Date.now() + 3200,
            };
          } else {
            ballsRef.current = docData.balls.map((b) => ({ ...b }));
            setRules({ ...docData.rules });
            setSimulating(false);
            setSpinX(0);
            setSpinY(0);
            setAiPreview(null);
            setOpponentAim((prev) => ({ ...prev, power: 0 }));
            turnTimeoutDispatchedRef.current = null;
            setTurnDeadlineAt(nextDeadline);
            syncPocketedSnapshot();
          }
        } else if (action.type === 'turn_timeout' && !isSelfAction) {
          pendingRealtimeResolutionRef.current = null;
          setRules({ ...docData.rules });
          setSimulating(false);
          setPower(0);
          setSpinX(0);
          setSpinY(0);
          setAiPreview(null);
          setOpponentAim((prev) => ({ ...prev, power: 0 }));
          turnTimeoutDispatchedRef.current = null;
          setTurnDeadlineAt(
            docData.rules.turnDeadlineAt ?? action.turnDeadlineAt ?? Date.now() + TURN_DURATION_MS,
          );
          audioEngine.playNotification();
          flashTimeoutBanner(t(settingsRef.current.language, 'timeExpired'));
        } else if (action.type === 'chat') {
          const senderUid = String(action.senderUid || '');
          const bubble: ChatBubble = {
            senderUid,
            senderName: String(action.senderName || 'Player'),
            text: String(action.text || ''),
            emote: String(action.emote || ''),
            timestamp: Number(action.timestamp || Date.now()),
          };
          const myUid = profileRef.current.uid;
          if (senderUid !== myUid && !chatMutedRef.current) {
            setChatHistory((prev) => [...prev.slice(-24), bubble]);
            if (bubble.emote && !bubble.text) audioEngine.playReactionPop();
            else audioEngine.playChatChime();
            setOpponentBubble(bubble);
            if (oppBubbleTimerRef.current) window.clearTimeout(oppBubbleTimerRef.current);
            oppBubbleTimerRef.current = window.setTimeout(() => {
              setOpponentBubble((cur) => (cur?.timestamp === bubble.timestamp ? null : cur));
            }, 3600);
          }
        }
      }

      if (docData.status === 'completed') {
        if (!pendingRealtimeResolutionRef.current) {
          applyAuthoritativeMatchDoc(docData);
        }

        const myUid = profileRef.current.uid;
        if (docData.rematchStatus === 'pending' && docData.rematchRequesterUid && docData.rematchRequesterUid !== myUid) {
          setResultSummary((prev) =>
            prev && prev.rematchStatus !== 'incoming'
              ? { ...prev, rematchRequestedByOpponent: true, rematchStatus: 'incoming' }
              : prev,
          );
        } else if (docData.rematchStatus === 'declined') {
          setResultSummary((prev) =>
            prev ? { ...prev, rematchRequestedByYou: false, rematchStatus: 'declined' } : prev,
          );
        } else if (docData.rematchStatus === 'expired') {
          setResultSummary((prev) =>
            prev ? { ...prev, rematchRequestedByYou: false, rematchStatus: 'expired' } : prev,
          );
        } else if (docData.rematchStatus === 'accepted' && docData.rematchNextMatchId) {
          void loadSupabaseMatch(docData.rematchNextMatchId).then((loaded) => {
            if (!loaded) return;
            const placement = resolveViewerPlacementById({
              currentUserId: myUid,
              playerAId: loaded.playerA,
              playerA2Id: loaded.playerA2,
              playerBId: loaded.playerB,
              playerB2Id: loaded.playerB2,
              fallbackSlot: 'B',
              fallbackSeat: 1,
            });
            onOnlineMatchUpdateRef.current?.({
              matchId: loaded.matchId,
              roomId: onlineMatch.roomId,
              gameMode: 'private_room',
              matchFormat: loaded.matchFormat || '1v1',
              entryFee: loaded.entryFee || 0,
              yourSlot: placement.slot,
              yourSeatIndex: placement.seatIndex,
              reconnectToken: '',
              seq: loaded.seq,
              simulating: false,
              balls: loaded.balls,
              rules: loaded.rules,
              turnDeadlineAt: loaded.rules.turnDeadlineAt ?? Date.now() + TURN_DURATION_MS + 1800,
              realtimeSync: true,
              realtimeRoomCode: onlineMatch.realtimeRoomCode,
              playerA: loaded.playerAInfo,
              playerB: loaded.playerBInfo,
              ...(loaded.playerA2Info ? { playerA2: loaded.playerA2Info } : {}),
              ...(loaded.playerB2Info ? { playerB2: loaded.playerB2Info } : {}),
            });
          }).catch(() => {});
        }
      }
    });

    return () => unsub();
  }, [
    onlineMatch,
    isOnlineRanked,
    is2v2,
    yourSlot,
    yourSeatIndex,
    localFormat,
    activeVariant,
    syncPocketedSnapshot,
    applyAuthoritativeMatchDoc,
    adoptRefereeState,
    commitRefereeOutcomeImmediately,
    runRankedBotLoop,
  ]);

  // Poll Supabase directly while winnerId verification is pending (non-Ranked realtime matches)
  useEffect(() => {
    if (isOnlineRanked || !onlineMatch?.realtimeSync || resultSummary?.winnerVerificationStatus !== 'pending') {
      return undefined;
    }
    let cancelled = false;
    const pollWinner = async () => {
      const latestDoc = await fetchAuthoritativeMatchOutcome(onlineMatch.matchId).catch(() => null);
      if (cancelled || !latestDoc) return;
      if (latestDoc.status === 'completed' && latestDoc.winnerId) {
        applyAuthoritativeMatchDoc(latestDoc);
      }
    };
    void pollWinner();
    const timer = window.setInterval(() => {
      void pollWinner();
    }, 1100);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [onlineMatch, resultSummary?.winnerVerificationStatus, applyAuthoritativeMatchDoc]);

  // Compute seat metadata & bot ownership cleanly
  const pAInfo: OnlineParticipantMeta = onlineMatch
    ? onlineMatch.playerA
    : {
        uid: profile.uid,
        username: subMode === 'local_2p' || subMode === 'local_2v2_pass' ? 'Player 1' : profile.username,
        avatar: profile.avatar,
        customAvatarUrl: subMode === 'local_2p' || subMode === 'local_2v2_pass' ? '' : profile.customAvatarUrl,
        frame: profile.frame,
        level: profile.level,
        rating: profile.rating,
        rankPoints: profile.rankPoints ?? 0,
        equippedCue: profile.equippedCue,
        equippedTable: profile.equippedTable,
        equippedVenue: profile.equippedVenue || 'venue_billiard_cafe',
        equippedEffect: profile.equippedEffect,
        connected: true,
      };

  const pBInfo: OnlineParticipantMeta = onlineMatch
    ? onlineMatch.playerB
    : isQuickMatchAi && practiceConfig?.opponent
      ? practiceConfig.opponent
      : {
          uid: 'practice_p2',
          username:
            subMode === 'vs_ai'
              ? `${aiDifficulty === 'pro' ? 'Master' : aiDifficulty === 'semipro' ? 'Semi Pro' : 'Club'} Bot`
              : subMode === 'local_2v2_ai'
                ? 'Zenn Bot I'
                : subMode === 'local_2p' || subMode === 'local_2v2_pass'
                  ? 'Player 2'
                  : 'Practice Table',
          avatar: subMode === 'vs_ai' || subMode === 'local_2v2_ai' ? 'avatar_master' : 'avatar_royale',
          frame: subMode === 'vs_ai' || subMode === 'local_2v2_ai' ? 'frame_royal_gold' : 'frame_bronze',
          level: aiDifficulty === 'pro' ? 40 : 12,
          rating: aiDifficulty === 'pro' ? 2150 : aiDifficulty === 'semipro' ? 1550 : 1100,
          rankPoints:
            subMode === 'vs_ai' || subMode === 'local_2v2_ai'
              ? aiDifficulty === 'pro'
                ? 2400
                : aiDifficulty === 'semipro'
                  ? 600
                  : 100
              : undefined,
          equippedCue:
            subMode === 'vs_ai' || subMode === 'local_2v2_ai'
              ? aiDifficulty === 'pro'
                ? 'cue_legendary'
                : aiDifficulty === 'semipro'
                  ? 'cue_gold'
                  : 'cue_wooden'
              : profile.equippedCue,
          equippedTable: profile.equippedTable,
          equippedEffect: profile.equippedEffect,
          connected: true,
          isBot: subMode === 'vs_ai' || subMode === 'local_2v2_ai',
        };

  const pA2Info: OnlineParticipantMeta | undefined = is2v2
    ? onlineMatch
      ? onlineMatch.playerA2 || {
          uid: 'ai_partner',
          username: 'Club Ally Bot',
          avatar: 'avatar_royale',
          frame: 'frame_royal_gold',
          level: 28,
          rating: 1850,
          equippedCue: 'cue_gold',
          equippedTable: profile.equippedTable,
          equippedEffect: profile.equippedEffect,
          connected: true,
          isBot: true,
        }
      : {
          uid: subMode === 'local_2v2_ai' ? 'ai_partner' : 'local_p3',
          username: subMode === 'local_2v2_ai' ? 'Club Ally Bot' : 'Player 3',
          avatar: 'avatar_royale',
          frame: subMode === 'local_2v2_ai' ? 'frame_royal_gold' : 'frame_bronze',
          level: subMode === 'local_2v2_ai' ? 28 : profile.level,
          rating: subMode === 'local_2v2_ai' ? 1850 : profile.rating,
          equippedCue: subMode === 'local_2v2_ai' ? 'cue_gold' : profile.equippedCue,
          equippedTable: profile.equippedTable,
          equippedEffect: profile.equippedEffect,
          connected: true,
          isBot: subMode === 'local_2v2_ai',
        }
    : undefined;

  const pB2Info: OnlineParticipantMeta | undefined = is2v2
    ? onlineMatch
      ? onlineMatch.playerB2 || {
          uid: 'ai_opponent_2',
          username: 'Zenn AI II',
          avatar: 'avatar_shark',
          frame: 'frame_royal_gold',
          level: 36,
          rating: 2050,
          equippedCue: 'cue_legendary',
          equippedTable: profile.equippedTable,
          equippedEffect: profile.equippedEffect,
          connected: true,
          isBot: true,
        }
      : {
          uid: subMode === 'local_2v2_ai' ? 'ai_opponent_2' : 'local_p4',
          username: subMode === 'local_2v2_ai' ? 'Zenn AI II' : 'Player 4',
          avatar: 'avatar_shark',
          frame: subMode === 'local_2v2_ai' ? 'frame_royal_gold' : 'frame_bronze',
          level: subMode === 'local_2v2_ai' ? 36 : profile.level,
          rating: subMode === 'local_2v2_ai' ? 2050 : profile.rating,
          equippedCue: subMode === 'local_2v2_ai' ? 'cue_legendary' : profile.equippedCue,
          equippedTable: profile.equippedTable,
          equippedEffect: profile.equippedEffect,
          connected: true,
          isBot: subMode === 'local_2v2_ai',
        }
    : undefined;

  const activeSeatIndex = rules.activeSeatIndex ?? (rules.currentTurn === 'A' ? 0 : 1);
  const seatsMeta: Array<OnlineParticipantMeta | undefined> = [pAInfo, pBInfo, pA2Info, pB2Info];
  const activeShooterMeta = seatsMeta[activeSeatIndex] || (rules.currentTurn === 'A' ? pAInfo : pBInfo);
  const activeCueId = activeShooterMeta.equippedCue || profile.equippedCue;
  const activeTableId = profile.equippedTable || pAInfo.equippedTable;
  const activeEffectId = activeShooterMeta.equippedEffect || profile.equippedEffect;

  const isLocalBotTurn =
    !isOnline &&
    ((subMode === 'vs_ai' && rules.currentTurn === 'B') ||
      (subMode === 'local_2v2_ai' && activeSeatIndex !== 0));
  const isRealtimeHostBotTurn = Boolean(
    isOnline &&
      !isOnlineRanked &&
      onlineMatch?.realtimeSync &&
      yourSeatIndex === 0 &&
      is2v2 &&
      activeShooterMeta?.isBot,
  );
  const isOnlineBotMatch = Boolean(
    isOnline && onlineMatch && !isOnlineRanked && !onlineMatch.realtimeSync && onlineMatch.playerB?.isBot,
  );
  const isOnlineBotTurn = isOnlineBotMatch && rules.currentTurn === 'B';
  const isRankedBotTurn = Boolean(isOnlineRanked && onlineMatch?.playerB?.isBot && rules.currentTurn === 'B');

  const seatsInfoRef = useRef({
    pAInfo,
    pBInfo,
    pA2Info,
    pB2Info,
    activeSeatIndex,
    activeShooterIsBot: Boolean(activeShooterMeta?.isBot),
  });
  seatsInfoRef.current = {
    pAInfo,
    pBInfo,
    pA2Info,
    pB2Info,
    activeSeatIndex,
    activeShooterIsBot: Boolean(activeShooterMeta?.isBot),
  };

  const simulatingRef = useRef(simulating);
  simulatingRef.current = simulating;

  // Anti-freeze watchdog: if an online shot simulation ever stalls past 7.5s, recover cleanly
  useEffect(() => {
    if (!simulating || !isOnline || !onlineMatch?.matchId) return undefined;
    const watchdog = window.setTimeout(() => {
      if (!simulatingRef.current) return;
      if (isOnlineRanked && pendingRankedOutcomeRef.current) {
        commitRefereeOutcomeImmediately(pendingRankedOutcomeRef.current.res);
        return;
      }
      if (pendingRealtimeResolutionRef.current) {
        const pending = pendingRealtimeResolutionRef.current;
        pendingRealtimeResolutionRef.current = null;
        ballsRef.current = pending.docData.balls.map((b) => ({ ...b }));
        setRules({ ...pending.docData.rules });
        setTurnDeadlineAt(pending.turnDeadlineAt);
        syncPocketedSnapshot();
        setSimulating(false);
        if (pending.docData.status === 'completed') {
          applyAuthoritativeMatchDoc(pending.docData);
        }
        return;
      }
      for (const b of ballsRef.current) {
        b.vx = 0;
        b.vy = 0;
        b.pocketAnimProgress = b.pocketed ? 1 : 0;
      }
      setSimulating(false);
    }, 7500);
    return () => window.clearTimeout(watchdog);
  }, [
    simulating,
    isOnline,
    isOnlineRanked,
    onlineMatch?.matchId,
    commitRefereeOutcomeImmediately,
    syncPocketedSnapshot,
    applyAuthoritativeMatchDoc,
  ]);

  // Fixed-timestep Physics Simulation Loop when balls are moving
  useEffect(() => {
    if (!simulating) return;

    let rafId = 0;
    let lastTs = performance.now();
    let accumulator = 0;

    const tick = (now: number) => {
      const frameDt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      accumulator += frameDt;

      let stepped = false;
      while (accumulator >= PHYSICS_PARAMS.fixedDt) {
        const events = stepPhysicsFrame(ballsRef.current, localTelemetryRef.current, PHYSICS_PARAMS.fixedDt);
        accumulator -= PHYSICS_PARAMS.fixedDt;
        stepped = true;

        for (const ev of events) {
          pendingEventsRef.current.push(ev);
          if (ev.type === 'ball') audioEngine.playBallCollision(ev.intensity);
          else if (ev.type === 'cushion') audioEngine.playCushionHit(ev.intensity);
          else if (ev.type === 'pocket') {
            audioEngine.playPocketDrop();
            triggerHaptic(settingsRef.current.vibrationEnabled, 20);
          }
        }
      }

      if (stepped) {
        syncPocketedSnapshot();
      }

      const settledLocally = !areBallsMoving(ballsRef.current);
      const rankedDeadlineHit =
        isOnlineRanked &&
        pendingRankedOutcomeRef.current !== null &&
        Date.now() >= pendingRankedOutcomeRef.current.deadlineMs;
      const realtimeDeadlineHit =
        pendingRealtimeResolutionRef.current !== null &&
        Date.now() >= pendingRealtimeResolutionRef.current.deadlineMs;

      if (settledLocally || rankedDeadlineHit || realtimeDeadlineHit) {
        if (isOnlineRanked && pendingRankedOutcomeRef.current) {
          commitRefereeOutcomeImmediately(pendingRankedOutcomeRef.current.res);
          return;
        }
        if (pendingRealtimeResolutionRef.current) {
          const pending = pendingRealtimeResolutionRef.current;
          pendingRealtimeResolutionRef.current = null;
          ballsRef.current = pending.docData.balls.map((b) => ({ ...b }));
          setRules({ ...pending.docData.rules });
          setSimulating(false);
          setSpinX(0);
          setSpinY(0);
          setAiPreview(null);
          setOpponentAim((prev) => ({ ...prev, power: 0 }));
          turnTimeoutDispatchedRef.current = null;
          setTurnDeadlineAt(pending.turnDeadlineAt);
          syncPocketedSnapshot();
          if (pending.docData.status === 'completed') {
            applyAuthoritativeMatchDoc(pending.docData);
          }
          return;
        }
        const curRules = rulesRef.current;
        const sm = seatsInfoRef.current;
        if (!isOnline || isOnlineBotMatch) {
          // Practice / Solo / 2P / 2v2 / VS Bot / Online Bot rules resolution
          setSimulating(false);
          const nextRules = evaluateShotOutcome(curRules, localTelemetryRef.current, ballsRef.current);

          // In Solo Practice, keep active turn on player A unless game over
          if (subMode === 'solo' && nextRules.phase !== 'gameover') {
            nextRules.currentTurn = 'A';
            nextRules.activeSeatIndex = 0;
          }

          const cue = ballsRef.current.find((b) => b.id === 0);
          if (cue && cue.pocketed && nextRules.phase !== 'gameover') {
            const safe = findSafeCueBallSpot(ballsRef.current, nextRules.headstringOnly);
            cue.x = safe.x;
            cue.y = safe.y;
            cue.vx = 0;
            cue.vy = 0;
            cue.pocketed = false;
            cue.pocketAnimProgress = 0;
            cue.pocketedInPocketId = null;
          }

          setRules(nextRules);
          setSpinX(0);
          setSpinY(0);
          setAiPreview(null);
          turnTimeoutDispatchedRef.current = null;
          if (nextRules.phase !== 'gameover') {
            setTurnDeadlineAt(subMode === 'solo' ? null : Date.now() + TURN_DURATION_MS);
            setSecondsLeft(30);
          } else {
            setTurnDeadlineAt(null);
          }
          syncPocketedSnapshot();

          if (nextRules.phase === 'gameover' && nextRules.winner) {
            if (nextRules.winner === yourSlot) audioEngine.playVictory();
            else audioEngine.playDefeat();
            const startRef = isOnline ? realtimeMatchStartMsRef.current : practiceStartMsRef.current;
            const dur = Math.max(1, Math.round((Date.now() - startRef) / 1000));
            const wonMatch = nextRules.winner === yourSlot;
            const isPaidMode = Boolean(isOnline || isQuickMatchAi);
            const fee = isOnline ? onlineMatch?.entryFee || 0 : quickMatchFee;
            const modeForReward = onlineMatch?.gameMode || (isQuickMatchAi ? 'quick_match' : 'practice');
            const fallbackRew = isPaidMode
              ? computeMatchRewards(
                  wonMatch,
                  fee,
                  nextRules.shotCountA,
                  modeForReward,
                  Boolean(sm.pBInfo.isBot),
                  profileRef.current.rankPoints ?? 0,
                  localFormat,
                )
              : { coinsEarned: 0, baseCoinsEarned: 0, betPotWon: 0, xpEarned: 0 };
            const fallbackDelta = isPaidMode
              ? calculateEloDelta(profileRef.current.rating, sm.pBInfo.rating, wonMatch)
              : 0;

            const isRankedBot = onlineMatch?.gameMode === 'online_ranked';
            const resolvedWinnerId = nextRules.winner === 'A' ? sm.pAInfo.uid : sm.pBInfo.uid;
            const isPassPlayLocal = !isOnline && (subMode === 'local_2p' || subMode === 'local_2v2_pass');
            const supabaseActive = isSupabaseSessionActive();
            const waitBackendConfirm = isPaidMode && supabaseActive;

            setResultSummary({
              isPractice: !isPaidMode,
              isLocalPassPlay: isPassPlayLocal,
              isRanked: isRankedBot,
              settlementStatus: !isPaidMode
                ? 'offline'
                : waitBackendConfirm
                  ? 'settling'
                  : 'offline',
              rankedSettlementPaused: false,
              rankDelta: 0,
              rpBefore: profileRef.current.rankPoints ?? 0,
              newRankPoints: profileRef.current.rankPoints ?? 0,
              matchFormat: localFormat,
              winnerId: resolvedWinnerId,
              viewerUid: profileRef.current.uid,
              winnerVerificationStatus: 'verified',
              winnerSlot: nextRules.winner,
              yourSlot,
              winReason: nextRules.winReason || `${activeVariant === '9ball' ? '9 Ball' : '8 Ball'} completed!`,
              durationSec: dur,
              playerA: {
                uid: sm.pAInfo.uid,
                username: sm.pAInfo.username,
                avatar: sm.pAInfo.avatar,
                customAvatarUrl: sm.pAInfo.customAvatarUrl,
                frame: sm.pAInfo.frame,
                shots: nextRules.shotCountA,
                potted: nextRules.pottedCountA,
              },
              playerB: {
                uid: sm.pBInfo.uid,
                username: sm.pBInfo.username,
                avatar: sm.pBInfo.avatar,
                customAvatarUrl: sm.pBInfo.customAvatarUrl,
                frame: sm.pBInfo.frame,
                shots: nextRules.shotCountB,
                potted: nextRules.pottedCountB,
              },
              ...(is2v2 && sm.pA2Info ? { playerA2: sm.pA2Info } : {}),
              ...(is2v2 && sm.pB2Info ? { playerB2: sm.pB2Info } : {}),
              xpEarned: 0,
              coinsEarned: waitBackendConfirm || isRankedBot ? 0 : fallbackRew.coinsEarned,
              baseCoinsEarned: waitBackendConfirm || isRankedBot ? 0 : fallbackRew.baseCoinsEarned,
              betCoinsWon: waitBackendConfirm || isRankedBot ? 0 : fallbackRew.betPotWon,
              ratingDelta: waitBackendConfirm || isRankedBot ? 0 : fallbackDelta,
              rematchRequestedByOpponent: false,
              rematchRequestedByYou: false,
            });

            if (
              isOnlineBotMatch &&
              onlineMatch &&
              !realtimeSettledRef.current &&
              !settledMatchIdsRef.current.has(onlineMatch.matchId)
            ) {
              realtimeSettledRef.current = true;
              settledMatchIdsRef.current.add(onlineMatch.matchId);
              if (supabaseActive) {
                const attemptBotOnlineSettle = async (): Promise<void> => {
                  try {
                    const settled = await settleOnlineMatchViaSupabase({
                      matchId: onlineMatch.matchId,
                      winnerSlot: nextRules.winner!,
                      winReason: nextRules.winReason || 'Match Complete',
                      shots: nextRules.shotCountA,
                      duration: dur,
                      isBot: true,
                    });
                    if (settled.ok) {
                      const latest = profileRef.current;
                      const authoritativeWon =
                        typeof settled.won === 'boolean' ? settled.won : wonMatch;
                      const beforePts =
                        typeof settled.rpBefore === 'number'
                          ? settled.rpBefore
                          : latest.rankPoints ?? 0;
                      const nextRankPts =
                        typeof settled.rankPoints === 'number'
                          ? settled.rankPoints
                          : latest.rankPoints ?? 0;
                      const rpDelta =
                        typeof settled.rankPointsDelta === 'number'
                          ? settled.rankPointsDelta
                          : nextRankPts - beforePts;
                      const nextCoins =
                        typeof settled.coins === 'number' ? settled.coins : latest.coins;
                      const verifiedXpEarned =
                        isRankedBot && settled.serverVerified !== false
                          ? settled.xpEarned ??
                            computeMatchRewards(
                              authoritativeWon,
                              onlineMatch.entryFee,
                              nextRules.shotCountA,
                              'online_ranked',
                              true,
                              beforePts,
                              localFormat,
                              false,
                              true,
                            ).xpEarned
                          : 0;
                      const prevLifetimeXp = resolveLifetimeXpFromProfile(latest);
                      const xpProg = applyRankedXpProgress(prevLifetimeXp, verifiedXpEarned);
                      const resolvedLifetimeXp =
                        typeof settled.lifetimeXp === 'number'
                          ? Math.max(prevLifetimeXp, settled.lifetimeXp)
                          : xpProg.nextLifetimeXp;
                      const resolvedLevel = Math.min(
                        MAX_ACCOUNT_LEVEL,
                        typeof settled.level === 'number'
                          ? settled.level
                          : getLevelFromLifetimeXp(resolvedLifetimeXp),
                      );
                      const milestoneProfile = applyLevelMilestonesToProfile(
                        {
                          ...latest,
                          level: resolvedLevel,
                          xp: resolvedLifetimeXp,
                          lifetimeXp: resolvedLifetimeXp,
                          ...(settled.ownedItems ? { ownedItems: settled.ownedItems } : {}),
                          ...(settled.ownedBackgrounds
                            ? { ownedBackgrounds: settled.ownedBackgrounds }
                            : {}),
                          ...(settled.claimedLevelMilestones
                            ? { claimedLevelMilestones: settled.claimedLevelMilestones }
                            : {}),
                        },
                        resolvedLevel,
                      ).profile;
                      const shouldIncrementStats = !settled.alreadySettled;
                      onProfileUpdateRef.current({
                        ...milestoneProfile,
                        coins: nextCoins,
                        rankPoints: nextRankPts,
                        highestRankPoints: Math.max(latest.highestRankPoints ?? 0, nextRankPts),
                        ...(shouldIncrementStats
                          ? {
                              wins: latest.wins + (authoritativeWon ? 1 : 0),
                              losses: latest.losses + (authoritativeWon ? 0 : 1),
                              matches: latest.matches + 1,
                              rating: isRankedBot
                                ? latest.rating
                                : Math.max(100, latest.rating + fallbackDelta),
                              stats: applyCompletedMatchToStats(latest.stats, {
                                variant: activeVariant,
                                isRanked: onlineMatch.gameMode === 'online_ranked',
                                isBotOpponent: true,
                                won: authoritativeWon,
                              }),
                            }
                          : {}),
                        updatedAt: new Date().toISOString(),
                      });
                      const rpReason = isRankedBot
                        ? formatRankedRpReason({
                            won: authoritativeWon,
                            rpDelta,
                            playerRankBefore: beforePts,
                            opponentRankPoints: sm.pBInfo.rankPoints,
                            isBotOpponent: true,
                            serverVerified: true,
                            language: settingsRef.current.language,
                          })
                        : undefined;
                      setResultSummary((prev) =>
                        prev
                          ? {
                              ...prev,
                              settlementStatus: 'settled',
                              settlementError: undefined,
                              retryingSettlement: false,
                              rankedSettlementPaused: false,
                              rpBefore: beforePts,
                              rankDelta: rpDelta,
                              newRankPoints: nextRankPts,
                              rpReason,
                              xpEarned: verifiedXpEarned,
                              baseCoinsEarned:
                                typeof settled.baseCoinsDelta === 'number'
                                  ? settled.baseCoinsDelta
                                  : fallbackRew.baseCoinsEarned,
                              betCoinsWon:
                                typeof settled.betPotWon === 'number'
                                  ? settled.betPotWon
                                  : fallbackRew.betPotWon,
                              coinsEarned:
                                typeof settled.coinsDelta === 'number' && settled.coinsDelta >= 0
                                  ? settled.coinsDelta
                                  : fallbackRew.coinsEarned,
                              ratingDelta: isRankedBot ? 0 : fallbackDelta,
                            }
                          : prev,
                      );
                    } else {
                      const errMsg =
                        settled.error ||
                        (settingsRef.current.language === 'id'
                          ? 'Gagal mengonfirmasi hasil ke server.'
                          : 'Failed to confirm settlement with server.');
                      setResultSummary((prev) =>
                        prev
                          ? {
                              ...prev,
                              settlementStatus: 'failed',
                              settlementError: errMsg,
                              retryingSettlement: false,
                              ...(isRankedBot
                                ? {
                                    rankedSettlementPaused: true,
                                    rankedSettlementNote: errMsg,
                                    rankDelta: 0,
                                  }
                                : {}),
                              coinsEarned: 0,
                              baseCoinsEarned: 0,
                              betCoinsWon: 0,
                              xpEarned: 0,
                              ratingDelta: 0,
                            }
                          : prev,
                      );
                    }
                  } catch (err) {
                    const errMsg =
                      err instanceof Error ? err.message : 'Network error during match settlement.';
                    setResultSummary((prev) =>
                      prev
                        ? {
                            ...prev,
                            settlementStatus: 'failed',
                            settlementError: errMsg,
                            retryingSettlement: false,
                            ...(isRankedBot ? { rankedSettlementPaused: true, rankDelta: 0 } : {}),
                            coinsEarned: 0,
                            xpEarned: 0,
                          }
                        : prev,
                    );
                  }
                };
                activeSettlementRetryRef.current = async () => {
                  setResultSummary((prev) =>
                    prev
                      ? {
                          ...prev,
                          settlementStatus: 'settling',
                          retryingSettlement: true,
                          settlementError: undefined,
                        }
                      : prev,
                  );
                  await attemptBotOnlineSettle();
                };
                void attemptBotOnlineSettle();
              } else if (onlineMatch.gameMode === 'quick_match' && onSettleQuickMatchRef.current) {
                void onSettleQuickMatchRef
                  .current({
                    won: wonMatch,
                    entryFee: onlineMatch.entryFee,
                    opponent: sm.pBInfo,
                    shots: nextRules.shotCountA,
                    durationSec: dur,
                    sessionId: onlineMatch.matchId,
                  })
                  .then((settled) => {
                    setResultSummary((prev) =>
                      prev
                        ? {
                            ...prev,
                            settlementStatus: 'offline',
                            xpEarned: settled.xpEarned,
                            baseCoinsEarned: settled.baseCoinsEarned ?? prev.baseCoinsEarned,
                            betCoinsWon: settled.betCoinsWon ?? prev.betCoinsWon,
                            coinsEarned: settled.coinsEarned,
                            ratingDelta: settled.ratingDelta,
                          }
                        : prev,
                    );
                  })
                  .catch(() => {});
              }
            } else if (isQuickMatchAi && !quickMatchSettledRef.current && onSettleQuickMatchRef.current) {
              quickMatchSettledRef.current = true;
              const attemptQuickAiSettle = async () => {
                try {
                  const settled = await onSettleQuickMatchRef.current!({
                    won: wonMatch,
                    entryFee: quickMatchFee,
                    opponent: sm.pBInfo,
                    shots: nextRules.shotCountA,
                    durationSec: dur,
                    sessionId: practiceConfig?.sessionId,
                  });
                  if (settled.ok === false) {
                    setResultSummary((prev) =>
                      prev
                        ? {
                            ...prev,
                            settlementStatus: 'failed',
                            settlementError:
                              settled.error ||
                              (settingsRef.current.language === 'id'
                                ? 'Gagal mengonfirmasi hasil Quick Match.'
                                : 'Failed to confirm Quick Match settlement.'),
                            retryingSettlement: false,
                            coinsEarned: 0,
                            baseCoinsEarned: 0,
                            betCoinsWon: 0,
                            xpEarned: 0,
                          }
                        : prev,
                    );
                    return;
                  }
                  setResultSummary((prev) =>
                    prev
                      ? {
                          ...prev,
                          settlementStatus: supabaseActive ? 'settled' : 'offline',
                          settlementError: undefined,
                          retryingSettlement: false,
                          xpEarned: settled.xpEarned,
                          baseCoinsEarned: settled.baseCoinsEarned ?? fallbackRew.baseCoinsEarned,
                          betCoinsWon: settled.betCoinsWon ?? fallbackRew.betPotWon,
                          coinsEarned: settled.coinsEarned,
                          ratingDelta: settled.ratingDelta,
                        }
                      : prev,
                  );
                } catch (err) {
                  setResultSummary((prev) =>
                    prev
                      ? {
                          ...prev,
                          settlementStatus: supabaseActive ? 'failed' : 'offline',
                          settlementError:
                            err instanceof Error ? err.message : 'Quick Match settlement error.',
                          retryingSettlement: false,
                        }
                      : prev,
                  );
                }
              };
              activeSettlementRetryRef.current = async () => {
                setResultSummary((prev) =>
                  prev
                    ? {
                        ...prev,
                        settlementStatus: supabaseActive ? 'settling' : 'offline',
                        retryingSettlement: true,
                        settlementError: undefined,
                      }
                    : prev,
                );
                await attemptQuickAiSettle();
              };
              void attemptQuickAiSettle();
            }
          }
          return;
        }
        if (isOnline && onlineMatch?.realtimeSync) {
          setSimulating(false);
          const shouldPublishResolution = is2v2
            ? sm.activeSeatIndex === yourSeatIndex || (yourSeatIndex === 0 && sm.activeShooterIsBot)
            : curRules.currentTurn === yourSlot;

          if (shouldPublishResolution) {
            const nextRules = evaluateShotOutcome(curRules, localTelemetryRef.current, ballsRef.current);
            const cue = ballsRef.current.find((b) => b.id === 0);
            if (cue && cue.pocketed && nextRules.phase !== 'gameover') {
              const safe = findSafeCueBallSpot(ballsRef.current, nextRules.headstringOnly);
              cue.x = safe.x;
              cue.y = safe.y;
              cue.vx = 0;
              cue.vy = 0;
              cue.pocketed = false;
              cue.pocketAnimProgress = 0;
              cue.pocketedInPocketId = null;
            }
            const nextDeadline = Date.now() + TURN_DURATION_MS;
            const rulesWithTimer: MatchRulesState = {
              ...nextRules,
              turnDeadlineAt: nextRules.phase === 'gameover' ? null : nextDeadline,
            };
            const nextBalls = ballsRef.current.map((b) => ({ ...b }));
            setRules(rulesWithTimer);
            setSpinX(0);
            setSpinY(0);
            setAiPreview(null);
            turnTimeoutDispatchedRef.current = null;
            setTurnDeadlineAt(nextRules.phase === 'gameover' ? null : nextDeadline);
            syncPocketedSnapshot();

            const nextSeq = realtimeSeqRef.current + 1;
            realtimeSeqRef.current = nextSeq;
            localPublishedSeqsRef.current.add(nextSeq);
            const isOver = rulesWithTimer.phase === 'gameover' && Boolean(rulesWithTimer.winner);
            const winnerId =
              isOver && rulesWithTimer.winner
                ? rulesWithTimer.winner === 'A'
                  ? onlineMatch.playerA.uid
                  : onlineMatch.playerB.uid
                : '';

            enqueueRealtimeWrite(async () => {
              const res = await pushSupabaseMatchAction(onlineMatch.matchId, {
                currentTurn: rulesWithTimer.currentTurn,
                seq: nextSeq,
                balls: nextBalls,
                rules: rulesWithTimer,
                ...(isOver
                  ? {
                      status: 'completed',
                      winnerId,
                      winReason: rulesWithTimer.winReason || 'Match Complete',
                      endedAt: new Date().toISOString(),
                    }
                  : {}),
                lastAction: {
                  type: 'turn_resolved',
                  actorSlot: curRules.currentTurn,
                  seq: nextSeq,
                  ...(rulesWithTimer.phase === 'gameover' ? {} : { turnDeadlineAt: nextDeadline }),
                  timestamp: Date.now(),
                },
              }).catch(() => ({ ok: false, dbPersisted: false, matchDoc: undefined }));

              if (isOver) {
                if (res.matchDoc && res.matchDoc.status === 'completed') {
                  applyAuthoritativeMatchDoc(res.matchDoc);
                } else {
                  const polled = await fetchAuthoritativeMatchOutcome(onlineMatch.matchId).catch(() => null);
                  if (polled && polled.status === 'completed') {
                    applyAuthoritativeMatchDoc(polled);
                  }
                }
              }
            });
          }
          return;
        }
        // In server-authoritative WS online mode, keep rendering final settle until server emits match:turn_resolved
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    simulating,
    isOnline,
    isOnlineBotMatch,
    isQuickMatchAi,
    quickMatchFee,
    onlineMatch,
    yourSlot,
    yourSeatIndex,
    is2v2,
    subMode,
    localFormat,
    activeVariant,
    syncPocketedSnapshot,
    applyAuthoritativeMatchDoc,
  ]);

  // Universal Match Completion Failsafe:
  // - Online Ranked is resolved exclusively via `ranked-referee` v2 state/responses.
  // - Online realtime matches NEVER guess a winner from local rules; they show MATCH COMPLETED (pending)
  //   until Supabase winner_id is verified & synced across both devices.
  // - Offline / bot matches resolve immediately against explicit player vs bot IDs.
  useEffect(() => {
    if (rules.phase !== 'gameover' || resultSummary) return undefined;

    if (isOnlineRanked && onlineMatch?.matchId) {
      const tmr = window.setTimeout(() => {
        void invokeRankedReferee('state', { matchId: onlineMatch.matchId }).then((res) => {
          if (res.ok) adoptRefereeState(res);
        });
      }, 450);
      return () => window.clearTimeout(tmr);
    }

    if (isOnline && onlineMatch?.realtimeSync) {
      const tmr = window.setTimeout(() => {
        void (async () => {
          const cachedDoc = realtimeMatchDocRef.current;
          if (cachedDoc && cachedDoc.status === 'completed' && cachedDoc.winnerId) {
            applyAuthoritativeMatchDoc(cachedDoc);
            return;
          }
          const fetched = await fetchAuthoritativeMatchOutcome(onlineMatch.matchId).catch(() => null);
          if (fetched && fetched.status === 'completed') {
            applyAuthoritativeMatchDoc(fetched);
            return;
          }
          const sm = seatsInfoRef.current;
          const dur = Math.max(1, Math.round((Date.now() - realtimeMatchStartMsRef.current) / 1000));
          setResultSummary((prev) =>
            prev || {
              isPractice: false,
              isRanked: onlineMatch.gameMode === 'online_ranked',
              rankedSettlementPaused: false,
              rankDelta: 0,
              newRankPoints: profileRef.current.rankPoints ?? 0,
              matchFormat: localFormat,
              winnerId: null,
              viewerUid: profileRef.current.uid,
              winnerVerificationStatus: 'pending',
              winnerSlot: null,
              yourSlot,
              winReason: rules.winReason || 'Match Complete',
              durationSec: dur,
              playerA: {
                uid: sm.pAInfo.uid,
                username: sm.pAInfo.username,
                avatar: sm.pAInfo.avatar,
                customAvatarUrl: sm.pAInfo.customAvatarUrl,
                frame: sm.pAInfo.frame,
                shots: rules.shotCountA,
                potted: rules.pottedCountA,
              },
              playerB: {
                uid: sm.pBInfo.uid,
                username: sm.pBInfo.username,
                avatar: sm.pBInfo.avatar,
                customAvatarUrl: sm.pBInfo.customAvatarUrl,
                frame: sm.pBInfo.frame,
                shots: rules.shotCountB,
                potted: rules.pottedCountB,
              },
              ...(is2v2 && sm.pA2Info ? { playerA2: sm.pA2Info } : {}),
              ...(is2v2 && sm.pB2Info ? { playerB2: sm.pB2Info } : {}),
              xpEarned: 0,
              coinsEarned: 0,
              ratingDelta: 0,
              rematchRequestedByOpponent: false,
              rematchRequestedByYou: false,
              rematchStatus: 'idle',
            },
          );
        })();
      }, 850);
      return () => window.clearTimeout(tmr);
    }

    const buildFallbackSummary = (): MatchResultSummary => {
      const sm = seatsInfoRef.current;
      const winSlot: PlayerSlot = rules.winner || 'A';
      const won = winSlot === yourSlot;
      const startRef = isOnline ? realtimeMatchStartMsRef.current : practiceStartMsRef.current;
      const dur = Math.max(1, Math.round((Date.now() - startRef) / 1000));
      const myShots = yourSlot === 'A' ? rules.shotCountA : rules.shotCountB;
      const isPaidMode = Boolean(isOnline || isQuickMatchAi);
      const fee = isOnline ? onlineMatch?.entryFee || 0 : quickMatchFee;
      const modeForReward = onlineMatch?.gameMode || (isQuickMatchAi ? 'quick_match' : 'practice');
      const oppIsBot = yourSlot === 'A' ? Boolean(sm.pBInfo.isBot) : Boolean(sm.pAInfo.isBot);
      const rew = isPaidMode
        ? computeMatchRewards(
            won,
            fee,
            myShots,
            modeForReward,
            oppIsBot,
            profileRef.current.rankPoints ?? 0,
            localFormat,
          )
        : { coinsEarned: 0, baseCoinsEarned: 0, betPotWon: 0, xpEarned: 0 };
      const oppRating = yourSlot === 'A' ? sm.pBInfo.rating : sm.pAInfo.rating;
      const delta = isPaidMode ? calculateEloDelta(profileRef.current.rating, oppRating, won) : 0;
      const resolvedWinnerId = winSlot === 'A' ? sm.pAInfo.uid : sm.pBInfo.uid;

      return {
        isPractice: !isPaidMode,
        isLocalPassPlay: !isOnline && (subMode === 'local_2p' || subMode === 'local_2v2_pass'),
        isRanked: onlineMatch?.gameMode === 'online_ranked',
        matchFormat: localFormat,
        winnerId: resolvedWinnerId,
        viewerUid: profileRef.current.uid,
        winnerVerificationStatus: 'verified',
        winnerSlot: winSlot,
        yourSlot,
        winReason: rules.winReason || `${activeVariant === '9ball' ? '9 Ball' : '8 Ball'} completed!`,
        durationSec: dur,
        playerA: {
          uid: sm.pAInfo.uid,
          username: sm.pAInfo.username,
          avatar: sm.pAInfo.avatar,
          customAvatarUrl: sm.pAInfo.customAvatarUrl,
          frame: sm.pAInfo.frame,
          shots: rules.shotCountA,
          potted: rules.pottedCountA,
        },
        playerB: {
          uid: sm.pBInfo.uid,
          username: sm.pBInfo.username,
          avatar: sm.pBInfo.avatar,
          customAvatarUrl: sm.pBInfo.customAvatarUrl,
          frame: sm.pBInfo.frame,
          shots: rules.shotCountB,
          potted: rules.pottedCountB,
        },
        ...(is2v2 && sm.pA2Info ? { playerA2: sm.pA2Info } : {}),
        ...(is2v2 && sm.pB2Info ? { playerB2: sm.pB2Info } : {}),
        xpEarned: 0,
        coinsEarned: rew.coinsEarned,
        baseCoinsEarned: rew.baseCoinsEarned,
        betCoinsWon: rew.betPotWon,
        ratingDelta: delta,
        rematchRequestedByOpponent: false,
        rematchRequestedByYou: false,
      };
    };

    const tmr = window.setTimeout(() => {
      setResultSummary((prev) => {
        if (prev) return prev;
        const summary = buildFallbackSummary();
        if (summary.winnerSlot === summary.yourSlot) audioEngine.playVictory();
        else audioEngine.playDefeat();
        return summary;
      });
    }, 60);
    return () => window.clearTimeout(tmr);
  }, [
    rules.phase,
    rules.winner,
    rules.winReason,
    rules.shotCountA,
    rules.shotCountB,
    rules.pottedCountA,
    rules.pottedCountB,
    resultSummary,
    isOnline,
    isOnlineRanked,
    isQuickMatchAi,
    quickMatchFee,
    onlineMatch,
    yourSlot,
    localFormat,
    activeVariant,
    is2v2,
    subMode,
    applyAuthoritativeMatchDoc,
    adoptRefereeState,
  ]);

  // Synchronized 30-second Turn Clock & Auto Turn Timeout
  useEffect(() => {
    const timerActive =
      subMode !== 'solo' &&
      rules.phase !== 'gameover' &&
      !simulating &&
      !showVsBanner &&
      !resultSummary &&
      turnDeadlineAt !== null;

    if (!timerActive) return undefined;

    const tickTimer = () => {
      const syncedNow = Date.now() + serverClockOffsetRef.current;
      const remMs = turnDeadlineAt - syncedNow;
      const sec = Math.max(0, Math.ceil(remMs / 1000));
      setSecondsLeft(sec);

      if (remMs > 0) return;

      const curRules = rulesRef.current;
      if (curRules.phase === 'gameover') return;
      if (turnTimeoutDispatchedRef.current === curRules.turnNumber) return;

      if (!isOnline || isOnlineBotMatch) {
        turnTimeoutDispatchedRef.current = curRules.turnNumber;
        const nextRules = evaluateTurnTimeout(curRules);
        const nextDeadline = Date.now() + TURN_DURATION_MS;
        setRules(nextRules);
        setPower(0);
        setSpinX(0);
        setSpinY(0);
        setAiPreview(null);
        setTurnDeadlineAt(nextDeadline);
        setSecondsLeft(30);
        audioEngine.playNotification();
        flashTimeoutBanner(t(settingsRef.current.language, 'timeExpired'));
        return;
      }

      if (isOnlineRanked && onlineMatch?.matchId) {
        if (rankedActionInFlightRef.current) return;
        turnTimeoutDispatchedRef.current = curRules.turnNumber;
        rankedActionInFlightRef.current = true;
        setRankedSyncing(true);
        void invokeRankedReferee('timeout', {
          matchId: onlineMatch.matchId,
          expectedSeq: realtimeSeqRef.current,
          actionId: createRefereeActionId(),
        })
          .then(async (res) => {
            if (res.ok) {
              audioEngine.playNotification();
              flashTimeoutBanner(t(settingsRef.current.language, 'timeExpired'));
              adoptRefereeState(res);
              if (res.botNext && res.status !== 'completed') {
                void runRankedBotLoop(onlineMatch.matchId);
              }
              return;
            }
            if (isSequenceConflictCode(res.code, res.error)) {
              const resync = await invokeRankedReferee('state', { matchId: onlineMatch.matchId });
              if (resync.ok) {
                adoptRefereeState(resync);
                if (resync.botNext && resync.status !== 'completed') {
                  void runRankedBotLoop(onlineMatch.matchId);
                }
              }
              return;
            }
            setRankedError(
              formatRankedRefereeErrorMessage(res.code, res.error, settingsRef.current.language),
            );
          })
          .finally(() => {
            rankedActionInFlightRef.current = false;
            setRankedSyncing(false);
          });
        return;
      }

      if (onlineMatch?.realtimeSync) {
        const sm = seatsInfoRef.current;
        const isActiveOwner = is2v2
          ? sm.activeSeatIndex === yourSeatIndex || (yourSeatIndex === 0 && sm.activeShooterIsBot)
          : curRules.currentTurn === yourSlot;
        const hostFallbackReady = yourSeatIndex === 0 && remMs <= -1200;
        if (!isActiveOwner && !hostFallbackReady) return;

        turnTimeoutDispatchedRef.current = curRules.turnNumber;
        const nextDeadline = Date.now() + TURN_DURATION_MS;
        const nextRules: MatchRulesState = {
          ...evaluateTurnTimeout(curRules),
          turnDeadlineAt: nextDeadline,
        };
        setRules(nextRules);
        setPower(0);
        setSpinX(0);
        setSpinY(0);
        setAiPreview(null);
        setTurnDeadlineAt(nextDeadline);
        setSecondsLeft(30);
        audioEngine.playNotification();
        flashTimeoutBanner(t(settingsRef.current.language, 'timeExpired'));

        const nextSeq = realtimeSeqRef.current + 1;
        realtimeSeqRef.current = nextSeq;
        localPublishedSeqsRef.current.add(nextSeq);
        enqueueRealtimeWrite(() =>
          pushSupabaseMatchAction(onlineMatch.matchId, {
            currentTurn: nextRules.currentTurn,
            seq: nextSeq,
            rules: nextRules,
            lastAction: {
              type: 'turn_timeout',
              actorSlot: curRules.currentTurn,
              seq: nextSeq,
              turnDeadlineAt: nextDeadline,
              timestamp: Date.now(),
            },
          }).catch(() => {}),
        );
      }
    };

    tickTimer();
    const id = window.setInterval(tickTimer, 200);
    return () => window.clearInterval(id);
  }, [
    subMode,
    rules.phase,
    rules.turnNumber,
    simulating,
    showVsBanner,
    resultSummary,
    turnDeadlineAt,
    isOnline,
    isOnlineRanked,
    isOnlineBotMatch,
    onlineMatch,
    is2v2,
    yourSeatIndex,
    yourSlot,
    adoptRefereeState,
    runRankedBotLoop,
  ]);

  // Calibrated Bot Turn Loop (Comfortable natural pace + visible aim preview)
  useEffect(() => {
    if (
      (!isLocalBotTurn && !isRealtimeHostBotTurn && !isOnlineBotTurn) ||
      simulating ||
      showVsBanner ||
      rules.phase === 'gameover'
    ) {
      return undefined;
    }

    let cancelled = false;
    let rafId = 0;
    let shootHoldTimer = 0;
    const effectiveAiDifficulty =
      isOnline && onlineMatch?.playerB?.rating
        ? onlineMatch.playerB.rating >= 1850
          ? 'pro'
          : onlineMatch.playerB.rating >= 1400
            ? 'semipro'
            : 'club'
        : subMode === 'local_2v2_ai' || isOnline
          ? 'pro'
          : aiDifficulty;
    const aiCueId =
      activeCueId ||
      (effectiveAiDifficulty === 'pro'
        ? 'cue_legendary'
        : effectiveAiDifficulty === 'semipro'
          ? 'cue_gold'
          : 'cue_wooden');

    setAiPreview({
      showGuide: false,
      targetBallId: null,
      reasonEn: t('en', 'aiReadingTable'),
      reasonId: t('id', 'aiReadingTable'),
    });

    const thinkTimer = window.setTimeout(() => {
      if (cancelled) return;
      const curRules = rulesRef.current;

      if (curRules.ballInHand) {
        const spot = chooseAiCueBallPlacement(ballsRef.current, curRules, effectiveAiDifficulty);
        const cue = ballsRef.current.find((b) => b.id === 0);
        if (cue) {
          cue.x = spot.x;
          cue.y = spot.y;
          cue.pocketed = false;
          cue.pocketAnimProgress = 0;
        }
      }

      const plan = computeAiShotPlan(ballsRef.current, curRules, effectiveAiDifficulty);
      const aiShot = plan.shot;
      setAiPreview({
        showGuide: true,
        targetBallId: plan.targetBallId,
        reasonEn: plan.reasonEn,
        reasonId: plan.reasonId,
      });

      if (isRealtimeHostBotTurn && onlineMatch) {
        void pushSupabaseAimState(onlineMatch.matchId, {
          actorSlot: curRules.currentTurn,
          angle: aiShot.angle,
          spinX: aiShot.spinX,
          spinY: aiShot.spinY,
          power: aiShot.power,
          targetBallId: plan.targetBallId ?? undefined,
          aiReasonEn: plan.reasonEn,
          aiReasonId: plan.reasonId,
          timestamp: Date.now(),
        }).catch(() => {});
      }

      const startAngle = aimAngleRef.current;
      let angleDelta = aiShot.angle - startAngle;
      while (angleDelta > Math.PI) angleDelta -= Math.PI * 2;
      while (angleDelta < -Math.PI) angleDelta += Math.PI * 2;

      const animStart = performance.now();
      const animDuration = 780;

      const stepAiAim = (now: number) => {
        if (cancelled) return;
        const p = Math.min(1, (now - animStart) / animDuration);
        const eased = 1 - Math.pow(1 - p, 3);
        updateAimAngleLocal(startAngle + angleDelta * eased);
        setPower(p < 0.78 ? (p / 0.78) * aiShot.power : aiShot.power);
        setSpinX(aiShot.spinX);
        setSpinY(aiShot.spinY);

        if (p < 1) {
          rafId = requestAnimationFrame(stepAiAim);
        } else {
          // Comfortable 650ms hold so players see the ghost ball & read why before AI shoots
          shootHoldTimer = window.setTimeout(() => {
            if (cancelled) return;
            const latestRules = rulesRef.current;
            if (latestRules.phase === 'gameover') return;
            const cue = ballsRef.current.find((b) => b.id === 0);
            if (cue) {
              pendingEventsRef.current.push({ type: 'cue', intensity: aiShot.power, x: cue.x, y: cue.y });
            }
            strikeFlashRef.current = 1;
            audioEngine.playCueHit(aiShot.power);

            if (isRealtimeHostBotTurn && onlineMatch) {
              const nextSeq = realtimeSeqRef.current + 1;
              realtimeSeqRef.current = nextSeq;
              localPublishedSeqsRef.current.add(nextSeq);
              const botShotWithCue: ShotInput = {
                ...aiShot,
                cueId: aiCueId,
                ...(latestRules.ballInHand && cue ? { cueBallPos: { x: cue.x, y: cue.y } } : {}),
              };
              enqueueRealtimeWrite(() =>
                pushSupabaseMatchAction(onlineMatch.matchId, {
                  seq: nextSeq,
                  lastAction: buildShotAction(latestRules.currentTurn, nextSeq, botShotWithCue),
                }).catch(() => {}),
              );
            }

            applyCueShot(ballsRef.current, aiShot, latestRules.headstringOnly, getCueStats(aiCueId), isOnlineRanked);
            localTelemetryRef.current = {
              firstContactBallId: null,
              pocketedBallIds: [],
              railContactAfterFirstHit: false,
              cushionHitCount: 0,
            };
            setAiPreview((prev) => (prev ? { ...prev, showGuide: false } : null));
            setPower(0);
            setSimulating(true);
          }, 650);
        }
      };

      rafId = requestAnimationFrame(stepAiAim);
    }, 1050);

    return () => {
      cancelled = true;
      window.clearTimeout(thinkTimer);
      if (shootHoldTimer) window.clearTimeout(shootHoldTimer);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [
    isLocalBotTurn,
    isRealtimeHostBotTurn,
    isOnlineBotTurn,
    rules.turnNumber,
    rules.currentTurn,
    activeSeatIndex,
    rules.phase,
    rules.isBreakShot,
    rules.ballInHand,
    subMode,
    aiDifficulty,
    activeCueId,
    isOnline,
    onlineMatch,
    simulating,
    showVsBanner,
    updateAimAngleLocal,
  ]);

  const isBotTurn = isLocalBotTurn || isRealtimeHostBotTurn || isOnlineBotTurn || isRankedBotTurn;
  const isMyActiveTurn =
    !isBotTurn &&
    rules.phase !== 'gameover' &&
    (!isOnline || (is2v2 ? activeSeatIndex === yourSeatIndex : rules.currentTurn === yourSlot));
  const canShoot =
    !simulating &&
    !rankedSyncing &&
    !showVsBanner &&
    isMyActiveTurn;

  const emitRealtimeAim = useCallback(
    (
      overrides: {
        angle?: number;
        power?: number;
        spinX?: number;
        spinY?: number;
        aimingStatus?: 'aiming' | 'placing' | 'pulling' | 'idle';
        cueBallPos?: { x: number; y: number };
        force?: boolean;
      } = {},
    ) => {
      if (!isOnline || !onlineMatch?.matchId || !canShoot) return;
      if (!onlineMatch.realtimeSync && !isOnlineRanked) return;
      const now = Date.now();
      if (!overrides.force && now - realtimeLastAimAtRef.current < 85) return;
      realtimeLastAimAtRef.current = now;
      void pushSupabaseAimState(onlineMatch.matchId, {
        actorSlot: yourSlot,
        angle: overrides.angle ?? aimAngleRef.current,
        spinX: overrides.spinX ?? spinX,
        spinY: overrides.spinY ?? spinY,
        power: overrides.power ?? powerRef.current,
        turnNumber: rulesRef.current.turnNumber,
        aimingStatus: overrides.aimingStatus ?? 'aiming',
        ...(overrides.cueBallPos ? { cueBallPos: overrides.cueBallPos } : {}),
        cueId: activeCueId,
        timestamp: now,
      }).catch(() => {});
    },
    [isOnline, isOnlineRanked, onlineMatch, canShoot, yourSlot, spinX, spinY, activeCueId],
  );

  const handleAimChange = useCallback(
    (nextAngle: number) => {
      updateAimAngleLocal(nextAngle);
      emitRealtimeAim({ angle: nextAngle, aimingStatus: 'aiming' });
    },
    [emitRealtimeAim, updateAimAngleLocal],
  );

  const handlePowerChangeWithSync = useCallback(
    (nextPower: number) => {
      setPower(nextPower);
      emitRealtimeAim({
        power: nextPower,
        aimingStatus: nextPower > 0 ? 'pulling' : 'aiming',
        force: nextPower === 0,
      });
    },
    [emitRealtimeAim],
  );

  const handleSpinChangeWithSync = useCallback(
    (nextSpinX: number, nextSpinY: number) => {
      setSpinX(nextSpinX);
      setSpinY(nextSpinY);
      emitRealtimeAim({ spinX: nextSpinX, spinY: nextSpinY, aimingStatus: 'aiming', force: true });
    },
    [emitRealtimeAim],
  );

  const handleCueBallDrag = useCallback(
    (x: number, y: number) => {
      if (!canShoot || !rulesRef.current.ballInHand) return;
      emitRealtimeAim({ aimingStatus: 'placing', cueBallPos: { x, y } });
    },
    [canShoot, emitRealtimeAim],
  );

  const handlePlaceCueBall = (x: number, y: number) => {
    const cue = ballsRef.current.find((b) => b.id === 0);
    let safeX = x;
    let safeY = y;
    if (!isValidCueBallPlacement(ballsRef.current, safeX, safeY, rules.headstringOnly)) {
      const safe = findSafeCueBallSpot(ballsRef.current, rules.headstringOnly);
      safeX = safe.x;
      safeY = safe.y;
    }
    if (cue) {
      cue.x = safeX;
      cue.y = safeY;
      cue.vx = 0;
      cue.vy = 0;
      cue.pocketed = false;
      cue.pocketAnimProgress = 0;
      cue.pocketedInPocketId = null;
    }

    if (isOnline && canShoot && rules.ballInHand) {
      emitRealtimeAim({ aimingStatus: 'placing', cueBallPos: { x: safeX, y: safeY }, force: true });
    }

    if (isOnlineRanked) {
      return;
    }
    if (isOnline && onlineMatch?.realtimeSync && canShoot && rules.ballInHand) {
      const nextSeq = realtimeSeqRef.current + 1;
      realtimeSeqRef.current = nextSeq;
      localPublishedSeqsRef.current.add(nextSeq);
      enqueueRealtimeWrite(() =>
        pushSupabaseMatchAction(onlineMatch.matchId, {
          seq: nextSeq,
          lastAction: {
            type: 'place_cue_ball',
            actorSlot: yourSlot,
            seq: nextSeq,
            x: safeX,
            y: safeY,
            timestamp: Date.now(),
          },
        }).catch(() => {}),
      );
    }
  };

  const dispatchRankedShot = useCallback(
    async (shotRequest: {
      matchId: string;
      actionId: string;
      expectedSeq: number;
      shot: {
        angle: number;
        power: number;
        spinX: number;
        spinY: number;
        cueBallPos?: { x: number; y: number };
      };
    }) => {
      if (rankedActionInFlightRef.current) return;
      rankedActionInFlightRef.current = true;
      setRankedSyncing(true);
      setRankedError(null);
      setAiPreview(null);
      try {
        const res = await invokeRankedReferee('shot', shotRequest);
        if (res.ok) {
          failedRankedShotRef.current = null;
          setHasFailedRankedShot(false);
          adoptRefereeState(res);
          if (res.botNext && res.status !== 'completed') {
            void runRankedBotLoop(shotRequest.matchId);
          }
          return;
        }
        if (isSequenceConflictCode(res.code, res.error)) {
          failedRankedShotRef.current = null;
          setHasFailedRankedShot(false);
          setRankedError(
            formatRankedRefereeErrorMessage(res.code, res.error, settingsRef.current.language),
          );
          const resync = await invokeRankedReferee('state', { matchId: shotRequest.matchId });
          if (resync.ok) {
            commitRefereeOutcomeImmediately(resync);
            if (resync.botNext && resync.status !== 'completed') {
              void runRankedBotLoop(shotRequest.matchId);
            }
          }
          return;
        }
        failedRankedShotRef.current = shotRequest;
        setHasFailedRankedShot(true);
        setRankedError(
          formatRankedRefereeErrorMessage(res.code, res.error, settingsRef.current.language),
        );
      } finally {
        rankedActionInFlightRef.current = false;
        setRankedSyncing(false);
      }
    },
    [adoptRefereeState, commitRefereeOutcomeImmediately, runRankedBotLoop],
  );

  const handleRetryRankedShot = useCallback(() => {
    const failed = failedRankedShotRef.current;
    if (!failed || rankedActionInFlightRef.current) return;
    void dispatchRankedShot(failed);
  }, [dispatchRankedShot]);

  const handleResyncRankedTable = useCallback(async () => {
    if (!onlineMatch?.matchId || rankedActionInFlightRef.current || rankedStateFetchInFlightRef.current) {
      return;
    }
    rankedStateFetchInFlightRef.current = true;
    setRankedSyncing(true);
    setRankedError(null);
    try {
      const resync = await invokeRankedReferee('state', { matchId: onlineMatch.matchId });
      if (resync.ok) {
        failedRankedShotRef.current = null;
        setHasFailedRankedShot(false);
        commitRefereeOutcomeImmediately(resync);
        if (resync.botNext && resync.status !== 'completed') {
          void runRankedBotLoop(onlineMatch.matchId);
        }
      } else {
        setRankedError(
          formatRankedRefereeErrorMessage(resync.code, resync.error, settingsRef.current.language),
        );
      }
    } finally {
      rankedStateFetchInFlightRef.current = false;
      setRankedSyncing(false);
    }
  }, [commitRefereeOutcomeImmediately, onlineMatch?.matchId, runRankedBotLoop]);

  const handleShoot = useCallback(
    (shotPower: number) => {
      if (!canShoot) return;
      const cue = ballsRef.current.find((b) => b.id === 0);
      if (!cue) return;

      const curRules = rulesRef.current;
      // Recover scratch/invalid Ball-in-Hand coordinate before dispatching either local or Ranked shot
      if (cue.pocketed || curRules.ballInHand) {
        if (cue.pocketed || !isValidCueBallPlacement(ballsRef.current, cue.x, cue.y, curRules.headstringOnly)) {
          const safeSpot = findSafeCueBallSpot(ballsRef.current, curRules.headstringOnly);
          cue.x = safeSpot.x;
          cue.y = safeSpot.y;
        }
        cue.vx = 0;
        cue.vy = 0;
        cue.pocketed = false;
        cue.pocketAnimProgress = 0;
        cue.pocketedInPocketId = null;
      }

      if (isOnlineRanked && onlineMatch?.matchId) {
        const shotPayload = {
          angle: aimAngleRef.current,
          power: shotPower,
          spinX,
          spinY,
          ...(curRules.ballInHand ? { cueBallPos: { x: cue.x, y: cue.y } } : {}),
        };
        void dispatchRankedShot({
          matchId: onlineMatch.matchId,
          expectedSeq: realtimeSeqRef.current,
          actionId: createRefereeActionId(),
          shot: shotPayload,
        });
        return;
      }

      const shot: ShotInput = {
        angle: aimAngleRef.current,
        power: shotPower,
        spinX,
        spinY,
        cueBallPos: curRules.ballInHand ? { x: cue.x, y: cue.y } : undefined,
        cueId: activeCueId,
      };

      if (isOnline && onlineMatch?.realtimeSync) {
        const nextSeq = realtimeSeqRef.current + 1;
        realtimeSeqRef.current = nextSeq;
        localPublishedSeqsRef.current.add(nextSeq);
        enqueueRealtimeWrite(() =>
          pushSupabaseMatchAction(onlineMatch.matchId, {
            seq: nextSeq,
            lastAction: buildShotAction(yourSlot, nextSeq, shot),
          }).catch(() => {}),
        );
      }

      setAiPreview(null);
      pendingEventsRef.current.push({ type: 'cue', intensity: shotPower, x: cue.x, y: cue.y });
      strikeFlashRef.current = 1;
      audioEngine.playCueHit(shotPower);
      triggerHaptic(settings.vibrationEnabled, Math.round(10 + shotPower * 25));
      applyCueShot(ballsRef.current, shot, curRules.headstringOnly, getCueStats(activeCueId), isOnlineRanked);
      localTelemetryRef.current = {
        firstContactBallId: null,
        pocketedBallIds: [],
        railContactAfterFirstHit: false,
        cushionHitCount: 0,
      };
      setSimulating(true);
    },
    [
      activeCueId,
      canShoot,
      dispatchRankedShot,
      enqueueRealtimeWrite,
      isOnline,
      isOnlineRanked,
      onlineMatch,
      settings.vibrationEnabled,
      spinX,
      spinY,
      yourSlot,
    ],
  );

  // Desktop customizable keyboard controls (Aim Left/Right, Power Up/Down, Shoot)
  useEffect(() => {
    if (!canShoot || simulating) return undefined;
    const bindings = normalizeKeyBindings(settings.keyBindings);
    const onKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (
        shouldIgnoreHotkey({
          tagName: el?.tagName,
          isContentEditable: Boolean(el?.isContentEditable),
          hasOpenModal: Boolean(customizerOpen || chatOpen || controlsGuideOpen || resultSummary),
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
        })
      ) {
        return;
      }

      if (matchesBinding(e, bindings.aimLeft)) {
        e.preventDefault();
        handleAimChange(aimAngleRef.current - (e.shiftKey ? 0.002 : 0.012));
      } else if (matchesBinding(e, bindings.aimRight)) {
        e.preventDefault();
        handleAimChange(aimAngleRef.current + (e.shiftKey ? 0.002 : 0.012));
      } else if (matchesBinding(e, bindings.powerUp)) {
        e.preventDefault();
        setPower((prev) => Math.min(1, Math.max(0.16, prev + 0.08)));
      } else if (matchesBinding(e, bindings.powerDown)) {
        e.preventDefault();
        setPower((prev) => Math.max(0, prev - 0.08));
      } else if (matchesBinding(e, bindings.shoot)) {
        e.preventDefault();
        const chosenPower = Math.max(0.32, powerRef.current);
        setPower(0);
        handleShoot(chosenPower);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    canShoot,
    simulating,
    settings.keyBindings,
    customizerOpen,
    chatOpen,
    controlsGuideOpen,
    resultSummary,
    handleAimChange,
    handleShoot,
  ]);

  const fineHoldTimerRef = useRef<number | null>(null);
  const stopFineHold = useCallback(() => {
    if (fineHoldTimerRef.current !== null) {
      window.clearInterval(fineHoldTimerRef.current);
      fineHoldTimerRef.current = null;
    }
  }, []);
  useEffect(() => stopFineHold, [stopFineHold]);

  const startFineHold = (dir: -1 | 1) => {
    if (!canShoot) return;
    stopFineHold();
    audioEngine.unlock();
    audioEngine.playAimTick();
    handleAimChange(aimAngleRef.current + dir * 0.005);
    fineHoldTimerRef.current = window.setInterval(() => {
      handleAimChange(aimAngleRef.current + dir * 0.0045);
    }, 55);
  };

  useEffect(() => {
    return () => {
      if (selfBubbleTimerRef.current) window.clearTimeout(selfBubbleTimerRef.current);
      if (oppBubbleTimerRef.current) window.clearTimeout(oppBubbleTimerRef.current);
      if (botReactTimerRef.current) window.clearTimeout(botReactTimerRef.current);
      if (timeoutFlashTimerRef.current) window.clearTimeout(timeoutFlashTimerRef.current);
      rankedActionInFlightRef.current = false;
      rankedStateFetchInFlightRef.current = false;
      rankedBotLoopActiveRef.current = false;
      activeSettlementRetryRef.current = null;
    };
  }, []);

  // Subtle turn chime when control returns to your slot in multi-turn modes
  useEffect(() => {
    const prev = prevTurnRef.current;
    prevTurnRef.current = rules.currentTurn;
    if (
      prev !== null &&
      prev !== rules.currentTurn &&
      rules.phase !== 'gameover' &&
      !showVsBanner &&
      !resultSummary &&
      subMode !== 'solo' &&
      rules.currentTurn === yourSlot
    ) {
      audioEngine.playTurnChime();
    }
  }, [rules.currentTurn, rules.phase, showVsBanner, resultSummary, subMode, yourSlot]);

  const sendChat = (text: string, emote = '') => {
    const cleanText = text.trim();
    if (!cleanText && !emote) return;
    const now = Date.now();
    const bubble: ChatBubble = {
      senderUid: profile.uid,
      senderName: profile.username,
      text: cleanText,
      emote,
      timestamp: now,
    };

    setChatHistory((prev) => [...prev.slice(-24), bubble]);
    setSelfBubble(bubble);
    if (selfBubbleTimerRef.current) window.clearTimeout(selfBubbleTimerRef.current);
    selfBubbleTimerRef.current = window.setTimeout(() => {
      setSelfBubble((cur) => (cur?.timestamp === now ? null : cur));
    }, 3400);

    if (emote && !cleanText) audioEngine.playReactionPop();
    else audioEngine.playChatChime();

    if (onlineMatch?.realtimeSync && !isOnlineRanked) {
      const nextSeq = realtimeSeqRef.current + 1;
      realtimeSeqRef.current = nextSeq;
      enqueueRealtimeWrite(() =>
        pushSupabaseMatchAction(onlineMatch.matchId, {
          seq: nextSeq,
          lastAction: {
            type: 'chat',
            actorSlot: yourSlot,
            seq: nextSeq,
            text: cleanText,
            emote,
            senderUid: profile.uid,
            senderName: profile.username,
            timestamp: now,
          },
        }).catch(() => {}),
      );
      return;
    }

    const isVsBotMode = isOnlineBotMatch || subMode === 'vs_ai' || subMode === 'local_2v2_ai';
    if (isVsBotMode && !chatMutedRef.current && now - botReactAtRef.current > 4000) {
      botReactAtRef.current = now;
      const botReplies = ['👏', '🤝', '😎', '🎯'];
      const chosenEmote = botReplies[Math.floor(Math.random() * botReplies.length)] || '🤝';
      if (botReactTimerRef.current) window.clearTimeout(botReactTimerRef.current);
      botReactTimerRef.current = window.setTimeout(() => {
        if (chatMutedRef.current) return;
        const ts = Date.now();
        const botBubble: ChatBubble = {
          senderUid: pBInfo.uid,
          senderName: pBInfo.username,
          text: '',
          emote: chosenEmote,
          timestamp: ts,
        };
        setChatHistory((prev) => [...prev.slice(-24), botBubble]);
        setOpponentBubble(botBubble);
        audioEngine.playReactionPop();
        if (oppBubbleTimerRef.current) window.clearTimeout(oppBubbleTimerRef.current);
        oppBubbleTimerRef.current = window.setTimeout(() => {
          setOpponentBubble((cur) => (cur?.timestamp === ts ? null : cur));
        }, 3200);
      }, 1050);
    }
  };

  const currentSuit: BallSuit = getPlayerGroup(rules, rules.currentTurn);
  const currentTargetNumber =
    activeVariant === '9ball'
      ? rules.targetBallNumber ?? getLowestObjectBallNumber(ballsRef.current)
      : null;

  const renderRemainingBalls = (
    suit: BallSuit,
    isSlotTurn: boolean,
    compact = false,
    ultraCompact = false,
  ) => {
    const ballSizeCls = ultraCompact
      ? 'w-2 h-2 text-[5px]'
      : compact
        ? 'w-2.5 h-2.5 text-[6px]'
        : 'w-3.5 h-3.5 text-[8px]';
    const wrapCls = ultraCompact
      ? 'flex items-center gap-[2px] bg-black/50 px-1 py-0.5 rounded-full border border-white/10 max-w-full overflow-hidden'
      : compact
        ? 'flex items-center gap-0.5 bg-black/50 px-1.5 py-0.5 rounded-full border border-white/10 max-w-full overflow-hidden'
        : 'flex items-center gap-1 bg-black/55 px-2 py-1 rounded-full border border-white/15';

    if (activeVariant === '9ball') {
      const remaining9 = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
        (n) => !pocketedSnapshot.includes(n),
      );
      return (
        <div className={wrapCls}>
          {remaining9.slice(0, compact ? 5 : 7).map((n) => {
            const color = BALL_COLORS[n]?.base || '#fff';
            const isTarget = isSlotTurn && n === currentTargetNumber;
            return (
              <span
                key={n}
                title={`Ball ${n}`}
                className={`${ballSizeCls} rounded-full flex items-center justify-center font-extrabold shadow-sm ${
                  isTarget ? 'ring-1 ring-amber-400 scale-110' : 'border border-white/30 opacity-85'
                }`}
                style={{
                  background:
                    n === 9
                      ? `linear-gradient(to bottom, #f8fafc 22%, ${color} 22%, ${color} 78%, #f8fafc 78%)`
                      : color,
                  color: n === 9 || n === 1 ? '#09090b' : '#fff',
                }}
              >
                {compact ? '' : n}
              </span>
            );
          })}
        </div>
      );
    }

    if (!suit) {
      return (
        <div className={wrapCls}>
          {[1, 2, 3, 4, 5, 6, 7].map((slotIdx) => (
            <span
              key={slotIdx}
              className={`${ballSizeCls} rounded-full bg-[#090a0d] border border-white/15 shadow-inner`}
            />
          ))}
        </div>
      );
    }
    const nums = suit === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
    const remaining = nums.filter((n) => !pocketedSnapshot.includes(n));
    if (remaining.length === 0 && !pocketedSnapshot.includes(8)) {
      return (
        <div className="flex items-center gap-1 bg-black/55 px-2 py-0.5 rounded-full border border-amber-400/50">
          <span
            className={`${compact ? 'w-3 h-3 text-[7px]' : 'w-4 h-4 text-[9px]'} rounded-full bg-zinc-950 border border-white/60 font-extrabold flex items-center justify-center text-white shadow`}
          >
            8
          </span>
          <span className={`${compact ? 'text-[9px]' : 'text-[10px]'} font-bold text-amber-300`}>
            8 Ball
          </span>
        </div>
      );
    }
    return (
      <div className={wrapCls}>
        {nums.map((n) => {
          const isPocketed = pocketedSnapshot.includes(n);
          if (isPocketed) {
            return (
              <span
                key={n}
                className={`${ballSizeCls} rounded-full bg-[#090a0d] border border-white/10 shadow-inner`}
              />
            );
          }
          const color = BALL_COLORS[n]?.base || '#fff';
          return (
            <span
              key={n}
              title={`Ball ${n}`}
              className={`${ballSizeCls} rounded-full border border-white/35 flex items-center justify-center font-extrabold shadow-sm`}
              style={{
                background:
                  n > 8
                    ? `linear-gradient(to bottom, #f8fafc 22%, ${color} 22%, ${color} 78%, #f8fafc 78%)`
                    : color,
                color: n <= 8 ? '#fff' : '#09090b',
              }}
            >
              {compact ? '' : n}
            </span>
          );
        })}
      </div>
    );
  };

  const lang = settings.language;
  const turnBanner =
    rules.phase === 'gameover'
      ? rules.winReason || 'Game Over'
      : simulating
        ? lang === 'id'
          ? 'Bola sedang bergerak...'
          : 'Shot in progress...'
        : isOnline
        ? is2v2
          ? activeSeatIndex === yourSeatIndex
            ? rules.ballInHand
              ? t(lang, 'ballInHand')
              : t(lang, 'yourTurn')
            : `${activeShooterMeta.username}${rules.currentTurn === yourSlot ? ' (Ally)' : ''}`
          : rules.currentTurn === yourSlot
            ? rules.ballInHand
              ? t(lang, 'ballInHand')
              : t(lang, 'yourTurn')
            : t(lang, 'opponentTurn')
        : subMode === 'local_2v2_ai'
          ? activeSeatIndex === 0
            ? rules.ballInHand
              ? t(lang, 'ballInHand')
              : rules.isBreakShot
                ? t(lang, 'breakShot')
                : t(lang, 'yourTurn')
            : `${activeShooterMeta.username} Turn`
          : subMode === 'local_2v2_pass'
            ? `${activeShooterMeta.username} · Team ${rules.currentTurn}${rules.ballInHand ? ' · Ball in Hand' : ''}`
            : subMode === 'vs_ai'
              ? rules.currentTurn === 'B'
                ? t(lang, 'computerTurn')
                : rules.ballInHand
                  ? t(lang, 'ballInHand')
                  : rules.isBreakShot
                    ? t(lang, 'breakShot')
                    : t(lang, 'yourTurn')
              : subMode === 'local_2p'
                ? `Player ${rules.currentTurn} Turn${rules.ballInHand ? ' · Ball in Hand' : ''}`
                : rules.ballInHand
                  ? t(lang, 'ballInHand')
                  : rules.isBreakShot
                    ? t(lang, 'breakShot')
                    : t(lang, 'yourTurn');

  const ownedTables = SHOP_CATALOG.filter(
    (item) =>
      item.category === 'table' &&
      ((item.price === 0 && !item.unlockTier) || profile.ownedItems.includes(item.id)),
  );
  const ownedCues = SHOP_CATALOG.filter(
    (item) =>
      item.category === 'cue' &&
      ((item.price === 0 && !item.unlockTier) || profile.ownedItems.includes(item.id)),
  );
  const ownedVenues = SHOP_CATALOG.filter(
    (item) =>
      item.category === 'venue' &&
      ((item.price === 0 && !item.unlockTier) || profile.ownedItems.includes(item.id)),
  );
  const activeVenueId = profile.equippedVenue || pAInfo.equippedVenue || 'venue_billiard_cafe';
  const activeVenue = getVenueMeta(activeVenueId);

  const handleFinishSoloPractice = () => {
    audioEngine.playClick();
    const curRules = rulesRef.current;
    const dur = Math.max(1, Math.round((Date.now() - practiceStartMsRef.current) / 1000));
    setResultSummary({
      isPractice: true,
      isLocalPassPlay: true,
      matchFormat: localFormat,
      winnerId: pAInfo.uid,
      viewerUid: profile.uid,
      winnerVerificationStatus: 'verified',
      winnerSlot: 'A',
      yourSlot: 'A',
      winReason:
        lang === 'id'
          ? `Latihan selesai — ${curRules.pottedCountA} bola masuk dalam ${curRules.shotCountA} sodokan.`
          : `Solo drill complete — ${curRules.pottedCountA} potted in ${curRules.shotCountA} shots.`,
      durationSec: dur,
      playerA: {
        uid: pAInfo.uid,
        username: pAInfo.username,
        avatar: pAInfo.avatar,
        customAvatarUrl: pAInfo.customAvatarUrl,
        frame: pAInfo.frame,
        shots: curRules.shotCountA,
        potted: curRules.pottedCountA,
      },
      playerB: {
        uid: 'practice_drill',
        username: lang === 'id' ? 'Target Latihan' : 'Solo Drill',
        avatar: 'avatar_royale',
        frame: 'frame_bronze',
        shots: 0,
        potted: 0,
      },
      xpEarned: 0,
      coinsEarned: 0,
      ratingDelta: 0,
      rematchRequestedByOpponent: false,
      rematchRequestedByYou: false,
    });
  };

  const pocketedObjectBalls = pocketedSnapshot.filter((id) => id > 0);
  const potAmount = onlineMatch?.entryFee
    ? onlineMatch.entryFee * (is2v2 ? 4 : 2)
    : isQuickMatchAi && quickMatchFee > 0
      ? quickMatchFee * 2
      : 0;
  const bindings = normalizeKeyBindings(settings.keyBindings);
  const isMobileLandscape = layoutMode === 'mobile-landscape';
  const isMobilePortrait = layoutMode === 'mobile-portrait';

  useEffect(() => {
    let measureRafId = 0;
    const measureEdges = () => {
      const rootRect = gameRootRef.current?.getBoundingClientRect();
      if (!rootRect || rootRect.width <= 0) return;
      const leftRect = hudLeftRef.current?.getBoundingClientRect();
      const rightRect = hudRightRef.current?.getBoundingClientRect();
      const lw = leftRect ? Math.max(0, Math.round(leftRect.right - rootRect.left)) : 0;
      const rw = rightRect ? Math.max(0, Math.round(rootRect.right - rightRect.left)) : 0;
      if (lw <= 0 && rw <= 0) return;
      setHudEdgeWidths((prev) =>
        Math.abs(prev.left - lw) < 2 && Math.abs(prev.right - rw) < 2
          ? prev
          : { left: lw, right: rw },
      );
    };
    const scheduleMeasure = () => {
      if (measureRafId) return;
      measureRafId = requestAnimationFrame(() => {
        measureRafId = 0;
        measureEdges();
      });
    };
    scheduleMeasure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    if (ro) {
      if (hudLeftRef.current) ro.observe(hudLeftRef.current);
      if (hudRightRef.current) ro.observe(hudRightRef.current);
      if (gameRootRef.current) ro.observe(gameRootRef.current);
    }
    window.addEventListener('resize', scheduleMeasure);
    return () => {
      if (measureRafId) cancelAnimationFrame(measureRafId);
      ro?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [layoutMode, isOnline, subMode, canToggleFullscreen, isFullscreen]);

  const fallbackRootW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const centeredHudGeom = computeCenteredTableHudGeometry({
    containerWidth: tableBounds?.rootWidth || fallbackRootW,
    tableLeft: tableBounds?.left ?? 0,
    tableWidth: tableBounds?.width ?? 0,
    leftEdgeWidth: hudEdgeWidths.left,
    rightEdgeWidth: hudEdgeWidths.right,
    layoutMode,
    is2v2,
  });

  const activeCueItem = SHOP_CATALOG.find((item) => item.id === activeCueId);
  const activeCueLabel = activeCueItem?.name || 'Cue';
  const pARank = getRankFromPoints(pAInfo.rankPoints ?? profile.rankPoints ?? 0);
  const pBRank = pBInfo.rankPoints !== undefined ? getRankFromPoints(pBInfo.rankPoints) : null;
  const teamACaption =
    is2v2 && pA2Info
      ? activeSeatIndex === 2
        ? `${pA2Info.username} (A2)`
        : `${pAInfo.username} · Team A`
      : pAInfo.username;
  const teamBCaption =
    is2v2 && pB2Info
      ? activeSeatIndex === 3
        ? `${pB2Info.username} (B2)`
        : `${pBInfo.username} · Team B`
      : pBInfo.username;
  const activeStatusBanner = timeoutFlash || rules.foulReason || turnBanner;
  const gameModeBadgeLabel =
    potAmount > 0
      ? potAmount.toLocaleString()
      : `${activeVariant === '9ball' ? t(lang, 'nineBall').toUpperCase() : t(lang, 'eightBall').toUpperCase()}${is2v2 ? ' 2v2' : ''}`;

  const handleExitMatch = () => {
    audioEngine.playClick();
    if (isOnline && rules.phase !== 'gameover' && onlineMatch) {
      if (isOnlineRanked) {
        void invokeRankedReferee('concede', {
          matchId: onlineMatch.matchId,
          expectedSeq: realtimeSeqRef.current,
          actionId: createRefereeActionId(),
        })
          .then((res) => {
            if (
              res.status === 'completed' &&
              canSettleRankedMatchRp({
                gameMode: 'online_ranked',
                status: res.status,
                serverVerified: res.serverVerified || rankedServerVerifiedRef.current,
              }) &&
              isSupabaseSessionActive()
            ) {
              const loserSlot = yourSlot === 'A' ? 'B' : 'A';
              const wSlot: PlayerSlot = res.winnerSlot ?? loserSlot;
              void settleOnlineMatchViaSupabase({
                matchId: onlineMatch.matchId,
                winnerSlot: wSlot,
                winReason: res.winReason || 'Player conceded the match.',
                shots: Math.max(1, rules.shotCountA),
                duration: Math.max(
                  1,
                  Math.round((Date.now() - realtimeMatchStartMsRef.current) / 1000),
                ),
                isBot: Boolean(onlineMatch.playerB?.isBot),
              }).catch(() => {});
            }
          })
          .catch(() => {});
      } else if (
        rules.shotCountA === 0 &&
        rules.shotCountB === 0 &&
        isSupabaseSessionActive()
      ) {
        void cancelEscrowedMatchViaSupabase(onlineMatch.matchId)
          .then((res) => {
            if (res.ok && typeof res.coins === 'number') {
              onProfileUpdateRef.current({
                ...profileRef.current,
                coins: res.coins,
                updatedAt: new Date().toISOString(),
              });
            }
          })
          .catch(() => {});
      } else if (onlineMatch.realtimeSync) {
        const winnerUid = yourSlot === 'A' ? onlineMatch.playerB.uid : onlineMatch.playerA.uid;
        const nextSeq = realtimeSeqRef.current + 1;
        enqueueRealtimeWrite(() =>
          pushSupabaseMatchAction(onlineMatch.matchId, {
            status: 'completed',
            winnerId: winnerUid,
            winReason: 'Opponent conceded the match.',
            endedAt: new Date().toISOString(),
            seq: nextSeq,
            lastAction: {
              type: 'concede',
              actorSlot: yourSlot,
              seq: nextSeq,
              timestamp: Date.now(),
            },
          }).catch(() => {}),
        );
      } else if (isOnlineBotMatch && isSupabaseSessionActive()) {
        void settleOnlineMatchViaSupabase({
          matchId: onlineMatch.matchId,
          winnerSlot: 'B',
          winReason: 'Player conceded the match.',
          shots: Math.max(0, rules.shotCountA),
          duration: Math.max(1, Math.round((Date.now() - realtimeMatchStartMsRef.current) / 1000)),
          isBot: true,
        }).catch(() => {});
      }
    }
    if (onlineMatch?.matchId) {
      clearSupabaseMatchCache(onlineMatch.matchId);
    }
    onExitToMenu();
  };

  const renderSecondaryUtilityCluster = (compactMode: boolean) => {
    const btnSz = compactMode ? 'w-7 h-7 rounded-lg' : 'w-8 h-8 rounded-xl';
    const iconSz = compactMode ? 'w-3.5 h-3.5' : 'w-4 h-4';
    return (
      <div
        className={`flex items-center ${compactMode ? 'gap-0.5 p-0.5 rounded-xl' : 'gap-1 p-1 rounded-2xl'} bg-[#0e111b] border border-amber-400/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] shrink-0`}
      >
        {!compactMode && (
          <button
            type="button"
            aria-label={t(lang, 'controlsGuideTitle')}
            data-testid="controls-guide-btn"
            onClick={() => {
              audioEngine.playClick();
              setControlsGuideOpen((v) => !v);
              setCustomizerOpen(false);
              setMatchSettingsOpen(false);
              setChatOpen(false);
            }}
            className={`${btnSz} flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              controlsGuideOpen
                ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
                : 'bg-white/[0.04] hover:bg-white/[0.1] text-zinc-200 hover:text-amber-300'
            }`}
          >
            <HelpCircle className={iconSz} />
          </button>
        )}

        {!compactMode && !isOnline && onQuickEquip && (
          <button
            type="button"
            aria-label={lang === 'id' ? 'Ubah Meja dan Stik' : 'Customize Table & Cue'}
            data-testid="ingame-customizer-btn"
            onClick={() => {
              audioEngine.playClick();
              setCustomizerOpen((v) => !v);
              setControlsGuideOpen(false);
              setMatchSettingsOpen(false);
              setChatOpen(false);
            }}
            className={`${btnSz} flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              customizerOpen
                ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
                : 'bg-white/[0.04] hover:bg-white/[0.1] text-zinc-200 hover:text-amber-300'
            }`}
          >
            <Palette className={iconSz} />
          </button>
        )}

        {!compactMode && !isOnline && subMode === 'solo' && (
          <button
            type="button"
            aria-label={t(lang, 'finishPractice')}
            data-testid="finish-practice-btn"
            onClick={handleFinishSoloPractice}
            className="h-8 px-2.5 rounded-xl text-[11px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 font-bold text-emerald-300 transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <Flag className={iconSz} />
            <span className="hidden xl:inline">{t(lang, 'finishPractice')}</span>
          </button>
        )}

        {!compactMode && !isOnline && (
          <button
            type="button"
            aria-label={lang === 'id' ? 'Susun Ulang Bola' : 'Rerack Balls'}
            onClick={resetPracticeMatch}
            data-testid="rerack-btn"
            className={`${btnSz} bg-white/[0.04] hover:bg-white/[0.1] text-amber-400 hover:text-amber-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer`}
          >
            <RotateCcw className={iconSz} />
          </button>
        )}

        <button
          type="button"
          data-testid="match-chat-btn"
          aria-label={t(lang, 'reactionsChatTitle')}
          onClick={() => {
            audioEngine.playClick();
            setChatOpen((o) => !o);
            setControlsGuideOpen(false);
            setCustomizerOpen(false);
            setMatchSettingsOpen(false);
          }}
          className={`${btnSz} flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
            chatOpen
              ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
              : 'bg-white/[0.04] hover:bg-white/[0.1] text-amber-400 hover:text-amber-300'
          }`}
        >
          <MessageSquare className={iconSz} />
        </button>

        <button
          type="button"
          aria-label={settings.sfxEnabled ? 'Mute Audio' : 'Unmute Audio'}
          onClick={() => onUpdateSettings({ ...settings, sfxEnabled: !settings.sfxEnabled })}
          className={`${btnSz} bg-white/[0.04] hover:bg-white/[0.1] text-zinc-200 hover:text-amber-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer`}
        >
          {settings.sfxEnabled ? <Volume2 className={iconSz} /> : <VolumeX className={iconSz} />}
        </button>

        <button
          type="button"
          data-testid="ingame-settings-btn"
          aria-label={t(lang, 'matchSettingsTitle')}
          onClick={() => {
            audioEngine.playClick();
            setMatchSettingsOpen((v) => !v);
            setControlsGuideOpen(false);
            setCustomizerOpen(false);
            setChatOpen(false);
          }}
          className={`${btnSz} flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
            matchSettingsOpen
              ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
              : 'bg-white/[0.04] hover:bg-white/[0.1] text-zinc-200 hover:text-amber-300'
          }`}
        >
          <Settings className={iconSz} />
        </button>

        {canToggleFullscreen && (
          <button
            type="button"
            data-testid="fullscreen-toggle-btn"
            aria-label={
              isFullscreen
                ? `${t(lang, 'exitFullscreen')} (${t(lang, 'escToExit')})`
                : t(lang, 'fullscreen')
            }
            title={
              isFullscreen
                ? `${t(lang, 'exitFullscreen')} (${t(lang, 'escToExit')})`
                : `${t(lang, 'fullscreen')} (${t(lang, 'escToExit')})`
            }
            onClick={() => {
              audioEngine.playClick();
              void toggleFullscreen();
            }}
            className={`${btnSz} flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              isFullscreen
                ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
                : 'bg-white/[0.04] hover:bg-white/[0.1] text-zinc-200 hover:text-amber-300'
            }`}
          >
            {isFullscreen ? <Minimize2 className={iconSz} /> : <Maximize2 className={iconSz} />}
          </button>
        )}
      </div>
    );
  };

  const renderCenteredPlayerBar = (compact: boolean, showTurnRowInCenter: boolean) => {
    const isTeamATurn = rules.currentTurn === 'A';
    const isTeamBTurn = rules.currentTurn === 'B';
    const compactStatusText =
      rules.ballInHand && !timeoutFlash && !rules.foulReason
        ? lang === 'id'
          ? 'Ball in Hand'
          : 'Ball in Hand'
        : activeStatusBanner;
    const avatarSize = compact ? 'sm' : is2v2 ? 'sm' : 'md';
    const levelA = activeSeatIndex === 2 && pA2Info ? pA2Info.level : pAInfo.level;
    const levelB = activeSeatIndex === 3 && pB2Info ? pB2Info.level : pBInfo.level;
    const isPortraitStackedCenter = !showTurnRowInCenter;

    return (
      <div
        data-testid="centered-player-profile-hud"
        style={{ width: `${centeredHudGeom.barWidth}px` }}
        className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch shrink-0 ${
          compact ? (isPortraitStackedCenter ? 'gap-1' : 'gap-1.5') : 'gap-2.5'
        }`}
      >
        {/* Symmetrical Left Card: Player 1 / Team A (info right-aligned, avatar anchored to center) */}
        <div
          data-testid="team-a-hud"
          data-active-turn={isTeamATurn ? 'true' : 'false'}
          className={`flex items-center justify-end min-w-0 h-full border transition-all overflow-hidden ${
            compact
              ? isPortraitStackedCenter
                ? 'gap-1 px-1.5 py-1 rounded-xl'
                : 'gap-1.5 px-2 py-1 rounded-xl'
              : 'gap-2.5 px-3 py-1 rounded-2xl'
          } ${
            isTeamATurn
              ? 'bg-gradient-to-r from-[#241d11] via-[#171621] to-[#11131b] border-amber-400/85 shadow-[0_0_18px_rgba(251,191,36,0.22),inset_0_1px_0_rgba(255,255,255,0.12)] animate-turn-spotlight'
              : 'bg-[#0e111a]/95 border-white/15 opacity-85'
          }`}
        >
          <div className="flex flex-col items-end justify-center gap-0.5 min-w-0 flex-1">
            <div className="flex items-center justify-end gap-1 min-w-0 w-full">
              {!isPortraitStackedCenter && (
                <RankShieldIcon
                  tier={pARank.tier}
                  className={compact ? 'w-2.5 h-2.5 shrink-0' : 'w-3.5 h-3.5 shrink-0'}
                />
              )}
              <span
                className={`inline-flex items-center gap-0.5 rounded bg-amber-400/15 border border-amber-300/35 font-mono-tabular font-black text-amber-300 shrink-0 ${
                  compact ? 'px-1 py-0 text-[8px]' : 'px-1.5 py-0.5 text-[9px]'
                }`}
              >
                <Star className={compact ? 'w-2 h-2 fill-amber-400 text-amber-400' : 'w-2.5 h-2.5 fill-amber-400 text-amber-400'} />
                <span>{levelA}</span>
              </span>
              <span
                className={`font-display font-bold text-[#f8f5ee] truncate text-right leading-tight ${
                  compact ? 'text-[10.5px]' : 'text-xs tracking-wide'
                }`}
              >
                {teamACaption}
              </span>
            </div>
            <div className="flex justify-end w-full">
              {renderRemainingBalls(rules.groupA, isTeamATurn, compact, isPortraitStackedCenter)}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {is2v2 ? (
              <>
                <div className={activeSeatIndex === 0 ? 'ring-2 ring-amber-300 rounded-full' : 'opacity-80'}>
                  <PlayerAvatar
                    avatarId={pAInfo.avatar}
                    customAvatarUrl={pAInfo.customAvatarUrl}
                    frameId={pAInfo.frame}
                    username={pAInfo.username}
                    size={avatarSize}
                  />
                </div>
                {pA2Info && (
                  <div className={activeSeatIndex === 2 ? 'ring-2 ring-amber-300 rounded-full' : 'opacity-80'}>
                    <PlayerAvatar
                      avatarId={pA2Info.avatar}
                      customAvatarUrl={pA2Info.customAvatarUrl}
                      frameId={pA2Info.frame}
                      username={pA2Info.username}
                      size={avatarSize}
                    />
                  </div>
                )}
              </>
            ) : (
              <PlayerAvatar
                avatarId={pAInfo.avatar}
                customAvatarUrl={pAInfo.customAvatarUrl}
                frameId={pAInfo.frame}
                username={pAInfo.username}
                size={avatarSize}
              />
            )}
          </div>
        </div>

        {/* Center Pod: Match Info (Mode/Pot + Timer + SYNC + Turn Status) */}
        <div
          data-testid="center-match-info"
          className={`flex flex-col items-center justify-center text-center shrink-0 bg-gradient-to-b from-[#171a27] to-[#0d0f16] border border-amber-400/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_12px_rgba(0,0,0,0.45)] ${
            compact
              ? isPortraitStackedCenter
                ? 'px-1.5 py-0.5 rounded-xl gap-0.5'
                : 'px-2 py-0.5 rounded-xl gap-0.5'
              : 'px-3 py-1 rounded-2xl gap-0.5'
          }`}
        >
          <div className={`flex items-center justify-center ${isPortraitStackedCenter ? 'flex-col gap-0.5' : 'gap-1'}`}>
            <div
              className={`flex items-center gap-1 text-amber-300 shrink-0 ${
                compact ? '' : 'px-1.5 py-0.5 rounded-lg bg-amber-400/12 border border-amber-400/30'
              }`}
            >
              <Coins className={compact ? 'w-2.5 h-2.5 text-amber-400 shrink-0' : 'w-3.5 h-3.5 text-amber-400 shrink-0'} />
              <span
                className={`font-mono-tabular font-black text-[#f8f5ee] whitespace-nowrap ${
                  compact ? (isPortraitStackedCenter ? 'text-[9px]' : 'text-[10px]') : 'text-[11px] tracking-wide'
                }`}
              >
                {gameModeBadgeLabel}
              </span>
            </div>

            <div className="flex items-center justify-center gap-1">
              {subMode !== 'solo' && rules.phase !== 'gameover' && (
                <div
                  data-testid="turn-timer"
                  aria-label={t(lang, 'turnTimer')}
                  className={`flex items-center gap-0.5 rounded font-mono-tabular font-black shrink-0 ${
                    compact ? 'px-1 py-0 text-[9.5px]' : 'px-1.5 py-0.5 text-[11px] rounded-md border'
                  } ${
                    secondsLeft <= 5
                      ? 'bg-red-700 border-red-300 text-white animate-pulse'
                      : secondsLeft <= 10
                        ? 'bg-amber-400 border-amber-200 text-zinc-950'
                        : 'bg-white/[0.08] border-white/15 text-zinc-100'
                  }`}
                >
                  <Clock className={compact ? 'w-2.5 h-2.5 shrink-0' : 'w-3 h-3 shrink-0'} />
                  <span>{simulating ? '..' : `${secondsLeft}s`}</span>
                </div>
              )}

              {isOnline && (
                <div
                  data-testid="online-signal-badge"
                  title={
                    isOnlineRanked
                      ? t(lang, 'rankedRefereeBadge')
                      : onlineMatch?.realtimeSync
                        ? 'Live Cloud Sync'
                        : isOnlineBotMatch
                          ? 'Calibrated Arena Bot'
                          : 'Supabase Match'
                  }
                  className={`flex items-center gap-1 rounded bg-black/40 border border-white/10 font-mono-tabular font-bold text-zinc-200 shrink-0 ${
                    compact ? 'px-1 py-0 text-[7.5px]' : 'px-1.5 py-0.5 text-[9.5px] rounded-md'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isOnlineRanked
                        ? rankedSyncing
                          ? 'bg-sky-400 animate-pulse'
                          : 'bg-emerald-400'
                        : onlineMatch?.realtimeSync
                          ? 'bg-emerald-400'
                          : 'bg-amber-400'
                    }`}
                  />
                  <span>
                    {isOnlineRanked ? (compact ? 'REF' : 'REF V2') : onlineMatch?.realtimeSync ? 'SYNC' : 'BOT'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {showTurnRowInCenter && (
            <div
              data-testid="turn-indicator"
              className={`font-bold truncate leading-none ${
                compact ? 'text-[9px] max-w-[145px]' : 'text-[10.5px] max-w-[235px] tracking-wide'
              } ${
                timeoutFlash || rules.foulReason
                  ? 'text-amber-300'
                  : rules.ballInHand
                    ? 'text-sky-300'
                    : 'text-[#e5d5b3]'
              }`}
            >
              {compact ? compactStatusText : activeStatusBanner}
            </div>
          )}
        </div>

        {/* Symmetrical Right Card: Player 2 / Team B (avatar anchored to center, info left-aligned) */}
        <div
          data-testid="team-b-hud"
          data-active-turn={isTeamBTurn ? 'true' : 'false'}
          className={`flex items-center justify-start min-w-0 h-full border transition-all overflow-hidden ${
            compact
              ? isPortraitStackedCenter
                ? 'gap-1 px-1.5 py-1 rounded-xl'
                : 'gap-1.5 px-2 py-1 rounded-xl'
              : 'gap-2.5 px-3 py-1 rounded-2xl'
          } ${
            isTeamBTurn
              ? 'bg-gradient-to-l from-[#241d11] via-[#171621] to-[#11131b] border-amber-400/85 shadow-[0_0_18px_rgba(251,191,36,0.22),inset_0_1px_0_rgba(255,255,255,0.12)] animate-turn-spotlight'
              : 'bg-[#0e111a]/95 border-white/15 opacity-85'
          }`}
        >
          <div className="flex items-center gap-1 shrink-0">
            {is2v2 ? (
              <>
                <div className={activeSeatIndex === 1 ? 'ring-2 ring-amber-300 rounded-full' : 'opacity-80'}>
                  <PlayerAvatar
                    avatarId={pBInfo.avatar}
                    customAvatarUrl={pBInfo.customAvatarUrl}
                    frameId={pBInfo.frame}
                    username={pBInfo.username}
                    size={avatarSize}
                  />
                </div>
                {pB2Info && (
                  <div className={activeSeatIndex === 3 ? 'ring-2 ring-amber-300 rounded-full' : 'opacity-80'}>
                    <PlayerAvatar
                      avatarId={pB2Info.avatar}
                      customAvatarUrl={pB2Info.customAvatarUrl}
                      frameId={pB2Info.frame}
                      username={pB2Info.username}
                      size={avatarSize}
                    />
                  </div>
                )}
              </>
            ) : (
              <PlayerAvatar
                avatarId={pBInfo.avatar}
                customAvatarUrl={pBInfo.customAvatarUrl}
                frameId={pBInfo.frame}
                username={pBInfo.username}
                size={avatarSize}
              />
            )}
          </div>

          <div className="flex flex-col items-start justify-center gap-0.5 min-w-0 flex-1">
            <div className="flex items-center justify-start gap-1 min-w-0 w-full">
              <span
                className={`font-display font-bold text-[#f8f5ee] truncate text-left leading-tight ${
                  compact ? 'text-[10.5px]' : 'text-xs tracking-wide'
                }`}
              >
                {teamBCaption}
              </span>
              {(activeSeatIndex === 3 && pB2Info ? pB2Info.isBot : pBInfo.isBot) && (
                <span
                  data-testid="team-b-bot-badge"
                  className={`rounded bg-amber-400/15 border border-amber-400/45 font-mono-tabular font-black text-amber-300 inline-flex items-center gap-0.5 uppercase shrink-0 ${
                    compact ? 'px-1 py-0 text-[7px]' : 'px-1 py-0.5 text-[8.5px]'
                  }`}
                >
                  {!compact && <Bot className="w-2.5 h-2.5" />}
                  <span>BOT</span>
                </span>
              )}
              <span
                className={`inline-flex items-center gap-0.5 rounded bg-amber-400/15 border border-amber-300/35 font-mono-tabular font-black text-amber-300 shrink-0 ${
                  compact ? 'px-1 py-0 text-[8px]' : 'px-1.5 py-0.5 text-[9px]'
                }`}
              >
                <Star className={compact ? 'w-2 h-2 fill-amber-400 text-amber-400' : 'w-2.5 h-2.5 fill-amber-400 text-amber-400'} />
                <span>{levelB}</span>
              </span>
              {!isPortraitStackedCenter && pBRank && (
                <RankShieldIcon
                  tier={pBRank.tier}
                  className={compact ? 'w-2.5 h-2.5 shrink-0' : 'w-3.5 h-3.5 shrink-0'}
                />
              )}
            </div>
            <div className="flex justify-start w-full">
              {renderRemainingBalls(rules.groupB, isTeamBTurn, compact, isPortraitStackedCenter)}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={gameRootRef}
      data-venue={activeVenue.id}
      data-layout-mode={layoutMode}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      className={`${
        isFullscreen ? 'fixed inset-0 z-50 h-[100dvh] w-screen' : 'h-[100dvh] w-screen relative'
      } text-zinc-100 flex flex-col overflow-hidden select-none ${activeVenue.backdropClass}`}
      style={{
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {/* Lightweight architectural venue scenery & ambient light behind the table (zero canvas blur) */}
      <VenueBackdropDecor venueId={activeVenue.id} />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background: `radial-gradient(ellipse 74% 58% at 50% 54%, ${activeVenue.ambientGlow} 0%, transparent 72%)`,
        }}
      />

      {/* Responsive Top HUD: Table-Centered Symmetrical Player Profile Bar */}
      {isMobileLandscape ? (
        <header
          data-testid="mobile-landscape-hud"
          className="relative z-20 h-[48px] px-2 bg-gradient-to-b from-[#161824] via-[#0d0f17] to-[#07080d] border-b border-amber-400/25 shadow-[0_8px_20px_rgba(0,0,0,0.72)] flex items-center shrink-0 overflow-hidden"
        >
          <div ref={hudLeftRef} className="shrink-0 flex items-center">
            <button
              type="button"
              aria-label={lang === 'id' ? 'Keluar ke Beranda' : 'Exit to Main Menu'}
              onClick={handleExitMatch}
              className="w-8 h-8 rounded-lg neu-btn-crimson flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            aria-hidden="true"
            style={{ width: `${8 + centeredHudGeom.leftSpacer}px` }}
            className="shrink-0"
          />

          {renderCenteredPlayerBar(true, true)}

          <div aria-hidden="true" className="flex-1 min-w-[8px]" />

          <div ref={hudRightRef} className="shrink-0 flex items-center">
            {renderSecondaryUtilityCluster(true)}
          </div>
        </header>
      ) : isMobilePortrait ? (
        <header
          data-testid="mobile-portrait-hud"
          className="relative z-20 px-2 py-1.5 bg-gradient-to-b from-[#161824] via-[#0d0f17] to-[#07080d] border-b border-amber-400/25 shadow-[0_10px_24px_rgba(0,0,0,0.75)] flex flex-col gap-1.5 shrink-0"
        >
          {/* Row 1: Exit + Centered Turn Status + Compact Utilities */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div ref={hudLeftRef} className="shrink-0 flex items-center">
              <button
                type="button"
                aria-label={lang === 'id' ? 'Keluar ke Beranda' : 'Exit to Main Menu'}
                onClick={handleExitMatch}
                className="w-8 h-8 rounded-xl neu-btn-crimson flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            </div>

            <span
              data-testid="turn-indicator"
              className={`text-[11px] font-bold truncate text-center flex-1 min-w-0 ${
                timeoutFlash || rules.foulReason
                  ? 'text-amber-300'
                  : rules.ballInHand
                    ? 'text-sky-300'
                    : 'text-[#e5d5b3]'
              }`}
            >
              {rules.ballInHand && !timeoutFlash && !rules.foulReason
                ? 'Ball in Hand'
                : activeStatusBanner}
            </span>

            <div ref={hudRightRef} className="shrink-0 flex items-center">
              {renderSecondaryUtilityCluster(true)}
            </div>
          </div>

          {/* Row 2: Symmetrical Table-Aligned Player Profile Bar */}
          <div className="w-full flex items-center justify-center">
            {renderCenteredPlayerBar(true, false)}
          </div>
        </header>
      ) : (
        /* Modern Luxury Mafia Broadcast Top HUD (Desktop: Table-Centered Symmetrical Bar) */
        <header
          data-testid="desktop-hud"
          className="relative z-20 px-3.5 py-1.5 bg-gradient-to-b from-[#161824] via-[#0d0f17] to-[#07080d] border-b border-amber-400/25 shadow-[0_12px_32px_rgba(0,0,0,0.78),inset_0_-1px_0_rgba(251,191,36,0.12)] flex items-center shrink-0"
        >
          <div ref={hudLeftRef} className="shrink-0 flex items-center">
            <button
              type="button"
              aria-label={lang === 'id' ? 'Keluar ke Beranda' : 'Exit to Main Menu'}
              onClick={handleExitMatch}
              className="w-10 h-10 rounded-xl neu-btn-crimson flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>

          <div
            aria-hidden="true"
            style={{ width: `${14 + centeredHudGeom.leftSpacer}px` }}
            className="shrink-0"
          />

          {renderCenteredPlayerBar(false, true)}

          <div aria-hidden="true" className="flex-1 min-w-[14px]" />

          <div ref={hudRightRef} className="shrink-0 flex items-center gap-2">
            {renderSecondaryUtilityCluster(false)}
            <SpinControl
              variant="compact"
              language={lang}
              spinX={spinX}
              spinY={spinY}
              disabled={!canShoot}
              onChange={handleSpinChangeWithSync}
            />
          </div>
        </header>
      )}

      {/* Portrait Mode Recommendation Strip (unobtrusive, dismissible, never overlaps table) */}
      {isMobilePortrait && !rotateHintDismissed && (
        <div
          data-testid="portrait-landscape-hint"
          className="relative z-20 mx-2 mt-1.5 px-2.5 py-1.5 rounded-xl bg-[#121521]/95 border border-amber-400/30 flex items-center justify-between gap-2 shrink-0 shadow-lg"
        >
          <div className="flex items-center gap-2 min-w-0">
            <RotateCw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="text-[11px] font-medium text-amber-100/90 leading-snug truncate">
              {t(lang, 'rotateToLandscapeHint')}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                audioEngine.playClick();
                void toggleFullscreen();
              }}
              className="px-2 py-1 rounded-lg bg-amber-400/20 border border-amber-400/45 text-[10px] font-bold text-amber-200 hover:bg-amber-400/30 transition-colors cursor-pointer whitespace-nowrap"
            >
              {t(lang, 'rotateToLandscapeAction')}
            </button>
            <button
              type="button"
              aria-label={lang === 'id' ? 'Tutup saran' : 'Dismiss tip'}
              onClick={() => setRotateHintDismissed(true)}
              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Playfield Viewport (>=85% unobstructed area) */}
      <main
        className={`relative z-10 flex-1 overflow-hidden ${
          isMobilePortrait
            ? 'flex flex-col items-stretch justify-between px-2 py-1.5 gap-1.5'
            : isMobileLandscape
              ? 'flex flex-row items-center justify-between px-1.5 py-1 gap-1.5'
              : 'flex flex-row items-center justify-between p-2 gap-2.5'
        }`}
      >
        {/* Left Control Rail (Mobile Landscape & Desktop) */}
        {!isMobilePortrait && (
          <div
            data-testid="left-controls-dock"
            className={`flex flex-col items-center justify-center z-10 shrink-0 ${
              isMobileLandscape ? 'gap-1.5 pl-0.5' : 'gap-2 pl-1'
            }`}
          >
            {isMobileLandscape && (
              <SpinControl
                variant="compact"
                language={lang}
                spinX={spinX}
                spinY={spinY}
                disabled={!canShoot}
                onChange={handleSpinChangeWithSync}
              />
            )}

            <div
              className={`flex flex-col items-center bg-[#0e1015]/95 border border-white/15 rounded-2xl shadow-2xl ${
                isMobileLandscape ? 'gap-1 p-1.5' : 'gap-1.5 p-2'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <button
                type="button"
                aria-label={lang === 'id' ? 'Geser Bidikan Kiri' : 'Aim Fine Left'}
                disabled={!canShoot}
                onPointerDown={() => startFineHold(-1)}
                onPointerUp={stopFineHold}
                onPointerLeave={stopFineHold}
                onPointerCancel={stopFineHold}
                className={`${
                  isMobileLandscape ? 'w-9 h-9' : 'w-8 h-8'
                } rounded-xl bg-[#181b24] border border-white/15 flex items-center justify-center text-zinc-200 hover:text-amber-300 hover:border-amber-400/50 disabled:opacity-40 transition-colors`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <div className="text-[9px] font-mono-tabular text-amber-300 font-bold leading-none py-0.5 min-w-[28px] text-center">
                {Math.round((((aimAngle * 180) / Math.PI) % 360 + 360) % 360)}°
              </div>
              <button
                type="button"
                aria-label={lang === 'id' ? 'Geser Bidikan Kanan' : 'Aim Fine Right'}
                disabled={!canShoot}
                onPointerDown={() => startFineHold(1)}
                onPointerUp={stopFineHold}
                onPointerLeave={stopFineHold}
                onPointerCancel={stopFineHold}
                className={`${
                  isMobileLandscape ? 'w-9 h-9' : 'w-8 h-8'
                } rounded-xl bg-[#181b24] border border-white/15 flex items-center justify-center text-zinc-200 hover:text-amber-300 hover:border-amber-400/50 disabled:opacity-40 transition-colors`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <span className="text-[8px] uppercase tracking-wider text-zinc-400 font-bold">
                Fine
              </span>
            </div>

            {isMobileLandscape && rules.ballInHand && !simulating && canShoot && (
              <span className="px-1.5 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/45 text-[8px] font-extrabold text-sky-200 tracking-wide uppercase">
                BIH
              </span>
            )}
          </div>
        )}

        {/* Center Billiard Table Canvas */}
        <div
          className={`flex-1 w-full flex items-center justify-center min-w-0 min-h-0 ${
            isMobilePortrait ? '' : 'h-full'
          }`}
        >
          <BilliardCanvas
            ballsRef={ballsRef}
            pendingEventsRef={pendingEventsRef}
            aimAngle={aimAngle}
            onAimChange={handleAimChange}
            power={power}
            spinX={spinX}
            spinY={spinY}
            canShoot={canShoot}
            isSimulating={simulating}
            ballInHand={rules.ballInHand}
            headstringOnly={rules.headstringOnly}
            currentGroup={currentSuit}
            isBreakShot={rules.isBreakShot}
            gameVariant={activeVariant}
            targetBallNumber={currentTargetNumber}
            showAiAimGuide={Boolean(aiPreview?.showGuide)}
            aiTargetBallId={aiPreview?.targetBallId ?? null}
            isBotTurn={isBotTurn}
            isOpponentTurn={Boolean(isOnline && !isMyActiveTurn && rules.phase !== 'gameover')}
            opponentAimAngle={opponentAim.angle}
            opponentAimPower={opponentAim.power}
            opponentCueId={activeCueId}
            opponentSpinX={opponentAim.spinX}
            opponentSpinY={opponentAim.spinY}
            opponentStrikeSeq={opponentAim.strikeSeq}
            equippedCueId={activeCueId}
            equippedTableId={activeTableId}
            equippedEffectId={activeEffectId}
            settings={settings}
            onPlaceCueBall={handlePlaceCueBall}
            onCueBallDrag={handleCueBallDrag}
            strikeFlashRef={strikeFlashRef}
            currentTurnLabel={rules.currentTurn}
            phaseLabel={rules.phase}
            pocketedObjectBalls={pocketedObjectBalls}
            isRanked={isOnlineRanked}
            layoutMode={layoutMode}
            onTableBoundsChange={handleTableBoundsChange}
          />
        </div>

        {/* Right Perimeter Power Bar (Mobile Landscape & Desktop) */}
        {!isMobilePortrait && (
          <div
            data-testid="right-controls-dock"
            className={`flex items-center z-10 shrink-0 ${isMobileLandscape ? 'pr-0.5' : 'pr-1'}`}
          >
            <PowerBar
              disabled={!canShoot}
              power={power}
              layoutMode={layoutMode}
              onPowerChange={handlePowerChangeWithSync}
              onShoot={handleShoot}
            />
          </div>
        )}

        {/* Ergonomic Bottom Thumb Dock (Mobile Portrait Only) */}
        {isMobilePortrait && (
          <div
            data-testid="portrait-bottom-dock"
            className="w-full flex items-end justify-between gap-1.5 min-[360px]:gap-2 px-1 pb-1 shrink-0 z-10 min-w-0"
          >
            <div className="flex flex-col items-start gap-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-zinc-300 px-0.5 min-w-0 max-w-full">
                <span className="truncate max-w-[110px] min-[360px]:max-w-[140px] text-amber-200">{activeCueLabel}</span>
                {rules.ballInHand && !simulating && canShoot && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/45 text-[9px] font-bold text-sky-200 shrink-0">
                    Ball in Hand
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 min-[360px]:gap-2">
                <SpinControl
                  variant="compact"
                  language={lang}
                  spinX={spinX}
                  spinY={spinY}
                  disabled={!canShoot}
                  onChange={handleSpinChangeWithSync}
                />

                <div className="flex items-center gap-1 min-[360px]:gap-1.5 bg-[#0e1015]/95 border border-white/15 rounded-2xl px-1.5 min-[360px]:px-2.5 py-1 min-[360px]:py-1.5 shadow-2xl">
                  <Crosshair className="w-3 h-3 min-[360px]:w-3.5 min-[360px]:h-3.5 text-amber-300 shrink-0 hidden min-[350px]:block" />
                  <button
                    type="button"
                    aria-label={lang === 'id' ? 'Geser Bidikan Kiri' : 'Aim Fine Left'}
                    disabled={!canShoot}
                    onPointerDown={() => startFineHold(-1)}
                    onPointerUp={stopFineHold}
                    onPointerLeave={stopFineHold}
                    onPointerCancel={stopFineHold}
                    className="w-8 h-8 min-[360px]:w-9 min-[360px]:h-9 rounded-xl bg-[#181b24] border border-white/15 flex items-center justify-center text-zinc-200 hover:text-amber-300 hover:border-amber-400/50 disabled:opacity-40 transition-colors shrink-0"
                  >
                    <Minus className="w-3.5 h-3.5 min-[360px]:w-4 min-[360px]:h-4" />
                  </button>
                  <div className="text-[10px] font-mono-tabular text-amber-300 font-bold leading-none min-w-[26px] min-[360px]:min-w-[30px] text-center">
                    {Math.round((((aimAngle * 180) / Math.PI) % 360 + 360) % 360)}°
                  </div>
                  <button
                    type="button"
                    aria-label={lang === 'id' ? 'Geser Bidikan Kanan' : 'Aim Fine Right'}
                    disabled={!canShoot}
                    onPointerDown={() => startFineHold(1)}
                    onPointerUp={stopFineHold}
                    onPointerLeave={stopFineHold}
                    onPointerCancel={stopFineHold}
                    className="w-8 h-8 min-[360px]:w-9 min-[360px]:h-9 rounded-xl bg-[#181b24] border border-white/15 flex items-center justify-center text-zinc-200 hover:text-amber-300 hover:border-amber-400/50 disabled:opacity-40 transition-colors shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 min-[360px]:w-4 min-[360px]:h-4" />
                  </button>
                </div>
              </div>
            </div>

            <PowerBar
              disabled={!canShoot}
              power={power}
              layoutMode="mobile-portrait"
              onPowerChange={handlePowerChangeWithSync}
              onShoot={handleShoot}
            />
          </div>
        )}

        {/* Non-intrusive Ranked Referee Error / Sync Toast Banner */}
        {isOnlineRanked && (rankedError || rankedSyncBannerVisible) && !resultSummary && (
          <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1.5 max-w-[92vw] sm:max-w-lg">
            {rankedSyncBannerVisible && (
              <div
                data-testid="ranked-referee-syncing"
                className="px-3 py-1 rounded-full bg-[#101219]/95 border border-sky-400/40 text-[11px] font-bold text-sky-200 shadow-lg"
              >
                {isRankedBotTurn ? t(lang, 'rankedBotThinking') : t(lang, 'rankedRefereeSyncing')}
              </div>
            )}
            {rankedError && (
              <div
                data-testid="ranked-referee-error"
                className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-red-950/95 border border-red-400/50 text-xs font-semibold text-red-100 shadow-xl"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" />
                <span>{rankedError}</span>
                {hasFailedRankedShot && (
                  <button
                    type="button"
                    data-testid="ranked-retry-shot-btn"
                    onClick={handleRetryRankedShot}
                    disabled={rankedSyncing}
                    className="px-2.5 py-1 rounded-lg bg-amber-400 text-zinc-950 font-extrabold text-[11px] hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
                  >
                    {t(lang, 'rankedRetryShot')}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="ranked-resync-btn"
                  onClick={() => void handleResyncRankedTable()}
                  disabled={rankedSyncing}
                  className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-zinc-100 font-bold text-[11px] hover:bg-white/20 disabled:opacity-50 cursor-pointer"
                >
                  {t(lang, 'rankedResync')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    failedRankedShotRef.current = null;
                    setHasFailedRankedShot(false);
                    setRankedError(null);
                  }}
                  className="ml-0.5 text-red-200 hover:text-white cursor-pointer"
                  aria-label="Dismiss ranked referee notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* In-Game Controls Guide Popover (zero backdrop-blur) */}
        {controlsGuideOpen && (
          <div className="animate-popover-in absolute top-2 right-2 sm:right-3 z-30 w-[min(18rem,calc(100vw-1rem))] sm:w-80">
            <div className="liquid-metal-border w-full max-h-[calc(100dvh-70px)] overflow-y-auto bg-[#101219] text-zinc-100 shadow-2xl rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-extrabold text-zinc-100">
                  {t(lang, 'controlsGuideTitle')}
                </span>
                <button
                  type="button"
                  onClick={() => setControlsGuideOpen(false)}
                  className="text-xs font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  {lang === 'id' ? 'Tutup' : 'Done'}
                </button>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                {t(lang, 'controlsTouchMouse')}
              </p>
              <div className="space-y-1.5 pt-1 text-[11px]">
                <div className="flex items-center justify-between bg-[#0b0c10] border border-white/10 rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-300 font-semibold">{t(lang, 'keyAimLeft')}</span>
                  <span className="font-mono-tabular font-bold text-zinc-100">
                    {formatKeyLabel(bindings.aimLeft)}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-[#0b0c10] border border-white/10 rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-300 font-semibold">{t(lang, 'keyAimRight')}</span>
                  <span className="font-mono-tabular font-bold text-zinc-100">
                    {formatKeyLabel(bindings.aimRight)}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-[#0b0c10] border border-white/10 rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-300 font-semibold">{t(lang, 'keyPowerUp')}</span>
                  <span className="font-mono-tabular font-bold text-zinc-100">
                    {formatKeyLabel(bindings.powerUp)}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-[#0b0c10] border border-white/10 rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-300 font-semibold">{t(lang, 'keyPowerDown')}</span>
                  <span className="font-mono-tabular font-bold text-zinc-100">
                    {formatKeyLabel(bindings.powerDown)}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-amber-500/15 rounded-lg px-2.5 py-1.5 border border-amber-400/40">
                  <span className="text-amber-200 font-semibold">{t(lang, 'keyShoot')}</span>
                  <span className="font-mono-tabular font-bold text-amber-300">
                    {formatKeyLabel(bindings.shoot)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* In-Game Quick Match Settings Popover (zero backdrop-blur) */}
        {matchSettingsOpen && (
          <div className="animate-popover-in absolute top-2 right-2 sm:right-3 z-30 w-[min(18rem,calc(100vw-1rem))] sm:w-80">
            <div
              data-testid="ingame-settings-popover"
              className="liquid-metal-border w-full max-h-[calc(100dvh-70px)] overflow-y-auto bg-[#101219] text-zinc-100 shadow-2xl rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-extrabold text-zinc-100">
                  {t(lang, 'matchSettingsTitle')}
                </span>
                <button
                  type="button"
                  onClick={() => setMatchSettingsOpen(false)}
                  className="text-xs font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  {lang === 'id' ? 'Selesai' : 'Done'}
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300 font-semibold">{t(lang, 'controlSensitivity')}</span>
                  <span className="font-mono-tabular text-amber-300 font-bold">
                    {settings.sensitivity.toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.4"
                  max="2.0"
                  step="0.1"
                  value={settings.sensitivity}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, sensitivity: parseFloat(e.target.value) })
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <span className="text-[11px] text-zinc-300 font-semibold">{t(lang, 'aimGuide')}</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, aimGuide: 'standard' })}
                    className={`py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                      (settings.aimGuide || 'pro') === 'standard'
                        ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                        : 'bg-[#0b0c10] border-white/10 text-zinc-400'
                    }`}
                  >
                    {t(lang, 'aimGuideStandard')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, aimGuide: 'pro' })}
                    className={`py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                      (settings.aimGuide || 'pro') === 'pro'
                        ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                        : 'bg-[#0b0c10] border-white/10 text-zinc-400'
                    }`}
                  >
                    {t(lang, 'aimGuidePro')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, sfxEnabled: !settings.sfxEnabled })}
                  className={`py-1.5 px-2 rounded-lg font-bold border transition-colors cursor-pointer ${
                    settings.sfxEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                      : 'bg-[#0b0c10] border-white/10 text-zinc-400'
                  }`}
                >
                  {t(lang, 'soundEffects')}: {settings.sfxEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ ...settings, vibrationEnabled: !settings.vibrationEnabled })
                  }
                  className={`py-1.5 px-2 rounded-lg font-bold border transition-colors cursor-pointer ${
                    settings.vibrationEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                      : 'bg-[#0b0c10] border-white/10 text-zinc-400'
                  }`}
                >
                  {t(lang, 'vibration')}: {settings.vibrationEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              {(isMobileLandscape || isMobilePortrait) && (
                <div className="pt-2 border-t border-white/10 grid grid-cols-2 gap-1.5 text-[11px]">
                  <button
                    type="button"
                    data-testid="controls-guide-btn"
                    onClick={() => {
                      audioEngine.playClick();
                      setMatchSettingsOpen(false);
                      setControlsGuideOpen(true);
                    }}
                    className="py-1.5 px-2 rounded-lg font-bold border border-white/10 bg-[#0b0c10] text-zinc-200 hover:border-amber-400/40 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-amber-300" />
                    <span>{t(lang, 'controlsGuideTitle')}</span>
                  </button>

                  {!isOnline && onQuickEquip && (
                    <button
                      type="button"
                      data-testid="ingame-customizer-btn"
                      onClick={() => {
                        audioEngine.playClick();
                        setMatchSettingsOpen(false);
                        setCustomizerOpen(true);
                      }}
                      className="py-1.5 px-2 rounded-lg font-bold border border-white/10 bg-[#0b0c10] text-zinc-200 hover:border-amber-400/40 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Palette className="w-3.5 h-3.5 text-amber-300" />
                      <span>{lang === 'id' ? 'Meja & Stik' : 'Table & Cue'}</span>
                    </button>
                  )}

                  {!isOnline && (
                    <button
                      type="button"
                      data-testid="rerack-btn"
                      onClick={() => {
                        setMatchSettingsOpen(false);
                        resetPracticeMatch();
                      }}
                      className="py-1.5 px-2 rounded-lg font-bold border border-white/10 bg-[#0b0c10] text-amber-300 hover:border-amber-400/40 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{lang === 'id' ? 'Susun Ulang' : 'Rerack'}</span>
                    </button>
                  )}

                  {!isOnline && subMode === 'solo' && (
                    <button
                      type="button"
                      data-testid="finish-practice-btn"
                      onClick={() => {
                        setMatchSettingsOpen(false);
                        handleFinishSoloPractice();
                      }}
                      className="py-1.5 px-2 rounded-lg font-bold border border-emerald-400/35 bg-emerald-500/15 text-emerald-200 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>{t(lang, 'finishPractice')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Live In-Game Table, Cue & Venue Customizer Popover (only owned items selectable) */}
        {!isOnline && customizerOpen && onQuickEquip && (
          <div className="animate-popover-in absolute top-2 right-2 sm:right-3 z-30 w-[min(18rem,calc(100vw-1rem))] sm:w-80">
            <div className="liquid-metal-border w-full max-h-[calc(100dvh-70px)] overflow-y-auto bg-[#101219] text-zinc-100 shadow-2xl rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-extrabold text-zinc-100">
                  {lang === 'id' ? 'Meja, Stik & Suasana' : 'Table, Cue & Venue'}
                </span>
                <button
                  type="button"
                  onClick={() => setCustomizerOpen(false)}
                  className="text-[11px] font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  {lang === 'id' ? 'Selesai' : 'Done'}
                </button>
              </div>
              <div className="space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                  {lang === 'id' ? 'Meja Dimiliki' : 'Owned Tables'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ownedTables.map((tbl) => (
                    <button
                      key={tbl.id}
                      type="button"
                      data-selected={profile.equippedTable === tbl.id ? 'true' : 'false'}
                      onClick={() => onQuickEquip(tbl.id)}
                      className="zenn-option-card px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-white/25 shrink-0"
                        style={{ backgroundColor: tbl.primaryColor }}
                      />
                      <span>{tbl.name}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                  {lang === 'id' ? 'Stik Dimiliki' : 'Owned Cues'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ownedCues.map((cue) => (
                    <button
                      key={cue.id}
                      type="button"
                      data-selected={profile.equippedCue === cue.id ? 'true' : 'false'}
                      onClick={() => onQuickEquip(cue.id)}
                      className="zenn-option-card px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                    >
                      {cue.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                  {t(lang, 'venue')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ownedVenues.map((ven) => (
                    <button
                      key={ven.id}
                      type="button"
                      data-selected={(profile.equippedVenue || 'venue_billiard_cafe') === ven.id ? 'true' : 'false'}
                      onClick={() => onQuickEquip(ven.id)}
                      className="zenn-option-card px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-white/25 shrink-0"
                        style={{ backgroundColor: ven.accentColor }}
                      />
                      <span>{ven.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Non-Intrusive Self Reaction / Speech Bubble (Anchored cleanly under Team A HUD) */}
        {selfBubble && (
          <div
            data-testid="self-chat-bubble"
            className="animate-reaction-bubble-in absolute top-2 left-3 z-30 bg-[#101219] border border-amber-400/50 text-zinc-100 rounded-2xl px-3 py-1.5 shadow-[0_12px_28px_rgba(0,0,0,0.72)] max-w-[220px] pointer-events-none"
          >
            <div className="text-[9px] font-black uppercase tracking-wider text-amber-300 truncate">
              {selfBubble.senderName}
            </div>
            <div className="text-xs sm:text-sm font-semibold text-[#f8f5ee] flex items-center gap-1.5 leading-snug">
              {selfBubble.emote && <span className="text-lg leading-none">{selfBubble.emote}</span>}
              {selfBubble.text && <span>{selfBubble.text}</span>}
            </div>
          </div>
        )}

        {/* Non-Intrusive Opponent Reaction / Speech Bubble (Anchored cleanly under Team B HUD) */}
        {opponentBubble && !chatOpen && (
          <div
            data-testid="opponent-chat-bubble"
            className="animate-reaction-bubble-in absolute top-2 right-3 z-30 bg-[#141016] border border-rose-400/50 text-zinc-100 rounded-2xl px-3 py-1.5 shadow-[0_12px_28px_rgba(0,0,0,0.72)] max-w-[220px] pointer-events-none text-right"
          >
            <div className="text-[9px] font-black uppercase tracking-wider text-rose-300 truncate">
              {opponentBubble.senderName}
            </div>
            <div className="text-xs sm:text-sm font-semibold text-[#f8f5ee] inline-flex items-center justify-end gap-1.5 leading-snug">
              {opponentBubble.text && <span>{opponentBubble.text}</span>}
              {opponentBubble.emote && <span className="text-lg leading-none">{opponentBubble.emote}</span>}
            </div>
          </div>
        )}

        {/* VS Roulette Spin Intro Overlay for Online Matches (zero backdrop-blur over canvas) */}
        {showVsBanner && onlineMatch && (
          <div className="absolute inset-0 z-40 bg-black/85 flex items-center justify-center p-4 pointer-events-none">
            <MatchmakingSpinStage
              title={
                onlineMatch.gameMode === 'online_ranked'
                  ? t(lang, 'rankedMatchTitle')
                  : lang === 'id'
                    ? 'Meja Pertandingan'
                    : 'Zenn Club Table'
              }
              variant={activeVariant}
              potAmount={potAmount}
              language={lang}
              phase="locking"
              player={{
                uid: pAInfo.uid,
                username: pAInfo.username,
                avatar: pAInfo.avatar,
                customAvatarUrl: pAInfo.customAvatarUrl,
                level: pAInfo.level,
              }}
              playerPartner={pA2Info}
              opponent={pBInfo}
              opponentPartner={pB2Info}
            />
          </div>
        )}

        {/* Compact Top-Right Corner Emoji & Quick Chat Popover (Available in ALL modes, zero backdrop-blur) */}
        {chatOpen && (
          <div className="animate-popover-in absolute top-2 right-2 sm:right-3 z-30 w-[min(18.5rem,calc(100vw-1rem))] sm:w-[296px]">
            <div
              data-testid="match-chat-popover"
              className="liquid-metal-border w-full max-h-[calc(100dvh-70px)] overflow-y-auto bg-[#101219] text-zinc-100 rounded-2xl p-3 shadow-[0_20px_48px_rgba(0,0,0,0.85)] space-y-2.5"
            >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
              <span className="text-xs font-display font-black tracking-wide text-[#f8f5ee] truncate">
                {t(lang, 'reactionsChatTitle')}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="mute-chat-btn"
                  onClick={() => setChatMuted((m) => !m)}
                  className={`text-[10px] px-2 py-0.5 rounded-lg font-bold transition-colors cursor-pointer ${
                    chatMuted
                      ? 'bg-red-700 text-white'
                      : 'bg-[#1a1d26] hover:bg-[#232734] text-zinc-200 border border-white/10'
                  }`}
                >
                  {chatMuted ? t(lang, 'unmuteChat') : t(lang, 'muteChat')}
                </button>
                <button
                  type="button"
                  aria-label={lang === 'id' ? 'Tutup' : 'Close'}
                  onClick={() => setChatOpen(false)}
                  className="p-1 rounded-lg bg-[#1a1d26] hover:bg-[#252936] text-zinc-400 hover:text-zinc-100 border border-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Segmented Tab Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#090a0f] border border-white/10">
              <button
                type="button"
                data-testid="chat-tab-emoji"
                onClick={() => setChatTab('emoji')}
                className={`py-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  chatTab === 'emoji'
                    ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Smile className="w-3.5 h-3.5" />
                <span>{t(lang, 'chatTabEmoji')}</span>
              </button>
              <button
                type="button"
                data-testid="chat-tab-phrases"
                onClick={() => setChatTab('chat')}
                className={`py-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  chatTab === 'chat'
                    ? 'bg-amber-400/20 text-amber-300 border border-amber-400/45'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>{t(lang, 'chatTabPhrases')}</span>
              </button>
            </div>

            {chatTab === 'emoji' ? (
              <div className="grid grid-cols-4 gap-1.5">
                {BILLIARD_EMOTES.map((em) => (
                  <button
                    key={em}
                    type="button"
                    aria-label={`Send ${em}`}
                    onClick={() => {
                      sendChat('', em);
                      setChatOpen(false);
                    }}
                    className="py-2 rounded-xl bg-[#161923] hover:bg-amber-400/15 border border-white/10 hover:border-amber-400/45 text-xl transition-all active:scale-95 cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  {QUICK_CHAT_PAIRS.map((pair) => {
                    const phrase = lang === 'id' ? pair.id : pair.en;
                    return (
                      <button
                        key={pair.en}
                        type="button"
                        onClick={() => {
                          sendChat(phrase);
                          setChatOpen(false);
                        }}
                        className="px-2 py-1.5 rounded-lg bg-[#0b0c10] hover:bg-[#191d28] border border-white/10 hover:border-amber-400/40 text-[11px] font-semibold text-zinc-200 truncate text-left transition-colors cursor-pointer"
                      >
                        {phrase}
                      </button>
                    );
                  })}
                </div>

                {chatHistory.length > 0 && (
                  <div className="max-h-20 overflow-y-auto space-y-1 text-[11px] bg-[#08090d] border border-white/10 rounded-lg p-2">
                    {chatHistory.slice(-5).map((c, i) => (
                      <div key={`${c.timestamp}-${i}`} className="text-zinc-200 leading-tight">
                        <span className="font-bold text-amber-300">{c.senderName}: </span>
                        <span>
                          {c.emote} {c.text}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatInput.trim()) return;
                    sendChat(chatInput.trim());
                    setChatInput('');
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    maxLength={64}
                    placeholder={lang === 'id' ? 'Tulis pesan...' : 'Say something...'}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0b0c10] border border-white/12 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="submit"
                    aria-label="Send message"
                    className="px-2.5 py-1.5 rounded-lg neu-btn-gold cursor-pointer shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            )}
            </div>
          </div>
        )}
      </main>

      {/* Match Result Modal */}
      {resultSummary && (
        <MatchResultModal
          result={resultSummary}
          language={lang}
          onRetrySettlement={() => {
            if (activeSettlementRetryRef.current) {
              void activeSettlementRetryRef.current();
            }
          }}
          onRematch={() => {
            if (!isOnline) {
              resetPracticeMatch();
            } else if (onlineMatch?.realtimeSync) {
              void requestSupabaseRematch(onlineMatch.matchId, profile.uid);
              setResultSummary((prev) =>
                prev ? { ...prev, rematchRequestedByYou: true, rematchStatus: 'requested' } : prev,
              );
            } else if (isOnlineBotMatch && onlineMatch?.gameMode === 'quick_match') {
              resetPracticeMatch();
            }
          }}
          onAcceptRematch={
            isOnline && onlineMatch?.realtimeSync
              ? () => {
                  const activeDoc = realtimeMatchDocRef.current;
                  if (activeDoc) {
                    void respondSupabaseRematch(activeDoc, true).then(async (nextMatchId) => {
                      if (!nextMatchId) return;
                      const loaded = await loadSupabaseMatch(nextMatchId).catch(() => null);
                      if (!loaded) return;
                      const placement = resolveViewerPlacementById({
                        currentUserId: profileRef.current.uid,
                        playerAId: loaded.playerA,
                        playerA2Id: loaded.playerA2,
                        playerBId: loaded.playerB,
                        playerB2Id: loaded.playerB2,
                        fallbackSlot: 'B',
                        fallbackSeat: 1,
                      });
                      onOnlineMatchUpdateRef.current?.({
                        matchId: loaded.matchId,
                        roomId: onlineMatch.roomId,
                        gameMode: 'private_room',
                        matchFormat: loaded.matchFormat || '1v1',
                        entryFee: loaded.entryFee || 0,
                        yourSlot: placement.slot,
                        yourSeatIndex: placement.seatIndex,
                        reconnectToken: '',
                        seq: loaded.seq,
                        simulating: false,
                        balls: loaded.balls,
                        rules: loaded.rules,
                        turnDeadlineAt: loaded.rules.turnDeadlineAt ?? Date.now() + TURN_DURATION_MS + 1800,
                        realtimeSync: true,
                        realtimeRoomCode: onlineMatch.realtimeRoomCode,
                        playerA: loaded.playerAInfo,
                        playerB: loaded.playerBInfo,
                        ...(loaded.playerA2Info ? { playerA2: loaded.playerA2Info } : {}),
                        ...(loaded.playerB2Info ? { playerB2: loaded.playerB2Info } : {}),
                      });
                    });
                  }
                  setResultSummary((prev) =>
                    prev ? { ...prev, rematchRequestedByYou: true, rematchStatus: 'requested' } : prev,
                  );
                }
              : undefined
          }
          onDeclineRematch={
            isOnline && onlineMatch?.realtimeSync
              ? () => {
                  if (realtimeMatchDocRef.current) {
                    void respondSupabaseRematch(realtimeMatchDocRef.current, false);
                  }
                  setResultSummary((prev) =>
                    prev ? { ...prev, rematchRequestedByOpponent: false, rematchStatus: 'declined' } : prev,
                  );
                }
              : undefined
          }
          onFindRankedMatch={
            onlineMatch?.gameMode === 'online_ranked'
              ? () => {
                  (onPlayAgainRanked || onExitToMenu)();
                }
              : undefined
          }
          onBackHome={() => {
            if (onlineMatch?.matchId) {
              clearSupabaseMatchCache(onlineMatch.matchId);
            }
            onExitToMenu();
          }}
          onInviteFriend={isOnline ? onInviteFriendFromResult : undefined}
        />
      )}
    </div>
  );
};
