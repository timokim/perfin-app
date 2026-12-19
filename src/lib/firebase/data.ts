import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  writeBatch,
  Timestamp,
  onSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { getClientDb } from "./client";
import {
  accountsCol,
  assetAccountsCol,
  assetSnapshotsCol,
  budgetSettingsDoc,
  categoriesCol,
  importsCol,
  transactionsCol,
  userDoc,
} from "./paths";
import {
  DEFAULT_BUDGET_CONFIG,
  DEFAULT_CATEGORIES,
  isBudgetBucket,
  type Account,
  type AccountType,
  type AssetAccount,
  type AssetCurrency,
  type AssetSnapshot,
  type AssetSnapshotEntry,
  type BudgetBucket,
  type BudgetConfig,
  type Category,
  type ColumnMapping,
  type ImportRecord,
  type NormalizedRow,
  type Transaction,
} from "@/lib/types";
import {
  existingTransactionFingerprints,
  fingerprintRow,
} from "@/lib/csv/normalize";

function parseBudgetConfig(data: Record<string, unknown>): BudgetConfig {
  return {
    tithePct: Number(data.tithePct) || DEFAULT_BUDGET_CONFIG.tithePct,
    parentsPct: Number(data.parentsPct) || DEFAULT_BUDGET_CONFIG.parentsPct,
    godGivingPct:
      Number(data.godGivingPct) || DEFAULT_BUDGET_CONFIG.godGivingPct,
    weeklyOffering:
      Number(data.weeklyOffering) || DEFAULT_BUDGET_CONFIG.weeklyOffering,
    savePct: Number(data.savePct) || DEFAULT_BUDGET_CONFIG.savePct,
    godProjectsPct:
      Number(data.godProjectsPct) || DEFAULT_BUDGET_CONFIG.godProjectsPct,
    discretionaryPct:
      Number(data.discretionaryPct) || DEFAULT_BUDGET_CONFIG.discretionaryPct,
    currency:
      typeof data.currency === "string" && data.currency
        ? data.currency
        : DEFAULT_BUDGET_CONFIG.currency,
    updatedAt: tsToDate(data.updatedAt),
  };
}

function tsToDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    return new Date(value);
  }
  return new Date();
}

export async function ensureUserSeeded(uid: string): Promise<void> {
  const db = getClientDb();
  const userRef = doc(db, userDoc(uid));
  const catsSnap = await getDocs(collection(db, categoriesCol(uid)));
  const budgetRef = doc(db, budgetSettingsDoc(uid));

  await setDoc(
    userRef,
    { createdAt: Timestamp.now(), seededAt: Timestamp.now() },
    { merge: true },
  );

  // Budget config: create defaults if missing (new and existing users).
  const budgetSnap = await getDoc(budgetRef);
  if (!budgetSnap.exists()) {
    await setDoc(budgetRef, {
      ...DEFAULT_BUDGET_CONFIG,
      updatedAt: Timestamp.now(),
    });
  }

  if (catsSnap.empty) {
    const batch = writeBatch(db);
    for (const cat of DEFAULT_CATEGORIES) {
      const ref = doc(collection(db, categoriesCol(uid)));
      batch.set(ref, {
        ...cat,
        archived: false,
        createdAt: Timestamp.now(),
      });
    }
    await batch.commit();
    return;
  }

  // Existing users: ensure dashboard specials exist (Ignore, Income), and
  // backfill default budget buckets (e.g. Misc → discretionary) when missing.
  const existingNames = new Set(
    catsSnap.docs.map((d) =>
      String(d.data().name ?? "")
        .trim()
        .toLowerCase(),
    ),
  );
  const required = DEFAULT_CATEGORIES.filter((cat) => {
    const key = cat.name.trim().toLowerCase();
    return key === "ignore" || key === "income";
  });
  const missing = required.filter(
    (cat) => !existingNames.has(cat.name.trim().toLowerCase()),
  );

  const defaultsByName = new Map(
    DEFAULT_CATEGORIES.map((cat) => [cat.name.trim().toLowerCase(), cat]),
  );

  const batch = writeBatch(db);
  let ops = 0;

  for (const cat of missing) {
    const ref = doc(collection(db, categoriesCol(uid)));
    batch.set(ref, {
      ...cat,
      archived: false,
      createdAt: Timestamp.now(),
    });
    ops += 1;
  }

  for (const d of catsSnap.docs) {
    const data = d.data();
    const key = String(data.name ?? "")
      .trim()
      .toLowerCase();
    const def = defaultsByName.get(key);
    if (!def?.budgetBucket) continue;
    if (isBudgetBucket(data.budgetBucket)) continue;
    batch.update(d.ref, { budgetBucket: def.budgetBucket });
    ops += 1;
  }

  if (ops === 0) return;
  await batch.commit();
}

