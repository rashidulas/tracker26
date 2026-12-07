'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Shapes,
} from 'lucide-react';
import { AskButton } from '@/components/assistant/AskAssistant';
import { useToast } from '@/components/ToastProvider';
import { budgetStatus, monthPacing, type BudgetStatus } from '@/lib/budgets';
import { daysInMonth } from '@/lib/dates';
import { formatCurrency } from '@/lib/utils';
import {
  UNCATEGORIZED_ID,
  type CategoryColumn,
  type CategoryMonth,
  type CategoryYearData,
} from '@/lib/categorySpendingTypes';
import { getCategorySpending } from './actions';

type View = 'month' | 'year';
type Shade = 'amount' | 'budget';

const VIEW_KEY = 'home.categorySpending.view';
const SHADE_KEY = 'home.categorySpending.shade';
/** Rows shown in the month list before "Show all". */
const MONTH_ROWS = 6;

const BAR: Record<BudgetStatus, string> = {
  over: 'bg-danger',
  near: 'bg-warning',
  ahead: 'bg-[rgba(232,196,104,0.7)]',
  ok: 'bg-mint',
};

// ---------- formatting ----------

/** "$748", "$1.2k", "$12k": short enough for a grid cell. */
function compact(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 9999.5) return `${sign}$${Math.round(abs / 1000)}k`;
  if (abs >= 999.5) return `${sign}$${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${sign}$${Math.round(abs)}`;
}

const money0 = (n: number) => formatCurrency(n, { decimals: 0 });

function expensesHref(categoryId: string | null, from: string, to: string) {
  const params = new URLSearchParams();
  if (categoryId && categoryId !== UNCATEGORIZED_ID) params.set('category', categoryId);
  params.set('from', from);
  params.set('to', to);
  return `/transactions/expenses?${params}`;
}

function monthHref(categoryId: string | null, key: string) {
  const first = `${key}-01`;
  return expensesHref(categoryId, first, `${key}-${String(daysInMonth(first)).padStart(2, '0')}`);
}

