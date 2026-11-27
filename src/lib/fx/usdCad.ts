/** Frankfurter moved off api.frankfurter.app (301 without CORS). */
const FRANKFURTER_URL = "https://api.frankfurter.dev/v2/rate/usd/cad";

/**
 * Server-side fetch of USD→CAD. Prefer calling this from a Route Handler;
 * the browser should use `/api/fx/usd-cad` to avoid third-party CORS.
 */
export async function fetchUsdCadRateUpstream(): Promise<number> {
  const res = await fetch(FRANKFURTER_URL, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`FX request failed (${res.status})`);
  }
  const data = (await res.json()) as { rate?: number };
  const rate = data.rate;
  if (typeof rate !== "number" || !(rate > 0)) {
    throw new Error("FX response missing CAD rate");
  }
  return rate;
}

/** Browser-safe: hits our same-origin API route. */
export async function fetchUsdCadRate(): Promise<number> {
  const res = await fetch("/api/fx/usd-cad", { cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? `FX request failed (${res.status})`);
  }
  const data = (await res.json()) as { rate?: number };
  if (typeof data.rate !== "number" || !(data.rate > 0)) {
    throw new Error("FX response missing CAD rate");
  }
  return data.rate;
}
