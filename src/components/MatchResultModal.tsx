import React from 'react';
import { AlertTriangle, Check, Clock, Coins, Home, Loader2, RotateCcw, ShieldAlert, Trophy, UserPlus, X } from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import { resolveMatchOutcomeByIdentity, stripVictoryToneForLoser } from '../game/matchResult.ts';
import { getNextRankStep, getRankFromPoints } from '../game/rank.ts';
import type { PlayerSlot } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { RankBadge } from './RankBadge.tsx';

export type SettlementStatus = 'offline' | 'settling' | 'settled' | 'failed';

export interface MatchResultSummary {
  isPractice: boolean;
  isLocalPassPlay?: boolean;
  isRanked?: boolean;
  settlementStatus?: SettlementStatus;
  settlementError?: string;
  retryingSettlement?: boolean;
  rankedSettlementPaused?: boolean;
  rankedSettlementNote?: string;
  rankDelta?: number;
  rpBefore?: number;
  newRankPoints?: number;
  rpReason?: string;
  matchFormat?: '1v1' | '2v2';
  winnerId?: string | null;
  viewerUid?: string;
  winnerVerificationStatus?: 'verified' | 'pending';
  winnerSlot: PlayerSlot | null;
  yourSlot: PlayerSlot | null;
  winReason: string;
  durationSec: number;
  playerA: {
    uid: string;
    username: string;
    avatar: string;
    customAvatarUrl?: string;
    frame: string;
    shots: number;
    potted: number;
  };
  playerB: {
    uid: string;
    username: string;
    avatar: string;
    customAvatarUrl?: string;
    frame: string;
    shots: number;
    potted: number;
  };
  playerA2?: { uid: string; username: string; avatar: string; customAvatarUrl?: string; frame: string };
  playerB2?: { uid: string; username: string; avatar: string; customAvatarUrl?: string; frame: string };
  xpEarned: number;
  coinsEarned: number;
  baseCoinsEarned?: number;
  betCoinsWon?: number;
  ratingDelta: number;
  rematchRequestedByOpponent: boolean;
  rematchRequestedByYou: boolean;
  rematchStatus?: 'idle' | 'requested' | 'incoming' | 'accepted' | 'declined' | 'expired';
}

interface MatchResultModalProps {
  result: MatchResultSummary;
  language?: Language;
  onRetrySettlement?: () => void;
  onRematch: () => void;
  onFindRankedMatch?: () => void;
  onAcceptRematch?: () => void;
  onDeclineRematch?: () => void;
  onBackHome: () => void;
  onInviteFriend?: () => void;
}

