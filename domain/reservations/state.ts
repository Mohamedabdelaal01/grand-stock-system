import type { ReservationStatus } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";

export const reservationMachine = machine<ReservationStatus>(
  "الحجز",
  {
    PENDING: ["APPROVED", "REJECTED", "EXPIRED", "CANCELLED"],
    APPROVED: ["CANCELLED"],
    REJECTED: [],
    EXPIRED: [],
    CANCELLED: [],
  },
  {
    PENDING: "بانتظار موافقة مدير الفرع",
    APPROVED: "متسكّن",
    REJECTED: "مرفوض",
    EXPIRED: "انتهت المهلة",
    CANCELLED: "ملغي",
  },
);
