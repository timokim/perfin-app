import type { AssetCurrency, AssetSnapshotEntry } from "@/lib/types";

export interface AssetSummary {
  allTotalCad: number;
  allLiquidCad: number;
  minusRrspTotalCad: number;
  minusRrspLiquidCad: number;
  cadTotal: number;
  cadLiquid: number;
  usdTotal: number;
  usdLiquid: number;
  usdCadRate: number;
}

function toCad(amount: number, currency: AssetCurrency, rate: number): number {
  return currency === "USD" ? amount * rate : amount;
}

export function computeAssetSummary(
  entries: Array<{
    currency: AssetCurrency;
    isRrsp: boolean;
    total: number;
    liquid: number;
  }>,
  usdCadRate: number,
): AssetSummary {
  let allTotalCad = 0;
  let allLiquidCad = 0;
  let minusRrspTotalCad = 0;
  let minusRrspLiquidCad = 0;
  let cadTotal = 0;
  let cadLiquid = 0;
  let usdTotal = 0;
  let usdLiquid = 0;

  for (const e of entries) {
    const total = Number(e.total) || 0;
    const liquid = Number(e.liquid) || 0;
    const totalCad = toCad(total, e.currency, usdCadRate);
    const liquidCad = toCad(liquid, e.currency, usdCadRate);

    allTotalCad += totalCad;
    allLiquidCad += liquidCad;
    if (!e.isRrsp) {
      minusRrspTotalCad += totalCad;
      minusRrspLiquidCad += liquidCad;
    }
    if (e.currency === "CAD") {
      cadTotal += total;
      cadLiquid += liquid;
    } else {
      usdTotal += total;
      usdLiquid += liquid;
    }
  }

  return {
    allTotalCad,
    allLiquidCad,
    minusRrspTotalCad,
    minusRrspLiquidCad,
    cadTotal,
    cadLiquid,
    usdTotal,
    usdLiquid,
    usdCadRate,
  };
}

export function sortAssetEntries<T extends AssetSnapshotEntry | { name: string; currency: AssetCurrency; isRrsp: boolean }>(
  entries: T[],
): T[] {
  return [...entries].sort((a, b) => {
    const byCur = a.currency.localeCompare(b.currency);
    if (byCur !== 0) return byCur;
    const byRrsp = Number(a.isRrsp) - Number(b.isRrsp);
    if (byRrsp !== 0) return byRrsp;
    return a.name.localeCompare(b.name);
  });
}
