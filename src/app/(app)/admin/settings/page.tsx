import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { PageHeader } from "@/components/PageHeader";
import { SettingsForm } from "./SettingsForm";
import { TeamLeaderFeesPanel } from "./TeamLeaderFeesPanel";
import { db } from "@/lib/db";
import { parseBands } from "@/lib/teamLeaderFee";

export default async function AdminSettingsPage() {
  await requireAdmin();
  const [settings, schemes, people] = await Promise.all([
    getSettings(),
    db.teamLeaderFeeScheme.findMany({ orderBy: { startDate: "asc" }, include: { user: { select: { name: true, email: true } } } }),
    db.user.findMany({ where: { status: { not: "DISABLED" } }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true } }),
  ]);

  return (
    <div>
      <PageHeader title="Settings" description="The commission scheme applied to every team member." />
      <div className="card max-w-2xl p-6">
        <SettingsForm
          settings={{
            commissionPerMatterPence: settings.commissionPerMatterPence,
            bonusUpliftPercent: settings.bonusUpliftPercent,
            bonusThresholdNumerator: settings.bonusThresholdNumerator,
            bonusThresholdDenominator: settings.bonusThresholdDenominator,
            intouchSyncSinceDate: settings.intouchSyncSinceDate ? settings.intouchSyncSinceDate.toISOString() : null,
          }}
        />
      </div>

      <h2 className="mb-3 mt-8 text-sm font-semibold">Team leader fees</h2>
      <div className="card max-w-2xl p-6">
        <TeamLeaderFeesPanel
          schemes={schemes.map((s) => ({
            userId: s.userId,
            name: s.user.name ?? s.user.email,
            startDate: s.startDate.toISOString(),
            endDate: s.endDate ? s.endDate.toISOString() : null,
            bands: parseBands(s.bands),
          }))}
          people={people.map((p) => ({ id: p.id, name: p.name ?? p.email }))}
        />
      </div>
    </div>
  );
}