function CategoryChip({ category, size = 'md' }: { category: CategoryColumn; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'w-6 h-6 text-xs rounded-md' : 'w-9 h-9 text-base rounded-xl';
  return (
    <span
      aria-hidden="true"
      className={`${box} shrink-0 flex items-center justify-center border border-white/5`}
      style={{ backgroundColor: `${category.color}22` }}
    >
      {category.icon ? (
        category.icon
      ) : (
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: category.color }} />
      )}
    </span>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ElementType }[];
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex p-0.5 rounded-lg bg-graphite-surface-2 border border-graphite-border-subtle"
    >
      {options.map((o) => {
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs transition-colors ${
              value === o.value ? 'bg-mint-dim text-mint font-medium' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {Icon && <Icon size={13} aria-hidden="true" />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Stepper({
  label,
  unit,
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
  busy,
}: {
  label: string;
  /** "month" or "year", for the arrow buttons' names. */
  unit: string;
  onPrev: () => void;
  onNext: () => void;
  prevDisabled: boolean;
  nextDisabled: boolean;
  busy: boolean;
}) {
  const btn =
    'w-8 h-8 rounded-lg flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-graphite-surface-2 disabled:opacity-30 disabled:pointer-events-none transition-colors';
  return (
    <div className="inline-flex items-center gap-1">
      <button type="button" className={btn} onClick={onPrev} disabled={prevDisabled || busy} aria-label={`Previous ${unit}`}>
        <ChevronLeft size={16} aria-hidden="true" />
      </button>
      <span
        className={`min-w-[7.5rem] text-center text-sm font-medium text-ink tabular-nums ${busy ? 'opacity-50' : ''}`}
        aria-live="polite"
      >
        {label}
      </span>
      <button type="button" className={btn} onClick={onNext} disabled={nextDisabled || busy} aria-label={`Next ${unit}`}>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  tone = 'ink',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'ink' | 'mint' | 'danger';
}) {
  const color = tone === 'mint' ? 'text-mint' : tone === 'danger' ? 'text-danger' : 'text-ink';
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-[0.12em] text-ink-muted">{label}</dt>
      <dd className={`mt-0.5 text-lg sm:text-xl font-semibold money tabular-nums truncate ${color}`}>{value}</dd>
      {sub && <dd className="text-[11px] text-ink-muted">{sub}</dd>}
    </div>
  );
}

/** Twelve tiny bars, one per month, the selected month highlighted. */
function MonthBars({ values, selected, max }: { values: number[]; selected: number; max: number }) {
  return (
    <div className="flex items-end gap-[2px] h-6" aria-hidden="true">
      {values.map((v, i) => (
        <span
          key={i}
          className={`w-[4px] rounded-sm ${i === selected ? 'bg-mint' : 'bg-[rgba(133,139,150,0.35)]'}`}
          style={{ height: `${v > 0 ? Math.max(8, (v / (max || 1)) * 100) : 4}%` }}
        />
      ))}
    </div>
  );
}

// ---------- month view ----------

interface MonthRow {
  category: CategoryColumn;
  spent: number;
  budget: number | null;
  prevSpent: number;
  status: BudgetStatus | null;
}

function MonthView({
  data,
  monthIndex,
}: {
  data: CategoryYearData;
  monthIndex: number;
}) {
  const [showAll, setShowAll] = useState(false);
  const month = data.months[monthIndex];
  const prev =
    monthIndex > 0 ? data.months[monthIndex - 1] : { ...data.previousDecember, label: 'Dec' };
  const pace = monthPacing(month.key, data.today);

  const rows: MonthRow[] = data.categories
    .map((category) => {
      const spent = month.byCategory[category.id] ?? 0;
      const budget = month.budgets[category.id] ?? null;
      return {
        category,
        spent,
        budget,
        prevSpent: prev.byCategory[category.id] ?? 0,
        status: budget !== null ? budgetStatus(spent, budget, pace.fraction) : null,
      };
    })
    .filter((r) => r.spent > 0 || (r.budget ?? 0) > 0)
    .sort((a, b) => b.spent - a.spent || (b.budget ?? 0) - (a.budget ?? 0));

  const budgeted = rows.filter((r) => r.budget !== null);
  const budgetTotal = budgeted.reduce((s, r) => s + (r.budget ?? 0), 0);
  const budgetSpent = budgeted.reduce((s, r) => s + r.spent, 0);
  const over = budgeted.filter((r) => r.status === 'over');
  const maxSpent = Math.max(1, ...rows.map((r) => r.spent));
  const saved = month.income - month.spent;
  const shown = showAll ? rows : rows.slice(0, MONTH_ROWS);

  return (
    <div>
      <dl className="grid grid-cols-3 gap-3 sm:gap-6 pb-4 mb-4 border-b border-graphite-border-subtle">
        <Stat label="Spent" value={money0(month.spent)} />
        <Stat label="Income" value={money0(month.income)} />
        <Stat
          label={saved >= 0 ? 'Saved' : 'Overspent'}
          value={money0(Math.abs(saved))}
          tone={month.income === 0 && month.spent === 0 ? 'ink' : saved >= 0 ? 'mint' : 'danger'}
        />
      </dl>

      {(budgetTotal > 0 || pace.isCurrent || prev.spent > 0) && (
        <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
          {pace.isCurrent && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(61,206,166,0.22)] bg-mint-dim px-2.5 py-1 text-mint">
              <span className="w-1.5 h-1.5 rounded-full bg-mint animate-pulse" aria-hidden="true" />
              In progress · day {pace.daysElapsed} of {pace.daysInMonth}
            </span>
          )}
          {budgetTotal > 0 && (
            <span className="rounded-full border border-graphite-border-subtle bg-[rgba(26,31,40,0.6)] px-2.5 py-1 text-ink-secondary money">
              {money0(budgetSpent)} of {money0(budgetTotal)} budgeted
            </span>
          )}
          {over.length > 0 && (
            <span className="rounded-full border border-[rgba(240,113,120,0.25)] bg-danger-dim px-2.5 py-1 text-danger">
              {over.length} over budget
            </span>
          )}
          {prev.spent > 0 && !pace.isCurrent && month.spent > 0 && (
            <span className="text-ink-muted">
              {month.spent >= prev.spent ? '↑' : '↓'}{' '}
              {Math.abs(((month.spent - prev.spent) / prev.spent) * 100).toFixed(0)}% vs {prev.label}
            </span>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-muted">
          {month.isFuture ? 'This month has not started yet.' : `No spending logged in ${month.longLabel}.`}
        </p>
      ) : (
        <ul className="space-y-1">
          {shown.map((row, i) => (
            <MonthRowItem
              key={row.category.id}
              row={row}
              index={i}
              month={month}
              monthIndex={monthIndex}
              data={data}
              total={month.spent}
              maxSpent={maxSpent}
              paceFraction={pace.isCurrent ? pace.fraction : null}
              prevLabel={prev.label}
            />
          ))}
        </ul>
      )}

      {rows.length > MONTH_ROWS && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 w-full rounded-xl py-2.5 text-sm text-ink-secondary hover:text-ink hover:bg-[rgba(26,31,40,0.6)] transition-colors"
          aria-expanded={showAll}
        >
          {showAll
            ? 'Show fewer'
            : `Show all ${rows.length} categories · ${money0(
                rows.slice(MONTH_ROWS).reduce((s, r) => s + r.spent, 0)
              )} more`}
        </button>
      )}
    </div>
  );
}

function MonthRowItem({
  row,
  index,
  month,
  monthIndex,
  data,
  total,
  maxSpent,
  paceFraction,
  prevLabel,
}: {
  row: MonthRow;
  index: number;
  month: CategoryMonth;
  monthIndex: number;
  data: CategoryYearData;
  total: number;
  maxSpent: number;
  paceFraction: number | null;
  prevLabel: string;
}) {
  const { category, spent, budget, prevSpent, status } = row;
  const share = total > 0 ? (spent / total) * 100 : 0;
  const used = budget ? spent / budget : 0;
  const fill = budget !== null ? Math.min(1, budget > 0 ? used : spent > 0 ? 1 : 0) : spent / maxSpent;
  const remaining = budget !== null ? budget - spent : 0;
  const yearValues = data.months.map((m) => m.byCategory[category.id] ?? 0);
  // A month in progress isn't comparable with a whole one.
  const showDelta = paceFraction === null && prevSpent > 0 && spent > 0;
  const delta = showDelta ? (spent - prevSpent) / prevSpent : 0;

  let meta: React.ReactNode;
  if (budget !== null) {
    meta =
      remaining < 0 ? (
        <span className="text-danger font-medium">{formatCurrency(-remaining)} over</span>
      ) : (
        <span>{formatCurrency(remaining)} left</span>
      );
  } else {
    meta = <span>{share.toFixed(0)}% of spending</span>;
  }

  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 8) * 0.03, duration: 0.25 }}
    >
      <Link
        href={monthHref(category.id, month.key)}
        className="group grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-2.5 -mx-2 hover:bg-[rgba(26,31,40,0.6)] focus-visible:bg-[rgba(26,31,40,0.6)] transition-colors"
        aria-label={`${category.name}: ${formatCurrency(spent)}${
          budget !== null ? ` of ${formatCurrency(budget)} budget` : ''
        } in ${month.longLabel} — view transactions`}
      >
        <CategoryChip category={category} />
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium text-ink truncate">{category.name}</span>
            <span className="text-[11px] text-ink-muted money shrink-0 sm:hidden">{meta}</span>
          </div>
          <div className="relative mt-1.5">
            <div className="h-2 rounded-full bg-graphite-surface-2 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(spent > 0 ? 2 : 0, fill * 100)}%` }}
                transition={{ delay: 0.1 + Math.min(index, 8) * 0.04, duration: 0.6, ease: [0.25, 0.46, 0.45, 0.94] }}
                className={`h-full rounded-full ${status ? BAR[status] : 'bg-[rgba(133,139,150,0.5)]'}`}
              />
            </div>
            {budget !== null && paceFraction !== null && (
              <span
                aria-hidden="true"
                title="How far through the month we are"
                className="absolute -top-[3px] h-3.5 w-0.5 rounded bg-[rgba(240,242,245,0.75)]"
                style={{ left: `calc(${paceFraction * 100}% - 1px)` }}
              />
            )}
          </div>
          <p className="mt-1 hidden sm:flex items-center gap-1.5 text-[11px] text-ink-muted money">
            {meta}
            {budget !== null && <span>· {money0(budget)} budget</span>}
            {budget !== null && <span>· {share.toFixed(0)}% of spending</span>}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="hidden md:block" title={`${category.name} each month of ${data.year}`}>
            <MonthBars values={yearValues} selected={monthIndex} max={category.peak} />
          </div>
          <div className="text-right min-w-[4.5rem]">
            <p className="text-sm font-semibold text-ink money tabular-nums">{formatCurrency(spent)}</p>
            {showDelta ? (
              <p
                className={`inline-flex items-center gap-0.5 text-[11px] money ${
                  delta > 0.005 ? 'text-danger' : delta < -0.005 ? 'text-mint' : 'text-ink-muted'
                }`}
                title={`${formatCurrency(prevSpent)} in ${prevLabel}`}
              >
                {delta > 0.005 ? (
                  <ArrowUpRight size={12} aria-hidden="true" />
                ) : delta < -0.005 ? (
                  <ArrowDownRight size={12} aria-hidden="true" />
                ) : null}
                {Math.abs(delta * 100).toFixed(0)}% vs {prevLabel}
              </p>
            ) : prevSpent > 0 ? (
              <p className="text-[11px] text-ink-muted money">
                {prevLabel} {money0(prevSpent)}
              </p>
            ) : null}
          </div>
        </div>
      </Link>
    </motion.li>
  );
}

