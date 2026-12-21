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
 * receipt and some are still outstanding (and, DECISIONS 110, when the warehouse received only
 * part of an upholstery shipment: the rest is still at the supplier). Not part of
 * `productionMachine`, so the factory's own "advance" can never take it; only the receipt
 * service calls this.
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
 * The warehouse receives only what the factory side said is ready. Owner 2026-12-21
 * (DECISIONS 110): upholstery too: after "اتطلب من المورد" its manager presses "المورد بعته"
 * (READY) before the warehouse can record the arrival.
 */
export function isReceivable(status: ProductionStatus) {
  return status === "READY";
}
