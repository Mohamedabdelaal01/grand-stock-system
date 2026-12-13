import type { ContractStatus } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";

export const contractMachine = machine<ContractStatus>(
  "العقد",
  { OPEN: ["DELIVERED", "CANCELLED"], DELIVERED: [], CANCELLED: [] },
  { OPEN: "مفتوح", DELIVERED: "اتسلّم", CANCELLED: "ملغي" },
);
