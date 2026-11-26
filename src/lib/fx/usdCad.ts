/** Free ECB-backed FX (no API key). */
const FRANKFURTER_URL =
  "https://api.frankfurter.app/latest?from=USD&to=CAD";

export async function fetchUsdCadRate(): Promise<number> {
  const res = await fetch(FRANKFURTER_URL, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`FX request failed (${res.status})`);
  }
  const data = (await res.json()) as { rates?: { CAD?: number } };
  const rate = data.rates?.CAD;
  if (typeof rate !== "number" || !(rate > 0)) {
    throw new Error("FX response missing CAD rate");
  }
  return rate;
}
