import { prisma } from "@/lib/db";
import { TEMPLATE_LIST, type WaTemplateDef } from "@/lib/notifications/whatsapp/templates";
import { checkDomain, type CheckDeps, type DomainCheckResult, defaultCheckDeps } from "@/domain/site/check";
import { appOrigin, hostOf, isRailwayHost, productionDomain } from "@/domain/site/urls";
import type { WaConfig } from "./config";
import { redact } from "./driver";

/**
 * Follow-up 02, Section 5 + Phase A (A4). `pnpm wa:templates:sync` and the admin "زامن القوالب"
 * button. Templates carry the button URL https://<APP_URL host>/{{1}}, and Meta locks the URL
 * once a template is approved, so syncing is refused unless APP_URL is the production domain
 * and the domain check passes. There is no override flag.
 */
export interface GateResult {
  ok: boolean;
  reasons: { ar: string; en: string }[];
  check?: DomainCheckResult;
}

export async function syncGate(env: NodeJS.ProcessEnv = process.env, deps: CheckDeps = defaultCheckDeps()): Promise<GateResult> {
  const reasons: GateResult["reasons"] = [];
  const domain = productionDomain(env);
  const host = env.APP_URL ? hostOf(env.APP_URL) : "";
  if (!env.APP_URL || !env.APP_URL.startsWith("https://")) reasons.push({ ar: "APP_URL لازم يبدأ بـ https://", en: "APP_URL must be https://" });
  if (host !== domain) reasons.push({ ar: `APP_URL (${host || "فاضي"}) مش هو دومين السيستم ${domain}`, en: `APP_URL host (${host || "empty"}) is not PRODUCTION_DOMAIN ${domain}` });
  if (isRailwayHost(host)) reasons.push({ ar: "APP_URL لسه على رابط Railway المؤقت", en: "APP_URL is still the *.up.railway.app address" });
  let check: DomainCheckResult | undefined;
  if (!reasons.length) {
    check = await checkDomain(domain, deps);
    if (!check.ok) reasons.push({ ar: "فحص الدومين فشل — شغّل pnpm domain:check وصلّح المشكلة الأول", en: "Domain check failed — run pnpm domain:check first" });
  }
  return { ok: reasons.length === 0, reasons, check };
}

interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  rejected_reason?: string;
}

const STATUS_MAP: Record<string, "PENDING" | "APPROVED" | "REJECTED" | "PAUSED" | "DISABLED"> = {
  APPROVED: "APPROVED",
  PENDING: "PENDING",
  IN_APPEAL: "PENDING",
  PENDING_DELETION: "DISABLED",
  REJECTED: "REJECTED",
  PAUSED: "PAUSED",
  DISABLED: "DISABLED",
  DELETED: "DISABLED",
  LIMIT_EXCEEDED: "REJECTED",
};
export const mapMetaStatus = (s: string) => STATUS_MAP[s.toUpperCase()] ?? "PENDING";

/** The create payload Meta expects for one template (body examples, footer, one URL button). */
export function createPayload(t: WaTemplateDef, origin: string) {
  const components: unknown[] = [
    { type: "BODY", text: t.body, ...(t.examples.length ? { example: { body_text: [t.examples] } } : {}) },
    { type: "FOOTER", text: t.footer },
  ];
  if (t.button) components.push({ type: "BUTTONS", buttons: [{ type: "URL", text: t.button.text, url: `${origin}/{{1}}`, example: [`${origin}/${t.button.example}`] }] });
  return { name: t.name, language: t.lang, category: t.category, components };
}

/** Make sure every template in code has a row (DRAFT until synced). */
export async function ensureTemplateRows() {
  for (const t of TEMPLATE_LIST) {
    await prisma.whatsappTemplate.upsert({
      where: { name: t.name },
      create: { name: t.name, version: t.version, lang: t.lang, category: t.category, body: t.body },
      update: {},
    });
  }
}

export interface SyncReport {
  created: string[];
  updated: { name: string; status: string }[];
  errors: { name: string; message: string }[];
}

export async function syncTemplates(cfg: WaConfig, env: NodeJS.ProcessEnv = process.env, f: typeof fetch = fetch): Promise<SyncReport> {
  if (!cfg.wabaId || !cfg.accessToken) throw new Error("WHATSAPP_WABA_ID / WHATSAPP_ACCESS_TOKEN ناقصين | missing");
  const base = `https://graph.facebook.com/${cfg.graphVersion}/${cfg.wabaId}/message_templates`;
  const headers = { authorization: `Bearer ${cfg.accessToken}`, "content-type": "application/json" };
  const report: SyncReport = { created: [], updated: [], errors: [] };
  await ensureTemplateRows();

  // Read every page of what Meta has.
  const remote = new Map<string, MetaTemplate>();
  let url: string | null = `${base}?fields=id,name,language,status,rejected_reason&limit=100`;
  for (let i = 0; url && i < 50; i++) {
    const r: Response = await f(url, { headers, signal: AbortSignal.timeout(20_000) });
    const j = (await r.json().catch(() => ({}))) as { data?: MetaTemplate[]; paging?: { next?: string }; error?: { message?: string } };
    if (!r.ok) throw new Error(redact(`Meta ${r.status}: ${j.error?.message ?? "error"}`, cfg.accessToken));
    for (const t of j.data ?? []) remote.set(`${t.name}|${t.language}`, t);
    url = j.paging?.next ?? null;
  }

  const origin = appOrigin(env);
  for (const t of TEMPLATE_LIST) {
    const have = remote.get(`${t.name}|${t.lang}`);
    if (have) {
      // Never edit an existing template (an approved one keeps its URL); only read its status.
      const status = mapMetaStatus(have.status);
      await prisma.whatsappTemplate.update({
        where: { name: t.name },
        data: { status, metaTemplateId: have.id, rejectedReason: have.rejected_reason && have.rejected_reason !== "NONE" ? have.rejected_reason : null, lastSyncedAt: new Date() },
      });
      report.updated.push({ name: t.name, status });
      continue;
    }
    const r = await f(base, { method: "POST", headers, body: JSON.stringify(createPayload(t, origin)), signal: AbortSignal.timeout(20_000) });
    const j = (await r.json().catch(() => ({}))) as { id?: string; status?: string; error?: { message?: string; error_user_msg?: string } };
    if (!r.ok || !j.id) {
      const message = redact(j.error?.error_user_msg ?? j.error?.message ?? `HTTP ${r.status}`, cfg.accessToken);
      report.errors.push({ name: t.name, message });
      await prisma.whatsappTemplate.update({ where: { name: t.name }, data: { rejectedReason: message.slice(0, 500), lastSyncedAt: new Date() } });
      continue;
    }
    await prisma.whatsappTemplate.update({
      where: { name: t.name },
      data: { status: mapMetaStatus(j.status ?? "PENDING"), metaTemplateId: j.id, rejectedReason: null, lastSyncedAt: new Date() },
    });
    report.created.push(t.name);
  }
  return report;
}

/** Webhook "message_template_status_update": keep the local status in step with Meta. */
export async function applyTemplateStatus(name: string, event: string, reason?: string | null) {
  await prisma.whatsappTemplate.updateMany({
    where: { name },
    data: { status: mapMetaStatus(event), rejectedReason: reason && reason !== "NONE" ? reason : null, lastSyncedAt: new Date() },
  });
}
