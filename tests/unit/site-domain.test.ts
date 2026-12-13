import { describe, expect, it } from "vitest";
import { ResponseCookies } from "next/dist/compiled/@edge-runtime/cookies";
import { appUrl, appUrlIsProductionDomain, hostOf, isRailwayHost, productionDomain } from "@/domain/site/urls";
import { railwayRedirect } from "@/domain/site/redirect";
import { checkDomain, expectedBuildFromEnv, type CheckDeps } from "@/domain/site/check";
import { domainStatus } from "@/domain/site/status";
import { buildId } from "@/domain/site/build";
import { qrPayload } from "@/domain/stock/qr";
import { parseScan } from "@/domain/contracts/delivery";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/tokens";

const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
const PROD = "https://stock.grandfurnitureeg.com";
const RW = "web-production-7dbdf98d.up.railway.app";

describe("URL builder", () => {
  it("always uses APP_URL, never a request host", () => {
    expect(appUrl("/contracts/1", env({ APP_URL: `${PROD}/` }))).toBe(`${PROD}/contracts/1`);
    expect(appUrl("inbox", env({ APP_URL: "http://localhost:3000" }))).toBe("http://localhost:3000/inbox");
  });
  it("knows the production domain and Railway hosts", () => {
    expect(productionDomain(env({}))).toBe("stock.grandfurnitureeg.com");
    expect(productionDomain(env({ PRODUCTION_DOMAIN: "Sys.Example.com " }))).toBe("sys.example.com");
    expect(isRailwayHost(`${RW}:443`)).toBe(true);
    expect(isRailwayHost("stock.grandfurnitureeg.com")).toBe(false);
    expect(hostOf("https://A.b.com:8443/x")).toBe("a.b.com");
    expect(appUrlIsProductionDomain(env({ APP_URL: PROD }))).toBe(true);
    expect(appUrlIsProductionDomain(env({ APP_URL: `http://stock.grandfurnitureeg.com` }))).toBe(false);
    expect(appUrlIsProductionDomain(env({ APP_URL: `https://${RW}` }))).toBe(false);
    expect(appUrlIsProductionDomain(env({}))).toBe(false);
  });
});

describe("Railway → domain redirect", () => {
  const base = { host: RW, pathname: "/contracts/9", search: "?a=1", appUrl: PROD, enabled: true };
  it("308s the Railway host to the same path on APP_URL", () => {
    expect(railwayRedirect(base)).toBe(`${PROD}/contracts/9?a=1`);
    expect(railwayRedirect({ ...base, host: `${RW}:443` })).toBe(`${PROD}/contracts/9?a=1`);
  });
  it("leaves health and webhook paths alone", () => {
    for (const p of ["/api/health", "/api/health/backups", "/api/webhooks/whatsapp"]) expect(railwayRedirect({ ...base, pathname: p })).toBeNull();
    expect(railwayRedirect({ ...base, pathname: "/api/healthy" })).toBe(`${PROD}/api/healthy?a=1`);
  });
  it("does nothing when disabled, on the domain itself, or while APP_URL is still Railway", () => {
    expect(railwayRedirect({ ...base, enabled: false })).toBeNull();
    expect(railwayRedirect({ ...base, host: "stock.grandfurnitureeg.com" })).toBeNull();
    expect(railwayRedirect({ ...base, appUrl: `https://${RW}` })).toBeNull();
    expect(railwayRedirect({ ...base, host: null })).toBeNull();
    expect(railwayRedirect({ ...base, appUrl: undefined })).toBeNull();
  });
});

describe("session cookie", () => {
  it("is host-only: no Domain attribute, so the Shopify store on the parent domain never gets it", () => {
    const opts = sessionCookieOptions(new Date("2027-01-01T00:00:00Z"), true);
    expect(opts).not.toHaveProperty("domain");
    const headers = new Headers();
    new ResponseCookies(headers).set(SESSION_COOKIE, "token", opts);
    const header = headers.get("set-cookie")!;
    expect(header).toMatch(/^gs_session=token/);
    expect(header).not.toMatch(/domain=/i);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Secure/i);
    expect(header).toMatch(/SameSite=lax/i);
  });
});

