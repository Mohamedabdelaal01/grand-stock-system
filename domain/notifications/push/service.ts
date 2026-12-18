import { z } from "zod";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError } from "@/domain/core/errors";
import { idempotent } from "@/domain/core/idempotency";
import { requestIdSchema } from "@/domain/core/validation";
import { pushConfig } from "./config";

/**
 * DECISIONS 94: a person turns phone notifications on for the device in their hand (anyone, for
 * their own notifications only; owner chose "(أ)"). The browser gives a subscription (endpoint +
 * keys); it is stored against the person. The same device turned on by another account moves to
 * that account. Turning it off disables the row (never deleted). Audited. While someone acts as
 * another account ("اشتغل مكان" / "جرّب كـ"), the device stays the real person's own.
 */
const owner = (a: Actor) => a.realId ?? a.id;
const endpointSchema = z
  .string()
  .url()
  .max(2000)
  .refine((u) => u.startsWith("https://"), { message: "رابط الإشعارات لازم يبقى https" });

export const subscribeSchema = z.object({
  requestId: requestIdSchema,
  endpoint: endpointSchema,
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
  deviceLabel: z.string().max(80).optional(),
});

export async function savePushSubscription(actor: Actor, raw: z.input<typeof subscribeSchema>) {
  const input = subscribeSchema.parse(raw);
  if (!pushConfig().ready) throw new DomainError("إشعارات الموبايل لسه مش متجهزة في السيستم — كلّم الأدمن", "PUSH_NOT_READY");
  return idempotent(input.requestId, actor.id, "push.subscribe", async (tx) => {
    const was = await tx.pushSubscription.findUnique({ where: { endpoint: input.endpoint } });
    const data = { userId: owner(actor), p256dh: input.keys.p256dh, auth: input.keys.auth, deviceLabel: input.deviceLabel ?? null, disabledAt: null, disabledReason: null, failures: 0 };
    const row = was
      ? await tx.pushSubscription.update({ where: { id: was.id }, data })
      : await tx.pushSubscription.create({ data: { endpoint: input.endpoint, ...data } });
    if (!was || was.userId !== owner(actor) || was.disabledAt) {
      await audit(tx, actor, "push.subscribe", "push_subscription", row.id, was ? { userId: was.userId, disabledAt: was.disabledAt } : null, { userId: owner(actor), device: row.deviceLabel });
    }
    // A first message so the person sees it works on this phone.
    await tx.pushDelivery.create({
      data: {
        userId: owner(actor),
        eventType: "test",
        title: "إشعارات جراند اشتغلت ✓",
        body: "من دلوقتي إشعارات السيستم هتوصلك على الموبايل ده.",
        link: "/notifications",
        urgent: true,
        clientKey: `push-test:${row.id}:${Date.now()}`,
      },
    });
    return { id: row.id };
  });
}

export const unsubscribeSchema = z.object({ requestId: requestIdSchema, endpoint: endpointSchema });

export async function disablePushSubscription(actor: Actor, raw: z.input<typeof unsubscribeSchema>) {
  const input = unsubscribeSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "push.unsubscribe", async (tx) => {
    const s = await tx.pushSubscription.findUnique({ where: { endpoint: input.endpoint } });
    if (!s || s.userId !== owner(actor) || s.disabledAt) return { disabled: false };
    await tx.pushSubscription.update({ where: { id: s.id }, data: { disabledAt: new Date(), disabledReason: "turned_off" } });
    await audit(tx, actor, "push.unsubscribe", "push_subscription", s.id, { disabledAt: null }, { disabledAt: "now", reason: "turned_off" });
    return { disabled: true };
  });
}

const TEST_EVERY_MS = 60_000;

export async function sendTestPush(actor: Actor, input: { requestId: string }) {
  return idempotent(input.requestId, actor.id, "push.test", async (tx) => {
    const me = owner(actor);
    const devices = await tx.pushSubscription.count({ where: { userId: me, disabledAt: null } });
    if (!devices) throw new DomainError("شغّل إشعارات الموبايل الأول");
    const recent = await tx.pushDelivery.count({ where: { userId: me, eventType: "test", createdAt: { gte: new Date(Date.now() - TEST_EVERY_MS) } } });
    if (recent) throw new DomainError("لسه باعتين تجربة — استنى دقيقة");
    await tx.pushDelivery.create({
      data: { userId: me, eventType: "test", title: "تجربة إشعارات جراند", body: "لو شايف الرسالة دي يبقى الإشعارات شغالة.", link: "/notifications", urgent: true, clientKey: `push-test:${me}:${Date.now()}` },
    });
    return { devices };
  });
}
