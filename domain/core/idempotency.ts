import type { Tx } from "@/lib/db";
import { prisma, withTx } from "@/lib/db";
import { DomainError } from "./errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertRequestId(id: unknown): string {
  if (typeof id !== "string" || !UUID.test(id)) {
    throw new DomainError("الطلب ناقص رقم تعريف — اعمل تحديث للصفحة وجرّب تاني", "BAD_REQUEST_ID");
  }
  return id;
}

/**
 * R15: run `fn` once per client_request_id. A duplicate (double tap on a weak network)
 * returns the stored result of the first call instead of repeating the mutation.
 * The key row is written in the same transaction as the mutation, so a failed attempt
 * leaves no key and can be retried safely.
 */
export async function idempotent<T>(
  key: string,
  userId: string,
  action: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  assertRequestId(key);
  const existing = await findResult<T>(key, action);
  if (existing.found) return existing.value;
  try {
    return await withTx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      const again = await tx.idempotencyKey.findUnique({ where: { key } });
      if (again) {
        if (again.action !== action) throw new DomainError("رقم الطلب مستخدم في عملية تانية", "IDEMPOTENCY_CONFLICT");
        return again.result as T;
      }
      const result = await fn(tx);
      await tx.idempotencyKey.create({
        data: { key, userId, action, result: (result ?? null) as never },
      });
      return result;
    });
  } catch (e) {
    const after = await findResult<T>(key, action);
    if (after.found) return after.value;
    throw e;
  }
}

async function findResult<T>(key: string, action: string): Promise<{ found: true; value: T } | { found: false }> {
  const row = await prisma.idempotencyKey.findUnique({ where: { key } });
  if (!row) return { found: false };
  if (row.action !== action) throw new DomainError("رقم الطلب مستخدم في عملية تانية", "IDEMPOTENCY_CONFLICT");
  return { found: true, value: row.result as T };
}
