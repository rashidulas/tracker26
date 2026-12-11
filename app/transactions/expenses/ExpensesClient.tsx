'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, Filter, X, Camera, Receipt, ArrowRight, Users } from 'lucide-react';
import Modal from '@/components/Modal';
import Button from '@/components/Button';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { useToast } from '@/components/ToastProvider';
import ExpenseForm, { type FriendOption } from './ExpenseForm';
import ReceiptScanner from './ReceiptScanner';
import {
  deleteTransactions,
  duplicateTransactions,
  recategorizeTransactions,
} from '@/app/transactions/actions';
import { formatCurrency, formatDate } from '@/lib/utils';
import {
  buildMonthOptions,
  currentMonthKey,
  dayKey,
  groupByDay,
  localTodayKey,
  matchesSearch,
  monthKey,
  prependNew,
} from '@/lib/transactionList';
import {
  BulkActionBar,
  EmptyResults,
  GroupedList,
  ListToolbar,
  TransactionRow,
  useDebouncedValue,
  useMonthParam,
  useSelection,
} from '@/components/transactions/TransactionList';
import { useQuickAdd } from '@/components/quickadd/QuickAddProvider';
import { useExpenseSaved } from '@/components/quickadd/useExpenseSaved';
import {
  onExpenseEvent,
  type ExpenseFriendShare,
  type ExpenseRow,
} from '@/lib/expenseEvents';
import { expenseCategoryAllocations, myShareOfExpense } from '@/lib/expenseAllocations';
import type { ExpenseSaveResult, MerchantSuggestion } from './ExpenseForm';
import { useMerchantRulePrompt } from '@/components/merchants/MerchantRulePrompt';
import { normalizeMerchantName } from '@/lib/merchants';
import { SmartFilterChips, useSmartSearch } from '@/components/transactions/SmartSearch';
import { matchesFilters } from '@/lib/transactionFilters';

interface Expense {
  id: string;
  date: Date;
  amount: number;
  kind: string;
  categoryId: string | null;
  subcategoryId?: string | null;
  accountId: string | null;
  merchantOrSource: string | null;
  notes: string | null;
  tags: string[];
  splitItems?: Array<{ categoryId: string; amount: number }> | null;
  category: { id: string; name: string; icon: string | null } | null;
  subcategory?: { id: string; name: string } | null;
  account: { id: string; name: string } | null;
  toAccount: { id: string; name: string } | null;
  sharedAmount?: number | null;
  friendEntries?: ExpenseFriendShare[];
  /** The friend this expense paid back, if any. */
  friendPayments?: { friend: { id: string; name: string } }[];
}

/** Your spending on a row: a split expense counts only your share. */
function myShare(e: Pick<Expense, 'kind' | 'amount' | 'sharedAmount'>) {
  return e.kind === 'EXPENSE' ? myShareOfExpense(e) : e.amount;
}

interface ExpensesClientProps {
  initialExpenses: Expense[];
  friends?: FriendOption[];
  categories: Array<{
    id: string;
    name: string;
    icon?: string | null;
    color?: string | null;
    subcategories?: Array<{ id: string; name: string }>;
  }>;
  accounts: Array<{ id: string; name: string }>;
  merchants?: MerchantSuggestion[];
}

/** The part of an expense that belongs to `categoryId` (split items included). */
function categoryShare(
  e: {
    amount: number;
    categoryId: string | null;
    splitItems?: Array<{ categoryId: string; amount: number }> | null;
    sharedAmount?: number | null;
  },
  categoryId: string
): number {
  return expenseCategoryAllocations(e)
    .filter((s) => s.categoryId === categoryId)
    .reduce((sum, s) => sum + s.amount, 0);
}

const EMPTY_FILTERS = { startDate: '', endDate: '', categoryId: '', subcategoryId: '', accountId: '' };

