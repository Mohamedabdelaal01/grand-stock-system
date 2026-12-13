import { deployment } from "@/config/company";

/** The configured production domain (PRODUCTION_DOMAIN overrides config/company.ts). */
export function productionDomain(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PRODUCTION_DOMAIN || deployment.productionDomain).trim().toLowerCase();
}

/** Host of a URL or Host header, lower case, without port. */
export function hostOf(urlOrHost: string): string {
  const raw = urlOrHost.includes("://") ? new URL(urlOrHost).host : urlOrHost;
  return raw.split(",")[0]!.trim().toLowerCase().replace(/:\d+$/, "");
}

export const isRailwayHost = (host: string) => hostOf(host).endsWith(".up.railway.app");

/** The app's own origin, always from APP_URL (never from the request host). */
export function appOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return new URL(env.APP_URL || "http://localhost:3000").origin;
}

/** Absolute URL for a path inside the app, built from APP_URL only. */
export function appUrl(path = "/", env: NodeJS.ProcessEnv = process.env): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${appOrigin(env)}${p}`;
}

/** True when APP_URL already points at the production domain over https. */
export function appUrlIsProductionDomain(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.APP_URL) return false;
  const u = new URL(env.APP_URL);
  return u.protocol === "https:" && u.host.toLowerCase() === productionDomain(env) && !isRailwayHost(u.host);
}
