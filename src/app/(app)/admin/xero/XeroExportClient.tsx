"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, ScanText } from "lucide-react";
import { formatPence } from "@/lib/money";
import type { XeroExportData } from "@/lib/xero/export";

// Start of the financial year Xero was set up in.
const DEFAULT_FROM = "2026-06-01";

type ToConfirm = XeroExportData["toConfirm"][number];

const ukDate = (isoDay: string) => isoDay.split("-").reverse().join("/");

async function errorFrom(res: Response) {
  const body = await res.json().catch(() => ({}));
  return (body as { error?: string }).error || "Something went wrong";
}

export function XeroExportClient() {
  const [from, setFrom] = useState(DEFAULT_FROM);
  const [data, setData] = useState<XeroExportData | null>(null);
  const [includeExported, setIncludeExported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/xero?from=${from}`, { cache: "no-store" });
    if (!res.ok) return setError(await errorFrom(res));
    setData(await res.json());
  }, [from]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/xero?from=${from}`, { cache: "no-store" }).then(async (res) => {
      const problem = res.ok ? null : await errorFrom(res);
      const body = res.ok ? await res.json() : null;
      if (cancelled) return;
      setError(problem);
      setData(body);
    });
    return () => {
      cancelled = true;
    };
  }, [from]);

  async function download() {
    setExporting(true);
    setError(null);
    const res = await fetch("/api/admin/xero", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, includeExported }),
    });
    if (res.ok) {
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `xero-staff-bills-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      await load();
    } else {
      setError(await errorFrom(res));
    }
    setExporting(false);
  }

  const unread = data?.toConfirm.filter((u) => !u.invoiceNumber && !u.invoiceDate && u.vatPence == null) ?? [];

  async function readFiles() {
    setError(null);
    for (let i = 0; i < unread.length; i++) {
      setReading({ done: i, total: unread.length });
      const res = await fetch(`/api/admin/xero/uploaded/${unread[i].id}/read`, { method: "POST" });
      if (!res.ok) {
        setError(await errorFrom(res));
        break;
      }
    }
    setReading(null);
    await load();
  }

  const rows = data?.bills.filter((b) => includeExported || !b.exportedAt) ?? [];
  const total = rows.reduce((s, r) => s + r.bill.netPence + r.bill.vatPence, 0);

  return (
    <div className="space-y-8">
      <div className="card flex flex-wrap items-end gap-4 p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="xero-from" className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Invoices dated from</label>
          <input id="xero-from" type="date" required value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="px-3 py-2 text-sm" />
        </div>
        <label className="flex items-center gap-2 py-2 text-sm" style={{ color: "var(--text-secondary)" }}>
          <input type="checkbox" checked={includeExported} onChange={(e) => setIncludeExported(e.target.checked)} />
          Include ones already exported
        </label>
        <button onClick={download} disabled={exporting || rows.length === 0} className="btn-primary flex items-center gap-1.5 px-4 py-2 text-sm">
          <Download className="h-4 w-4" />
          {exporting ? "Exporting…" : `Export ${rows.length} for Xero`}
        </button>
        <p className="basis-full text-xs" style={{ color: "var(--text-muted)" }}>
          In Xero: Purchases → Bills → New bill → Import from CSV, and choose <strong>tax exclusive</strong>. They arrive as drafts to approve. Importing the same invoice twice can create it twice, so delete the old drafts first if you export again.
        </p>
      </div>

      {error && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      {data && data.notes.length > 0 && (
        <ul className="card list-disc space-y-1 p-4 pl-8 text-sm" style={{ color: "var(--warning)" }}>
          {data.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}

      {data && data.toConfirm.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Uploaded invoices to confirm ({data.toConfirm.length})</h2>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>These aren&apos;t exported until you&apos;ve checked them against the file. Enter 0 if there&apos;s no VAT.</p>
            </div>
            {(unread.length > 0 || reading) && (
              <button onClick={readFiles} disabled={reading !== null} className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm">
                <ScanText className="h-4 w-4" />
                {reading ? `Reading ${reading.done + 1} of ${reading.total}…` : `Read details from ${unread.length} file${unread.length === 1 ? "" : "s"}`}
              </button>
            )}
          </div>
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border)" }}>
                  {["Staff member", "File", "Total", "Invoice number", "Invoice date", "VAT (£)", ""].map((h) => (
                    <th key={h} className="px-4 py-2 text-left text-xs font-medium" style={{ color: "var(--text-muted)" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.toConfirm.map((u) => (
                  // Remounts when the file has been read, so the boxes pick up what was found.
                  <ConfirmRow key={`${u.id}|${u.invoiceNumber}|${u.invoiceDate}|${u.vatPence}`} invoice={u} onSaved={load} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-white">Ready to export ({rows.length}{rows.length > 0 && `, ${formatPence(total)}`})</h2>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)" }}>
                {["Invoice", "Staff member", "Type", "Date", "Due", "Net", "VAT", "Exported"].map((h) => (
                  <th key={h} className="px-4 py-2 text-left text-xs font-medium" style={{ color: "var(--text-muted)" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ id, source, exportedAt, bill }) => (
                <tr key={id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td className="px-4 py-2 font-medium">{bill.number}</td>
                  <td className="px-4 py-2" style={{ color: "var(--text-secondary)" }}>{bill.contactName}</td>
                  <td className="px-4 py-2" style={{ color: "var(--text-secondary)" }}>{source === "UPLOADED" ? "Uploaded" : bill.netPence < 0 ? "Credit note" : "Self-billed"}</td>
                  <td className="px-4 py-2" style={{ color: "var(--text-secondary)" }}>{ukDate(bill.date)}</td>
                  <td className="px-4 py-2" style={{ color: "var(--text-secondary)" }}>{ukDate(bill.dueDate)}</td>
                  <td className="px-4 py-2">{formatPence(bill.netPence)}</td>
                  <td className="px-4 py-2">{formatPence(bill.vatPence)}</td>
                  <td className="px-4 py-2 text-xs" style={{ color: "var(--text-muted)" }}>{exportedAt ? new Date(exportedAt).toLocaleDateString("en-GB") : "—"}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-6 text-center text-xs" style={{ color: "var(--text-muted)" }}>{data ? "Nothing new to export." : "Loading…"}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ConfirmRow({ invoice, onSaved }: { invoice: ToConfirm; onSaved: () => Promise<void> }) {
  const [number, setNumber] = useState(invoice.invoiceNumber ?? "");
  const [date, setDate] = useState(invoice.invoiceDate ?? "");
  const [vat, setVat] = useState(invoice.vatPence == null ? "" : (invoice.vatPence / 100).toFixed(2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/admin/xero/uploaded/${invoice.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceNumber: number, invoiceDate: date, vatPence: vat.trim() === "" ? null : Math.round(Number(vat) * 100) }),
    });
    if (res.ok) await onSaved();
    else setError(await errorFrom(res));
    setSaving(false);
  }

  return (
    <tr style={{ borderBottom: "1px solid var(--border)" }}>
      <td className="px-4 py-2">{invoice.contactName}</td>
      <td className="px-4 py-2">
        <a href={`/api/admin/payments/${invoice.id}/file`} className="inline-flex items-center gap-1" style={{ color: "var(--cyan)" }}>
          <Download className="h-3 w-3" />{invoice.fileName}
        </a>
      </td>
      <td className="px-4 py-2 font-medium">{formatPence(invoice.amountPence)}</td>
      <td className="px-4 py-2"><input aria-label="Invoice number" value={number} onChange={(e) => setNumber(e.target.value)} className="w-32 px-2 py-1 text-sm" /></td>
      <td className="px-4 py-2"><input aria-label="Invoice date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="px-2 py-1 text-sm" /></td>
      <td className="px-4 py-2">
        <input aria-label="VAT in pounds" type="number" min="0" step="0.01" value={vat} onChange={(e) => setVat(e.target.value)} className="w-24 px-2 py-1 text-sm" />
        {Number(vat) > 0 && !invoice.vatRegistered && (
          <p className="mt-1 text-xs" style={{ color: "var(--warning)" }}>Not marked as VAT-registered in their details</p>
        )}
      </td>
      <td className="px-4 py-2 text-right">
        <button onClick={save} disabled={saving} className="btn-secondary px-3 py-1 text-xs">{saving ? "Saving…" : "Confirm"}</button>
        {error && <p className="mt-1 text-xs" style={{ color: "var(--danger)" }}>{error}</p>}
      </td>
    </tr>
  );
}
