import { NextRequest, NextResponse, after } from "next/server";
import { runInvoiceCheck } from "@/lib/invoiceCheck";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { getEarnedBreakdown, getPaidPence, getCreditedPence, MAX_INVOICE_FILE_BYTES, ALLOWED_INVOICE_MIME_TYPES } from "@/lib/payments";

export async function GET() {
  const users = await db.user.findMany({
    where: { status: { not: "DISABLED" }, intouchFeeEarnerName: { not: null } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      bonuses: {
        orderBy: { awardedAt: "desc" },
        select: { id: true, amountPence: true, note: true, type: true, awardedAt: true },
      },
      invoices: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          amountPence: true,
          fileName: true,
          status: true,
          paidAt: true,
          createdAt: true,
          checkStatus: true,
          checkResult: true,
          checkedAt: true,
          uploadedBy: { select: { name: true, email: true } },
        },
      },
    },
  });

  const rows = await Promise.all(
    users.map(async (u) => {
      const [earned, totalPaidPence, creditedPence] = await Promise.all([getEarnedBreakdown(u.id), getPaidPence(u.id), getCreditedPence(u.id)]);
      const unpaidInvoicePence = u.invoices.filter((i) => i.status === "PENDING").reduce((sum, i) => sum + i.amountPence, 0);
      return {
        userId: u.id,
        name: u.name ?? u.email,
        email: u.email,
        commissionEarnedPence: earned.commissionPence,
        bonusPence: earned.bonusPence,
    teamLeaderPence: earned.teamLeaderPence,
        lifetimeEarnedPence: earned.totalPence,
        totalPaidPence,
        creditedPence,
        outstandingPence: earned.totalPence - creditedPence - totalPaidPence,
        bonuses: u.bonuses.map((b) => ({ ...b, awardedAt: b.awardedAt.toISOString() })),
        unpaidInvoicePence,
        invoices: u.invoices.map((i) => ({
          ...i,
          createdAt: i.createdAt.toISOString(),
          paidAt: i.paidAt?.toISOString() ?? null,
          checkedAt: i.checkedAt?.toISOString() ?? null,
        })),
      };
    })
  );

  return NextResponse.json({ rows });
}

/** Admin uploading an invoice on a staff member's behalf. */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const userId = form?.get("userId");
  const amountPence = Math.round(Number(form?.get("amountPence")));
  const file = form?.get("file");

  if (typeof userId !== "string" || !userId) {
    return NextResponse.json({ error: "userId is required" }, { status: 400 });
  }
  if (!Number.isFinite(amountPence) || amountPence <= 0) {
    return NextResponse.json({ error: "A valid amount is required" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "A file is required" }, { status: 400 });
  }
  if (file.size > MAX_INVOICE_FILE_BYTES) {
    return NextResponse.json({ error: "File is too large (10MB max)" }, { status: 400 });
  }
  if (!ALLOWED_INVOICE_MIME_TYPES.includes(file.type)) {
    return NextResponse.json({ error: "Only PDF, PNG, or JPG files are accepted" }, { status: 400 });
  }

  const targetUser = await db.user.findUnique({ where: { id: userId } });
  if (!targetUser) return NextResponse.json({ error: "Staff member not found" }, { status: 404 });

  const fileData = Buffer.from(await file.arrayBuffer());

  const invoice = await db.staffInvoice.create({
    data: {
      userId,
      uploadedById: session.sub,
      amountPence,
      fileName: file.name,
      fileMimeType: file.type,
      fileData,
    },
  });

  // Runs after the response is sent — reading the file takes a few seconds and
  // the result is advisory, so the upload itself never waits on it.
  after(() => runInvoiceCheck(invoice.id).catch((err) => console.error("Invoice check failed", invoice.id, err)));

  return NextResponse.json(
    {
      invoice: {
        id: invoice.id,
        amountPence: invoice.amountPence,
        fileName: invoice.fileName,
        status: invoice.status,
        createdAt: invoice.createdAt.toISOString(),
      },
    },
    { status: 201 }
  );
}
