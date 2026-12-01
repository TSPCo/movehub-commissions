import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { bandsError } from "@/lib/teamLeaderFee";

/**
 * Admin-only (proxy.ts guards /api/admin/*). Team leader fee schemes: one per
 * person. There's deliberately no delete — fees already earned would vanish
 * from "earned to date" — so a scheme is stopped by giving it an end date.
 */

const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const toDay = (s: string) => new Date(`${s}T00:00:00Z`);

export async function GET() {
  const schemes = await db.teamLeaderFeeScheme.findMany({
    orderBy: { startDate: "asc" },
    include: { user: { select: { name: true, email: true } } },
  });
  return NextResponse.json({ schemes });
}

/** Create or replace someone's scheme: { userId, startDate: "yyyy-mm-dd", endDate: "yyyy-mm-dd" | null, bands }. */
export async function PUT(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as {
    userId?: string;
    startDate?: string;
    endDate?: string | null;
    bands?: unknown;
  } | null;
  if (!body?.userId) return NextResponse.json({ error: "Choose a person" }, { status: 400 });
  if (!body.startDate || !isoDay.test(body.startDate)) return NextResponse.json({ error: "Enter a start date" }, { status: 400 });
  if (body.endDate != null && body.endDate !== "" && !isoDay.test(body.endDate)) {
    return NextResponse.json({ error: "End date isn't a valid date" }, { status: 400 });
  }
  const err = bandsError(body.bands);
  if (err) return NextResponse.json({ error: err }, { status: 400 });

  const user = await db.user.findUnique({ where: { id: body.userId }, select: { id: true } });
  if (!user) return NextResponse.json({ error: "Person not found" }, { status: 404 });

  const startDate = toDay(body.startDate);
  const endDate = body.endDate ? toDay(body.endDate) : null;
  const data = { startDate, endDate, bands: body.bands as object, updatedById: session.sub };
  const scheme = await db.teamLeaderFeeScheme.upsert({
    where: { userId: body.userId },
    create: { userId: body.userId, ...data },
    update: data,
  });
  return NextResponse.json({ scheme });
}
