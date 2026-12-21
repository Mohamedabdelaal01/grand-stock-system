import { prisma } from "@/lib/db";

/** Owner 2026-12-21 (DECISIONS 113): the contract's edits, newest first, with who made them. */
export async function contractChanges(contractId: string) {
  const rows = await prisma.contractChange.findMany({ where: { contractId }, orderBy: { createdAt: "desc" } });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, nameAr: true } });
  return rows.map((r) => ({
    id: r.id,
    lines: r.summary.split("\n").filter(Boolean),
    reason: r.reason,
    by: users.find((u) => u.id === r.userId)?.nameAr ?? "",
    at: r.createdAt,
  }));
}
