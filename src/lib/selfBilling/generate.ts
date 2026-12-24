import "server-only";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { monthRange } from "@/lib/date";
import { missingInvoiceFields } from "@/lib/staffDetails";
import { getTeamLeaderMonths, getTeamLeaderScheme } from "@/lib/teamLeaderFeeDb";
import { buildLines, monthKey, monthKeyOf, monthLabel, periodLabel, type MonthKey } from "./lines";
import { londonDate } from "./workingDays";

/** Previous calendar month (UTC), the one the cron invoices on/after the 1st. */
export function previousMonth(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  return m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 };
}

/**
 * Catch-up run for everything up to and including `through` ("YYYY-MM-DD", not
 * in the future). The month's last day makes ordinary whole-month invoices.
 * Returns an error message if the date is no good.
 */
export async function generateCatchUp(through: string): Promise<GenerateSummary | string> {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(through);
  if (!match) return "Pick the last day to include";
  const [y, m, d] = match.slice(1).map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  if (day.getUTCMonth() !== m - 1) return "That isn't a real date";
  const today = londonDate(new Date());
  if (day.getTime() > Date.UTC(today.y, today.m - 1, today.d)) return "The last day can't be in the future";
  const isMonthEnd = new Date(day.getTime() + 86400000).getUTCMonth() !== m - 1;
  return generateDrafts(y, m, undefined, isMonthEnd ? null : day, true);
}

type Window = { start: Date; endExclusive: Date };

export type GenerateSummary = {
  year: number;
  month: number;
  created: { userId: string; name: string; invoiceId: string; netPence: number; warnings: string[] }[];
  skipped: { userId: string; name: string; reason: string }[];
  unmatchedCompletions: number;
};

/**
 * Creates DRAFT self-billed invoices for one month, for everyone with an
 * agreement that has anything to bill. Idempotent: anyone who already has a
 * live (non-void) invoice for the month is skipped, so the cron can run daily.
 *
 * `through` makes an EARLY (part-month) invoice — e.g. the pre-Christmas run —
 * covering only items dated up to and including that day (UTC midnight). The
 * performance bonus and team leader fee are worked out on the month so far.
 * An early invoice doesn't block the month's normal run, which then bills
 * what's left and tops the bonus / fee up to the full month's figure.
 *
 * `catchUp` makes one-off invoices for people whose first agreement starts
 * after this period (they signed too late to be in the run): everything not yet
 * billed that's dated before that agreement. These have no agreementId, which
 * is how the PDF, email, regenerate and upload cap recognise them.
 */
