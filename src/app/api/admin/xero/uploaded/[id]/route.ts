import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseIsoDay } from "@/lib/xero/bills";

/** { invoiceNumber, invoiceDate, vatPence }: an admin confirms an uploaded invoice's details for Xero. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { invoiceNumber?: unknown; invoiceDate?: unknown; vatPence?: unknown };
  const invoice = await db.staffInvoice.findUnique({ where: { id }, select: { amountPence: true } });
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const invoiceNumber = typeof body.invoiceNumber === "string" ? body.invoiceNumber.trim().slice(0, 100) : "";
  const invoiceDate = parseIsoDay(body.invoiceDate);
  const vatPence = body.vatPence;
  if (!invoiceNumber) return NextResponse.json({ error: "Enter the invoice number" }, { status: 400 });
  if (!invoiceDate) return NextResponse.json({ error: "Enter the invoice date" }, { status: 400 });
  if (typeof vatPence !== "number" || !Number.isInteger(vatPence) || vatPence < 0 || vatPence >= invoice.amountPence) {
    return NextResponse.json({ error: "Enter the VAT, or 0 if there isn't any. It must be less than the total." }, { status: 400 });
  }

  await db.staffInvoice.update({ where: { id }, data: { invoiceNumber, invoiceDate, vatPence, detailsConfirmedAt: new Date() } });
  return NextResponse.json({ ok: true });
}
