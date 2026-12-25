import { prisma, withTx, type Tx, type Db } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, notifyUsers, usersWithPermission, warehouseManagers } from "@/domain/core/notify";
import { cairoTime, firstName, locationName } from "@/domain/notifications/facts";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { factoryEarliest, formatSets, linesSets, round } from "@/domain/factory/capacity";
import { supplierFinishIfAdded, supplierPlan } from "@/domain/factory/supplier-capacity";
import { supplierDivisions } from "@/config/company";
import { divisionForVariant, divisionShortName } from "@/domain/factory/divisions";
import { getSettings } from "@/domain/core/settings";
import { actsAs, assertCan, assertOwnBranch, can } from "@/lib/permissions";
import { lockUnit, moveUnit } from "@/domain/stock/movements";
import { freeCounts, pickFreeUnits, releaseAllocation, type ReleasedUnit } from "@/domain/reservations/allocate";
import type { LockedUnit } from "@/domain/stock/movements";
import { afterRelease } from "@/domain/production/offers";
import { onContractCancelled } from "@/domain/production/service";
import { contractRequestSchema, daySchema, type ContractRequestInput } from "./schema";
import { DISPLAY_REMAKE_LABEL, OUTSIDE_MADE_LABEL, earliestDelivery, type EarliestDelivery } from "./earliest";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";
import { addDays, cairoToday, dayDate, dayLabel, isoOf, weekdayLabel } from "./dates";
import { reasonSchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { z } from "zod";
import { expandLine } from "./requirements";
import { applyPromisedDate } from "./promised-date";
import { DELIVERED_RELEASE_REASON, contractMachine } from "./state";
import { farReserveFrom, isDeferred, sendFarToFactory } from "./far";
import { approveShortages } from "./shortages";
import { needsFloorApproval } from "./floor";
import { cancelOutsideItems, insertOutsideItems, notifyOutsideToFactory, outsideLabel, outsideNeeds, resolveOutside, type ResolvedOutside } from "./outside";
import {
  afterBorrowApproved,
  afterBorrowReleased,
  borrowOptions,
  createBorrowReservation,
  displayPiecesElsewhere,
  holdBorrowedUnits,
  lockDisplayPieces,
  lockDisplaySet,
  notifyBorrowRequested,
  type BorrowOption,
} from "@/domain/reservations/borrow";

export interface PreviewPiece {
  key: string;
  variantId: string;
  pieceSkuId: string;
  pieceName: string;
  modelName: string;
  finishName: string;
  qty: number;
  available: number;
  willHold: number;
  short: number;
  fromDisplay: boolean;
  /** Other showroom whose display this piece comes from (the CEO approves), when borrowed. */
  borrowFrom: string | null;
  /** Of willHold, how many come from that showroom's display. */
  borrowed: number;
  /** Owner 2026-12-19: a custom colour piece is always made by the factory (DECISIONS 101). */
  custom: boolean;
}

/**
 * A line and the other showrooms it may take display pieces from (DECISIONS 93): for a SET line
 * the showrooms that display one whole set, for a PIECE line those that display the piece (`n`).
 */
export interface PreviewBorrow {
  lineIndex: number;
  options: (BorrowOption & { n?: number })[];
}

async function loadVariants(db: Db, variantIds: string[]) {
  const variants = await db.variant.findMany({
    where: { id: { in: variantIds } },
    include: {
      model: true,
      finish: true,
      pieces: { where: { isActive: true }, include: { pieceType: true }, orderBy: { pieceType: { nameAr: "asc" } } },
    },
  });
  return new Map(variants.map((v) => [v.id, v]));
}

/**
 * R2 review step: for each piece, how many exist now ("موجود — هيتمسك") and how many are
 * short ("ناقص — مدير الفرع هيطلب تصنيعه"). Read-only; the real hold happens on submit.
 */
export async function previewContract(db: Db, actor: Actor, raw: Pick<ContractRequestInput, "lines" | "outside"> & { promisedDeliveryDate?: string | null }) {
  assertCan(actor, "contract.create");
  const lines = contractRequestSchema.shape.lines.parse(raw.lines);
  const outside = await resolveOutside(db, contractRequestSchema.shape.outside.parse(raw.outside));
  if (!lines.length && !outside.length) throw new DomainError("ضيف قطعة واحدة على الأقل");
  const settings = await getSettings(db);
  const promised = raw.promisedDeliveryDate ? daySchema.safeParse(raw.promisedDeliveryDate) : null;
  const reserveFrom = farReserveFrom(promised?.success ? promised.data : null, settings);
  const variants = await loadVariants(
    db,
    lines.map((l) => l.variantId),
  );
  const branchId = actor.locationId ?? null;
  const pieces: PreviewPiece[] = [];
  const borrow: PreviewBorrow[] = [];
  const borrowNames = new Map<string, string>();
  for (const [i, line] of lines.entries()) {
    const v = variants.get(line.variantId);
    if (!v || !v.isActive) throw new DomainError("الموديل ده مش موجود أو موقوف", "BAD_VARIANT");
    const expanded = expandLine({
      kind: line.kind,
      qty: line.qty,
      pieceSkuId: line.pieceSkuId,
      setPieces: v.pieces.map((p) => ({ pieceSkuId: p.id, qtyPerSet: p.qtyPerSet })),
    });
    let borrowFrom: string | null = null;
    let borrowN = 0;
    const custom = isCustomFinishCode(v.finish.code);
    if (custom && (line.fromDisplay || line.borrowFrom)) throw new DomainError(CUSTOM_FROM_DISPLAY, "CUSTOM_FROM_DISPLAY");
    if (!custom && !line.fromDisplay && !reserveFrom && branchId) {
      const options: PreviewBorrow["options"] =
        line.kind === "SET"
          ? await borrowOptions(db, v.pieces.map((p) => ({ pieceSkuId: p.id, qtyPerSet: p.qtyPerSet })), branchId)
          : ((await displayPiecesElsewhere(db, [line.pieceSkuId!], branchId)).get(line.pieceSkuId!) ?? []);
      if (options.length) borrow.push({ lineIndex: i, options });
      const picked = line.borrowFrom ? options.find((o) => o.locationId === line.borrowFrom) : undefined;
      if (picked) {
        borrowFrom = picked.locationId;
        borrowN = Math.min(line.qty, picked.n ?? line.qty);
        borrowNames.set(picked.locationId, picked.name);
      }
    }
    for (const e of expanded) {
      const ps = v.pieces.find((p) => p.id === e.pieceSkuId);
      if (!ps) throw new DomainError("القطعة دي مش تبع الموديل ده", "BAD_PIECE");
      pieces.push({
        key: `${i}:${e.pieceSkuId}`,
        variantId: v.id,
        pieceSkuId: e.pieceSkuId,
        pieceName: ps.pieceType.nameAr,
        modelName: v.model.nameAr,
        finishName: v.finish.nameAr,
        qty: e.qty,
        available: 0,
        willHold: 0,
        short: 0,
        fromDisplay: line.fromDisplay && settings.displayUnitsReservable,
        borrowFrom: borrowFrom ? borrowNames.get(borrowFrom)! : null,
        borrowed: borrowFrom ? (line.kind === "SET" ? ps.qtyPerSet : borrowN) : 0,
        custom,
      });
    }
  }
  const counts = await freeCounts(db as Tx, [...new Set(pieces.map((p) => p.pieceSkuId))], branchId);
  const used = new Map<string, number>();
  // What would be short if the contract held from stock now: the earliest date is worked out from
  // this even when the chosen date makes it a far contract (that one reserves its stock later).
  const shortIfHeld = new Map<string, number>();
  for (const p of pieces) {
    const c = counts.get(p.pieceSkuId) ?? { inStock: 0, onDisplay: 0 };
    const pool = p.custom ? 0 : p.fromDisplay ? c.onDisplay : c.inStock;
    const usedKey = `${p.pieceSkuId}:${p.fromDisplay}`;
    const already = used.get(usedKey) ?? 0;
    const avail = Math.max(0, pool - already);
    const rest = p.qty - p.borrowed;
    p.available = avail + p.borrowed;
    const couldHold = Math.min(avail, rest);
    shortIfHeld.set(p.key, rest - couldHold);
    const fromStock = reserveFrom ? 0 : couldHold;
    p.willHold = fromStock + p.borrowed;
    p.short = p.qty - p.willHold;
    used.set(usedKey, already + couldHold);
  }
  // The factory note is about short standard pieces; «تصنيع» lines only move the earliest day.
  const factory = await shortageFactoryDays(db, pieces, variants);
  const earliest = await earliestFor(db, settings, pieces.map((p) => ({ ...p, short: shortIfHeld.get(p.key) ?? 0 })), variants, outside);
  const promisedDay = promised?.success ? promised.data : null;
  return {
    pieces,
    borrow,
    holdHours: settings.approvalHoldHours,
    far: reserveFrom ? { reserveFrom, days: settings.farContractDays } : null,
    factory: factory.map((f) => ({ ...f, tooEarly: !!promisedDay && promisedDay < f.deliveryDay })),
    earliest,
    outside: outside.map((o) => previewOutside(o, branchId)),
  };
}

/** DECISIONS 119: an outside line in the review step. */
export interface PreviewOutside {
  kind: "MADE" | "DISPLAY";
  label: string;
  note: string;
  /** Another showroom whose floor the set is taken from: waits for the company manager (DECISIONS 126). */
  otherPlace: string | null;
}

function previewOutside(o: ResolvedOutside, branchId: string | null): PreviewOutside {
  return { kind: o.kind, label: outsideLabel(o, o.categoryName, o.placeName), note: o.note, otherPlace: needsFloorApproval(o, branchId) ? o.placeName : null };
}

export const CUSTOM_FROM_DISPLAY = "القطع اللي بلون خاص بتتصنع في المصنع للعقد، مش بتتاخد من المعروض";

/** Owner 2026-12-19 (DECISIONS 101): the first delivery day the salesperson may promise. */
async function earliestFor(
  db: Db,
  settings: Awaited<ReturnType<typeof getSettings>>,
  pieces: PreviewPiece[],
  variants: Awaited<ReturnType<typeof loadVariants>>,
  outside: ResolvedOutside[] = [],
): Promise<EarliestDelivery> {
  const short: { label: string; divisionCode: string; custom: boolean }[] = [];
  const divisionOf = new Map<string, string>();
  // DECISIONS 125: short upholstery pieces wait behind what their model's supplier already has.
  const atSupplier = new Map<string, number>();
  for (const p of pieces) {
    if (p.short <= 0) continue;
    const v = variants.get(p.variantId)!;
    if (!divisionOf.has(v.id)) divisionOf.set(v.id, (await divisionForVariant(db, v.id)).code);
    const divisionCode = divisionOf.get(v.id)!;
    short.push({ label: `${p.pieceName} ${p.modelName}${p.custom ? " لون خاص" : ""}`, divisionCode, custom: p.custom });
    const supplier = (supplierDivisions as readonly string[]).includes(divisionCode) ? v.model.defaultSupplier?.trim() : null;
    if (supplier) {
      const sets = linesSets(
        [{ pieceSkuId: p.pieceSkuId, qty: p.short, pieceTypeName: p.pieceName }],
        v.pieces.map((x) => ({ id: x.id, qtyPerSet: x.qtyPerSet, pieceTypeName: x.pieceType.nameAr })),
      );
      atSupplier.set(supplier, round((atSupplier.get(supplier) ?? 0) + sets));
    }
  }
  const made = outside.some((o) => o.kind === "MADE");
  // A real «تصنيع» line moves the contract to outsideMadeDays; a displayed piece made again only to
  // displayRemakeDays (owner 2026-12-21).
  const realMade = outside.some((o) => o.kind === "MADE" && !o.remade);
  const queue = short.length || made ? await shortageFactoryDays(db, pieces, variants, outside) : [];
  const supplierReadyDays: { supplier: string; day: string }[] = [];
  if (atSupplier.size) {
    const plan = await supplierPlan(db);
    for (const [supplier, sets] of atSupplier) {
      const day = supplierFinishIfAdded(plan, supplier, sets);
      if (day) supplierReadyDays.push({ supplier, day });
    }
  }
  return earliestDelivery({
    today: cairoToday(),
    settings,
    short,
    queueReadyDays: queue.map((q) => q.readyDay),
    supplierReadyDays,
    outsideMadeDays: realMade ? settings.outsideMadeDays : made ? settings.displayRemakeDays : null,
    outsideLabel: realMade ? OUTSIDE_MADE_LABEL : DISPLAY_REMAKE_LABEL,
  });
}

/**
 * Owner 2026-12-18: what the short pieces would take in each factory division with a daily
 * limit, and the earliest day the customer could get them (end of today's queue + warehouse days).
 */
async function shortageFactoryDays(
  db: Db,
  pieces: PreviewPiece[],
  variants: Awaited<ReturnType<typeof loadVariants>>,
  outside: ResolvedOutside[] = [],
): Promise<PreviewFactory[]> {
  // DECISIONS 119: «تصنيع» lines take room in their division like short pieces.
  const needs: { divisionId: string; sets: number }[] = outsideNeeds(outside);
  const divisionOf = new Map<string, string>();
  for (const p of pieces) {
    if (p.short <= 0) continue;
    const v = variants.get(p.variantId)!;
    if (!divisionOf.has(v.id)) divisionOf.set(v.id, (await divisionForVariant(db, v.id)).id);
    const sets = linesSets(
      [{ pieceSkuId: p.pieceSkuId, qty: p.short, pieceTypeName: p.pieceName }],
      v.pieces.map((x) => ({ id: x.id, qtyPerSet: x.qtyPerSet, pieceTypeName: x.pieceType.nameAr })),
    );
    needs.push({ divisionId: divisionOf.get(v.id)!, sets });
  }
  if (!needs.length) return [];
  return (await factoryEarliest(db, needs)).map((f) => ({ division: divisionShortName(f.code), sets: Number(formatSets(f.sets)), readyDay: f.readyDay, deliveryDay: f.deliveryDay }));
}

/** One factory division in the review step (only divisions with a daily limit). */
export interface PreviewFactory {
  division: string;
  sets: number;
  readyDay: string;
  deliveryDay: string;
}

/** A piece whose held quantity at submit differs from what the review step showed (A3). */
export interface ContractChange {
  pieceSkuId: string;
  lineRef: string;
  expected: number;
  actual: number;
  kind: "TAKEN" | "BECAME_AVAILABLE";
}

/** Per-piece result of a submit: how many were held/reserved now and how many are short. */
export interface ContractPieceResult {
  lineRef: string;
  pieceSkuId: string;
  qty: number;
  held: number;
  short: number;
}

/** Compare what the review step showed with what was actually held (pure; unit-tested). */
export function diffSnapshot(
  snapshot: { lineRef: string; pieceSkuId: string; expected: number }[] | undefined,
  pieces: ContractPieceResult[],
): ContractChange[] {
  if (!snapshot) return [];
  const byRef = new Map(pieces.map((p) => [p.lineRef, p]));
  const changes: ContractChange[] = [];
  for (const s of snapshot) {
    const p = byRef.get(s.lineRef);
    if (!p || p.pieceSkuId !== s.pieceSkuId) continue;
    const expected = Math.min(s.expected, p.qty);
    if (p.held < expected) changes.push({ pieceSkuId: p.pieceSkuId, lineRef: p.lineRef, expected, actual: p.held, kind: "TAKEN" });
    else if (p.held > expected) changes.push({ pieceSkuId: p.pieceSkuId, lineRef: p.lineRef, expected, actual: p.held, kind: "BECAME_AVAILABLE" });
  }
  return changes;
}

export interface ContractRequestResult {
  contractId: string;
  contractNumber: string;
  reservationId: string | null;
  reservationStatus: "PENDING" | "APPROVED" | null;
  held: number;
  short: number;
  addedToExisting: boolean;
  pieces: ContractPieceResult[];
  changes: ContractChange[];
  /** Far contract (owner 2026-12-16): nothing held; reserves itself on this day (YYYY-MM-DD). */
  far: { reserveFrom: string; sentToFactory: boolean } | null;
  /** Owner 2026-12-17: pieces held from another showroom's display (its manager decides). */
  borrowed: number;
  /** Automatic production requests made now for the missing pieces (manager's own contract). */
  factoryRequests: number;
  /** DECISIONS 119: outside lines written now. */
  outside: number;
  /** DECISIONS 126: sets of another showroom's floor that wait for the company manager. */
  floorWaiting: number;
}

/**
 * W1–W2 / R2: register a contract request. Creates contract + lines + requirements, then
 * holds what exists in ONE transaction (or reserves directly when a branch manager asks:
 * auto-approved), and leaves the rest as shortage. Never fails because of partial stock.
 */
export async function createContractRequest(actor: Actor, raw: ContractRequestInput): Promise<ContractRequestResult> {
  assertCan(actor, "contract.create", "تسجيل العقود للسيلز ومدير الفرع بس");
  const input = contractRequestSchema.parse(raw);
  if (!actor.locationId) throw new ForbiddenError("حسابك مش مربوط بفرع");
  return idempotent(input.requestId, actor.id, "contract.create", (tx) => registerContractRequest(tx, actor, input));
}

/**
 * The body of `createContractRequest`, inside the caller's transaction: a new contract, or new
 * lines on an open one (R2). The contract edit (DECISIONS 113) adds pieces through here too.
 */
export async function registerContractRequest(tx: Tx, actor: Actor, input: z.output<typeof contractRequestSchema>): Promise<ContractRequestResult> {
  if (!actor.locationId) throw new ForbiddenError("حسابك مش مربوط بفرع");
  const branchId = actor.locationId;
  {
    const settings = await getSettings(tx);
    const branch = await tx.location.findUnique({ where: { id: branchId } });
    if (!branch || branch.type !== "BRANCH" || !branch.isActive) throw new ForbiddenError("حسابك مش مربوط بفرع شغال");

    // Contract number uniqueness (R2): reuse own OPEN contract, reject any other duplicate.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"contract:" + input.contractNumber}))`;
    const dupWhere =
      settings.contractNumberScope === "company"
        ? { contractNumber: input.contractNumber }
        : { contractNumber: input.contractNumber, branchId };
    const existing = await tx.contract.findFirst({ where: dupWhere });
    // Follow-up 03 B: a new contract carries the delivery date agreed with the customer.
    let earliestWhenPromised: string | null = null;
    if (!existing) {
      if (settings.promisedDateRequired && !input.promisedDeliveryDate) {
        throw new DomainError("اكتب ميعاد التسليم المتفق عليه مع العميل", "PROMISED_DATE_REQUIRED");
      }
      if (input.promisedDeliveryDate && input.promisedDeliveryDate < cairoToday()) {
        throw new DomainError("ميعاد التسليم لازم يكون النهارده أو بعد كده", "PROMISED_DATE_PAST");
      }
      // Owner 2026-12-19 (DECISIONS 101): never before the earliest day we can deliver.
      if (input.promisedDeliveryDate) {
        const { earliest, outside: outsidePreview } = await previewContract(tx, actor, { lines: input.lines, outside: input.outside });
        if (input.promisedDeliveryDate < earliest.day) {
          throw new DomainError(`أقرب ميعاد تسليم متاح ${weekdayLabel(earliest.day)} — اختار اليوم ده أو بعده`, "PROMISED_TOO_EARLY");
        }
        earliestWhenPromised = earliest.day;
        // Owner 2026-12-21: a displayed piece taken as it is isn't held in the showroom for long.
        if (settings.farContractDays > 0 && outsidePreview.some((o) => o.kind === "DISPLAY") && input.promisedDeliveryDate > addDays(cairoToday(), settings.farContractDays)) {
          throw new DomainError(
            `المعروض اللي العميل هياخده بيتسلّم خلال ${settings.farContractDays} أيام. لو هيستلم بعد كده، اختار «يتعمله جديد» في سطر «من المعرض»`,
            "DISPLAY_HELD_TOO_LONG",
          );
        }
      }
    }
    let contractId: string;
    let addedToExisting = false;
    // Far contract: hold nothing now (owner 2026-12-16).
    const reserveFrom = existing
      ? isDeferred(existing) ? isoOf(existing.reserveFrom!) : null
      : farReserveFrom(input.promisedDeliveryDate ?? null, settings);
    if (existing) {
      // R2: the same person adds lines to his own open contract; the branch's manager may add to
      // any open contract of his branch (contract edit, DECISIONS 113).
      const ownOpen =
        existing.status === "OPEN" &&
        existing.branchId === branchId &&
        (existing.salesUserId === actor.id || actsAs(actor, "contract.edit", "BRANCH_MANAGER"));
      if (!ownOpen) {
        throw new DomainError(
          existing.status !== "OPEN"
            ? `العقد رقم ${input.contractNumber} متسجل قبل كده وحالته مقفولة`
            : `العقد رقم ${input.contractNumber} متسجل قبل كده باسم حد تاني — راجع الرقم`,
          "DUPLICATE_CONTRACT",
        );
      }
      contractId = existing.id;
      addedToExisting = true;
    } else {
      const c = await tx.contract.create({
        data: {
          branchId,
          salesUserId: actor.id,
          contractNumber: input.contractNumber,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          notes: input.notes ?? null,
          promisedDeliveryDate: input.promisedDeliveryDate ? dayDate(input.promisedDeliveryDate) : null,
          reserveFrom: reserveFrom ? dayDate(reserveFrom) : null,
          earliestWhenPromised: earliestWhenPromised ? dayDate(earliestWhenPromised) : null,
          clientRequestId: input.requestId,
        },
      });
      contractId = c.id;
      await audit(tx, actor, "contract.create", "contract", c.id, null, c);
    }

    const variants = await loadVariants(
      tx,
      input.lines.map((l) => l.variantId),
    );
    const isManager = actsAs(actor, "reservation.decide", "BRANCH_MANAGER");
    const reservationId = crypto.randomUUID();
    let reservationCreated = false;
    let held = 0;
    let heldBorrowed = 0;
    let short = 0;
    const pieces: ContractPieceResult[] = [];
    const borrowReservations = new Map<string, { id: string; name: string; models: string[] }>();

    const ensureReservation = async () => {
      if (reservationCreated) return;
      await tx.reservation.create({
        data: {
          id: reservationId,
          code: await codes.reservation(tx),
          contractId,
          branchId,
          requestedBy: actor.id,
          source: isManager ? "MANAGER_DIRECT" : "SALES_REQUEST",
          status: isManager ? "APPROVED" : "PENDING",
          holdExpiresAt: isManager ? null : new Date(Date.now() + settings.approvalHoldHours * 3600_000),
          decidedBy: isManager ? actor.id : null,
          decidedAt: isManager ? new Date() : null,
          clientRequestId: input.requestId,
        },
      });
      reservationCreated = true;
    };

    for (const [lineIndex, line] of input.lines.entries()) {
      const v = variants.get(line.variantId);
      if (!v || !v.isActive) throw new DomainError("الموديل ده مش موجود أو موقوف", "BAD_VARIANT");
      if (line.kind === "PIECE" && !v.pieces.some((p) => p.id === line.pieceSkuId)) {
        throw new DomainError("القطعة دي مش تبع الموديل ده", "BAD_PIECE");
      }
      if (line.kind === "SET" && !v.pieces.length) throw new DomainError("الطقم ده مالوش قطع متسجلة", "EMPTY_SET");
      const custom = isCustomFinishCode(v.finish.code);
      if (custom && (line.fromDisplay || line.borrowFrom)) throw new DomainError(CUSTOM_FROM_DISPLAY, "CUSTOM_FROM_DISPLAY");
      const fromDisplay = line.fromDisplay && settings.displayUnitsReservable;
      const cl = await tx.contractLine.create({
        data: {
          contractId,
          variantId: v.id,
          kind: line.kind,
          pieceSkuId: line.kind === "PIECE" ? line.pieceSkuId! : null,
          qty: line.qty,
          fromDisplay,
        },
      });
      const setPieces = v.pieces.map((p) => ({ pieceSkuId: p.id, qtyPerSet: p.qtyPerSet }));
      const expanded = expandLine({ kind: line.kind, qty: line.qty, pieceSkuId: line.pieceSkuId, setPieces });
      // DECISIONS 93: pieces or a whole set from another showroom's display, the CEO decides.
      let borrowed: Map<string, LockedUnit[]> | null = null;
      let borrowRes: { id: string } | null = null;
      let borrowFromName = "";
      if (line.borrowFrom) {
        if (reserveFrom) throw new DomainError("العقد ده تسليمه بعيد — مش بيمسك حاجة دلوقتي", "BORROW_FAR");
        if (line.borrowFrom === branchId) throw new DomainError("ده معرض فرعك — علّم \"من المعروض\" بدل كده");
        const from = await tx.location.findUnique({ where: { id: line.borrowFrom } });
        if (!from || from.type !== "BRANCH" || !from.isActive) throw new DomainError("اختار فرع صحيح");
        borrowFromName = from.nameAr;
        if (line.kind === "SET") borrowed = await lockDisplaySet(tx, setPieces, from.id, from.nameAr);
        else {
          const got = await lockDisplayPieces(tx, line.pieceSkuId!, line.qty, from.id);
          if (!got.length) throw new DomainError(`القطعة المعروضة في ${from.nameAr} اتاخدت — ارجع للمراجعة`, "BORROW_GONE", 409);
          borrowed = new Map([[line.pieceSkuId!, got]]);
        }
        const existingBorrow = borrowReservations.get(from.id);
        borrowRes = existingBorrow ?? (await createBorrowReservation(tx, { contractId, branchId, requestedBy: actor.id, fromLocationId: from.id, holdHours: settings.approvalHoldHours }));
        if (!existingBorrow) borrowReservations.set(from.id, { id: borrowRes.id, name: from.nameAr, models: [] });
        const what = line.kind === "SET" ? "طقم" : v.pieces.find((p) => p.id === line.pieceSkuId)?.pieceType.nameAr ?? "";
        borrowReservations.get(from.id)!.models.push(`${what} ${v.model.nameAr} ${v.finish.nameAr}`);
      }
      for (const e of expanded) {
        const req = await tx.contractRequirement.create({
          data: { contractId, contractLineId: cl.id, pieceSkuId: e.pieceSkuId, qtyRequired: e.qty },
        });
        const fromShowroom = borrowed?.get(e.pieceSkuId) ?? [];
        if (fromShowroom.length) await holdBorrowedUnits(tx, actor, borrowRes!.id, fromShowroom, req.id, input.contractNumber, borrowFromName);
        // A custom colour piece is made for this contract, never taken from stock (DECISIONS 101).
        const units = reserveFrom || custom ? [] : await pickFreeUnits(tx, {
          pieceSkuId: e.pieceSkuId,
          n: e.qty - fromShowroom.length,
          branchId,
          fromDisplay,
          displayAllowed: settings.displayUnitsReservable,
        });
        if (units.length) await ensureReservation();
        for (const u of units) {
          await moveUnit(tx, actor, u, isManager ? "RESERVE" : "HOLD", {
            refType: "reservation",
            refId: reservationId,
            note: `عقد ${input.contractNumber}`,
          });
          await tx.allocation.create({ data: { reservationId, requirementId: req.id, unitId: u.id } });
        }
        const got = units.length + fromShowroom.length;
        held += units.length;
        heldBorrowed += fromShowroom.length;
        short += e.qty - got;
        pieces.push({ lineRef: `${lineIndex}:${e.pieceSkuId}`, pieceSkuId: e.pieceSkuId, qty: e.qty, held: got, short: e.qty - got });
      }
    }
    // DECISIONS 119: «تصنيع» / «من المعرض» lines (the old system makes and hands them over).
    // On an open contract (R2, contract edit) they follow that contract: a far one that holds
    // nothing makes a displayed set again; one that already holds its pieces takes no «تصنيع»,
    // because the whole contract would wait for it with its pieces held (owner: "مينفعش يفضل محجوز").
    const contractWaits = !!existing && !!reserveFrom;
    if (existing && input.outside.length && settings.farContractDays > 0 && !contractWaits) {
      const adding = await resolveOutside(tx, input.outside);
      if (adding.some((o) => o.kind === "MADE")) {
        throw new DomainError("العقد ده قطعه محجوزة وتسليمه قريب. التصنيع الخاص بيأخّر العقد كله، فسجّله في عقد جديد", "OUTSIDE_NEEDS_FAR");
      }
      const promised = existing.promisedDeliveryDate ? isoOf(existing.promisedDeliveryDate) : null;
      if (promised && promised > addDays(cairoToday(), settings.farContractDays)) {
        throw new DomainError(`المعروض اللي العميل هياخده بيتسلّم خلال ${settings.farContractDays} أيام، والعقد ده تسليمه بعد كده`, "DISPLAY_HELD_TOO_LONG");
      }
    }
    const outsideRows = input.outside.length
      ? await insertOutsideItems(tx, actor, await tx.contract.findUniqueOrThrow({ where: { id: contractId } }), input.outside, { contractWaits })
      : [];
    for (const [fromId, b] of borrowReservations) {
      await notifyBorrowRequested(tx, { fromLocationId: fromId, fromName: b.name, branchName: branch.nameAr, contractNumber: input.contractNumber, models: b.models.join("، "), holdHours: settings.approvalHoldHours });
    }
    const changes = diffSnapshot(input.snapshot, pieces);

    await audit(tx, actor, "contract.request", "contract", contractId, null, {
      lines: input.lines,
      reservationId: reservationCreated ? reservationId : null,
      held,
      short,
      changes,
    });

    const contractNo = input.contractNumber;
    const link = `/contracts/${contractId}`;
    let sentToFactory = false;
    if (reserveFrom) {
      // Far: the manager's own contract goes to the factory at once; a sales contract (or new
      // lines on one) waits for his approval in "المطلوب مني".
      if (isManager) {
        const factoryKnows = !!existing?.farApprovedAt;
        await sendFarToFactory(tx, actor, contractId);
        sentToFactory = true;
        // Lines added to a contract the factory already has: it hears of the new ones only.
        if (factoryKnows && outsideRows.length) await notifyOutsideToFactory(tx, contractId, outsideRows.map((o) => o.id));
      } else {
        await tx.contract.update({ where: { id: contractId }, data: { farApprovedAt: null, farDecidedBy: null } });
        await notifyUsers(tx, await usersWithPermission(tx, "reservation.decide", branchId), {
          type: "contract.far_pending",
          titleAr: `عقد ${contractNo} تسليمه بعيد ومستني موافقتك`,
          bodyAr: short
            ? `${actor.nameAr} سجّل ${short} قطعة — مش هتتمسك من المخزن. وافق عشان تتبعت للمصنع، وهتتحجز أوتوماتيك يوم ${dayLabel(reserveFrom)}`
            : `${actor.nameAr} سجّل عقد فيه ${outsideRows.length} سطر خارج السيستم — وافق عشان التصنيع يتحسب في طاقة المصنع`,
          link: "/inbox",
        });
      }
    } else if (!isManager) {
      const managers = await usersWithPermission(tx, "reservation.decide", branchId);
      if (held || short) {
        await notifyUsers(tx, managers, {
          type: held ? "hold.pending" : "contract.short",
          titleAr: held ? `عقد ${contractNo} مستني موافقتك` : `عقد ${contractNo} كله ناقص`,
          bodyAr: held
            ? `${actor.nameAr} مسك ${held} قطعة${short ? ` و${short} ناقصة — لما توافق الناقص هيروح المصنع` : ""} — وافق قبل ${settings.approvalHoldHours} ساعة`
            : `${actor.nameAr} سجّل عقد ومفيش قطع متاحة (${short} ناقصة) — وافق عشان تروح المصنع`,
          link: "/inbox",
          ...(held
            ? {
                event: "contract.hold_pending_approval" as const,
                wa: { params: [contractNo, firstName(actor.nameAr), held, cairoTime(new Date(Date.now() + settings.approvalHoldHours * 3600_000))], path: "inbox" },
              }
            : { event: "contract.shortage_needs_request" as const, wa: { params: [contractNo, short], path: link } }),
        });
      } else if (outsideRows.some((o) => !o.approvalRequestedAt) && !heldBorrowed) {
        await notifyUsers(tx, managers, {
          type: "contract.outside",
          titleAr: `عقد ${contractNo} اتسجّل وكله خارج السيستم`,
          bodyAr: `${actor.nameAr} — ${outsideRows.length} سطر بيتعمل ويتسلّم من السيستم القديم`,
          link,
        });
      } else if (heldBorrowed) {
        await notifyUsers(tx, managers, {
          type: "borrow.waiting",
          titleAr: `عقد ${contractNo} مستني موافقة مدير الشركة على القطع المعروضة في ${[...borrowReservations.values()].map((b) => b.name).join(" و")}`,
          bodyAr: `${actor.nameAr} طلب ${[...borrowReservations.values()].flatMap((b) => b.models).join("، ")} من المعروض هناك`,
          link,
        });
      }
      if (held) {
        await notifyUsers(tx, await warehouseManagers(tx), {
          type: "hold.new",
          titleAr: `اتمسك ${held} قطعة مؤقتاً لعقد ${contractNo}`,
          bodyAr: `${branch.nameAr} — مستنية موافقة مدير الفرع`,
          link: "/warehouse",
          event: "contract.new_hold",
          wa: { params: [held, contractNo, branch.nameAr], path: "warehouse" },
        });
      }
    } else if (held) {
      await notifyUsers(tx, await warehouseManagers(tx), {
        type: "reservation.approved",
        titleAr: `اتسكّن ${held} قطعة على عقد ${contractNo}`,
        bodyAr: `${branch.nameAr} — ${actor.nameAr}`,
        link,
        event: "contract.hold_approved",
        wa: { params: [contractNo, branch.nameAr, held], path: link },
      });
    }
    // Owner 2026-12-17: the manager's own contract sends what is missing to the factory at once.
    let factoryRequests = 0;
    if (isManager && !reserveFrom) {
      const created = await approveShortages(tx, actor, contractId);
      factoryRequests = created.length;
      if (created.length) {
        await notifyUsers(tx, [actor.id], {
          type: "contract.short",
          titleAr: `نواقص عقد ${contractNo} اتبعتت للمصنع`,
          bodyAr: `${short} قطعة — ${created.length} طلب تصنيع أوتوماتيك`,
          link,
        });
      }
    }
    // A near contract's «تصنيع» lines take factory room at once (a far one's on approval).
    if (outsideRows.length && !reserveFrom) await notifyOutsideToFactory(tx, contractId, outsideRows.map((o) => o.id));
    await emit(tx, { type: "reservation", ids: [contractId], branchId });
    await emit(tx, { type: "stock", ids: [...new Set(pieces.map((p) => p.pieceSkuId))] });
    if (outsideRows.some((o) => o.kind === "MADE")) await emit(tx, { type: "production" });

    return {
      contractId,
      contractNumber: contractNo,
      reservationId: reservationCreated ? reservationId : null,
      reservationStatus: reservationCreated ? (isManager ? "APPROVED" : "PENDING") : null,
      held,
      short,
      addedToExisting,
      pieces,
      changes,
      far: reserveFrom ? { reserveFrom, sentToFactory } : null,
      borrowed: heldBorrowed,
      factoryRequests,
      outside: outsideRows.length,
      floorWaiting: outsideRows.filter((o) => o.approvalRequestedAt).length,
    };
  }
}

async function lockReservation(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${id}::uuid FOR UPDATE`;
  const r = await tx.reservation.findUnique({
    where: { id },
    include: { contract: true, allocations: { where: { isActive: true } } },
  });
  if (!r) throw new NotFoundError("الحجز مش موجود");
  return r;
}

/**
 * W3 / R3: branch manager approves or rejects a whole PENDING reservation.
 */
export async function decideReservation(
  actor: Actor,
  input: { requestId: string; reservationId: string; approve: boolean; reason?: string | null },
) {
  if (!can(actor, "reservation.decide") && !can(actor, "borrow.decide")) throw new ForbiddenError("الموافقة لمدير الفرع بس");
  if (!input.approve && (!input.reason || input.reason.trim().length < 3)) {
    throw new DomainError("اكتب سبب الرفض", "REASON_REQUIRED");
  }
  const released: ReleasedUnit[] = [];
  const result = await idempotent(input.requestId, actor.id, "reservation.decide", async (tx) => {
    const r = await lockReservation(tx, input.reservationId);
    // Owner 2026-12-17: another showroom's displayed set is decided by the CEO (borrow.decide).
    const borrow = r.source === "DISPLAY_BORROW" && r.approverLocationId ? { ...r, approverLocationId: r.approverLocationId } : null;
    if (borrow) assertCan(actor, "borrow.decide", "الموافقة على القطع المعروضة في فرع تاني لمدير الشركة");
    else {
      assertCan(actor, "reservation.decide", "الموافقة لمدير الفرع بس");
      assertOwnBranch(actor, r.branchId, "الحجز ده مش في فرعك");
    }
    if (r.status !== "PENDING") {
      throw new DomainError(
        r.status === "EXPIRED" ? "المهلة خلصت والقطع اتفكت" : "الحجز ده اتاخد فيه قرار قبل كده",
        "NOT_PENDING",
      );
    }
    if (r.holdExpiresAt && r.holdExpiresAt.getTime() <= Date.now()) {
      // Lazy expiry: the window passed, treat as expired.
      const freed = await expireOne(tx, actor, r.id);
      released.push(...freed);
      return { status: "EXPIRED" as const };
    }
    const before = { status: r.status };
    if (input.approve) {
      for (const a of r.allocations) {
        const u = await lockUnit(tx, a.unitId);
        await moveUnit(tx, actor, u, "RESERVE", { refType: "reservation", refId: r.id, note: `موافقة عقد ${r.contract.contractNumber}` });
      }
      await tx.reservation.update({
        where: { id: r.id },
        data: { status: "APPROVED", decidedBy: actor.id, decidedAt: new Date(), holdExpiresAt: null },
      });
      if (borrow) {
        await afterBorrowApproved(tx, actor, borrow);
        await notifyIfReadyForDelivery(tx, r.contractId);
        await audit(tx, actor, "reservation.approve", "reservation", r.id, before, { status: "APPROVED", borrowedFrom: borrow.approverLocationId });
        await emit(tx, { type: "reservation", ids: [r.contractId], branchId: r.branchId });
        await emit(tx, { type: "stock" });
        return { status: "APPROVED" as const };
      }
      // Owner 2026-12-17: approving the contract also sends what it lacks to the factory.
      await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${r.contractId}::uuid FOR UPDATE`;
      await approveShortages(tx, actor, r.contractId);
      const branchNm = await locationName(tx, r.branchId);
      const approvedWa = { params: [r.contract.contractNumber, branchNm, r.allocations.length], path: `/contracts/${r.contractId}` };
      await notifyUsers(tx, [r.requestedBy], {
        type: "reservation.approved",
        titleAr: `اتسكّنت على العقد ${r.contract.contractNumber}`,
        bodyAr: `مدير الفرع وافق على ${r.allocations.length} قطعة`,
        link: `/contracts/${r.contractId}`,
        event: "contract.hold_approved",
        wa: approvedWa,
      });
      await notifyUsers(tx, await warehouseManagers(tx), {
        type: "reservation.approved",
        titleAr: `اتسكّن ${r.allocations.length} قطعة على عقد ${r.contract.contractNumber}`,
        bodyAr: `وافق ${actor.nameAr}`,
        link: `/contracts/${r.contractId}`,
        event: "contract.hold_approved",
        wa: approvedWa,
      });
      await notifyIfReadyForDelivery(tx, r.contractId);
    } else {
      for (const a of r.allocations) {
        const freed = await releaseAllocation(tx, actor, a, `رفض: ${input.reason}`);
        if (freed) released.push(freed);
      }
      await tx.reservation.update({
        where: { id: r.id },
        data: { status: "REJECTED", decidedBy: actor.id, decidedAt: new Date(), reason: input.reason!.trim() },
      });
      if (borrow) {
        await afterBorrowReleased(tx, actor, borrow, `${actor.nameAr} رفض — ${input.reason!.trim()}`);
      } else await notifyUsers(tx, [r.requestedBy], {
        type: "reservation.rejected",
        titleAr: `مدير الفرع رفض حجز عقد ${r.contract.contractNumber}`,
        bodyAr: `السبب: ${input.reason}`,
        link: `/contracts/${r.contractId}`,
        event: "contract.hold_rejected",
        wa: { params: [r.contract.contractNumber, input.reason], path: `/contracts/${r.contractId}` },
      });
      if (r.allocations.length && !borrow) {
        await notifyUsers(tx, await warehouseManagers(tx), {
          type: "hold.released",
          titleAr: `القطع الممسوكة لعقد ${r.contract.contractNumber} رجعت متاحة`,
          bodyAr: "مدير الفرع رفض الحجز",
          link: "/warehouse",
          event: "contract.hold_released",
          wa: { params: [r.contract.contractNumber, await locationName(tx, r.branchId), "مدير الفرع رفض الحجز"], path: "warehouse" },
        });
      }
    }
    await audit(tx, actor, input.approve ? "reservation.approve" : "reservation.reject", "reservation", r.id, before, {
      status: input.approve ? "APPROVED" : "REJECTED",
      reason: input.reason ?? null,
    });
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "reservation", ids: [r.contractId], branchId: r.branchId });
    await emit(tx, { type: "stock" });
    return { status: input.approve ? ("APPROVED" as const) : ("REJECTED" as const) };
  });
  return result;
}

