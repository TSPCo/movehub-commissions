// Builds the CSV for Xero's bill import (Purchases → Bills → Import from CSV).
// Column headings and rules: https://central.xero.com/0/article/Import-bills-and-credit-notes-UK
// Pure — unit-tested in bills.test.ts.

// Xero's template headings. Don't rename or remove any: Xero needs them.
const HEADINGS = [
  "*ContactName", "EmailAddress", "POAddressLine1", "POAddressLine2", "POAddressLine3", "POAddressLine4",
  "POCity", "PORegion", "POPostalCode", "POCountry", "*InvoiceNumber", "*InvoiceDate", "*DueDate",
  "InventoryItemCode", "Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "TaxAmount",
  "TrackingName1", "TrackingOption1", "TrackingName2", "TrackingOption2", "Currency",
] as const;

/** "Direct Expenses" in Xero's chart of accounts. */
const STAFF_BILLS_ACCOUNT_CODE = "325";

// Must match the tax rates' display names in Xero exactly.
const TAX_20 = "20% (VAT on Expenses)";
const TAX_NONE = "No VAT";

export type Bill = {
  contactName: string;
  number: string;
  /** YYYY-MM-DD */
  date: string;
  dueDate: string;
  description: string;
  /** Negative for a credit note. */
  netPence: number;
  vatPence: number;
};

const key = (s: string) => s.trim().toLowerCase();
const pounds = (pence: number) => (pence / 100).toFixed(2);
const ukDate = (isoDay: string) => isoDay.split("-").reverse().join("/");
const csvField = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Xero merges rows that share a reference into one bill, even when the contacts
 * differ. Two people can easily both have an invoice "001" (or, with the same
 * initials, "SB-JS-0001"), so shared numbers get the person's name added.
 */
export function withUniqueNumbers(bills: Bill[]): Bill[] {
  const counts = new Map<string, number>();
  for (const b of bills) counts.set(key(b.number), (counts.get(key(b.number)) ?? 0) + 1);
  // Numbers nobody shares stay as they are, so nothing else may take them.
  const used = new Set([...counts].filter(([, n]) => n === 1).map(([k]) => k));
  return bills.map((b) => {
    if (counts.get(key(b.number)) === 1) return b;
    const base = `${b.number.trim()} ${b.contactName.trim()}`;
    let number = base;
    for (let n = 2; used.has(key(number)); n++) number = `${base} (${n})`;
    used.add(key(number));
    return { ...b, number };
  });
}

/** One line per bill, net of VAT ("tax exclusive" when importing). */
export function buildBillsCsv(bills: Bill[]): string {
  const rows = withUniqueNumbers(bills).map((b) => {
    const usualVat = Math.round(b.netPence * 0.2);
    const values: Partial<Record<(typeof HEADINGS)[number], string>> = {
      "*ContactName": b.contactName.trim(),
      "*InvoiceNumber": b.number,
      "*InvoiceDate": ukDate(b.date),
      "*DueDate": ukDate(b.dueDate),
      Description: b.description,
      "*Quantity": "1",
      "*UnitAmount": pounds(b.netPence),
      "*AccountCode": STAFF_BILLS_ACCOUNT_CODE,
      "*TaxType": b.vatPence === 0 ? TAX_NONE : TAX_20,
      // Only when the invoice's own VAT isn't exactly 20% of the net (e.g. rounded per line).
      TaxAmount: b.vatPence !== 0 && b.vatPence !== usualVat ? pounds(b.vatPence) : "",
      Currency: "GBP",
    };
    return HEADINGS.map((h) => csvField(values[h] ?? "")).join(",");
  });
  return [HEADINGS.join(","), ...rows].join("\r\n") + "\r\n";
}

/** Parses YYYY-MM-DD as UTC midnight; null if it isn't a real date. */
export function parseIsoDay(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}
