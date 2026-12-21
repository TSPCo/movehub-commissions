import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/db";
import { InvoiceCheckUnavailableError } from "@/lib/invoiceCheck";
import { readInvoiceDetails } from "@/lib/xero/readDetails";

/** Reads number, date and VAT from the uploaded file and saves them for an admin to confirm. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const invoice = await db.staffInvoice.findUnique({ where: { id }, select: { fileData: true, fileMimeType: true, amountPence: true } });
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const details = await readInvoiceDetails(Buffer.from(invoice.fileData), invoice.fileMimeType, invoice.amountPence);
    // Never overwrites details someone has confirmed in the meantime.
    await db.staffInvoice.updateMany({ where: { id, detailsConfirmedAt: null }, data: details });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof InvoiceCheckUnavailableError) {
      return NextResponse.json({ error: "Reading files isn't set up (ANTHROPIC_API_KEY is missing). Type the details in instead." }, { status: 503 });
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Xero details: AI reader failed", id, err.status);
      return NextResponse.json({ error: "Couldn't reach the file reader. Try again shortly, or type the details in." }, { status: 502 });
    }
    throw err;
  }
}
