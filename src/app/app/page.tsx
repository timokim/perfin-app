"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import {
  MonthlyStackChart,
  monthAxisLabel,
  type ChartSeries,
  type MonthStack,
} from "@/components/MonthlyStackChart";
import { useData } from "@/lib/data-context";
import { formatMoney, monthKey } from "@/lib/format";
import { isSpecialCategoryName } from "@/lib/types";
import { AlertCircle } from "lucide-react";

const INCOME_SERIES_ID = "__income__";

export default function OverviewPage() {
  const { transactions, categories, accounts, loading } = useData();

  const ignoreCategoryIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of categories) {
      if (isSpecialCategoryName(c.name, "ignore")) ids.add(c.id);
    }
    return ids;
  }, [categories]);

  const incomeCategoryIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of categories) {
      if (isSpecialCategoryName(c.name, "income")) ids.add(c.id);
    }
    return ids;
  }, [categories]);

  const { months, incomeSeries, expenseSeries, totals } = useMemo(() => {
    const monthOrder = new Set<string>();
    const incomeByMonth = new Map<string, number>();
    /** month → categoryId|null → net spend */
    const expenseByMonth = new Map<string, Map<string | null, number>>();
    const expenseTotals = new Map<string | null, number>();

    for (const t of transactions) {
      if (t.categoryId && ignoreCategoryIds.has(t.categoryId)) continue;
      if (t.expense === 0 && t.income === 0) continue;

      const mk = monthKey(t.date);
      monthOrder.add(mk);

      if (t.categoryId && incomeCategoryIds.has(t.categoryId)) {
        if (t.income > 0) {
          incomeByMonth.set(mk, (incomeByMonth.get(mk) ?? 0) + t.income);
        }
        continue;
      }

      const net = t.expense - t.income;
      if (net === 0) continue;
      let byCat = expenseByMonth.get(mk);
      if (!byCat) {
        byCat = new Map();
        expenseByMonth.set(mk, byCat);
      }
      const key = t.categoryId;
      byCat.set(key, (byCat.get(key) ?? 0) + net);
      expenseTotals.set(key, (expenseTotals.get(key) ?? 0) + net);
    }

    const sortedMonths = Array.from(monthOrder).sort();

    const incomeSeries: ChartSeries[] = [
      {
        id: INCOME_SERIES_ID,
        name: "Income",
        color: "#2d6a4f",
      },
    ];

    const expenseSeries: ChartSeries[] = Array.from(expenseTotals.entries())
      .filter(([, amount]) => amount !== 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => {
        const cat = id ? categories.find((c) => c.id === id) : null;
        return {
          id: id ?? "__uncategorized__",
          name: cat?.name ?? "Uncategorized",
          color: cat?.color ?? "#9ca3af",
        };
      });

    const months: MonthStack[] = sortedMonths.map((mk) => {
      const values: Record<string, number> = {
        [INCOME_SERIES_ID]: incomeByMonth.get(mk) ?? 0,
      };
      const byCat = expenseByMonth.get(mk);
      if (byCat) {
        for (const [id, amount] of byCat) {
          values[id ?? "__uncategorized__"] = amount;
        }
      }
      return {
        month: mk,
        label: monthAxisLabel(mk),
        values,
      };
    });

    let incomeTotal = 0;
    let expenseTotal = 0;
    for (const m of months) {
      incomeTotal += m.values[INCOME_SERIES_ID] ?? 0;
      for (const s of expenseSeries) {
        expenseTotal += m.values[s.id] ?? 0;
      }
    }

    return {
      months,
      incomeSeries,
      expenseSeries,
      totals: {
        income: incomeTotal,
        expense: expenseTotal,
        net: incomeTotal - expenseTotal,
        hasAccounts: accounts.some((a) => !a.archived),
      },
    };
  }, [transactions, categories, accounts, ignoreCategoryIds, incomeCategoryIds]);

  const [enabledIncome, setEnabledIncome] = useState<Set<string> | null>(null);
  const [enabledExpense, setEnabledExpense] = useState<Set<string> | null>(
    null,
  );

  const incomeEnabled = useMemo(() => {
    if (enabledIncome) return enabledIncome;
    return new Set(incomeSeries.map((s) => s.id));
  }, [enabledIncome, incomeSeries]);

  const expenseEnabled = useMemo(() => {
    if (enabledExpense) return enabledExpense;
    return new Set(expenseSeries.map((s) => s.id));
  }, [enabledExpense, expenseSeries]);

  const toggleIncome = useCallback((id: string) => {
    setEnabledIncome((prev) => {
      const base = prev ?? new Set(incomeSeries.map((s) => s.id));
      const next = new Set(base);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [incomeSeries]);

  const isolateIncome = useCallback((id: string) => {
    setEnabledIncome(new Set([id]));
  }, []);

  const toggleExpense = useCallback((id: string) => {
    setEnabledExpense((prev) => {
      const base = prev ?? new Set(expenseSeries.map((s) => s.id));
      const next = new Set(base);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [expenseSeries]);

  const isolateExpense = useCallback((id: string) => {
    setEnabledExpense(new Set([id]));
  }, []);

  if (loading) {
    return <p className="text-ink-muted animate-fade">Loading overview…</p>;
  }

  return (
    <div className="space-y-8">
      <div className="animate-rise">
        <h1 className="font-display text-3xl text-navy">Overview</h1>
        <p className="mt-1 text-ink-muted">
          Monthly cashflow at a glance. Income is the Income category only;
          net spend is expense − income per category (refunds and credits
          reduce the total). Ignore is excluded. For a custom date range, open{" "}
          <Link href="/app/spend" className="font-semibold text-navy underline">
            Spend
          </Link>
          .
        </p>
      </div>

      {!totals.hasAccounts && (
        <div className="surface flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5 animate-rise stagger-1">
          <div>
            <p className="font-semibold text-navy">Add an account first</p>
            <p className="text-sm text-ink-muted">
              Create Amex, TD Chequing, etc. before importing CSVs.
            </p>
          </div>
          <Link href="/app/settings" className="btn btn-primary">
            Open settings
          </Link>
        </div>
      )}

      {months.length === 0 && totals.hasAccounts && (
        <div className="surface flex items-start gap-3 rounded-2xl p-5 animate-rise stagger-1">
          <AlertCircle className="mt-0.5 shrink-0 text-amber" size={22} />
          <div>
            <p className="font-semibold text-navy">No categorized activity yet</p>
            <p className="mt-1 text-sm text-ink-muted">
              Import transactions and assign categories to see monthly stacks.{" "}
              <Link
                href="/app/add"
                className="font-semibold text-navy underline"
              >
                Add data
              </Link>
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3 animate-rise stagger-2">
        {[
          {
            label: "Income (all months)",
            value: formatMoney(totals.income),
            tone: "text-success",
          },
          {
            label: "Net spend",
            value: formatMoney(totals.expense),
            tone: "text-navy",
          },
          {
            label: "Income − net spend",
            value: formatMoney(totals.net),
            tone: totals.net >= 0 ? "text-success" : "text-danger",
          },
        ].map((card) => (
          <div key={card.label} className="surface rounded-2xl p-5">
            <p className="text-sm font-semibold text-ink-muted">{card.label}</p>
            <p className={`font-display mt-2 text-3xl ${card.tone}`}>
              {card.value}
            </p>
          </div>
        ))}
      </div>

      <div className="space-y-6 animate-rise stagger-3">
        <MonthlyStackChart
          title="Income by month"
          subtitle="Only transactions categorized as Income"
          months={months}
          series={incomeSeries}
          enabled={incomeEnabled}
          onToggle={toggleIncome}
          onIsolate={isolateIncome}
          onShowAll={() =>
            setEnabledIncome(new Set(incomeSeries.map((s) => s.id)))
          }
          emptyLabel="No Income-category deposits yet"
        />

        <MonthlyStackChart
          title="Net spend by month"
          subtitle="Stacked by category · expense − income (refunds and credits lower the bar)"
          months={months}
          series={expenseSeries}
          enabled={expenseEnabled}
          onToggle={toggleExpense}
          onIsolate={isolateExpense}
          onShowAll={() =>
            setEnabledExpense(new Set(expenseSeries.map((s) => s.id)))
          }
          emptyLabel="No net spend yet"
        />
      </div>
    </div>
  );
}