export const MatchResultModal: React.FC<MatchResultModalProps> = ({
  result,
  language = 'en',
  onRetrySettlement,
  onRematch,
  onFindRankedMatch,
  onAcceptRematch,
  onDeclineRematch,
  onBackHome,
  onInviteFriend,
}) => {
  const is2v2 = result.matchFormat === '2v2' || Boolean(result.playerA2 || result.playerB2);
  const isId = language === 'id';

  const safePlayerA = result.playerA || {
    uid: 'a',
    username: 'Player A',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    shots: 0,
    potted: 0,
  };
  const safePlayerB = result.playerB || {
    uid: 'b',
    username: 'Player B',
    avatar: 'avatar_royale',
    frame: 'frame_bronze',
    shots: 0,
    potted: 0,
  };

  const outcome = resolveMatchOutcomeByIdentity({
    currentUserId: result.viewerUid,
    winnerId: result.winnerId,
    winningTeam: result.winnerSlot,
    playerAId: safePlayerA.uid,
    playerA2Id: result.playerA2?.uid,
    playerBId: safePlayerB.uid,
    playerB2Id: result.playerB2?.uid,
    isLocalPassPlay: result.isLocalPassPlay,
    requireVerifiedWinnerId:
      !result.isLocalPassPlay &&
      (result.winnerVerificationStatus === 'pending' || result.winnerSlot === null),
  });

  const isPending = outcome.status === 'pending';
  const isSettling = result.settlementStatus === 'settling';
  const isSettlementFailed = result.settlementStatus === 'failed';
  const isRewardPending = isPending || isSettling || isSettlementFailed;
  const youWon = outcome.status === 'win';
  const youLost = outcome.status === 'lose';
  const isLocalPass = outcome.status === 'local_pass';

  const effectiveWinningSlot = outcome.winningTeam;
  const winnerName =
    effectiveWinningSlot === 'A'
      ? result.playerA2
        ? `${safePlayerA.username} & ${result.playerA2.username}`
        : safePlayerA.username
      : effectiveWinningSlot === 'B'
        ? result.playerB2
          ? `${safePlayerB.username} & ${result.playerB2.username}`
          : safePlayerB.username
        : '';

  const isIncomingRematch =
    !result.isPractice &&
    (result.rematchStatus === 'incoming' || (result.rematchRequestedByOpponent && !result.rematchRequestedByYou));
  const isWaitingRematch =
    !result.isPractice && (result.rematchStatus === 'requested' || result.rematchRequestedByYou);

  const rankDelta = result.rankDelta ?? 0;
  const safeCoinsEarned = Number.isFinite(result.coinsEarned) ? Math.max(0, Math.floor(result.coinsEarned)) : 0;
  const safeBaseCoins =
    typeof result.baseCoinsEarned === 'number' && Number.isFinite(result.baseCoinsEarned)
      ? Math.max(0, Math.floor(result.baseCoinsEarned))
      : undefined;
  const safeBetPot =
    typeof result.betCoinsWon === 'number' && Number.isFinite(result.betCoinsWon)
      ? Math.max(0, Math.floor(result.betCoinsWon))
      : 0;
  const safeDurationSec = Number.isFinite(result.durationSec) ? Math.max(0, result.durationSec) : 0;

  const eyebrowLabel = youWon
    ? t(language, 'congratulations')
    : isPending
      ? t(language, 'syncingResult')
      : t(language, 'matchComplete');

  const mainTitle = youWon
    ? t(language, 'youWinTitle')
    : youLost
      ? t(language, 'youLoseTitle')
      : isPending
        ? t(language, 'matchComplete')
        : `${winnerName} ${isId ? 'Menang' : 'Wins'}`;

  const loserDetail = stripVictoryToneForLoser(result.winReason);
  const subtitleText = youWon
    ? t(language, 'youWon')
    : youLost
      ? t(language, 'betterLuckNextTime')
      : isPending
        ? t(language, 'verifyingWinner')
        : result.winReason || t(language, 'matchComplete');

  return (
    <div className="fixed inset-0 z-50 bg-black/82 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        data-testid="match-result-modal"
        data-outcome={outcome.status}
        data-settlement-status={result.settlementStatus || 'offline'}
        aria-label={mainTitle}
        className="w-full max-w-lg zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        <div className="zenn-modal-body px-3.5 sm:px-6 py-4 sm:py-5 space-y-3.5 sm:space-y-4">
          <div className="text-center space-y-1.5">
            <div
              className={`inline-flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-2xl neu-inset border mb-1 ${
                youWon
                  ? 'border-amber-400/50 text-amber-300 bg-amber-500/10'
                  : youLost
                    ? 'border-rose-400/40 text-rose-300 bg-rose-500/10'
                    : isPending
                      ? 'border-sky-400/35 text-sky-300'
                      : 'border-amber-400/35 text-amber-300'
              }`}
            >
              {youLost ? (
                <ShieldAlert className="w-5 h-5 sm:w-6 sm:h-6" />
              ) : isPending ? (
                <Loader2 className="w-5 h-5 sm:w-6 sm:h-6 animate-spin" />
              ) : (
                <Trophy className="w-5 h-5 sm:w-6 sm:h-6" />
              )}
            </div>

            <div
              data-testid="match-result-heading"
              className={`text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.18em] ${
                youWon
                  ? 'text-amber-300'
                  : youLost
                    ? 'text-rose-300/90'
                    : isPending
                      ? 'text-sky-300'
                      : 'text-zinc-400'
              }`}
            >
              {eyebrowLabel}
            </div>

            <h2
              data-testid="match-result-title"
              className={`font-display text-xl sm:text-3xl font-black tracking-tight ${
                youWon
                  ? 'text-amber-200'
                  : youLost
                    ? 'text-rose-200'
                    : 'text-[#f4f1ea]'
              }`}
            >
              {mainTitle}
            </h2>

            <p data-testid="match-result-subtitle" className="text-xs sm:text-sm font-medium text-[#a69a87]">
              {subtitleText}
            </p>

            {youLost && loserDetail && (
              <p className="text-[11px] text-[#8d8272]">{loserDetail}</p>
            )}

            {outcome.verified && winnerName && !isLocalPass && (
              <div
                data-testid="match-winner-banner"
                className="inline-flex flex-wrap items-center justify-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/10 border border-amber-400/35 text-xs font-semibold text-amber-100 mt-1 max-w-full"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="text-[#c5b9a6]">{t(language, 'winnerLabel')}:</span>
                <span className="font-extrabold text-amber-200 truncate max-w-[210px] sm:max-w-[260px]">{winnerName}</span>
              </div>
            )}
          </div>

          {/* Authoritative Backend Settlement Pending / Failed States */}
          {!result.isPractice && isSettling && (
            <div
              data-testid="settlement-pending-banner"
              className="p-3 rounded-2xl bg-sky-950/35 border border-sky-400/35 flex items-center gap-3 text-left"
            >
              <Loader2 className="w-4 h-4 text-sky-300 animate-spin shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-sky-200">
                  {t(language, 'settlingRewardsTitle')}
                </div>
                <p className="text-[11px] text-sky-100/80 leading-snug">
                  {t(language, 'settlingRewardsDesc')}
                </p>
              </div>
            </div>
          )}

          {!result.isPractice && isSettlementFailed && (
            <div
              data-testid="settlement-failed-banner"
              className="p-3 rounded-2xl bg-rose-950/40 border border-rose-400/45 space-y-2 text-left"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-extrabold text-rose-200">
                    {t(language, 'settlementFailedTitle')}
                  </div>
                  <p className="text-[11px] text-rose-100/85 leading-snug break-words">
                    {result.settlementError || t(language, 'settlementFailedDesc')}
                  </p>
                </div>
              </div>
              {onRetrySettlement && (
                <button
                  type="button"
                  data-testid="retry-settlement-btn"
                  disabled={Boolean(result.retryingSettlement)}
                  onClick={() => {
                    audioEngine.playClick();
                    onRetrySettlement();
                  }}
                  className="w-full py-2 px-3 rounded-xl neu-btn-gold text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  {result.retryingSettlement ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  <span>{t(language, 'retrySettlementBtn')}</span>
                </button>
              )}
            </div>
          )}

          {/* Ranked RP summary when finishing an online Ranked match */}
          {result.isRanked && result.rankedSettlementPaused && !isSettling && !isSettlementFailed ? (
            <div
              data-testid="ranked-settlement-paused-banner"
              className="p-3 rounded-2xl bg-amber-950/40 border border-amber-400/40 text-xs text-amber-100 space-y-1"
            >
              <div className="font-extrabold text-amber-300 uppercase tracking-wide text-[11px]">
                {isId ? 'Settlement RP Ranked Dijeda' : 'Ranked RP Settlement Paused'}
              </div>
              <p className="text-[11px] leading-relaxed text-amber-100/90">
                {result.rankedSettlementNote ||
                  (isId
                    ? 'Skor akhir tersimpan, tetapi perubahan RP Ranked membutuhkan verifikasi fisika tembakan di server.'
                    : 'Match finished, but Ranked RP changes require server-side shot physics verification.')}
              </p>
            </div>
          ) : (
            result.isRanked &&
            !isRewardPending &&
            typeof result.newRankPoints === 'number' && (() => {
              const afterRank = getRankFromPoints(result.newRankPoints);
              const nextStep = getNextRankStep(result.newRankPoints);
              const rpBeforeVal = typeof result.rpBefore === 'number' ? result.rpBefore : Math.max(0, result.newRankPoints - rankDelta);
              return (
                <div
                  data-testid="ranked-rp-breakdown"
                  className="p-3.5 rounded-2xl neu-inset border border-amber-400/35 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <RankBadge rankPoints={result.newRankPoints} size="md" showPoints language={language} />
                    <div className="text-right font-mono-tabular">
                      <div className="text-[10px] uppercase tracking-wider text-[#a69a87] font-bold">
                        {t(language, 'rankDeltaLabel')}
                      </div>
                      <div
                        className={`text-base font-black ${
                          rankDelta >= 0 ? 'text-amber-300' : 'text-red-400'
                        }`}
                      >
                        {rankDelta >= 0 ? `+${rankDelta}` : `${rankDelta}`} RP
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        {rpBeforeVal.toLocaleString()} → {result.newRankPoints.toLocaleString()} RP
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-semibold">
                      <span className="text-zinc-300">
                        {nextStep ? nextStep.label : t(language, 'maxDivisionReached')}
                      </span>
                      <span className="font-mono-tabular text-amber-300">
                        {afterRank.isMaxRank
                          ? '100%'
                          : `${afterRank.pointsToNext} ${t(language, 'pointsToNextRank')}`}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-black/55 border border-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-500"
                        style={{ width: `${afterRank.progressPct}%` }}
                      />
                    </div>
                  </div>

                  {result.rpReason && (
                    <div className="text-[11px] text-zinc-300/90 leading-snug border-t border-white/8 pt-1.5">
                      {result.rpReason}
                    </div>
                  )}
                </div>
              );
            })()
          )}

          {/* Players / Teams Comparison */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-3">
            {[
              { slot: 'A' as const, data: safePlayerA, partner: result.playerA2, teamName: t(language, 'teamAlpha') },
              { slot: 'B' as const, data: safePlayerB, partner: result.playerB2, teamName: t(language, 'teamBravo') },
            ].map(({ slot, data, partner, teamName }) => {
              const isWinCard = outcome.verified && outcome.winningTeam === slot;
              const isViewerCard = outcome.viewerTeam === slot;
              const isSelfPrimary = Boolean(result.viewerUid && result.viewerUid === data.uid);
              const isSelfPartner = Boolean(result.viewerUid && partner?.uid && result.viewerUid === partner.uid);

              return (
                <div
                  key={slot}
                  data-testid={`result-card-${slot}`}
                  data-selected={isWinCard ? 'true' : 'false'}
                  data-winner={isWinCard ? 'true' : 'false'}
                  data-viewer={isViewerCard ? 'true' : 'false'}
                  className="zenn-option-card p-2.5 sm:p-3.5 text-center space-y-2 min-w-0"
                >
                  <div className="min-h-[20px] flex items-center justify-center flex-wrap gap-1">
                    {isWinCard && (
                      <span
                        data-testid={`card-winner-badge-${slot}`}
                        className="px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-400/55 text-[10px] font-extrabold uppercase tracking-wider text-amber-300"
                      >
                        {t(language, 'winnerBadge')}
                      </span>
                    )}
                    {isViewerCard && (
                      <span
                        data-testid={`card-you-badge-${slot}`}
                        className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/55 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300"
                      >
                        {t(language, 'youBadge')}
                      </span>
                    )}
                    {!isWinCard && !isViewerCard && (
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#a69a87]">
                        {isPending
                          ? is2v2
                            ? teamName
                            : 'PLAYER'
                          : is2v2
                            ? `${teamName} · ${t(language, 'challengerBadge')}`
                            : t(language, 'challengerBadge')}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-center gap-1.5">
                    <PlayerAvatar
                      avatarId={data.avatar}
                      customAvatarUrl={data.customAvatarUrl}
                      frameId={data.frame}
                      username={data.username}
                      size="md"
                    />
                    {partner && (
                      <PlayerAvatar
                        avatarId={partner.avatar}
                        customAvatarUrl={partner.customAvatarUrl}
                        frameId={partner.frame}
                        username={partner.username}
                        size="md"
                      />
                    )}
                  </div>

                  <div className="text-sm font-bold text-[#f4f1ea] truncate">
                    {partner
                      ? `${data.username}${isSelfPrimary ? ' (You)' : ''} & ${partner.username}${isSelfPartner ? ' (You)' : ''}`
                      : data.username}
                  </div>

                  <div className="text-[11px] font-mono-tabular text-[#a69a87]">
                    {isId ? `Masuk ${data.potted} · Sodok ${data.shots}` : `Potted ${data.potted} · Shots ${data.shots}`}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Rewards & Duration */}
          <div className="grid grid-cols-2 min-[400px]:grid-cols-3 gap-2 text-center">
            <div className="p-2.5 sm:p-3 rounded-xl neu-inset min-w-0">
              <div className="text-[11px] text-[#a69a87] font-semibold flex items-center justify-center gap-1">
                <Coins className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">{isId ? 'Hadiah Koin' : 'Coins Earned'}</span>
              </div>
              <div
                data-testid="match-coins-earned"
                className="font-mono-tabular text-base font-extrabold text-amber-300 mt-0.5"
              >
                {isRewardPending ? '--' : `+${safeCoinsEarned.toLocaleString()}`}
              </div>
              {!isRewardPending &&
                (safeBetPot > 0 || (typeof safeBaseCoins === 'number' && safeBaseCoins > 0 && safeBaseCoins !== safeCoinsEarned)) && (
                  <div className="text-[10px] font-mono-tabular text-[#a69a87] mt-0.5 truncate">
                    {isId ? 'Dasar' : 'Base'} +{(safeBaseCoins ?? Math.max(0, safeCoinsEarned - safeBetPot)).toLocaleString()}
                    {safeBetPot > 0 ? ` · ${isId ? 'Taruhan' : 'Pot'} +${safeBetPot.toLocaleString()}` : ''}
                  </div>
                )}
            </div>
            <div className="p-2.5 sm:p-3 rounded-xl neu-inset min-w-0">
              <div className="text-[11px] text-[#a69a87] font-semibold truncate">
                {t(language, 'rankedXpEarnedLabel')}
              </div>
              <div
                data-testid="match-xp-earned"
                className={`font-mono-tabular text-base font-extrabold mt-0.5 ${
                  !isRewardPending && result.isRanked && result.xpEarned > 0 ? 'text-emerald-300' : 'text-zinc-400'
                }`}
              >
                {isRewardPending
                  ? '--'
                  : result.isRanked
                    ? `+${Math.max(0, Math.floor(result.xpEarned || 0)).toLocaleString()}`
                    : '+0'}
              </div>
              <div className="text-[10px] text-[#8d8272] mt-0.5 truncate">
                {t(language, 'rankedOnlyXpShort')}
              </div>
            </div>
            <div className="col-span-2 min-[400px]:col-span-1 p-2.5 sm:p-3 rounded-xl neu-inset min-w-0">
              <div className="text-[11px] text-[#a69a87] font-semibold flex items-center justify-center gap-1">
                <Clock className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                <span>{isId ? 'Durasi' : 'Duration'}</span>
              </div>
              <div
                data-testid="match-duration"
                className="font-mono-tabular text-base font-extrabold text-[#f4f1ea] mt-0.5"
              >
                {Math.floor(safeDurationSec / 60)}:{String(safeDurationSec % 60).padStart(2, '0')}
              </div>
            </div>
          </div>

          {/* Mutual Rematch Status Prompts */}
          {isIncomingRematch && (
            <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-400/35 space-y-2 text-center">
              <div className="text-xs font-bold text-amber-200">{t(language, 'rematchIncoming')}</div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  data-testid="accept-rematch-btn"
                  onClick={() => {
                    audioEngine.playClick();
                    (onAcceptRematch || onRematch)();
                  }}
                  className="px-3.5 py-2 rounded-lg neu-btn-blue text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t(language, 'rematchAccept')}</span>
                </button>
                {onDeclineRematch && (
                  <button
                    type="button"
                    data-testid="decline-rematch-btn"
                    onClick={() => {
                      audioEngine.playClick();
                      onDeclineRematch();
                    }}
                    className="px-3.5 py-2 rounded-lg neu-inset text-zinc-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t(language, 'rematchDecline')}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {result.rematchStatus === 'declined' && (
            <div className="p-2.5 rounded-xl bg-red-950/50 border border-red-500/35 text-center text-xs text-red-200 font-semibold">
              {t(language, 'rematchDeclined')}
            </div>
          )}

          {result.rematchStatus === 'expired' && (
            <div className="p-2.5 rounded-xl neu-inset text-center text-xs text-zinc-300 font-semibold">
              {t(language, 'rematchExpired')}
            </div>
          )}
        </div>

        {/* Docked Sticky Action Buttons */}
        <div className="px-3.5 sm:px-6 py-3 sm:py-3.5 border-t border-white/10 bg-black/35 shrink-0 flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[140px]">
            {result.isRanked && onFindRankedMatch ? (
              <LiquidMetalButton
                fullWidth
                height={44}
                testId="play-again-ranked-btn"
                icon={<Trophy className="w-4 h-4 text-amber-300" />}
                label={t(language, 'playAgainRanked')}
                onClick={() => {
                  audioEngine.playClick();
                  onFindRankedMatch();
                }}
              />
            ) : (
              <LiquidMetalButton
                fullWidth
                height={44}
                testId="rematch-btn"
                disabled={isWaitingRematch || result.rematchStatus === 'declined' || result.rematchStatus === 'expired'}
                icon={<RotateCcw className="w-4 h-4 text-amber-300" />}
                label={isWaitingRematch ? t(language, 'rematchWaiting') : t(language, 'rematch')}
                onClick={() => {
                  audioEngine.playClick();
                  onRematch();
                }}
              />
            )}
          </div>

          {!result.isPractice && onInviteFriend && (
            <button
              type="button"
              data-testid="invite-friend-btn"
              onClick={() => {
                audioEngine.playClick();
                onInviteFriend();
              }}
              className="min-h-[42px] py-2 px-3.5 sm:px-4 rounded-xl neu-btn-blue font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>{t(language, 'inviteFriend')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              audioEngine.playClick();
              onBackHome();
            }}
            data-testid="back-home-btn"
            className="min-h-[42px] py-2 px-3.5 sm:px-4 rounded-xl neu-inset hover:bg-[#191c25] text-[#f4f1ea] font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Home className="w-4 h-4" />
            <span>{t(language, 'exit')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
