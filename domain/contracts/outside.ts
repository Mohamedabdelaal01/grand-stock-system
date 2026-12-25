/**
 * Owner 2026-12-21 (DECISIONS 119): the new system is for standard models only. Anything special
 * (a custom colour, a model that is not on the system) is made and handed over by the old system
 * (the sheet). A contract may still name it as an "outside" line so the factory's room is right:
 *
 * - «تصنيع» (MADE): whole sets of a category, or pieces picked by name with a count each. It takes room in its division
 *   (wood: the daily queue, a piece = a fifth of a set; upholstery: the supplier it is ordered
 *   from) until the factory presses «خلصت» / «المورد بعته». The whole contract is then delivered
 *   together, never before `outsideMadeDays` (30) from the contract day.
 * - «من المعرض – خارج السيستم» (DISPLAY): a displayed piece of a model that is not on the
 *   system, sold as it is, from any showroom. No counts, no factory room, no date rule. Taken from
 *   another showroom's floor, it waits for the company manager (DECISIONS 126, `decideOutsideDisplay`):
 *   until he approves the contract is not ready and can't be delivered or closed.
 *
 * Neither is held, received by the warehouse or scanned at delivery.
 */
import { z } from "zod";
import { prisma, withTx, type Db, type Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, factoryManagers, notifyUsers, usersWithPermission, warehouseManagers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { qtySchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { outsidePieceShare, supplierDivisions } from "@/config/company";
import { assertCan, assertOwnBranch, can, roleFor, scopeContracts } from "@/lib/permissions";
import { assertDivisionAccess, divisionCodeForCategory } from "@/domain/factory/divisions";
import { pendingStart, workStartDay } from "@/domain/factory/start-day";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { floorPending, needsFloorApproval, pendingFloorWhere } from "./floor";
import { contractMachine } from "./state";
import { cairoToday, dayLabel, isoOf } from "./dates";
import type { Prisma } from "@/lib/generated/prisma/client";

/** One picked piece of an outside line: the category's piece name (or one typed) and its count. */
export const outsidePieceSchema = z.object({
  name: z.string().trim().min(1, { message: "اكتب اسم القطعة" }).max(40, { message: "اسم القطعة طويل أوي" }),
  qty: qtySchema,
});

export type OutsidePiece = z.infer<typeof outsidePieceSchema>;

export const outsideItemSchema = z
  .object({
    kind: z.enum(["MADE", "DISPLAY"]),
    categoryId: uuidSchema,
    /** Pieces instead of whole sets (each piece takes a fifth of a set when MADE). */
    isPiece: z.boolean().default(false),
    /** Whole sets; with pieces it is their total (worked out again on the server). */
    qty: qtySchema.default(1),
    /** isPiece: the pieces and the count of each (owner 2026-12-21). */
    pieces: z.array(outsidePieceSchema).max(20, { message: "قطع كتير أوي في سطر واحد" }).default([]),
    note: z.string().trim().min(2, { message: "اكتب ملاحظة (الموديل واللون)" }).max(300, { message: "الملاحظة طويلة أوي" }),
    /** DISPLAY: the showroom the piece stands in (own or another). */
    displayLocationId: uuidSchema.nullish(),
    /** DISPLAY: the customer won't take the displayed piece now — a new one is made like it. */
    remake: z.boolean().default(false),
  })
  .refine((i) => i.kind !== "DISPLAY" || !!i.displayLocationId, { message: "اختار المعرض اللي فيه القطعة", path: ["displayLocationId"] })
  .refine((i) => !i.isPiece || i.pieces.length > 0, { message: "علّم القطع اللي العميل عايزها", path: ["pieces"] })
  // Owner 2026-12-21 ("مينفعش يستلم المعروض قطع بيستلمه طقم كامل"): a displayed set goes whole.
  .refine((i) => i.kind !== "DISPLAY" || !i.isPiece, { message: "المعروض بيتباع طقم كامل بس", path: ["isPiece"] });

const round = (n: number) => Math.round(n * 1000) / 1000;

export type OutsideItemInput = z.infer<typeof outsideItemSchema>;

/** Sets a MADE line takes from its division (a whole set = 1, a piece = a fifth). Pure. */
export function outsideSets(i: { kind: string; isPiece: boolean; qty: number }): number {
  if (i.kind !== "MADE") return 0;
  return round(i.qty * (i.isPiece ? outsidePieceShare : 1));
}

/** Same names added up, order kept; nothing at zero. Pure. */
export function mergePieces(pieces: OutsidePiece[]): OutsidePiece[] {
  const out = new Map<string, number>();
  for (const p of pieces) if (p.qty > 0) out.set(p.name.trim(), (out.get(p.name.trim()) ?? 0) + p.qty);
  return [...out].map(([name, qty]) => ({ name, qty }));
}

/** A stored line's pieces (jsonb), read safely. */
export function piecesOf(raw: unknown): OutsidePiece[] {
  const parsed = z.array(outsidePieceSchema).safeParse(raw);
  return parsed.success ? parsed.data : [];
}

/** "طقم × 2" / "سرير × 1، كومود × 2" (a line saved before pieces had names: "قطعة × 3"). Pure. */
export function outsideWhat(i: { isPiece: boolean; qty: number; pieces?: unknown }): string {
  if (!i.isPiece) return `طقم × ${i.qty}`;
  const pieces = piecesOf(i.pieces);
  return pieces.length ? pieces.map((p) => `${p.name} × ${p.qty}`).join("، ") : `قطعة × ${i.qty}`;
}

/** "غرف نوم تصنيع — سرير × 1، كومود × 2" / "انتريهات من معرض فيصل — طقم × 1". */
export function outsideLabel(i: { kind: string; isPiece: boolean; qty: number; pieces?: unknown }, categoryName: string, placeName?: string | null): string {
  if (i.kind === "MADE") return `${categoryName} تصنيع — ${outsideWhat(i)}`;
  return `${categoryName} من ${placeName ? `معرض ${placeName.replace(/^فرع\s+/, "")}` : "المعرض"} — ${outsideWhat(i)}`;
}

export const OUTSIDE_KIND_AR = { MADE: "تصنيع", DISPLAY: "من المعرض – خارج السيستم" } as const;
export const OUTSIDE_STATUS_AR = { OPEN: "مفتوح", DONE: "خلص", CANCELLED: "اتلغى" } as const;

/** The division a category's «تصنيع» goes to (its division, else the mapped one). */
async function divisionOfCategory(db: Db, category: { nameAr: string; divisionId: string | null }) {
  if (category.divisionId) return category.divisionId;
  const d = await db.factoryDivision.findUnique({ where: { code: divisionCodeForCategory(category.nameAr) } });
  if (!d) throw new DomainError("أقسام المصنع مش متسجلة — كلّم الأدمن");
  return d.id;
}

/**
 * Check outside lines and give each its category, division and showroom names (no writes).
 * `contractWaits`: the lines join an open contract that already waits (a far contract holding
 * nothing), so a displayed set is made again there too.
 */
export async function resolveOutside(db: Db, items: OutsideItemInput[], opts: { contractWaits?: boolean } = {}) {
  if (!items.length) return [];
  const [categories, places] = await Promise.all([
    db.category.findMany({ where: { id: { in: items.map((i) => i.categoryId) } }, include: { division: true } }),
    db.location.findMany({ where: { id: { in: items.flatMap((i) => (i.displayLocationId ? [i.displayLocationId] : [])) } } }),
  ]);
  // Owner 2026-12-21 ("بيتطلبلها امر تصنيع … بتخلص في ١٥ يوم"): a displayed piece is not held while
  // the contract waits — the display stays and a new one is made like it (`displayRemakeDays`):
  // always in a contract with «تصنيع», or when the salesperson picks «يتعمله جديد».
  const waits = !!opts.contractWaits || items.some((i) => i.kind === "MADE");
  const out = [];
  for (const raw of items) {
    const pieces = raw.isPiece ? mergePieces(raw.pieces) : [];
    if (raw.isPiece && !pieces.length) throw new DomainError("علّم القطع اللي العميل عايزها", "NO_PIECES");
    const i = { ...raw, pieces, qty: raw.isPiece ? pieces.reduce((s, p) => s + p.qty, 0) : raw.qty };
    const cat = categories.find((c) => c.id === i.categoryId);
    if (!cat || !cat.isActive) throw new DomainError("القسم ده مش موجود أو موقوف", "BAD_CATEGORY");
    if (i.kind === "MADE") {
      const divisionId = await divisionOfCategory(db, cat);
      const division = cat.division ?? (await db.factoryDivision.findUniqueOrThrow({ where: { id: divisionId } }));
      out.push({ ...i, displayLocationId: null, categoryName: cat.nameAr, divisionId, divisionCode: division.code, placeName: null as string | null, fromDisplay: null as string | null, remade: false });
    } else {
      const place = places.find((p) => p.id === i.displayLocationId);
      if (!place || place.type !== "BRANCH" || !place.isActive) throw new DomainError("اختار معرض صحيح", "BAD_PLACE");
      if (waits || i.remake) {
        const divisionId = await divisionOfCategory(db, cat);
        const division = cat.division ?? (await db.factoryDivision.findUniqueOrThrow({ where: { id: divisionId } }));
        out.push({
          ...i,
          kind: "MADE" as const,
          note: `${i.note} — زي المعروض في ${place.nameAr}`,
          displayLocationId: null,
          categoryName: cat.nameAr,
          divisionId,
          divisionCode: division.code,
          placeName: null as string | null,
          fromDisplay: place.nameAr as string | null,
          remade: true,
        });
        continue;
      }
      out.push({ ...i, categoryName: cat.nameAr, divisionId: null as string | null, divisionCode: null as string | null, placeName: place.nameAr, fromDisplay: null as string | null, remade: false });
    }
  }
  return out;
}

export type ResolvedOutside = Awaited<ReturnType<typeof resolveOutside>>[number];

/** Per division, the sets the contract's «تصنيع» lines would take. */
export function outsideNeeds(items: Pick<ResolvedOutside, "kind" | "isPiece" | "qty" | "divisionId">[]) {
  return items.filter((i) => i.kind === "MADE" && i.divisionId).map((i) => ({ divisionId: i.divisionId!, sets: outsideSets(i) }));
}

/**
 * Write a contract's outside lines (inside the registering transaction). A set from another
 * showroom's floor is asked of the company manager; that showroom and the branch are told it waits.
 */
export async function insertOutsideItems(
  tx: Tx,
  actor: Actor,
  contract: { id: string; contractNumber: string; branchId: string; salesUserId: string; promisedDeliveryDate: Date | null },
  items: OutsideItemInput[],
  opts: { contractWaits?: boolean } = {},
) {
  const resolved = await resolveOutside(tx, items, opts);
  if (!resolved.length) return [];
  const created = [];
  for (const r of resolved) {
    created.push(
      await tx.contractOutsideItem.create({
        data: {
          contractId: contract.id,
          kind: r.kind,
          categoryId: r.categoryId,
          divisionId: r.divisionId,
          isPiece: r.isPiece,
          qty: r.qty,
          pieces: r.pieces,
          note: r.note,
          displayLocationId: r.displayLocationId ?? null,
          approvalRequestedAt: needsFloorApproval(r, contract.branchId) ? new Date() : null,
          createdBy: actor.id,
        },
      }),
    );
  }
  await audit(tx, actor, "contract.outside_add", "contract", contract.id, null, {
    items: resolved.map((r) => ({ kind: r.kind, category: r.categoryName, isPiece: r.isPiece, qty: r.qty, pieces: r.pieces, note: r.note, place: r.placeName })),
  });
  const branch = await tx.location.findUniqueOrThrow({ where: { id: contract.branchId }, select: { nameAr: true } });
  const promised = contract.promisedDeliveryDate ? ` — ميعاد التسليم ${dayLabel(contract.promisedDeliveryDate)}` : "";
  const byPlace = new Map<string, ResolvedOutside[]>();
  for (const r of resolved) {
    if (!needsFloorApproval(r, contract.branchId)) continue;
    byPlace.set(r.displayLocationId!, [...(byPlace.get(r.displayLocationId!) ?? []), r]);
  }
  for (const [placeId, list] of byPlace) {
    const place = list[0]!.placeName!;
    const what = `${list.map((r) => `${r.categoryName} (${outsideWhat(r)}): ${r.note}`).join("، ")} — عقد ${contract.contractNumber}`;
    await notifyUsers(tx, await usersWithPermission(tx, "borrow.decide"), {
      type: "outside.floor_pending",
      titleAr: `${branch.nameAr} عايز ياخد من أرضية ${place}`,
      bodyAr: `${what}${promised}. وافق أو ارفض`,
      link: "/dashboard#outside-approvals",
    });
    await notifyUsers(tx, await branchManagers(tx, placeId), {
      type: "contract.outside_display",
      titleAr: `${branch.nameAr} طالب طقم معروض عندك`,
      bodyAr: `${what}. ما تسلّمهوش لحد: مستني موافقة مدير الشركة`,
    });
    const told = [...new Set([contract.salesUserId, ...(await branchManagers(tx, contract.branchId))])].filter((id) => id !== actor.id);
    await notifyUsers(tx, told, {
      type: "outside.floor_waiting",
      titleAr: `عقد ${contract.contractNumber} مستني موافقة مدير الشركة ياخد من أرضية ${place}`,
      bodyAr: what,
      link: `/contracts/${contract.id}`,
    });
  }
  return created;
}

/**
 * The factory hears of a contract's «تصنيع» lines once they take room (no customer data): on a
 * near contract at once, on a far one when its branch manager approves. `ids` limits it to new lines.
 */
export async function notifyOutsideToFactory(tx: Tx, contractId: string, ids?: string[]) {
  const made = await tx.contractOutsideItem.findMany({
    where: { contractId, kind: "MADE", status: "OPEN", ...(ids ? { id: { in: ids } } : {}) },
    include: { category: true, contract: { select: { contractNumber: true, promisedDeliveryDate: true, branch: { select: { nameAr: true } } } } },
  });
  const byDivision = new Map<string, typeof made>();
  for (const m of made) byDivision.set(m.divisionId!, [...(byDivision.get(m.divisionId!) ?? []), m]);
  for (const [divisionId, list] of byDivision) {
    const c = list[0]!.contract;
    await notifyUsers(tx, await factoryManagers(tx, divisionId), {
      type: "contract.outside_made",
      titleAr: `تصنيع خاص جديد — عقد ${c.contractNumber} (${c.branch.nameAr})`,
      bodyAr: `${list.map((m) => `${outsideLabel(m, m.category.nameAr)}: ${m.note}`).join("، ")}. بيتعمل ويتسلّم من السيستم القديم، وبياخد مكانه في طاقة المصنع لحد ما تدوس «خلصت»${c.promisedDeliveryDate ? ` — ميعاد العميل ${dayLabel(c.promisedDeliveryDate)}` : ""}`,
      link: "/factory",
    });
  }
}

/**
 * Prisma filter: «تصنيع» lines that take factory room now — open, on a contract that is not
 * cancelled and not waiting for (or refused by) its branch manager's approval.
 */
export const countingOutsideWhere = {
  kind: "MADE",
  status: "OPEN",
  contract: {
    status: { not: "CANCELLED" },
    farRejectedAt: null,
    OR: [{ reserveFrom: null }, { farApprovedAt: { not: null } }, { farReservedAt: { not: null } }],
  },
} satisfies Prisma.ContractOutsideItemWhereInput;

const queueInclude = {
  category: { select: { nameAr: true } },
  contract: { select: { contractNumber: true, farApprovedAt: true, promisedDeliveryDate: true, branch: { select: { nameAr: true } } } },
} as const;

/** The day a counting line joined its division's queue (approval, or its own day if later). */
export function outsideSince(i: { createdAt: Date; contract: { farApprovedAt: Date | null } }): Date {
  const a = i.contract.farApprovedAt;
  return a && a > i.createdAt ? a : i.createdAt;
}

/** A division's counting «تصنيع» lines, for its queue (wood) — oldest first. */
export async function outsideQueueItems(db: Db, divisionId: string) {
  const rows = await db.contractOutsideItem.findMany({
    where: { ...countingOutsideWhere, divisionId },
    include: queueInclude,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    sets: outsideSets(r),
    since: outsideSince(r),
    contractId: r.contractId,
    contractNumber: r.contract.contractNumber,
    branch: r.contract.branch.nameAr,
    category: r.category.nameAr,
    note: r.note,
    what: outsideWhat(r),
    promised: r.contract.promisedDeliveryDate ? isoOf(r.contract.promisedDeliveryDate) : null,
  }));
}

/** «تصنيع» lines finished today in a division (they used today's room). */
export async function outsideDoneToday(db: Db, divisionId: string, today: string): Promise<number> {
  const rows = await db.contractOutsideItem.findMany({
    where: { kind: "MADE", divisionId, status: "DONE", doneAt: { gte: new Date(Date.now() - 36 * 3600_000) } },
  });
  return round(rows.filter((r) => r.doneAt && cairoToday(r.doneAt) === today).reduce((s, r) => s + outsideSets(r), 0));
}

/** Upholstery «تصنيع» lines ordered from a supplier and not sent yet (they count in his week). */
export async function outsideAtSuppliers(db: Db) {
  const rows = await db.contractOutsideItem.findMany({
    where: { ...countingOutsideWhere, supplier: { not: null }, supplierOrderedAt: { not: null } },
    orderBy: { supplierOrderedAt: "asc" },
  });
  return rows.map((r) => ({ id: r.id, supplier: r.supplier!.trim(), sets: outsideSets(r), orderedAt: r.supplierOrderedAt! }));
}

/** Is this «تصنيع» line's contract taking factory room yet (see `countingOutsideWhere`)? */
const countsNow = (c: { reserveFrom: Date | null; farApprovedAt: Date | null; farReservedAt: Date | null; farRejectedAt: Date | null }) =>
  !c.farRejectedAt && (!c.reserveFrom || !!c.farApprovedAt || !!c.farReservedAt);

/**
 * «طلبات المخصوص» rows (owner 2026-12-21): the «تصنيع» lines matching `where` — open ones (with
 * `pending`, also those whose far contract still waits for its branch manager) and the ones
 * finished in the last `closedDays`. No customer data.
 */
async function outsideRows(where: Prisma.ContractOutsideItemWhereInput, opts: { pending?: boolean; closedDays?: number } = {}) {
  const since = new Date(Date.now() - (opts.closedDays ?? 30) * 86_400_000);
  const openWhere: Prisma.ContractOutsideItemWhereInput = opts.pending
    ? { kind: "MADE", status: "OPEN", contract: { status: { not: "CANCELLED" }, farRejectedAt: null } }
    : countingOutsideWhere;
  const rows = await prisma.contractOutsideItem.findMany({
    where: { AND: [{ kind: "MADE" }, where, { OR: [openWhere, { status: "DONE", doneAt: { gte: since } }] }] },
    include: {
      category: { select: { nameAr: true } },
      contract: {
        select: {
          id: true, contractNumber: true, reserveFrom: true, farApprovedAt: true, farReservedAt: true, farRejectedAt: true,
          promisedDeliveryDate: true, createdAt: true, branch: { select: { nameAr: true } },
        },
      },
      division: { select: { id: true, code: true, nameAr: true } },
    },
  });
  const settings = await getSettings(prisma);
  const today = cairoToday();
  return rows
    .map((r) => {
      const supplierFlow = (supplierDivisions as readonly string[]).includes(r.division!.code);
      const open = r.status === "OPEN";
      const promised = r.contract.promisedDeliveryDate ? isoOf(r.contract.promisedDeliveryDate) : null;
      return {
        id: r.id,
        contractId: r.contract.id,
        divisionId: r.divisionId!,
        divisionCode: r.division!.code,
        divisionName: r.division!.nameAr,
        supplierFlow,
        contractNumber: r.contract.contractNumber,
        branch: r.contract.branch.nameAr,
        category: r.category.nameAr,
        what: outsideWhat(r),
        sets: outsideSets(r),
        note: r.note,
        supplier: r.supplier,
        orderedDay: r.supplierOrderedAt ? cairoToday(r.supplierOrderedAt) : null,
        open,
        /** Owner 2026-12-21: the day to start (order from the supplier) so it isn't in the warehouse early. */
        startOn: open && !r.supplierOrderedAt ? pendingStart(workStartDay({ promised, divisionCode: r.division!.code, custom: true }, settings), today) : null,
        arrived: !!r.arrivedAt,
        statusText: r.handedOverAt
          ? "اتسلّم للعميل"
          : r.arrivedAt
            ? "وصل المخزن"
          : !open
            ? supplierFlow ? `${r.supplier ?? "المورد"} بعته` : "المصنع خلّصه"
            : !countsNow(r.contract)
              ? "مستني موافقة مدير الفرع"
              : supplierFlow && r.supplier && r.supplierOrderedAt ? `عند ${r.supplier}` : supplierFlow ? "لسه ما اتطلبش من المورد" : "في المصنع",
        promised,
        createdDay: cairoToday(r.contract.createdAt),
        since: outsideSince(r).toISOString(),
      };
    })
    .sort((a, b) => Number(b.open) - Number(a.open) || (a.promised ?? "9999").localeCompare(b.promised ?? "9999") || a.since.localeCompare(b.since));
}

/**
 * The factory's «طلبات المخصوص» sheet (owner 2026-12-21: "تبقي زيها … وتبقي اسمها طلبات المخصوص"):
 * one row per «تصنيع» line of the divisions the actor sees, like «طلبات الفروع الاستاندر».
 */
export async function factoryOutsideItems(actor: Actor, divisionId: string | null) {
  const own = actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId ? actor.factoryDivisionId : null;
  const div = own ?? divisionId;
  return outsideRows(div ? { divisionId: div } : {});
}

export type FactoryOutsideRow = Awaited<ReturnType<typeof factoryOutsideItems>>[number];

/**
 * «طلبات التصنيع» split in two (owner 2026-12-21): the «تصنيع» lines the actor may see — a factory
 * manager his division's, everyone else the contracts he sees (`scopeContracts`), waiting ones too.
 */
export async function outsideRequests(actor: Actor) {
  if (actor.role === "FACTORY_MANAGER") return outsideRows(actor.factoryDivisionId ? { divisionId: actor.factoryDivisionId } : {});
  return outsideRows({ contract: scopeContracts(actor) }, { pending: true });
}

async function lockItem(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM contract_outside_items WHERE id = ${id}::uuid FOR UPDATE`;
  const item = await tx.contractOutsideItem.findUnique({ where: { id }, include: { contract: true, category: true, division: true } });
  if (!item) throw new NotFoundError("السطر ده مش موجود");
  return item;
}

export const outsideOrderSchema = z.object({ requestId: requestIdSchema, itemId: uuidSchema, supplier: z.string().trim().min(1, { message: "اختار المورد" }).max(40) });

/** Upholstery «تصنيع»: «اتطلب من المورد» — from now on it counts in that supplier's week. */
export async function orderOutsideFromSupplier(actor: Actor, raw: z.input<typeof outsideOrderSchema>) {
  assertCan(actor, "production.advance", "الطلب من المورد لمدير المصنع بس");
  const input = outsideOrderSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "outside.supplier_order", async (tx) => {
    const item = await lockItem(tx, input.itemId);
    if (item.kind !== "MADE" || !item.divisionId || !item.division) throw new DomainError("السطر ده مش تصنيع");
    assertDivisionAccess(actor, item.divisionId);
    if (!(supplierDivisions as readonly string[]).includes(item.division.code)) throw new DomainError("الطلب من المورد للانتريهات والركنات بس", "SUPPLIER_DIVISION");
    if (item.status !== "OPEN") throw new DomainError("السطر ده خلص أو اتلغى");
    if (item.supplierOrderedAt) throw new DomainError("ده اتطلب من المورد خلاص", "ALREADY_ORDERED");
    if (!(await getSettings(tx)).suppliers.includes(input.supplier)) throw new DomainError("المورد ده مش في القايمة — الأدمن يزوده من الإعدادات", "UNKNOWN_SUPPLIER");
    const now = new Date();
    await tx.contractOutsideItem.update({ where: { id: item.id }, data: { supplier: input.supplier, supplierOrderedAt: now } });
    await audit(tx, actor, "outside.supplier_order", "contract_outside_item", item.id, { supplier: item.supplier }, { supplier: input.supplier, supplierOrderedAt: now.toISOString() });
    await emit(tx, { type: "production" });
    return { supplier: input.supplier };
  });
}

export const outsideDoneSchema = z.object({ requestId: requestIdSchema, itemId: uuidSchema });

/** «خلصت» (wood) / «المورد بعته» (upholstery): the line stops taking factory room. */
export async function finishOutside(actor: Actor, raw: z.input<typeof outsideDoneSchema>) {
  assertCan(actor, "production.advance", "ده لمدير المصنع بس");
  const input = outsideDoneSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "outside.done", async (tx) => {
    const item = await lockItem(tx, input.itemId);
    if (item.kind !== "MADE" || !item.divisionId || !item.division) throw new DomainError("السطر ده مش تصنيع");
    assertDivisionAccess(actor, item.divisionId);
    if (item.status !== "OPEN") throw new DomainError("السطر ده خلص أو اتلغى");
    if ((supplierDivisions as readonly string[]).includes(item.division.code) && !item.supplierOrderedAt) {
      throw new DomainError("اطلبه من المورد الأول", "NOT_ORDERED");
    }
    const now = new Date();
    await tx.contractOutsideItem.update({ where: { id: item.id }, data: { status: "DONE", doneAt: now, doneBy: actor.id } });
    await audit(tx, actor, "outside.done", "contract_outside_item", item.id, { status: "OPEN" }, { status: "DONE" });
    // Owner's goal (gap review 2026-12-22): one fixed customer day. Finishing early is not an
    // invitation to move the date: the line still has to reach the warehouse, and the contract's
    // own ready notice (`notifyIfReadyForDelivery`) goes out once everything is in.
    await notifyUsers(tx, [item.contract.salesUserId, ...(await branchManagers(tx, item.contract.branchId))], {
      type: "contract.outside_done",
      titleAr: `${item.category.nameAr} تصنيع لعقد ${item.contract.contractNumber} خلص`,
      bodyAr: `${item.note} — جاي للمخزن. العقد يبقى جاهز لما المخزن يسجّل إنه وصل`,
      link: `/contracts/${item.contractId}`,
    });
    await notifyUsers(tx, await warehouseManagers(tx), {
      type: "contract.outside_done",
      titleAr: `تصنيع خاص لعقد ${item.contract.contractNumber} جاي للمخزن`,
      bodyAr: `${item.category.nameAr}: ${outsideWhat(item)} — لما يوصل دوس «وصل المخزن»`,
      link: "/warehouse#outside-coming",
    });
    await emit(tx, { type: "production" });
    await emit(tx, { type: "contract", ids: [item.contractId], branchId: item.contract.branchId });
    return { status: "DONE" as const };
  });
}

export const outsideArrivedSchema = z.object({ requestId: requestIdSchema, itemId: uuidSchema });

/**
 * Owner 2026-12-21: «وصل المخزن» — the warehouse records a «تصنيع» line arrived (no counts, no
 * serials). Until then the contract is not ready and can't be delivered. A line the factory didn't
 * mark finished is finished with it. Warehouse manager (or whoever receives production).
 */
export async function markOutsideArrived(actor: Actor, raw: z.input<typeof outsideArrivedSchema>) {
  assertCan(actor, "production.receive", "تسجيل الوصول للمخزن بس");
  const input = outsideArrivedSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "outside.arrived", async (tx) => {
    const item = await lockItem(tx, input.itemId);
    if (item.kind !== "MADE") throw new DomainError("السطر ده مش تصنيع");
    if (item.status === "CANCELLED" || item.contract.status !== "OPEN") throw new DomainError("السطر ده اتلغى أو العقد اتقفل");
    if (item.arrivedAt) throw new DomainError("اتسجّل إنه وصل قبل كده");
    const now = new Date();
    const finishing = item.status === "OPEN";
    await tx.contractOutsideItem.update({
      where: { id: item.id },
      data: { status: "DONE", arrivedAt: now, arrivedBy: actor.id, ...(finishing ? { doneAt: now, doneBy: actor.id } : {}) },
    });
    await audit(tx, actor, "outside.arrived", "contract_outside_item", item.id, { status: item.status, arrived: false }, { status: "DONE", arrived: true });
    const left = await tx.contractOutsideItem.count({
      where: { contractId: item.contractId, kind: "MADE", status: { not: "CANCELLED" }, arrivedAt: null, handedOverAt: null },
    });
    await notifyUsers(tx, [item.contract.salesUserId, ...(await branchManagers(tx, item.contract.branchId))], {
      type: "contract.outside_arrived",
      titleAr: `${item.category.nameAr} تصنيع لعقد ${item.contract.contractNumber} وصل المخزن`,
      bodyAr: left ? `${item.note} — لسه ${left} تصنيع خاص ما وصلش` : `${item.note} — كل التصنيع الخاص في العقد وصل`,
      link: `/contracts/${item.contractId}`,
    });
    await notifyIfReadyForDelivery(tx, item.contractId);
    await emit(tx, { type: "production" });
    await emit(tx, { type: "contract", ids: [item.contractId], branchId: item.contract.branchId });
    return { arrived: true as const, left };
  });
}

/** The warehouse home: «تصنيع» lines finished (or sent by the supplier) and not in yet. */
export async function outsideOnTheWay(actor: Actor) {
  const rows = await prisma.contractOutsideItem.findMany({
    where: {
      kind: "MADE",
      arrivedAt: null,
      handedOverAt: null,
      status: { not: "CANCELLED" },
      contract: { AND: [scopeContracts(actor), { status: "OPEN" }] },
    },
    include: {
      category: { select: { nameAr: true } },
      division: { select: { code: true } },
      contract: { select: { id: true, contractNumber: true, promisedDeliveryDate: true, branch: { select: { nameAr: true } } } },
    },
    orderBy: [{ doneAt: "asc" }, { createdAt: "asc" }],
    take: 300,
  });
  return rows
    .map((r) => {
      const supplierFlow = !!r.division && (supplierDivisions as readonly string[]).includes(r.division.code);
      return {
        id: r.id,
        contractId: r.contract.id,
        contractNumber: r.contract.contractNumber,
        branch: r.contract.branch.nameAr,
        label: `${r.category.nameAr} تصنيع — ${outsideWhat(r)}`,
        note: r.note,
        finished: r.status === "DONE",
        from: supplierFlow ? (r.supplier ?? "المورد") : "المصنع",
        doneAt: r.doneAt,
        promised: r.contract.promisedDeliveryDate ? isoOf(r.contract.promisedDeliveryDate) : null,
      };
    })
    .sort((a, b) => Number(b.finished) - Number(a.finished) || (a.promised ?? "9999").localeCompare(b.promised ?? "9999"));
}

export const decideOutsideSchema = z.object({
  requestId: requestIdSchema,
  itemId: uuidSchema,
  approve: z.boolean(),
  reason: z.string().trim().max(300).nullish(),
});

/**
 * DECISIONS 126 (owner 2026-12-25): the company manager decides whether a branch takes a displayed
 * set that is not on the system from another showroom's floor. Approved: the line stands and the
 * contract goes on. Refused (with a reason): the line is CANCELLED, the set stays on that floor and
 * the branch changes or cancels the contract.
 */
export async function decideOutsideDisplay(actor: Actor, raw: z.input<typeof decideOutsideSchema>) {
  assertCan(actor, "borrow.decide", "الموافقة على إن فرع ياخد من أرضية فرع تاني لمدير الشركة بس");
  const input = decideOutsideSchema.parse(raw);
  const reason = input.reason ?? "";
  if (!input.approve && reason.length < 3) throw new DomainError("اكتب سبب الرفض", "REASON_REQUIRED");
  return idempotent(input.requestId, actor.id, "outside.floor_decide", async (tx) => {
    const found = await tx.contractOutsideItem.findUnique({ where: { id: input.itemId }, select: { contractId: true } });
    if (!found) throw new NotFoundError("السطر ده مش موجود");
    // Contract row first, like a cancel or a delivery of the same contract.
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${found.contractId}::uuid FOR UPDATE`;
    const item = await lockItem(tx, input.itemId);
    if (!floorPending(item) || item.contract.status !== "OPEN") throw new DomainError("الطلب ده اتاخد فيه قرار أو العقد اتقفل", "NOT_PENDING", 409);
    const now = new Date();
    await tx.contractOutsideItem.update({
      where: { id: item.id },
      data: input.approve ? { approvedAt: now, approvedBy: actor.id } : { status: "CANCELLED", rejectedAt: now, rejectedBy: actor.id, rejectReason: reason },
    });
    const [branch, place] = await Promise.all([
      tx.location.findUniqueOrThrow({ where: { id: item.contract.branchId }, select: { nameAr: true } }),
      tx.location.findUniqueOrThrow({ where: { id: item.displayLocationId! }, select: { nameAr: true } }),
    ]);
    await audit(tx, actor, input.approve ? "outside.floor_approve" : "outside.floor_reject", "contract_outside_item", item.id, { status: item.status, approved: false }, {
      status: input.approve ? "OPEN" : "CANCELLED",
      approved: input.approve,
      takes: branch.nameAr,
      from: place.nameAr,
      reason: reason || null,
    });
    const what = `${item.category.nameAr} (${outsideWhat(item)}): ${item.note}`;
    const no = item.contract.contractNumber;
    await notifyUsers(tx, [...new Set([item.contract.salesUserId, ...(await branchManagers(tx, item.contract.branchId))])], {
      type: input.approve ? "outside.floor_approved" : "outside.floor_rejected",
      titleAr: input.approve ? `مدير الشركة وافق: عقد ${no} ياخد من أرضية ${place.nameAr}` : `مدير الشركة رفض: عقد ${no} مش هياخد من أرضية ${place.nameAr}`,
      bodyAr: input.approve ? what : `${what}. السبب: ${reason}. كلّم العميل، وعدّل العقد أو الغيه`,
      link: `/contracts/${item.contractId}`,
    });
    await notifyUsers(tx, await branchManagers(tx, item.displayLocationId!), {
      type: "contract.outside_display",
      titleAr: input.approve ? `مدير الشركة وافق: ${branch.nameAr} هياخد الطقم المعروض عندك (عقد ${no})` : `الطقم المعروض عندك فاضل معروض (عقد ${no})`,
      bodyAr: input.approve ? `${what}. بيتسلّم من السيستم القديم${item.contract.promisedDeliveryDate ? ` — ميعاد التسليم ${dayLabel(item.contract.promisedDeliveryDate)}` : ""}` : `${what}. مدير الشركة رفض`,
    });
    await notifyIfReadyForDelivery(tx, item.contractId);
    await emit(tx, { type: "contract", ids: [item.contractId], branchId: item.contract.branchId });
    return { approved: input.approve };
  });
}

