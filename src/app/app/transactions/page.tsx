"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useAuth } from "@/lib/auth-context";
import { useData } from "@/lib/data-context";
import {
  bulkUpdateTransactionCategory,
  deleteTransactions,
  restoreTransactionCategories,
  restoreTransactions,
  updateTransactionCategory,
  updateTransactionNote,
} from "@/lib/firebase/data";
import { formatDate, formatMoney, toDateInputValue } from "@/lib/format";
import {
  buildSuggestionIndex,
  suggestionFromIndex,
} from "@/lib/categorize/suggest";
import {
  buildTransactionExportRows,
  downloadCsv,
  transactionsToCsv,
} from "@/lib/csv/export";
import { useUndo } from "@/lib/undo-context";
import { CategoryPicker } from "@/components/CategoryPicker";
import {
  isSystemCategory,
  sortCategoriesForPicker,
} from "@/lib/types";
import { Download, Sparkles, Trash2 } from "lucide-react";

/** How many rows to mount initially / per “load more”. */
const PAGE_SIZE = 75;

function CategorySuggestionButton({
  categoryName,
  confidence,
  matchCount,
  busy,
  onAccept,
}: {
  categoryName: string;
  confidence: number;
  matchCount: number;
  busy: boolean;
  onAccept: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex max-w-[11rem] items-center gap-1.5 rounded-lg border border-amber/40 bg-amber/10 px-2 py-1.5 text-left text-xs font-semibold text-navy transition hover:bg-amber/20 disabled:opacity-50"
      disabled={busy}
      onClick={onAccept}
      title={`${Math.round(confidence * 100)}% of ${matchCount} similar past transaction${matchCount === 1 ? "" : "s"} used ${categoryName}`}
    >
      <Sparkles size={13} className="shrink-0 text-amber" />
      <span className="truncate">{categoryName}</span>
    </button>
  );
}