export function listenAccounts(
  uid: string,
  cb: (accounts: Account[]) => void,
): Unsubscribe {
  const db = getClientDb();
  const q = query(collection(db, accountsCol(uid)), orderBy("name"));
  return onSnapshot(q, (snap) => {
    const accounts: Account[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: data.name as string,
        type: data.type as AccountType,
        color: data.color as string,
        note: typeof data.note === "string" ? data.note : "",
        lastImportMapping: isColumnMapping(data.lastImportMapping)
          ? data.lastImportMapping
          : null,
        archived: Boolean(data.archived),
        createdAt: tsToDate(data.createdAt),
      };
    });
    cb(accounts);
  });
}

function isColumnMapping(value: unknown): value is ColumnMapping {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.date === "string" &&
    typeof m.description === "string" &&
    typeof m.amountMode === "string"
  );
}

export function listenCategories(
  uid: string,
  cb: (categories: Category[]) => void,
): Unsubscribe {
  const db = getClientDb();
  const q = query(collection(db, categoriesCol(uid)), orderBy("name"));
  return onSnapshot(q, (snap) => {
    const categories: Category[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: data.name as string,
        color: data.color as string,
        iconKey: data.iconKey as string | undefined,
        archived: Boolean(data.archived),
        budgetBucket: isBudgetBucket(data.budgetBucket)
          ? data.budgetBucket
          : null,
        createdAt: tsToDate(data.createdAt),
      };
    });
    cb(categories);
  });
}

export function listenBudgetConfig(
  uid: string,
  cb: (config: BudgetConfig) => void,
): Unsubscribe {
  const db = getClientDb();
  const ref = doc(db, budgetSettingsDoc(uid));
  return onSnapshot(ref, (snap) => {
    if (!snap.exists()) {
      cb({ ...DEFAULT_BUDGET_CONFIG, updatedAt: new Date() });
      return;
    }
    cb(parseBudgetConfig(snap.data() as Record<string, unknown>));
  });
}

export async function updateBudgetConfig(
  uid: string,
  patch: Partial<Omit<BudgetConfig, "updatedAt">>,
): Promise<void> {
  const db = getClientDb();
  await setDoc(
    doc(db, budgetSettingsDoc(uid)),
    { ...patch, updatedAt: Timestamp.now() },
    { merge: true },
  );
}

export function listenTransactions(
  uid: string,
  cb: (transactions: Transaction[]) => void,
): Unsubscribe {
  const db = getClientDb();
  const q = query(
    collection(db, transactionsCol(uid)),
    orderBy("date", "desc"),
  );
  return onSnapshot(q, (snap) => {
    const transactions: Transaction[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        date: tsToDate(data.date),
        description: data.description as string,
        note: typeof data.note === "string" ? data.note : "",
        income: Number(data.income) || 0,
        expense: Number(data.expense) || 0,
        accountId: data.accountId as string,
        categoryId: (data.categoryId as string | null) ?? null,
        importId: data.importId as string,
        fingerprint: data.fingerprint as string,
        createdAt: tsToDate(data.createdAt),
      };
    });
    cb(transactions);
  });
}

export async function createAccount(
  uid: string,
  input: { name: string; type: AccountType; color: string; note?: string },
): Promise<string> {
  const db = getClientDb();
  const ref = await addDoc(collection(db, accountsCol(uid)), {
    name: input.name,
    type: input.type,
    color: input.color,
    note: input.note?.trim() ?? "",
    archived: false,
    createdAt: Timestamp.now(),
  });
  return ref.id;
}

export async function updateAccount(
  uid: string,
  id: string,
  patch: Partial<Pick<Account, "name" | "type" | "color" | "note" | "archived">>,
): Promise<void> {
  const db = getClientDb();
  const cleaned: Record<string, unknown> = { ...patch };
  if (typeof patch.note === "string") {
    cleaned.note = patch.note.trim();
  }
  await updateDoc(doc(db, accountsCol(uid), id), cleaned);
}

export async function deleteAccount(uid: string, id: string): Promise<void> {
  const db = getClientDb();
  await deleteDoc(doc(db, accountsCol(uid), id));
}

