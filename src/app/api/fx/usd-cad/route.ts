import { NextResponse } from "next/server";
import { fetchUsdCadRateUpstream } from "@/lib/fx/usdCad";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rate = await fetchUsdCadRateUpstream();
    return NextResponse.json({ rate, base: "USD", quote: "CAD" });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch USD→CAD rate";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