/** Expire one PENDING reservation (lock must be held by caller). */
async function expireOne(tx: Tx, actor: Actor, reservationId: string): Promise<ReleasedUnit[]> {
  const r = await tx.reservation.findUnique({
    where: { id: reservationId },
    include: { contract: true, allocations: { where: { isActive: true } } },
  });
  if (!r || r.status !== "PENDING") return [];
  const released: ReleasedUnit[] = [];
  for (const a of r.allocations) {
    const freed = await releaseAllocation(tx, actor, a, "انتهت مهلة الموافقة");
    if (freed) released.push(freed);
  }
  await tx.reservation.update({ where: { id: r.id }, data: { status: "EXPIRED", decidedAt: new Date() } });
  await audit(tx, actor, "reservation.expire", "reservation", r.id, { status: "PENDING" }, { status: "EXPIRED" });
  if (r.source === "DISPLAY_BORROW") {
    await afterBorrowReleased(tx, actor, r, "مدير الشركة ما ردّش في الوقت");
    await emit(tx, { type: "reservation", ids: [r.contractId], branchId: r.branchId });
    return released;
  }
  const managers = await branchManagers(tx, r.branchId);
  const expiredWa = { params: [r.contract.contractNumber, await locationName(tx, r.branchId)], path: `/contracts/${r.contractId}` };
  await notifyUsers(tx, [r.requestedBy, ...managers, ...(r.allocations.length ? await warehouseManagers(tx) : [])], {
    type: "reservation.expired",
    titleAr: `مهلة حجز عقد ${r.contract.contractNumber} خلصت`,
    bodyAr: "القطع اتفكت ورجعت متاحة لأن مدير الفرع ما وافقش في الوقت",
    link: `/contracts/${r.contractId}`,
    event: "contract.hold_expired",
    wa: expiredWa,
  });
  await emit(tx, { type: "reservation", ids: [r.contractId], branchId: r.branchId });
  return released;
}

