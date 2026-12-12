import type { ColumnMapping } from "@/lib/types";
import { inferColumnMapping } from "./infer";

export type MappingSource = "previous" | "inferred";

function headerSet(headers: string[]): Set<string> {
  return new Set(headers);
}

function pick(headers: Set<string>, name: string | undefined): string | null {
  if (!name) return null;
  return headers.has(name) ? name : null;
}

/**
 * Prefer a previous import mapping when its column names still exist in this
 * file; otherwise fall back to inference from headers + sample rows.
 */
export function resolveColumnMapping(
  headers: string[],
  rows: Record<string, string>[],
  previous: ColumnMapping | null | undefined,
): { mapping: ColumnMapping; source: MappingSource } {
  const inferred = () => ({
    mapping: inferColumnMapping(headers, rows),
    source: "inferred" as const,
  });

  if (!previous) return inferred();

  const set = headerSet(headers);
  const date = pick(set, previous.date);
  const description = pick(set, previous.description);
  if (!date || !description) return inferred();

  const mapping: ColumnMapping = {
    date,
    description,
    amountMode: previous.amountMode,
  };

  switch (previous.amountMode) {
    case "signed":
    case "expense_only": {
      const amount = pick(set, previous.amount);
      if (!amount) return inferred();
      mapping.amount = amount;
      break;
    }
    case "debit_credit": {
      const debit = pick(set, previous.debit);
      const credit = pick(set, previous.credit);
      if (!debit || !credit) return inferred();
      mapping.debit = debit;
      mapping.credit = credit;
      break;
    }
    case "income_expense": {
      const income = pick(set, previous.income);
      const expense = pick(set, previous.expense);
      if (!income || !expense) return inferred();
      mapping.income = income;
      mapping.expense = expense;
      break;
    }
  }

  return { mapping, source: "previous" };
}
