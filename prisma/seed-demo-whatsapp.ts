import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { normalizeWaPhone } from "@/lib/notifications/whatsapp/phone";
import { ensureTemplateRows } from "@/domain/notifications/whatsapp/sync";

/**
 * Follow-up 02 demo data: template states (APPROVED / PENDING / REJECTED), everyone turned on by
 * ADMIN (DECISIONS 92) except one, two who stopped it themselves, one person with an invalid WhatsApp number, and deliveries in every
 * status so the ADMIN → واتساب page has something to show. Written directly (the outbox is
 * empty while WHATSAPP_ENABLED is false during seeding).
 */
export async function seedWhatsappDemo() {
  await ensureTemplateRows();
  await prisma.whatsappTemplate.updateMany({ data: { status: "APPROVED", lastSyncedAt: new Date() } });
  await prisma.whatsappTemplate.updateMany({ where: { name: { in: ["grand_daily_summary_v1", "grand_test_v1"] } }, data: { status: "PENDING" } });
  await prisma.whatsappTemplate.update({ where: { name: "grand_return_decided_v1" }, data: { status: "REJECTED", rejectedReason: "INVALID_FORMAT" } });

  const now = new Date();
  const users = await prisma.user.findMany({ where: { username: { not: "admin" } }, select: { id: true, username: true, phone: true } });
  const by = Object.fromEntries(users.map((u) => [u.username, u]));
  await prisma.user.updateMany({ where: { id: { in: users.map((u) => u.id) } }, data: { whatsappAllowed: true, whatsappAllowedAt: now, whatsappOptIn: true, whatsappOptInAt: now, whatsappPromptedAt: now } });
  await prisma.user.updateMany({ where: { username: { in: ["sales.alx", "sales.ain"] } }, data: { whatsappOptIn: false, whatsappOptOutAt: now } });
  await prisma.user.update({ where: { username: "counter" }, data: { whatsappPhone: "0223456789" } });
  // One account ADMIN has not turned on, so the switch can be tried.
  await prisma.user.update({ where: { username: "sales.hlw" }, data: { whatsappAllowed: false, whatsappAllowedAt: null, whatsappOptIn: false, whatsappOptInAt: null, whatsappPromptedAt: null } });

  const bm = by["bm.fsl"]!;
  const to = normalizeWaPhone(bm.phone);
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  let n = 0;
  const row = (over: Partial<Prisma.WhatsappDeliveryCreateManyInput>): Prisma.WhatsappDeliveryCreateManyInput => ({
    userId: bm.id,
    eventType: "contract.hold_pending_approval",
    templateName: "grand_hold_pending_approval_v1",
    params: ["24107", "أحمد", "3", "14/12 الساعة 3:30 م"],
    buttonPath: "inbox",
    toPhone: to,
    clientKey: `demo:${++n}`,
    createdAt: ago(200 - n * 10),
    ...over,
  });
  const groupId = "6d0f1c4e-7b2a-4c1d-9e8f-0a1b2c3d4e5f";
  await prisma.whatsappDelivery.createMany({
    data: [
      row({ status: "READ", attempts: 1, wamid: "wamid.demo.read", sentAt: ago(190), deliveredAt: ago(189), readAt: ago(150), billable: true, pricingCategory: "utility" }),
      row({ status: "DELIVERED", attempts: 1, wamid: "wamid.demo.delivered", sentAt: ago(180), deliveredAt: ago(179), billable: true, pricingCategory: "utility" }),
      row({ status: "SENT", attempts: 1, wamid: "wamid.demo.sent", sentAt: ago(170) }),
      row({ status: "PENDING", attempts: 2, errorCode: "130429", errorMessage: "Rate limit hit", nextAttemptAt: new Date(now.getTime() + 10 * 60_000) }),
      row({ status: "DEFERRED", nextAttemptAt: new Date(now.getTime() + 8 * 3600_000), eventType: "production.status_changed", templateName: "grand_production_status_v1", params: ["PRQ-2026-000012", "جاهز للاستلام"], buttonPath: "production" }),
      row({ id: groupId, status: "SENT", attempts: 1, wamid: "wamid.demo.batch", sentAt: ago(120), templateName: "grand_batch_v1", params: ["5", "حجز مستني موافقتك"], groupId }),
      ...[1, 2, 3, 4, 5].map(() => row({ status: "GROUPED", groupId })),
      row({ status: "FAILED", attempts: 1, errorCode: "131026", errorMessage: "Message undeliverable" }),
      row({ status: "FAILED", attempts: 6, errorCode: "network", errorMessage: "connect ETIMEDOUT" }),
      row({ status: "SKIPPED", skipReason: "monthly_limit" }),
      row({ userId: by["sales.alx"]!.id, eventType: "contract.hold_approved", templateName: "grand_hold_approved_v1", params: ["24107", "فرع الإسكندرية", "3"], buttonPath: "contracts", status: "SKIPPED", skipReason: "opted_out", toPhone: null }),
      row({ userId: by["counter"]!.id, eventType: "count.session_assigned", templateName: "grand_count_assigned_v1", params: ["فرع رشدي - الإسكندرية", "مكملات"], buttonPath: "counts", status: "SKIPPED", skipReason: "invalid_phone", toPhone: null }),
      row({ status: "SKIPPED", skipReason: "template_not_approved", eventType: "return.decided", templateName: "grand_return_decided_v1", params: ["24107", "العميل هياخد بديل"], buttonPath: "returns" }),
      row({ status: "SENDING", claimedAt: ago(1) }),
    ],
  });
}
