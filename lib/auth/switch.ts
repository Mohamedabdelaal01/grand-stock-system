/**
 * Demo only (owner 2026-12-16): one test account (DEMO_ROLE_SWITCH, e.g. "nour") may act as any
 * other user, so every role and branch can be tried from one login. The choice is a cookie holding
 * the target user's id; the session stays the tester's own. Never on the production domain.
 */
export const SWITCH_COOKIE = "gs_act_as";
export const PRODUCTION_HOST = "stock.grandfurnitureeg.com";

type Env = Record<string, string | undefined>;

export function switcherUsernames(env: Env = process.env): string[] {
  let host = "";
  try {
    host = new URL(env.APP_URL ?? "").host;
  } catch {
    host = "";
  }
  if (host === PRODUCTION_HOST) return [];
  return (env.DEMO_ROLE_SWITCH ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function canSwitch(username: string, env: Env = process.env) {
  return switcherUsernames(env).includes(username.toLowerCase());
}
