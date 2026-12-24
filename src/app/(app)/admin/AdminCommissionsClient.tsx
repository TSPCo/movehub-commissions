"use client";

import { Fragment, useEffect, useState } from "react";
import { RefreshCw, CalendarClock, AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import Link from "next/link";
import { formatPence } from "@/lib/money";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type Matter = { id: string; address: string; postcode: string | null; completionDate: string };
type UnmatchedMatter = Matter & { handlerName: string | null };

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function addressLabel(m: Matter) {
  return [m.address, m.postcode].filter(Boolean).join(", ");
}

type Row = {
  userId: string;
  name: string;
  email: string;
  fileCountAtStart: number | null;
  completions: number;
  matters: Matter[];
  calc: { basePence: number; bonusThreshold: number | null; bonusHit: boolean; bonusPence: number; totalPence: number };
  teamLeader: { from: string; count: number; feePence: number } | null;
  totalPence: number;
};

function currentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function AdminCommissionsClient() {
  const [monthValue, setMonthValue] = useState(currentMonthValue());
  const [currentYear] = useState(() => new Date().getFullYear());
  const [rows, setRows] = useState<Row[]>([]);
  const [totalEarnedPence, setTotalEarnedPence] = useState(0);
  const [totalOutstandingPence, setTotalOutstandingPence] = useState(0);
  const [unmatchedCount, setUnmatchedCount] = useState(0);
  const [unmatched, setUnmatched] = useState<UnmatchedMatter[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [actionResult, setActionResult] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [lastDismissed, setLastDismissed] = useState<UnmatchedMatter | null>(null);

  const [year, month] = monthValue.split("-").map(Number);

  function load() {
    setLoading(true);
    fetch(`/api/admin/commissions?year=${year}&month=${month}`)
      .then((res) => res.json())
      .then((data) => {
        setRows(data.rows ?? []);
        setTotalEarnedPence(data.totalEarnedPence ?? 0);
        setTotalOutstandingPence(data.totalOutstandingPence ?? 0);
        setUnmatchedCount(data.unmatchedCount ?? 0);
        setUnmatched(data.unmatched ?? []);
        setLoading(false);
      });
  }

  useEffect(load, [year, month]);

  function toggleExpanded(userId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  async function setDismissed(m: UnmatchedMatter, dismissed: boolean) {
    setDismissing(true);
    setActionResult(null);
    const res = await fetch(`/api/admin/completions/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dismissed }),
    }).catch(() => null);
    setDismissing(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      setActionResult(`Couldn't update ${addressLabel(m)}: ${data?.error ?? "please try again."}`);
      return;
    }
    setLastDismissed(dismissed ? m : null);
    load();
  }

  async function handleSync() {
    setSyncing(true);
    setActionResult(null);
    const res = await fetch("/api/admin/sync-completions", { method: "POST" });
    const data = await res.json();
    setSyncing(false);
    if (!res.ok) {
      setActionResult(`Sync failed: ${data.error}`);
      return;
    }
    setActionResult(
      `Sync complete: ${data.found} newly completed matter${data.found === 1 ? "" : "s"} found (${data.checked} checked).${data.stoppedEarly ? " Stopped after 30 minutes of waiting out InTouch's rate limit — anything already found above was still saved. Run the sync again later to pick up where it left off." : ""}`
    );
    load();
  }

  async function handleSnapshot(force: boolean) {
    setSnapshotting(true);
    setActionResult(null);
    const res = await fetch("/api/admin/take-snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force }),
    });
    const data = await res.json();
    setSnapshotting(false);
    if (!res.ok) {
      setActionResult(`Snapshot failed: ${data.error}`);
      return;
    }
    setActionResult(
      `Snapshot for ${MONTH_NAMES[data.month - 1]} ${data.year}: ${data.created} recorded, ${data.alreadyExisted} already had one.`
    );
    load();
  }

  return (
    <div>
      <div className="card mb-6 flex flex-wrap items-center gap-3 p-4">
        <label className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>Period</label>
        <select
          value={month}
          onChange={(e) => setMonthValue(`${year}-${String(Number(e.target.value)).padStart(2, "0")}`)}
          className="px-3 py-2 text-sm"
        >
          {MONTH_NAMES.map((name, i) => (
            <option key={name} value={i + 1}>{name}</option>
          ))}
        </select>
        <select
          value={year}
          onChange={(e) => setMonthValue(`${e.target.value}-${String(month).padStart(2, "0")}`)}
          className="px-3 py-2 text-sm"
        >
          {Array.from({ length: 3 }, (_, i) => currentYear - 1 + i).map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <div className="ml-auto flex gap-2">
          <button onClick={() => handleSnapshot(false)} disabled={snapshotting} className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm">
            <CalendarClock className="h-4 w-4" />
            {snapshotting ? "Working…" : "Take this month's snapshot"}
          </button>
          <button onClick={handleSync} disabled={syncing} className="btn-primary flex items-center gap-1.5 px-3 py-2 text-sm">
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing… can take a while" : "Sync completions from InTouch"}
          </button>
        </div>
      </div>

      {actionResult && (
        <div className="card mb-6 p-4 text-sm" style={{ color: "var(--text-secondary)" }}>{actionResult}</div>
      )}

      {lastDismissed && (
        <div className="card mb-6 flex items-center justify-between gap-4 p-4 text-sm" style={{ color: "var(--text-secondary)" }}>
          <span>{`Dismissed ${addressLabel(lastDismissed)}. It won't be flagged again.`}</span>
          <button onClick={() => setDismissed(lastDismissed, false)} disabled={dismissing} className="underline">Undo</button>
        </div>
      )}

      {!loading && unmatchedCount > 0 && (
        <div
          className="card mb-6 flex items-center gap-2 p-4 text-sm"
          style={{ borderColor: "var(--warning)", color: "var(--warning)" }}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {`${unmatchedCount} completion${unmatchedCount === 1 ? "" : "s"} this month couldn't be attributed to anyone — check the InTouch fee earner names on the Staff page, or dismiss any that don't belong to anyone here.`}
        </div>
      )}

      {!loading && unmatched.length > 0 && (
        <div className="card mb-6 overflow-hidden">
          <div className="px-4 py-3 text-sm font-semibold" style={{ borderBottom: "1px solid var(--border)" }}>
            Unattributed completions
          </div>
          <ul className="text-sm">
            {unmatched.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-4 px-4 py-2" style={{ borderBottom: "1px solid var(--border)" }}>
                <span>{addressLabel(m)}</span>
                <span className="flex items-center gap-4" style={{ color: "var(--text-secondary)" }}>
                  <span>{m.handlerName ?? "No fee earner"} · {formatDate(m.completionDate)}</span>
                  <button onClick={() => setDismissed(m, true)} disabled={dismissing} className="btn-secondary px-3 py-1 text-xs">Dismiss</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card mb-6 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
          <h2 className="text-sm font-semibold">Commission by team member</h2>
          {!loading && (
            <div className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-sm">
              <span style={{ color: "var(--cyan)" }}>{`${formatPence(totalEarnedPence)} earned in ${MONTH_NAMES[month - 1]}`}</span>
              <Link href="/admin/payments" className="underline" style={{ color: "var(--text-secondary)" }}>
                {`${formatPence(totalOutstandingPence)} outstanding across all months`}
              </Link>
            </div>
          )}
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: "1px solid var(--border)" }}>
              <th className="px-4 py-3 text-left font-medium" style={{ color: "var(--text-secondary)" }}>Name</th>
              <th className="px-4 py-3 text-left font-medium" style={{ color: "var(--text-secondary)" }}>Files at start</th>
              <th className="px-4 py-3 text-left font-medium" style={{ color: "var(--text-secondary)" }}>Completed</th>
              <th className="px-4 py-3 text-left font-medium" style={{ color: "var(--text-secondary)" }}>Bonus threshold</th>
              <th className="px-4 py-3 text-left font-medium" style={{ color: "var(--text-secondary)" }}>Bonus hit</th>
              <th className="px-4 py-3 text-left font-medium" style={{ color: "var(--text-secondary)" }}>Total earned</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center" style={{ color: "var(--text-muted)" }}>Loading…</td>
              </tr>
            )}
            {!loading &&
              rows.map((r) => {
                const isOpen = expanded.has(r.userId);
                const Chevron = isOpen ? ChevronDown : ChevronRight;
                return (
                  <Fragment key={r.userId}>
                    <tr
                      className="table-row-hover cursor-pointer"
                      style={{ borderBottom: "1px solid var(--border)" }}
                      onClick={() => toggleExpanded(r.userId)}
                    >
                      <td className="px-4 py-3 font-medium">
                        <span className="flex items-center gap-1.5">
                          <Chevron className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
                          {r.name}
                        </span>
                      </td>
                      <td className="px-4 py-3" style={{ color: "var(--text-secondary)" }}>{r.fileCountAtStart ?? "—"}</td>
                      <td className="px-4 py-3" style={{ color: "var(--text-secondary)" }}>{r.completions}</td>
                      <td className="px-4 py-3" style={{ color: "var(--text-secondary)" }}>{r.calc.bonusThreshold ?? "—"}</td>
                      <td className="px-4 py-3">
                        {r.calc.bonusThreshold == null ? (
                          <span style={{ color: "var(--text-muted)" }}>—</span>
                        ) : r.calc.bonusHit ? (
                          <span className="badge" style={{ background: "rgba(34,197,94,0.15)", color: "var(--success)" }}>Yes</span>
                        ) : (
                          <span className="badge" style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-secondary)" }}>No</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold" style={{ color: "var(--cyan)" }}>
                        {formatPence(r.totalPence)}
                        {r.teamLeader && (
                          <span className="block text-xs font-normal" style={{ color: "var(--text-secondary)" }}>
                            incl. {formatPence(r.teamLeader.feePence)} team leader fee
                          </span>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr style={{ borderBottom: "1px solid var(--border)" }}>
                        <td colSpan={6} className="px-4 py-3">
                          {r.teamLeader && (
                            <p className="mb-2" style={{ color: "var(--text-secondary)" }}>
                              Team leader fee: {r.teamLeader.count} Move Hub completion{r.teamLeader.count === 1 ? "" : "s"}
                              {new Date(r.teamLeader.from).getUTCDate() !== 1 ? ` from ${formatDate(r.teamLeader.from)}` : " this month"} ={" "}
                              {formatPence(r.teamLeader.feePence)}, on top of {formatPence(r.calc.totalPence)} commission on their own files.
                            </p>
                          )}
                          {r.matters.length === 0 ? (
                            <span style={{ color: "var(--text-muted)" }}>No completions this month.</span>
                          ) : (
                            <ul className="space-y-1">
                              {r.matters.map((m) => (
                                <li key={m.id} className="flex justify-between gap-4">
                                  <span>{addressLabel(m)}</span>
                                  <span style={{ color: "var(--text-secondary)" }}>{formatDate(m.completionDate)}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center" style={{ color: "var(--text-muted)" }}>
                  No staff with an InTouch fee earner name set yet — add one on the Staff page.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
