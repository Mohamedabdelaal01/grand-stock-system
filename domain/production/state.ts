import type { ProductionStatus, Role } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";
import { DomainError, ForbiddenError } from "@/domain/core/errors";

export const productionMachine = machine<ProductionStatus>(
  "طلب التصنيع",
  {
    NEW: ["IN_PROGRESS", "CANCELLED"],
    IN_PROGRESS: ["READY", "CANCELLED"],
    READY: ["RECEIVED"],
    RECEIVED: [],
    CANCELLED: [],
  },
  {
    NEW: "جديد",
    IN_PROGRESS: "تحت التصنيع",
    READY: "جاهز للاستلام",
    RECEIVED: "اتستلم",
    CANCELLED: "ملغي",
  },
);

/**
 * Follow-up B: the only backward step, READY → IN_PROGRESS, when pieces were rejected at
 * receipt and some are still outstanding. Not part of `productionMachine`, so the factory's
 * own "advance" can never take it; only the receipt service calls this.
 */
export function assertReworkFromReceipt(from: ProductionStatus) {
  if (from !== "READY") {
    throw new DomainError(`مش ممكن طلب التصنيع يرجع للتصنيع من "${productionMachine.labels[from]}"`, "INVALID_TRANSITION");
  }
}

/** R6: who may cancel a production request in which state. */
export function assertCanCancelProduction(role: Role, status: ProductionStatus) {
  const ok =
    (role === "BRANCH_MANAGER" && status === "NEW") ||
    (role === "FACTORY_MANAGER" && (status === "NEW" || status === "IN_PROGRESS"));
  if (!ok) {
    throw new ForbiddenError(
      role === "BRANCH_MANAGER"
        ? "مدير الفرع يقدر يلغي الطلب بس وهو لسه جديد"
        : "الطلب ده مش ممكن يتلغي في حالته دي",
    );
  }
  productionMachine.assert(status, "CANCELLED");
}

export const PURPOSE_AR = { CONTRACT: "عقد", DISPLAY: "عرض", STOCK: "مخزون" } as const;

/**
 * Owner 2026-12-19 (DECISIONS 103): an upholstery request ordered from a supplier
 * (`supplier_ordered_at`) skips READY: the warehouse receives it straight from IN_PROGRESS.
 */
export function isReceivable(status: ProductionStatus, supplierOrderedAt: Date | string | null | undefined) {
  return status === "READY" || (status === "IN_PROGRESS" && !!supplierOrderedAt);
}
