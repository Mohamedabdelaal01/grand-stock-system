import type { ContractStatus } from "@/lib/generated/prisma/enums";
import { machine } from "@/domain/core/machine";
import { DomainError } from "@/domain/core/errors";

export const contractMachine = machine<ContractStatus>(
  "العقد",
  { OPEN: ["DELIVERED", "CANCELLED"], DELIVERED: [], CANCELLED: [] },
  { OPEN: "مفتوح", DELIVERED: "اتسلّم", CANCELLED: "ملغي" },
);

/**
 * Follow-up C4: a delivered contract reopens only when its branch manager decides a returned
 * piece needs a replacement. Not part of `contractMachine`; only the return decision calls this.
 */
export function assertReopenForReplacement(from: ContractStatus) {
  if (from !== "DELIVERED" && from !== "OPEN") {
    throw new DomainError(`العقد "${contractMachine.labels[from]}" — مينفعش يرجع مفتوح`, "INVALID_TRANSITION");
  }
}

/** allocations.release_reason when a unit leaves with the customer (read by the unit trail). */
export const DELIVERED_RELEASE_REASON = "اتسلّمت للعميل";

/**
 * Owner 2026-12-15: a contract whose every piece came back with no replacement ends cancelled
 * ("اتلغى بعد التسليم"). Not part of `contractMachine`; only the return decision calls this.
 */
export function assertCancelAfterReturns(from: ContractStatus) {
  if (from !== "DELIVERED" && from !== "OPEN") {
    throw new DomainError(`العقد "${contractMachine.labels[from]}" — مينفعش يتلغي`, "INVALID_TRANSITION");
  }
}
