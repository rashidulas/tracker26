/**
 * Shapes and constants for spending by category (lib/categorySpending.ts),
 * kept free of server imports so client components can use them.
 */
import type { MonthKey } from '@/lib/budgets';
import type { DayString } from '@/lib/dates';

/** Pseudo-category for expenses with no category. */
export const UNCATEGORIZED_ID = 'uncategorized';

export interface CategoryColumn {
  id: string;
  name: string;
  icon: string | null;
  color: string;
  /** Spent in the year. */
  total: number;
  /** Highest monthly spend in the year (scales the grid's shading). */
  peak: number;
}

export interface CategoryMonth {
  key: MonthKey;
  /** "Jan" */
  label: string;
  /** "January 2026" */
  longLabel: string;
  isCurrent: boolean;
  isFuture: boolean;
  spent: number;
  income: number;
  /** Spent per category id (only categories with spending). */
  byCategory: Record<string, number>;
  /** What can be spent per category id this month (budget plus rollover). */
  budgets: Record<string, number>;
}

export interface CategoryYearData {
  year: number;
  today: DayString;
  /** Categories with spending or a budget in the year, biggest spend first. */
  categories: CategoryColumn[];
  months: CategoryMonth[];
  /** December of the year before, for January's month-over-month change. */
  previousDecember: { spent: number; byCategory: Record<string, number> };
  totals: { spent: number; income: number };
  /** Whether there are expenses before this year (to allow paging back). */
  hasEarlier: boolean;
}
