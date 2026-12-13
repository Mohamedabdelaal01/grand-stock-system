import type { Tx } from "@/lib/db";

export type AppEventType =
  | "stock"
  | "contract"
  | "reservation"
  | "production"
  | "transfer"
  | "count"
  | "notification"
  | "catalog"
  | "backup";

export interface AppEvent {
  type: AppEventType;
  ids?: string[];
  branchId?: string | null;
  userIds?: string[];
}

/**
 * Queue a realtime event. NOTIFY issued inside a transaction is delivered by Postgres
 * only when the transaction commits, so listeners never see uncommitted state.
 */
export async function emit(tx: Tx, event: AppEvent) {
  const payload = JSON.stringify(event).slice(0, 7900);
  await tx.$executeRaw`SELECT pg_notify('app_events', ${payload})`;
}
