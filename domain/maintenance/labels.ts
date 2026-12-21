import type { MaintenanceReason, MaintenanceStatus } from "@/lib/generated/prisma/enums";

/** DECISIONS 114: what kind of problem the customer has (client-safe, no server imports). */
export const MAINTENANCE_REASONS: MaintenanceReason[] = ["MANUFACTURING_DEFECT", "DAMAGE", "INSTALLATION", "OTHER"];

export const MAINTENANCE_REASON_AR: Record<MaintenanceReason, string> = {
  MANUFACTURING_DEFECT: "عيب تصنيع",
  DAMAGE: "كسر أو خدش",
  INSTALLATION: "تركيب أو ضبط",
  OTHER: "حاجة تانية",
};

export const MAINTENANCE_STATUS_AR: Record<MaintenanceStatus, string> = {
  OPEN: "مستني ميعاد",
  SCHEDULED: "اتحدد ميعاد",
  DONE: "خلصت",
  CANCELLED: "اتلغت",
};
