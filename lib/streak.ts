import { addDays, type DayString } from './dates';

/**
 * Consecutive marked days ending today. An unmarked today doesn't break the
 * streak yet: it then counts back from yesterday.
 */
export function currentStreak(marked: Set<DayString>, today: DayString): number {
  let day = marked.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (marked.has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

/** Longest run of consecutive days in `days` (any order, duplicates allowed). */
export function bestStreak(days: Iterable<DayString>): number {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev: DayString | null = null;
  for (const day of sorted) {
    run = prev && addDays(prev, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  }
  return best;
}
