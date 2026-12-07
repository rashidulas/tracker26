/**
 * Spending by category for each month of a year: the data behind the Home
 * "Spending by category" panel (a month list and a month × category grid).
 *
 * Spending uses lib/budgets.ts tallySpending (your share, split items spread
 * over their categories) and budgets use resolveCategoryBudget (rollover
 * included), so figures match the Budgets page.
 *
 * Server-only. The database is passed in so tests can supply a fake.
 */
import {
  ROLLOVER_LOOKBACK_MONTHS,
  budgetMonthDate,
  monthKeyOf,
  resolveCategoryBudget,
  shiftMonthKey,
  tallySpending,
  type MonthKey,
  type SpendingTransaction,
} from '@/lib/budgets';
import { formatDay, type DayString } from '@/lib/dates';

type DateFilter = { gte: Date; lt: Date };

/** The slice of PrismaClient the loader uses. */
export interface CategorySpendingDb {
  category: {
    findMany(args: {
      where: { type: 'EXPENSE' };
      select: { id: true; name: true; icon: true; color: true };
    }): Promise<Array<{ id: string; name: string; icon: string | null; color: string }>>;
  };
  budget: {
    findMany(args: {
      where: { month: DateFilter };
    }): Promise<
      Array<{ month: Date; categoryId: string; amount: number; rolloverEnabled: boolean | null }>
    >;
  };
  transaction: {
    findMany(args: {
      where: Record<string, unknown>;
      select: Record<string, true>;
    }): Promise<Array<SpendingTransaction & { kind?: string }>>;
    findFirst(args: {
      where: Record<string, unknown>;
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
}

async function defaultDb(): Promise<CategorySpendingDb> {
  const { prisma } = await import('@/lib/prisma');
  return prisma as unknown as CategorySpendingDb;
}

import {
  UNCATEGORIZED_ID,
  type CategoryColumn,
  type CategoryMonth,
  type CategoryYearData,
} from '@/lib/categorySpendingTypes';

export { UNCATEGORIZED_ID, type CategoryColumn, type CategoryMonth, type CategoryYearData };

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function loadCategoryYear(
  year: number,
  today: DayString,
  db?: CategorySpendingDb
): Promise<CategoryYearData> {
  const d = db ?? (await defaultDb());
  const first: MonthKey = `${year}-01`;
  const monthKeys: MonthKey[] = Array.from({ length: 12 }, (_, i) => shiftMonthKey(first, i));
  const yearRange: DateFilter = {
    gte: budgetMonthDate(first),
    lt: budgetMonthDate(shiftMonthKey(first, 12)),
  };
  const budgetRange: DateFilter = {
    gte: budgetMonthDate(shiftMonthKey(first, -ROLLOVER_LOOKBACK_MONTHS)),
    lt: yearRange.lt,
  };

  const [categoryList, budgets, income, hasEarlier] = await Promise.all([
    d.category.findMany({
      where: { type: 'EXPENSE' },
      select: { id: true, name: true, icon: true, color: true },
    }),
    d.budget.findMany({ where: { month: budgetRange } }),
    d.transaction.findMany({
      where: { kind: 'INCOME', date: yearRange },
      select: { date: true, amount: true },
    }),
    d.transaction.findFirst({
      where: { kind: 'EXPENSE', date: { lt: yearRange.gte } },
      select: { id: true },
    }),
  ]);

  // Expenses from December before the year, or further back when a rollover
  // chain reaches into earlier months.
  let spendFrom = shiftMonthKey(first, -1);
  for (const b of budgets) {
    const key = monthKeyOf(b.month);
    if (b.rolloverEnabled && key < spendFrom) spendFrom = key;
  }
  const expenses = await d.transaction.findMany({
    where: { kind: 'EXPENSE', date: { gte: budgetMonthDate(spendFrom), lt: yearRange.lt } },
    select: { date: true, amount: true, categoryId: true, splitItems: true, sharedAmount: true },
  });
  const spending = tallySpending(expenses);

  const byMonthOf = (key: MonthKey) => {
    const out: Record<string, number> = {};
    for (const [id, amount] of spending.byMonth.get(key) ?? []) if (amount) out[id] = amount;
    const loose = spending.uncategorized.get(key) ?? 0;
    if (loose) out[UNCATEGORIZED_ID] = loose;
    return out;
  };
  const sumOf = (r: Record<string, number>) => round2(Object.values(r).reduce((s, x) => s + x, 0));

  // Budgets per category, keyed by month, and each category's spending history.
  const budgetHistory = new Map<string, Map<MonthKey, { amount: number; rolloverEnabled: boolean }>>();
  for (const b of budgets) {
    let m = budgetHistory.get(b.categoryId);
    if (!m) budgetHistory.set(b.categoryId, (m = new Map()));
    m.set(monthKeyOf(b.month), { amount: b.amount, rolloverEnabled: b.rolloverEnabled ?? false });
  }
  const spentHistory = (categoryId: string) => {
    const out = new Map<MonthKey, number>();
    for (const [key, cats] of spending.byMonth) out.set(key, cats.get(categoryId) ?? 0);
    return out;
  };
  const resolvedBudgets = new Map<MonthKey, Record<string, number>>(monthKeys.map((k) => [k, {}]));
  for (const [categoryId, history] of budgetHistory) {
    const spent = spentHistory(categoryId);
    for (const key of monthKeys) {
      const resolved = resolveCategoryBudget(key, history, spent);
      if (resolved) resolvedBudgets.get(key)![categoryId] = resolved.available;
    }
  }

  const incomeByMonth = new Map<MonthKey, number>();
  for (const t of income) {
    const key = monthKeyOf(t.date);
    incomeByMonth.set(key, round2((incomeByMonth.get(key) ?? 0) + t.amount));
  }

  const current = monthKeyOf(today);
  const months: CategoryMonth[] = monthKeys.map((key) => {
    const byCategory = byMonthOf(key);
    return {
      key,
      label: formatDay(`${key}-01`, { month: 'short' }),
      longLabel: formatDay(`${key}-01`, { month: 'long', year: 'numeric' }),
      isCurrent: key === current,
      isFuture: key > current,
      spent: sumOf(byCategory),
      income: incomeByMonth.get(key) ?? 0,
      byCategory,
      budgets: resolvedBudgets.get(key)!,
    };
  });

  const info = new Map(categoryList.map((c) => [c.id, c]));
  const columnIds = new Set<string>();
  for (const m of months) {
    for (const id of Object.keys(m.byCategory)) columnIds.add(id);
    for (const id of Object.keys(m.budgets)) columnIds.add(id);
  }
  const categories: CategoryColumn[] = [...columnIds]
    .map((id) => {
      const c = info.get(id);
      const values = months.map((m) => m.byCategory[id] ?? 0);
      return {
        id,
        name: c?.name ?? (id === UNCATEGORIZED_ID ? 'Uncategorized' : 'Unknown'),
        icon: c?.icon ?? null,
        color: c?.color ?? '#858b96',
        total: round2(values.reduce((s, x) => s + x, 0)),
        peak: Math.max(0, ...values),
      };
    })
    // Biggest spend first; Uncategorized last.
    .sort(
      (a, b) =>
        Number(a.id === UNCATEGORIZED_ID) - Number(b.id === UNCATEGORIZED_ID) ||
        b.total - a.total ||
        a.name.localeCompare(b.name)
    );

  const previousByCategory = byMonthOf(shiftMonthKey(first, -1));

  return {
    year,
    today,
    categories,
    months,
    previousDecember: { spent: sumOf(previousByCategory), byCategory: previousByCategory },
    totals: {
      spent: round2(months.reduce((s, m) => s + m.spent, 0)),
      income: round2(months.reduce((s, m) => s + m.income, 0)),
    },
    hasEarlier: Boolean(hasEarlier),
  };
}
