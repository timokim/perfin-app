"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { computeAssetSummary, sortAssetEntries } from "@/lib/assets/compute";
import {
  createAssetAccount,
  deleteAssetAccount,
  deleteAssetSnapshot,
  listenAssetAccounts,
  listenAssetSnapshots,
  saveAssetSnapshot,
  updateAssetAccount,
} from "@/lib/firebase/data";
import { fetchUsdCadRate } from "@/lib/fx/usdCad";
import {
  formatDate,
  formatMoney,
  parseDateInputValue,
  toDateInputValue,
} from "@/lib/format";
import type {
  AssetAccount,
  AssetCurrency,
  AssetSnapshot,
} from "@/lib/types";
import {
  Camera,
  Landmark,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";

type ViewMode = "current" | string;

function moneyInputValue(n: number): string {
  if (!n) return "";
  return String(n);
}

function parseMoneyInput(raw: string): number {
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function formatRate(rate: number): string {
  return rate.toFixed(4);
}

function deltaTone(delta: number): string {
  if (delta > 0.005) return "text-success";
  if (delta < -0.005) return "text-danger";
  return "text-ink-muted";
}

function formatDelta(delta: number): string {
  const abs = formatMoney(Math.abs(delta));
  if (delta > 0.005) return `+${abs}`;
  if (delta < -0.005) return `−${abs}`;
  return formatMoney(0);
}

export default function AssetsPage() {
  const { user } = useAuth();
  const [accounts, setAccounts] = useState<AssetAccount[]>([]);
  const [snapshots, setSnapshots] = useState<AssetSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<ViewMode>("current");
  const [usdCadRate, setUsdCadRate] = useState<number | null>(null);
  const [fxUpdatedAt, setFxUpdatedAt] = useState<Date | null>(null);
  const [fxError, setFxError] = useState<string | null>(null);
  const [fxBusy, setFxBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState("");
  const [newCurrency, setNewCurrency] = useState<AssetCurrency>("CAD");
  const [newIsRrsp, setNewIsRrsp] = useState(false);
  const [snapshotDate, setSnapshotDate] = useState(() =>
    toDateInputValue(new Date()),
  );

  useEffect(() => {
    if (!user) return;
    const unsubA = listenAssetAccounts(user.uid, (a) => {
      setAccounts(a);
      setLoading(false);
    });
    const unsubS = listenAssetSnapshots(user.uid, setSnapshots);
    return () => {
      unsubA();
      unsubS();
    };
  }, [user]);

  const refreshFx = useCallback(async () => {
    setFxBusy(true);
    setFxError(null);
    try {
      const rate = await fetchUsdCadRate();
      setUsdCadRate(rate);
      setFxUpdatedAt(new Date());
    } catch (err) {
      setFxError(err instanceof Error ? err.message : "Could not fetch FX rate");
    } finally {
      setFxBusy(false);
    }
  }, []);

  useEffect(() => {
    void refreshFx();
  }, [refreshFx]);

  const activeAccounts = useMemo(
    () => sortAssetEntries(accounts.filter((a) => !a.archived)),
    [accounts],
  );

  const selectedSnapshot = useMemo(
    () =>
      view === "current" ? null : snapshots.find((s) => s.id === view) ?? null,
    [view, snapshots],
  );

  const displayEntries = useMemo(() => {
    if (selectedSnapshot) {
      return sortAssetEntries(selectedSnapshot.entries);
    }
    return activeAccounts.map((a) => ({
      accountId: a.id,
      name: a.name,
      currency: a.currency,
      isRrsp: a.isRrsp,
      total: a.total,
      liquid: a.liquid,
    }));
  }, [selectedSnapshot, activeAccounts]);

  const rateForView =
    selectedSnapshot?.usdCadRate ?? usdCadRate ?? 0;

  const summary = useMemo(
    () => computeAssetSummary(displayEntries, rateForView || 1),
    [displayEntries, rateForView],
  );

  const previousSnapshot = useMemo(() => {
    if (!selectedSnapshot) {
      return snapshots[0] ?? null;
    }
    const idx = snapshots.findIndex((s) => s.id === selectedSnapshot.id);
    return idx >= 0 ? snapshots[idx + 1] ?? null : null;
  }, [selectedSnapshot, snapshots]);

  const previousSummary = useMemo(() => {
    if (!previousSnapshot) return null;
    return computeAssetSummary(
      previousSnapshot.entries,
      previousSnapshot.usdCadRate,
    );
  }, [previousSnapshot]);

  const gainLoss = useMemo(() => {
    if (!previousSummary) return null;
    return {
      total: summary.allTotalCad - previousSummary.allTotalCad,
      liquid: summary.allLiquidCad - previousSummary.allLiquidCad,
      vsDate: previousSnapshot!.asOfDate,
    };
  }, [summary, previousSummary, previousSnapshot]);

  async function addAccount(e: FormEvent) {
    e.preventDefault();
    if (!user || !newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await createAssetAccount(user.uid, {
        name: newName.trim(),
        currency: newCurrency,
        isRrsp: newIsRrsp,
      });
      setNewName("");
      setNewIsRrsp(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add account");
    } finally {
      setBusy(false);
    }
  }

  async function saveBalancesAsSnapshot() {
    if (!user) return;
    if (!usdCadRate) {
      setError("Wait for the USD→CAD rate (or refresh it) before saving.");
      return;
    }
    if (activeAccounts.length === 0) {
      setError("Add at least one asset account before saving a snapshot.");
      return;
    }
    const parsed = parseDateInputValue(snapshotDate);
    if (!parsed) {
      setError("Pick a valid snapshot date.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const id = await saveAssetSnapshot(user.uid, {
        asOfDate: snapshotDate,
        usdCadRate,
        entries: activeAccounts.map((a) => ({
          accountId: a.id,
          name: a.name,
          currency: a.currency,
          isRrsp: a.isRrsp,
          total: a.total,
          liquid: a.liquid,
        })),
      });
      setView(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save snapshot");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="text-ink-muted animate-fade">Loading assets…</p>;
  }

  const isCurrent = view === "current";

  return (
    <div className="space-y-8">
      <div className="animate-rise">
        <h1 className="font-display text-3xl text-navy">Assets</h1>
        <p className="mt-1 text-ink-muted">
          Track total and liquid (cash) balances per account. Summaries convert
          USD to CAD. Save a snapshot when the set of balances is complete — that
          becomes the day’s final state for time travel.
        </p>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        {/* Timeline */}
        <aside className="surface rounded-2xl p-4 animate-rise stagger-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Timeline
          </p>
          <button
            type="button"
            className={`mt-3 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold transition ${
              isCurrent
                ? "bg-navy text-white"
                : "text-ink-muted hover:bg-white/70 hover:text-navy"
            }`}
            onClick={() => setView("current")}
          >
            <Landmark size={14} />
            Current
          </button>
          <ul className="mt-2 max-h-[28rem] space-y-1 overflow-y-auto">
            {snapshots.length === 0 && (
              <li className="px-3 py-2 text-xs text-ink-muted">
                No snapshots yet. Fill balances and save one.
              </li>
            )}
            {snapshots.map((s) => {
              const active = view === s.id;
              const snapSummary = computeAssetSummary(s.entries, s.usdCadRate);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    className={`flex w-full flex-col rounded-lg px-3 py-2 text-left transition ${
                      active
                        ? "bg-navy text-white"
                        : "hover:bg-white/70"
                    }`}
                    onClick={() => setView(s.id)}
                  >
                    <span
                      className={`text-sm font-semibold ${
                        active ? "text-white" : "text-navy"
                      }`}
                    >
                      {formatDate(parseDateInputValue(s.asOfDate) ?? new Date(s.asOfDate))}
                    </span>
                    <span
                      className={`text-xs tabular-nums ${
                        active ? "text-white/80" : "text-ink-muted"
                      }`}
                    >
                      {formatMoney(snapSummary.allTotalCad)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div className="space-y-6 min-w-0">
          {/* FX + mode banner */}
          <div className="surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 animate-rise stagger-1">
            <div>
              <p className="text-sm font-semibold text-navy">
                {isCurrent
                  ? "Editing current balances"
                  : `Viewing snapshot · ${formatDate(
                      parseDateInputValue(selectedSnapshot!.asOfDate) ??
                        new Date(),
                    )}`}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                USD→CAD{" "}
                {rateForView
                  ? formatRate(rateForView)
                  : "—"}
                {isCurrent && fxUpdatedAt
                  ? ` · fetched ${fxUpdatedAt.toLocaleTimeString()}`
                  : selectedSnapshot
                    ? " · rate locked at save"
                    : ""}
                {fxError ? ` · ${fxError}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isCurrent && (
                <button
                  type="button"
                  className="btn btn-ghost !py-2 text-sm"
                  disabled={fxBusy}
                  onClick={() => void refreshFx()}
                >
                  <RefreshCw size={14} className={fxBusy ? "animate-spin" : ""} />
                  Refresh rate
                </button>
              )}
              {!isCurrent && selectedSnapshot && user && (
                <button
                  type="button"
                  className="btn btn-ghost !py-2 text-sm text-danger"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Delete snapshot for ${selectedSnapshot.asOfDate}?`,
                      )
                    ) {
                      return;
                    }
                    void deleteAssetSnapshot(user.uid, selectedSnapshot.id).then(
                      () => setView("current"),
                    );
                  }}
                >
                  <Trash2 size={14} />
                  Delete snapshot
                </button>
              )}
            </div>
          </div>

          {/* Summary */}
          <div className="grid gap-3 sm:grid-cols-2 animate-rise stagger-2">
            {(
              [
                {
                  label: "All · Total",
                  hint: "Stocks + cash + RRSP",
                  value: summary.allTotalCad,
                  delta: gainLoss?.total,
                },
                {
                  label: "All · Liquid",
                  hint: "Cash across all accounts",
                  value: summary.allLiquidCad,
                  delta: gainLoss?.liquid,
                },
                {
                  label: "Minus RRSP · Total",
                  hint: "Excludes RRSP accounts",
                  value: summary.minusRrspTotalCad,
                },
                {
                  label: "Minus RRSP · Liquid",
                  hint: "Cash outside RRSP",
                  value: summary.minusRrspLiquidCad,
                },
              ] as const
            ).map((card) => (
              <div key={card.label} className="surface rounded-2xl p-5">
                <p className="text-sm font-semibold text-ink-muted">
                  {card.label}
                </p>
                <p className="font-display mt-2 text-3xl text-navy tabular-nums">
                  {formatMoney(card.value)}
                </p>
                <p className="mt-1 text-xs text-ink-muted">{card.hint}</p>
                {"delta" in card &&
                  card.delta != null &&
                  gainLoss && (
                    <p
                      className={`mt-2 text-xs font-semibold tabular-nums ${deltaTone(card.delta)}`}
                    >
                      {formatDelta(card.delta)} vs{" "}
                      {formatDate(
                        parseDateInputValue(gainLoss.vsDate) ?? new Date(),
                      )}
                    </p>
                  )}
              </div>
            ))}
          </div>

          <div className="surface rounded-2xl p-4 text-sm text-ink-muted animate-rise stagger-2">
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>
                CAD total {formatMoney(summary.cadTotal)} · liquid{" "}
                {formatMoney(summary.cadLiquid)}
              </span>
              <span>
                USD total {formatMoney(summary.usdTotal, "USD")} · liquid{" "}
                {formatMoney(summary.usdLiquid, "USD")}
              </span>
            </div>
          </div>

          {/* Balances table */}
          <section className="surface rounded-2xl p-5 sm:p-6 animate-rise stagger-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-xl text-navy">Balances</h2>
                <p className="mt-1 text-sm text-ink-muted">
                  {isCurrent
                    ? "Edit total and liquid amounts. Liquid is cash only."
                    : "Read-only snapshot of the final balances for this date."}
                </p>
              </div>
              {isCurrent && (
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="label" htmlFor="snap-date">
                      Snapshot date
                    </label>
                    <input
                      id="snap-date"
                      type="date"
                      className="input !mt-0"
                      value={snapshotDate}
                      onChange={(e) => setSnapshotDate(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-amber"
                    disabled={busy || !usdCadRate}
                    onClick={() => void saveBalancesAsSnapshot()}
                  >
                    <Camera size={16} />
                    Save snapshot
                  </button>
                </div>
              )}
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-ink-muted">
                    <th className="pb-2 font-semibold">Account</th>
                    <th className="pb-2 font-semibold">Currency</th>
                    <th className="pb-2 text-right font-semibold">Total</th>
                    <th className="pb-2 text-right font-semibold">Liquid</th>
                    {isCurrent && (
                      <th className="pb-2 w-10 font-semibold">
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {displayEntries.length === 0 && (
                    <tr>
                      <td
                        colSpan={isCurrent ? 5 : 4}
                        className="py-8 text-center text-ink-muted"
                      >
                        No asset accounts yet. Add one below.
                      </td>
                    </tr>
                  )}
                  {displayEntries.map((row) => {
                    const live = isCurrent
                      ? activeAccounts.find((a) => a.id === row.accountId)
                      : null;
                    return (
                      <tr key={row.accountId || row.name}>
                        <td className="py-2.5 font-semibold text-ink">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{row.name}</span>
                            {isCurrent && live && user ? (
                              <label className="flex cursor-pointer items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                                <input
                                  type="checkbox"
                                  checked={live.isRrsp}
                                  onChange={(e) =>
                                    void updateAssetAccount(user.uid, live.id, {
                                      isRrsp: e.target.checked,
                                    })
                                  }
                                />
                                RRSP
                              </label>
                            ) : row.isRrsp ? (
                              <span className="rounded bg-paper-deep px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                                RRSP
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-2.5 text-ink-muted">{row.currency}</td>
                        <td className="py-2.5 text-right">
                          {isCurrent && live && user ? (
                            <input
                              className="input !mt-0 ml-auto w-[8.5rem] !py-1.5 text-right tabular-nums"
                              inputMode="decimal"
                              placeholder="0.00"
                              defaultValue={moneyInputValue(live.total)}
                              key={`${live.id}-total-${live.total}`}
                              onBlur={(e) => {
                                const next = parseMoneyInput(e.target.value);
                                if (next === live.total) return;
                                void updateAssetAccount(user.uid, live.id, {
                                  total: next,
                                });
                              }}
                            />
                          ) : (
                            <span className="tabular-nums text-ink-muted">
                              {formatMoney(
                                row.total,
                                row.currency === "USD" ? "USD" : "CAD",
                              )}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 text-right">
                          {isCurrent && live && user ? (
                            <input
                              className="input !mt-0 ml-auto w-[8.5rem] !py-1.5 text-right tabular-nums text-ink"
                              style={{ color: "#9f1239" }}
                              inputMode="decimal"
                              placeholder="0.00"
                              defaultValue={moneyInputValue(live.liquid)}
                              key={`${live.id}-liquid-${live.liquid}`}
                              onBlur={(e) => {
                                const next = parseMoneyInput(e.target.value);
                                if (next === live.liquid) return;
                                void updateAssetAccount(user.uid, live.id, {
                                  liquid: next,
                                });
                              }}
                            />
                          ) : (
                            <span
                              className="tabular-nums font-medium"
                              style={{ color: "#9f1239" }}
                            >
                              {formatMoney(
                                row.liquid,
                                row.currency === "USD" ? "USD" : "CAD",
                              )}
                            </span>
                          )}
                        </td>
                        {isCurrent && live && user && (
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              className="btn btn-ghost !px-2 !py-2 text-danger"
                              title="Delete account"
                              onClick={() => {
                                if (
                                  !window.confirm(
                                    `Delete asset account “${live.name}”?`,
                                  )
                                ) {
                                  return;
                                }
                                void deleteAssetAccount(user.uid, live.id);
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {isCurrent && (
            <section className="surface rounded-2xl p-5 sm:p-6 animate-rise stagger-3">
              <h2 className="font-display text-xl text-navy">Add account</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Separate from transaction import accounts — these are net-worth
                holdings (brokerages, TFSAs, cash pools, etc.).
              </p>
              <form
                onSubmit={addAccount}
                className="mt-5 grid gap-3 sm:grid-cols-[1fr_8rem_auto_auto] sm:items-end"
              >
                <div>
                  <label className="label" htmlFor="asset-name">
                    Name
                  </label>
                  <input
                    id="asset-name"
                    className="input"
                    placeholder="Schwab"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="asset-currency">
                    Currency
                  </label>
                  <select
                    id="asset-currency"
                    className="select"
                    value={newCurrency}
                    onChange={(e) =>
                      setNewCurrency(e.target.value as AssetCurrency)
                    }
                  >
                    <option value="CAD">CAD</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
                <label className="mb-2 flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={newIsRrsp}
                    onChange={(e) => setNewIsRrsp(e.target.checked)}
                  />
                  RRSP
                </label>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  <Plus size={16} />
                  Add
                </button>
              </form>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
