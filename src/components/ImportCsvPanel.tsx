"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { useData } from "@/lib/data-context";
import { parseCsvFile } from "@/lib/csv/parse";
import {
  resolveColumnMapping,
  type MappingSource,
} from "@/lib/csv/mapping";
import {
  existingTransactionFingerprints,
  fingerprintRow,
  normalizeRow,
} from "@/lib/csv/normalize";
import {
  deleteTransactions,
  getLatestImportMappingForAccount,
  importTransactions,
} from "@/lib/firebase/data";
import { formatDate, formatMoney } from "@/lib/format";
import { useUndo } from "@/lib/undo-context";
import type { AmountMode, ColumnMapping, NormalizedRow } from "@/lib/types";
import { CheckCircle2, FileSpreadsheet, Upload, X } from "lucide-react";

type Step = "account" | "upload" | "map" | "preview" | "done";

type PreviewRow = NormalizedRow & {
  sourceIndex: number;
  sourceFile: string;
  fingerprint: string;
  /** Already in Firestore for this account. */
  alreadyImported: boolean;
  /** Same fingerprint appears earlier in this batch. */
  duplicateInFile: boolean;
};

type SourceRow = Record<string, string> & { __sourceFile: string };

function headersMatch(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((h, i) => h === b[i]);
}

