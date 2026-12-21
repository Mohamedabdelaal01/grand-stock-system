"use server";

import { act } from "@/lib/action";
import { cancelMaintenance, completeMaintenance, recordMaintenance, scheduleMaintenance } from "@/domain/maintenance/service";

/** Owner 2026-12-21 (DECISIONS 114): maintenance at the customer's home. */
export async function recordMaintenanceAction(input: { requestId: string; contractId: string; reason: string; problem: string; items: { requirementId: string; qty: number }[]; photoIds: string[] }) {
  return act((a) => recordMaintenance(a, input));
}
export async function scheduleMaintenanceAction(input: { requestId: string; maintenanceId: string; technician: string; visitDate: string }) {
  return act((a) => scheduleMaintenance(a, input));
}
export async function completeMaintenanceAction(input: { requestId: string; maintenanceId: string; note: string }) {
  return act((a) => completeMaintenance(a, input));
}
export async function cancelMaintenanceAction(input: { requestId: string; maintenanceId: string; reason?: string }) {
  return act((a) => cancelMaintenance(a, { requestId: input.requestId, maintenanceId: input.maintenanceId, note: input.reason ?? "" }));
}