// ---------- year view ----------

/** Mint shading steps; index 0 is "nothing spent". */
const SHADES = [0, 0.07, 0.14, 0.22, 0.32, 0.45];

function shadeStep(t: number): number {
  if (t <= 0) return 0;
  return Math.min(SHADES.length - 1, 1 + Math.floor(Math.min(t, 0.999) * (SHADES.length - 1)));
}

interface Selected {
  categoryId: string;
  monthIndex: number;
}

function YearGrid({ data, shade }: { data: CategoryYearData; shade: Shade }) {
  const [selected, setSelected] = useState<Selected | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // On a narrow screen, open with the latest months in view.
  useEffect(() => {
    const box = scroller.current;
    const now = box?.querySelector<HTMLElement>('[data-current-month]');
    if (!box || !now) return;
    box.scrollLeft = Math.max(0, now.offsetLeft + now.offsetWidth - box.clientWidth + 160);
  }, []);
  const elapsed = data.months.filter((m) => !m.isFuture);
  const maxCell = Math.max(
    1,
    ...data.months.flatMap((m) => Object.values(m.byCategory))
  );
  // The month whose budget the "Budget" column shows: this month, or the
  // last month of the year with any budget.
  const refMonth =
    data.months.find((m) => m.isCurrent) ??
    [...data.months].reverse().find((m) => Object.keys(m.budgets).length > 0) ??
    data.months[11];
  const overCells = data.categories.reduce(
    (n, c) =>
      n +
      data.months.filter((m) => {
        const b = m.budgets[c.id];
        return b !== undefined && (m.byCategory[c.id] ?? 0) > b + 0.005;
      }).length,
    0
  );

  if (data.categories.length === 0) {
    return <p className="py-10 text-center text-sm text-ink-muted">No spending logged in {data.year}.</p>;
  }

  const cellBg = (spent: number, budget: number | undefined) => {
    const t = shade === 'budget' ? (budget ? spent / budget : 0) : Math.sqrt(spent / maxCell);
    return `rgba(61, 206, 166, ${SHADES[shadeStep(t)]})`;
  };

  const sel = selected && data.categories.find((c) => c.id === selected.categoryId);
  const selMonth = selected ? data.months[selected.monthIndex] : null;

  const th =
    'px-2 py-2 text-[11px] font-medium text-ink-muted uppercase tracking-[0.08em] text-right whitespace-nowrap';
  const stickyCol =
    'sticky left-0 z-10 bg-graphite-surface text-left pl-3 pr-2 shadow-[1px_0_0_0_var(--border-subtle)]';

  return (
    <div>
      <div className="relative -mx-5 sm:-mx-6">
        <div ref={scroller} className="overflow-x-auto overscroll-x-contain [scrollbar-width:thin]">
          <table className="w-full min-w-[760px] border-separate border-spacing-0 text-xs">
            <caption className="sr-only">
              Spending by category and month in {data.year}. Cells over that month&apos;s budget are marked over.
            </caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  className={`${th.replace('text-right', '')} ${stickyCol} min-w-[7.5rem] sm:min-w-[11rem]`}
                >
                  Category
                </th>
                {data.months.map((m) => (
                  <th
                    key={m.key}
                    scope="col"
                    data-current-month={m.isCurrent || undefined}
                    className={`${th} ${m.isCurrent ? 'text-mint' : ''} ${m.isFuture ? 'opacity-50' : ''}`}
                  >
                    {m.label}
                    {m.isCurrent && <span className="sr-only"> (this month)</span>}
                  </th>
                ))}
                <th scope="col" className={`${th} pl-4 border-l border-graphite-border-subtle`}>
                  Total
                </th>
                <th scope="col" className={th}>
                  Avg/mo
                </th>
                <th scope="col" className={`${th} pr-3`} title={`Budget for ${refMonth.longLabel}`}>
                  Budget
                </th>
              </tr>
            </thead>
            <tbody>
              {data.categories.map((c) => {
                const budget = refMonth.budgets[c.id];
                return (
                  <tr key={c.id} className="group">
                    <th
                      scope="row"
                      className={`${stickyCol} py-1 font-normal group-hover:bg-graphite-surface-hover transition-colors`}
                    >
                      <Link
                        href={expensesHref(c.id, `${data.year}-01-01`, `${data.year}-12-31`)}
                        className="flex items-center gap-2 min-w-0 text-ink hover:text-mint"
                      >
                        <CategoryChip category={c} size="sm" />
                        <span className="truncate max-w-[5.5rem] sm:max-w-[9rem]">{c.name}</span>
                      </Link>
                    </th>
                    {data.months.map((m, mi) => {
                      const spent = m.byCategory[c.id] ?? 0;
                      const b = m.budgets[c.id];
                      const over = b !== undefined && spent > b + 0.005;
                      const isSel = selected?.categoryId === c.id && selected.monthIndex === mi;
                      if (m.isFuture) {
                        return (
                          <td key={m.key} className="px-0.5 py-0.5 text-right text-[rgba(133,139,150,0.45)]">
                            <span className="block px-1.5 py-1.5">·</span>
                          </td>
                        );
                      }
                      return (
                        <td
                          key={m.key}
                          className={`px-0.5 py-0.5 ${m.isCurrent ? 'bg-[rgba(61,206,166,0.05)]' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelected({ categoryId: c.id, monthIndex: mi })}
                            onMouseEnter={() => setSelected({ categoryId: c.id, monthIndex: mi })}
                            aria-label={`${c.name}, ${m.longLabel}: ${formatCurrency(spent)}${
                              b !== undefined ? ` of ${formatCurrency(b)} budget${over ? ', over budget' : ''}` : ''
                            }`}
                            aria-pressed={isSel}
                            className={`relative block w-full min-w-[3.25rem] rounded-md px-1.5 py-1.5 text-right money tabular-nums transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-mint ${
                              isSel ? 'ring-1 ring-[rgba(240,242,245,0.6)]' : ''
                            } ${
                              over
                                ? 'text-danger font-semibold'
                                : spent > 0
                                  ? 'text-ink'
                                  : 'text-[rgba(133,139,150,0.55)]'
                            }`}
                            style={{ backgroundColor: spent > 0 ? cellBg(spent, b) : undefined }}
                          >
                            {over && (
                              <span
                                aria-hidden="true"
                                className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-danger border-l-transparent rounded-tr-md"
                              />
                            )}
                            {spent > 0 ? compact(spent) : '–'}
                          </button>
                        </td>
                      );
                    })}
                    <td className="pl-4 pr-2 py-1 text-right font-semibold text-ink money tabular-nums border-l border-graphite-border-subtle">
                      {compact(c.total)}
                    </td>
                    <td className="px-2 py-1 text-right text-ink-secondary money tabular-nums">
                      {compact(c.total / Math.max(1, elapsed.length))}
                    </td>
                    <td className="pl-2 pr-3 py-1 text-right text-ink-muted money tabular-nums">
                      {budget !== undefined ? compact(budget) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <SummaryRow
                label="Spent"
                months={data.months}
                value={(m) => m.spent}
                total={data.totals.spent}
                avg={data.totals.spent / Math.max(1, elapsed.length)}
                className="text-ink font-semibold"
                stickyCol={stickyCol}
                first
                budget={Object.values(refMonth.budgets).reduce((s, x) => s + x, 0) || undefined}
              />
              <SummaryRow
                label="Income"
                months={data.months}
                value={(m) => m.income}
                total={data.totals.income}
                avg={data.totals.income / Math.max(1, elapsed.length)}
                className="text-ink-secondary"
                stickyCol={stickyCol}
              />
              <SummaryRow
                label="Saved"
                months={data.months}
                value={(m) => m.income - m.spent}
                total={data.totals.income - data.totals.spent}
                avg={(data.totals.income - data.totals.spent) / Math.max(1, elapsed.length)}
                signed
                stickyCol={stickyCol}
              />
            </tfoot>
          </table>
        </div>
        {/* Edge fade: hints that the grid scrolls sideways on small screens. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-graphite-surface to-transparent lg:hidden"
        />
      </div>

      <div className="mt-4 min-h-[3.25rem] rounded-xl border border-graphite-border-subtle bg-[rgba(26,31,40,0.45)] px-3.5 py-2.5">
        {sel && selMonth ? (
          <CellDetail category={sel} month={selMonth} data={data} monthIndex={selected!.monthIndex} />
        ) : (
          <p className="text-xs text-ink-muted py-1.5">
            Tap a cell to see the month, its budget and the change from the month before.
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          {shade === 'budget' ? '0%' : 'Less'}
          <span className="inline-flex" aria-hidden="true">
            {SHADES.slice(1).map((a) => (
              <span key={a} className="w-4 h-3 first:rounded-l last:rounded-r" style={{ backgroundColor: `rgba(61, 206, 166, ${a})` }} />
            ))}
          </span>
          {shade === 'budget' ? '100% of budget' : 'More'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="relative w-4 h-3 rounded-sm bg-graphite-surface-2" aria-hidden="true">
            <span className="absolute top-0 right-0 w-0 h-0 border-t-[6px] border-l-[6px] border-t-danger border-l-transparent" />
          </span>
          Over budget{overCells > 0 ? ` (${overCells} this year)` : ''}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-4 h-3 rounded-sm bg-[rgba(61,206,166,0.12)] border border-[rgba(61,206,166,0.3)]" aria-hidden="true" />
          This month
        </span>
      </div>
    </div>
  );
}

function SummaryRow({
  label,
  months,
  value,
  total,
  avg,
  budget,
  signed = false,
  first = false,
  className = '',
  stickyCol,
}: {
  label: string;
  months: CategoryMonth[];
  value: (m: CategoryMonth) => number;
  total: number;
  avg: number;
  budget?: number;
  signed?: boolean;
  first?: boolean;
  className?: string;
  stickyCol: string;
}) {
  const tone = (n: number) => (!signed ? className : n > 0.005 ? 'text-mint' : n < -0.005 ? 'text-danger' : 'text-ink-muted');
  const border = first ? 'border-t border-graphite-border' : '';
  const fmt = (n: number) => (signed && n > 0.005 ? `+${compact(n)}` : compact(n));
  return (
    <tr>
      <th scope="row" className={`${stickyCol} ${border} py-2 text-xs font-medium text-ink-secondary`}>
        {label}
      </th>
      {months.map((m) => {
        const v = value(m);
        return (
          <td
            key={m.key}
            className={`${border} px-2 py-2 text-right whitespace-nowrap money tabular-nums ${m.isCurrent ? 'bg-[rgba(61,206,166,0.05)]' : ''} ${
              m.isFuture ? 'text-[rgba(133,139,150,0.45)]' : tone(v)
            }`}
          >
            {m.isFuture ? '·' : fmt(v)}
          </td>
        );
      })}
      <td className={`${border} pl-4 pr-2 py-2 text-right whitespace-nowrap font-semibold money tabular-nums border-l border-graphite-border-subtle ${tone(total)}`}>
        {fmt(total)}
      </td>
      <td className={`${border} px-2 py-2 text-right whitespace-nowrap money tabular-nums ${tone(avg)}`}>{fmt(avg)}</td>
      <td className={`${border} pl-2 pr-3 py-2 text-right text-ink-muted money tabular-nums`}>
        {budget !== undefined ? compact(budget) : ''}
      </td>
    </tr>
  );
}

function CellDetail({
  category,
  month,
  data,
  monthIndex,
}: {
  category: CategoryColumn;
  month: CategoryMonth;
  data: CategoryYearData;
  monthIndex: number;
}) {
  const spent = month.byCategory[category.id] ?? 0;
  const budget = month.budgets[category.id];
  const prev = monthIndex > 0 ? data.months[monthIndex - 1] : null;
  const prevSpent = prev ? prev.byCategory[category.id] ?? 0 : data.previousDecember.byCategory[category.id] ?? 0;
  const prevLabel = prev ? prev.label : 'Dec';
  const diff = budget !== undefined ? budget - spent : null;
  const change = prevSpent > 0 ? (spent - prevSpent) / prevSpent : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
      <div className="flex items-center gap-2.5 min-w-0">
        <CategoryChip category={category} size="sm" />
        <div className="min-w-0">
          <p className="text-sm text-ink truncate">
            <span className="font-medium">{category.name}</span>
            <span className="text-ink-muted"> · {month.longLabel}</span>
          </p>
          <p className="text-xs text-ink-muted money">
            <span className="text-ink font-semibold">{formatCurrency(spent)}</span>
            {budget !== undefined && (
              <>
                {' '}of {formatCurrency(budget)} budget ·{' '}
                <span className={diff! < 0 ? 'text-danger font-medium' : 'text-mint'}>
                  {formatCurrency(Math.abs(diff!))} {diff! < 0 ? 'over' : 'left'}
                </span>
              </>
            )}
            {change !== null && (
              <>
                {' '}· {change >= 0 ? '↑' : '↓'} {Math.abs(change * 100).toFixed(0)}% vs {prevLabel}
              </>
            )}
            {month.spent > 0 && spent > 0 && <> · {((spent / month.spent) * 100).toFixed(0)}% of the month</>}
          </p>
        </div>
      </div>
      {spent > 0 && (
        <Link
          href={monthHref(category.id, month.key)}
          className="inline-flex items-center gap-1 text-xs text-mint hover:text-mint-bright shrink-0"
        >
          View transactions <ArrowRight size={13} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

// ---------- panel ----------

/**
 * Where the money went, by category: this month as ranked bars against each
 * budget, or the whole year as a month × category grid (the spreadsheet view).
 */
export default function CategorySpending({ initial }: { initial: CategoryYearData }) {
  const toast = useToast();
  const [data, setData] = useState(initial);
  const currentYear = Number(initial.today.slice(0, 4));
  const defaultIndex = (d: CategoryYearData) => {
    const i = d.months.findIndex((m) => m.isCurrent);
    return i >= 0 ? i : 11;
  };
  const [monthIndex, setMonthIndex] = useState(() => defaultIndex(initial));
  const [view, setView] = useState<View>('month');
  const [shade, setShade] = useState<Shade>('amount');
  const [busy, startLoading] = useTransition();

  // A refresh (router.refresh after adding an expense) sends new data for this year.
  useEffect(() => {
    setData((d) => (d.year === initial.year ? initial : d));
  }, [initial]);

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      if (v === 'month' || v === 'year') setView(v);
      const s = localStorage.getItem(SHADE_KEY);
      if (s === 'amount' || s === 'budget') setShade(s);
    } catch {
      // Storage unavailable: keep the defaults.
    }
  }, []);

  const remember = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore.
    }
  };

  const loadYear = (year: number, pickMonth: (d: CategoryYearData) => number) => {
    startLoading(async () => {
      const result = await getCategorySpending(year);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      setData(result.data);
      setMonthIndex(pickMonth(result.data));
    });
  };

  const hasBudgets = useMemo(
    () => data.months.some((m) => Object.keys(m.budgets).length > 0),
    [data]
  );

  const month = data.months[monthIndex];
  const lastSelectable = data.year === currentYear ? defaultIndex(data) : 11;

  const prevMonth = () => {
    if (monthIndex > 0) setMonthIndex(monthIndex - 1);
    else loadYear(data.year - 1, () => 11);
  };
  const nextMonth = () => {
    if (monthIndex < lastSelectable) setMonthIndex(monthIndex + 1);
    else if (data.year < currentYear) loadYear(data.year + 1, () => 0);
  };

  const yearSaved = data.totals.income - data.totals.spent;

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.2, duration: 0.45, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="panel shadow-panel p-5 sm:p-6"
      aria-labelledby="category-spending-h"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-lg bg-mint-dim border border-[rgba(61,206,166,0.15)] flex items-center justify-center">
              <Shapes size={15} className="text-mint" aria-hidden="true" />
            </div>
            <h2 id="category-spending-h" className="text-lg font-semibold text-ink font-display">
              Spending by category
            </h2>
            <AskButton
              label="spending by category"
              className="-my-1.5"
              context={{ page: 'dashboard', item: { type: 'card', label: 'Spending by category' } }}
            />
          </div>
          <p className="text-xs text-ink-muted pl-[42px]">
            {view === 'month'
              ? 'Where the money went, against each budget'
              : 'Every month at a glance — tap a cell for details'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {view === 'month' ? (
            <Stepper
              label={month.longLabel}
              unit="month"
              onPrev={prevMonth}
              onNext={nextMonth}
              prevDisabled={monthIndex === 0 && !data.hasEarlier}
              nextDisabled={monthIndex >= lastSelectable && data.year >= currentYear}
              busy={busy}
            />
          ) : (
            <Stepper
              label={String(data.year)}
              unit="year"
              onPrev={() => loadYear(data.year - 1, () => 11)}
              onNext={() => loadYear(data.year + 1, (d) => (d.year === currentYear ? defaultIndex(d) : 11))}
              prevDisabled={!data.hasEarlier}
              nextDisabled={data.year >= currentYear}
              busy={busy}
            />
          )}
          <Segmented
            label="Show one month or the whole year"
            value={view}
            onChange={(v) => {
              setView(v);
              remember(VIEW_KEY, v);
            }}
            options={[
              { value: 'month', label: 'Month', icon: List },
              { value: 'year', label: 'Year', icon: LayoutGrid },
            ]}
          />
        </div>
      </div>

      <div className={`transition-opacity ${busy ? 'opacity-60' : ''}`}>
        {view === 'month' ? (
          <MonthView key={`${data.year}-${monthIndex}`} data={data} monthIndex={monthIndex} />
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3 pb-4 mb-4 border-b border-graphite-border-subtle">
              <dl className="grid grid-cols-3 gap-3 sm:gap-6 flex-1 min-w-[16rem]">
                <Stat label={`Spent in ${data.year}`} value={money0(data.totals.spent)} />
                <Stat label="Income" value={money0(data.totals.income)} />
                <Stat
                  label={yearSaved >= 0 ? 'Saved' : 'Overspent'}
                  value={money0(Math.abs(yearSaved))}
                  sub={
                    data.totals.income > 0 && yearSaved > 0
                      ? `${Math.round((yearSaved / data.totals.income) * 100)}% of income`
                      : undefined
                  }
                  tone={yearSaved >= 0 ? 'mint' : 'danger'}
                />
              </dl>
              {hasBudgets && (
                <Segmented
                  label="Shade cells by amount or by share of budget"
                  value={shade}
                  onChange={(s) => {
                    setShade(s);
                    remember(SHADE_KEY, s);
                  }}
                  options={[
                    { value: 'amount', label: 'Amount' },
                    { value: 'budget', label: '% of budget' },
                  ]}
                />
              )}
            </div>
            <YearGrid key={data.year} data={data} shade={hasBudgets ? shade : 'amount'} />
          </>
        )}
      </div>
    </motion.section>
  );
}
