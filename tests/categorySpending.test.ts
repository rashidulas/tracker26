import { describe, expect, it } from 'vitest';
import { loadCategoryYear, UNCATEGORIZED_ID, type CategorySpendingDb } from '@/lib/categorySpending';
import { parseDay } from '@/lib/dates';

const FOOD = 'a'.repeat(24);
const BILLS = 'b'.repeat(24);
const FUN = 'c'.repeat(24);

type Tx = {
  kind: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  date: string;
  amount: number;
  categoryId: string | null;
  splitItems?: { categoryId: string; amount: number }[];
  sharedAmount?: number;
};

function fakeDb(
  budgets: Array<{ month: string; categoryId: string; amount: number; rolloverEnabled?: boolean }>,
  txs: Tx[]
): CategorySpendingDb {
  const inRange = (d: Date, r?: { gte?: Date; lt?: Date }) =>
    !r || ((!r.gte || d >= r.gte) && (!r.lt || d < r.lt));
  const rows = (where: Record<string, unknown>) =>
    txs
      .filter((t) => t.kind === where.kind)
      .map((t) => ({ ...t, date: parseDay(t.date), splitItems: t.splitItems ?? [] }))
      .filter((t) => inRange(t.date, where.date as { gte?: Date; lt?: Date }));
  return {
    category: {
      findMany: async () => [
        { id: FOOD, name: 'Food', icon: '🍔', color: '#f00' },
        { id: BILLS, name: 'Bills', icon: null, color: '#0f0' },
        { id: FUN, name: 'Fun', icon: null, color: '#00f' },
      ],
    },
    budget: {
      findMany: async ({ where }) =>
        budgets
          .map((b) => ({
            month: parseDay(`${b.month}-01`),
            categoryId: b.categoryId,
            amount: b.amount,
            rolloverEnabled: b.rolloverEnabled ?? false,
          }))
          .filter((b) => inRange(b.month, where.month)),
    },
    transaction: {
      findMany: async ({ where }) => rows(where),
      findFirst: async ({ where }) => (rows(where).length ? { id: 'x' } : null),
    },
  };
}

describe('loadCategoryYear', () => {
  const txs: Tx[] = [
    { kind: 'EXPENSE', date: '2025-11-20', amount: 10, categoryId: FUN },
    { kind: 'EXPENSE', date: '2025-12-15', amount: 40, categoryId: FOOD },
    { kind: 'EXPENSE', date: '2026-01-05', amount: 120, categoryId: FOOD },
    { kind: 'EXPENSE', date: '2026-01-09', amount: 700, categoryId: BILLS },
    // Split across categories, half owed back by a friend.
    {
      kind: 'EXPENSE',
      date: '2026-02-03',
      amount: 100,
      sharedAmount: 50,
      categoryId: null,
      splitItems: [
        { categoryId: FOOD, amount: 60 },
        { categoryId: BILLS, amount: 40 },
      ],
    },
    { kind: 'EXPENSE', date: '2026-02-10', amount: 25, categoryId: null },
    { kind: 'TRANSFER', date: '2026-02-11', amount: 999, categoryId: null },
    { kind: 'INCOME', date: '2026-01-31', amount: 2000, categoryId: null },
    { kind: 'INCOME', date: '2026-02-28', amount: 1500, categoryId: null },
  ];
  const budgets = [
    { month: '2026-01', categoryId: FOOD, amount: 100, rolloverEnabled: true },
    { month: '2026-02', categoryId: FOOD, amount: 100 },
    { month: '2026-02', categoryId: FUN, amount: 30 },
  ];

  it('totals each category per month with split items, your share and income', async () => {
    const y = await loadCategoryYear(2026, '2026-02-20', fakeDb(budgets, txs));
    const [jan, feb, mar] = y.months;

    expect(jan).toMatchObject({ key: '2026-01', label: 'Jan', spent: 820, income: 2000, isCurrent: false });
    expect(jan.byCategory).toEqual({ [FOOD]: 120, [BILLS]: 700 });
    expect(feb.byCategory).toEqual({ [FOOD]: 30, [BILLS]: 20, [UNCATEGORIZED_ID]: 25 });
    expect(feb).toMatchObject({ spent: 75, income: 1500, isCurrent: true, isFuture: false });
    expect(mar.isFuture).toBe(true);
    expect(y.totals).toEqual({ spent: 895, income: 3500 });
    expect(y.previousDecember).toEqual({ spent: 40, byCategory: { [FOOD]: 40 } });
    expect(y.hasEarlier).toBe(true);
  });

  it('resolves budgets with rollover and orders categories by spend', async () => {
    const y = await loadCategoryYear(2026, '2026-02-20', fakeDb(budgets, txs));
    // January: 100 budget, 120 spent, rollover on → February gets 100 - 20.
    expect(y.months[0].budgets).toEqual({ [FOOD]: 100 });
    expect(y.months[1].budgets).toEqual({ [FOOD]: 80, [FUN]: 30 });

    expect(y.categories.map((c) => c.id)).toEqual([BILLS, FOOD, FUN, UNCATEGORIZED_ID]);
    const bills = y.categories[0];
    expect(bills).toMatchObject({ name: 'Bills', total: 720, peak: 700 });
    // Budgeted but nothing spent this year still gets a row.
    expect(y.categories[2]).toMatchObject({ name: 'Fun', total: 0 });
  });

  it('reports no earlier data for the first year', async () => {
    const y = await loadCategoryYear(2025, '2026-02-20', fakeDb([], txs));
    expect(y.hasEarlier).toBe(false);
    expect(y.months.every((m) => !m.isFuture)).toBe(true);
  });
});
