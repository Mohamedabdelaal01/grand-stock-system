import type { Actor } from "@/domain/core/actor";
import { assertCan } from "@/lib/permissions";
import { audit } from "@/domain/core/audit";
import { withTx } from "@/lib/db";
import { checkDomain, lastDomainCheck, saveDomainCheck, type DomainCheckResult } from "./check";
import { appUrlIsProductionDomain, hostOf, isRailwayHost, productionDomain } from "./urls";

export interface DomainStatus {
  domain: string;
  appUrl: string;
  appUrlIsDomain: boolean;
  redirectEnabled: boolean;
  last: DomainCheckResult | null;
  problems: string[];
}

/** What the admin "الدومين" card and the red banner show. Problems only count in production. */
export async function domainStatus(env: NodeJS.ProcessEnv = process.env, last?: DomainCheckResult | null): Promise<DomainStatus> {
  const l = last === undefined ? await lastDomainCheck() : last;
  const appUrl = env.APP_URL ?? "";
  const problems: string[] = [];
  if (env.NODE_ENV === "production") {
    if (appUrl && isRailwayHost(hostOf(appUrl))) problems.push("السيستم لسه شغال على عنوان Railway المؤقت مش على دومين الشركة");
    if (l && !l.ok) problems.push("آخر فحص للدومين فشل");
  }
  return {
    domain: productionDomain(env),
    appUrl,
    appUrlIsDomain: appUrlIsProductionDomain(env),
    redirectEnabled: env.DOMAIN_REDIRECT_ENABLED === "true",
    last: l,
    problems,
  };
}

/** "افحص دلوقتي" on the admin page. */
export async function runDomainCheckNow(actor: Actor): Promise<DomainCheckResult> {
  assertCan(actor, "admin.settings", "فحص الدومين للأدمن بس");
  const r = await checkDomain();
  await saveDomainCheck(r);
  await withTx((tx) => audit(tx, actor, "domain.check", "app_setting", null, null, { ok: r.ok, domain: r.domain }));
  return r;
}

/** Housekeeping: run the check once a day (only once APP_URL is the production domain). */
export async function dailyDomainCheck(now = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!appUrlIsProductionDomain(env)) return false;
  const last = await lastDomainCheck();
  if (last && now.getTime() - new Date(last.at).getTime() < 23 * 3600_000) return false;
  await saveDomainCheck(await checkDomain());
  return true;
}
