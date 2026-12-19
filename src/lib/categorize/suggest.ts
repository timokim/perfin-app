import type { Transaction } from "@/lib/types";

const SUGGESTION_THRESHOLD = 0.9;

/** Normalize bank descriptions so minor suffix/ref changes still match. */
export function similarityKey(description: string): string {
  return description
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\*{2,}[\w]*/g, "")
    .replace(/\b\d+\b/g, "")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface CategorySuggestion {
  categoryId: string;
  /** Share of similar categorized transactions using this category (0–1). */
  confidence: number;
  matchCount: number;
}

type BucketStats = Map<string, number>;

/**
 * Build similarityKey → best category once, then look up in O(1) per row.
 * Prefer this over calling suggestCategoryForDescription in a loop.
 */
export function buildSuggestionIndex(
  history: Transaction[],
): Map<string, CategorySuggestion> {
  const buckets = new Map<string, BucketStats>();

  for (const t of history) {
    if (!t.categoryId) continue;
    const key = similarityKey(t.description);
    if (!key) continue;
    let counts = buckets.get(key);
    if (!counts) {
      counts = new Map();
      buckets.set(key, counts);
    }
    counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
  }

  const index = new Map<string, CategorySuggestion>();
  for (const [key, counts] of buckets) {
    let total = 0;
    let bestId: string | null = null;
    let bestCount = 0;
    for (const [id, count] of counts) {
      total += count;
      if (count > bestCount) {
        bestId = id;
        bestCount = count;
      }
    }
    if (!bestId || total === 0) continue;
    const confidence = bestCount / total;
    if (confidence < SUGGESTION_THRESHOLD) continue;
    index.set(key, {
      categoryId: bestId,
      confidence,
      matchCount: total,
    });
  }
  return index;
}

export function suggestionFromIndex(
  description: string,
  index: Map<string, CategorySuggestion>,
): CategorySuggestion | null {
  const key = similarityKey(description);
  if (!key) return null;
  return index.get(key) ?? null;
}

/**
 * From categorized history, pick a category when >= threshold share of similar
 * transactions use the same category.
 */
export function suggestCategoryForDescription(
  description: string,
  history: Transaction[],
  excludeId?: string,
): CategorySuggestion | null {
  const key = similarityKey(description);
  if (!key) return null;

  const counts: BucketStats = new Map();
  let total = 0;

  for (const t of history) {
    if (excludeId && t.id === excludeId) continue;
    if (!t.categoryId) continue;
    if (similarityKey(t.description) !== key) continue;
    counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
    total += 1;
  }

  if (total === 0) return null;

  let bestId: string | null = null;
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount) {
      bestId = id;
      bestCount = count;
    }
  }

  if (!bestId) return null;
  const confidence = bestCount / total;
  if (confidence < SUGGESTION_THRESHOLD) return null;

  return { categoryId: bestId, confidence, matchCount: total };
}
