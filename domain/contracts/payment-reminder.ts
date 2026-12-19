import { prisma, withTx } from "@/lib/db";
import { notifyUsers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { addDays, cairoToday, dayDate, weekdayLabel, isoOf } from "./dates";

/**
 * Owner 2026-12-19 (DECISIONS 101): `paymentReminderDays` before the customer's delivery date the
 * salesperson who registered the contract is told to have the customer pay 100% of the contract.
 * Once per date (`payment_reminded_at`; moving the date clears it). Runs in housekeeping; a
 * contract registered inside the window is reminded on the next run.
 */
export async function paymentReminderSweep(now = new Date()): Promise<{ reminded: number }> {
  const s = await getSettings(prisma);
  if (!s.paymentReminderDays) return { reminded: 0 };
  const today = cairoToday(now);
  const due = await prisma.contract.findMany({
    where: {
      status: "OPEN",
      paymentRemindedAt: null,
      promisedDeliveryDate: { gte: dayDate(today), lte: dayDate(addDays(today, s.paymentReminderDays)) },
    },
    select: { id: true, contractNumber: true, customerName: true, salesUserId: true, promisedDeliveryDate: true },
    orderBy: { promisedDeliveryDate: "asc" },
    take: 500,
  });
  let reminded = 0;
  for (const c of due) {
    await withTx(async (tx) => {
      const claimed = await tx.contract.updateMany({ where: { id: c.id, paymentRemindedAt: null }, data: { paymentRemindedAt: now } });
      if (!claimed.count) return;
      const day = weekdayLabel(isoOf(c.promisedDeliveryDate!));
      await notifyUsers(tx, [c.salesUserId], {
        type: "contract.payment_due",
        titleAr: `عقد ${c.contractNumber} تسليمه ${day} — حصّل 100% من العميل`,
        bodyAr: `${c.customerName}: كلّم العميل يدفع باقي مبلغ العقد قبل التسليم`,
        link: `/contracts/${c.id}`,
      });
      reminded++;
    });
  }
  return { reminded };
}
