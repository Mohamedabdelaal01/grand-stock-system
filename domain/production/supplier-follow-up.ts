import { prisma, withTx, type Db } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { factoryManagers, notifyUsers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { scopeContracts, scopeProduction } from "@/lib/permissions";
import { supplierDivisions } from "@/config/company";
import { addDays, cairoToday, daysBetween, isoOf } from "@/domain/contracts/dates";
import { outsideWhat } from "@/domain/contracts/outside";
import { workStartDay, type StartDaySettings } from "@/domain/factory/start-day";

/**
 * Owner 2026-12-21 (DECISIONS 111): the upholstery manager follows up with the supplier
 * `supplierFollowUpDays` days before the customer's delivery. A row is an upholstery request still
 * not in the warehouse (NEW, IN_PROGRESS or READY) whose customer day (the contract's promised
 * date, else the request's "needed by") is that close or already passed. Pieces are what is still
 * to come (ordered − received).
 *
 * Owner 2026-12-22 (gap review): a «تصنيع» line of an upholstery category (DECISIONS 119) is
 * followed up the same way until the warehouse records it arrived («وصل المخزن»). Its row has
 * `kind` OUTSIDE and no request page.
 *
 * With start days (owner 2026-12-21) a far contract's upholstery is due from the supplier on the
 * very day the customer window opens, so a delay could only be seen after it happened. The list
 * therefore also opens (`why`) the same number of days before the SUPPLIER's own expected day, and
 * on the day a far contract's work should be ordered from the supplier (`orderOn`).
 */
export interface SupplierDueRow {
  /** REQUEST: a production request (`id` is its id). OUTSIDE: a «تصنيع» line (`id` is the line's id). */
  kind: "REQUEST" | "OUTSIDE";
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
  /**
   * Why the row is listed: the customer's day is close (CUSTOMER), the supplier's expected day is
   * close or passed (SUPPLIER_DAY), or the day to order it from the supplier has come (ORDER_DAY).
   */
  why: "CUSTOMER" | "SUPPLIER_DAY" | "ORDER_DAY";
  /** Not ordered yet, and it has a day to be ordered on (far contracts, «تصنيع» lines): that day. */
  orderOn: string | null;
}

const cairoDayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

/** Which rows to read: the production requests and the «تصنيع» lines of the same reader. */
interface DueScope {
  requests: Prisma.ProductionRequestWhereInput;
  outside: Prisma.ContractOutsideItemWhereInput;
}

/** Upholstery «تصنيع» lines the factory already knows of, not in the warehouse, due by `until`. */
async function outsideDueRows(db: Db, where: Prisma.ContractOutsideItemWhereInput, until: string, today: string, settings: StartDaySettings, orderHorizon: string): Promise<SupplierDueRow[]> {
  const far = orderHorizon > until ? orderHorizon : until;
  const rows = await db.contractOutsideItem.findMany({
    where: {
      AND: [
        where,
        {
          kind: "MADE",
          status: { not: "CANCELLED" },
          arrivedAt: null,
          handedOverAt: null,
          division: { code: { in: [...supplierDivisions] } },
          contract: {
            status: "OPEN",
            farRejectedAt: null,
            promisedDeliveryDate: { not: null, lte: new Date(`${far}T00:00:00Z`) },
            // Like `countingOutsideWhere`: a far contract's lines reach the factory on its manager's approval.
            OR: [{ reserveFrom: null }, { farApprovedAt: { not: null } }, { farReservedAt: { not: null } }],
          },
        },
      ],
    },
    include: {
      category: { select: { nameAr: true } },
      contract: { select: { contractNumber: true, promisedDeliveryDate: true, branch: { select: { nameAr: true } } } },
      division: { select: { code: true } },
    },
    take: 500,
  });
  return rows.flatMap((r) => {
    const due = isoOf(r.contract.promisedDeliveryDate!);
    // Every «تصنيع» line has a day to be ordered on (`workStartDay`).
    const orderOn = r.status === "OPEN" && !r.supplierOrderedAt ? workStartDay({ promised: due, divisionCode: r.division?.code ?? "UPH", custom: true }, settings) : null;
    const why = due <= until ? ("CUSTOMER" as const) : orderOn && orderOn <= today ? ("ORDER_DAY" as const) : null;
    if (!why) return [];
    return [{
      kind: "OUTSIDE" as const,
      why,
      orderOn,
      id: r.id,
      code: "تصنيع خاص",
      contractNumber: r.contract.contractNumber,
      purpose: "CONTRACT" as const,
      model: `${r.category.nameAr} تصنيع`,
      finish: r.note,
      pieces: outsideWhat(r),
      branch: r.contract.branch.nameAr,
      supplier: r.supplier,
      sent: r.status === "DONE",
      orderedDay: r.supplierOrderedAt ? cairoDayOf(r.supplierOrderedAt) : null,
      expected: null,
      due,
      daysLeft: daysBetween(today, due),
      urgent: false,
    }];
  });
}

async function dueRows(db: Db, scope: DueScope, days: number, today: string): Promise<SupplierDueRow[]> {
  const until = addDays(today, days);
  const where = scope.requests;
  const settings = await getSettings(db);
  const whole = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  // start day ≤ today ⇔ customer's day ≤ today + warehouse days + supplier days (`workStartDay`).
  const orderHorizon = addDays(today, whole(settings.farReserveDays) + whole(settings.leadDaysUph));
  const outside = await outsideDueRows(db, scope.outside, until, today, settings, orderHorizon);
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
            // Ordered, and the supplier's own day is close or passed.
            { status: "IN_PROGRESS", expectedReadyDate: { not: null, lte: new Date(`${until}T00:00:00Z`) } },
            // A far contract's request whose day to be ordered has come.
            {
              status: "NEW",
              supplierOrderedAt: null,
              purpose: "CONTRACT",
              contract: { reserveFrom: { not: null }, promisedDeliveryDate: { not: null, lte: new Date(`${orderHorizon}T00:00:00Z`) } },
            },
          ],
        },
      ],
    },
    include: {
      branch: { select: { nameAr: true } },
      contract: { select: { contractNumber: true, promisedDeliveryDate: true, reserveFrom: true } },
      division: { select: { code: true } },
      variant: { include: { model: { select: { nameAr: true } }, finish: { select: { nameAr: true } } } },
      lines: { include: { pieceSku: { include: { pieceType: { select: { nameAr: true } } } } } },
    },
    take: 500,
  });
  const requests: SupplierDueRow[] = rows.map((r) => {
      const customer = r.contract?.promisedDeliveryDate ?? r.neededBy;
      const expectedDay = r.expectedReadyDate ? isoOf(r.expectedReadyDate) : null;
      // A request with no customer's day at all is listed by the supplier's own day.
      const due = customer ? isoOf(customer) : expectedDay!;
      const orderOn =
        r.status === "NEW" && !r.supplierOrderedAt && r.purpose === "CONTRACT" && r.contract?.reserveFrom && r.contract.promisedDeliveryDate
          ? workStartDay({ promised: isoOf(r.contract.promisedDeliveryDate), divisionCode: r.division.code, custom: false }, settings)
          : null;
      const why = customer && due <= until ? ("CUSTOMER" as const) : r.status === "IN_PROGRESS" && expectedDay && expectedDay <= until ? ("SUPPLIER_DAY" as const) : ("ORDER_DAY" as const);
      return {
        kind: "REQUEST" as const,
        why,
        orderOn,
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
    });
  return [...requests, ...outside].sort((a, b) => a.daysLeft - b.daysLeft || Number(b.urgent) - Number(a.urgent) || (a.supplier ?? "").localeCompare(b.supplier ?? "", "ar"));
}

