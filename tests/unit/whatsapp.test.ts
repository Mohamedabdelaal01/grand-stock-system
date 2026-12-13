import { describe, expect, it } from "vitest";
import { TEMPLATE_LIST, TEMPLATES, paramCount, type WaTemplateDef } from "@/lib/notifications/whatsapp/templates";
import { lintTemplate, sanitizeParam } from "@/lib/notifications/whatsapp/lint";
import { maskPhone, normalizeWaPhone } from "@/lib/notifications/whatsapp/phone";
import { backoffAfter, classifyError, MAX_ATTEMPTS } from "@/domain/notifications/whatsapp/errors";
import { cairoDate, cairoMonthStart, inQuietHours, quietEnd, summaryDue } from "@/domain/notifications/whatsapp/quiet";
import { buildPayload, CloudDriver, LogDriver, redact } from "@/domain/notifications/whatsapp/driver";
import { assertWaBootConfig, waConfig } from "@/domain/notifications/whatsapp/config";
import { intentOf, verifySignature } from "@/domain/notifications/whatsapp/webhook";
import { createPayload, mapMetaStatus, syncGate } from "@/domain/notifications/whatsapp/sync";
import { defaultOn, EVENTS, eventsForRole, FACTORY_SAFE, type EventKey } from "@/domain/notifications/catalog";
import { createHmac } from "node:crypto";

describe("templates (Section 5)", () => {
  it("every template passes the linter", () => {
    const problems = TEMPLATE_LIST.flatMap(lintTemplate);
    expect(problems).toEqual([]);
  });

  it("every catalog event points at an existing template", () => {
    for (const [k, d] of Object.entries(EVENTS)) expect(TEMPLATES[d.template], k).toBeDefined();
  });

  it("names are unique and versioned", () => {
    const names = TEMPLATE_LIST.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => /_v\d+$/.test(n))).toBe(true);
  });

  const base: WaTemplateDef = { ...TEMPLATES.grand_production_status_v1 };
  const bad = (body: string, examples = ["a", "b"]) => lintTemplate({ ...base, body, examples });
  it("linter rejects a parameter at the start or end", () => {
    expect(bad("{{1}} طلب التصنيع حالته في المصنع بقت {{2}} التفاصيل في السيستم")).toContainEqual(expect.stringMatching(/starts/));
    expect(bad("طلب التصنيع رقم {{1}} حالته في المصنع بقت {{2}}.")).toContainEqual(expect.stringMatching(/ends/));
  });
  it("linter rejects adjacent parameters, too many parameters, emoji, URLs and long bodies", () => {
    expect(bad("طلب التصنيع رقم {{1}} {{2}} حالته اتغيرت في المصنع خلاص")).toContainEqual(expect.stringMatching(/two parameters/));
    expect(bad("طلب {{1}} بقى {{2}} خلاص")).toContainEqual(expect.stringMatching(/per 3 fixed words/));
    expect(bad("طلب التصنيع {{1}} حالته بقت {{2}} في المصنع 🎉")).toContainEqual(expect.stringMatching(/emoji/));
    expect(bad("طلب التصنيع {{1}} حالته بقت {{2}} شوف https://x.y")).toContainEqual(expect.stringMatching(/URL/));
    expect(bad(`طلب التصنيع {{1}} حالته بقت {{2}} ${"كلام ".repeat(120)}`)).toContainEqual(expect.stringMatching(/550/));
  });
  it("paramCount counts placeholders", () => {
    expect(paramCount(TEMPLATES.grand_daily_summary_v1.body)).toBe(6);
    expect(paramCount(TEMPLATES.grand_test_v1.body)).toBe(0);
  });
});