describe("QR labels", () => {
  const token = "3f2a1c9e-1b2c-4d5e-8f90-123456789abc";
  it("encode no URL", () => {
    const p = qrPayload("U-000123", token);
    expect(p).toBe(`GRAND:U-000123:${token}`);
    expect(p).not.toMatch(/https?:|\//);
  });
  it("scan in both the new and the old (URL) format", () => {
    expect(parseScan(`GRAND:U-000123:${token}`)).toEqual({ token });
    expect(parseScan(`grand:u-000123:${token.toUpperCase()}`)).toEqual({ token });
    expect(parseScan(`https://web-production-1.up.railway.app/u/${token}`)).toEqual({ token });
    expect(parseScan(`https://stock.grandfurnitureeg.com/u/${token}`)).toEqual({ token });
    expect(parseScan("U-000123")).toEqual({ serial: "U-000123" });
    expect(parseScan("١٢٣")).toEqual({ serial: "U-000123" });
  });
});

describe("domain:check", () => {
  const health = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const deps = (o: Partial<CheckDeps> = {}): CheckDeps => ({
    resolveCname: async () => ["abc123.up.railway.app"],
    fetch: health({ ok: true, app: "grand-stock", build: "7efb530adcb0" }) as unknown as typeof fetch,
    expectedBuild: async () => "7efb530adcb0",
    now: () => new Date("2026-12-14T08:00:00Z"),
    ...o,
  });
  it("passes when DNS, HTTPS and the deployment all match", async () => {
    const r = await checkDomain("stock.grandfurnitureeg.com", deps());
    expect(r.ok).toBe(true);
    expect(r.steps.map((s) => [s.step, s.ok])).toEqual([["dns", true], ["https", true], ["same_app", true]]);
    expect(r.steps.every((s) => s.ar && s.en)).toBe(true);
  });
  it("fails on a missing CNAME", async () => {
    const r = await checkDomain("stock.grandfurnitureeg.com", deps({ resolveCname: async () => Promise.reject(Object.assign(new Error("x"), { code: "ENODATA" })) }));
    expect(r.ok).toBe(false);
    expect(r.steps[0]).toMatchObject({ step: "dns", ok: false });
    expect(r.steps[0]!.en).toContain("ENODATA");
  });
  it("fails on an empty CNAME answer", async () => {
    expect((await checkDomain("d", deps({ resolveCname: async () => [] }))).steps[0]!.ok).toBe(false);
  });
  it("fails when HTTPS is not ready (certificate / connection)", async () => {
    const tls = async () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "CERT_HAS_EXPIRED" } }));
    const r = await checkDomain("d", deps({ fetch: tls as unknown as typeof fetch }));
    expect(r.ok).toBe(false);
    expect(r.steps[1]).toMatchObject({ step: "https", ok: false });
    expect(r.steps[1]!.en).toContain("CERT_HAS_EXPIRED");
    expect(r.steps[2]!.ok).toBe(false);
  });
  it("fails on a non-200 answer", async () => {
    const r = await checkDomain("d", deps({ fetch: health({ ok: false }, 503) as unknown as typeof fetch }));
    expect(r.steps[1]).toMatchObject({ ok: false });
    expect(r.steps[1]!.en).toContain("503");
  });
  it("fails when the domain serves another site (e.g. the shop)", async () => {
    const r = await checkDomain("d", deps({ fetch: health({ ok: true }) as unknown as typeof fetch }));
    expect(r.steps[2]).toMatchObject({ step: "same_app", ok: false });
  });
  it("fails on a different build", async () => {
    const r = await checkDomain("d", deps({ expectedBuild: async () => "999" }));
    expect(r.steps[2]).toMatchObject({ step: "same_app", ok: false });
    expect(r.ok).toBe(false);
  });
  it("skips the build comparison when the expected build is unknown", async () => {
    expect((await checkDomain("d", deps({ expectedBuild: async () => null }))).ok).toBe(true);
  });
  it("takes the expected build from the web service or this deployment", async () => {
    const f = (async () => new Response(JSON.stringify({ build: "fromweb" }))) as unknown as typeof fetch;
    expect(await expectedBuildFromEnv(env({ DOMAIN_CHECK_ORIGIN_URL: "http://web.railway.internal:3000" }), f)).toBe("fromweb");
    const down = (async () => Promise.reject(new Error("down"))) as unknown as typeof fetch;
    expect(await expectedBuildFromEnv(env({ DOMAIN_CHECK_ORIGIN_URL: "http://x", RAILWAY_GIT_COMMIT_SHA: "abcdef1234567890" }), down)).toBe("abcdef123456");
    expect(await expectedBuildFromEnv(env({}))).toBeNull();
    expect(buildId(env({}))).toBe("dev");
  });
});

describe("domain status (banner + admin card)", () => {
  const failed = { ok: false, domain: "stock.grandfurnitureeg.com", at: "2026-12-14T08:00:00Z", steps: [] };
  it("flags a Railway APP_URL and a failed check, in production only", async () => {
    const s = await domainStatus(env({ NODE_ENV: "production", APP_URL: `https://${RW}` }), failed);
    expect(s.problems).toHaveLength(2);
    expect(s.appUrlIsDomain).toBe(false);
    expect((await domainStatus(env({ NODE_ENV: "development", APP_URL: `https://${RW}` }), failed)).problems).toEqual([]);
  });
  it("is clean on the domain with a passing check", async () => {
    const s = await domainStatus(env({ NODE_ENV: "production", APP_URL: PROD, DOMAIN_REDIRECT_ENABLED: "true" }), { ...failed, ok: true });
    expect(s).toMatchObject({ problems: [], appUrlIsDomain: true, redirectEnabled: true });
  });
});
