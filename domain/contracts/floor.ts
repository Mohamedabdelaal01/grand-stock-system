/**
 * DECISIONS 126 (owner 2026-12-25): a branch takes nothing from another showroom's floor without the
 * company manager. System pieces go through DISPLAY_BORROW (domain/reservations/borrow.ts); a set that
 * is not on the system is a «من المعرض» line that waits here (`decideOutsideDisplay` in outside.ts).
 */
import type { Prisma } from "@/lib/generated/prisma/client";

/** A displayed set taken from the floor of a showroom that is not the contract's own. */
export function needsFloorApproval(i: { kind: string; displayLocationId?: string | null }, branchId: string | null): boolean {
  return i.kind === "DISPLAY" && !!i.displayLocationId && i.displayLocationId !== branchId;
}

/** Prisma filter: sets of another showroom's floor still waiting for the company manager. */
export const pendingFloorWhere = {
  kind: "DISPLAY",
  status: "OPEN",
  approvalRequestedAt: { not: null },
  approvedAt: null,
} satisfies Prisma.ContractOutsideItemWhereInput;

/** Is this stored line still waiting for the company manager? */
export const floorPending = (i: { status: string; approvalRequestedAt: Date | null; approvedAt: Date | null }) =>
  i.status === "OPEN" && !!i.approvalRequestedAt && !i.approvedAt;
