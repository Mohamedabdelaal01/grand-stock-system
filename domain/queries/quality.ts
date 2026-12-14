import { prisma } from "@/lib/db";
import type { RejectionReason } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError } from "@/domain/core/errors";
import { can } from "@/lib/permissions";
import { photosOf } from "@/domain/production/attachments";
import { REJECTION_REASON_AR } from "@/domain/production/labels";

export interface RejectionRow {
  id: string;
  createdAt: Date;
  qty: number;
  reason: RejectionReason;
  reasonAr: string;
  note: string | null;
  pieceName: string;
  model: string;
  finish: string;
  requestId: string;
  requestCode: string;
  createdByName: string;
  photoIds: string[];
}

const include = {
  creator: true,
  requestLine: { include: { pieceSku: { include: { pieceType: true } }, request: { include: { variant: { include: { model: true, finish: true } } } } } },
} as const;

async function toRows(rows: Awaited<ReturnType<typeof findRejections>>): Promise<RejectionRow[]> {
  const photos = await photosOf(prisma, "production_rejection", rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    qty: r.qty,
    reason: r.reason,
    reasonAr: REJECTION_REASON_AR[r.reason],
    note: r.note,
    pieceName: r.requestLine.pieceSku.pieceType.nameAr,
    model: r.requestLine.request.variant.model.nameAr,
    finish: r.requestLine.request.variant.finish.nameAr,
    requestId: r.requestLine.request.id,
    requestCode: r.requestLine.request.code,
    createdByName: r.creator.nameAr,
    photoIds: photos.get(r.id) ?? [],
  }));
}

function findRejections(where: NonNullable<Parameters<typeof prisma.productionRejection.findMany>[0]>["where"], take = 500) {
  return prisma.productionRejection.findMany({ where, include, orderBy: { createdAt: "desc" }, take });
}

/** Follow-up 03: a division manager sees only his division's rejections. */
function divisionScope(actor: Actor) {
  return actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId ? { requestLine: { request: { divisionId: actor.factoryDivisionId } } } : {};
}

/** B3: rejections of one production request. The caller has already checked the request is visible. */
export async function rejectionsForRequest(requestId: string) {
  return toRows(await findRejections({ requestLine: { requestId } }));
}

/** The first instant of the current month in Cairo (R16: stored UTC, shown Cairo). */
export function monthStart(now = new Date(), tz = "Africa/Cairo") {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit" }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  const guess = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, 1));
  // Offset of the zone at that moment (Cairo is UTC+2 or +3 depending on daylight saving).
  const local = new Date(guess.toLocaleString("en-US", { timeZone: tz }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local.getTime() - utc.getTime()));
}

/** B3: "جودة المصنع" — this month's rejections by reason and by model, with drill-down. */
export async function qualitySummary(actor: Actor, now = new Date()) {
  if (!can(actor, "quality.view")) throw new ForbiddenError();
  const from = monthStart(now);
  const rows = await findRejections({ createdAt: { gte: from }, ...divisionScope(actor) }, 5000);
  const byReason = new Map<RejectionReason, number>();
  const byModel = new Map<string, { modelId: string; model: string; qty: number }>();
  for (const r of rows) {
    byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + r.qty);
    const m = r.requestLine.request.variant.model;
    const cur = byModel.get(m.id) ?? { modelId: m.id, model: m.nameAr, qty: 0 };
    cur.qty += r.qty;
    byModel.set(m.id, cur);
  }
  const reworked = await prisma.productionRequest.count({ where: { reworkCount: { gt: 0 }, updatedAt: { gte: from } } });
  return {
    from,
    total: rows.reduce((s, r) => s + r.qty, 0),
    reworked,
    byReason: [...byReason.entries()].map(([reason, qty]) => ({ reason, reasonAr: REJECTION_REASON_AR[reason], qty })).sort((a, b) => b.qty - a.qty),
    byModel: [...byModel.values()].sort((a, b) => b.qty - a.qty),
  };
}

/** Drill-down list behind the card. No customer data is included. */
export async function listRejections(actor: Actor, opts: { reason?: RejectionReason; modelId?: string; month?: boolean } = {}) {
  if (!can(actor, "quality.view")) throw new ForbiddenError();
  return toRows(
    await findRejections({
      AND: [
        divisionScope(actor),
        opts.reason ? { reason: opts.reason } : {},
        opts.modelId ? { requestLine: { request: { variant: { modelId: opts.modelId } } } } : {},
        opts.month !== false ? { createdAt: { gte: monthStart() } } : {},
      ],
    }),
  );
}
