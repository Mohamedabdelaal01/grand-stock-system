import type { CountStatus } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";

export const countMachine = machine<CountStatus>(
  "جلسة الجرد",
  {
    OPEN: ["SUBMITTED", "CANCELLED"],
    SUBMITTED: ["APPROVED", "OPEN", "CANCELLED"],
    APPROVED: [],
    CANCELLED: [],
  },
  { OPEN: "شغالة", SUBMITTED: "مستنية اعتماد", APPROVED: "اتعتمدت", CANCELLED: "ملغية" },
);
