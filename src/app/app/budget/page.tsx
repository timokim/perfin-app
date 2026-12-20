"use client";

import Link from "next/link";
import { useMemo } from "react";
import { computeBudget } from "@/lib/budget/compute";
import { useData } from "@/lib/data-context";
import { formatDate, formatMoney } from "@/lib/format";
import { AlertCircle, PiggyBank } from "lucide-react";

function toneForDue(due: number): string {
  if (due > 0.005) return "text-danger";
  if (due < -0.005) return "text-success";
  return "text-ink-muted";
}

export default function BudgetPage() {
  const { transactions, categories, budgetConfig, loading } = useData();

  const budget = useMemo(
    () => computeBudget(transactions, categories, budgetConfig, new Date()),
    [transactions, categories, budgetConfig],
  );

  const mappedCount = categories.filter(
    (c) => !c.archived && c.budgetBucket,
  ).length;

  if (loading) {
    return <p className="text-ink-muted animate-fade">Loading budget…</p>;
  }

  const discretionary = budget.split.find((s) => s.bucket === "discretionary");
  const discretionaryDelta = discretionary
    ? discretionary.target - discretionary.actual
    : 0;
  const underBudget = discretionaryDelta >= -0.005;
  const givingNetSpend = budget.obligations.reduce((sum, o) => sum + o.paid, 0);
  const givingOwed = budget.obligationsOwedTotal;

  return (
    <div className="space-y-8">
      <div className="animate-rise">
        <h1 className="font-display text-3xl text-navy">Budget</h1>
        <p className="mt-1 text-ink-muted">
          Lifetime allocation from first Income-category deposit through today.
          Giving obligations use Income only (refunds excluded). Weekly 헌금 is{" "}
          {formatMoney(budgetConfig.weeklyOffering)} × weeks since first income.
        </p>
        {budget.firstIncomeDate && (
          <p className="mt-2 text-sm text-ink-muted">
            First income {formatDate(budget.firstIncomeDate)} ·{" "}
            {budget.weeks} week{budget.weeks === 1 ? "" : "s"} counted
          </p>
        )}
      </div>

      {!budget.firstIncomeDate && (
        <div className="surface flex items-start gap-3 rounded-2xl p-5 animate-rise stagger-1">
          <AlertCircle className="mt-0.5 shrink-0 text-amber" size={22} />
          <div>
            <p className="font-semibold text-navy">No Income categorized yet</p>
            <p className="mt-1 text-sm text-ink-muted">
              Assign paycheques to the{" "}
              <span className="font-semibold">Income</span> category so gross
              income and giving targets can be calculated.{" "}
              <Link
                href="/app/transactions"
                className="font-semibold text-navy underline"
              >
                Open transactions
              </Link>
            </p>
          </div>
        </div>
      )}

      {mappedCount === 0 && (
        <div className="surface flex items-start gap-3 rounded-2xl p-5 animate-rise stagger-1">
          <PiggyBank className="mt-0.5 shrink-0 text-amber" size={22} />
          <div>
            <p className="font-semibold text-navy">Map categories to buckets</p>
            <p className="mt-1 text-sm text-ink-muted">
              In Settings, assign categories to tithe, living costs, savings,
              etc. so paid amounts show up here.{" "}
              <Link
                href="/app/settings"
                className="font-semibold text-navy underline"
              >
                Open settings
              </Link>
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 animate-rise stagger-2">
        {[
          {
            label: "Gross income",
            hint: "Income category only",
            value: formatMoney(budget.grossIncome),
            tone: "text-success",
          },
          {
            label: "Giving net spend",
            hint: `of ${formatMoney(givingOwed)} owed`,
            value: formatMoney(givingNetSpend),
            tone: "text-navy",
          },
          {
            label: "Living net spend",
            hint: "Expense − income in living buckets",
            value: formatMoney(budget.livingActual),
            tone: "text-navy",
          },
          {
            label: "Discretionary net spend",
            hint:
              discretionary != null
                ? `of ${formatMoney(discretionary.target)} allowance`
                : "Misc, Transport, etc.",
            value: formatMoney(discretionary?.actual ?? 0),
            tone: "text-navy",
          },
          {
            label: underBudget ? "Under budget" : "Over budget",
            hint:
              discretionary != null
                ? `${formatMoney(discretionary.actual)} net spend · ${formatMoney(discretionary.target)} target`
                : "vs discretionary allowance",
            value: formatMoney(Math.abs(discretionaryDelta)),
            tone: underBudget ? "text-success" : "text-danger",
          },
        ].map((card) => (
          <div key={card.label} className="surface rounded-2xl p-5">
            <p className="text-sm font-semibold text-ink-muted">{card.label}</p>
            <p className={`font-display mt-2 text-3xl ${card.tone}`}>
              {card.value}
            </p>
            <p className="mt-1 text-xs text-ink-muted">{card.hint}</p>
          </div>
        ))}
      </div>

      {budget.discretionaryOver && discretionary && (
        <div className="surface rounded-2xl border border-amber/40 bg-amber/5 p-4 animate-rise stagger-2">
          <p className="font-semibold text-navy">Discretionary over target</p>
          <p className="mt-1 text-sm text-ink-muted">
            Net spend is {formatMoney(discretionary.actual)} of the{" "}
            {formatMoney(discretionary.target)} free-use allowance — consider
            cutting non-essential spending.
          </p>
        </div>
      )}

      <section className="surface rounded-2xl p-5 sm:p-6 animate-rise stagger-3">
        <h2 className="font-display text-xl text-navy">Giving obligations</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Owed from lifetime Income; paid is net spend in each giving bucket.
          Positive “still due” means you haven’t caught up yet.
        </p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th className="pb-2 font-semibold">Bucket</th>
                <th className="pb-2 text-right font-semibold">Owed</th>
                <th className="pb-2 text-right font-semibold">Paid</th>
                <th className="pb-2 text-right font-semibold">Still due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {budget.obligations.map((row) => (
                <tr key={row.bucket}>
                  <td className="py-3 font-semibold text-ink">{row.label}</td>
                  <td className="py-3 text-right tabular-nums text-ink-muted">
                    {formatMoney(row.owed)}
                  </td>
                  <td className="py-3 text-right tabular-nums text-ink-muted">
                    {formatMoney(row.paid)}
                  </td>
                  <td
                    className={`py-3 text-right tabular-nums font-semibold ${toneForDue(row.due)}`}
                  >
                    {formatMoney(row.due)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="surface rounded-2xl p-5 sm:p-6 animate-rise stagger-3">
        <h2 className="font-display text-xl text-navy">생계유지 (Living)</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Net spend in living buckets (expense − income). Refunds and interest
          in these categories reduce the total. Higher living net spend shrinks
          what is left for savings and discretionary use.
        </p>
        <ul className="mt-5 space-y-3">
          {budget.livingLines.map((row) => (
            <li
              key={row.bucket}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <span className="font-semibold text-ink">{row.label}</span>
              <span className="tabular-nums text-ink-muted">
                {formatMoney(row.actual)}
              </span>
            </li>
          ))}
          <li className="flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
            <span className="font-semibold text-navy">Total living net spend</span>
            <span className="font-display text-lg tabular-nums text-navy">
              {formatMoney(budget.livingActual)}
            </span>
          </li>
        </ul>
      </section>

      <section className="surface rounded-2xl p-5 sm:p-6 animate-rise stagger-3">
        <h2 className="font-display text-xl text-navy">Of the remaining</h2>
        <p className="mt-1 text-sm text-ink-muted">
          After giving targets and living net spend: 30% save, 70% free use.
          Actual is net spend (expense − income) in Misc, Transport, etc.
          Ignore is excluded. “Room left” is target minus actual.
        </p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th className="pb-2 font-semibold">Split</th>
                <th className="pb-2 text-right font-semibold">Target</th>
                <th className="pb-2 text-right font-semibold">Actual</th>
                <th className="pb-2 text-right font-semibold">Room left</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {budget.split.map((row) => (
                <tr key={row.bucket}>
                  <td className="py-3 font-semibold text-ink">{row.label}</td>
                  <td className="py-3 text-right tabular-nums text-ink-muted">
                    {formatMoney(row.target)}
                  </td>
                  <td className="py-3 text-right tabular-nums text-ink-muted">
                    {formatMoney(row.actual)}
                  </td>
                  <td
                    className={`py-3 text-right tabular-nums font-semibold ${toneForDue(row.remaining)}`}
                  >
                    {formatMoney(row.remaining)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