function formatFileList(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} + ${names[1]}`;
  return `${names[0]} + ${names.length - 1} more`;
}

const AMOUNT_MODE_LABELS: Record<AmountMode, string> = {
  signed: "Single amount (signed +/-)",
  expense_only: "Single amount (charges positive)",
  debit_credit: "Debit + Credit columns",
  income_expense: "Income + Expense columns",
};

export function ImportCsvPanel() {
  const { user } = useAuth();
  const { activeAccounts, transactions } = useData();
  const { showUndo } = useUndo();
  const [step, setStep] = useState<Step>("account");
  const [filenames, setFilenames] = useState<string[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [mappingSource, setMappingSource] = useState<MappingSource | null>(
    null,
  );
  const [accountId, setAccountId] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
  } | null>(null);

  const selectedAccount = useMemo(
    () => activeAccounts.find((a) => a.id === accountId) ?? null,
    [activeAccounts, accountId],
  );

  const existingFingerprints = useMemo(
    () =>
      accountId
        ? existingTransactionFingerprints(transactions, accountId)
        : new Set<string>(),
    [transactions, accountId],
  );

  const allNormalized = useMemo((): PreviewRow[] => {
    if (!mapping) return [];
    const out: PreviewRow[] = [];
    const seenInFile = new Set<string>();
    const accountKey = accountId || "__pending__";
    rows.forEach((row, sourceIndex) => {
      const { __sourceFile, ...cells } = row;
      const n = normalizeRow(cells, mapping);
      if (!n) return;
      const fp = fingerprintRow(n, accountKey);
      const duplicateInFile = seenInFile.has(fp);
      seenInFile.add(fp);
      out.push({
        ...n,
        sourceIndex,
        sourceFile: __sourceFile,
        note: notes[sourceIndex] ?? "",
        fingerprint: fp,
        alreadyImported: Boolean(accountId) && existingFingerprints.has(fp),
        duplicateInFile,
      });
    });
    out.sort(
      (a, b) =>
        b.date.getTime() - a.date.getTime() || a.sourceIndex - b.sourceIndex,
    );
    return out;
  }, [rows, mapping, notes, accountId, existingFingerprints]);

  const included = useMemo(
    () => allNormalized.filter((r) => !excluded.has(r.sourceIndex)),
    [allNormalized, excluded],
  );

  const newToImport = useMemo(
    () =>
      included.filter((r) => !r.alreadyImported && !r.duplicateInFile),
    [included],
  );

  const alreadyImportedCount = useMemo(
    () => included.filter((r) => r.alreadyImported).length,
    [included],
  );

  const duplicateInFileCount = useMemo(
    () =>
      included.filter((r) => !r.alreadyImported && r.duplicateInFile).length,
    [included],
  );

  const resolvePreviousMapping = useCallback(
    async (acctId: string): Promise<ColumnMapping | null> => {
      const fromAccount = activeAccounts.find((a) => a.id === acctId)
        ?.lastImportMapping;
      if (fromAccount) return fromAccount;
      if (!user) return null;
      return getLatestImportMappingForAccount(user.uid, acctId);
    },
    [activeAccounts, user],
  );

  const onFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!accountId) {
        setError("Select an account first.");
        return;
      }
      setError(null);
      const files = Array.from(fileList).filter(
        (f) =>
          f.name.toLowerCase().endsWith(".csv") ||
          f.type === "text/csv" ||
          f.type === "application/vnd.ms-excel" ||
          f.type === "",
      );
      if (files.length === 0) {
        setError("Choose one or more CSV files.");
        return;
      }

      try {
        const parsed = await Promise.all(
          files.map(async (file) => {
            const result = await parseCsvFile(file);
            return { file, ...result };
          }),
        );

        for (const item of parsed) {
          if (!item.headers.length || !item.rows.length) {
            throw new Error(
              `“${item.file.name}” looks empty. Check the file and try again.`,
            );
          }
        }

        const base = parsed[0]!;
        for (const item of parsed.slice(1)) {
          if (!headersMatch(base.headers, item.headers)) {
            throw new Error(
              `“${item.file.name}” doesn’t match the columns in “${base.file.name}”. Multi-file import requires the same format/schema.`,
            );
          }
        }

        const merged: SourceRow[] = [];
        for (const item of parsed) {
          for (const row of item.rows) {
            merged.push({ ...row, __sourceFile: item.file.name });
          }
        }

        const cellsOnly = merged.map(({ __sourceFile: _, ...cells }) => cells);
        const previous = await resolvePreviousMapping(accountId);
        const resolved = resolveColumnMapping(
          base.headers,
          cellsOnly,
          previous,
        );

        setFilenames(parsed.map((p) => p.file.name));
        setHeaders(base.headers);
        setRows(merged);
        setMapping(resolved.mapping);
        setMappingSource(resolved.source);
        setExcluded(new Set());
        setNotes({});
        setStep("map");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to read CSV");
      }
    },
    [accountId, resolvePreviousMapping],
  );

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) void onFiles(e.dataTransfer.files);
  }

  async function runImport() {
    if (!user || !mapping || !accountId || newToImport.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const record = await importTransactions(user.uid, {
        filename: formatFileList(filenames),
        accountId,
        mapping,
        rows: newToImport.map(
          ({
            sourceIndex: _s,
            sourceFile: _sf,
            fingerprint: _f,
            alreadyImported: _a,
            duplicateInFile: _d,
            ...row
          }) => row,
        ),
      });
      setResult({
        imported: record.importedCount,
        skipped:
          record.skippedCount +
          alreadyImportedCount +
          duplicateInFileCount,
      });
      setStep("done");
      if (record.importedIds.length > 0) {
        const ids = record.importedIds;
        showUndo({
          message: `Imported ${ids.length} transaction${ids.length === 1 ? "" : "s"}`,
          durationMs: 12_000,
          onUndo: () => deleteTransactions(user.uid, ids),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  function clearFiles() {
    setFilenames([]);
    setHeaders([]);
    setRows([]);
    setMapping(null);
    setMappingSource(null);
    setResult(null);
    setError(null);
    setExcluded(new Set());
    setNotes({});
  }

  function reset() {
    clearFiles();
    setAccountId("");
    setStep("account");
  }

  function importAnother() {
    clearFiles();
    setStep("upload");
  }

  function updateMapping<K extends keyof ColumnMapping>(
    key: K,
    value: ColumnMapping[K],
  ) {
    setMapping((m) => (m ? { ...m, [key]: value } : m));
    setMappingSource(null);
  }

  function removeRow(sourceIndex: number) {
    setExcluded((prev) => new Set(prev).add(sourceIndex));
  }

  function restoreRemoved() {
    setExcluded(new Set());
  }

  function setNote(sourceIndex: number, note: string) {
    setNotes((prev) => ({ ...prev, [sourceIndex]: note }));
  }

  const showSourceFile = filenames.length > 1;

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-xl text-navy">Import CSV</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Pick the account first, then drop CSVs. Column mapping and amount
          shape are autofilled from that account’s last import when possible —
          you can still edit them.
        </p>
      </div>

      {activeAccounts.length === 0 && (
        <div className="surface rounded-2xl p-5">
          <p className="font-semibold text-navy">Create an account first</p>
          <p className="mt-1 text-sm text-ink-muted">
            Imports are attributed to an account you define (Amex, TD, etc.).
          </p>
          <Link href="/app/settings" className="btn btn-primary mt-4">
            Go to settings
          </Link>
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {activeAccounts.length > 0 && step === "account" && (
        <div className="surface rounded-2xl p-5 sm:p-6 animate-rise">
          <label className="label" htmlFor="import-account">
            Account
          </label>
          <select
            id="import-account"
            className="select mt-1 max-w-md"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            <option value="">Select account…</option>
            {activeAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.lastImportMapping ? " · mapping saved" : ""}
              </option>
            ))}
          </select>
          <p className="mt-2 text-sm text-ink-muted">
            {accountId && selectedAccount?.lastImportMapping
              ? "This account has a saved CSV mapping from a previous import."
              : accountId
                ? "No saved mapping yet — columns will be inferred from the file (and saved after import)."
                : "Choose which account these transactions belong to."}
          </p>
          <div className="mt-6">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!accountId}
              onClick={() => setStep("upload")}
            >
              Continue to CSV upload
            </button>
          </div>
        </div>
      )}

      {step === "upload" && selectedAccount && (
        <div className="space-y-4 animate-rise">
          <div className="surface flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4">
            <p className="text-sm text-ink-muted">
              Importing into{" "}
              <span className="font-semibold text-navy">
                {selectedAccount.name}
              </span>
            </p>
            <button
              type="button"
              className="btn btn-ghost !py-2 text-sm"
              onClick={() => {
                clearFiles();
                setStep("account");
              }}
            >
              Change account
            </button>
          </div>
          <div
            className={`surface rounded-2xl border-2 border-dashed p-10 text-center transition ${
              dragOver
                ? "border-amber bg-amber/5"
                : "border-line hover:border-navy/40"
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <Upload className="mx-auto text-navy" size={36} />
            <p className="mt-4 font-semibold text-navy">
              Drop CSVs here, or choose files
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              Select multiple files when they share the same columns (e.g.
              monthly TD exports).
            </p>
            <label className="btn btn-amber mt-6 cursor-pointer">
              <FileSpreadsheet size={16} />
              Choose CSVs
              <input
                type="file"
                accept=".csv,text/csv"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) void onFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      )}

      {step === "map" && mapping && selectedAccount && (
        <div className="space-y-6 animate-rise">
          <div className="surface rounded-2xl p-5 sm:p-6">
            <p className="text-sm text-ink-muted">
              Account:{" "}
              <span className="font-semibold text-navy">
                {selectedAccount.name}
              </span>
              {" · "}
              {filenames.length === 1 ? "File" : "Files"}:{" "}
              <span className="font-semibold text-ink">
                {formatFileList(filenames)}
              </span>
              {filenames.length > 1 && (
                <span className="mt-1 block text-xs">
                  {filenames.join(" · ")}
                </span>
              )}{" "}
              · {rows.length} rows combined
            </p>

            {mappingSource === "previous" ? (
              <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-success">
                Autofilled from this account’s last import — adjust anything
                that looks off.
              </p>
            ) : mappingSource === "inferred" ? (
              <p className="mt-3 rounded-lg bg-amber/10 px-3 py-2 text-sm text-ink-muted">
                No reusable prior mapping found — columns were inferred from
                this file. Confirm before continuing.
              </p>
            ) : null}

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="map-date">
                  Date column
                </label>
                <select
                  id="map-date"
                  className="select"
                  value={mapping.date}
                  onChange={(e) => updateMapping("date", e.target.value)}
                >
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="map-desc">
                  Description column
                </label>
                <select
                  id="map-desc"
                  className="select"
                  value={mapping.description}
                  onChange={(e) => updateMapping("description", e.target.value)}
                >
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="map-mode">
                  Amount shape
                </label>
                <select
                  id="map-mode"
                  className="select"
                  value={mapping.amountMode}
                  onChange={(e) =>
                    updateMapping("amountMode", e.target.value as AmountMode)
                  }
                >
                  {(Object.keys(AMOUNT_MODE_LABELS) as AmountMode[]).map(
                    (mode) => (
                      <option key={mode} value={mode}>
                        {AMOUNT_MODE_LABELS[mode]}
                      </option>
                    ),
                  )}
                </select>
              </div>

              {(mapping.amountMode === "signed" ||
                mapping.amountMode === "expense_only") && (
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="map-amount">
                    Amount column
                  </label>
                  <select
                    id="map-amount"
                    className="select"
                    value={mapping.amount ?? ""}
                    onChange={(e) => updateMapping("amount", e.target.value)}
                  >
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {mapping.amountMode === "debit_credit" && (
                <>
                  <div>
                    <label className="label" htmlFor="map-debit">
                      Debit column
                    </label>
                    <select
                      id="map-debit"
                      className="select"
                      value={mapping.debit ?? ""}
                      onChange={(e) => updateMapping("debit", e.target.value)}
                    >
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="map-credit">
                      Credit column
                    </label>
                    <select
                      id="map-credit"
                      className="select"
                      value={mapping.credit ?? ""}
                      onChange={(e) => updateMapping("credit", e.target.value)}
                    >
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {mapping.amountMode === "income_expense" && (
                <>
                  <div>
                    <label className="label" htmlFor="map-income">
                      Income column
                    </label>
                    <select
                      id="map-income"
                      className="select"
                      value={mapping.income ?? ""}
                      onChange={(e) => updateMapping("income", e.target.value)}
                    >
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="map-expense">
                      Expense column
                    </label>
                    <select
                      id="map-expense"
                      className="select"
                      value={mapping.expense ?? ""}
                      onChange={(e) => updateMapping("expense", e.target.value)}
                    >
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  clearFiles();
                  setStep("upload");
                }}
              >
                Back
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={allNormalized.length === 0}
                onClick={() => setStep("preview")}
              >
                Review {allNormalized.length} rows
              </button>
            </div>
            {allNormalized.length === 0 && (
              <p className="mt-3 text-sm text-amber">
                No rows could be normalized with this mapping. Adjust columns
                and try again.
              </p>
            )}
          </div>
        </div>
      )}

      {step === "preview" && (
        <div className="space-y-4 animate-rise">
          <div className="surface overflow-hidden rounded-2xl">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 className="font-display text-xl text-navy">Review</h2>
                <p className="text-sm text-ink-muted">
                  {selectedAccount && (
                    <>
                      <span className="font-semibold text-navy">
                        {selectedAccount.name}
                      </span>
                      {" · "}
                    </>
                  )}
                  <span className="font-semibold text-navy">
                    {newToImport.length} new
                  </span>
                  {alreadyImportedCount > 0
                    ? ` · ${alreadyImportedCount} already imported`
                    : ""}
                  {duplicateInFileCount > 0
                    ? ` · ${duplicateInFileCount} duplicate in batch`
                    : ""}
                  {excluded.size > 0 ? ` · ${excluded.size} removed` : ""}. Add
                  notes for opaque bank memos; remove junk rows before
                  importing.
                </p>
              </div>
              {excluded.size > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost !py-2 text-sm"
                  onClick={restoreRemoved}
                >
                  Restore removed
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-left text-sm">
                <thead className="bg-paper-deep/60 text-ink-muted">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Description</th>
                    {showSourceFile && (
                      <th className="px-4 py-3 font-semibold">File</th>
                    )}
                    <th className="px-4 py-3 font-semibold">Note</th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Income
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Expense
                    </th>
                    <th className="px-4 py-3 font-semibold">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {included.map((row) => {
                    const muted =
                      row.alreadyImported || row.duplicateInFile;
                    return (
                      <tr
                        key={row.sourceIndex}
                        className={`border-t border-line ${
                          muted ? "bg-paper-deep/30 text-ink-muted" : ""
                        }`}
                      >
                        <td className="px-4 py-2.5 text-xs font-semibold">
                          {row.alreadyImported ? (
                            <span className="text-ink-muted">
                              Already imported
                            </span>
                          ) : row.duplicateInFile ? (
                            <span className="text-amber">Duplicate in batch</span>
                          ) : (
                            <span className="text-success">New</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {formatDate(row.date)}
                        </td>
                        <td
                          className={`px-4 py-2.5 ${
                            muted ? "" : "font-semibold text-ink"
                          }`}
                        >
                          {row.description}
                        </td>
                        {showSourceFile && (
                          <td className="px-4 py-2.5 text-xs text-ink-muted">
                            {row.sourceFile}
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          {row.alreadyImported || row.duplicateInFile ? (
                            <span className="text-ink-muted">—</span>
                          ) : (
                            <input
                              className="input !mt-0 !py-1 text-xs"
                              placeholder="Add a note…"
                              value={notes[row.sourceIndex] ?? ""}
                              onChange={(e) =>
                                setNote(row.sourceIndex, e.target.value)
                              }
                            />
                          )}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right tabular-nums ${
                            muted
                              ? ""
                              : row.income
                                ? "font-semibold text-success"
                                : "text-ink-muted"
                          }`}
                        >
                          {row.income ? formatMoney(row.income) : "—"}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right tabular-nums ${
                            muted ? "" : row.expense ? "font-semibold" : "text-ink-muted"
                          }`}
                        >
                          {row.expense ? formatMoney(row.expense) : "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          {!row.alreadyImported && (
                            <button
                              type="button"
                              className="btn btn-ghost !px-2 !py-1 text-ink-muted"
                              onClick={() => removeRow(row.sourceIndex)}
                              title="Remove from import"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setStep("map")}
            >
              Back
            </button>
            <button
              type="button"
              className="btn btn-amber"
              disabled={busy || newToImport.length === 0}
              onClick={() => void runImport()}
            >
              {busy
                ? "Importing…"
                : newToImport.length === 0
                  ? "Nothing new to import"
                  : `Import ${newToImport.length} new transaction${newToImport.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      )}

      {step === "done" && result && (
        <div className="surface rounded-2xl p-8 text-center animate-rise">
          <CheckCircle2 className="mx-auto text-success" size={40} />
          <h2 className="font-display mt-4 text-2xl text-navy">
            Import complete
          </h2>
          <p className="mt-2 text-ink-muted">
            Added {result.imported} transactions
            {result.skipped > 0
              ? ` · skipped ${result.skipped} duplicates (same date, amount, and description for this account)`
              : ""}
            .
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/app/transactions?uncategorized=1"
              className="btn btn-primary"
            >
              Categorize them
            </Link>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={importAnother}
            >
              Import another file
            </button>
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Start over
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
