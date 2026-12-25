import type { Tx } from "@/lib/db";
import type { Contract } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { branchManagers, factoryManagers, notifyUsers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { evaluateCoordination } from "@/domain/factory/coordination";
import { addDays, cairoToday, dayDate, dayLabel, isoOf, weekdayLabel } from "./dates";
import { promisedDateFloor } from "./date-floor";

/**
 * Moves the customer's delivery date with a reason (follow-up 03 B), shared by the branch
 * manager's edit on the contract page and the upholstery manager's change after following up with
 * the supplier (owner 2026-12-21, DECISIONS 112). Locks the contract, audits before/after with the
 * reason (the contract page lists these), and tells sales, the factory divisions that still owe
 * pieces, and, when the factory moved it, the branch managers. Never notifies the person who did it.
 * Moving it later is never limited; a first date, or an earlier one, stops at `promisedDateFloor`
 * (DECISIONS 125), and that day is kept on the contract (`earliest_when_promised`).
 */
export async function applyPromisedDate(
  tx: Tx,
  actor: Actor,
  input: { contractId: string; date: string; reason: string },
  opts: { by: "BRANCH" | "SUPPLIER"; supplier?: string | null; check?: (c: Contract) => void },
) {
  await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
  const c = await tx.contract.findUnique({ where: { id: input.contractId } });
  if (!c) throw new NotFoundError("العقد مش موجود");
  opts.check?.(c);
  if (c.status !== "OPEN") throw new DomainError("العقد ده مقفول");
  if (input.date < cairoToday()) throw new DomainError("الميعاد الجديد لازم يكون النهارده أو بعد كده", "PROMISED_DATE_PAST");
  const before = c.promisedDeliveryDate ? isoOf(c.promisedDeliveryDate) : null;
  if (before === input.date) throw new DomainError("ده نفس الميعاد الحالي");
  let earliest: string | null = null;
  if (!before || input.date < before) {
    const floor = await promisedDateFloor(tx, c.id);
    if (input.date < floor.day) {
      throw new DomainError(`أقرب ميعاد ممكن للعقد ده ${weekdayLabel(floor.day)}${floor.why ? ` — ${floor.why}` : ""}`, "PROMISED_BEFORE_FLOOR");
    }
    earliest = floor.day;
  }
  // A far contract not yet reserved moves its reserve day with the customer's date.
  const settingsNow = await getSettings(tx);
  const reserveFrom = c.reserveFrom && !c.farReservedAt ? addDays(input.date, -settingsNow.farReserveDays) : null;
  await tx.contract.update({
    where: { id: c.id },
    // A new date gets its own 100% payment reminder (DECISIONS 101).
    data: {
      promisedDeliveryDate: dayDate(input.date),
      paymentRemindedAt: null,
      ...(reserveFrom ? { reserveFrom: dayDate(reserveFrom) } : {}),
      ...(earliest ? { earliestWhenPromised: dayDate(earliest) } : {}),
    },
  });
  await audit(
    tx,
    actor,
    "contract.promised_date",
    "contract",
    c.id,
    { promisedDeliveryDate: before },
    { promisedDeliveryDate: input.date, reason: input.reason, ...(opts.by === "SUPPLIER" ? { by: "SUPPLIER", supplier: opts.supplier ?? null } : {}) },
  );
  const open = await tx.productionRequest.findMany({
    where: { contractId: c.id, status: { in: ["NEW", "IN_PROGRESS", "READY"] } },
    select: { divisionId: true },
  });
  const others = (ids: string[]) => [...new Set(ids)].filter((id) => id !== actor.id && id !== actor.realId);
  const title = `ميعاد تسليم عقد ${c.contractNumber} بقى ${dayLabel(input.date)}`;
  const why = opts.by === "SUPPLIER" ? `من مدير الانتريهات بعد ما تابع مع ${opts.supplier ?? "المورد"}: ${input.reason}` : input.reason;
  const body = `${before ? `كان ${dayLabel(before)} — ` : ""}${why}`;
  const link = `/contracts/${c.id}`;
  const toContract = others([c.salesUserId, ...(opts.by === "SUPPLIER" ? await branchManagers(tx, c.branchId) : [])]);
  if (toContract.length) {
    await notifyUsers(tx, toContract, {
      type: "contract.promised_date",
      titleAr: opts.by === "SUPPLIER" ? `${title} — كلّم العميل` : title,
      bodyAr: body,
      link,
    });
  }
  // «تصنيع» lines (DECISIONS 119) not in the warehouse yet are still owed by their division.
  const owedOutside = await tx.contractOutsideItem.findMany({
    where: { contractId: c.id, kind: "MADE", status: { not: "CANCELLED" }, arrivedAt: null, handedOverAt: null, divisionId: { not: null } },
    select: { divisionId: true },
  });
  const owing = [...open.map((o) => o.divisionId), ...owedOutside.map((o) => o.divisionId!)];
  const toFactory = owing.length ? others(await factoryManagers(tx, owing)) : [];
  if (toFactory.length) {
    await notifyUsers(tx, toFactory, { type: "contract.promised_date", titleAr: title, bodyAr: body, link: "/factory/shared" });
  }
  await evaluateCoordination(tx, c.id);
  await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
  return { ok: true as const, date: input.date, before, contract: c };
}
