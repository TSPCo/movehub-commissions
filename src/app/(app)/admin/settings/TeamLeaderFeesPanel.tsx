"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { DEFAULT_BANDS, type Band } from "@/lib/teamLeaderFee";
import { formatPence } from "@/lib/money";

type Scheme = { userId: string; name: string; startDate: string; endDate: string | null; bands: Band[] };
type Person = { id: string; name: string };

type BandRow = { upTo: string; rate: string };
const toRows = (bands: Band[]): BandRow[] => bands.map((b) => ({ upTo: b.upTo == null ? "" : String(b.upTo), rate: (b.ratePence / 100).toFixed(2) }));

function bandSummary(bands: Band[]) {
  let from = 1;
  return bands
    .map((b) => {
      const label = b.upTo == null ? `${from}+` : `${from}–${b.upTo}`;
      if (b.upTo != null) from = b.upTo + 1;
      return `${label}: ${formatPence(b.ratePence)}`;
    })
    .join(" · ");
}

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function TeamLeaderFeesPanel({ schemes, people }: { schemes: Scheme[]; people: Person[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null); // userId, or "new"
  const [userId, setUserId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [rows, setRows] = useState<BandRow[]>(toRows(DEFAULT_BANDS));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(s: Scheme | null) {
    setError(null);
    setEditing(s ? s.userId : "new");
    setUserId(s?.userId ?? "");
    setStartDate(s ? s.startDate.slice(0, 10) : "");
    setEndDate(s?.endDate ? s.endDate.slice(0, 10) : "");
    setRows(toRows(s?.bands ?? DEFAULT_BANDS));
  }

  function setRow(i: number, key: keyof BandRow, value: string) {
    setRows((r) => r.map((row, j) => (j === i ? { ...row, [key]: value } : row)));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const bands = rows.map((r, i) => ({
      upTo: i === rows.length - 1 ? null : Number(r.upTo),
      ratePence: Math.round(Number(r.rate) * 100),
    }));
    const res = await fetch("/api/admin/team-leader-fees", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, startDate, endDate: endDate || null, bands }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Couldn't save");
      return;
    }
    setEditing(null);
    router.refresh();
  }

  const taken = new Set(schemes.map((s) => s.userId));
  const field = "px-3 py-2 text-sm w-full";
  const label = "text-xs font-medium mb-1 block";

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
        A team leader earns a fee on every Move Hub completion each month — the whole team&apos;s, their own included — on
        top of any commission on files they handle themselves. Bands reset every month and are tiered: each band&apos;s
        rate applies only to the completions inside it. Who is a team leader is set in the Move Hub App; their rates are
        set here.
      </p>

      {schemes.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm">
          {schemes.map((s) => (
            <li key={s.userId} className="flex flex-wrap items-center justify-between gap-2 rounded p-3" style={{ border: "1px solid var(--border)" }}>
              <div>
                <p className="font-medium">{s.name}</p>
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                  From {fmtDay(s.startDate)}
                  {s.endDate ? ` to ${fmtDay(s.endDate)}` : ""} · {bandSummary(s.bands)}
                </p>
              </div>
              <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => open(s)}>Edit</button>
            </li>
          ))}
        </ul>
      )}

      {editing == null && (
        <button type="button" className="btn-secondary flex items-center gap-1.5 self-start px-3 py-2 text-sm" onClick={() => open(null)}>
          <Plus className="h-4 w-4" /> Add a team leader fee
        </button>
      )}

      {editing != null && (
        <form onSubmit={save} className="flex flex-col gap-3 rounded p-4" style={{ border: "1px solid var(--border)" }}>
          <div>
            <label className={label} style={{ color: "var(--text-secondary)" }}>Team leader</label>
            <select className={field} value={userId} onChange={(e) => setUserId(e.target.value)} disabled={editing !== "new"} required>
              <option value="">Choose…</option>
              {people
                .filter((p) => editing !== "new" || !taken.has(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label} style={{ color: "var(--text-secondary)" }}>Counts completions from</label>
              <input type="date" className={field} value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
            </div>
            <div>
              <label className={label} style={{ color: "var(--text-secondary)" }}>Until (inclusive) — blank if ongoing</label>
              <input type="date" className={field} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
          </div>

          <div>
            <p className={label} style={{ color: "var(--text-secondary)" }}>Rate per completion, by completions in the month</p>
            <div className="flex flex-col gap-2">
              {rows.map((r, i) => {
                const last = i === rows.length - 1;
                const from = i === 0 ? 1 : Number(rows[i - 1].upTo || 0) + 1;
                return (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <span className="w-16 shrink-0" style={{ color: "var(--text-secondary)" }}>{from}{last ? "+" : " to"}</span>
                    {!last ? (
                      <input type="number" min={from} step={1} className="w-24 px-3 py-2 text-sm" value={r.upTo} onChange={(e) => setRow(i, "upTo", e.target.value)} required />
                    ) : (
                      <span className="w-24" style={{ color: "var(--text-muted)" }}>onwards</span>
                    )}
                    <span style={{ color: "var(--text-secondary)" }}>£</span>
                    <input type="number" min={0} step="0.01" className="w-24 px-3 py-2 text-sm" value={r.rate} onChange={(e) => setRow(i, "rate", e.target.value)} required />
                    {rows.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove band"
                        className="p-1"
                        style={{ color: "var(--text-muted)" }}
                        onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="mt-2 text-xs underline"
              style={{ color: "var(--text-secondary)" }}
              onClick={() =>
                setRows((rs) => {
                  const prevTop = rs.length > 1 ? Number(rs[rs.length - 2].upTo || 0) : 0;
                  const copy = [...rs];
                  copy.splice(rs.length - 1, 0, { upTo: String(prevTop + 100), rate: rs[rs.length - 1].rate });
                  return copy;
                })
              }
            >
              Add a band
            </button>
          </div>

          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            Changing rates or dates recalculates every month this covers. If an invoice for a month has already been raised,
            the difference shows on their next self-billed invoice (or as a warning to raise a credit note).
          </p>

          {error && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="btn-primary px-4 py-2 text-sm">{saving ? "Saving…" : "Save"}</button>
            <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
