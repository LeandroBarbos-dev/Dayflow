import { shiftDateKey, getLocalDateKey, getCategoryMeta } from './utils.js';

export const DAILY_POINTS_CAP = 150;
export const MAX_BLOCK_SECONDS_FOR_POINTS = 180 * 60; // 3h cap per block
export const MIN_BLOCK_SECONDS_FOR_TIME_POINTS = 5 * 60; // 5m minimum real time
export const MAX_CHECK_ONLY_BLOCKS_PER_DAY = 5; // anti-spam cap for 1-tap checks without time
export const CHECK_ONLY_POINTS = 2;

function parseHMToMinutes(hm) {
  if (!hm || !/^\d{2}:\d{2}$/.test(hm)) return null;
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}

function getMinutesOfDay(timestampMs) {
  const d = new Date(timestampMs);
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Evaluates adherence (on_time vs late) and calculates anti-cheat points for a single block,
 * weighted by category (1.25x focus, 1.0x obligations/group, 0.5x light, 0x leisure/personal custom).
 */
export function calculateBlockPoints(block, loggedSeconds = 0, blockLogs = [], extraCategories = []) {
  const secs = Math.max(0, Math.floor(loggedSeconds || 0));
  const isDone = block.status === 'done';

  // Cancelled or postponed blocks do not earn points
  if (block.status === 'cancelled' || block.status === 'postponed') {
    return { points: 0, adherence: 'none', label: '' };
  }

  const catMeta = getCategoryMeta(block.category, extraCategories);
  const weight = Number(catMeta?.weight ?? 1);

  // Leisure (lazer) and personal custom categories (weight = 0) never earn ranking points
  if (weight <= 0) {
    return {
      points: 0,
      adherence: 'no_points',
      label: catMeta?.id === 'lazer' ? 'Lazer (sem pts)' : 'Cat. pessoal (sem pts)'
    };
  }

  // Case 1: Real time logged >= 5 minutes
  if (secs >= MIN_BLOCK_SECONDS_FOR_TIME_POINTS) {
    const cappedSecs = Math.min(secs, MAX_BLOCK_SECONDS_FOR_POINTS);
    const rawBase = Math.floor(cappedSecs / 300) * weight;
    const basePoints = Math.max(1, Math.round(rawBase));

    if (!isDone) {
      return { points: basePoints, adherence: 'in_progress', label: 'Tempo parcial' };
    }

    // Check adherence for +30% bonus
    let withinMargin = true;

    // If block was previously postponed, no on-time bonus
    if (block.wasPostponed) {
      withinMargin = false;
    }

    // Duration margin: ±25% of plannedMinutes (if plannedMinutes >= 10)
    const plannedMin = Number(block.plannedMinutes) || 0;
    const actualMin = secs / 60;
    if (withinMargin && plannedMin >= 10) {
      const minAllowed = plannedMin * 0.75;
      const maxAllowed = plannedMin * 1.25;
      if (actualMin < minAllowed || actualMin > maxAllowed) {
        withinMargin = false;
      }
    }

    // Optional scheduledTime check: started within ±30m of scheduledTime (if logs exist)
    const schedMin = parseHMToMinutes(block.scheduledTime);
    if (withinMargin && schedMin !== null && blockLogs.length > 0) {
      const earliestStart = Math.min(...blockLogs.map((l) => l.startTime || Date.now()));
      const startMinOfDay = getMinutesOfDay(earliestStart);
      if (Math.abs(startMinOfDay - schedMin) > 30) {
        withinMargin = false;
      }
    }

    if (withinMargin) {
      const bonusPoints = Math.round(basePoints * 1.3);
      return { points: bonusPoints, adherence: 'on_time', label: `No prazo (+30%)` };
    }

    return { points: basePoints, adherence: 'late', label: 'Fora da margem' };
  }

  // Case 2: Completed with 1-tap check only (no >= 5m real time)
  if (isDone) {
    const checkPts = Math.max(1, Math.round(CHECK_ONLY_POINTS * weight));
    return { points: checkPts, adherence: 'check_only', label: 'Check rápido' };
  }

  return { points: 0, adherence: 'none', label: '' };
}

/**
 * Calculates daily score with anti-cheat daily cap and check-only spam limit.
 */
export function calculateDailyScore(
  dayBlocks = [],
  timeLogs = [],
  dateKey = getLocalDateKey(),
  extraCategories = []
) {
  const dayLogs = timeLogs.filter((l) => l.date === dateKey);
  const detailsByBlockId = {};

  let rawPoints = 0;
  let checkOnlyCount = 0;
  let totalSeconds = 0;
  let completedCount = 0;
  let onTimeCount = 0;
  let lateCount = 0;

  for (const log of dayLogs) {
    totalSeconds += Number(log.durationSeconds) || 0;
  }

  for (const b of dayBlocks) {
    if (b.status === 'done') completedCount += 1;
    const bLogs = dayLogs.filter((l) => l.blockId === b.id);
    const bSecs = bLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
    const res = calculateBlockPoints(b, bSecs, bLogs, extraCategories);

    if (res.adherence === 'check_only') {
      checkOnlyCount += 1;
      if (checkOnlyCount > MAX_CHECK_ONLY_BLOCKS_PER_DAY) {
        res.points = 0;
        res.label = 'Limite de checks/dia';
      }
    }

    if (res.adherence === 'on_time') onTimeCount += 1;
    if (res.adherence === 'late') lateCount += 1;

    rawPoints += res.points;
    detailsByBlockId[b.id] = res;
  }

  // Also include unlinked manual timeLogs on that day (weighted by category)
  const unlinkedLogs = dayLogs.filter((l) => !l.blockId);
  for (const l of unlinkedLogs) {
    const catMeta = getCategoryMeta(l.category, extraCategories);
    const weight = Number(catMeta?.weight ?? 1);
    if (weight <= 0) continue;
    const secs = Math.min(Number(l.durationSeconds) || 0, MAX_BLOCK_SECONDS_FOR_POINTS);
    if (secs >= MIN_BLOCK_SECONDS_FOR_TIME_POINTS) {
      rawPoints += Math.max(1, Math.round(Math.floor(secs / 300) * weight));
    }
  }

  const totalPoints = Math.min(rawPoints, DAILY_POINTS_CAP);

  return {
    totalPoints,
    rawPoints,
    capped: rawPoints > DAILY_POINTS_CAP,
    completedCount,
    totalMinutes: Math.round(totalSeconds / 60),
    onTimeCount,
    lateCount,
    detailsByBlockId
  };
}

/**
 * Counts consecutive active days (>= 15 min logged) ending today or yesterday.
 */
export function calculateStreak(timeLogs = [], referenceDateKey = getLocalDateKey()) {
  const minutesByDate = {};
  for (const l of timeLogs) {
    if (!l.date) continue;
    minutesByDate[l.date] = (minutesByDate[l.date] || 0) + (l.durationSeconds || 0) / 60;
  }

  let streak = 0;
  let cursor = referenceDateKey;
  if ((minutesByDate[cursor] || 0) < 15) {
    cursor = shiftDateKey(cursor, -1);
  }

  while ((minutesByDate[cursor] || 0) >= 15 && streak < 365) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }

  return streak;
}