export async function createCategory(
  uid: string,
  input: {
    name: string;
    color: string;
    iconKey?: string;
    budgetBucket?: BudgetBucket | null;
  },
): Promise<string> {
  const db = getClientDb();
  const ref = await addDoc(collection(db, categoriesCol(uid)), {
    name: input.name,
    color: input.color,
    iconKey: input.iconKey ?? null,
    budgetBucket: input.budgetBucket ?? null,
    archived: false,
    createdAt: Timestamp.now(),
  });
  return ref.id;
}

export async function updateCategory(
  uid: string,
  id: string,
  patch: Partial<
    Pick<Category, "name" | "color" | "iconKey" | "archived" | "budgetBucket">
  >,
): Promise<void> {
  const db = getClientDb();
  const cleaned: Record<string, unknown> = { ...patch };
  if ("budgetBucket" in patch && patch.budgetBucket === undefined) {
    delete cleaned.budgetBucket;
  }
  if (patch.budgetBucket === null) {
    cleaned.budgetBucket = null;
  }
  await updateDoc(doc(db, categoriesCol(uid), id), cleaned);
}

export async function deleteCategory(uid: string, id: string): Promise<void> {
  const db = getClientDb();
  await deleteDoc(doc(db, categoriesCol(uid), id));
}

export async function updateTransactionCategory(
  uid: string,
  id: string,
  categoryId: string | null,
): Promise<void> {
  const db = getClientDb();
  await updateDoc(doc(db, transactionsCol(uid), id), { categoryId });
}

export async function updateTransactionNote(
  uid: string,
  id: string,
  note: string,
): Promise<void> {
  const db = getClientDb();
  await updateDoc(doc(db, transactionsCol(uid), id), { note: note.trim() });
}

export async function bulkUpdateTransactionCategory(
  uid: string,
  ids: string[],
  categoryId: string | null,
): Promise<void> {
  const db = getClientDb();
  const batch = writeBatch(db);
  for (const id of ids) {
    batch.update(doc(db, transactionsCol(uid), id), { categoryId });
  }
  await batch.commit();
}

/** Restore mixed previous category values (used by undo). */
export async function restoreTransactionCategories(
  uid: string,
  updates: { id: string; categoryId: string | null }[],
): Promise<void> {
  if (updates.length === 0) return;
  const db = getClientDb();
  const CHUNK = 400;
  for (let i = 0; i < updates.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const { id, categoryId } of updates.slice(i, i + CHUNK)) {
      batch.update(doc(db, transactionsCol(uid), id), { categoryId });
    }
    await batch.commit();
  }
}

export async function deleteTransaction(
  uid: string,
  id: string,
): Promise<void> {
  const db = getClientDb();
  await deleteDoc(doc(db, transactionsCol(uid), id));
}

export async function deleteTransactions(
  uid: string,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const db = getClientDb();
  const CHUNK = 400;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const id of ids.slice(i, i + CHUNK)) {
      batch.delete(doc(db, transactionsCol(uid), id));
    }
    await batch.commit();
  }
}

/** Re-create deleted transactions with their original document IDs. */
export async function restoreTransactions(
  uid: string,
  transactions: Transaction[],
): Promise<void> {
  if (transactions.length === 0) return;
  const db = getClientDb();
  const CHUNK = 400;
  for (let i = 0; i < transactions.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const t of transactions.slice(i, i + CHUNK)) {
      batch.set(doc(db, transactionsCol(uid), t.id), {
        date: Timestamp.fromDate(t.date),
        description: t.description,
        note: t.note ?? "",
        income: t.income,
        expense: t.expense,
        accountId: t.accountId,
        categoryId: t.categoryId,
        importId: t.importId,
        fingerprint: t.fingerprint,
        createdAt: Timestamp.fromDate(t.createdAt),
      });
    }
    await batch.commit();
  }
}

async function existingFingerprints(
  uid: string,
  accountId: string,
): Promise<Set<string>> {
  const db = getClientDb();
  const q = query(
    collection(db, transactionsCol(uid)),
    where("accountId", "==", accountId),
  );
  const snap = await getDocs(q);
  const transactions = snap.docs.map((d) => {
    const data = d.data();
    return {
      date: tsToDate(data.date),
      description: data.description as string,
      income: Number(data.income) || 0,
      expense: Number(data.expense) || 0,
      accountId: data.accountId as string,
      fingerprint: data.fingerprint as string | undefined,
    };
  });
  return existingTransactionFingerprints(transactions, accountId);
}

