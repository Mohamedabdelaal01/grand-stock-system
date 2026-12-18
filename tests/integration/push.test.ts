import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { notify } from "@/domain/notifications/notify";
import { pushConfig } from "@/domain/notifications/push/config";
import { disablePushSubscription, savePushSubscription, sendTestPush } from "@/domain/notifications/push/service";
import { pushTick, type PushPayload, type PushSender, type PushSendResult, type PushTarget, DEVICE_MAX_FAILURES, PUSH_MAX_ATTEMPTS } from "@/domain/notifications/push/worker";
import { cairoParts, cairoWallToUtc } from "@/domain/notifications/whatsapp/quiet";
import { makeUser as makeAnyUser, rid } from "../helpers/fixtures";

/** DECISIONS 94: phone notifications (Web Push). */
const mine: string[] = [];
async function makeUser(...args: Parameters<typeof makeAnyUser>) {
  const a = await makeAnyUser(...args);
  mine.push(a.id);
  return a;
}
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY, subj: process.env.VAPID_SUBJECT };
beforeAll(() => {
  process.env.VAPID_PUBLIC_KEY = "BPub-test-key";
  process.env.VAPID_PRIVATE_KEY = "priv-test-key";
  process.env.VAPID_SUBJECT = "https://stock.grandfurnitureeg.com";
});
afterAll(() => {
  for (const [k, v] of [["VAPID_PUBLIC_KEY", saved.pub], ["VAPID_PRIVATE_KEY", saved.priv], ["VAPID_SUBJECT", saved.subj]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

class FakeSender implements PushSender {
  sent: { target: PushTarget; payload: PushPayload; urgent: boolean }[] = [];
  constructor(private result: (t: PushTarget) => PushSendResult = () => ({ ok: true })) {}
  async send(target: PushTarget, payload: PushPayload, opts: { urgent: boolean }) {
    this.sent.push({ target, payload, urgent: opts.urgent });
    return this.result(target);
  }
}

const cfg = () => ({ ...pushConfig(), quietHours: "off" });
const soon = () => new Date(Date.now() + 2000);
const tick = (s: PushSender, now = soon(), c = cfg()) => pushTick(s, now, c, mine);
let n = 0;
const endpoint = () => `https://fcm.googleapis.com/fcm/send/test-${Date.now()}-${++n}`;
const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };

async function subscribe(a: Actor, ep = endpoint(), label = "أندرويد — Chrome") {
  await savePushSubscription(a, { requestId: rid(), endpoint: ep, keys, deviceLabel: label });
  return ep;
}
const deliveries = (userId: string) => prisma.pushDelivery.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

describe("turning it on and off", () => {
  it("saves the device, queues a first message, and the worker sends it", async () => {
    const a = await makeUser("SALES", "FSL");
    const ep = await subscribe(a);
    const s = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep } });
    expect(s).toMatchObject({ userId: a.id, deviceLabel: "أندرويد — Chrome", disabledAt: null });
    expect(await prisma.auditLog.count({ where: { entityId: s.id, action: "push.subscribe" } })).toBe(1);
    const sender = new FakeSender();
    await tick(sender);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.target).toEqual({ endpoint: ep, keys });
    expect(sender.sent[0]!.payload.title).toContain("اشتغلت");
    expect(sender.sent[0]!.urgent).toBe(true);
    const [d] = await deliveries(a.id);
    expect(d).toMatchObject({ status: "SENT", devices: 1 });
    expect((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep } })).lastSuccessAt).not.toBeNull();
  });

  it("refuses while the keys are not set", async () => {
    const a = await makeUser("SALES", "FSL");
    const pub = process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PUBLIC_KEY;
    try {
      await expect(savePushSubscription(a, { requestId: rid(), endpoint: endpoint(), keys })).rejects.toThrow(/مش متجهزة/);
    } finally {
      process.env.VAPID_PUBLIC_KEY = pub;
    }
  });

  it("only https push addresses are accepted", async () => {
    const a = await makeUser("SALES", "FSL");
    await expect(savePushSubscription(a, { requestId: rid(), endpoint: "http://evil.example/x", keys })).rejects.toThrow();
  });

  it("the same phone turned on by another account moves to it; turning off disables, never deletes", async () => {
    const a = await makeUser("SALES", "FSL");
    const b = await makeUser("BRANCH_MANAGER", "FSL");
    const ep = await subscribe(a);
    await subscribe(b, ep);
    expect((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep } })).userId).toBe(b.id);
    // a can't turn off b's device.
    expect(await disablePushSubscription(a, { requestId: rid(), endpoint: ep })).toEqual({ disabled: false });
    expect(await disablePushSubscription(b, { requestId: rid(), endpoint: ep })).toEqual({ disabled: true });
    const s = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep } });
    expect(s).toMatchObject({ disabledReason: "turned_off" });
    expect(s.disabledAt).not.toBeNull();
    await expect(prisma.pushSubscription.delete({ where: { id: s.id } })).rejects.toThrow();
  });

  it("while acting as another account the phone stays the real person's", async () => {
    const ceo = await makeUser("CEO");
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const ep = endpoint();
    await savePushSubscription({ ...bm, realId: ceo.id }, { requestId: rid(), endpoint: ep, keys });
    expect((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep } })).userId).toBe(ceo.id);
  });

  it("a test message needs a device and waits a minute between tries", async () => {
    const a = await makeUser("SALES", "FSL");
    await expect(sendTestPush(a, { requestId: rid() })).rejects.toThrow(/شغّل/);
    await subscribe(a);
    await expect(sendTestPush(a, { requestId: rid() })).rejects.toThrow(/استنى/); // the first message counts
  });
});

