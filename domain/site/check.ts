import { resolveCname } from "node:dns/promises";
import { prisma } from "@/lib/db";
import { APP_NAME, buildId } from "./build";
import { productionDomain } from "./urls";

export type CheckStep = "dns" | "https" | "same_app";
export interface StepResult {
  step: CheckStep;
  ok: boolean;
  ar: string;
  en: string;
}
export interface DomainCheckResult {
  ok: boolean;
  domain: string;
  at: string;
  steps: StepResult[];
}

export interface CheckDeps {
  resolveCname: (host: string) => Promise<string[]>;
  fetch: typeof fetch;
  /** The build the domain must serve; null when it cannot be known (the build step is skipped). */
  expectedBuild: () => Promise<string | null>;
  now: () => Date;
}

/** Build the domain must serve: the web service's own health (private URL) or this deployment's commit. */
export async function expectedBuildFromEnv(env: NodeJS.ProcessEnv = process.env, f: typeof fetch = fetch): Promise<string | null> {
  if (env.DOMAIN_CHECK_ORIGIN_URL) {
    try {
      const r = await f(`${env.DOMAIN_CHECK_ORIGIN_URL.replace(/\/$/, "")}/api/health`, { signal: AbortSignal.timeout(8000) });
      const j = (await r.json()) as { build?: string };
      if (j.build) return j.build;
    } catch {
      // fall back to this process's own build
    }
  }
  return env.RAILWAY_GIT_COMMIT_SHA ? buildId(env) : null;
}

export const defaultCheckDeps = (): CheckDeps => ({ resolveCname, fetch, expectedBuild: () => expectedBuildFromEnv(), now: () => new Date() });

/**
 * `pnpm domain:check` (Phase A): the subdomain has a CNAME, https://<domain>/api/health answers 200
 * with a valid certificate, and it is this system's deployment. Each step has an Arabic and an
 * English line. Never touches DNS; it only reads.
 */
export async function checkDomain(domain = productionDomain(), deps: CheckDeps = defaultCheckDeps()): Promise<DomainCheckResult> {
  const steps: StepResult[] = [];
  const at = deps.now().toISOString();

  try {
    const targets = await deps.resolveCname(domain);
    steps.push(
      targets.length
        ? { step: "dns", ok: true, ar: `سجل CNAME موجود ويشاور على ${targets[0]}`, en: `CNAME found: ${targets[0]}` }
        : { step: "dns", ok: false, ar: `مفيش سجل CNAME لـ ${domain}`, en: `No CNAME record for ${domain}` },
    );
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "ERROR";
    steps.push({ step: "dns", ok: false, ar: `مفيش سجل CNAME لـ ${domain} (${code}) — ضيف السجل من إعدادات الدومين`, en: `No CNAME record for ${domain} (${code})` });
  }

  type Health = { ok?: boolean; app?: string; build?: string };
  let health = null as Health | null;
  try {
    const r = await deps.fetch(`https://${domain}/api/health`, { redirect: "manual", signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (r.status === 200) {
      health = (await r.json().catch(() => null)) as Health | null;
      steps.push({ step: "https", ok: true, ar: "الموقع بيفتح بـ https والشهادة سليمة", en: "HTTPS ok, certificate valid, /api/health 200" });
    } else {
      steps.push({ step: "https", ok: false, ar: `الموقع رد بكود ${r.status} بدل 200`, en: `/api/health answered ${r.status} instead of 200` });
    }
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name;
    steps.push({ step: "https", ok: false, ar: `الموقع مش بيفتح بـ https (${cause}) — استنى Railway يطلّع الشهادة`, en: `HTTPS request failed (${cause})` });
  }

  if (!health) {
    steps.push({ step: "same_app", ok: false, ar: "مقدرناش نتأكد إن الدومين بيفتح السيستم ده", en: "Could not confirm the domain serves this system" });
  } else if (health.app !== APP_NAME) {
    steps.push({ step: "same_app", ok: false, ar: "الدومين بيفتح موقع تاني مش السيستم", en: "The domain serves a different site" });
  } else {
    const expected = await deps.expectedBuild();
    if (expected && health.build !== expected) {
      steps.push({ step: "same_app", ok: false, ar: `الدومين بيفتح نسخة تانية من السيستم (${health.build} بدل ${expected})`, en: `Build mismatch: ${health.build} instead of ${expected}` });
    } else {
      steps.push({ step: "same_app", ok: true, ar: "الدومين بيفتح نفس النسخة الشغالة من السيستم", en: `Same deployment (${health.build ?? "?"})` });
    }
  }

  return { ok: steps.every((s) => s.ok), domain, at, steps };
}

const KEY = "domain_check";

export async function saveDomainCheck(r: DomainCheckResult) {
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: r as never }, update: { value: r as never } });
}

export async function lastDomainCheck(): Promise<DomainCheckResult | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  return (row?.value as DomainCheckResult | undefined) ?? null;
}
