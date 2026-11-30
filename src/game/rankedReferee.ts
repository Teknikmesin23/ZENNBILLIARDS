import type { BallState, MatchRulesState, PlayerSlot } from './types.ts';

export type RankedRefereeAction = 'state' | 'shot' | 'bot_step' | 'timeout' | 'concede';

export interface RankedRefereeShotPayload {
  angle: number;
  power: number;
  spinX: number;
  spinY: number;
  cueBallPos?: { x: number; y: number };
}

export interface RankedRefereeRequestParams {
  matchId: string;
  expectedSeq?: number;
  actionId?: string;
  shot?: RankedRefereeShotPayload;
}

export interface RankedRefereeNormalizedState {
  ok: boolean;
  code: string;
  error: string;
  matchId: string;
  seq: number;
  status: 'active' | 'completed' | 'cancelled';
  serverVerified: boolean;
  botNext: boolean;
  balls: BallState[] | null;
  rules: MatchRulesState | null;
  currentTurn: PlayerSlot | null;
  winnerId: string;
  winnerSlot: PlayerSlot | null;
  winReason: string;
  turnDeadlineAt: number | null;
  serverNow: number | null;
  lastAction: Record<string, unknown> | null;
  alreadyProcessed: boolean;
}

export function createRefereeActionId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Fallback RFC-4122 v4 UUID generator
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function buildRefereeActionPayload(
  action: RankedRefereeAction,
  params: RankedRefereeRequestParams,
): Record<string, unknown> {
  const matchId = params.matchId.trim();
  if (!matchId) {
    throw new Error('Ranked referee requires a valid match_id.');
  }

  if (action === 'state') {
    return {
      action: 'state',
      match_id: matchId,
    };
  }

  if (typeof params.expectedSeq !== 'number' || !Number.isFinite(params.expectedSeq) || params.expectedSeq < 0) {
    throw new Error(`Ranked referee action "${action}" requires a valid expected_seq.`);
  }

  const actionId = (params.actionId || '').trim() || createRefereeActionId();
  const base: Record<string, unknown> = {
    action,
    match_id: matchId,
    expected_seq: Math.floor(params.expectedSeq),
    action_id: actionId,
  };

  if (action === 'shot') {
    if (!params.shot) {
      throw new Error('Ranked referee "shot" action requires shot parameters.');
    }
    base.angle = params.shot.angle;
    base.power = params.shot.power;
    base.spinX = params.shot.spinX;
    base.spinY = params.shot.spinY;
    if (params.shot.cueBallPos) {
      base.cueBallPos = {
        x: params.shot.cueBallPos.x,
        y: params.shot.cueBallPos.y,
      };
    }
  }

  return base;
}

export function parseRankedRefereeResponse(
  raw: unknown,
  fallbackMatchId: string = '',
): RankedRefereeNormalizedState {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const matchRec =
    rec.match && typeof rec.match === 'object' ? (rec.match as Record<string, unknown>) : rec;
  const stateRec =
    rec.state && typeof rec.state === 'object' ? (rec.state as Record<string, unknown>) : matchRec;

  const rawCode = String(rec.code || rec.error_code || '');
  const rawError = String(rec.error || rec.message || '');
  const ok = rec.ok !== false && !rawError;

  const seqCandidate = Number(
    stateRec.seq ?? matchRec.seq ?? rec.seq ?? rec.current_seq ?? rec.expected_seq ?? 0,
  );
  const seq = Number.isFinite(seqCandidate) ? Math.max(0, Math.floor(seqCandidate)) : 0;

  const rawStatus = String(stateRec.status ?? matchRec.status ?? rec.status ?? 'active').toLowerCase();
  const status: 'active' | 'completed' | 'cancelled' =
    rawStatus === 'completed' || rawStatus === 'finished'
      ? 'completed'
      : rawStatus === 'cancelled'
        ? 'cancelled'
        : 'active';

  const balls = Array.isArray(stateRec.balls)
    ? (stateRec.balls as BallState[])
    : Array.isArray(rec.balls)
      ? (rec.balls as BallState[])
      : null;

  const rulesRaw =
    stateRec.rules && typeof stateRec.rules === 'object'
      ? (stateRec.rules as MatchRulesState)
      : rec.rules && typeof rec.rules === 'object'
        ? (rec.rules as MatchRulesState)
        : null;

  const rawTurn = stateRec.current_turn ?? stateRec.currentTurn ?? rulesRaw?.currentTurn ?? rec.current_turn;
  const currentTurn: PlayerSlot | null = rawTurn === 'A' || rawTurn === 'B' ? rawTurn : null;

  const serverVerified = Boolean(
    stateRec.server_verified ??
      stateRec.serverVerified ??
      matchRec.server_verified ??
      rec.server_verified ??
      false,
  );

  const botNext = Boolean(
    rec.bot_next ?? rec.botNext ?? stateRec.bot_next ?? stateRec.botNext ?? false,
  );

  const serverNowRaw = Number(rec.server_now ?? rec.serverNow ?? stateRec.server_now ?? NaN);
  const serverNow = Number.isFinite(serverNowRaw) ? serverNowRaw : null;

  const rawDeadline =
    rec.turn_deadline_at ??
    rec.turnDeadlineAt ??
    stateRec.turn_deadline_at ??
    stateRec.turnDeadlineAt ??
    rulesRaw?.turnDeadlineAt;
  const parsedDeadline =
    typeof rawDeadline === 'number'
      ? rawDeadline
      : typeof rawDeadline === 'string' && rawDeadline
        ? Date.parse(rawDeadline)
        : NaN;
  const turnDeadlineAt = Number.isFinite(parsedDeadline) ? parsedDeadline : null;

  const winnerId = String(stateRec.winner_id ?? stateRec.winnerId ?? rec.winner_id ?? '');
  const rawWinnerSlot = stateRec.winner_slot ?? rulesRaw?.winner ?? rec.winner_slot;
  const winnerSlot: PlayerSlot | null =
    rawWinnerSlot === 'A' || rawWinnerSlot === 'B' ? rawWinnerSlot : null;

  const winReason = String(
    stateRec.win_reason ?? stateRec.winReason ?? rulesRaw?.winReason ?? rec.win_reason ?? '',
  );

  const lastAction =
    stateRec.last_action && typeof stateRec.last_action === 'object'
      ? (stateRec.last_action as Record<string, unknown>)
      : rec.last_action && typeof rec.last_action === 'object'
        ? (rec.last_action as Record<string, unknown>)
        : null;

  return {
    ok,
    code: rawCode || (ok ? 'OK' : 'REFEREE_ERROR'),
    error: rawError,
    matchId: String(stateRec.match_id ?? stateRec.matchId ?? rec.match_id ?? fallbackMatchId),
    seq,
    status,
    serverVerified,
    botNext,
    balls,
    rules: rulesRaw,
    currentTurn,
    winnerId,
    winnerSlot,
    winReason,
    turnDeadlineAt,
    serverNow,
    lastAction,
    alreadyProcessed: Boolean(rec.already_processed ?? rec.idempotent ?? false),
  };
}

