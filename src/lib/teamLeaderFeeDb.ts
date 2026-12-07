import { db } from "@/lib/db";
import { monthKey, type MonthKey } from "@/lib/selfBilling/lines";
import { parseBands, schemeMonths, schemeWindowInMonth, tieredFee, type Band, type BandPortion } from "@/lib/teamLeaderFee";

export type TeamLeaderScheme = { userId: string; startDate: Date; endDate: Date | null; bands: Band[] };

export type TeamLeaderMonth = {
  year: number;
  month: number;
  /** First day counted this month (the scheme start in its first month, else the 1st). */
  from: Date;
  /** Day after the last day counted. */
  endExclusive: Date;
  count: number;
  feePence: number;
  portions: BandPortion[];
};

export async function getTeamLeaderScheme(userId: string): Promise<TeamLeaderScheme | null> {
  const row = await db.teamLeaderFeeScheme.findUnique({ where: { userId } });
  return row ? { userId: row.userId, startDate: row.startDate, endDate: row.endDate, bands: parseBands(row.bands) } : null;
}

/**
 * Fee per month from the scheme's start through `until` (default: the current
 * month). Counts every Move Hub completion in the window — attributed or not,
 * the team leader's own included — since one team leader covers the whole team.
 */
export async function getTeamLeaderMonths(
  scheme: TeamLeaderScheme,
  until: { year: number; month: number } = { year: new Date().getUTCFullYear(), month: new Date().getUTCMonth() + 1 },
  /** Ignore completions on/after this (an early part-month invoice's cutoff). */
  before?: Date
): Promise<TeamLeaderMonth[]> {
  const cap = (d: Date) => (before && before < d ? before : d);
  const months = schemeMonths(scheme, until.year, until.month).filter((m) => {
    const w = schemeWindowInMonth(scheme, m.year, m.month)!;
    return !before || w.start < before;
  });
  if (months.length === 0) return [];
  const last = schemeWindowInMonth(scheme, months[months.length - 1].year, months[months.length - 1].month)!;
  const completions = await db.completedMatter.findMany({
    where: { completionDate: { gte: scheme.startDate, lt: cap(last.endExclusive) } },
    select: { completionDate: true },
  });
  const countByMonth = new Map<MonthKey, number>();
  for (const c of completions) {
    const k = monthKey(c.completionDate.getUTCFullYear(), c.completionDate.getUTCMonth() + 1);
    countByMonth.set(k, (countByMonth.get(k) ?? 0) + 1);
  }
  return months.map(({ year, month }) => {
    const w = schemeWindowInMonth(scheme, year, month)!;
    const count = countByMonth.get(monthKey(year, month)) ?? 0;
    const fee = tieredFee(count, scheme.bands);
    return { year, month, from: w.start, endExclusive: cap(w.endExclusive), count, feePence: fee.totalPence, portions: fee.portions };
  });
}

/** One month's fee, or null if the scheme doesn't cover any of it. */
export async function getTeamLeaderMonth(scheme: TeamLeaderScheme, year: number, month: number): Promise<TeamLeaderMonth | null> {
  const w = schemeWindowInMonth(scheme, year, month);
  if (!w) return null;
  const count = await db.completedMatter.count({ where: { completionDate: { gte: w.start, lt: w.endExclusive } } });
  const fee = tieredFee(count, scheme.bands);
  return { year, month, from: w.start, endExclusive: w.endExclusive, count, feePence: fee.totalPence, portions: fee.portions };
}

/** Lifetime team leader fee earned to date (0 if they aren't a team leader). */
export async function getTeamLeaderPence(userId: string): Promise<number> {
  const scheme = await getTeamLeaderScheme(userId);
  if (!scheme) return 0;
  return (await getTeamLeaderMonths(scheme)).reduce((s, m) => s + m.feePence, 0);
}