/** The company manager's list: who takes what from whose floor (oldest first). */
export async function floorRequestsAwaiting(actor: Actor) {
  if (!can(actor, "borrow.decide")) return [];
  const rows = await prisma.contractOutsideItem.findMany({
    where: { ...pendingFloorWhere, contract: { status: "OPEN" } },
    include: {
      category: { select: { nameAr: true } },
      displayLocation: { select: { nameAr: true } },
      contract: { select: { id: true, contractNumber: true, customerName: true, promisedDeliveryDate: true, salesUserId: true, branch: { select: { nameAr: true } } } },
    },
    orderBy: { approvalRequestedAt: "asc" },
    take: 100,
  });
  const sales = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.contract.salesUserId))] } }, select: { id: true, nameAr: true } });
  return rows.map((r) => ({
    id: r.id,
    contractId: r.contract.id,
    contractNumber: r.contract.contractNumber,
    customerName: r.contract.customerName,
    salesName: sales.find((u) => u.id === r.contract.salesUserId)?.nameAr ?? "",
    branch: r.contract.branch.nameAr,
    place: r.displayLocation!.nameAr,
    what: `${r.category.nameAr} — ${outsideWhat(r)}`,
    note: r.note,
    promised: r.contract.promisedDeliveryDate ? isoOf(r.contract.promisedDeliveryDate) : null,
  }));
}

