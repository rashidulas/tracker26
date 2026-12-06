import { describe, expect, it } from 'vitest';
import { bestStreak, currentStreak } from './streak';

describe('currentStreak', () => {
  it('counts back from today when today is marked', () => {
    const marked = new Set(['2026-12-02', '2026-12-03', '2026-12-04']);
    expect(currentStreak(marked, '2026-12-04')).toBe(3);
  });

  it('keeps yesterday’s streak while today is still unmarked', () => {
    const marked = new Set(['2026-12-02', '2026-12-03']);
    expect(currentStreak(marked, '2026-12-04')).toBe(2);
  });

  it('is zero after a missed day', () => {
    const marked = new Set(['2026-12-01', '2026-12-02']);
    expect(currentStreak(marked, '2026-12-04')).toBe(0);
  });

  it('crosses month and year boundaries', () => {
    const marked = new Set(['2026-12-30', '2026-12-31', '2027-01-01']);
    expect(currentStreak(marked, '2027-01-01')).toBe(3);
  });
});

describe('bestStreak', () => {
  it('finds the longest run in unsorted input', () => {
    expect(
      bestStreak(['2026-11-10', '2026-11-03', '2026-11-01', '2026-11-02', '2026-11-11'])
    ).toBe(3);
  });

  it('is zero for no days', () => {
    expect(bestStreak([])).toBe(0);
  });
});
