import type { RejectionReason } from "@/lib/generated/prisma/enums";

/** B1: reasons a piece is refused at receipt, in the order the form shows them. */
export const REJECTION_REASON_AR: Record<RejectionReason, string> = {
  BROKEN_OR_SCRATCHED: "كسر أو خدش",
  MANUFACTURING_DEFECT: "عيب تصنيع",
  WRONG_FINISH: "تشطيب أو لون غلط",
  WRONG_SIZE: "مقاس غلط",
  MISSING_PART: "ناقص إكسسوار أو قطعة",
  OTHER: "سبب تاني",
};
export const REJECTION_REASONS = Object.keys(REJECTION_REASON_AR) as RejectionReason[];
