import { NextRequest, NextResponse } from "next/server";
import { buildBillsCsv, parseIsoDay } from "@/lib/xero/bills";
import { loadXeroExport, markExported } from "@/lib/xero/export";

// Admin-only (proxy.ts guards /api/admin/*).

/** GET ?from=YYYY-MM-DD: what an export from that date would contain. */
export async function GET(request: NextRequest) {
  const from = parseIsoDay(request.nextUrl.searchParams.get("from"));
  if (!from) return NextResponse.json({ error: "Pick a valid start date" }, { status: 400 });
  return NextResponse.json(await loadXeroExport(from), { headers: { "Cache-Control": "no-store" } });
}

/** { from, includeExported }: returns the CSV and marks what's in it as exported. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { from?: string; includeExported?: boolean };
  const from = parseIsoDay(body.from);
  if (!from) return NextResponse.json({ error: "Pick a valid start date" }, { status: 400 });

  const { bills } = await loadXeroExport(from);
  const chosen = body.includeExported === true ? bills : bills.filter((b) => !b.exportedAt);
  if (chosen.length === 0) return NextResponse.json({ error: "There's nothing new to export" }, { status: 400 });

  const csv = buildBillsCsv(chosen.map((b) => b.bill));
  await markExported(chosen, new Date());
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store" } });
}
