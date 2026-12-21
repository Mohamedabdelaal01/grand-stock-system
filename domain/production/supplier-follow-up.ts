import { prisma, withTx, type Db } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { factoryManagers, notifyUsers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { scopeProduction } from "@/lib/permissions";
import { supplierDivisions } from "@/config/company";
import { addDays, cairoToday, daysBetween, isoOf } from "@/domain/contracts/dates";

/**
 * Owner 2026-12-21 (DECISIONS 111): the upholstery manager follows up with the supplier
 * `supplierFollowUpDays` days before the customer's delivery. A row is an upholstery request still
 * not in the warehouse (NEW, IN_PROGRESS or READY) whose customer day (the contract's promised
 * date, else the request's "needed by") is that close or already passed. Pieces are what is still
 * to come (ordered − received).
 */
export interface SupplierDueRow {
  id: string;
  code: string;
  contractNumber: string | null;
  purpose: "CONTRACT" | "DISPLAY" | "STOCK";
  model: string;
  finish: string;
  /** Still to come from the supplier, e.g. "فوتيه × 2، كنبة 3 × 1". */
  pieces: string;
  branch: string;
  supplier: string | null;
  /** «المورد بعته» was pressed (READY, DECISIONS 110): on its way to the warehouse. */
  sent: boolean;
  /** Cairo day "اتطلب من المورد" was pressed; null = not ordered yet. */
  orderedDay: string | null;
  expected: string | null;
  /** The customer's day, YYYY-MM-DD. */
  due: string;
  /** Days from today to `due`; negative = late. */
  daysLeft: number;
  urgent: boolean;
}

const cairoDayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

async function dueRows(db: Db, where: Prisma.ProductionRequestWhereInput, days: number, today: string): Promise<SupplierDueRow[]> {
  const until = addDays(today, days);
  const rows = await db.productionRequest.findMany({
    where: {
      AND: [
        where,
        { status: { in: ["NEW", "IN_PROGRESS", "READY"] }, division: { code: { in: [...supplierDivisions] } } },
        {
          OR: [
            { contract: { promisedDeliveryDate: { not: null, lte: new Date(`${until}T00:00:00Z`) } } },
            { contract: { promisedDeliveryDate: null }, neededBy: { not: null, lte: new Date(`${until}T00:00:00Z`) } },
            { contractId: null, neededBy: { not: null, lte: new Date(`${until}T00:00:00Z`) } },
          ],
        },
      ],
    },
    include: {
      branch: { select: { nameAr: true } },
      contract: { select: { contractNumber: true, promisedDeliveryDate: true } },
      variant: { include: { model: { select: { nameAr: true } }, finish: { select: { nameAr: true } } } },
      lines: { include: { pieceSku: { include: { pieceType: { select: { nameAr: true } } } } } },
    },
    take: 500,
  });
  return rows
    .map((r) => {
      const due = isoOf((r.contract?.promisedDeliveryDate ?? r.neededBy)!);
      return {
        id: r.id,
        code: r.code,
        contractNumber: r.contract?.contractNumber ?? null,
        purpose: r.purpose,
        model: r.variant.model.nameAr,
        finish: r.variant.finish.nameAr,
        pieces: r.lines
          .filter((l) => l.qty - l.qtyReceived > 0)
          .map((l) => `${l.pieceSku.pieceType.nameAr} × ${l.qty - l.qtyReceived}`)
          .join("، "),
        branch: r.branch.nameAr,
        supplier: r.supplier,
        sent: r.status === "READY",
        orderedDay: r.supplierOrderedAt ? cairoDayOf(r.supplierOrderedAt) : null,
        expected: r.expectedReadyDate ? isoOf(r.expectedReadyDate) : null,
        due,
        daysLeft: daysBetween(today, due),
        urgent: r.priority === "URGENT",
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft || Number(b.urgent) - Number(a.urgent) || (a.supplier ?? "").localeCompare(b.supplier ?? "", "ar"));
}

/** The follow-up list for the factory page, scoped like every production read (R14). */
export async function supplierFollowUp(actor: Actor, divisionId?: string | null, today = cairoToday()) {
  const s = await getSettings(prisma);
  const days = Number(s.supplierFollowUpDays) || 0;
  if (!days) return { days, rows: [] as SupplierDueRow[] };
  const rows = await dueRows(prisma, { AND: [scopeProduction(actor), divisionId ? { divisionId } : {}] }, days, today);
  return { days, rows };
}

/** Cairo hour from which the daily reminder goes out (housekeeping runs every 15 minutes). */
const REMIND_FROM_HOUR = 9;

/**
 * Once a Cairo day, each manager of an upholstery division gets one line: how many requests must
 * arrive from the suppliers within the window (and how many are already late), linking to the list.
 */
export async function supplierFollowUpSweep(now = new Date()): Promise<{ notified: number }> {
  const s = await getSettings(prisma);
  const days = Number(s.supplierFollowUpDays) || 0;
  if (!days) return { notified: 0 };
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" }).format(now));
  if (hour < REMIND_FROM_HOUR) return { notified: 0 };
  const today = cairoToday(now);
  const divisions = await prisma.factoryDivision.findMany({ where: { isActive: true, code: { in: [...supplierDivisions] } }, select: { id: true } });
  let notified = 0;
  for (const d of divisions) {
    const rows = await dueRows(prisma, { divisionId: d.id }, days, today);
    if (!rows.length) continue;
    const late = rows.filter((r) => r.daysLeft < 0).length;
    const notOrdered = rows.filter((r) => !r.orderedDay).length;
    await withTx(async (tx) => {
      const users = await factoryManagers(tx, d.id);
      // One a day: skip whoever already got today's line (a Cairo day).
      const had = await tx.notification.findMany({
        where: { userId: { in: users }, type: "production.supplier_follow_up", createdAt: { gte: new Date(now.getTime() - 30 * 3_600_000) } },
        select: { userId: true, createdAt: true },
      });
      const already = new Set(had.filter((h) => cairoDayOf(h.createdAt) === today).map((h) => h.userId));
      const to = users.filter((u) => !already.has(u));
      if (!to.length) return;
      await notifyUsers(tx, to, {
        type: "production.supplier_follow_up",
        titleAr: `${rows.length} طلب لازم يوصل من الموردين خلال ${days} أيام — تابع معاهم`,
        bodyAr: [late ? `${late} متأخرين عن ميعاد العميل` : null, notOrdered ? `${notOrdered} لسه ما اتطلبوش من المورد` : null].filter(Boolean).join(" — ") || "افتح القايمة وكلّم كل مورد على طلباته",
        link: "/factory#supplier-follow-up",
      });
      notified += to.length;
    });
  }
  return { notified };
}

