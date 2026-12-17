/**
 * Owner 2026-12-17: a contract's missing pieces go to the factory on their own once the branch
 * manager agrees — when he approves the held pieces, registers the contract himself, or presses
 * "ابعت النواقص للمصنع" on a contract that holds nothing. One automatic CONTRACT request per model,
 * for exactly what is still short (pieces already in production are not short). Far contracts use
 * the same writer (domain/contracts/far.ts).
 */
import { z } from "zod";
import type { Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { getSettings } from "@/domain/core/settings";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, assertOwnBranch } from "@/lib/permissions";
import { insertProductionRequest } from "@/domain/production/service";
import { defaultNeededBy, isoOf } from "./dates";
import { requirementStatus } from "./requirements";

/** Write one automatic CONTRACT request per model for what the contract still lacks. */
export async function sendShortagesToFactory(tx: Tx, actor: Actor, contractId: string, notes: string) {
  const settings = await getSettings(tx);
  const contract = await tx.contract.findUniqueOrThrow({ where: { id: contractId } });
  const rows = (await requirementStatus(tx, [contractId])).filter((r) => r.qtyShort > 0);
  if (!rows.length) return [];
  const pieces = await tx.pieceSku.findMany({ where: { id: { in: rows.map((r) => r.pieceSkuId) } }, select: { id: true, variantId: true } });
  const byVariant = new Map<string, { pieceSkuId: string; qty: number; requirementId: string }[]>();
  for (const r of rows) {
    const vId = pieces.find((p) => p.id === r.pieceSkuId)!.variantId;
    const list = byVariant.get(vId) ?? [];
    list.push({ pieceSkuId: r.pieceSkuId, qty: r.qtyShort, requirementId: r.requirementId });
    byVariant.set(vId, list);
  }
  const wh = await tx.location.findFirst({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } });
  if (!wh) throw new DomainError("مفيش مخزن متسجل");
  const promised = contract.promisedDeliveryDate ? isoOf(contract.promisedDeliveryDate) : null;
  const neededBy = defaultNeededBy(promised, settings.productionBufferDays);
  const created: { id: string; code: string }[] = [];
  for (const [variantId, lines] of byVariant) {
    const variant = await tx.variant.findUniqueOrThrow({ where: { id: variantId }, include: { model: true, finish: true } });
    created.push(
      await insertProductionRequest(tx, actor, {
        branchId: contract.branchId,
        purpose: "CONTRACT",
        contract,
        variant,
        destinationId: wh.id,
        attachmentId: null,
        notes,
        neededBy,
        urgent: false,
        clientRequestId: crypto.randomUUID(),
        lines,
        isAuto: true,
      }),
    );
  }
  return created;
}

/**
 * The branch manager agreed: remember it on the contract (later shortages, e.g. a refused
 * display set, follow on their own) and send what is short now. Caller holds the contract lock.
 * Far contracts are left to their own flow.
 */
export async function approveShortages(tx: Tx, actor: Actor, contractId: string) {
  const c = await tx.contract.findUniqueOrThrow({ where: { id: contractId } });
  if (c.status !== "OPEN" || c.reserveFrom) return [];
  if (!c.shortagesApprovedAt) await tx.contract.update({ where: { id: c.id }, data: { shortagesApprovedAt: new Date() } });
  const created = await sendShortagesToFactory(tx, actor, c.id, `طلب تلقائي: نواقص عقد ${c.contractNumber}`);
  if (created.length) {
    await audit(tx, actor, "contract.shortages_to_factory", "contract", c.id, null, { requests: created.map((x) => x.code) });
  }
  return created;
}

/** Something on an approved contract became short again (a refused display set): send it too. */
export async function followUpShortages(tx: Tx, actor: Actor, contractId: string) {
  await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId}::uuid FOR UPDATE`;
  const c = await tx.contract.findUnique({ where: { id: contractId } });
  if (!c || c.status !== "OPEN" || c.reserveFrom || !c.shortagesApprovedAt) return [];
  return approveShortages(tx, actor, contractId);
}

export const sendShortagesSchema = z.object({ requestId: requestIdSchema, contractId: uuidSchema });

/** "ابعت النواقص للمصنع": the branch manager sends a contract's missing pieces in one press. */
export async function sendContractShortages(actor: Actor, raw: z.input<typeof sendShortagesSchema>) {
  assertCan(actor, "production.create", "بعت النواقص للمصنع لمدير الفرع بس");
  const input = sendShortagesSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "contract.shortages", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const c = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!c) throw new NotFoundError("العقد مش موجود");
    assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك");
    if (c.status !== "OPEN") throw new DomainError("العقد ده مقفول");
    if (c.reserveFrom) throw new DomainError("العقد ده تسليمه بعيد — وافق عليه من المطلوب منك");
    const created = await approveShortages(tx, actor, c.id);
    if (!created.length) throw new DomainError("مفيش نواقص محتاجة تصنيع في العقد ده", "NOT_SHORT");
    await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
    return { requests: created.length };
  });
}
