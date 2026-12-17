import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { cancelContract, createContractRequest, decideReservation } from "@/domain/contracts/service";
import { notify } from "@/domain/notifications/notify";
import { waConfig, type WaConfig } from "@/domain/notifications/whatsapp/config";
import type { SendResult, WaMessage, WhatsAppDriver } from "@/domain/notifications/whatsapp/driver";
import { LogDriver } from "@/domain/notifications/whatsapp/driver";
import { claimDue, heartbeat, queueDailySummary, sendClaimed, tick as tickAll, TEMPLATE_WAIT_MS } from "@/domain/notifications/whatsapp/worker";
import { cairoParts, cairoWallToUtc } from "@/domain/notifications/whatsapp/quiet";
import { handleWebhook, REPLY_AUTO, REPLY_STOPPED, verifySignature } from "@/domain/notifications/whatsapp/webhook";
import { ensureTemplateRows } from "@/domain/notifications/whatsapp/sync";
import { addUnits, makeUser as makeAnyUser, makeVariant, rid, inDays } from "../helpers/fixtures";

/** Users made by this file: the worker passes below only touch their rows, never other files' data. */
const mine: string[] = [];
async function makeUser(...args: Parameters<typeof makeAnyUser>) {
  const a = await makeAnyUser(...args);
  mine.push(a.id);
  return a;
}
const tick = (driver: Parameters<typeof tickAll>[0], now?: Date, c?: WaConfig) => tickAll(driver, now, c, mine);

let sales: Actor, manager: Actor, wh: Actor, factory: Actor, ceo: Actor, quietManager: Actor;
const prev = process.env.WHATSAPP_ENABLED;

async function optIn(a: Actor, extra: Record<string, unknown> = {}) {
  await prisma.user.update({ where: { id: a.id }, data: { whatsappAllowed: true, whatsappOptIn: true, whatsappOptInAt: new Date(), ...extra } });
}

/** A config with quiet hours off and the env's other defaults, so tests do not depend on the clock. */
const cfg = (over: Partial<WaConfig> = {}): WaConfig => ({ ...waConfig(), enabled: true, driver: "log", quietHours: "off", ...over });
const soon = () => new Date(Date.now() + 2000);
/** Send everything already queued, so a test only sees its own rows. */
const drain = () => tick(new LogDriver(), soon(), cfg({ monthlyLimit: 1e9 }));

/** Tomorrow at hh:mm Cairo (always in the future, so every row is due). */
function tomorrowCairo(h: number, m: number) {
  const p = cairoParts(new Date());
  return cairoWallToUtc(p.y, p.m, p.d + 1, h, m);
}

class FakeDriver implements WhatsAppDriver {
  readonly name = "cloud" as const;
  sent: WaMessage[] = [];
  constructor(private result: (m: WaMessage) => SendResult = () => ({ ok: true, wamid: `wamid.${Math.random().toString(36).slice(2)}` })) {}
  async send(m: WaMessage) {
    this.sent.push(m);
    return this.result(m);
  }
  async sendText() {
    return { ok: true as const, wamid: "wamid.text" };
  }
}

async function contractWithHold(by: Actor = sales) {
  const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
  await addUnits(v.skus["سرير"]!.id, "WH1", 1);
  await addUnits(v.skus["كومود"]!.id, "WH1", 2);
  const res = await createContractRequest(by, { promisedDeliveryDate: inDays(30),
    requestId: rid(),
    // Letters break the digits: a long digit run can look like a phone and is masked ("-") on purpose.
    contractNumber: `W-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`,
    customerName: "مدام سعاد الخاصة",
    customerPhone: "01112345678",
    lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
  });
  return res;
}