export async function createManualTransaction(
  uid: string,
  input: {
    date: Date;
    description: string;
    note?: string;
    income: number;
    expense: number;
    accountId: string;
    categoryId?: string | null;
  },
): Promise<string> {
  const db = getClientDb();
  const row = {
    date: input.date,
    description: input.description.trim(),
    income: input.income,
    expense: input.expense,
    note: input.note?.trim() ?? "",
  };
  const fp = fingerprintRow(row, input.accountId);
  const existing = await existingFingerprints(uid, input.accountId);
  if (existing.has(fp)) {
    throw new Error(
      "A matching transaction already exists for this account (same date, amount, and description).",
    );
  }
  const ref = await addDoc(collection(db, transactionsCol(uid)), {
    date: Timestamp.fromDate(input.date),
    description: row.description,
    note: row.note,
    income: input.income,
    expense: input.expense,
    accountId: input.accountId,
    categoryId: input.categoryId ?? null,
    importId: "manual",
    fingerprint: fp,
    createdAt: Timestamp.now(),
  });
  return ref.id;
}

export async function importTransactions(
  uid: string,
  input: {
    filename: string;
    accountId: string;
    mapping: ColumnMapping;
    rows: NormalizedRow[];
  },
): Promise<ImportRecord & { importedIds: string[] }> {
  const db = getClientDb();
  const existing = await existingFingerprints(uid, input.accountId);
  const importRef = doc(collection(db, importsCol(uid)));

  let importedCount = 0;
  let skippedCount = 0;
  const seen = new Set<string>();
  const importedIds: string[] = [];

  // Firestore batches max 500 ops; reserve 1 for import doc
  const CHUNK = 400;
  let batch = writeBatch(db);
  let ops = 0;

  const flush = async () => {
    if (ops === 0) return;
    await batch.commit();
    batch = writeBatch(db);
    ops = 0;
  };

  for (const row of input.rows) {
    const fp = fingerprintRow(row, input.accountId);
    if (existing.has(fp) || seen.has(fp)) {
      skippedCount += 1;
      continue;
    }
    seen.add(fp);
    const txRef = doc(collection(db, transactionsCol(uid)));
    batch.set(txRef, {
      date: Timestamp.fromDate(row.date),
      description: row.description,
      note: row.note?.trim() ?? "",
      income: row.income,
      expense: row.expense,
      accountId: input.accountId,
      categoryId: null,
      importId: importRef.id,
      fingerprint: fp,
      createdAt: Timestamp.now(),
    });
    importedIds.push(txRef.id);
    importedCount += 1;
    ops += 1;
    if (ops >= CHUNK) await flush();
  }

  batch.set(importRef, {
    filename: input.filename,
    accountId: input.accountId,
    mapping: input.mapping,
    rowCount: input.rows.length,
    importedCount,
    skippedCount,
    createdAt: Timestamp.now(),
  });
  ops += 1;
  // Remember mapping on the account so the next import can autofill columns.
  batch.update(doc(db, accountsCol(uid), input.accountId), {
    lastImportMapping: input.mapping,
  });
  ops += 1;
  await flush();

  return {
    id: importRef.id,
    filename: input.filename,
    accountId: input.accountId,
    mapping: input.mapping,
    rowCount: input.rows.length,
    importedCount,
    skippedCount,
    createdAt: new Date(),
    importedIds,
  };
}

/** Latest stored mapping for an account (from prior import docs). */
export async function getLatestImportMappingForAccount(
  uid: string,
  accountId: string,
): Promise<ColumnMapping | null> {
  const db = getClientDb();
  const snap = await getDocs(
    query(
      collection(db, importsCol(uid)),
      where("accountId", "==", accountId),
    ),
  );
  if (snap.empty) return null;
  const ranked = snap.docs
    .map((d) => {
      const data = d.data();
      return {
        mapping: isColumnMapping(data.mapping) ? data.mapping : null,
        createdAt: tsToDate(data.createdAt).getTime(),
      };
    })
    .filter((x): x is { mapping: ColumnMapping; createdAt: number } =>
      Boolean(x.mapping),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
  return ranked[0]?.mapping ?? null;
}

function parseAssetSnapshot(id: string, data: Record<string, unknown>): AssetSnapshot {
  const rawEntries = Array.isArray(data.entries) ? data.entries : [];
  const entries: AssetSnapshotEntry[] = rawEntries.map((raw) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const currency: AssetCurrency = e.currency === "USD" ? "USD" : "CAD";
    return {
      accountId: String(e.accountId ?? ""),
      name: String(e.name ?? ""),
      currency,
      isRrsp: Boolean(e.isRrsp),
      total: Number(e.total) || 0,
      liquid: Number(e.liquid) || 0,
    };
  });
  return {
    id,
    asOfDate: String(data.asOfDate ?? ""),
    usdCadRate: Number(data.usdCadRate) || 0,
    entries,
    createdAt: tsToDate(data.createdAt),
    updatedAt: tsToDate(data.updatedAt ?? data.createdAt),
  };
}