/** The follow-up list for the factory page, scoped like every production read (R14). */
export async function supplierFollowUp(actor: Actor, divisionId?: string | null, today = cairoToday()) {
  const s = await getSettings(prisma);
  const days = Number(s.supplierFollowUpDays) || 0;
  if (!days) return { days, rows: [] as SupplierDueRow[] };
  // A factory manager sees his division's «تصنيع» lines; anyone else the contracts he may see.
  const own = actor.role === "FACTORY_MANAGER" ? actor.factoryDivisionId ?? null : null;
  const div = own ?? divisionId ?? null;
  const rows = await dueRows(
    prisma,
    {
      requests: { AND: [scopeProduction(actor), divisionId ? { divisionId } : {}] },
      outside: { AND: [div ? { divisionId: div } : {}, actor.role === "FACTORY_MANAGER" ? {} : { contract: scopeContracts(actor) }] },
    },
    days,
    today,
  );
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
    const rows = await dueRows(prisma, { requests: { divisionId: d.id }, outside: { divisionId: d.id } }, days, today);
    if (!rows.length) continue;
    const late = rows.filter((r) => r.daysLeft < 0).length;
    const toOrder = rows.filter((r) => r.why === "ORDER_DAY").length;
    const coming = rows.length - toOrder;
    const notOrdered = rows.filter((r) => !r.orderedDay && r.why !== "ORDER_DAY").length;
    const supplierLate = rows.filter((r) => r.why === "SUPPLIER_DAY" && r.expected && r.expected < today).length;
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
        titleAr: coming
          ? `${coming} طلب لازم يوصل من الموردين خلال ${days} أيام — تابع معاهم`
          : `${toOrder} طلب جه يوم طلبهم من المورد`,
        bodyAr:
          [
            late ? `${late} متأخرين عن ميعاد العميل` : null,
            supplierLate ? `${supplierLate} ميعاد المورد بتاعهم عدّى` : null,
            notOrdered ? `${notOrdered} لسه ما اتطلبوش من المورد` : null,
            coming && toOrder ? `${toOrder} جه يوم طلبهم من المورد` : null,
          ]
            .filter(Boolean)
            .join(" — ") || "افتح القايمة وكلّم كل مورد على طلباته",
        link: "/factory#supplier-follow-up",
      });
      notified += to.length;
    });
  }
  return { notified };
}

