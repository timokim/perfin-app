import {
  BUDGET_BUCKET_LABELS,
  isSpecialCategoryName,
  type Account,
  type Category,
  type Transaction,
} from "@/lib/types";
import { toDateInputValue } from "@/lib/format";

function csvEscape(value: string | number | boolean | null | undefined): string {
  if (value == null) return "";
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function budgetRole(
  t: Transaction,
  category: Category | undefined,
): string {
  if (!t.categoryId || !category) return "uncategorized";
  if (isSpecialCategoryName(category.name, "ignore")) return "ignore";
  if (isSpecialCategoryName(category.name, "income")) return "income_gross";
  if (category.budgetBucket) return category.budgetBucket;
  return "unmapped_discretionary";
}

export interface ExportTransactionRow {
  date: string;
  description: string;
  note: string;
  income: number;
  expense: number;
  /** expense − income (refunds/credits reduce spend). */
  net_spend: number;
  account: string;
  category: string;
  budget_role: string;
  budget_bucket: string;
  counts_in_dashboard: string;
  counts_in_budget: string;
  transaction_id: string;
}

export function buildTransactionExportRows(
  transactions: Transaction[],
  accounts: Account[],
  categories: Category[],
): ExportTransactionRow[] {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  return [...transactions]
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .map((t) => {
      const account = accountMap.get(t.accountId);
      const category = t.categoryId
        ? categoryMap.get(t.categoryId)
        : undefined;
      const role = budgetRole(t, category);
      const net_spend = t.expense - t.income;
      const ignored = role === "ignore";
      const incomeGross = role === "income_gross";

      return {
        date: toDateInputValue(t.date),
        description: t.description,
        note: t.note ?? "",
        income: t.income,
        expense: t.expense,
        net_spend,
        account: account?.name ?? t.accountId,
        category: category?.name ?? "",
        budget_role: role,
        budget_bucket: category?.budgetBucket
          ? BUDGET_BUCKET_LABELS[category.budgetBucket]
          : "",
        counts_in_dashboard: ignored
          ? "no"
          : incomeGross
            ? "income_only"
            : "net_spend",
        counts_in_budget: ignored
          ? "no"
          : incomeGross
            ? "gross_income"
            : role === "uncategorized"
              ? "no"
              : role.startsWith("living_")
                ? "living_net_spend"
                : role === "unmapped_discretionary" || role === "discretionary"
                  ? "discretionary_net_spend"
                  : role === "save"
                    ? "save_net_spend"
                    : role.startsWith("tithe") ||
                        role === "parents" ||
                        role === "god_giving" ||
                        role === "offering"
                      ? "giving_net_spend"
                      : "other_bucket_net_spend",
        transaction_id: t.id,
      };
    });
}

export function transactionsToCsv(rows: ExportTransactionRow[]): string {
  const headers: (keyof ExportTransactionRow)[] = [
    "date",
    "description",
    "note",
    "income",
    "expense",
    "net_spend",
    "account",
    "category",
    "budget_role",
    "budget_bucket",
    "counts_in_dashboard",
    "counts_in_budget",
    "transaction_id",
  ];
  const lines = [
    headers.join(","),
    ...rows.map((row) => headers.map((h) => csvEscape(row[h])).join(",")),
  ];
  return `${lines.join("\n")}\n`;
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