describe("sanitizeParam", () => {
  it("removes newlines/tabs, squeezes 4+ spaces, truncates at 60 and never sends empty", () => {
    expect(sanitizeParam("سطر\nتاني\tكمان")).toBe("سطر تاني كمان");
    expect(sanitizeParam("a      b")).toBe("a   b");
    const long = sanitizeParam("ك".repeat(80));
    expect(long.length).toBe(60);
    expect(long.endsWith("…")).toBe(true);
    expect(sanitizeParam("")).toBe("-");
    expect(sanitizeParam(null)).toBe("-");
    expect(sanitizeParam(5)).toBe("5");
  });
  it("never lets a phone number through", () => {
    expect(sanitizeParam("كلم 01095430679")).toBe("-");
    expect(sanitizeParam("٠١٠٩٥٤٣٠٦٧٩")).toBe("-");
    expect(sanitizeParam("+20 109 543 0679")).toBe("-");
  });
});

describe("phone normalization (Section 6)", () => {
  it("01… becomes 201… and is validated", () => {
    expect(normalizeWaPhone("01095430679")).toBe("201095430679");
    expect(normalizeWaPhone("٠١٠٩٥٤٣٠٦٧٩")).toBe("201095430679");
    expect(normalizeWaPhone("+20 109 543 0679")).toBe("201095430679");
    expect(normalizeWaPhone("00201095430679")).toBe("201095430679");
    expect(normalizeWaPhone("201295430679")).toBe("201295430679");
  });
  it("rejects landlines, wrong prefixes and short numbers", () => {
    expect(normalizeWaPhone("0223456789")).toBeNull();
    expect(normalizeWaPhone("01395430679")).toBeNull();
    expect(normalizeWaPhone("0109543067")).toBeNull();
    expect(normalizeWaPhone("")).toBeNull();
    expect(normalizeWaPhone(null)).toBeNull();
  });
  it("masks numbers for screens", () => {
    expect(maskPhone("201095430679")).toBe("0109•••0679");
  });
});

describe("error mapping and backoff", () => {
  it("classifies Meta codes", () => {
    for (const c of ["130429", "131056", "80007", "4", "80004"]) expect(classifyError(c)).toBe("retryable");
    for (const c of ["131026", "132000", "132001", "132016", "131008", "131009", "131047"]) expect(classifyError(c)).toBe("permanent");
    expect(classifyError("http_503", 503)).toBe("retryable");
    expect(classifyError("network")).toBe("retryable");
    expect(classifyError("999999")).toBe("retryable");
  });
  it("backs off 30s, 2m, 10m, 30m, 2h and stops after 6 attempts", () => {
    expect([1, 2, 3, 4, 5].map(backoffAfter)).toEqual([30, 120, 600, 1800, 7200]);
    expect(backoffAfter(MAX_ATTEMPTS)).toBeNull();
    expect(MAX_ATTEMPTS).toBe(6);
  });
});

describe("quiet hours (Africa/Cairo)", () => {
  // Winter: Cairo = UTC+2.
  const at = (iso: string) => new Date(iso);
  it("00:30-10:30 holds non-urgent messages", () => {
    expect(inQuietHours(at("2026-12-13T22:29:00Z"), "00:30-10:30")).toBe(false); // 00:29 Cairo
    expect(inQuietHours(at("2026-12-13T22:30:00Z"), "00:30-10:30")).toBe(true); // 00:30
    expect(inQuietHours(at("2026-12-14T08:29:00Z"), "00:30-10:30")).toBe(true); // 10:29
    expect(inQuietHours(at("2026-12-14T08:30:00Z"), "00:30-10:30")).toBe(false); // 10:30
  });
  it("quietEnd is 10:30 Cairo the same morning", () => {
    expect(quietEnd(at("2026-12-13T23:00:00Z"), "00:30-10:30").toISOString()).toBe("2026-12-14T08:30:00.000Z");
    const outside = at("2026-12-14T12:00:00Z");
    expect(quietEnd(outside, "00:30-10:30")).toBe(outside);
  });
  it("windows can cross midnight", () => {
    expect(inQuietHours(at("2026-12-13T21:00:00Z"), "22:00-07:00")).toBe(true); // 23:00
    expect(quietEnd(at("2026-12-13T21:00:00Z"), "22:00-07:00").toISOString()).toBe("2026-12-14T05:00:00.000Z");
    expect(inQuietHours(at("2026-12-13T21:00:00Z"), "off")).toBe(false);
  });
  it("summary time, Cairo date and month start", () => {
    expect(summaryDue(at("2026-12-14T08:44:00Z"), "10:45")).toBe(false);
    expect(summaryDue(at("2026-12-14T08:45:00Z"), "10:45")).toBe(true);
    expect(cairoDate(at("2026-12-13T22:30:00Z"))).toBe("2026-12-14");
    expect(cairoMonthStart(at("2026-12-13T10:00:00Z")).toISOString()).toBe("2026-11-30T22:00:00.000Z");
  });
});

