import { hostOf, isRailwayHost } from "./urls";

/** Paths answered on any host: Railway's healthcheck and Meta's webhook callbacks. */
const EXCLUDED = [/^\/api\/health(\/|$)/, /^\/api\/webhooks(\/|$)/];

/**
 * Phase A redirect: a request that reached the Railway-provided address is sent (308) to the
 * same path on APP_URL. Only when DOMAIN_REDIRECT_ENABLED=true, never for the excluded paths,
 * and never when APP_URL itself is still a Railway address (that would loop).
 */
export function railwayRedirect(o: { host: string | null; pathname: string; search: string; appUrl: string | undefined; enabled: boolean }): string | null {
  if (!o.enabled || !o.host || !o.appUrl) return null;
  if (!isRailwayHost(o.host)) return null;
  if (EXCLUDED.some((r) => r.test(o.pathname))) return null;
  const target = new URL(o.appUrl);
  if (isRailwayHost(target.host) || hostOf(target.host) === hostOf(o.host)) return null;
  return `${target.origin}${o.pathname}${o.search}`;
}
