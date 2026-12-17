/**
 * Acting as another account. The choice is a cookie holding the target user's id; the session
 * stays the real person's own, and every audit row written while acting records that person in
 * `acting_user_id` (domain/core/audit.ts).
 *
 * - Owner 2026-12-16: a tester account (ROLE_SWITCH_USERS, e.g. "nour"; DEMO_ROLE_SWITCH is the
 *   older name) may act as any other user. Owner 2026-12-17: on production too. The account must
 *   be ADMIN, so a self-registered user with the same username never gets it.
 * - Owner 2026-12-17: the CEO may act as any branch manager ("يحل محل أي مدير فرع").
 */
import type { Role } from "@/lib/generated/prisma/enums";

export const SWITCH_COOKIE = "gs_act_as";

type Env = Record<string, string | undefined>;

/** "all" = any active user; "branch-managers" = branch managers only. */
export type SwitchScope = "all" | "branch-managers";

export function switcherUsernames(env: Env = process.env): string[] {
  return (env.ROLE_SWITCH_USERS ?? env.DEMO_ROLE_SWITCH ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function switchScope(user: { username: string; role: Role }, env: Env = process.env): SwitchScope | null {
  if (user.role === "ADMIN" && switcherUsernames(env).includes(user.username.toLowerCase())) return "all";
  if (user.role === "CEO") return "branch-managers";
  return null;
}

/** May someone with this scope act as that user? Checked on every request, not only on switch. */
export function mayActAs(scope: SwitchScope | null, target: { role: Role; isActive: boolean }): boolean {
  if (!scope || !target.isActive) return false;
  return scope === "all" || target.role === "BRANCH_MANAGER";
}