describe("drivers (Section 2)", () => {
  const msg = { to: "201095430679", template: "grand_production_status_v1", lang: "ar", params: ["PRQ-1", "جاهز"], buttonPath: "production/x" };
  it("builds the template payload with body params and the URL button", () => {
    const p = buildPayload(msg);
    expect(p.template.name).toBe("grand_production_status_v1");
    expect(p.template.components).toEqual([
      { type: "body", parameters: [{ type: "text", text: "PRQ-1" }, { type: "text", text: "جاهز" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "production/x" }] },
    ]);
  });
  it("log driver never calls the network", async () => {
    const r = await new LogDriver().send(msg);
    expect(r.ok).toBe(true);
  });
  it("cloud driver posts to the graph URL and returns the wamid", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ messages: [{ id: "wamid.X" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await new CloudDriver({ graphVersion: "v26.0", phoneNumberId: "123", accessToken: "EAAtokentokentokentokentoken" }, f).send(msg);
    expect(r).toEqual({ ok: true, wamid: "wamid.X" });
    expect(seen!.url).toBe("https://graph.facebook.com/v26.0/123/messages");
  });
  it("cloud driver maps errors and never leaks the token", async () => {
    const token = "EAAsecretsecretsecretsecretsecret";
    const f = (async () => new Response(JSON.stringify({ error: { code: 131026, message: `bad ${token}` } }), { status: 400 })) as unknown as typeof fetch;
    const r = await new CloudDriver({ graphVersion: "v26.0", phoneNumberId: "1", accessToken: token }, f).send(msg);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("131026");
      expect(r.message).not.toContain(token);
    }
    const net = (async () => {
      throw new Error(`connect failed Bearer ${token}`);
    }) as unknown as typeof fetch;
    const r2 = await new CloudDriver({ graphVersion: "v26.0", phoneNumberId: "1", accessToken: token }, net).send(msg);
    expect(!r2.ok && r2.code).toBe("network");
    expect(JSON.stringify(r2)).not.toContain(token);
    expect(redact(`x ${token} y`)).toBe("x [redacted] y");
  });
});

describe("config and boot check (Section 9)", () => {
  it("defaults from config/company.ts", () => {
    const c = waConfig({} as NodeJS.ProcessEnv);
    expect(c).toMatchObject({ enabled: false, driver: "log", graphVersion: "v26.0", ceoMode: "summary", dailySummaryTime: "10:45", quietHours: "00:30-10:30", coalesceWindowSeconds: 90, coalesceMinEvents: 4, monthlyLimit: 20000 });
  });
  it("enabled + cloud without Meta variables fails fast; log driver does not", () => {
    expect(() => assertWaBootConfig({ WHATSAPP_ENABLED: "true", WHATSAPP_DRIVER: "cloud" } as unknown as NodeJS.ProcessEnv)).toThrow(/WHATSAPP_ACCESS_TOKEN/);
    expect(() => assertWaBootConfig({ WHATSAPP_ENABLED: "true", WHATSAPP_DRIVER: "log" } as unknown as NodeJS.ProcessEnv)).not.toThrow();
  });
});

