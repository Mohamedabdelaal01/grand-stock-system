import type { TransferStatus } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";

export const transferMachine = machine<TransferStatus>(
  "التحويل",
  {
    DRAFT: ["DISPATCHED", "CANCELLED"],
    DISPATCHED: ["RECEIVED"],
    RECEIVED: [],
    CANCELLED: [],
  },
  { DRAFT: "مسودة", DISPATCHED: "في الطريق", RECEIVED: "اتستلم", CANCELLED: "ملغي" },
);

export const TRANSFER_REASON_AR = { DISPLAY: "للعرض", DELIVERY: "للتسليم", REBALANCE: "توزيع", RETURN: "مرتجع" } as const;