export async function generateDrafts(year: number, month: number, onlyUserId?: string, through?: Date | null, catchUp = false): Promise<GenerateSummary> {
  const { start: periodStart, end: monthEnd } = monthRange(year, month);
  if (through && (through < periodStart || through >= monthEnd)) throw new Error("An early invoice's last day must be inside its month");
  // Everything below is "before periodEnd": the month end, or the day after an early cutoff.
  const periodEnd = through ? new Date(through.getTime() + 86400000) : monthEnd;
  const lastDay = new Date(monthEnd.getTime() - 86400000);
  const settings = await getSettings();

  const agreements = await db.selfBillingAgreement.findMany({
    where: { userId: onlyUserId ? onlyUserId : { not: null }, ...(catchUp ? {} : { startDate: { lt: periodEnd } }) },
    orderBy: { startDate: "asc" },
  });
  const byUser = new Map<string, typeof agreements>();
  for (const a of agreements) byUser.set(a.userId!, [...(byUser.get(a.userId!) ?? []), a]);

  const unmatchedCompletions = await db.completedMatter.count({
    where: { userId: null, dismissedAt: null, completionDate: { gte: periodStart, lt: periodEnd } },
  });

  const summary: GenerateSummary = { year, month, created: [], skipped: [], unmatchedCompletions };

  for (const [userId, allAgreements] of byUser) {
    // One ended before it started never took effect, so it can't be caught up from.
    const userAgreements = catchUp ? allAgreements.filter((a) => a.endDate >= a.startDate) : allAgreements;
    if (catchUp && (userAgreements.length === 0 || userAgreements[0].startDate < periodEnd)) continue;
    const user = await db.user.findUnique({ where: { id: userId }, select: { name: true, email: true, staffDetails: true } });
    if (!user) continue;
    const name = user.name ?? user.email;

    // An early run skips anyone already invoiced for the month (early or not);
    // the normal run only skips a whole-month invoice, so it still bills what
    // an early invoice left out.
    const existing = await db.selfBilledInvoice.findFirst({
      where: { userId, kind: "INVOICE", periodYear: year, periodMonth: month, status: { not: "VOID" }, ...(through ? {} : { periodThrough: null }) },
      select: { id: true },
    });
    if (existing) {
      summary.skipped.push({ userId, name, reason: "Already has an invoice for this month" });
      continue;
    }

    if (catchUp) {
      // Uploads aren't linked to matters, so there's no safe way to tell what theirs already cover.
      if (await db.staffInvoice.count({ where: { userId } })) {
        summary.skipped.push({ userId, name, reason: "Has uploaded their own invoices, which may cover the same completions" });
        continue;
      }
      // HMRC: VAT can't be self-billed without an agreement in force.
      if (user.staffDetails?.vatRegistered) {
        summary.skipped.push({ userId, name, reason: "VAT-registered, so can't be self-billed before their agreement starts" });
        continue;
      }
    }

    // Items are self-billed only if dated inside one of their agreements —
    // or, for a catch-up, any time before the first one (it starts after periodEnd).
    const windows: Window[] = catchUp
      ? [{ start: new Date(0), endExclusive: periodEnd }]
      : userAgreements.map((a) => ({
          start: a.startDate,
          endExclusive: new Date(Math.min(a.endDate.getTime() + 86400000, periodEnd.getTime())),
        }));
    const inWindow = (d: Date) => windows.some((w) => d >= w.start && d < w.endExclusive);
    const covering = userAgreements.find((a) => a.startDate <= periodStart && a.endDate >= lastDay) ?? null;

    const [rawCompletions, rawBonuses] = await Promise.all([
      db.completedMatter.findMany({
        where: { userId, selfBilledLineId: null, completionDate: { lt: periodEnd } },
        select: { id: true, address: true, postcode: true, completionDate: true },
      }),
      db.bonusPayment.findMany({
        where: { userId, selfBilledLineId: null, awardedAt: { lt: periodEnd } },
        select: { id: true, amountPence: true, note: true, type: true, awardedAt: true },
      }),
    ]);
    const unbilledCompletions = rawCompletions.filter((c) => inWindow(c.completionDate));
    const unbilledBonuses = rawBonuses.filter((b) => inWindow(b.awardedAt));

    const months = new Set<MonthKey>(unbilledCompletions.map((c) => monthKeyOf(c.completionDate)));
    if (covering) months.add(monthKey(year, month));
    const monthList = [...months].map((k) => k.split("-").map(Number) as [number, number]);

    const [snapshots, counts, billedUplift] = await Promise.all([
      db.monthlySnapshot.findMany({ where: { userId, OR: monthList.map(([y, m]) => ({ year: y, month: m })) } }),
      Promise.all(
        monthList.map(async ([y, m]) => {
          const r = monthRange(y, m);
          const end = r.end < periodEnd ? r.end : periodEnd;
          return [monthKey(y, m), await db.completedMatter.count({ where: { userId, completionDate: { gte: r.start, lt: end } } })] as const;
        })
      ),
      db.selfBilledInvoiceLine.findMany({
        where: { type: "PERFORMANCE_BONUS", invoice: { userId, status: { not: "VOID" } } },
        select: { forYear: true, forMonth: true, amountPence: true },
      }),
    ]);

    // Team leader fee: every month of their scheme up to this period that falls
    // inside an agreement (agreements run whole months, so the 1st decides).
    const tlScheme = await getTeamLeaderScheme(userId);
    const teamLeaderMonths = tlScheme
      ? (await getTeamLeaderMonths(tlScheme, { year, month }, through ? periodEnd : undefined)).filter((m) => inWindow(new Date(Date.UTC(m.year, m.month - 1, 1))))
      : [];
    const teamLeaderBilledByMonth = new Map<MonthKey, number>();
    if (tlScheme) {
      const billedTl = await db.selfBilledInvoiceLine.findMany({
        where: { type: "TEAM_LEADER_FEE", invoice: { userId, status: { not: "VOID" } } },
        select: { forYear: true, forMonth: true, amountPence: true },
      });
      for (const l of billedTl) {
        if (l.forYear == null || l.forMonth == null) continue;
        const k = monthKey(l.forYear, l.forMonth);
        teamLeaderBilledByMonth.set(k, (teamLeaderBilledByMonth.get(k) ?? 0) + l.amountPence);
      }
    }

    const upliftBilledByMonth = new Map<MonthKey, number>();
    for (const l of billedUplift) {
      if (l.forYear == null || l.forMonth == null) continue;
      const k = monthKey(l.forYear, l.forMonth);
      upliftBilledByMonth.set(k, (upliftBilledByMonth.get(k) ?? 0) + l.amountPence);
    }

    const result = buildLines({
      periodYear: year,
      periodMonth: month,
      periodThrough: through ?? null,
      unbilledCompletions,
      unbilledBonuses,
      completionCountByMonth: new Map(counts),
      snapshotByMonth: new Map(snapshots.map((s) => [monthKey(s.year, s.month), s.fileCountAtStart])),
      upliftBilledByMonth,
      agreementCoversPeriod: covering !== null,
      settings,
      vatRegistered: Boolean(user.staffDetails?.vatRegistered),
      teamLeaderMonths,
      teamLeaderBilledByMonth,
    });

    if (result.lines.length === 0) {
      summary.skipped.push({ userId, name, reason: `Nothing to invoice for ${periodLabel(year, month, through)}` });
      continue;
    }

    const missing = missingInvoiceFields(user.staffDetails);
    if (missing.length) result.warnings.unshift(`Their invoice details are incomplete (${missing.join(", ")}) — it can't be issued until they're filled in.`);
    // Rollout safety: an invoice uploaded after self-billing started could cover the same work.
    const firstStart = userAgreements[0].startDate;
    const uploadsSince = await db.staffInvoice.count({ where: { userId, createdAt: { gte: firstStart } } });
    if (uploadsSince > 0) {
      result.warnings.push(`They've uploaded ${uploadsSince} invoice${uploadsSince === 1 ? "" : "s"} of their own since self-billing started — check none of it covers ${monthLabel(year, month)} before issuing.`);
    }
    if (unmatchedCompletions > 0) {
      result.warnings.push(`${unmatchedCompletions} completion${unmatchedCompletions === 1 ? "" : "s"} in ${monthLabel(year, month)} couldn't be matched to anyone — check fee earner names on the Staff page before issuing.`);
    }

    const invoice = await db.$transaction(async (tx) => {
      const inv = await tx.selfBilledInvoice.create({
        data: {
          userId,
          agreementId: catchUp ? null : (covering ?? userAgreements[userAgreements.length - 1]).id,
          periodYear: year,
          periodMonth: month,
          periodThrough: through ?? null,
          netPence: result.netPence,
          vatPence: result.vatPence,
          grossPence: result.grossPence,
          vatRatePercent: result.vatRatePercent,
          warnings: result.warnings,
        },
      });
      for (const [i, l] of result.lines.entries()) {
        const line = await tx.selfBilledInvoiceLine.create({
          data: {
            invoiceId: inv.id,
            type: l.type,
            description: l.description,
            amountPence: l.amountPence,
            matterAddress: l.matterAddress,
            completionDate: l.completionDate,
            forYear: l.forYear,
            forMonth: l.forMonth,
            sortOrder: i,
          },
        });
        // updateMany + selfBilledLineId: null guards against a concurrent run billing the same item twice.
        if (l.completionId) {
          const r = await tx.completedMatter.updateMany({ where: { id: l.completionId, selfBilledLineId: null }, data: { selfBilledLineId: line.id } });
          if (r.count !== 1) throw new Error("Completion already billed — generation raced another run");
        }
        if (l.bonusId) {
          const r = await tx.bonusPayment.updateMany({ where: { id: l.bonusId, selfBilledLineId: null }, data: { selfBilledLineId: line.id } });
          if (r.count !== 1) throw new Error("Bonus already billed — generation raced another run");
        }
      }
      return inv;
    });

    summary.created.push({ userId, name, invoiceId: invoice.id, netPence: result.netPence, warnings: result.warnings });
  }

  return summary;
}