describe("webhook helpers (Section 7)", () => {
  it("verifies X-Hub-Signature-256", () => {
    const body = '{"a":1}';
    const sig = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
    expect(verifySignature(body, sig, "s3cret")).toBe(true);
    expect(verifySignature(body + " ", sig, "s3cret")).toBe(false);
    expect(verifySignature(body, sig, "other")).toBe(false);
    expect(verifySignature(body, null, "s3cret")).toBe(false);
    expect(verifySignature(body, sig, undefined)).toBe(false);
    expect(verifySignature(body, "sha256=zz", "s3cret")).toBe(false);
  });
  it("only the stop / start words are understood", () => {
    expect(intentOf("وقف")).toBe("stop");
    expect(intentOf(" STOP ")).toBe("stop");
    expect(intentOf("شغّل")).toBe("start");
    expect(intentOf("start")).toBe("start");
    expect(intentOf("وقف الحجز بتاع عقد 5")).toBe("other");
    expect(intentOf("اعتمد الجرد")).toBe("other");
    expect(intentOf(null)).toBe("other");
  });
});

describe("template sync gate (A4)", () => {
  const deps = (ok: boolean) => ({
    resolveCname: async () => (ok ? ["x.up.railway.app"] : []),
    fetch: (async () => new Response(JSON.stringify({ ok: true, app: "grand-stock", build: "abc" }), { status: ok ? 200 : 404 })) as unknown as typeof fetch,
    expectedBuild: async () => "abc",
    now: () => new Date(),
  });
  it("refuses while APP_URL is the railway address", async () => {
    const g = await syncGate({ APP_URL: "https://web-production-7dbdf98d.up.railway.app" } as unknown as NodeJS.ProcessEnv, deps(true));
    expect(g.ok).toBe(false);
    expect(g.reasons.map((r) => r.en).join(" ")).toMatch(/railway/);
  });
  it("refuses when APP_URL is another host or http", async () => {
    expect((await syncGate({ APP_URL: "https://grandfurnitureeg.com" } as unknown as NodeJS.ProcessEnv, deps(true))).ok).toBe(false);
    expect((await syncGate({ APP_URL: "http://stock.grandfurnitureeg.com" } as unknown as NodeJS.ProcessEnv, deps(true))).ok).toBe(false);
  });
  it("refuses when the domain check fails, passes when everything is right", async () => {
    const env = { APP_URL: "https://stock.grandfurnitureeg.com" } as unknown as NodeJS.ProcessEnv;
    expect((await syncGate(env, deps(false))).ok).toBe(false);
    expect((await syncGate(env, deps(true))).ok).toBe(true);
  });
  it("create payload uses the APP_URL origin for the button and Meta statuses map", () => {
    const p = createPayload(TEMPLATES.grand_hold_approved_v1, "https://stock.grandfurnitureeg.com");
    expect(JSON.stringify(p)).toContain("https://stock.grandfurnitureeg.com/{{1}}");
    expect(p.components[0]).toMatchObject({ type: "BODY", example: { body_text: [TEMPLATES.grand_hold_approved_v1.examples] } });
    expect(mapMetaStatus("APPROVED")).toBe("APPROVED");
    expect(mapMetaStatus("in_appeal")).toBe("PENDING");
    expect(mapMetaStatus("PAUSED")).toBe("PAUSED");
  });
});

describe("event catalog and privacy (Section 4)", () => {
  it("roles see only their events; CEO sees all", () => {
    expect(eventsForRole("COUNTER")).toEqual(["count.session_assigned"]);
    expect(eventsForRole("CEO").length).toBe(Object.keys(EVENTS).length);
    expect(defaultOn("BRANCH_MANAGER", "summary.daily")).toBe(false);
    expect(defaultOn("CEO", "summary.daily")).toBe(true);
  });
  it("factory events never carry a customer name in the template examples", () => {
    for (const k of FACTORY_SAFE) {
      const t = TEMPLATES[EVENTS[k as EventKey].template];
      expect(t.body).not.toMatch(/العميل \{\{/);
    }
  });
});