export default function ExpensesClient({
  initialExpenses,
  friends = [],
  categories,
  accounts,
  merchants = [],
}: ExpensesClientProps) {
  const router = useRouter();
  const merchantRule = useMerchantRulePrompt();
  const searchParams = useSearchParams();
  const toast = useToast();
  const quickAdd = useQuickAdd();
  const announceSaved = useExpenseSaved();

  // Server data wins whenever it is refreshed (router.refresh / revalidation).
  const [expenses, setExpenses] = useState(initialExpenses);
  useEffect(() => setExpenses(initialExpenses), [initialExpenses]);
  // Rows deleted in the UI whose delete hasn't been committed yet (Undo window).
  const [pendingDelete, setPendingDelete] = useState<Set<string>>(() => new Set());

  // Saves from the global quick-add (or Undo) update the list in place.
  useEffect(
    () =>
      onExpenseEvent((event) => {
        if (event.type === 'removed') {
          setExpenses((prev) => prev.filter((e) => e.id !== event.id));
          return;
        }
        const row = event.row as ExpenseRow & Expense;
        // Card and debt payments are transfers; they belong on the Transfers list.
        if (row.kind !== 'EXPENSE') {
          setExpenses((prev) => prev.filter((e) => e.id !== row.id));
          return;
        }
        setExpenses((prev) => [row, ...prev.filter((e) => e.id !== row.id)]);
      }),
    []
  );

  // ?category=&account=&from=&to= (e.g. links from Insights and Budgets) pre-fill the filters.
  const linkedFilters = {
    ...EMPTY_FILTERS,
    startDate: searchParams.get('from') || '',
    endDate: searchParams.get('to') || '',
    categoryId: searchParams.get('category') || '',
    accountId: searchParams.get('account') || '',
  };
  const hasLinkedFilters = Object.values(linkedFilters).some(Boolean);
  const [month, setMonth] = useMonthParam(
    searchParams.get('month') || (hasLinkedFilters ? 'all' : currentMonthKey())
  );
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 200);
  const [filters, setFilters] = useState(linkedFilters);
  const [showFilters, setShowFilters] = useState(hasLinkedFilters);
  // "coffee over $5 last month": Enter turns the query into filter chips.
  const smart = useSmartSearch('EXPENSE');
  const runSmartSearch = async () => {
    const applied = await smart.run(query);
    if (!applied) return;
    setQuery('');
    // A date range from the query replaces the month picker's month.
    if (applied.start || applied.end) setMonth('all');
  };

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  const filterSubcategories =
    categories.find((c) => c.id === filters.categoryId)?.subcategories || [];

  const monthOptions = useMemo(
    () => buildMonthOptions(expenses.map((e) => e.date)),
    [expenses]
  );

  const filteredExpenses = useMemo(
    () =>
      expenses.filter((expense) => {
        if (pendingDelete.has(expense.id)) return false;
        if (month !== 'all' && monthKey(expense.date) !== month) return false;
        const key = dayKey(expense.date);
        if (filters.startDate && key < filters.startDate) return false;
        if (filters.endDate && key > filters.endDate) return false;
        if (filters.categoryId && categoryShare(expense, filters.categoryId) === 0) return false;
        if (filters.subcategoryId && expense.subcategoryId !== filters.subcategoryId) return false;
        if (
          filters.accountId &&
          expense.accountId !== filters.accountId &&
          expense.toAccount?.id !== filters.accountId
        )
          return false;
        if (smart.active && !matchesFilters(expense, smart.filters)) return false;
        return matchesSearch(
          debouncedQuery,
          [
            expense.merchantOrSource,
            expense.notes,
            expense.category?.name,
            expense.subcategory?.name,
            expense.account?.name,
            expense.toAccount?.name,
            ...(expense.friendEntries ?? []).map((f) => f.friend.name),
            ...expense.tags,
          ],
          expense.amount
        );
      }),
    [expenses, pendingDelete, month, filters, debouncedQuery, smart.active, smart.filters]
  );

  // With a category filter, a split expense counts only its share of that category.
  const amountInView = useCallback(
    // and a friend-split expense counts only your share.
    (e: Expense) => (filters.categoryId ? categoryShare(e, filters.categoryId) : myShare(e)),
    [filters.categoryId]
  );

  const groups = useMemo(
    () => groupByDay(filteredExpenses, (e) => e.date, amountInView),
    [filteredExpenses, amountInView]
  );

  const selection = useSelection(filteredExpenses.map((e) => e.id));
  const selectedTotal = filteredExpenses
    .filter((e) => selection.selected.has(e.id))
    .reduce((sum, e) => sum + e.amount, 0);

  const totalExpenses = filteredExpenses.reduce((sum, e) => sum + amountInView(e), 0);
  const hasSplits = filteredExpenses.some((e) => (e.sharedAmount ?? 0) > 0);
  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const resetKey = `${month}|${debouncedQuery}|${JSON.stringify(filters)}|${JSON.stringify(smart.filters)}`;

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingExpense(null);
  };

  const handleSuccess = (result: ExpenseSaveResult) => {
    closeModal();
    announceSaved(result);
    router.refresh();
  };

  const setPending = (id: string, on: boolean) =>
    setPendingDelete((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const markBusy = (ids: string[], on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const handleDuplicate = async (expense: Expense) => {
    markBusy([expense.id], true);
    const result = await duplicateTransactions([expense.id], localTodayKey());
    markBusy([expense.id], false);
    if (result.success) {
      setExpenses((prev) => prependNew(prev, result.data as Expense[]));
      if (month !== 'all' && month !== currentMonthKey()) setMonth(currentMonthKey());
      toast.success(`Duplicated “${expense.merchantOrSource || expense.category?.name || 'expense'}” to today`);
    } else {
      toast.error(result.error);
    }
  };

  const handleDelete = (expense: Expense) => {
    setPending(expense.id, true);
    toast.deferred({
      message: `Deleted ${expense.merchantOrSource || expense.category?.name || 'expense'} · ${formatCurrency(expense.amount)}`,
      commit: () => deleteTransactions([expense.id]),
      errorMessage: 'Failed to delete expense',
      onUndo: () => setPending(expense.id, false),
      onFailed: () => setPending(expense.id, false),
      onCommitted: () => {
        setExpenses((prev) => prev.filter((e) => e.id !== expense.id));
        setPending(expense.id, false);
      },
    });
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selection.selected);
    if (!confirm(`Delete ${ids.length} transaction${ids.length === 1 ? '' : 's'}? This cannot be undone.`)) return;
    setBulkBusy(true);
    const result = await deleteTransactions(ids);
    setBulkBusy(false);
    if (result.success) {
      const gone = new Set(ids);
      setExpenses((prev) => prev.filter((e) => !gone.has(e.id)));
      selection.clear();
      toast.success(`Deleted ${result.count} transaction${result.count === 1 ? '' : 's'}`);
    } else {
      toast.error(result.error);
    }
  };

  const handleBulkRecategorize = async (categoryId: string) => {
    const ids = Array.from(selection.selected);
    const category = categories.find((c) => c.id === categoryId);
    if (!category) return;
    setBulkBusy(true);
    const result = await recategorizeTransactions(ids, categoryId);
    setBulkBusy(false);
    if (result.success) {
      const moved = new Set(ids);
      setExpenses((prev) =>
        prev.map((e) =>
          moved.has(e.id) && e.kind === 'EXPENSE'
            ? {
                ...e,
                categoryId,
                category: { id: category.id, name: category.name, icon: category.icon ?? null },
                subcategoryId: null,
                subcategory: null,
              }
            : e
        )
      );
      selection.clear();
      const skipped = ids.length - result.count;
      toast.success(
        `Moved ${result.count} to ${category.name}` +
          (skipped > 0 ? ` (${skipped} transfer${skipped === 1 ? '' : 's'} skipped)` : '')
      );
      // All from one merchant: offer to make it that merchant's default.
      const names = expenses
        .filter((e) => moved.has(e.id) && e.kind === 'EXPENSE' && e.merchantOrSource)
        .map((e) => e.merchantOrSource as string);
      const keys = new Set(names.map((n) => normalizeMerchantName(n)));
      const memory = names.length
        ? merchants.find((m) => normalizeMerchantName(m.name) === normalizeMerchantName(names[0]))
        : undefined;
      if (
        result.count > 0 &&
        names.length === result.count &&
        keys.size === 1 &&
        !(memory?.hasDefault && memory.categoryId === categoryId && !memory.subcategoryId)
      ) {
        merchantRule.offer({
          merchantId: memory?.merchantId ?? null,
          merchantName: names[0],
          categoryId,
          subcategoryId: null,
          categoryLabel: `${category.icon ? `${category.icon} ` : ''}${category.name}`,
        });
      }
    } else {
      toast.error(result.error);
    }
  };

  const clearAll = () => {
    setQuery('');
    setFilters(EMPTY_FILTERS);
    smart.clear();
    setMonth('all');
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-end gap-2 mb-2">
        <Button variant="secondary" onClick={() => setIsScannerOpen(true)}>
          <Camera size={18} aria-hidden="true" />
          Scan
        </Button>
        <Button onClick={() => quickAdd.open()}>
          <Plus size={18} aria-hidden="true" />
          Add Expense
        </Button>
      </div>

      <ListToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder="Search, or try “coffee over $5 last month”"
        onSmartSearch={() => void runSmartSearch()}
        smartPending={smart.pending}
        month={month}
        monthOptions={monthOptions}
        onMonthChange={setMonth}
        selecting={selection.selecting}
        onToggleSelecting={() => selection.setSelecting(!selection.selecting)}
      >
        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          className="relative inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-graphite-border text-sm text-ink-secondary hover:text-ink hover:bg-graphite-surface-hover shrink-0"
          aria-expanded={showFilters}
        >
          <Filter size={16} aria-hidden="true" />
          <span className="hidden sm:inline">Filters</span>
          {activeFilterCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-mint text-graphite text-[10px] font-bold flex items-center justify-center">
              {activeFilterCount}
            </span>
          )}
        </button>
      </ListToolbar>

      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden mb-6"
          >
            <div className="panel shadow-panel p-5 sm:p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-semibold text-ink font-display">Filters</h3>
                <button
                  onClick={() => setShowFilters(false)}
                  className="text-ink-muted hover:text-ink transition-colors p-1.5 rounded-lg hover:bg-graphite-surface-2"
                  aria-label="Close filters"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <Input
                  label="Start Date"
                  type="date"
                  value={filters.startDate}
                  onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
                />
                <Input
                  label="End Date"
                  type="date"
                  value={filters.endDate}
                  onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
                />
                <Select
                  label="Category"
                  value={filters.categoryId}
                  onChange={(e) =>
                    setFilters({ ...filters, categoryId: e.target.value, subcategoryId: '' })
                  }
                  options={[
                    { value: '', label: 'All Categories' },
                    ...categories.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
                <Select
                  label="Subcategory"
                  value={filters.subcategoryId}
                  onChange={(e) => setFilters({ ...filters, subcategoryId: e.target.value })}
                  options={[
                    {
                      value: '',
                      label: filters.categoryId ? 'All Subcategories' : 'Select category first',
                    },
                    ...filterSubcategories.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                />
                <Select
                  label="Account"
                  value={filters.accountId}
                  onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}
                  options={[
                    { value: '', label: 'All Accounts' },
                    ...accounts.map((a) => ({ value: a.id, label: a.name })),
                  ]}
                />
              </div>
              <div className="mt-4">
                <Button variant="secondary" size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>
                  Clear Filters
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <SmartFilterChips smart={smart} categories={categories} accounts={accounts} />

      {/* Summary strip */}
      <div className="relative overflow-hidden rounded-2xl border border-danger/20 bg-gradient-to-r from-danger-dim/80 to-graphite-surface mb-6 px-5 py-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-[0.16em] text-ink-muted mb-1">
              {hasSplits ? 'Your share this view' : 'Total this view'}
            </p>
            <p className="text-3xl font-semibold text-danger money tracking-tight">
              {formatCurrency(totalExpenses)}
            </p>
          </div>
          <p className="text-sm text-ink-secondary">
            {filteredExpenses.length} transaction{filteredExpenses.length === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {expenses.length === 0 ? (
        <div className="panel border-dashed border-graphite-border py-16 px-6 text-center">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-danger-dim flex items-center justify-center mb-4">
            <Receipt className="text-danger" size={24} />
          </div>
          <p className="text-ink font-medium font-display text-lg">No expenses yet</p>
          <p className="text-ink-muted text-sm mt-1.5">
            Add one manually or scan a receipt to get started.
          </p>
          <div className="flex flex-wrap justify-center gap-2 mt-6">
            <Button onClick={() => quickAdd.open()}>
              <Plus size={18} aria-hidden="true" />
              Add Expense
            </Button>
            <Button variant="secondary" onClick={() => setIsScannerOpen(true)}>
              <Camera size={18} aria-hidden="true" />
              Scan Receipt
            </Button>
          </div>
        </div>
      ) : filteredExpenses.length === 0 ? (
        <EmptyResults query={debouncedQuery} onClear={clearAll} />
      ) : (
        <GroupedList
          groups={groups}
          totalCount={filteredExpenses.length}
          resetKey={resetKey}
          getId={(e) => e.id}
          selection={selection}
          totalTone="text-danger"
          renderRow={(expense) => (
            <TransactionRow
              key={expense.id}
              id={expense.id}
              label={`${expense.merchantOrSource || expense.category?.name || 'Expense'}, ${formatCurrency(expense.amount)}, ${formatDate(expense.date)}`}
              selection={selection}
              busy={busyIds.has(expense.id)}
              leading={expense.category?.icon || '💸'}
              title={expense.merchantOrSource || expense.category?.name || 'Untitled expense'}
              badge={
                expense.subcategory?.name ? (
                  <span className="hidden sm:inline px-2 py-0.5 rounded-full text-[11px] bg-graphite-surface-2 text-ink-muted border border-graphite-border-subtle shrink-0">
                    {expense.subcategory.name}
                  </span>
                ) : null
              }
              meta={
                <>
                  <span className="truncate">{expense.category?.name || 'Uncategorized'}</span>
                  {(expense.account || expense.toAccount) && (
                    <>
                      <span className="text-graphite-border">·</span>
                      {expense.toAccount ? (
                        <span className="inline-flex items-center gap-1 truncate">
                          {expense.account?.name || '—'}
                          <ArrowRight size={10} className="shrink-0" />
                          {expense.toAccount.name}
                        </span>
                      ) : (
                        <span className="truncate">{expense.account?.name}</span>
                      )}
                    </>
                  )}
                  {(expense.friendPayments?.length ?? 0) > 0 && (
                    <>
                      <span className="text-graphite-border">·</span>
                      <span className="inline-flex items-center gap-1 truncate text-info">
                        <Users size={11} className="shrink-0" aria-hidden="true" />
                        Paid back {expense.friendPayments![0].friend.name}
                      </span>
                    </>
                  )}
                  {(expense.friendEntries?.length ?? 0) > 0 && (
                    <>
                      <span className="text-graphite-border">·</span>
                      <span
                        className="inline-flex items-center gap-1 truncate text-info"
                        title={`Your share ${formatCurrency(myShare(expense))}`}
                      >
                        <Users size={11} className="shrink-0" aria-hidden="true" />
                        Split with {expense.friendEntries!.map((f) => f.friend.name).join(', ')}
                        <span className="hidden sm:inline text-ink-muted">
                          · you {formatCurrency(myShare(expense))}
                        </span>
                      </span>
                    </>
                  )}
                  {expense.tags.length > 0 && (
                    <span className="hidden md:inline truncate text-ink-muted/80">
                      · {expense.tags.map((t) => `#${t}`).join(' ')}
                    </span>
                  )}
                </>
              }
              amount={formatCurrency(expense.amount)}
              amountTone={expense.kind === 'TRANSFER' ? 'text-info' : 'text-danger'}
              onDuplicate={() => handleDuplicate(expense)}
              onEdit={() => {
                setEditingExpense(expense);
                setIsModalOpen(true);
              }}
              onDelete={() => handleDelete(expense)}
            />
          )}
        />
      )}

      <BulkActionBar
        count={selection.selected.size}
        total={selectedTotal}
        categories={categories}
        onRecategorize={handleBulkRecategorize}
        onDelete={handleBulkDelete}
        onClear={selection.clear}
        busy={bulkBusy}
      />

      <Modal
        isOpen={isModalOpen}
        onClose={closeModal}
        title={editingExpense ? 'Edit expense' : 'Add expense'}
        description="Amount first, then category — details stay optional."
        size="lg"
        footer={
          <div className="flex gap-3">
            <Button type="button" variant="secondary" onClick={closeModal} className="flex-1">
              Cancel
            </Button>
            <Button type="submit" form="expense-form" disabled={isSubmitting} className="flex-1">
              {isSubmitting ? 'Saving...' : editingExpense ? 'Save changes' : 'Add Expense'}
            </Button>
          </div>
        }
      >
        <ExpenseForm
          expense={editingExpense || undefined}
          categories={categories}
          accounts={accounts}
          merchants={merchants}
          friends={friends}
          onSuccess={handleSuccess}
          onCancel={closeModal}
          hideActions
          onSubmittingChange={setIsSubmitting}
          formId="expense-form"
        />
      </Modal>

      <Modal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        title="Scan receipt"
        description="Snap a receipt and review the draft before saving."
        size="lg"
      >
        <ReceiptScanner
          categories={categories}
          accounts={accounts}
          onSuccess={() => {
            setIsScannerOpen(false);
            toast.success('Receipt expense added');
            router.refresh();
          }}
          onCancel={() => setIsScannerOpen(false)}
        />
      </Modal>
    </div>
  );
}