describe("every notification gets a phone copy", () => {
  it("only for people with a device, with the same words and link", async () => {
    const withPhone = await makeUser("BRANCH_MANAGER", "FSL");
    const without = await makeUser("BRANCH_MANAGER", "FSL");
    await subscribe(withPhone);
    await tick(new FakeSender()); // the first message
    await withTx((tx) => notify(tx, [withPhone.id, without.id], { type: "t", titleAr: "عقد 13302 مستني موافقتك", bodyAr: "3 قطع ممسوكة", link: "/contracts/abc" }));
    expect(await deliveries(without.id)).toHaveLength(0);
    const rows = await deliveries(withPhone.id);
    expect(rows.at(-1)).toMatchObject({ title: "عقد 13302 مستني موافقتك", body: "3 قطع ممسوكة", link: "/contracts/abc", status: "PENDING" });
    expect(rows.at(-1)!.notificationId).not.toBeNull();
    const sender = new FakeSender();
    await tick(sender);
    expect(sender.sent.map((x) => x.payload)).toEqual([{ title: "عقد 13302 مستني موافقتك", body: "3 قطع ممسوكة", url: "/contracts/abc", tag: rows.at(-1)!.id }]);
  });

  it("a rolled back transaction queues nothing", async () => {
    const a = await makeUser("SALES", "FSL");
    await subscribe(a);
    const before = (await deliveries(a.id)).length;
    await expect(
      withTx(async (tx) => {
        await notify(tx, [a.id], { type: "t", titleAr: "x", bodyAr: "y" });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await deliveries(a.id)).toHaveLength(before);
  });

  it("an event the person switched off is not sent to the phone", async () => {
    const a = await makeUser("BRANCH_MANAGER", "FSL");
    await subscribe(a);
    await prisma.notificationPref.create({ data: { userId: a.id, eventType: "production.status_changed", whatsapp: false } });
    const before = (await deliveries(a.id)).length;
    await withTx((tx) => notify(tx, [a.id], { type: "t", titleAr: "طلب تصنيع جاهز", bodyAr: "-", event: "production.status_changed", wa: { params: ["PRQ-1", "جاهز"] } }));
    expect(await deliveries(a.id)).toHaveLength(before);
    await withTx((tx) => notify(tx, [a.id], { type: "t", titleAr: "حاجة تانية", bodyAr: "-" }));
    expect(await deliveries(a.id)).toHaveLength(before + 1);
  });
});

describe("worker", () => {
  it("quiet hours hold non-urgent ones until they end; urgent ones go out", async () => {
    const a = await makeUser("SALES", "FSL");
    await subscribe(a);
    await tick(new FakeSender());
    await withTx((tx) => notify(tx, [a.id], { type: "t", titleAr: "عادي", bodyAr: "-" }));
    await withTx((tx) => notify(tx, [a.id], { type: "t", titleAr: "عاجل", bodyAr: "-", event: "production.rejected_at_receipt", wa: { params: [] } }));
    const p = cairoParts(new Date());
    const night = cairoWallToUtc(p.y, p.m, p.d + 1, 2, 0); // 2 AM Cairo tomorrow
    const sender = new FakeSender();
    await tick(sender, night, { ...cfg(), quietHours: "00:30-10:30" });
    expect(sender.sent.map((x) => x.payload.title)).toEqual(["عاجل"]);
    const held = (await deliveries(a.id)).find((d) => d.title === "عادي")!;
    expect(held.status).toBe("PENDING");
    expect(held.nextAttemptAt.getTime()).toBe(cairoWallToUtc(p.y, p.m, p.d + 1, 10, 30).getTime());
  });

  it("a phone the push service says is gone is disabled; no phone left = skipped", async () => {
    const a = await makeUser("SALES", "FSL");
    const ep = await subscribe(a);
    await tick(new FakeSender(() => ({ ok: false, gone: true, status: 410, message: "Gone" })));
    expect((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep } })).disabledReason).toBe("gone_410");
    expect((await deliveries(a.id))[0]).toMatchObject({ status: "SKIPPED", skipReason: "no_device" });
    await withTx((tx) => notify(tx, [a.id], { type: "t", titleAr: "بعد ما الجهاز راح", bodyAr: "-" }));
    expect(await deliveries(a.id)).toHaveLength(1); // nothing queued for a person with no device
  });

  it("other failures retry with backoff, then FAILED; one phone working is enough", async () => {
    const a = await makeUser("SALES", "FSL");
    const ep1 = await subscribe(a);
    const ep2 = await subscribe(a, endpoint(), "آيفون — Safari");
    let now = soon();
    const down = new FakeSender(() => ({ ok: false, gone: false, status: 500, message: "boom" }));
    for (let i = 0; i < PUSH_MAX_ATTEMPTS; i++) {
      await tick(down, now);
      now = new Date(now.getTime() + 3 * 3600_000);
    }
    // Two first messages (one per phone turned on), each tried on both phones.
    const failed = await deliveries(a.id);
    expect(failed.map((d) => [d.status, d.attempts, d.error])).toEqual([
      ["FAILED", PUSH_MAX_ATTEMPTS, "boom"],
      ["FAILED", PUSH_MAX_ATTEMPTS, "boom"],
    ]);
    expect((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep1 } })).failures).toBe(2 * PUSH_MAX_ATTEMPTS);
    expect(DEVICE_MAX_FAILURES).toBeGreaterThan(PUSH_MAX_ATTEMPTS);
    // Second message: phone 1 still failing, phone 2 works → SENT to 1 device.
    await withTx((tx) => notify(tx, [a.id], { type: "t", titleAr: "تاني", bodyAr: "-" }));
    await tick(new FakeSender((t) => (t.endpoint === ep2 ? { ok: true } : { ok: false, gone: false, message: "boom" })), now);
    expect((await deliveries(a.id)).at(-1)).toMatchObject({ status: "SENT", devices: 1 });
  });

  it("does nothing without the keys", async () => {
    const r = await pushTick(new FakeSender(), soon(), { ...cfg(), ready: false }, mine);
    expect(r.claimed).toBe(0);
  });
});
