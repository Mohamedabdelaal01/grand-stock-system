/**
 * Owner 2026-12-21 (DECISIONS 113): the branch manager edits an open contract — the customer's
 * name or phone, pieces taken off, pieces or sets added. A colour change is both in one save
 * (take the old colour off, add the new one). Owner 2026-12-22: pieces change only until the
 * contract goes into manufacturing (`manufacturingStarted`); after that only the customer's name
 * and phone. Everything happens in one transaction:
 * - a piece taken off frees what was held or reserved for it (R8 offers run), shrinks a
 *   production request the factory has not started (cancelled when nothing is left), and lets a
 *   started one finish into free stock (whole request → STOCK purpose, like a cancelled contract);
 * - added pieces go through the same path as a new contract (`registerContractRequest`): held from
 *   stock, the rest sent to the factory;
 * - outside lines (DECISIONS 119; owner 2026-12-22, gap review) follow the same save: «شيل» cancels
 *   an open «تصنيع» / «من المعرض» line (`removeOutsideItems`), and new ones are added like on the
 *   contract form — «تصنيع» only on a far contract that holds nothing yet;
 * - a `contract_changes` row keeps what changed, who and why (shown on the contract page).
 */
import { z } from "zod";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { factoryManagers, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { phoneSchema, qtySchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, assertOwnBranch } from "@/lib/permissions";
import { releaseAllocation, type ReleasedUnit } from "@/domain/reservations/allocate";
import { showroomManagers } from "@/domain/reservations/borrow";
import { afterRelease, closeOffersForRequest } from "@/domain/production/offers";
import { evaluateCoordination } from "@/domain/factory/coordination";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { locationName } from "@/domain/notifications/facts";
import { editLockedMessage, manufacturingStarted } from "./edit-lock";
import { contractLineSchema } from "./schema";
import { previewContract, registerContractRequest } from "./service";
import { isDeferred } from "./far";
import { outsideItemSchema, outsideLabel, removeOutsideItems, resolveOutside } from "./outside";
import { isoOf, weekdayLabel } from "./dates";
import { DELIVERED_RELEASE_REASON } from "./state";

export const editContractSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  customerName: z.string().trim().min(2, { message: "اكتب اسم العميل" }).max(120),
  customerPhone: phoneSchema,
  removals: z.array(z.object({ requirementId: uuidSchema, qty: qtySchema })).max(200).default([]),
  lines: z.array(contractLineSchema).max(40).default([]),
  /** Outside lines taken off: ids of the contract's open «تصنيع» / «من المعرض» lines. */
  outsideRemovals: z.array(uuidSchema).max(20).default([]),
  /** Outside lines added, as on the contract form. */
  outside: z.array(outsideItemSchema).max(20).default([]),
  reason: z.string().trim().max(500).nullish(),
});
export type EditContractInput = z.input<typeof editContractSchema>;

export interface EditContractResult {
  contractId: string;
  removed: number;
  added: number;
  held: number;
  short: number;
  released: number;
  /** Outside lines taken off and added. */
  outsideRemoved: number;
  outsideAdded: number;
  /** Production requests the edit changed ("PRQ-… قلّ 1", "اتلغى", "بقى للمخزون"). */
  production: string[];
  /** The added pieces can't make the customer's date: the earliest day they can (YYYY-MM-DD). */
  lateFor: string | null;
}

interface ProdChange {
  requestId: string;
  code: string;
  divisionId: string;
  status: string;
  reduced: number;
  toStock: number;
}

const RELEASE_ORDER = { PENDING: 0, APPROVED: 1 } as Record<string, number>;

/** "دولاب — مودرن بني" */
function pieceLabel(p: { pieceType: { nameAr: string }; variant: { model: { nameAr: string }; finish: { nameAr: string } } }) {
  return `${p.pieceType.nameAr} — ${p.variant.model.nameAr} ${p.variant.finish.nameAr}`;
}

