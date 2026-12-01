export const MAKASSAR_TIMEZONE = 'Asia/Makassar';
export const BASE_DAILY_REWARD_COINS = 5000;
export const DAILY_REWARD_STEP_COINS = 1000;

export interface DailyCalendarDay {
  day: number;
  coins: number;
  status: 'claimed' | 'available' | 'upcoming';
}

export interface DailyRewardEvaluation {
  todayKey: string;
  yesterdayKey: string;
  normalizedLastClaim: string;
  canClaim: boolean;
  alreadyClaimed: boolean;
  currentStreak: number;
  nextStreak: number;
  nextRewardCoins: number;
  streakReset: boolean;
  msUntilReset: number;
}

function extractDatePartsInMakassar(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: MAKASSAR_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const getPart = (type: Intl.DateTimeFormatPartTypes): number => {
    const val = parts.find((p) => p.type === type)?.value ?? '0';
    const parsed = Number.parseInt(val, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    year: getPart('year'),
    month: getPart('month'),
    day: getPart('day'),
    hour: getPart('hour') % 24,
    minute: getPart('minute'),
    second: getPart('second'),
  };
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function getMakassarDateKey(now: Date = new Date()): string {
  const { year, month, day } = extractDatePartsInMakassar(now);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getMakassarYesterdayKey(now: Date = new Date()): string {
  const todayKey = getMakassarDateKey(now);
  const [yStr, mStr, dStr] = todayKey.split('-');
  const utcDate = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) - 1));
  return `${utcDate.getUTCFullYear()}-${pad2(utcDate.getUTCMonth() + 1)}-${pad2(utcDate.getUTCDate())}`;
}

export function normalizeClaimDateKey(rawLastClaim: string | null | undefined): string {
  const trimmed = String(rawLastClaim || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed.slice(0, 10);
  }
  return getMakassarDateKey(parsed);
}

export function getMsUntilMakassarMidnight(now: Date = new Date()): number {
  const { hour, minute, second } = extractDatePartsInMakassar(now);
  const elapsedMsToday = (hour * 3600 + minute * 60 + second) * 1000 + now.getMilliseconds();
  const oneDayMs = 24 * 60 * 60 * 1000;
  return Math.max(1000, oneDayMs - (elapsedMsToday % oneDayMs));
}

export function formatCountdownHms(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * Unlimited progressive Daily Login streak reward formula:
 * Day 1 = 5,000; Day 2 = 6,000; ...; Day N = 5,000 + ((N - 1) * 1,000)
 */
export function calculateDailyRewardCoins(streakDay: number): number {
  const safeDay = Math.max(1, Math.floor(Number.isFinite(streakDay) ? streakDay : 1));
  return BASE_DAILY_REWARD_COINS + (safeDay - 1) * DAILY_REWARD_STEP_COINS;
}

export function evaluateDailyRewardClaim(
  lastDailyClaim: string | null | undefined,
  currentStreak: number,
  now: Date = new Date(),
): DailyRewardEvaluation {
  const todayKey = getMakassarDateKey(now);
  const yesterdayKey = getMakassarYesterdayKey(now);
  const normalizedLastClaim = normalizeClaimDateKey(lastDailyClaim);
  const safeStreak = Math.max(0, Math.floor(Number.isFinite(currentStreak) ? currentStreak : 0));
  const msUntilReset = getMsUntilMakassarMidnight(now);

  if (normalizedLastClaim === todayKey) {
    const activeStreak = Math.max(1, safeStreak);
    return {
      todayKey,
      yesterdayKey,
      normalizedLastClaim,
      canClaim: false,
      alreadyClaimed: true,
      currentStreak: activeStreak,
      nextStreak: activeStreak + 1,
      nextRewardCoins: calculateDailyRewardCoins(activeStreak + 1),
      streakReset: false,
      msUntilReset,
    };
  }

  const isConsecutive = normalizedLastClaim === yesterdayKey && safeStreak >= 1;
  const nextStreak = isConsecutive ? safeStreak + 1 : 1;
  const streakReset = Boolean(normalizedLastClaim && !isConsecutive);

  return {
    todayKey,
    yesterdayKey,
    normalizedLastClaim,
    canClaim: true,
    alreadyClaimed: false,
    currentStreak: isConsecutive ? safeStreak : 0,
    nextStreak,
    nextRewardCoins: calculateDailyRewardCoins(nextStreak),
    streakReset,
    msUntilReset,
  };
}

export function buildDailyStreakCalendar(
  evaluation: Pick<DailyRewardEvaluation, 'alreadyClaimed' | 'currentStreak' | 'nextStreak'>,
  windowSize: number = 7,
): DailyCalendarDay[] {
  const safeWindow = Math.max(5, Math.min(14, Math.floor(windowSize)));
  const focusDay = evaluation.alreadyClaimed
    ? Math.max(1, evaluation.currentStreak)
    : Math.max(1, evaluation.nextStreak);

  // Start at Day 1 for early streaks; shift window smoothly so Day 30, 31, 100, 365+ stay visible.
  const startDay = focusDay <= safeWindow - 1 ? 1 : Math.max(1, focusDay - 2);
  const days: DailyCalendarDay[] = [];

  for (let i = 0; i < safeWindow; i++) {
    const day = startDay + i;
    let status: DailyCalendarDay['status'] = 'upcoming';
    if (evaluation.alreadyClaimed) {
      status = day <= evaluation.currentStreak ? 'claimed' : 'upcoming';
    } else if (day < evaluation.nextStreak) {
      status = 'claimed';
    } else if (day === evaluation.nextStreak) {
      status = 'available';
    }
    days.push({
      day,
      coins: calculateDailyRewardCoins(day),
      status,
    });
  }

  return days;
}
