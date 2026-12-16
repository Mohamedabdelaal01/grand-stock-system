import "server-only";
import { timingSafeEqual } from "node:crypto";
import { getSessionUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";

/**
 * Read-only /api/v1 access: `Authorization: Bearer <API_READ_TOKEN>` (future integrations),
 * or a signed-in CEO/ADMIN session. Disabled entirely when API_READ_TOKEN is not set and no
 * session is present.
 */
export async function apiAllowed(req: Request): Promise<boolean> {
  const want = process.env.API_READ_TOKEN;
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (want && got && want.length === got.length && timingSafeEqual(Buffer.from(want), Buffer.from(got))) return true;
  const u = await getSessionUser();
  return can(u, "dashboard.view");
}

export function pageParams(req: Request) {
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 100) || 100, 1), 500);
  const cursor = sp.get("cursor") || undefined;
  return { sp, limit, cursor };
}
