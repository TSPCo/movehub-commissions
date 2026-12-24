import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { monthRange } from "@/lib/date";
import { calculateCommission } from "@/lib/commission";
import { getBalance } from "@/lib/payments";
import { schemeWindowInMonth, tieredFee, parseBands } from "@/lib/teamLeaderFee";

export async function GET(request: NextRequest) {
  const year = Number(request.nextUrl.searchParams.get("year"));
  const month = Number(request.nextUrl.searchParams.get("month"));
  if (!year || !month) {
    return NextResponse.json({ error: "year and month query params are required" }, { status: 400 });
  }

  const { start, end } = monthRange(year, month);

  const [users, snapshots, monthCompletions, settings, tlSchemes] = await Promise.all([
    db.user.findMany({
      where: { status: { not: "DISABLED" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true, intouchFeeEarnerName: true },
    }),
    db.monthlySnapshot.findMany({ where: { year, month } }),
    db.completedMatter.findMany({
      where: { completionDate: { gte: start, lt: end } },
      orderBy: { completionDate: "asc" },
      select: { id: true, userId: true, address: true, postcode: true, handlerName: true, completionDate: true, dismissedAt: true },
    }),
    getSettings(),
    db.teamLeaderFeeScheme.findMany(),
  ]);

  // Team leader fee: every Move Hub completion in the scheme's part of the month counts.
  const teamLeaderByUser = new Map<string, { from: string; count: number; feePence: number }>();
  for (const s of tlSchemes) {
    const w = schemeWindowInMonth(s, year, month);
    if (!w) continue;
    const count = monthCompletions.filter((m) => m.completionDate >= w.start && m.completionDate < w.endExclusive).length;
    teamLeaderByUser.set(s.userId, { from: w.start.toISOString(), count, feePence: tieredFee(count, parseBands(s.bands)).totalPence });
  }

  type MatterRow = { id: string; address: string; postcode: string | null; completionDate: string };
  const mattersByUser = new Map<string, MatterRow[]>();
  const unmatched: (MatterRow & { handlerName: string | null })[] = [];
  for (const m of monthCompletions) {
    const row = { id: m.id, address: m.address, postcode: m.postcode, completionDate: m.completionDate.toISOString() };
    if (!m.userId) {
      if (!m.dismissedAt) unmatched.push({ ...row, handlerName: m.handlerName });
      continue;
    }
    const list = mattersByUser.get(m.userId) ?? [];
    list.push(row);
    mattersByUser.set(m.userId, list);
  }

  const snapshotByUser = new Map(snapshots.map((s) => [s.userId, s.fileCountAtStart]));

  const rows = users
    .filter((u) => u.intouchFeeEarnerName || teamLeaderByUser.has(u.id)) // only people actually tracked for commission
    .map((u) => {
      const fileCountAtStart = snapshotByUser.get(u.id) ?? null;
      const matters = mattersByUser.get(u.id) ?? [];
      const completions = matters.length;
      const calc = calculateCommission({
        fileCountAtStart,
        completions,
        commissionPerMatterPence: settings.commissionPerMatterPence,
        bonusUpliftPercent: settings.bonusUpliftPercent,
        bonusThresholdNumerator: settings.bonusThresholdNumerator,
        bonusThresholdDenominator: settings.bonusThresholdDenominator,
      });
      const teamLeader = teamLeaderByUser.get(u.id) ?? null;
      const totalPence = calc.totalPence + (teamLeader?.feePence ?? 0);
      return { userId: u.id, name: u.name ?? u.email, email: u.email, fileCountAtStart, completions, matters, calc, teamLeader, totalPence };
    });

  // Earned in the selected month, whether or not it's been paid.
  const totalEarnedPence = rows.reduce((sum, r) => sum + r.totalPence, 0);

  // Still to pay across all months, for the same people the Payments page lists.
  // Not per month: uploaded invoices aren't tied to one.
  const balances = await Promise.all(users.filter((u) => u.intouchFeeEarnerName).map((u) => getBalance(u.id)));
  const totalOutstandingPence = balances.reduce((sum, b) => sum + b.outstandingPence, 0);

  return NextResponse.json({ rows, totalEarnedPence, totalOutstandingPence, unmatchedCount: unmatched.length, unmatched });
}
