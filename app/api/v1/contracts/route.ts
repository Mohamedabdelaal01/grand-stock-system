import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiAllowed, pageParams } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/** GET /api/v1/contracts?status=OPEN&cursor=<id>&limit=100 — read-only, no customer phone. */
export async function GET(req: Request) {
  if (!(await apiAllowed(req))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { sp, limit, cursor } = pageParams(req);
  const status = sp.get("status");
  const rows = await prisma.contract.findMany({
    where: status && ["OPEN", "DELIVERED", "CANCELLED"].includes(status) ? { status: status as "OPEN" } : {},
    include: { branch: true, requirements: { include: { pieceSku: true } } },
    orderBy: { id: "asc" },
    take: limit,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const data = rows.map((c) => ({
    id: c.id, contractNumber: c.contractNumber, branch: c.branch.code, customerName: c.customerName, status: c.status,
    createdAt: c.createdAt, deliveredAt: c.deliveredAt,
    items: c.requirements.map((r) => ({ sku: r.pieceSku.sku, required: r.qtyRequired, delivered: r.qtyDelivered })),
  }));
  return NextResponse.json({ data, nextCursor: rows.length === limit ? rows.at(-1)!.id : null });
}
