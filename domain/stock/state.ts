import type { Commitment, MovementType, UnitStatus } from "@/lib/generated/prisma/enums";
import { DomainError } from "@/domain/core/errors";

/**
 * R13: the unit state machine. Every change of a unit's status, commitment or location
 * goes through `planTransition` and is written as a stock_movement.
 */
export interface UnitState {
  status: UnitStatus;
  commitment: Commitment;
  locationId: string;
}

interface Rule {
  from: { status: readonly UnitStatus[]; commitment: readonly Commitment[] };
  /** Resulting status; `keep` leaves it unchanged; a list means the caller picks one. */
  toStatus: UnitStatus | "keep" | readonly UnitStatus[];
  toCommitment: Commitment | "keep";
  moves?: "required" | "never" | "optional";
}

const ALIVE: readonly UnitStatus[] = ["IN_STOCK", "ON_DISPLAY", "IN_TRANSIT", "DAMAGED"];
const ANY_C: readonly Commitment[] = ["FREE", "HELD", "RESERVED"];

export const UNIT_RULES: Record<Exclude<MovementType, "OPENING_BALANCE" | "PRODUCTION_RECEIPT" | "CUSTOMER_RETURN" | "BIN_CHANGE">, Rule> = {
  HOLD: { from: { status: ["IN_STOCK", "ON_DISPLAY"], commitment: ["FREE"] }, toStatus: "keep", toCommitment: "HELD", moves: "never" },
  RESERVE: {
    from: { status: ["IN_STOCK", "ON_DISPLAY", "IN_TRANSIT"], commitment: ["FREE", "HELD"] },
    toStatus: "keep",
    toCommitment: "RESERVED",
    moves: "never",
  },
  RELEASE: { from: { status: ALIVE, commitment: ["HELD", "RESERVED"] }, toStatus: "keep", toCommitment: "FREE", moves: "never" },
  DELIVER: { from: { status: ["IN_STOCK", "ON_DISPLAY"], commitment: ["RESERVED"] }, toStatus: "DELIVERED", toCommitment: "keep", moves: "never" },
  TRANSFER_DISPATCH: { from: { status: ["IN_STOCK", "ON_DISPLAY"], commitment: ANY_C }, toStatus: "IN_TRANSIT", toCommitment: "keep", moves: "required" },
  TRANSFER_RECEIVE: { from: { status: ["IN_TRANSIT"], commitment: ANY_C }, toStatus: ["IN_STOCK", "ON_DISPLAY"], toCommitment: "keep", moves: "required" },
  DISPLAY_ON: { from: { status: ["IN_STOCK"], commitment: ANY_C }, toStatus: "ON_DISPLAY", toCommitment: "keep", moves: "never" },
  DISPLAY_OFF: { from: { status: ["ON_DISPLAY"], commitment: ANY_C }, toStatus: "IN_STOCK", toCommitment: "keep", moves: "never" },
  MARK_DAMAGED: { from: { status: ["IN_STOCK", "ON_DISPLAY"], commitment: ["FREE"] }, toStatus: "DAMAGED", toCommitment: "keep", moves: "never" },
  /** Back to stock in the warehouse, back on display in a showroom (the caller picks). */
  REPAIRED: { from: { status: ["DAMAGED"], commitment: ["FREE"] }, toStatus: ["IN_STOCK", "ON_DISPLAY"], toCommitment: "keep", moves: "never" },
  COUNT_ADJUST_LOST: { from: { status: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"], commitment: ["FREE"] }, toStatus: "LOST", toCommitment: "keep", moves: "never" },
  COUNT_ADJUST_FOUND: { from: { status: ["LOST"], commitment: ["FREE"] }, toStatus: "IN_STOCK", toCommitment: "FREE", moves: "optional" },
  COUNT_RELOCATE: { from: { status: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"], commitment: ANY_C }, toStatus: "keep", toCommitment: "keep", moves: "required" },
  /** Registered by mistake (wrong piece, entered twice): the unit is cancelled, never deleted. One way. */
  ENTRY_VOID: { from: { status: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"], commitment: ["FREE"] }, toStatus: "VOID", toCommitment: "keep", moves: "never" },
};

export type TransitionType = keyof typeof UNIT_RULES;

export const STATUS_AR: Record<UnitStatus, string> = {
  IN_STOCK: "في المخزن",
  ON_DISPLAY: "معروض",
  IN_TRANSIT: "في الطريق",
  DAMAGED: "تالف",
  DELIVERED: "اتسلّم",
  LOST: "مفقود",
  VOID: "اتلغت (اتسجلت غلط)",
};

export const COMMITMENT_AR: Record<Commitment, string> = {
  FREE: "متاح",
  HELD: "ممسوك مؤقتاً",
  RESERVED: "متسكّن على عقد",
};

const BLOCK_MSG: Partial<Record<TransitionType, string>> = {
  HOLD: "القطعة دي مش متاحة للمسك",
  RESERVE: "القطعة دي مش متاحة للتسكين",
  RELEASE: "القطعة دي مش محجوزة",
  DELIVER: "القطعة دي مش متسكّنة على عقد أو مش جاهزة للتسليم",
  TRANSFER_DISPATCH: "القطعة دي مش في مكان ينفع تتحول منه",
  TRANSFER_RECEIVE: "القطعة دي مش في الطريق",
  DISPLAY_ON: "القطعة لازم تكون في المخزن عشان تتعرض",
  DISPLAY_OFF: "القطعة دي مش معروضة",
  MARK_DAMAGED: "القطعة دي مش ينفع تتعلم تالفة دلوقتي",
  REPAIRED: "القطعة دي مش تالفة",
  COUNT_ADJUST_LOST: "القطعة دي مش ينفع تتسجل مفقودة",
  COUNT_ADJUST_FOUND: "القطعة دي مش مفقودة",
  COUNT_RELOCATE: "القطعة دي مش ينفع يتغير مكانها",
  ENTRY_VOID: "القطعة دي مش ينفع تتلغي",
};

/** Statuses of units that are no longer stock anywhere (left out of counts and stock views). */
export const GONE_STATUSES = ["DELIVERED", "LOST", "VOID"] as const satisfies readonly UnitStatus[];

export function canTransition(type: TransitionType, from: UnitState): boolean {
  const r = UNIT_RULES[type];
  return r.from.status.includes(from.status) && r.from.commitment.includes(from.commitment);
}

export function planTransition(
  type: TransitionType,
  from: UnitState,
  opts: { toLocationId?: string; toStatus?: UnitStatus } = {},
): UnitState {
  const r = UNIT_RULES[type];
  if (!canTransition(type, from)) {
    throw new DomainError(
      `${BLOCK_MSG[type] ?? "الحركة دي مش مسموحة"} (${STATUS_AR[from.status]} — ${COMMITMENT_AR[from.commitment]})`,
      "INVALID_UNIT_TRANSITION",
    );
  }
  let status: UnitStatus;
  if (r.toStatus === "keep") status = from.status;
  else if (typeof r.toStatus === "string") status = r.toStatus;
  else {
    const pick = opts.toStatus ?? r.toStatus[0]!;
    if (!r.toStatus.includes(pick)) throw new DomainError("الحالة الجديدة مش مسموحة", "INVALID_UNIT_TRANSITION");
    status = pick;
  }
  const commitment = r.toCommitment === "keep" ? from.commitment : r.toCommitment;
  let locationId = from.locationId;
  if (r.moves === "required") {
    if (!opts.toLocationId || opts.toLocationId === from.locationId) {
      throw new DomainError("لازم تحدد مكان جديد", "INVALID_UNIT_TRANSITION");
    }
    locationId = opts.toLocationId;
  } else if (r.moves === "optional" && opts.toLocationId) {
    locationId = opts.toLocationId;
  } else if (r.moves === "never" && opts.toLocationId && opts.toLocationId !== from.locationId) {
    throw new DomainError("الحركة دي مش بتغيّر المكان", "INVALID_UNIT_TRANSITION");
  }
  return { status, commitment, locationId };
}

/**
 * Follow-up C: a delivered unit comes back from the customer. DELIVERED → IN_STOCK (good) or
 * DAMAGED, commitment FREE, at the receiving location. Deliberately not in UNIT_RULES, so
 * `moveUnit` can never take a unit out of DELIVERED; only the return service calls this.
 */
export function planCustomerReturn(from: UnitState, toStatus: UnitStatus, toLocationId: string): UnitState {
  if (from.status !== "DELIVERED") {
    throw new DomainError("القطعة دي ما اتسلّمتش لسه", "INVALID_UNIT_TRANSITION");
  }
  if (toStatus !== "IN_STOCK" && toStatus !== "DAMAGED") {
    throw new DomainError("المرتجع يرجع سليم أو تالف بس", "INVALID_UNIT_TRANSITION");
  }
  return { status: toStatus, commitment: "FREE", locationId: toLocationId };
}

/** A unit can be held/reserved for a contract. */
export function isReservable(u: Pick<UnitState, "status" | "commitment">, displayAllowed: boolean) {
  if (u.commitment !== "FREE") return false;
  return u.status === "IN_STOCK" || (displayAllowed && u.status === "ON_DISPLAY");
}