export async function editContract(actor: Actor, raw: EditContractInput): Promise<EditContractResult> {
  assertCan(actor, "contract.edit", "تعديل العقد لمدير الفرع بس");
  const input = editContractSchema.parse(raw);
  const piecesChange = input.removals.length > 0 || input.lines.length > 0 || input.outsideRemovals.length > 0 || input.outside.length > 0;
  const reason = input.reason?.trim() || null;
  if (piecesChange && (!reason || reason.length < 3)) throw new DomainError("اكتب سبب التعديل", "REASON_REQUIRED");

  return idempotent(input.requestId, actor.id, "contract.edit", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const c = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!c) throw new NotFoundError("العقد مش موجود");
    assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك");
    if (c.status !== "OPEN") throw new DomainError("العقد ده مقفول — مينفعش يتعدّل", "CONTRACT_CLOSED");

    const customerChanged = input.customerName !== c.customerName || input.customerPhone !== c.customerPhone;
    if (!customerChanged && !piecesChange) throw new DomainError("مفيش حاجة اتغيّرت", "NO_CHANGE");
    // Owner 2026-12-22: once anything of the contract is being made, its pieces are locked.
    if (piecesChange) {
      const making = await manufacturingStarted(tx, c.id);
      if (making) throw new DomainError(editLockedMessage(making), "CONTRACT_IN_MANUFACTURING");
    }

    // Pieces taken off: one entry per requirement, never more than what the customer hasn't got yet.
    const wanted = new Map<string, number>();
    for (const r of input.removals) wanted.set(r.requirementId, (wanted.get(r.requirementId) ?? 0) + r.qty);
    if (wanted.size) await tx.$queryRaw`SELECT id FROM contract_requirements WHERE id = ANY(${[...wanted.keys()]}::uuid[]) ORDER BY id FOR UPDATE`;
    const reqs = await tx.contractRequirement.findMany({
      where: { contractId: c.id },
      include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
    });
    for (const [id, n] of wanted) {
      const r = reqs.find((x) => x.id === id);
      if (!r) throw new DomainError("القطعة دي مش في العقد ده", "BAD_REQUIREMENT");
      const owed = r.qtyRequired - r.qtyDelivered;
      if (n > owed) {
        throw new DomainError(
          owed > 0 ? `${pieceLabel(r.pieceSku)}: تقدر تشيل ${owed} بس (الباقي اتسلّم)` : `${pieceLabel(r.pieceSku)} اتسلّمت خلاص — لو رجعت اعمل مرتجع`,
          "REMOVE_TOO_MANY",
        );
      }
    }
    const owedAfter = reqs.reduce((s, r) => s + r.qtyRequired - r.qtyDelivered - (wanted.get(r.id) ?? 0), 0);
    // A contract may be outside lines only: it is empty when none of those is left either.
    const outsideRemovals = [...new Set(input.outsideRemovals)];
    const outsideNow = await tx.contractOutsideItem.count({ where: { contractId: c.id, status: { not: "CANCELLED" }, handedOverAt: null } });
    const outsideAfter = outsideNow - outsideRemovals.length + input.outside.length;
    if (owedAfter === 0 && !input.lines.length && outsideAfter <= 0) {
      const delivered = reqs.reduce((s, r) => s + r.qtyDelivered, 0);
      throw new DomainError(
        delivered > 0 ? "كده مفيش حاجة فاضلة للعميل — استخدم «الغي الباقي» بدل التعديل" : "كده العقد فاضي — لو العميل لغى كل حاجة استخدم «الغي العقد»",
        "EDIT_EMPTIES_CONTRACT",
      );
    }

    const before = { customerName: c.customerName, customerPhone: c.customerPhone };
    const summary: string[] = [];
    if (customerChanged) {
      await tx.contract.update({ where: { id: c.id }, data: { customerName: input.customerName, customerPhone: input.customerPhone } });
      const parts = [];
      if (input.customerName !== c.customerName) parts.push(`الاسم من «${c.customerName}» لـ «${input.customerName}»`);
      if (input.customerPhone !== c.customerPhone) parts.push(`الموبايل من ${c.customerPhone} لـ ${input.customerPhone}`);
      summary.push(`بيانات العميل: ${parts.join("، ")}`);
    }

    // ── Take pieces off ──
    const why = `تعديل العقد: ${reason ?? ""}`.trim();
    const released: ReleasedUnit[] = [];
    const touchedReservations = new Set<string>();
    const borrowPlaces = new Set<string>();
    const prod = new Map<string, ProdChange>();
    const removedLog: { piece: string; qty: number }[] = [];
    for (const [id, n] of wanted) {
      const r = reqs.find((x) => x.id === id)!;
      const newRequired = r.qtyRequired - n;
      await tx.contractRequirement.update({ where: { id: r.id }, data: { qtyRequired: newRequired } });
      removedLog.push({ piece: pieceLabel(r.pieceSku), qty: n });
      const keep = newRequired - r.qtyDelivered;

      // Free what is held or reserved beyond what is still owed: holds first, newest first.
      const allocs = await tx.allocation.findMany({
        where: { requirementId: r.id, isActive: true },
        include: { reservation: true },
        orderBy: { createdAt: "desc" },
      });
      allocs.sort((a, b) => (RELEASE_ORDER[a.reservation.status] ?? 2) - (RELEASE_ORDER[b.reservation.status] ?? 2));
      const extra = Math.max(0, allocs.length - keep);
      for (const a of allocs.slice(0, extra)) {
        const freed = await releaseAllocation(tx, actor, a, why);
        if (freed) released.push(freed);
        touchedReservations.add(a.reservationId);
        if (a.reservation.source === "DISPLAY_BORROW" && a.reservation.approverLocationId) borrowPlaces.add(a.reservation.approverLocationId);
      }

      // Production for this piece beyond what is still needed: shrink NEW requests, let started ones finish into stock.
      const needFromFactory = Math.max(0, keep - (allocs.length - extra));
      const lines = await tx.productionRequestLine.findMany({
        where: { requirementId: r.id, request: { status: { in: ["NEW", "IN_PROGRESS", "READY"] } } },
        include: { request: true },
        orderBy: { request: { createdAt: "desc" } },
      });
      lines.sort((a, b) => (a.request.status === "NEW" ? 0 : 1) - (b.request.status === "NEW" ? 0 : 1));
      let excess = lines.reduce((s, l) => s + l.qty - l.qtyReceived, 0) - needFromFactory;
      for (const l of lines) {
        if (excess <= 0) break;
        const open = l.qty - l.qtyReceived;
        if (open <= 0) continue;
        const d = Math.min(excess, open);
        await tx.$queryRaw`SELECT id FROM production_requests WHERE id = ${l.requestId}::uuid FOR UPDATE`;
        const pc = prod.get(l.requestId) ?? { requestId: l.requestId, code: l.request.code, divisionId: l.request.divisionId, status: l.request.status, reduced: 0, toStock: 0 };
        if (l.request.status === "NEW") {
          await tx.productionRequestLine.update({ where: { id: l.id }, data: { qty: { decrement: d } } });
          pc.reduced += d;
        } else {
          // Already being made: the pieces enter the warehouse free (the receipt keeps what the
          // contract no longer needs FREE). A line wholly unneeded stops pointing at the contract.
          if (d === open) await tx.productionRequestLine.update({ where: { id: l.id }, data: { requirementId: null } });
          pc.toStock += d;
        }
        prod.set(l.requestId, pc);
        excess -= d;
      }
    }

    // Reservations left with nothing on them close.
    for (const id of touchedReservations) {
      const active = await tx.allocation.count({ where: { reservationId: id, isActive: true } });
      const delivered = await tx.allocation.count({ where: { reservationId: id, releaseReason: DELIVERED_RELEASE_REASON } });
      if (active === 0 && delivered === 0) {
        const r = await tx.reservation.findUniqueOrThrow({ where: { id } });
        if (r.status === "PENDING" || r.status === "APPROVED") {
          await tx.reservation.update({ where: { id }, data: { status: "CANCELLED", reason: why, decidedBy: r.decidedBy ?? actor.id, decidedAt: r.decidedAt ?? new Date() } });
        }
      }
    }

    // Production requests: cancel what is left with nothing to make; a started one with no contract piece left becomes STOCK.
    const prodSummary: string[] = [];
    const wh = prod.size ? await tx.location.findFirst({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } }) : null;
    for (const pc of prod.values()) {
      const pr = await tx.productionRequest.findUniqueOrThrow({ where: { id: pc.requestId }, include: { lines: true } });
      let outcome: "reduced" | "cancelled" | "stock" | "extra" = pc.reduced ? "reduced" : "extra";
      if (pr.status === "NEW" && pr.lines.every((l) => l.qty - l.qtyReceived <= 0)) {
        await tx.productionRequest.update({ where: { id: pr.id }, data: { status: "CANCELLED", cancelReason: why, cancelledAt: new Date() } });
        await closeOffersForRequest(tx, pr.id);
        outcome = "cancelled";
      } else if (pr.status !== "NEW" && pr.purpose === "CONTRACT" && pr.lines.every((l) => !l.requirementId)) {
        await tx.productionRequest.update({
          where: { id: pr.id },
          data: { purpose: "STOCK", contractId: null, originalContractId: c.id, destinationLocationId: wh?.id ?? pr.destinationLocationId },
        });
        outcome = "stock";
      }
      await audit(tx, actor, "production.contract_edited", "production_request", pr.id, { status: pc.status, purpose: "CONTRACT" }, {
        reduced: pc.reduced,
        toStock: pc.toStock,
        outcome,
        reason,
      });
      const text =
        outcome === "cancelled"
          ? `طلب ${pr.code} اتلغى`
          : outcome === "stock"
            ? `طلب ${pr.code} بقى للمخزون`
            : outcome === "reduced"
              ? `طلب ${pr.code} قلّ ${pc.reduced} قطعة`
              : `${pc.toStock} قطعة من طلب ${pr.code} هتدخل المخزن متاحة`;
      prodSummary.push(text);
      await notifyUsers(tx, await factoryManagers(tx, pr.divisionId), {
        type: outcome === "cancelled" ? "production.cancelled" : "production.reduced",
        titleAr: text,
        bodyAr:
          outcome === "reduced" || outcome === "cancelled"
            ? `عقد ${c.contractNumber} اتعدّل — مش محتاج يتصنّع`
            : `عقد ${c.contractNumber} اتعدّل — كمّل التصنيع والقطع هتدخل المخزن متاحة`,
        link: `/production/${pr.id}`,
      });
      await emit(tx, { type: "production", ids: [pr.id] });
    }

    for (const placeId of borrowPlaces) {
      await notifyUsers(tx, await showroomManagers(tx, placeId), {
        type: "borrow.stays",
        titleAr: `القطع المعروضة عندك فاضلة معروضة (عقد ${c.contractNumber})`,
        bodyAr: `العقد اتعدّل — ${reason ?? ""}`,
        link: "/notifications",
      });
    }
    // ── Take outside lines off (cancelled, never deleted; the factory and the showroom are told) ──
    const outsideRemoved = await removeOutsideItems(tx, actor, c, outsideRemovals, reason);
    const removedText = [...removedLog.map((x) => `${x.piece} × ${x.qty}`), ...outsideRemoved];
    if (removedText.length) summary.push(`شال: ${removedText.join("، ")}`);

    // ── Add pieces: the same path as a new contract (hold what exists, the rest to the factory) ──
    let added = 0;
    let held = 0;
    let short = 0;
    let lateFor: string | null = null;
    // A far contract that holds nothing makes a displayed set again instead of holding it.
    const outsideIn = input.outside.map((o) => (o.kind === "DISPLAY" && isDeferred(c) ? { ...o, remake: true } : o));
    let outsideAdded: string[] = [];
    if (input.lines.length || outsideIn.length) {
      if (c.promisedDeliveryDate) {
        const { earliest } = await previewContract(tx, actor, { lines: input.lines, outside: outsideIn });
        if (earliest.day > isoOf(c.promisedDeliveryDate)) lateFor = earliest.day;
      }
      outsideAdded = (await resolveOutside(tx, outsideIn, { contractWaits: isDeferred(c) })).map((o) => outsideLabel(o, o.categoryName, o.placeName));
      const res = await registerContractRequest(tx, actor, {
        requestId: crypto.randomUUID(),
        contractNumber: c.contractNumber,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        notes: null,
        promisedDeliveryDate: null,
        lines: input.lines,
        outside: outsideIn,
        snapshot: undefined,
      });
      added = res.pieces.reduce((s, p) => s + p.qty, 0);
      held = res.held + res.borrowed;
      short = res.short;
      const variants = await tx.variant.findMany({
        where: { id: { in: input.lines.map((l) => l.variantId) } },
        include: { model: true, finish: true, pieces: { include: { pieceType: true } } },
      });
      const addedText = input.lines.map((l) => {
        const v = variants.find((x) => x.id === l.variantId)!;
        const what = l.kind === "SET" ? "طقم" : v.pieces.find((p) => p.id === l.pieceSkuId)?.pieceType.nameAr ?? "";
        return `${what} — ${v.model.nameAr} ${v.finish.nameAr} × ${l.qty}`;
      });
      summary.push(`زوّد: ${[...addedText, ...outsideAdded].join("، ")}`);
    }
    if (prodSummary.length) summary.push(`المصنع: ${prodSummary.join("، ")}`);
    if (released.length) summary.push(`رجع متاح: ${released.length} قطعة`);

    await tx.contractChange.create({
      data: {
        contractId: c.id,
        userId: actor.realId ?? actor.id,
        summary: summary.join("\n"),
        reason,
        details: {
          customer: customerChanged ? { before, after: { customerName: input.customerName, customerPhone: input.customerPhone } } : null,
          removed: removedLog,
          added: input.lines,
          outsideRemoved,
          outsideAdded,
          production: [...prod.values()].map((p) => ({ code: p.code, reduced: p.reduced, toStock: p.toStock })),
          released: released.length,
        },
      },
    });
    await audit(tx, actor, "contract.edit", "contract", c.id, before, {
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      removals: [...wanted].map(([requirementId, qty]) => ({ requirementId, qty })),
      lines: input.lines,
      outsideRemovals,
      outside: outsideIn,
      reason,
      released: released.length,
      production: [...prod.values()],
    });

    // Removing a missing piece can complete the contract; adding one can un-complete it.
    await notifyIfReadyForDelivery(tx, c.id);
    await evaluateCoordination(tx, c.id);

    const branch = await locationName(tx, c.branchId);
    const others = [c.salesUserId].filter((id) => id !== actor.id && id !== actor.realId);
    await notifyUsers(tx, others, {
      type: "contract.edited",
      titleAr: `عقد ${c.contractNumber} اتعدّل`,
      bodyAr: `${actor.nameAr}: ${summary.join(" — ")}${reason ? ` — السبب: ${reason}` : ""}${lateFor ? ` — القطع الجديدة أقرب ميعاد ليها ${weekdayLabel(lateFor)}` : ""}`,
      link: `/contracts/${c.id}`,
    });
    if (released.length) {
      await notifyUsers(tx, await warehouseManagers(tx), {
        type: "contract.edited",
        titleAr: `${released.length} قطعة رجعت متاحة (عقد ${c.contractNumber} اتعدّل)`,
        bodyAr: `${branch} — ${reason ?? ""}`,
        link: `/contracts/${c.id}`,
      });
    }
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
    await emit(tx, { type: "reservation", ids: [c.id], branchId: c.branchId });
    await emit(tx, { type: "stock" });
    if (outsideRemoved.length || outsideAdded.length) await emit(tx, { type: "production" });

    return {
      contractId: c.id,
      removed: [...wanted.values()].reduce((s, n) => s + n, 0),
      added,
      outsideRemoved: outsideRemoved.length,
      outsideAdded: outsideAdded.length,
      held,
      short,
      released: released.length,
      production: prodSummary,
      lateFor,
    };
  });
}