/**
 * R3 expiry: PENDING holds past their window. Runs from the housekeeping job (every 15 min)
 * and lazily on read. Uses SKIP LOCKED so it never blocks a manager approving at the same time.
 */
export async function expireHolds(actor: Actor, now = new Date()): Promise<number> {
  let total = 0;
  for (;;) {
    const n = await withTx(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM reservations
        WHERE status = 'PENDING' AND hold_expires_at <= ${now}
        ORDER BY hold_expires_at LIMIT 20 FOR UPDATE SKIP LOCKED`;
      for (const row of rows) {
        const released = await expireOne(tx, actor, row.id);
        await afterRelease(tx, actor, released);
      }
      if (rows.length) await emit(tx, { type: "stock" });
      return rows.length;
    });
    total += n;
    if (n < 20) break;
  }
  return total;
}

/** Lazy check on read: expire any overdue holds of these contracts before showing them. */
export async function expireOverdueFor(actor: Actor, branchId?: string | null) {
  const overdue = await prisma.reservation.count({
    where: { status: "PENDING", holdExpiresAt: { lte: new Date() }, ...(branchId ? { OR: [{ branchId }, { approverLocationId: branchId }] } : {}) },
  });
  if (overdue) await expireHolds(actor);
}

/**
 * R10: SALES cancels his own PENDING reservation; BRANCH_MANAGER cancels any PENDING or
 * APPROVED reservation of his branch (reason required for APPROVED).
 */
export async function cancelReservation(
  actor: Actor,
  input: { requestId: string; reservationId: string; reason?: string | null },
) {
  assertCan(actor, "reservation.cancelPending");
  return idempotent(input.requestId, actor.id, "reservation.cancel", async (tx) => {
    const r = await lockReservation(tx, input.reservationId);
    const asManager = actsAs(actor, "reservation.cancelApproved", "BRANCH_MANAGER");
    if (!asManager) {
      if (r.requestedBy !== actor.id) throw new ForbiddenError("ده مش طلبك");
      if (r.status !== "PENDING") throw new DomainError("تقدر تلغي الطلب وهو لسه مستني الموافقة بس — كلّم مدير الفرع");
    } else {
      assertOwnBranch(actor, r.branchId, "الحجز ده مش في فرعك");
      if (r.status !== "PENDING" && r.status !== "APPROVED") throw new DomainError("الحجز ده مش شغال");
      if (r.status === "APPROVED" && (!input.reason || input.reason.trim().length < 3)) {
        throw new DomainError("اكتب سبب الإلغاء", "REASON_REQUIRED");
      }
    }
      const released: ReleasedUnit[] = [];
    for (const a of r.allocations) {
      const freed = await releaseAllocation(tx, actor, a, `إلغاء: ${input.reason ?? "من السيلز"}`);
      if (freed) released.push(freed);
    }
    await tx.reservation.update({
      where: { id: r.id },
      data: { status: "CANCELLED", reason: input.reason?.trim() || null, decidedBy: actor.id, decidedAt: new Date() },
    });
    await audit(tx, actor, "reservation.cancel", "reservation", r.id, { status: r.status }, { status: "CANCELLED", reason: input.reason });
    if (r.source === "DISPLAY_BORROW" && r.approverLocationId) {
      const showroom = await usersWithPermission(tx, "reservation.decide", r.approverLocationId);
      const ceo = r.status === "PENDING" ? await usersWithPermission(tx, "borrow.decide") : [];
      await notifyUsers(tx, [...showroom, ...ceo], {
        type: "borrow.cancelled",
        titleAr: `اتلغى طلب القطع المعروضة في ${await locationName(tx, r.approverLocationId)} (عقد ${r.contract.contractNumber})`,
        bodyAr: "القطع رجعت معروضة زي ما هي",
        link: `/contracts/${r.contractId}`,
      });
    }
    const notifyIds = !asManager ? await branchManagers(tx, r.branchId) : [r.requestedBy];
    await notifyUsers(tx, notifyIds, {
      type: "reservation.cancelled",
      titleAr: `اتلغى حجز عقد ${r.contract.contractNumber}`,
      bodyAr: `${actor.nameAr}${input.reason ? ` — ${input.reason}` : ""}`,
      link: `/contracts/${r.contractId}`,
    });
    if (r.allocations.length) {
      await notifyUsers(tx, await warehouseManagers(tx), {
        type: "hold.released",
        titleAr: `القطع اللي كانت على عقد ${r.contract.contractNumber} رجعت متاحة`,
        bodyAr: `الحجز اتلغى${input.reason ? ` — ${input.reason}` : ""}`,
        link: "/warehouse",
        event: "contract.hold_released",
        wa: { params: [r.contract.contractNumber, await locationName(tx, r.branchId), input.reason?.trim() || "الحجز اتلغى"], path: "warehouse" },
      });
    }
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "reservation", ids: [r.contractId], branchId: r.branchId });
    await emit(tx, { type: "stock" });
    return { released: released.length };
  });
}

/**
 * R10: cancel a whole contract. Units are released (R8 offers run), NEW production requests
 * are cancelled, IN_PROGRESS/READY ones become STOCK requests and the factory is told.
 * Owner 2026-12-15: when part of it was already delivered, the rest is cancelled the same way and
 * the contract closes on what the customer has (requirements shrink to what was delivered);
 * pieces the customer gives back go through a return.
 */
export async function cancelContract(actor: Actor, input: { requestId: string; contractId: string; reason: string }) {
  assertCan(actor, "contract.cancel", "إلغاء العقد لمدير الفرع بس");
  if (!input.reason || input.reason.trim().length < 3) throw new DomainError("اكتب سبب الإلغاء", "REASON_REQUIRED");
  return idempotent(input.requestId, actor.id, "contract.cancel", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const c = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!c) throw new NotFoundError("العقد مش موجود");
    assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك");
    if (c.status !== "OPEN") throw new DomainError("العقد ده مقفول خلاص");
    const delivered = await tx.contractRequirement.aggregate({ where: { contractId: c.id }, _sum: { qtyDelivered: true } });
    const partly = (delivered._sum.qtyDelivered ?? 0) > 0;
    const released: ReleasedUnit[] = [];
    const reservations = await tx.reservation.findMany({
      where: { contractId: c.id, status: { in: ["PENDING", "APPROVED"] } },
      include: { allocations: { where: { isActive: true } } },
    });
    for (const r of reservations) {
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${r.id}::uuid FOR UPDATE`;
      for (const a of r.allocations) {
        const freed = await releaseAllocation(tx, actor, a, `إلغاء العقد: ${input.reason}`);
        if (freed) released.push(freed);
      }
      // A reservation whose units went to the customer keeps its status (its delivery history).
      const deliveredHere = partly && (await tx.allocation.count({ where: { reservationId: r.id, releaseReason: DELIVERED_RELEASE_REASON } })) > 0;
      if (!deliveredHere) {
        await tx.reservation.update({
          where: { id: r.id },
          data: { status: "CANCELLED", reason: input.reason, decidedBy: actor.id, decidedAt: new Date() },
        });
      }
    }
    const prodChanges = await onContractCancelled(tx, actor, c, input.reason);
    await cancelOutsideItems(tx, actor, c.id);
    if (partly) {
      const reqs = await tx.contractRequirement.findMany({ where: { contractId: c.id } });
      for (const r of reqs) {
        if (r.qtyRequired !== r.qtyDelivered) await tx.contractRequirement.update({ where: { id: r.id }, data: { qtyRequired: r.qtyDelivered } });
      }
      contractMachine.assert("OPEN", "DELIVERED");
      await tx.contract.update({ where: { id: c.id }, data: { status: "DELIVERED", deliveredAt: new Date(), cancelReason: input.reason } });
    } else {
      await tx.contract.update({ where: { id: c.id }, data: { status: "CANCELLED", cancelReason: input.reason } });
    }
    const after = partly ? "DELIVERED" : "CANCELLED";
    await audit(tx, actor, partly ? "contract.cancel_rest" : "contract.cancel", "contract", c.id, { status: "OPEN" }, { status: after, reason: input.reason, ...prodChanges });
    await notifyUsers(tx, [c.salesUserId, ...(released.length ? await warehouseManagers(tx) : [])], {
      type: "contract.cancelled",
      titleAr: partly ? `عقد ${c.contractNumber}: الباقي اتلغى` : `عقد ${c.contractNumber} اتلغى`,
      bodyAr: `${actor.nameAr} — ${input.reason}`,
      link: `/contracts/${c.id}`,
      event: "contract.cancelled",
      wa: { params: [c.contractNumber, await locationName(tx, c.branchId), input.reason], path: `/contracts/${c.id}`, hideFromFactory: [c.customerName] },
    });
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
    await emit(tx, { type: "stock" });
    return { released: released.length, partly, ...prodChanges };
  });
}

export const promisedDateSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  date: daySchema.pipe(z.string({ message: "اختار الميعاد الجديد" })),
  reason: reasonSchema,
});

/**
 * Follow-up 03 B: only the contract's branch manager moves the customer's date, with a reason.
 * Sales and the managers of the divisions that still owe pieces on the contract are told.
 */
export async function updatePromisedDate(actor: Actor, raw: z.input<typeof promisedDateSchema>) {
  assertCan(actor, "contract.promisedDate", "تغيير ميعاد التسليم لمدير الفرع بس");
  const input = promisedDateSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "contract.promised_date", async (tx) => {
    const r = await applyPromisedDate(tx, actor, input, { by: "BRANCH", check: (c) => assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك") });
    return { ok: true, date: r.date };
  });
}
