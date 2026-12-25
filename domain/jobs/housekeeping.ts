import { prisma, withTx } from "@/lib/db";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { branchManagers, notifyUsers, usersWithPermission } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { expireHolds } from "@/domain/contracts/service";
import { storage } from "@/lib/storage";
import { countdown } from "@/lib/format";
import { dailyDomainCheck } from "@/domain/site/status";
import { coordinationSweep } from "@/domain/factory/coordination";
import { lowStockSweep } from "@/domain/stock/low-stock";
import { farReserveSweep } from "@/domain/contracts/far";
import { outsideOnlyCloseSweep } from "@/domain/contracts/outside";
import { paymentReminderSweep } from "@/domain/contracts/payment-reminder";
import { supplierFollowUpSweep } from "@/domain/production/supplier-follow-up";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/**
 * Runs every 15 minutes (Railway cron service): expire overdue holds (R3), remind branch
 * managers when 25% of a hold window is left, flag aging reservations, and clean up the few
 * tables that are allowed to shrink (sessions, rate-limit rows, read notifications > 90 days,
 * orphan uploads that were never linked to a request).
 */
export async function housekeeping(now = new Date()) {
  const s = await getSettings(prisma);
  const out: Record<string, number> = {};

  out.expired = await expireHolds(SYSTEM_ACTOR, now);

  // 25%-window reminder for holds still waiting for the branch manager.
  const windowMs = s.approvalHoldHours * HOUR;
  const remindBefore = new Date(now.getTime() + windowMs * 0.25);
  const due = await prisma.reservation.findMany({
    where: { status: "PENDING", reminderSentAt: null, holdExpiresAt: { gt: now, lte: remindBefore } },
    include: { contract: { select: { contractNumber: true, customerName: true } } },
    take: 200,
  });
  for (const r of due) {
    await withTx(async (tx) => {
      const claimed = await tx.reservation.updateMany({ where: { id: r.id, reminderSentAt: null, status: "PENDING" }, data: { reminderSentAt: now } });
      if (!claimed.count) return;
      // Owner 2026-12-17: another showroom's displayed set waits for the CEO.
      const borrow = r.source === "DISPLAY_BORROW";
      await notifyUsers(tx, borrow ? await usersWithPermission(tx, "borrow.decide") : await branchManagers(tx, r.branchId), {
        type: "reservation.reminder",
        titleAr: `الحجز على عقد ${r.contract.contractNumber} هيخلص ${countdown(r.holdExpiresAt!, now)}`,
        bodyAr: `${r.contract.customerName} — وافق أو ارفض قبل ما القطع ترجع متاحة`,
        link: borrow ? "/dashboard" : "/inbox",
        event: "contract.hold_reminder",
        wa: { params: [r.contract.contractNumber, countdown(r.holdExpiresAt!, now).replace(/^فاضل\s+/, "")], path: borrow ? "dashboard" : "inbox" },
      });
    });
  }
  out.reminders = due.length;

  // Aging reservations (approved, still not delivered).
  const aging = await prisma.reservation.findMany({
    where: {
      status: "APPROVED",
      agingAlertedAt: null,
      decidedAt: { lt: new Date(now.getTime() - s.reservationAgingDays * DAY) },
      contract: { status: "OPEN" },
      allocations: { some: { isActive: true } },
    },
    include: { contract: { select: { id: true, contractNumber: true, customerName: true } } },
    take: 200,
  });
  for (const r of aging) {
    await withTx(async (tx) => {
      const claimed = await tx.reservation.updateMany({ where: { id: r.id, agingAlertedAt: null }, data: { agingAlertedAt: now } });
      if (!claimed.count) return;
      await notifyUsers(tx, await branchManagers(tx, r.branchId), {
        type: "reservation.aging",
        titleAr: `عقد ${r.contract.contractNumber} متسكّن من أكتر من ${s.reservationAgingDays} يوم وما اتسلّمش`,
        bodyAr: `${r.contract.customerName} — كلّم العميل يحدد معاد تسليم`,
        link: `/contracts/${r.contract.id}`,
        event: "contract.reservation_aging",
        wa: { params: [r.contract.contractNumber, s.reservationAgingDays], path: `/contracts/${r.contract.id}` },
      });
    });
  }
  out.aging = aging.length;

  // Orphan uploads: PDFs uploaded but never attached to a request within 24h.
  const orphans = await prisma.attachment.findMany({ where: { linked: false, createdAt: { lt: new Date(now.getTime() - DAY) } }, take: 200 });
  let removed = 0;
  for (const a of orphans) {
    try {
      await storage().delete(a.storageKey);
      await prisma.attachment.delete({ where: { id: a.id, linked: false } });
      removed++;
    } catch {
      // Left for the next run; a linked attachment can never be deleted (DB trigger).
    }
  }
  out.orphanUploads = removed;

  out.notifications = (await prisma.notification.deleteMany({ where: { readAt: { not: null, lt: new Date(now.getTime() - 90 * DAY) } } })).count;
  out.sessions = (await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  out.loginAttempts = (await prisma.loginAttempt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DAY) } } })).count;
  out.idempotencyKeys = (await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 30 * DAY) } } })).count;
  // Follow-up 03 C5: promise-at-risk for requests still without a date close to the customer's
  // date, plus the CEO's daily line of late contracts.
  const coord = await withTx((tx) => coordinationSweep(tx));
  out.promiseAtRisk = coord.risk;
  out.ceoDigest = coord.digest;
  // Owner 2026-12-15: main warehouse under N full sets → the model's factory division.
  const low = await lowStockSweep(now);
  out.lowStockAlerts = low.alerted;
  // Owner 2026-12-16: far contracts reserve themselves N days before delivery.
  const far = await farReserveSweep(now);
  out.farReserved = far.reserved;
  out.farShort = far.short;
  // Owner 2026-12-19: N days before delivery, the salesperson collects 100% from the customer.
  out.paymentReminders = (await paymentReminderSweep(now)).reminded;
  // Owner 2026-12-21: upholstery still at the supplier N days before the customer's day.
  out.supplierFollowUps = (await supplierFollowUpSweep(now)).notified;
  // DECISIONS 119: a contract with outside lines only closes on its day once the factory finished.
  out.outsideClosed = await outsideOnlyCloseSweep(now);
  // Phase A: once a day, confirm the production domain still reaches this system.
  try {
    out.domainCheck = (await dailyDomainCheck(now)) ? 1 : 0;
  } catch {
    out.domainCheck = 0;
  }
  return out;
}
