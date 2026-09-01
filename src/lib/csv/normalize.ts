import { parse, isValid } from "date-fns";
import type { ColumnMapping, NormalizedRow } from "@/lib/types";
import { parseMoney } from "./infer";

const DATE_FORMATS = [
  "yyyy-MM-dd",
  "yyyy/MM/dd",
  "MM/dd/yyyy",
  "M/d/yyyy",
  "dd/MM/yyyy",
  "d/M/yyyy",
  "MM-dd-yyyy",
  "dd-MM-yyyy",
  "MMM d, yyyy",
  "MMM dd, yyyy",
  "MMMM d, yyyy",
  "dd MMM yyyy",
  "d MMM yyyy",
];

export function parseTransactionDate(raw: string): Date | null {
  if (!raw?.trim()) return null;
  const value = raw.trim();

  for (const fmt of DATE_FORMATS) {
    const d = parse(value, fmt, new Date());
    if (isValid(d)) return d;
  }

  const native = new Date(value);
  if (isValid(native) && !Number.isNaN(native.getTime())) {
    return native;
  }
  return null;
}

function moneyOrZero(raw: string | undefined): number {
  if (!raw) return 0;
  const n = parseMoney(raw);
  return n == null ? 0 : Math.abs(n);
}

export function normalizeRow(
  row: Record<string, string>,
  mapping: ColumnMapping,
): NormalizedRow | null {
  const date = parseTransactionDate(row[mapping.date] ?? "");
  if (!date) return null;

  const description = (row[mapping.description] ?? "").trim() || "Untitled";

  let income = 0;
  let expense = 0;

  switch (mapping.amountMode) {
    case "signed": {
      const n = parseMoney(row[mapping.amount ?? ""] ?? "");
      if (n == null || n === 0) {
        // allow zero-amount rows? skip them
        return null;
      }
      if (n < 0) expense = Math.abs(n);
      else income = n;
      break;
    }
    case "expense_only": {
      const n = parseMoney(row[mapping.amount ?? ""] ?? "");
      if (n == null || n === 0) return null;
      // Negative in an "expense only" file often means refund/credit
      if (n < 0) income = Math.abs(n);
      else expense = Math.abs(n);
      break;
    }
    case "debit_credit": {
      expense = moneyOrZero(row[mapping.debit ?? ""]);
      income = moneyOrZero(row[mapping.credit ?? ""]);
      if (expense === 0 && income === 0) return null;
      break;
    }
    case "income_expense": {
      income = moneyOrZero(row[mapping.income ?? ""]);
      expense = moneyOrZero(row[mapping.expense ?? ""]);
      if (expense === 0 && income === 0) return null;
      break;
    }
  }

  return { date, description, income, expense };
}

/** Calendar date in the user's local timezone — avoids UTC day shifts from toISOString(). */
export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function normalizeDescription(description: string): string {
  return description.toLowerCase().replace(/\s+/g, " ").trim();
}

export function fingerprintRow(
  row: NormalizedRow,
  accountId: string,
): string {
  const day = localDateKey(row.date);
  const amount = (row.income - row.expense).toFixed(2);
  const desc = normalizeDescription(row.description);
  return `${day}|${amount}|${desc}|${accountId}`;
}

/** Recompute a fingerprint from persisted transaction fields (preferred for duplicate checks). */
export function fingerprintFromStored(
  tx: {
    date: Date;
    description: string;
    income: number;
    expense: number;
    accountId: string;
    fingerprint?: string;
  },
): string {
  return fingerprintRow(
    {
      date: tx.date,
      description: tx.description,
      income: tx.income,
      expense: tx.expense,
    },
    tx.accountId,
  );
}

export function existingTransactionFingerprints(
  transactions: Array<{
    date: Date;
    description: string;
    income: number;
    expense: number;
    accountId: string;
    fingerprint?: string;
  }>,
  accountId: string,
): Set<string> {
  const set = new Set<string>();
  for (const t of transactions) {
    if (t.accountId !== accountId) continue;
    set.add(fingerprintFromStored(t));
    // Keep legacy stored value as fallback for rows imported before normalization tweaks.
    if (t.fingerprint) set.add(t.fingerprint);
  }
  return set;
}

export function normalizeRows(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
): NormalizedRow[] {
  const out: NormalizedRow[] = [];
  for (const row of rows) {
    const n = normalizeRow(row, mapping);
    if (n) out.push(n);
  }
  return out;
}
