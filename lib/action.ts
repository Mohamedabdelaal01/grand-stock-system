import "server-only";
import { ZodError } from "zod";
import { revalidatePath } from "next/cache";
import { isDomainError } from "@/domain/core/errors";
import type { Actor } from "@/domain/core/actor";
import { getActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; fieldErrors?: Record<string, string> };

/** Arabic message for any thrown error (domain, validation, DB). D2: never pretend success. */
export function toErrorResult(e: unknown): { ok: false; error: string; fieldErrors?: Record<string, string> } {
  if (isDomainError(e)) return { ok: false, error: e.message };
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const i of e.issues) fieldErrors[i.path.join(".")] ??= i.message;
    return { ok: false, error: e.issues[0]?.message ?? "البيانات ناقصة أو غلط", fieldErrors };
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/P2002|unique constraint/i.test(msg)) return { ok: false, error: "الحاجة دي متسجلة قبل كده" };
  if (/not allowed|append-only/i.test(msg)) return { ok: false, error: "العملية دي ممنوعة لحماية البيانات" };
  logger.error({ err: e }, "action failed");
  return { ok: false, error: "ما اتسجلش — جرّب تاني" };
}

/**
 * Wrap a server action: authenticate, run, revalidate, and convert errors to Arabic messages.
 * The UI shows success only when `ok` is true (the transaction committed).
 */
export async function act<T>(fn: (actor: Actor) => Promise<T>, revalidate: string[] = ["/", "layout"]): Promise<ActionResult<T>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "انتهت الجلسة — ادخل تاني" };
  try {
    const data = await fn(actor);
    for (const p of revalidate) {
      if (p === "layout") revalidatePath("/", "layout");
      else revalidatePath(p);
    }
    return { ok: true, data };
  } catch (e) {
    return toErrorResult(e);
  }
}
