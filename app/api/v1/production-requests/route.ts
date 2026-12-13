import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiAllowed, pageParams } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/** GET /api/v1/production-requests?status=NEW&cursor=<id>&limit=100 — read-only. */
export async function GET(req: Request) {
  if (!(await apiAllowed(req))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { sp, limit, cursor } = pageParams(req);
  const status = sp.get("status");
  const rows = await prisma.productionRequest.findMany({
    where: status && ["NEW", "IN_PROGRESS", "READY", "RECEIVED", "CANCELLED"].includes(status) ? { status: status as "NEW" } : {},
    include: { branch: true, variant: true, contract: { select: { contractNumber: true } }, lines: { include: { pieceSku: true } } },
    orderBy: { id: "asc" },
    take: limit,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const data = rows.map((r) => ({
    id: r.id, code: r.code, branch: r.branch.code, purpose: r.purpose, contractNumber: r.contract?.contractNumber ?? null,
    variant: r.variant.sku, status: r.status, priority: r.priority, neededBy: r.neededBy, expectedReadyDate: r.expectedReadyDate,
    createdAt: r.createdAt, readyAt: r.readyAt, receivedAt: r.receivedAt,
    lines: r.lines.map((l) => ({ sku: l.pieceSku.sku, qty: l.qty, received: l.qtyReceived })),
  }));
  return NextResponse.json({ data, nextCursor: rows.length === limit ? rows.at(-1)!.id : null });
}