export function listenAssetAccounts(
  uid: string,
  cb: (accounts: AssetAccount[]) => void,
): Unsubscribe {
  const db = getClientDb();
  const q = query(collection(db, assetAccountsCol(uid)), orderBy("name"));
  return onSnapshot(q, (snap) => {
    const accounts: AssetAccount[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: data.name as string,
        currency: data.currency === "USD" ? "USD" : "CAD",
        isRrsp: Boolean(data.isRrsp),
        total: Number(data.total) || 0,
        liquid: Number(data.liquid) || 0,
        archived: Boolean(data.archived),
        createdAt: tsToDate(data.createdAt),
      };
    });
    cb(accounts);
  });
}

export function listenAssetSnapshots(
  uid: string,
  cb: (snapshots: AssetSnapshot[]) => void,
): Unsubscribe {
  const db = getClientDb();
  const q = query(
    collection(db, assetSnapshotsCol(uid)),
    orderBy("asOfDate", "desc"),
  );
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((d) => parseAssetSnapshot(d.id, d.data())));
  });
}

export async function createAssetAccount(
  uid: string,
  input: {
    name: string;
    currency: AssetCurrency;
    isRrsp?: boolean;
    total?: number;
    liquid?: number;
  },
): Promise<string> {
  const db = getClientDb();
  const ref = await addDoc(collection(db, assetAccountsCol(uid)), {
    name: input.name.trim(),
    currency: input.currency,
    isRrsp: Boolean(input.isRrsp),
    total: Number(input.total) || 0,
    liquid: Number(input.liquid) || 0,
    archived: false,
    createdAt: Timestamp.now(),
  });
  return ref.id;
}

export async function updateAssetAccount(
  uid: string,
  id: string,
  patch: Partial<
    Pick<
      AssetAccount,
      "name" | "currency" | "isRrsp" | "total" | "liquid" | "archived"
    >
  >,
): Promise<void> {
  const db = getClientDb();
  const cleaned: Record<string, unknown> = { ...patch };
  if (typeof patch.name === "string") cleaned.name = patch.name.trim();
  await updateDoc(doc(db, assetAccountsCol(uid), id), cleaned);
}

export async function deleteAssetAccount(
  uid: string,
  id: string,
): Promise<void> {
  const db = getClientDb();
  await deleteDoc(doc(db, assetAccountsCol(uid), id));
}

/**
 * Save a complete balance checkpoint for `asOfDate`.
 * Replaces any existing snapshot on that date so the day always reflects
 * the final state, not intermediate partial edits.
 */
export async function saveAssetSnapshot(
  uid: string,
  input: {
    asOfDate: string;
    usdCadRate: number;
    entries: AssetSnapshotEntry[];
  },
): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.asOfDate)) {
    throw new Error("Snapshot date must be YYYY-MM-DD");
  }
  if (!(input.usdCadRate > 0)) {
    throw new Error("A valid USD→CAD rate is required");
  }

  const db = getClientDb();
  const existing = await getDocs(
    query(
      collection(db, assetSnapshotsCol(uid)),
      where("asOfDate", "==", input.asOfDate),
    ),
  );

  const payload = {
    asOfDate: input.asOfDate,
    usdCadRate: input.usdCadRate,
    entries: input.entries.map((e) => ({
      accountId: e.accountId,
      name: e.name,
      currency: e.currency,
      isRrsp: e.isRrsp,
      total: Number(e.total) || 0,
      liquid: Number(e.liquid) || 0,
    })),
    updatedAt: Timestamp.now(),
  };

  if (!existing.empty) {
    const ref = existing.docs[0]!;
    await updateDoc(ref.ref, payload);
    return ref.id;
  }

  const ref = await addDoc(collection(db, assetSnapshotsCol(uid)), {
    ...payload,
    createdAt: Timestamp.now(),
  });
  return ref.id;
}

export async function deleteAssetSnapshot(
  uid: string,
  id: string,
): Promise<void> {
  const db = getClientDb();
  await deleteDoc(doc(db, assetSnapshotsCol(uid), id));
}