export type FloorRequest = Awaited<ReturnType<typeof floorRequestsAwaiting>>[number];

/** A contract was cancelled: its open outside lines stop (and stop taking factory room). */
export async function cancelOutsideItems(tx: Tx, actor: Actor, contractId: string) {
  const open = await tx.contractOutsideItem.findMany({ where: { contractId, status: "OPEN" }, include: { category: true } });
  if (!open.length) return 0;
  await tx.contractOutsideItem.updateMany({ where: { id: { in: open.map((o) => o.id) } }, data: { status: "CANCELLED" } });
  await audit(tx, actor, "contract.outside_cancel", "contract", contractId, null, { items: open.map((o) => o.id) });
  const c = await tx.contract.findUniqueOrThrow({ where: { id: contractId }, select: { contractNumber: true, branchId: true } });
  for (const o of open.filter((x) => needsFloorApproval(x, c.branchId))) {
    await notifyUsers(tx, await branchManagers(tx, o.displayLocationId!), {
      type: "contract.outside_display",
      titleAr: `الطقم المعروض عندك فاضل معروض (عقد ${c.contractNumber})`,
      bodyAr: `العقد اتلغى — ${o.category.nameAr} (${outsideWhat(o)}): ${o.note}`,
    });
  }
  const made = [...new Set(open.filter((o) => o.kind === "MADE" && o.divisionId).map((o) => o.divisionId!))];
  if (made.length) {
    await notifyUsers(tx, await factoryManagers(tx, made), {
      type: "contract.outside_cancelled",
      titleAr: `التصنيع الخاص لعقد ${c.contractNumber} اتلغى`,
      bodyAr: open.filter((o) => o.kind === "MADE").map((o) => `${o.category.nameAr}: ${o.note}`).join("، "),
      link: "/factory",
    });
  }
  return open.length;
}

