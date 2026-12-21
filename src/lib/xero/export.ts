import "server-only";
import { db } from "@/lib/db";
import { iso, londonDate, paymentDue, queryDeadline } from "@/lib/selfBilling/workingDays";
import { periodLabel } from "@/lib/selfBilling/lines";
import type { Supplier } from "@/lib/selfBilling/agreementText";
import type { Bill } from "./bills";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Payment due date. Before acceptance, assumes it's accepted by default when the query window closes. */
function selfBilledDue(i: { kind: string; issuedAt: Date; acceptedAt: Date | null; acceptanceClockFrom: Date | null }) {
  if (i.kind === "CREDIT_NOTE") return iso(londonDate(i.issuedAt));
  if (i.acceptedAt) return iso(paymentDue(i.acceptedAt));
  const { y, m, d } = queryDeadline(i.acceptanceClockFrom ?? i.issuedAt);
  return iso(paymentDue(new Date(Date.UTC(y, m - 1, d + 1))));
}

/**
 * Everything dated on or after `from` for the Xero export: bills ready to go,
 * uploaded invoices still needing their details confirmed, and self-billed
 * invoices that need a person to look at them.
 */
export async function loadXeroExport(from: Date) {
  const [selfBilled, uploaded] = await Promise.all([
    db.selfBilledInvoice.findMany({
      where: { issuedAt: { gte: from }, number: { not: null } },
      orderBy: { issuedAt: "asc" },
      select: {
        id: true, kind: true, status: true, number: true, issuedAt: true, acceptedAt: true, acceptanceClockFrom: true,
        periodYear: true, periodMonth: true, periodThrough: true, netPence: true, vatPence: true, supplierSnapshot: true,
        xeroExportedAt: true, original: { select: { number: true } },
      },
    }),
    db.staffInvoice.findMany({
      where: {
        OR: [
          { detailsConfirmedAt: { not: null }, invoiceDate: { gte: from } },
          { detailsConfirmedAt: null, createdAt: { gte: from } },
        ],
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, amountPence: true, fileName: true, createdAt: true, invoiceNumber: true, invoiceDate: true, vatPence: true,
        detailsConfirmedAt: true, xeroExportedAt: true,
        user: { select: { name: true, email: true, staffDetails: { select: { legalName: true, vatRegistered: true } } } },
      },
    }),
  ]);

  const bills: { source: "SELF_BILLED" | "UPLOADED"; id: string; exportedAt: string | null; bill: Bill }[] = [];
  const notes: string[] = [];

  for (const i of selfBilled) {
    if (i.status === "VOID") {
      if (i.xeroExportedAt) notes.push(`${i.number} was exported and has since been voided. Delete or void it in Xero.`);
      continue;
    }
    if (i.status === "QUERIED") {
      notes.push(
        i.xeroExportedAt
          ? `${i.number} was exported and is now being queried. Don't pay it in Xero until that's settled.`
          : `${i.number} is being queried, so it's held back until that's settled.`
      );
      continue;
    }
    const period = periodLabel(i.periodYear, i.periodMonth, i.periodThrough);
    bills.push({
      source: "SELF_BILLED",
      id: i.id,
      exportedAt: i.xeroExportedAt?.toISOString() ?? null,
      bill: {
        contactName: (i.supplierSnapshot as Supplier).legalName,
        number: i.number!,
        date: iso(londonDate(i.issuedAt!)),
        dueDate: selfBilledDue({ ...i, issuedAt: i.issuedAt! }),
        description: i.kind === "CREDIT_NOTE" ? `Self-billed credit note against ${i.original?.number ?? "an earlier invoice"}, ${period}` : `Self-billed commission, ${period}`,
        netPence: i.netPence,
        vatPence: i.vatPence,
      },
    });
  }

  const toConfirm = [];
  for (const u of uploaded) {
    const contactName = u.user?.staffDetails?.legalName?.trim() || u.user?.name || u.user?.email;
    if (!contactName) {
      notes.push(`${u.fileName} belongs to a deleted staff account, so it can't be exported. Add it to Xero by hand.`);
      continue;
    }
    if (u.detailsConfirmedAt && u.invoiceNumber && u.invoiceDate && u.vatPence != null) {
      const date = isoDay(u.invoiceDate);
      bills.push({
        source: "UPLOADED",
        id: u.id,
        exportedAt: u.xeroExportedAt?.toISOString() ?? null,
        // Uploaded invoices have no stored due date, so they're due on their own date.
        bill: { contactName, number: u.invoiceNumber, date, dueDate: date, description: `Commission invoice (${u.fileName})`, netPence: u.amountPence - u.vatPence, vatPence: u.vatPence },
      });
    } else {
      toConfirm.push({
        id: u.id,
        contactName,
        vatRegistered: u.user?.staffDetails?.vatRegistered ?? false,
        fileName: u.fileName,
        amountPence: u.amountPence,
        uploadedAt: u.createdAt.toISOString(),
        invoiceNumber: u.invoiceNumber,
        invoiceDate: u.invoiceDate ? isoDay(u.invoiceDate) : null,
        vatPence: u.vatPence,
      });
    }
  }

  return { bills, toConfirm, notes };
}

export type XeroExportData = Awaited<ReturnType<typeof loadXeroExport>>;

export async function markExported(items: { source: "SELF_BILLED" | "UPLOADED"; id: string }[], at: Date) {
  const ids = (source: string) => items.filter((i) => i.source === source).map((i) => i.id);
  await db.$transaction([
    db.selfBilledInvoice.updateMany({ where: { id: { in: ids("SELF_BILLED") } }, data: { xeroExportedAt: at } }),
    db.staffInvoice.updateMany({ where: { id: { in: ids("UPLOADED") } }, data: { xeroExportedAt: at } }),
  ]);
}