function NoteEditor({
  value,
  onSave,
}: {
  value: string;
  onSave: (note: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);

  async function commit() {
    const next = draft.trim();
    if (next === value.trim()) return;
    setSaving(true);
    try {
      await onSave(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <input
      className="input !mt-1 !py-1 text-xs text-ink-muted"
      placeholder="Add a note…"
      value={draft}
      disabled={saving}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      aria-label="Transaction note"
    />
  );
}

function TransactionsInner() {
  const { user } = useAuth();
  const {
    transactions,
    accounts,
    categories,
    activeAccounts,
    activeCategories,
    loading,
  } = useData();
  const { showUndo } = useUndo();
  const searchParams = useSearchParams();
  const [uncategorizedOnly, setUncategorizedOnly] = useState(
    searchParams.get("uncategorized") === "1",
  );
  const [accountFilter, setAccountFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCategory, setBulkCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (uncategorizedOnly && t.categoryId) return false;
      if (accountFilter && t.accountId !== accountFilter) return false;
      if (categoryFilter === "none" && t.categoryId) return false;
      if (
        categoryFilter &&
        categoryFilter !== "none" &&
        t.categoryId !== categoryFilter
      ) {
        return false;
      }
      if (query) {
        const q = query.toLowerCase();
        const hay = `${t.description} ${t.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    transactions,
    uncategorizedOnly,
    accountFilter,
    categoryFilter,
    query,
  ]);

  // Reset window when filters change so we don't keep a huge DOM from a prior view.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [uncategorizedOnly, accountFilter, categoryFilter, query]);

  const visible = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );
  const hasMore = visibleCount < filtered.length;

  useEffect(() => {
    if (!hasMore) return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((n) => Math.min(n + PAGE_SIZE, filtered.length));
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, filtered.length, visibleCount]);

  const accountMap = useMemo(
    () => new Map(activeAccounts.map((a) => [a.id, a])),
    [activeAccounts],
  );

  const categoryMap = useMemo(
    () => new Map(activeCategories.map((c) => [c.id, c])),
    [activeCategories],
  );

  const pickerCategories = useMemo(
    () => sortCategoriesForPicker(activeCategories),
    [activeCategories],
  );

  const suggestionIndex = useMemo(
    () => buildSuggestionIndex(transactions),
    [transactions],
  );

  const suggestionById = useMemo(() => {
    const map = new Map<string, NonNullable<ReturnType<typeof suggestionFromIndex>>>();
    // Only score rows currently mounted — far-below folds wait until load-more.
    for (const t of visible) {
      const suggestion = suggestionFromIndex(t.description, suggestionIndex);
      if (suggestion && suggestion.categoryId !== t.categoryId) {
        map.set(t.id, suggestion);
      }
    }
    return map;
  }, [visible, suggestionIndex]);

  const summary = useMemo(() => {
    if (filtered.length === 0) {
      return {
        income: 0,
        expense: 0,
        accountCount: 0,
        categoryCount: 0,
        oldest: null as Date | null,
        latest: null as Date | null,
      };
    }
    let income = 0;
    let expense = 0;
    const accounts = new Set<string>();
    const categories = new Set<string>();
    let oldest = filtered[0]!.date;
    let latest = filtered[0]!.date;
    for (const t of filtered) {
      income += t.income;
      expense += t.expense;
      accounts.add(t.accountId);
      if (t.categoryId) categories.add(t.categoryId);
      if (t.date < oldest) oldest = t.date;
      if (t.date > latest) latest = t.date;
    }
    return {
      income,
      expense,
      accountCount: accounts.size,
      categoryCount: categories.size,
      oldest,
      latest,
    };
  }, [filtered]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === filtered.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map((t) => t.id)));
    }
  }

  async function assignOne(id: string, categoryId: string | null) {
    if (!user) return;
    const prev = transactions.find((t) => t.id === id);
    if (!prev) return;
    if (prev.categoryId === categoryId) return;
    const previousCategoryId = prev.categoryId;
    await updateTransactionCategory(user.uid, id, categoryId);
    const nextName = categoryId
      ? (categoryMap.get(categoryId)?.name ?? "category")
      : "Uncategorized";
    showUndo({
      message: `Categorized as ${nextName}`,
      onUndo: () =>
        updateTransactionCategory(user.uid, id, previousCategoryId),
    });
  }

  async function saveNote(id: string, note: string) {
    if (!user) return;
    await updateTransactionNote(user.uid, id, note);
  }

  async function assignBulk() {
    if (!user || selected.size === 0) return;
    setBusy(true);
    try {
      const categoryId = bulkCategory === "" ? null : bulkCategory;
      const ids = Array.from(selected);
      const previous = ids.map((id) => {
        const t = transactions.find((tx) => tx.id === id);
        return { id, categoryId: t?.categoryId ?? null };
      });
      await bulkUpdateTransactionCategory(user.uid, ids, categoryId);
      setSelected(new Set());
      setBulkCategory("");
      const nextName = categoryId
        ? (categoryMap.get(categoryId)?.name ?? "category")
        : "Uncategorized";
      showUndo({
        message: `Categorized ${ids.length} transaction${ids.length === 1 ? "" : "s"} as ${nextName}`,
        onUndo: () => restoreTransactionCategories(user.uid, previous),
      });
    } finally {
      setBusy(false);
    }
  }

  async function removeSelected() {
    if (!user || selected.size === 0) return;
    const count = selected.size;
    if (
      !window.confirm(
        `Delete ${count} transaction${count === 1 ? "" : "s"}? You can undo for a few seconds afterward.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const ids = Array.from(selected);
      const snapshot = transactions.filter((t) => ids.includes(t.id));
      await deleteTransactions(user.uid, ids);
      setSelected(new Set());
      showUndo({
        message: `Deleted ${snapshot.length} transaction${snapshot.length === 1 ? "" : "s"}`,
        onUndo: () => restoreTransactions(user.uid, snapshot),
      });
    } finally {
      setBusy(false);
    }
  }

  function exportCsv(scope: "filtered" | "all") {
    const source = scope === "filtered" ? filtered : transactions;
    const rows = buildTransactionExportRows(source, accounts, categories);
    const csv = transactionsToCsv(rows);
    const stamp = toDateInputValue(new Date());
    const suffix = scope === "filtered" ? "filtered" : "all";
    downloadCsv(`outlay-transactions-${suffix}-${stamp}.csv`, csv);
  }

  if (loading) {
    return <p className="text-ink-muted">Loading transactions…</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 animate-rise">
        <div>
          <h1 className="font-display text-3xl text-navy">Transactions</h1>
          <p className="mt-1 text-ink-muted">
            Assign categories, add notes, or select rows to bulk-assign or
            delete. Export CSV to audit budget vs net spend.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost !py-2 text-sm"
            disabled={filtered.length === 0}
            onClick={() => exportCsv("filtered")}
            title="Export rows matching the current filters"
          >
            <Download size={16} />
            Export filtered
          </button>
          <button
            type="button"
            className="btn btn-primary !py-2 text-sm"
            disabled={transactions.length === 0}
            onClick={() => exportCsv("all")}
            title="Export every transaction"
          >
            <Download size={16} />
            Export all
          </button>
        </div>
      </div>

      <div className="surface flex flex-wrap items-end gap-3 rounded-2xl p-4 animate-rise stagger-1">
        <div className="min-w-[12rem] flex-1">
          <label className="label" htmlFor="search">
            Search
          </label>
          <input
            id="search"
            className="input"
            placeholder="Merchant, memo, or note…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="acct">
            Account
          </label>
          <select
            id="acct"
            className="select w-auto min-w-[9rem]"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
          >
            <option value="">All</option>
            {activeAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="cat">
            Category
          </label>
          <select
            id="cat"
            className="select w-auto min-w-[9rem]"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">All</option>
            <option value="none">Uncategorized</option>
            {pickerCategories.map((c) => (
              <option
                key={c.id}
                value={c.id}
                style={
                  isSystemCategory(c)
                    ? { color: "#1b3a4b", fontWeight: 600 }
                    : undefined
                }
              >
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <label className="mb-2 flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            checked={uncategorizedOnly}
            onChange={(e) => setUncategorizedOnly(e.target.checked)}
          />
          Uncategorized only
        </label>
      </div>

      {selected.size > 0 && (
        <div className="surface flex flex-wrap items-center gap-3 rounded-2xl p-4 animate-fade">
          <p className="text-sm font-semibold text-navy">
            {selected.size} selected
          </p>
          <select
            className="select w-auto min-w-[10rem]"
            value={bulkCategory}
            onChange={(e) => setBulkCategory(e.target.value)}
          >
            <option value="">Uncategorized</option>
            {pickerCategories.map((c) => (
              <option
                key={c.id}
                value={c.id}
                style={
                  isSystemCategory(c)
                    ? { color: "#1b3a4b", fontWeight: 600 }
                    : undefined
                }
              >
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary !py-2"
            disabled={busy}
            onClick={() => void assignBulk()}
          >
            Assign category
          </button>
          <button
            type="button"
            className="btn btn-ghost !py-2 text-danger"
            disabled={busy}
            onClick={() => void removeSelected()}
          >
            <Trash2 size={16} />
            Delete
          </button>
          <button
            type="button"
            className="btn btn-ghost !py-2"
            onClick={() => setSelected(new Set())}
          >
            Clear
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-line bg-white animate-rise stagger-2">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[58rem] text-left text-sm">
            <thead className="bg-navy text-white">
              <tr>
                <th className="px-3 py-3">
                  <input
                    type="checkbox"
                    className="accent-amber"
                    checked={
                      filtered.length > 0 && selected.size === filtered.length
                    }
                    onChange={toggleAll}
                    aria-label="Select all"
                  />
                </th>
                <th className="px-3 py-3 font-semibold">Date</th>
                <th className="px-3 py-3 font-semibold">Description</th>
                <th className="px-3 py-3 font-semibold">Account</th>
                <th className="px-3 py-3 font-semibold text-right">Income</th>
                <th className="px-3 py-3 font-semibold text-right">Expense</th>
                <th className="px-3 py-3 font-semibold">Category</th>
                <th className="px-3 py-3 font-semibold">Suggest</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-ink-muted"
                  >
                    No transactions match. Import a CSV or clear filters.
                  </td>
                </tr>
              )}
              {filtered.length > 0 && (
                <tr className="border-b-2 border-amber/50 bg-gradient-to-r from-amber/15 via-amber/5 to-transparent">
                  <td className="px-3 py-3" />
                  <td
                    colSpan={2}
                    className="px-3 py-3 align-middle text-xs font-semibold uppercase tracking-wide text-navy"
                  >
                    Summary · {filtered.length} transaction
                    {filtered.length === 1 ? "" : "s"}
                  </td>
                  <td className="px-3 py-3 align-middle text-sm text-ink">
                    <span className="font-semibold text-navy">
                      {summary.accountCount}
                    </span>{" "}
                    account{summary.accountCount === 1 ? "" : "s"}
                    <span className="mx-2 text-ink-muted">·</span>
                    <span className="font-semibold text-navy">
                      {summary.categoryCount}
                    </span>{" "}
                    categor{summary.categoryCount === 1 ? "y" : "ies"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold text-success align-middle">
                    {formatMoney(summary.income)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums font-semibold text-navy align-middle">
                    {formatMoney(summary.expense)}
                  </td>
                  <td
                    colSpan={2}
                    className="px-3 py-3 align-middle text-sm text-ink-muted"
                  >
                    {summary.oldest && summary.latest ? (
                      <>
                        <span className="font-semibold text-navy">
                          {formatDate(summary.oldest)}
                        </span>
                        {" → "}
                        <span className="font-semibold text-navy">
                          {formatDate(summary.latest)}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              )}
              {visible.map((t, index) => {
                const account = accountMap.get(t.accountId);
                const suggestion = suggestionById.get(t.id);
                const suggestedCategory = suggestion
                  ? categoryMap.get(suggestion.categoryId)
                  : null;
                const showSuggestion =
                  suggestion &&
                  suggestedCategory &&
                  t.categoryId !== suggestion.categoryId;
                return (
                  <tr
                    key={t.id}
                    className={`border-t border-line/80 ${
                      selected.has(t.id)
                        ? "bg-amber/15"
                        : index % 2 === 1
                          ? "bg-[#f3f6f8]"
                          : "bg-white"
                    }`}
                  >
                    <td className="px-3 py-2.5 align-top">
                      <input
                        type="checkbox"
                        checked={selected.has(t.id)}
                        onChange={() => toggle(t.id)}
                        aria-label={`Select ${t.description}`}
                      />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap align-top">
                      {formatDate(t.date)}
                    </td>
                    <td className="px-3 py-2.5 max-w-[18rem] align-top">
                      <p className="font-medium">{t.description}</p>
                      <NoteEditor
                        key={`${t.id}:${t.note}`}
                        value={t.note}
                        onSave={(note) => saveNote(t.id, note)}
                      />
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            background: account?.color ?? "#9ca3af",
                          }}
                        />
                        {account?.name ?? "—"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-success align-top">
                      {t.income ? formatMoney(t.income) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums align-top">
                      {t.expense ? formatMoney(t.expense) : "—"}
                    </td>
                    <td className="px-3 py-2.5 min-w-[9rem] align-top">
                      <CategoryPicker
                        categories={activeCategories}
                        value={t.categoryId}
                        onChange={(id) => void assignOne(t.id, id)}
                      />
                    </td>
                    <td className="px-3 py-2.5 min-w-[9rem] align-top">
                      {showSuggestion ? (
                        <CategorySuggestionButton
                          categoryName={suggestedCategory.name}
                          confidence={suggestion.confidence}
                          matchCount={suggestion.matchCount}
                          busy={busy}
                          onAccept={() =>
                            void assignOne(t.id, suggestion.categoryId)
                          }
                        />
                      ) : (
                        <span className="text-xs text-ink-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="border-t border-line px-4 py-3 text-xs text-ink-muted">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Showing {visible.length} of {filtered.length} match
              {filtered.length === 1 ? "" : "es"}
              {filtered.length !== transactions.length
                ? ` · ${transactions.length} total`
                : ""}
            </span>
            {hasMore && (
              <button
                type="button"
                className="btn btn-ghost !py-1.5 text-xs"
                onClick={() =>
                  setVisibleCount((n) =>
                    Math.min(n + PAGE_SIZE, filtered.length),
                  )
                }
              >
                Load more
              </button>
            )}
          </div>
          {hasMore && <div ref={loadMoreRef} className="h-1" aria-hidden />}
        </div>
      </div>
    </div>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={<p className="text-ink-muted">Loading…</p>}>
      <TransactionsInner />
    </Suspense>
  );
}