async function enqueueFor(user: Actor, n = 1, urgent = false) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    await withTx((tx) =>
      notify(tx, [user.id], {
        type: "test.event",
        titleAr: "تجربة",
        bodyAr: "تجربة",
        link: "/production",
        event: "production.status_changed",
        wa: { params: [`PRQ-${i}`, "جاهز"], path: "/production", urgent },
      }),
    );
  }
  const rows = await prisma.whatsappDelivery.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: n });
  ids.push(...rows.map((r) => r.id));
  return ids;
}

beforeAll(async () => {
  process.env.WHATSAPP_ENABLED = "true";
  process.env.WHATSAPP_DRIVER = "log";
  sales = await makeUser("SALES", "FSL");
  manager = await makeUser("BRANCH_MANAGER", "FSL");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  factory = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
  quietManager = await makeUser("BRANCH_MANAGER", "NSR");
  for (const a of [sales, manager, wh, factory]) await optIn(a);
  await ensureTemplateRows();
});

afterAll(() => {
  if (prev === undefined) delete process.env.WHATSAPP_ENABLED;
  else process.env.WHATSAPP_ENABLED = prev;
  delete process.env.WHATSAPP_DRIVER;
});

describe("enqueue with the in-app notification (Sections 1, 3, 4)", () => {
  it("a sales contract with a hold gives the branch manager one delivery with the template, params and path", async () => {
    const res = await contractWithHold();
    const d = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: manager.id, eventType: "contract.hold_pending_approval" }, orderBy: { createdAt: "desc" } });
    expect(d.templateName).toBe("grand_hold_pending_approval_v1");
    const params = d.params as string[];
    expect(params[0]).toBe(res.contractNumber);
    expect(params[2]).toBe("3");
    expect(d.buttonPath).toBe("inbox");
    expect(d.status).toBe("PENDING");
    const n = await prisma.notification.findUniqueOrThrow({ where: { id: d.notificationId! } });
    expect(n.userId).toBe(manager.id);
    expect(d.clientKey).toBe(`${n.id}:${manager.id}:whatsapp`);
    // The warehouse manager is told about the new hold too.
    expect(await prisma.whatsappDelivery.count({ where: { userId: wh.id, eventType: "contract.new_hold" } })).toBeGreaterThan(0);
    // No customer phone or name ever reaches a message.
    const all = await prisma.whatsappDelivery.findMany({ where: { createdAt: { gte: new Date(Date.now() - 60_000) } } });
    expect(JSON.stringify(all.map((r) => r.params))).not.toContain("01112345678");
  });

  it("branch manager approval gives deliveries to the sales person and the warehouse manager", async () => {
    const res = await contractWithHold();
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: true });
    const forSales = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: sales.id, eventType: "contract.hold_approved" }, orderBy: { createdAt: "desc" } });
    expect(forSales.templateName).toBe("grand_hold_approved_v1");
    expect((forSales.params as string[])[0]).toBe(res.contractNumber);
    expect(forSales.buttonPath).toBe(`contracts/${res.contractId}`);
    expect(await prisma.whatsappDelivery.count({ where: { userId: wh.id, eventType: "contract.hold_approved", buttonPath: `contracts/${res.contractId}` } })).toBe(1);
    // Everything was reserved: the contract is ready for delivery.
    expect(await prisma.whatsappDelivery.count({ where: { userId: sales.id, eventType: "contract.ready_for_delivery", buttonPath: `contracts/${res.contractId}` } })).toBe(1);
  });

  it("users who did not opt in get the in-app notification only", async () => {
    const other = await makeUser("BRANCH_MANAGER", "FSL");
    await contractWithHold();
    expect(await prisma.notification.count({ where: { userId: other.id } })).toBeGreaterThan(0);
    expect(await prisma.whatsappDelivery.count({ where: { userId: other.id } })).toBe(0);
  });

  it("a rolled back transaction leaves no delivery", async () => {
    const before = await prisma.whatsappDelivery.count({ where: { userId: manager.id } });
    await expect(
      withTx(async (tx) => {
        await notify(tx, [manager.id], { type: "x", titleAr: "x", bodyAr: "x", event: "contract.hold_reminder", wa: { params: ["1", "2"] } });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await prisma.whatsappDelivery.count({ where: { userId: manager.id } })).toBe(before);
  });

  it("a switched-off event is not sent; an off-by-default event needs a switch on", async () => {
    await prisma.notificationPref.create({ data: { userId: manager.id, eventType: "contract.hold_reminder", whatsapp: false } });
    await withTx((tx) => notify(tx, [manager.id], { type: "x", titleAr: "x", bodyAr: "x", event: "contract.hold_reminder", wa: { params: ["1", "2"] } }));
    expect(await prisma.whatsappDelivery.count({ where: { userId: manager.id, eventType: "contract.hold_reminder" } })).toBe(0);
    // Roles not listed for an event never get it.
    await withTx((tx) => notify(tx, [sales.id], { type: "x", titleAr: "x", bodyAr: "x", event: "count.session_assigned", wa: { params: ["1", "2"] } }));
    expect(await prisma.whatsappDelivery.count({ where: { userId: sales.id, eventType: "count.session_assigned" } })).toBe(0);
  });

  it("the factory manager never gets the customer name", async () => {
    const res = await contractWithHold();
    await withTx((tx) =>
      notify(tx, [factory.id, sales.id], {
        type: "x",
        titleAr: "x",
        bodyAr: "x",
        event: "contract.cancelled",
        wa: { params: [res.contractNumber, "مدام سعاد الخاصة", "سبب"], hideFromFactory: ["مدام سعاد الخاصة"] },
      }),
    );
    const f = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: factory.id, eventType: "contract.cancelled" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(f.params)).not.toContain("سعاد");
    const s = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: sales.id, eventType: "contract.cancelled" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(s.params)).toContain("سعاد");
  });

  it("cancelling a contract tells sales and the warehouse on WhatsApp", async () => {
    const res = await contractWithHold();
    await cancelContract(manager, { requestId: rid(), contractId: res.contractId, reason: "العميل غيّر رأيه" });
    expect(await prisma.whatsappDelivery.count({ where: { userId: wh.id, eventType: "contract.cancelled", buttonPath: `contracts/${res.contractId}` } })).toBe(1);
  });

  it("CEO in 'everything' mode gets a copy of every event; in 'summary' mode none", async () => {
    await optIn(ceo, { ceoWhatsappMode: "SUMMARY" });
    await enqueueFor(manager);
    expect(await prisma.whatsappDelivery.count({ where: { userId: ceo.id } })).toBe(0);
    await prisma.user.update({ where: { id: ceo.id }, data: { ceoWhatsappMode: "EVERYTHING" } });
    await enqueueFor(manager);
    const copy = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: ceo.id } });
    expect(copy.notificationId).toBeNull();
    expect(copy.clientKey).toMatch(new RegExp(`:ceo:${ceo.id}:whatsapp$`));
    await prisma.user.update({ where: { id: ceo.id }, data: { ceoWhatsappMode: "SUMMARY" } });
  });

  it("the client key makes a delivery unique", async () => {
    const d = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: manager.id } });
    const r = await prisma.whatsappDelivery.createMany({ data: [{ userId: manager.id, eventType: d.eventType, templateName: d.templateName, buttonPath: "x", clientKey: d.clientKey }], skipDuplicates: true });
    expect(r.count).toBe(0);
  });

  it("nothing is queued while WHATSAPP_ENABLED is false", async () => {
    process.env.WHATSAPP_ENABLED = "false";
    try {
      const before = await prisma.whatsappDelivery.count();
      await enqueueFor(manager);
      expect(await prisma.whatsappDelivery.count()).toBe(before);
    } finally {
      process.env.WHATSAPP_ENABLED = "true";
    }
  });
});

