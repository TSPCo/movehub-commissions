import { db } from "@/lib/db";
import { fetchMoveHubMatters, fetchNewlyCompletedMatters, type CompletionSyncSummary } from "@/lib/intouch";
import { makeFeeEarnerResolver } from "@/lib/feeEarnerMatch";
import { getSettings } from "@/lib/settings";

/**
 * Checks InTouch for newly-completed Move Hub matters and records each one,
 * attributing it to a User by the matter's fee-earner email (against the
 * User's login email) first, then by fee-earner name against
 * User.intouchFeeEarnerName (case-insensitive, trimmed) — see feeEarnerMatch.ts.
 * No match still gets recorded (userId: null, handlerName kept) rather than
 * silently vanishing — fix the mismatch by correcting the fee earner name on
 * the Staff page, since each is a fixed one-to-one link to that person's email.
 *
 * Each run also re-tries completions already recorded without anyone, using
 * the same matter list, so one that now matches (e.g. by email) is picked up
 * automatically. Anything not yet self-billed rolls onto the next invoice.
 */
export async function runCompletionSync(): Promise<CompletionSyncSummary & { reattributed: number }> {
  const [existing, users, settings] = await Promise.all([
    db.completedMatter.findMany({ select: { id: true, intouchGuid: true, userId: true } }),
    db.user.findMany({ where: { intouchFeeEarnerName: { not: null } }, select: { id: true, email: true, intouchFeeEarnerName: true } }),
    getSettings(),
  ]);

  const resolveUser = makeFeeEarnerResolver(users);
  const matters = await fetchMoveHubMatters();

  let reattributed = 0;
  const matterByGuid = new Map(matters.map((m) => [m.guid, m]));
  for (const c of existing) {
    if (c.userId) continue;
    const m = matterByGuid.get(c.intouchGuid);
    if (!m) continue;
    const userId = resolveUser(m.feeEarnerFullName, m.feeEarnerEmail);
    if (!userId) continue;
    await db.completedMatter.update({ where: { id: c.id }, data: { userId } });
    reattributed++;
  }

  const alreadyImported = new Set(existing.map((c) => c.intouchGuid));

  const summary = await fetchNewlyCompletedMatters(
    alreadyImported,
    settings.intouchSyncSinceDate,
    async (matter) => {
      await db.completedMatter.create({
        data: {
          userId: resolveUser(matter.handlerName, matter.handlerEmail),
          intouchGuid: matter.guid,
          address: matter.address,
          postcode: matter.postcode,
          handlerName: matter.handlerName,
          completionDate: matter.completionDate,
        },
      });
    },
    matters
  );

  return { ...summary, reattributed };
}
