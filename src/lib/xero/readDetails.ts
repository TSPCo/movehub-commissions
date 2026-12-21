import "server-only";
import { askAboutInvoiceFile } from "@/lib/invoiceCheck";
import { parseIsoDay } from "./bills";

const PROMPT = `You are reading an invoice a contractor has sent to Move Hub (Move Holdings Ltd).

Return ONLY valid JSON (no markdown) in this shape, using null for anything not shown on the document:

{
  "invoiceNumber": "the invoice number or reference exactly as written, or null",
  "invoiceDate": "the date the invoice was issued, as YYYY-MM-DD, or null",
  "vatAmount": numeric VAT charged in pounds, 0 if the invoice shows no VAT, or null if you can't tell
}

Dates are written the UK way, day first. The invoice date is not the due date or a completion date. Never guess.`;

/** Reads the details Xero needs from an uploaded invoice. An admin confirms them before anything is exported. */
export async function readInvoiceDetails(fileData: Buffer, mimeType: string, amountPence: number) {
  const r = ((await askAboutInvoiceFile(fileData, mimeType, PROMPT)) ?? {}) as Record<string, unknown>;
  const vat = typeof r.vatAmount === "number" && Number.isFinite(r.vatAmount) ? Math.round(r.vatAmount * 100) : null;
  return {
    invoiceNumber: typeof r.invoiceNumber === "string" ? r.invoiceNumber.trim().slice(0, 100) || null : null,
    invoiceDate: parseIsoDay(r.invoiceDate),
    vatPence: vat != null && vat >= 0 && vat < amountPence ? vat : null,
  };
}
