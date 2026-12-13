import type { ProductionStatus, Role } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";
import { ForbiddenError } from "@/domain/core/errors";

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