export function isSequenceConflictCode(code: string, message: string = ''): boolean {
  const combined = `${code} ${message}`.toUpperCase();
  return (
    combined.includes('SEQUENCE_CONFLICT') ||
    combined.includes('SEQ_CONFLICT') ||
    combined.includes('STALE_SEQUENCE') ||
    combined.includes('EXPECTED_SEQ')
  );
}

export function isTransientRefereeError(code: string, message: string = ''): boolean {
  if (isSequenceConflictCode(code, message)) return false;
  const combined = `${code} ${message}`.toLowerCase();
  return (
    combined.includes('network') ||
    combined.includes('failed to fetch') ||
    combined.includes('fetcherror') ||
    combined.includes('timed out') ||
    combined.includes('timeout') ||
    combined.includes('502') ||
    combined.includes('503') ||
    combined.includes('504') ||
    combined.includes('connection')
  );
}

export function canSettleRankedMatchRp(params: {
  gameMode: string;
  status: string;
  serverVerified: boolean;
}): boolean {
  if (params.gameMode !== 'online_ranked') return false;
  return params.status === 'completed' && params.serverVerified === true;
}

export function formatRankedRefereeErrorMessage(
  code: string,
  rawError: string,
  lang: 'en' | 'id' = 'en',
): string {
  const upper = `${code} ${rawError}`.toUpperCase();
  if (upper.includes('SEQUENCE_CONFLICT') || upper.includes('STALE_SEQUENCE')) {
    return lang === 'id'
      ? 'Sinkronisasi papan diperbarui dari server ranked-referee.'
      : 'Table state out of sync — resynced with authoritative ranked referee.';
  }
  if (upper.includes('NOT_YOUR_TURN') || upper.includes('TURN_OWNERSHIP')) {
    return lang === 'id'
      ? 'Bukan giliran Anda di meja Ranked.'
      : 'It is not your turn on the Ranked table.';
  }
  if (upper.includes('INVALID_CUE_BALL') || upper.includes('CUE_BALL_PLACEMENT')) {
    return lang === 'id'
      ? 'Posisi bola putih tidak valid. Letakkan di area meja yang sah.'
      : 'Invalid cue ball placement. Place the cue ball inside the legal area.';
  }
  if (upper.includes('UNAUTHORIZED') || upper.includes('JWT') || upper.includes('NOT_AUTHENTICATED')) {
    return lang === 'id'
      ? 'Sesi autentikasi Ranked berakhir. Silakan login ulang.'
      : 'Ranked authentication expired. Please sign in again.';
  }
  if (upper.includes('NOT_SERVER_VERIFIED') || upper.includes('SERVER_VERIFIED')) {
    return lang === 'id'
      ? 'Pertandingan belum terverifikasi oleh server ranked-referee sehingga RP tidak berubah.'
      : 'Match was not server-verified by ranked-referee, so RP did not change.';
  }
  if (isTransientRefereeError(code, rawError)) {
    return lang === 'id'
      ? 'Koneksi ke server ranked-referee terganggu. Mengirim ulang aksi...'
      : 'Connection to ranked-referee interrupted. Retrying safely...';
  }
  return (
    rawError ||
    (lang === 'id'
      ? 'Terjadi kesalahan pada server ranked-referee.'
      : 'Ranked referee error occurred.')
  );
}