describe("worker (Section 6)", () => {
  it("sends due rows with the log driver and records the wamid", async () => {
    const [id] = await enqueueFor(manager);
    await tick(new LogDriver(), soon(), cfg());
    const d = await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: id! } });
    expect(d.status).toBe("SENT");
    expect(d.wamid).toMatch(/^log\./);
    expect(d.toPhone).toMatch(/^2010\d{8}$/);
    expect(d.attempts).toBe(1);
  });

  it("skips users who opted out after the message was queued, and invalid numbers", async () => {
    const a = await makeUser("BRANCH_MANAGER", "FSL");
    const b = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(a);
    await optIn(b, { whatsappPhone: "0223456789" });
    const [da] = await enqueueFor(a);
    const [db] = await enqueueFor(b);
    await prisma.user.update({ where: { id: a.id }, data: { whatsappOptOutAt: new Date() } });
    await tick(new LogDriver(), soon(), cfg());
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: da! } })).toMatchObject({ status: "SKIPPED", skipReason: "opted_out" });
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: db! } })).toMatchObject({ status: "SKIPPED", skipReason: "invalid_phone" });
  });

  it("quiet hours defer non-urgent messages to 10:30 Cairo; urgent ones go out", async () => {
    await optIn(quietManager);
    const [normal] = await enqueueFor(quietManager);
    const [urgent] = await enqueueFor(quietManager, 1, true);
    const night = tomorrowCairo(2, 0);
    await tick(new LogDriver(), night, cfg({ quietHours: "00:30-10:30" }));
    const n = await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: normal! } });
    expect(n.status).toBe("DEFERRED");
    expect(n.nextAttemptAt.toISOString()).toBe(tomorrowCairo(10, 30).toISOString());
    expect((await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: urgent! } })).status).toBe("SENT");
    await tick(new LogDriver(), tomorrowCairo(10, 31), cfg({ quietHours: "00:30-10:30" }));
    expect((await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: normal! } })).status).toBe("SENT");
  });

  it("coalesces a burst of the same event into one batch message", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(u);
    const ids = await enqueueFor(u, 5);
    const driver = new FakeDriver();
    await tick(driver, soon(), cfg());
    const rows = await prisma.whatsappDelivery.findMany({ where: { id: { in: ids } } });
    expect(rows.every((r) => r.status === "GROUPED")).toBe(true);
    const groupId = rows[0]!.groupId!;
    expect(rows.every((r) => r.groupId === groupId)).toBe(true);
    const batch = await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: groupId } });
    expect(batch).toMatchObject({ templateName: "grand_batch_v1", status: "SENT", buttonPath: "production" });
    expect((batch.params as string[])[0]).toBe("5");
    expect(driver.sent.filter((m) => m.to === batch.toPhone)).toHaveLength(1);
  });

  it("three of a kind are sent one by one (below the burst size)", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(u);
    const ids = await enqueueFor(u, 3);
    await tick(new FakeDriver(), soon(), cfg());
    const rows = await prisma.whatsappDelivery.findMany({ where: { id: { in: ids } } });
    expect(rows.map((r) => r.status)).toEqual(["SENT", "SENT", "SENT"]);
  });

  it("at the monthly limit only urgent messages are sent", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(u);
    const [normal] = await enqueueFor(u);
    const [urgent] = await enqueueFor(u, 1, true);
    await tick(new FakeDriver(), soon(), cfg({ monthlyLimit: 0 }));
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: normal! } })).toMatchObject({ status: "SKIPPED", skipReason: "monthly_limit" });
    expect((await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: urgent! } })).status).toBe("SENT");
  });

  it("cloud driver waits for an approved template, and gives up after 24h", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(u);
    await prisma.whatsappTemplate.update({ where: { name: "grand_production_status_v1" }, data: { status: "PENDING" } });
    const [id] = await enqueueFor(u);
    const driver = new FakeDriver();
    await tick(driver, soon(), cfg({ driver: "cloud" }));
    const d = await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: id! } });
    expect(d).toMatchObject({ status: "PENDING", skipReason: "template_not_approved" });
    expect(driver.sent).toHaveLength(0);
    await tick(driver, new Date(Date.now() + TEMPLATE_WAIT_MS + 60_000), cfg({ driver: "cloud" }));
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({ status: "SKIPPED", skipReason: "template_not_approved" });
    // Approved: it goes out.
    await prisma.whatsappTemplate.update({ where: { name: "grand_production_status_v1" }, data: { status: "APPROVED" } });
    const [id2] = await enqueueFor(u);
    await tick(driver, soon(), cfg({ driver: "cloud" }));
    expect((await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: id2! } })).status).toBe("SENT");
  });

  it("retries retryable errors with backoff and fails permanent ones", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(u);
    const [retry] = await enqueueFor(u);
    const now = soon();
    await tick(new FakeDriver(() => ({ ok: false, code: "130429", message: "rate" })), now, cfg());
    const r = await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: retry! } });
    expect(r).toMatchObject({ status: "PENDING", attempts: 1, errorCode: "130429" });
    expect(r.nextAttemptAt.getTime()).toBe(now.getTime() + 30_000);

    // Five more failures: the sixth attempt is the last.
    let t = r.nextAttemptAt.getTime();
    for (let i = 0; i < 5; i++) {
      t += 8 * 3600_000;
      await tick(new FakeDriver(() => ({ ok: false, code: "network", message: "down" })), new Date(t), cfg());
    }
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: retry! } })).toMatchObject({ status: "FAILED", attempts: 6 });

    const [perm] = await enqueueFor(u);
    await tick(new FakeDriver(() => ({ ok: false, code: "131026", message: "not on whatsapp" })), soon(), cfg());
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: perm! } })).toMatchObject({ status: "FAILED", attempts: 1, errorCode: "131026" });
  });

  it("two workers never claim the same row (SKIP LOCKED)", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await optIn(u);
    await drain();
    await enqueueFor(u, 3, true);
    const [a, b] = await Promise.all([claimDue(soon(), cfg(), 20, mine), claimDue(soon(), cfg(), 20, mine)]);
    const ids = [...a.toSend, ...b.toSend].map((r) => r.id);
    expect(ids.length).toBe(3);
    expect(new Set(ids).size).toBe(ids.length);
    await sendClaimed([...a.toSend, ...b.toSend], new LogDriver());
  });

  it("the daily summary is queued once per user per day", async () => {
    await optIn(ceo);
    const at = tomorrowCairo(10, 46);
    const n1 = await queueDailySummary(at, cfg());
    const n2 = await queueDailySummary(at, cfg());
    expect(n1).toBeGreaterThan(0);
    expect(n2).toBe(0);
    const d = await prisma.whatsappDelivery.findFirstOrThrow({ where: { userId: ceo.id, eventType: "summary.daily" } });
    expect(d.templateName).toBe("grand_daily_summary_v1");
    expect(d.params as string[]).toHaveLength(6);
    expect(await queueDailySummary(tomorrowCairo(9, 0), cfg())).toBe(0);
    // Branch managers get it only when they switch it on.
    expect(await prisma.whatsappDelivery.count({ where: { userId: manager.id, eventType: "summary.daily" } })).toBe(0);
  });

  it("writes a heartbeat", async () => {
    await heartbeat({ driver: "log" });
    const h = await prisma.workerHeartbeat.findUniqueOrThrow({ where: { name: "notifications" } });
    expect(Date.now() - h.lastBeatAt.getTime()).toBeLessThan(10_000);
  });
});

