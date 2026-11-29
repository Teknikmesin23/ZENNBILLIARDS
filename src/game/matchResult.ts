import type { PlayerSlot } from './types.ts';

export type MatchResultViewerOutcome = 'win' | 'lose' | 'pending' | 'local_pass';

export interface ResolveViewerSlotInput {
  currentUserId?: string | null;
  playerAId?: string | null;
  playerA2Id?: string | null;
  playerBId?: string | null;
  playerB2Id?: string | null;
  fallbackSlot?: PlayerSlot;
  fallbackSeat?: number;
}

export interface ViewerIdentityPlacement {
  slot: PlayerSlot;
  seatIndex: number;
  matchedByUserId: boolean;
}

export interface ResolveMatchOutcomeInput {
  currentUserId?: string | null;
  winnerId?: string | null;
  winningTeam?: PlayerSlot | null;
  playerAId?: string | null;
  playerA2Id?: string | null;
  playerBId?: string | null;
  playerB2Id?: string | null;
  isLocalPassPlay?: boolean;
  requireVerifiedWinnerId?: boolean;
}

export interface MatchOutcomeResolution {
  status: MatchResultViewerOutcome;
  verified: boolean;
  winnerId: string | null;
  winningTeam: PlayerSlot | null;
  viewerTeam: PlayerSlot | null;
  viewerParticipantId: string | null;
}

function normalizeId(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolves the current logged-in player's team slot and seat index purely by comparing
 * their authenticated user ID against the match participant IDs.
 */
export function resolveViewerPlacementById(input: ResolveViewerSlotInput): ViewerIdentityPlacement {
  const uid = normalizeId(input.currentUserId);
  const pA = normalizeId(input.playerAId);
  const pB = normalizeId(input.playerBId);
  const pA2 = normalizeId(input.playerA2Id);
  const pB2 = normalizeId(input.playerB2Id);

  if (uid) {
    if (uid === pA) return { slot: 'A', seatIndex: 0, matchedByUserId: true };
    if (uid === pB) return { slot: 'B', seatIndex: 1, matchedByUserId: true };
    if (pA2 && uid === pA2) return { slot: 'A', seatIndex: 2, matchedByUserId: true };
    if (pB2 && uid === pB2) return { slot: 'B', seatIndex: 3, matchedByUserId: true };
  }

  const slot: PlayerSlot = input.fallbackSlot === 'B' ? 'B' : 'A';
  const seatIndex =
    typeof input.fallbackSeat === 'number' && input.fallbackSeat >= 0
      ? input.fallbackSeat
      : slot === 'A'
        ? 0
        : 1;
  return { slot, seatIndex, matchedByUserId: false };
}

/**
 * Determines whether the currently logged-in user won, lost, or is still awaiting
 * verified match winner synchronization. Uses only user IDs and team membership —
 * never display names, avatars, or last active turn.
 */
export function resolveMatchOutcomeByIdentity(
  input: ResolveMatchOutcomeInput,
): MatchOutcomeResolution {
  const uid = normalizeId(input.currentUserId);
  const winnerId = normalizeId(input.winnerId);
  const pA = normalizeId(input.playerAId);
  const pA2 = normalizeId(input.playerA2Id);
  const pB = normalizeId(input.playerBId);
  const pB2 = normalizeId(input.playerB2Id);

  const teamAIds = [pA, pA2].filter(Boolean);
  const teamBIds = [pB, pB2].filter(Boolean);

  const viewerTeam: PlayerSlot | null =
    uid && teamAIds.includes(uid) ? 'A' : uid && teamBIds.includes(uid) ? 'B' : null;

  if (input.isLocalPassPlay) {
    const localTeam = input.winningTeam === 'A' || input.winningTeam === 'B' ? input.winningTeam : null;
    if (!localTeam) {
      return {
        status: 'pending',
        verified: false,
        winnerId: null,
        winningTeam: null,
        viewerTeam: null,
        viewerParticipantId: uid || null,
      };
    }
    return {
      status: 'local_pass',
      verified: true,
      winnerId: winnerId || null,
      winningTeam: localTeam,
      viewerTeam: null,
      viewerParticipantId: uid || null,
    };
  }

  let resolvedWinningTeam: PlayerSlot | null = null;
  let verifiedWinnerId: string | null = null;

  if (winnerId) {
    if (teamAIds.includes(winnerId)) {
      resolvedWinningTeam = 'A';
      verifiedWinnerId = winnerId;
    } else if (teamBIds.includes(winnerId)) {
      resolvedWinningTeam = 'B';
      verifiedWinnerId = winnerId;
    } else {
      // Winner ID does not match any participant in this match — treat as unverified
      return {
        status: 'pending',
        verified: false,
        winnerId: null,
        winningTeam: null,
        viewerTeam,
        viewerParticipantId: uid || null,
      };
    }
  } else if (!input.requireVerifiedWinnerId && (input.winningTeam === 'A' || input.winningTeam === 'B')) {
    resolvedWinningTeam = input.winningTeam;
    verifiedWinnerId = resolvedWinningTeam === 'A' ? pA || null : pB || null;
  }

  if (!resolvedWinningTeam || !viewerTeam) {
    return {
      status: 'pending',
      verified: false,
      winnerId: verifiedWinnerId,
      winningTeam: resolvedWinningTeam,
      viewerTeam,
      viewerParticipantId: uid || null,
    };
  }

  const didWin = viewerTeam === resolvedWinningTeam;
  return {
    status: didWin ? 'win' : 'lose',
    verified: true,
    winnerId: verifiedWinnerId,
    winningTeam: resolvedWinningTeam,
    viewerTeam,
    viewerParticipantId: uid || null,
  };
}

/**
 * Ensures losing players never see victory-themed phrasing from winReason strings.
 */
export function stripVictoryToneForLoser(winReason: string | undefined | null): string {
  const raw = typeof winReason === 'string' ? winReason.trim() : '';
  if (!raw) return '';
  const cleaned = raw
    .replace(/\s*!*\s*victory\s*!*/gi, '')
    .replace(/\s*menang\s*!*/gi, '')
    .trim();
  return cleaned;
}
