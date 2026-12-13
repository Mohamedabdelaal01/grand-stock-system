"use server";

import { act } from "@/lib/action";
import type { z } from "zod";
import {
  checkReturnScan,
  decideReturn,
  fillShortageFromStock,
  recordReturn,
  type decideReturnSchema,
  type fillFromStockSchema,
  type RecordReturnInput,
} from "@/domain/returns/service";

export async function checkReturnScanAction(input: { requestId: string; contractId: string; scan: string }) {
  return act((a) => checkReturnScan(a, input), []);
}
export async function recordReturnAction(input: RecordReturnInput) {
  return act((a) => recordReturn(a, input));
}
/** The confirm dialog sends its text as `reason`; the service calls it `note`. */
export async function decideReturnAction(input: Omit<z.input<typeof decideReturnSchema>, "note"> & { note?: string; reason?: string }) {
  const { reason, ...rest } = input;
  return act((a) => decideReturn(a, { ...rest, note: input.note ?? reason ?? "" }));
}
export async function fillFromStockAction(input: z.input<typeof fillFromStockSchema>) {
  return act((a) => fillShortageFromStock(a, input));
}