/**
 * Contract edit (owner 2026-12-22, gap review): the branch manager takes outside lines off an open
 * contract. Only lines nothing has happened to yet (the edit lock, `manufacturingStarted`, already
 * refuses once a «تصنيع» line is ordered, finished or due to start). The line is CANCELLED, never
 * deleted; the factory division that counted it and another showroom whose displayed set was sold
 * are told. Caller holds the contract row lock. Returns the labels taken off.
 */
export async function removeOutsideItems(
  tx: Tx,
  actor: Actor,
  contract: { id: string; contractNumber: string; branchId: string; reserveFrom: Date | null; farApprovedAt: Date | null; farReservedAt: Date | null; farRejectedAt: Date | null },
  ids: string[],
  reason: string | null,
) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return [];
  await tx.$queryRaw`SELECT id FROM contract_outside_items WHERE id = ANY(${wanted}::uuid[]) ORDER BY id FOR UPDATE`;
  const items = await tx.contractOutsideItem.findMany({
    where: { id: { in: wanted }, contractId: contract.id },
    include: { category: { select: { nameAr: true } }, displayLocation: { select: { nameAr: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (items.length !== wanted.length) throw new DomainError("السطر ده مش في العقد ده", "BAD_OUTSIDE_ITEM");
  for (const i of items) {
    if (i.status !== "OPEN" || i.supplierOrderedAt || i.arrivedAt || i.handedOverAt) {
      throw new DomainError(`${outsideLabel(i, i.category.nameAr, i.displayLocation?.nameAr)}: اتطلب أو خلص أو اتلغى قبل كده — مينفعش يتشال`, "OUTSIDE_NOT_OPEN");
    }
  }
  await tx.contractOutsideItem.updateMany({ where: { id: { in: wanted } }, data: { status: "CANCELLED" } });
  const labels = items.map((i) => outsideLabel(i, i.category.nameAr, i.displayLocation?.nameAr));
  await audit(tx, actor, "contract.outside_remove", "contract", contract.id, { items: items.map((i) => ({ id: i.id, status: i.status })) }, {
    items: items.map((i, n) => ({ id: i.id, status: "CANCELLED", label: labels[n], note: i.note })),
    reason,
  });
  // The factory only knew of lines that were already counting (a far contract's after its approval).
  const made = countsNow(contract) ? items.filter((i) => i.kind === "MADE" && i.divisionId) : [];
  for (const divisionId of new Set(made.map((i) => i.divisionId!))) {
    await notifyUsers(tx, await factoryManagers(tx, divisionId), {
      type: "contract.outside_cancelled",
      titleAr: `تصنيع خاص لعقد ${contract.contractNumber} اتشال من العقد`,
      bodyAr: `${made.filter((i) => i.divisionId === divisionId).map((i) => `${i.category.nameAr} (${outsideWhat(i)}): ${i.note}`).join("، ")} — مش محتاج يتعمل`,
      link: "/factory#outside",
    });
  }
  const elsewhere = items.filter((i) => i.kind === "DISPLAY" && i.displayLocationId && i.displayLocationId !== contract.branchId);
  for (const placeId of new Set(elsewhere.map((i) => i.displayLocationId!))) {
    await notifyUsers(tx, await branchManagers(tx, placeId), {
      type: "contract.outside_display",
      titleAr: `الطقم المعروض عندك فاضل معروض (عقد ${contract.contractNumber})`,
      bodyAr: `العقد اتعدّل: ${elsewhere.filter((i) => i.displayLocationId === placeId).map((i) => `${i.category.nameAr} (${outsideWhat(i)}): ${i.note}`).join("، ")}`,
    });
  }
  return labels;
}

/** A contract was delivered: its «من المعرض» lines are handed over with it. */
export async function closeDisplayItems(tx: Tx, contractId: string) {
  await tx.contractOutsideItem.updateMany({ where: { contractId, kind: "DISPLAY", status: "OPEN" }, data: { status: "DONE", doneAt: new Date() } });
}

/** Outside lines still to hand over with the contract (not cancelled, not ticked yet). */
export async function outsideToHandOver(db: Db, contractId: string) {
  const rows = await db.contractOutsideItem.findMany({
    where: { contractId, status: { not: "CANCELLED" }, handedOverAt: null },
    include: { category: { select: { nameAr: true } }, displayLocation: { select: { nameAr: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: outsideLabel(r, r.category.nameAr, r.displayLocation?.nameAr),
    note: r.note,
    /** A «تصنيع» line that has not arrived in the warehouse yet (can't be handed over). */
    making: r.kind === "MADE" && !r.arrivedAt,
    /** A set of another showroom's floor the company manager has not approved yet (DECISIONS 126). */
    waitsApproval: floorPending(r),
  }));
}

export type OutsideHandOver = Awaited<ReturnType<typeof outsideToHandOver>>[number];

/**
 * The contract's last delivery: every outside line must be ticked «اتسلّم» (handed over with the
 * rest). A «تصنيع» line is handed over only after the warehouse recorded it arrived.
 */
export async function handOverOutsideItems(tx: Tx, actor: Actor, contractId: string, ticked: string[]) {
  const left = await outsideToHandOver(tx, contractId);
  const waiting = left.filter((o) => o.waitsApproval);
  if (waiting.length) {
    throw new DomainError(`مستني موافقة مدير الشركة: ${waiting.map((o) => o.label).join("، ")}`, "OUTSIDE_NOT_APPROVED");
  }
  const notIn = left.filter((o) => o.making);
  if (notIn.length) {
    throw new DomainError(`لسه ما وصلش المخزن: ${notIn.map((o) => o.label).join("، ")}`, "OUTSIDE_NOT_ARRIVED");
  }
  const missing = left.filter((o) => !ticked.includes(o.id));
  if (missing.length) {
    throw new DomainError(`علّم «اتسلّم» على اللي خارج السيستم كمان: ${missing.map((o) => o.label).join("، ")}`, "OUTSIDE_NOT_TICKED");
  }
  const now = new Date();
  for (const o of left) {
    await tx.contractOutsideItem.update({
      where: { id: o.id },
      data: { status: "DONE", handedOverAt: now, handedOverBy: actor.id, ...(o.kind === "DISPLAY" ? { doneAt: now } : {}) },
    });
  }
  return left;
}

/**
 * Close a contract that has outside lines only, once nothing is left to make: by hand when the old
 * system handed it over («اتسلّم للعميل»), or by housekeeping on its delivery day. 0 = not closable.
 */
async function closeOutsideOnly(tx: Tx, actor: Actor, contractId: string, now: Date, byHand: boolean) {
  await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId}::uuid FOR UPDATE`;
  const c = await tx.contract.findUnique({ where: { id: contractId }, include: { outsideItems: true, requirements: true } });
  if (!c) throw new NotFoundError("العقد مش موجود");
  const fail = (msg: string) => {
    if (byHand) throw new DomainError(msg, "NOT_OUTSIDE_READY");
    return 0;
  };
  if (c.status !== "OPEN") return fail("العقد ده مقفول");
  if (!c.outsideItems.length || c.requirements.some((r) => r.qtyRequired > 0)) return fail("العقد ده فيه قطع استاندر، بيتسلّم من «سلّم للعميل»");
  if (c.outsideItems.some((i) => i.kind === "MADE" && i.status !== "CANCELLED" && !i.arrivedAt)) return fail("التصنيع اللي في العقد لسه ما وصلش المخزن");
  if (c.outsideItems.some(floorPending)) return fail("مستني موافقة مدير الشركة على الطقم اللي من أرضية فرع تاني");
  if (c.outsideItems.every((i) => i.status === "CANCELLED")) return fail("كل اللي في العقد اتلغى — عدّل العقد أو الغيه");
  if (byHand && roleFor(actor, "delivery.deliver") === "BRANCH_MANAGER") assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك");
  contractMachine.assert("OPEN", "DELIVERED");
  await tx.contract.update({ where: { id: c.id }, data: { status: "DELIVERED", deliveredAt: now } });
  if (byHand) await handOverOutsideItems(tx, actor, c.id, c.outsideItems.map((i) => i.id));
  else await closeDisplayItems(tx, c.id);
  await audit(tx, actor, byHand ? "contract.outside_handed_over" : "contract.outside_closed", "contract", c.id, { status: "OPEN" }, { status: "DELIVERED" });
  const to = [c.salesUserId, ...(await branchManagers(tx, c.branchId))].filter((id) => id !== actor.id && id !== actor.realId);
  await notifyUsers(tx, [...new Set(to)], {
    type: "contract.delivered",
    titleAr: `عقد ${c.contractNumber} ${byHand ? "اتسلّم للعميل" : "اتقفل"}`,
    bodyAr: byHand ? `كل اللي فيه خارج السيستم، و${actor.nameAr} سجّل إنه اتسلّم` : "كل اللي فيه خارج السيستم، وجه ميعاد تسليمه ووصل المخزن",
    link: `/contracts/${c.id}`,
  });
  await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
  return 1;
}

export const handOverOutsideSchema = z.object({ requestId: requestIdSchema, contractId: uuidSchema });

/**
 * «اتسلّم للعميل» on a contract that is all outside lines: the warehouse manager or the contract
 * branch's manager records that the old system handed it over, and the contract closes.
 */
export async function handOverOutside(actor: Actor, raw: z.input<typeof handOverOutsideSchema>) {
  assertCan(actor, "delivery.deliver", "التسليم للمخزن أو مدير الفرع");
  const input = handOverOutsideSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "contract.outside_hand_over", async (tx) => {
    await closeOutsideOnly(tx, actor, input.contractId, new Date(), true);
    return { status: "DELIVERED" as const };
  });
}

/**
 * Housekeeping: a contract with outside lines only (nothing for the warehouse to deliver) closes
 * on its delivery day once the factory finished its «تصنيع» lines.
 */
export async function outsideOnlyCloseSweep(now = new Date()) {
  const today = cairoToday(now);
  const due = await prisma.contract.findMany({
    where: {
      status: "OPEN",
      promisedDeliveryDate: { lte: new Date(`${today}T00:00:00Z`) },
      outsideItems: { some: {} },
      requirements: { none: { qtyRequired: { gt: 0 } } },
    },
    select: { id: true },
    take: 200,
  });
  let closed = 0;
  for (const d of due) closed += await withTx((tx) => closeOutsideOnly(tx, SYSTEM_ACTOR, d.id, now, false));
  return closed;
}

/** The contract page: every outside line with where it stands. */
export async function contractOutsideItems(contractId: string) {
  const rows = await prisma.contractOutsideItem.findMany({
    where: { contractId },
    include: { category: { select: { nameAr: true } }, displayLocation: { select: { nameAr: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: outsideLabel(r, r.category.nameAr, r.displayLocation?.nameAr),
    note: r.note,
    status: r.status,
    supplier: r.supplier,
    ordered: !!r.supplierOrderedAt,
    doneAt: r.doneAt,
    handedOver: !!r.handedOverAt,
    arrived: !!r.arrivedAt,
    /** DECISIONS 126: a set of another showroom's floor and the company manager's answer. */
    floor: !r.approvalRequestedAt ? null : r.rejectedAt ? ("REJECTED" as const) : r.approvedAt ? ("APPROVED" as const) : r.status === "OPEN" ? ("PENDING" as const) : null,
    rejectReason: r.rejectReason,
  }));
}

/** The edit page: the outside lines that can still be taken off (open, nothing happened to them). */
export async function editableOutsideItems(contractId: string) {
  const rows = await prisma.contractOutsideItem.findMany({
    where: { contractId, status: "OPEN", supplierOrderedAt: null, arrivedAt: null, handedOverAt: null },
    include: { category: { select: { nameAr: true } }, displayLocation: { select: { nameAr: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({ id: r.id, kind: r.kind, label: outsideLabel(r, r.category.nameAr, r.displayLocation?.nameAr), note: r.note }));
}
