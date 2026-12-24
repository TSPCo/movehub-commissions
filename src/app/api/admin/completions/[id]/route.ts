import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * Dismiss (or restore) a completion that belongs to nobody on commission, so
 * it stops being flagged. The row is kept: deleting it would let the next
 * InTouch sync bring it back, and it still counts towards the team leader fee.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.dismissed !== "boolean") {
    return NextResponse.json({ error: "dismissed must be true or false" }, { status: 400 });
  }
  // userId: null in the update itself, so one attributed meanwhile can't be dismissed.
  const { count } = await db.completedMatter.updateMany({
    where: { id, userId: null },
    data: { dismissedAt: body.dismissed ? new Date() : null },
  });
  if (count === 0) {
    return NextResponse.json({ error: "Not found, or it's now attributed to someone. Refresh the page." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
