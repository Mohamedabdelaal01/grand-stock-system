import type { ReturnCondition, ReturnDecision, ReturnReason, ReturnStatus } from "@/lib/generated/prisma/enums";

/** C2: why the customer returned the piece, in the order the form shows them. */
export const RETURN_REASON_AR: Record<ReturnReason, string> = {
  MANUFACTURING_DEFECT: "عيب تصنيع",
  TRANSPORT_OR_INSTALL_DAMAGE: "كسر في النقل أو التركيب",
  CUSTOMER_CHANGED_MIND: "العميل غيّر رأيه",
  SIZE_NOT_SUITABLE: "المقاس مش مناسب",
  OTHER: "سبب تاني",
};
export const RETURN_REASONS = Object.keys(RETURN_REASON_AR) as ReturnReason[];

export const RETURN_CONDITION_AR: Record<ReturnCondition, string> = { GOOD: "سليمة", DAMAGED: "تالفة" };

export const RETURN_STATUS_AR: Record<ReturnStatus, string> = { PENDING_DECISION: "مستني قرار", DECIDED: "اتاخد قرار" };

export const RETURN_DECISION_AR: Record<ReturnDecision, string> = {
  REPLACEMENT: "العميل عايز بديل",
  NO_REPLACEMENT: "من غير بديل",
};
