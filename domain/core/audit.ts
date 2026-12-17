import type { Tx } from "@/lib/db";
import type { Actor } from "./actor";
import { SYSTEM_ACTOR } from "./actor";

function toJson(v: unknown) {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(JSON.stringify(v, (_k, val) => (typeof val === "bigint" ? val.toString() : val)));
}

/** R17: every mutation writes an audit row with before/after. */
export async function audit(
  tx: Tx,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string | null,
  before?: unknown,
  after?: unknown,
) {
  await tx.auditLog.create({
    data: {
      userId: actor.id === SYSTEM_ACTOR.id ? null : actor.id,
      action,
      entityType,
      entityId,
      before: toJson(before),
      after: toJson(after),
      ip: actor.ip ?? null,
      actingUserId: actor.realId ?? null,
    },
  });
}
