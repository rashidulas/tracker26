'use client';

import { useEffect, useState, useTransition } from 'react';
import { motion } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, Flame, Plus } from 'lucide-react';
import Button from '@/components/Button';
import { useQuickAdd } from '@/components/quickadd/QuickAddProvider';
import { useToast } from '@/components/ToastProvider';
import { formatCurrency } from '@/lib/utils';
import {
  addDays,
  eachDay,
  formatDay,
  parseDay,
  startOfMonthDay,
  type DayString,
} from '@/lib/dates';
import { bestStreak, currentStreak } from '@/lib/streak';
import { setDayLogged } from './actions';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** How many months back the arrows go (the server sends about 13 months of days). */
const MAX_MONTHS_BACK = 12;

type DayExpenses = { count: number; total: number };

/**
 * A month calendar for the logging streak. Pick a day, add what you spent,
 * then mark it done; the streak counts consecutive days marked done.
 */
export default function ExpenseStreak({
  today,
  doneDays,
  expensesByDay,
}: {
  today: DayString;
  /** Days marked as fully logged. */
  doneDays: DayString[];
  expensesByDay: Record<DayString, DayExpenses>;
}) {
  const { openForDate } = useQuickAdd();
  const toast = useToast();
  const [monthOffset, setMonthOffset] = useState(0);
  const [selected, setSelected] = useState<DayString>(today);
  const [done, setDone] = useState(() => new Set(doneDays));
  const [saving, startSaving] = useTransition();

  // Pick up the server's list again after a refresh (e.g. another tab).
  useEffect(() => setDone(new Set(doneDays)), [doneDays]);

  const streak = currentStreak(done, today);
  const best = bestStreak(done);
  const todayDone = done.has(today);

  const first = startOfMonthDay(today, monthOffset);
  const last = addDays(startOfMonthDay(first, 1), -1);
  const days = eachDay(first, last);
  const leading = (parseDay(first).getUTCDay() + 6) % 7; // Monday-first
  const elapsed = days.filter((d) => d <= today);
  const doneInMonth = elapsed.filter((d) => done.has(d)).length;

  const selectedDone = done.has(selected);
  const selectedExpenses = expensesByDay[selected];

  const toggleSelected = () => {
    const day = selected;
    const next = !done.has(day);
    const apply = (value: boolean) =>
      setDone((prev) => {
        const copy = new Set(prev);
        if (value) copy.add(day);
        else copy.delete(day);
        return copy;
      });
    apply(next);
    startSaving(async () => {
      const result = await setDayLogged(day, next);
      if (!result.success) {
        apply(!next);
        toast.error(result.error);
      }
    });
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.21, duration: 0.45 }}
      className="panel shadow-panel p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-[17rem_minmax(0,1fr)] gap-6 lg:gap-8"
      aria-labelledby="expense-streak-h"
    >
      <div className="flex flex-col">
        <div className="flex items-center gap-2.5 mb-1">
          <div className="w-8 h-8 rounded-lg bg-warning-dim border border-warning/15 flex items-center justify-center">
            <Flame size={15} className="text-warning" aria-hidden="true" />
          </div>
          <h2 id="expense-streak-h" className="text-lg font-semibold text-ink font-display">
            Logging streak
          </h2>
        </div>
        <p className="text-xs text-ink-muted pl-[42px]">Days you marked as fully logged</p>

        <div className="mt-4 flex items-end gap-6">
          <div>
            <p className="text-3xl font-semibold text-ink tracking-tight money">
              {streak}
              <span className="text-sm font-medium text-ink-muted ml-1.5">
                day{streak === 1 ? '' : 's'}
              </span>
            </p>
            <p className="text-xs text-ink-muted mt-0.5">Current streak</p>
          </div>
          <div>
            <p className="text-lg font-semibold text-ink-secondary money">{best}</p>
            <p className="text-xs text-ink-muted mt-0.5">Best</p>
          </div>
          <div>
            <p className="text-lg font-semibold text-ink-secondary money">
              {doneInMonth}/{elapsed.length}
            </p>
            <p className="text-xs text-ink-muted mt-0.5">{formatDay(first, { month: 'short' })}</p>
          </div>
        </div>

        <p className={`text-xs mt-3 ${todayDone ? 'text-mint' : 'text-warning'}`}>
          {todayDone
            ? 'Today is marked done.'
            : streak > 0
              ? 'Mark today done to keep your streak going.'
              : 'Mark today done to start a streak.'}
        </p>

        <div
          className="mt-5 lg:mt-auto rounded-xl border border-graphite-border-subtle bg-graphite-surface-2 p-4"
          aria-live="polite"
        >
          <p className="text-sm font-medium text-ink">
            {formatDay(selected, { weekday: 'long', month: 'short', day: 'numeric' })}
            {selected === today && <span className="text-ink-muted font-normal"> · Today</span>}
          </p>
          <p className="text-xs text-ink-muted mt-0.5">
            {selectedExpenses
              ? `${selectedExpenses.count} expense${selectedExpenses.count === 1 ? '' : 's'} · ${formatCurrency(selectedExpenses.total)}`
              : 'No expenses on this day'}
          </p>
          <div className="flex gap-2 mt-3">
            <Button
              size="sm"
              variant={selectedDone ? 'secondary' : 'primary'}
              onClick={toggleSelected}
              disabled={saving}
              className="flex-1"
              aria-pressed={selectedDone}
            >
              <Check size={15} strokeWidth={2.5} />
              {selectedDone ? 'Done · undo' : 'Mark as done'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => openForDate(selected)}>
              <Plus size={15} />
              Expense
            </Button>
          </div>
        </div>
      </div>

      <div className="min-w-0">
        <div className="flex items-center justify-between mb-3">
          <button
            type="button"
            onClick={() => setMonthOffset((m) => m - 1)}
            disabled={monthOffset <= -MAX_MONTHS_BACK}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-graphite-surface-2 disabled:opacity-30 disabled:pointer-events-none"
            aria-label="Previous month"
          >
            <ChevronLeft size={18} />
          </button>
          <p className="text-sm font-medium text-ink-secondary">
            {formatDay(first, { month: 'long', year: 'numeric' })}
          </p>
          <button
            type="button"
            onClick={() => setMonthOffset((m) => m + 1)}
            disabled={monthOffset >= 0}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-graphite-surface-2 disabled:opacity-30 disabled:pointer-events-none"
            aria-label="Next month"
          >
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {WEEKDAYS.map((w) => (
            <span key={w} className="text-center text-[11px] text-ink-muted" aria-hidden="true">
              <span className="sm:hidden">{w[0]}</span>
              <span className="hidden sm:inline">{w}</span>
            </span>
          ))}
          {Array.from({ length: leading }, (_, i) => (
            <span key={`pad-${i}`} aria-hidden="true" />
          ))}
          {days.map((day) => {
            const dayNum = Number(day.slice(8));
            if (day > today) {
              return (
                <span
                  key={day}
                  className="h-12 sm:h-14 rounded-lg border border-graphite-border-subtle p-1.5 text-[11px] text-ink-muted opacity-40"
                  aria-hidden="true"
                >
                  {dayNum}
                </span>
              );
            }
            const isDone = done.has(day);
            const isToday = day === today;
            const isSelected = day === selected;
            const spent = expensesByDay[day];
            const label = formatDay(day, { month: 'short', day: 'numeric' });
            return (
              <button
                key={day}
                type="button"
                onClick={() => setSelected(day)}
                aria-pressed={isSelected}
                aria-label={`${label}${isDone ? ', done' : ''}${
                  spent ? `, ${spent.count} expense${spent.count === 1 ? '' : 's'}` : ''
                }`}
                className={`relative h-12 sm:h-14 rounded-lg p-1.5 flex flex-col justify-between text-left text-[11px] font-medium transition-colors ${
                  isDone
                    ? 'bg-mint text-graphite hover:bg-mint-bright'
                    : isToday
                      ? 'border border-dashed border-mint text-mint hover:bg-mint-dim'
                      : 'border border-graphite-border text-ink-secondary hover:border-mint hover:text-ink'
                } ${isSelected ? 'outline outline-2 outline-offset-2 outline-mint' : ''}`}
              >
                <span className="flex items-center justify-between">
                  {dayNum}
                  {isDone && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                </span>
                {spent && (
                  <span
                    className={`truncate text-[10px] money ${isDone ? 'text-graphite' : 'text-ink-muted'}`}
                    aria-hidden="true"
                  >
                    <span className="sm:hidden">•</span>
                    <span className="hidden sm:inline">{formatCurrency(spent.total, { decimals: 0 })}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </motion.section>
  );
}