describe("webhook (Section 7)", () => {
  it("rejects a bad signature", () => {
    const body = JSON.stringify({ entry: [] });
    expect(verifySignature(body, "sha256=00", "secret")).toBe(false);
    expect(verifySignature(body, `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`, "secret")).toBe(true);
  });

  it("updates delivery statuses by wamid and never goes back", async () => {
    await drain();
    const [id] = await enqueueFor(manager, 1, true);
    await tick(new FakeDriver(() => ({ ok: true, wamid: "wamid.status-test" })), soon(), cfg());
    const ts = String(Math.floor(Date.now() / 1000));
    const statuses = (status: string) => ({ entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.status-test", status, timestamp: ts, pricing: { billable: true, category: "utility" } }] } }] }] });
    await handleWebhook(statuses("read"));
    await handleWebhook(statuses("delivered"));
    const d = await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: id! } });
    expect(d.status).toBe("READ");
    expect(d.readAt).not.toBeNull();
    expect(d).toMatchObject({ billable: true, pricingCategory: "utility" });
  });

  it("a failed status records the error", async () => {
    await drain();
    const [id] = await enqueueFor(manager, 1, true);
    await tick(new FakeDriver(() => ({ ok: true, wamid: "wamid.fail-test" })), soon(), cfg());
    await handleWebhook({ entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.fail-test", status: "failed", errors: [{ code: 131026, title: "Message undeliverable" }] }] } }] }] });
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({ status: "FAILED", errorCode: "131026" });
  });

  const inbound = (id: string, from: string, body: string) => ({ entry: [{ changes: [{ field: "messages", value: { messages: [{ id, from, type: "text", text: { body } }] } }] }] });

  it("'وقف' opts out and replies; 'شغّل' opts back in", async () => {
    const u = await makeUser("SALES", "FSL");
    await optIn(u);
    const phone = (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).phone.replace(/^0/, "20");
    const r1 = await handleWebhook(inbound(`in.${rid()}`, phone, "وقف"));
    expect(r1.replies).toEqual([{ to: phone, text: REPLY_STOPPED }]);
    let user = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(user.whatsappOptIn).toBe(false);
    expect(user.whatsappOptOutAt).not.toBeNull();
    const r2 = await handleWebhook(inbound(`in.${rid()}`, phone, "شغّل"));
    expect(r2.replies).toHaveLength(1);
    user = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(user).toMatchObject({ whatsappOptIn: true, whatsappOptOutAt: null });
    expect(await prisma.auditLog.count({ where: { entityId: u.id, action: { in: ["whatsapp.opt_out", "whatsapp.opt_in"] } } })).toBe(2);
  });

  it("anything else gets one auto-reply per 24h and is never a command", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    const phone = (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).phone.replace(/^0/, "20");
    const r1 = await handleWebhook(inbound(`in.${rid()}`, phone, "وافق على الحجز"));
    expect(r1.replies).toEqual([{ to: phone, text: REPLY_AUTO }]);
    const r2 = await handleWebhook(inbound(`in.${rid()}`, phone, "طيب"));
    expect(r2.replies).toEqual([]);
    expect(await prisma.reservation.count({ where: { decidedBy: u.id } })).toBe(0);
  });

  it("unknown numbers are stored with no reply, and repeats are deduped", async () => {
    const msg = inbound("in.dup-1", "201299999999", "مين معايا");
    const r1 = await handleWebhook(msg);
    const r2 = await handleWebhook(msg);
    expect(r1.replies).toEqual([]);
    expect(r2.replies).toEqual([]);
    const rows = await prisma.whatsappInbound.findMany({ where: { waMessageId: "in.dup-1" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.handledAs).toBe("unknown_number");
  });

  it("template status updates from Meta are applied", async () => {
    await handleWebhook({ entry: [{ changes: [{ field: "message_template_status_update", value: { event: "REJECTED", message_template_name: "grand_test_v1", reason: "INVALID_FORMAT" } }] }] });
    expect(await prisma.whatsappTemplate.findUniqueOrThrow({ where: { name: "grand_test_v1" } })).toMatchObject({ status: "REJECTED", rejectedReason: "INVALID_FORMAT" });
  });
});

describe("durability", () => {
  it("the new tables refuse DELETE", async () => {
    for (const t of ["whatsapp_deliveries", "whatsapp_templates", "whatsapp_inbound", "notification_prefs", "worker_heartbeats"]) {
      await expect(prisma.$executeRawUnsafe(`DELETE FROM ${t}`)).rejects.toThrow();
    }
  });
});

describe("settings (Section 8)", () => {
  it("ADMIN decides who gets WhatsApp (owner 2026-12-17); the person can stop it and, while allowed, restart it", async () => {
    const { setWhatsappOptIn, setWhatsappAllowed } = await import("@/domain/notifications/prefs");
    const admin = await makeUser("ADMIN");
    const u = await makeUser("SALES", "FSL");
    // Nobody can turn it on for themselves.
    await expect(setWhatsappOptIn(u, { requestId: rid(), optIn: true })).rejects.toThrow(/الإدارة/);
    await expect(setWhatsappAllowed(u, { requestId: rid(), userId: u.id, allowed: true })).rejects.toThrow();
    // ADMIN turns it on: messages start at once, with one test message.
    const r = await setWhatsappAllowed(admin, { requestId: rid(), userId: u.id, allowed: true });
    expect(r).toMatchObject({ allowed: true, stoppedByThem: false });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: null });
    expect(await prisma.whatsappDelivery.count({ where: { userId: u.id, templateName: "grand_test_v1" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: u.id, action: "whatsapp.allow" } })).toBe(1);
    // The person stops it; ADMIN switching off and on again does not override their «وقف».
    await setWhatsappOptIn(u, { requestId: rid(), optIn: false });
    await setWhatsappAllowed(admin, { requestId: rid(), userId: u.id, allowed: false });
    const again = await setWhatsappAllowed(admin, { requestId: rid(), userId: u.id, allowed: true });
    expect(again.stoppedByThem).toBe(true);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ whatsappOptIn: false });
    // They may restart it themselves while ADMIN keeps it on.
    await setWhatsappOptIn(u, { requestId: rid(), optIn: true });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ whatsappOptIn: true, whatsappOptOutAt: null });
    await expect(setWhatsappOptIn(u, { requestId: rid(), optIn: true, whatsappPhone: "0223456789" })).rejects.toThrow();
    // ADMIN sets the number too.
    await setWhatsappAllowed(admin, { requestId: rid(), userId: u.id, allowed: true, whatsappPhone: "01098765432" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).whatsappPhone).toBe("01098765432");
  });

  it("an account ADMIN did not turn on gets nothing, even after saying «شغّل»", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    await prisma.user.update({ where: { id: u.id }, data: { whatsappOptIn: true } }); // e.g. opted in before the rule
    const { notifyUsers } = await import("@/domain/core/notify");
    const { withTx } = await import("@/lib/db");
    process.env.WHATSAPP_ENABLED = "true";
    await withTx((tx) => notifyUsers(tx, [u.id], { type: "x", titleAr: "تجربة", bodyAr: "-", link: "/inbox", event: "contract.hold_pending_approval", wa: { params: ["1", "س", 1, "10:00"], path: "inbox" } }));
    expect(await prisma.whatsappDelivery.count({ where: { userId: u.id } })).toBe(0);
    const phone = (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).phone.replace(/^0/, "20");
    const { handleWebhook, REPLY_NOT_ALLOWED } = await import("@/domain/notifications/whatsapp/webhook");
    const r = await handleWebhook({ entry: [{ changes: [{ field: "messages", value: { messages: [{ id: `in.${rid()}`, from: phone, type: "text", text: { body: "شغّل" } }] } }] }] });
    expect(r.replies).toEqual([{ to: phone, text: REPLY_NOT_ALLOWED }]);
    await withTx((tx) => notifyUsers(tx, [u.id], { type: "x", titleAr: "تجربة", bodyAr: "-", link: "/inbox", event: "contract.hold_pending_approval", wa: { params: ["1", "س", 1, "10:00"], path: "inbox" } }));
    expect(await prisma.whatsappDelivery.count({ where: { userId: u.id } })).toBe(0);
  });

  it("event switches only for the role's events; CEO mode only for the CEO", async () => {
    const { setEventPref, setCeoMode } = await import("@/domain/notifications/prefs");
    await setEventPref(sales, { requestId: rid(), event: "contract.hold_approved", on: false });
    expect(await prisma.notificationPref.findUniqueOrThrow({ where: { userId_eventType: { userId: sales.id, eventType: "contract.hold_approved" } } })).toMatchObject({ whatsapp: false });
    await expect(setEventPref(sales, { requestId: rid(), event: "count.session_assigned", on: true })).rejects.toThrow(/مش متاح/);
    await expect(setCeoMode(sales, { requestId: rid(), mode: "EVERYTHING" })).rejects.toThrow();
    await setCeoMode(ceo, { requestId: rid(), mode: "EVERYTHING" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ceo.id } })).ceoWhatsappMode).toBe("EVERYTHING");
    await setCeoMode(ceo, { requestId: rid(), mode: "SUMMARY" });
    await setEventPref(sales, { requestId: rid(), event: "contract.hold_approved", on: true });
  });

  it("test messages are limited to one per 5 minutes", async () => {
    const { sendTestMessage } = await import("@/domain/notifications/prefs");
    const u = await makeUser("SALES", "FSL");
    await expect(sendTestMessage(u, { requestId: rid() })).rejects.toThrow(/الإدارة/);
    await optIn(u);
    await sendTestMessage(u, { requestId: rid() });
    await expect(sendTestMessage(u, { requestId: rid() })).rejects.toThrow(/5 دقايق/);
  });

  it("ADMIN can resend a failed message; others cannot", async () => {
    const { resendDelivery } = await import("@/domain/notifications/prefs");
    const admin = await makeUser("ADMIN");
    const failed = await prisma.whatsappDelivery.findFirstOrThrow({ where: { status: "FAILED", userId: { in: mine } } });
    await expect(resendDelivery(manager, { requestId: rid(), deliveryId: failed.id })).rejects.toThrow();
    await resendDelivery(admin, { requestId: rid(), deliveryId: failed.id });
    expect(await prisma.whatsappDelivery.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject({ status: "PENDING", attempts: 0, errorCode: null });
    await expect(resendDelivery(admin, { requestId: rid(), deliveryId: failed.id })).rejects.toThrow(/مش فاشلة/);
  });

  it("the admin view and banner read the state", async () => {
    const { whatsappAdminView, whatsappProblems, myNotificationSettings } = await import("@/domain/queries/whatsapp");
    const v = await whatsappAdminView({ status: "SENT" });
    expect(v.deliveries.every((d) => d.status === "SENT")).toBe(true);
    expect(v.templates.length).toBeGreaterThan(30);
    await prisma.workerHeartbeat.update({ where: { name: "notifications" }, data: { lastBeatAt: new Date(Date.now() - 10 * 60_000) } });
    expect((await whatsappProblems()).join(" ")).toMatch(/واقف/);
    const s = await myNotificationSettings(manager.id, "BRANCH_MANAGER");
    expect(s.events.find((e) => e.key === "contract.hold_reminder")?.on).toBe(false);
    expect(s.events.find((e) => e.key === "summary.daily")?.on).toBe(false);
    const fresh = await makeUser("COUNTER", "WH1");
    const v2 = await whatsappAdminView({});
    expect(v2.recipients.find((r) => r.id === fresh.id)).toMatchObject({ allowed: false, stoppedByThem: false });
    expect((await myNotificationSettings(fresh.id, "COUNTER")).allowed).toBe(false);
  });
});
