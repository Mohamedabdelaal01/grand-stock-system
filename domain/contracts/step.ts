import type { ContractState } from "./readiness";

/**
 * Owner 2026-12-22 (DECISIONS 123): "where is this contract?" in one plain line, for someone who
 * never saw the system. One answer for the contracts list and the contract page; the numbers come
 * from `contractState` (never recomputed here).
 */
export type StepKey = "cancelled" | "delivered" | "ready" | "ceo" | "manager" | "refused" | "receive" | "making" | "ask" | "transit" | "special" | "outside" | "open";
export type StepTone = "good" | "wait" | "work" | "bad" | "done";

export interface ContractStep {
  key: StepKey;
  tone: StepTone;
  title: string;
}

export interface StepInput {
  status: "OPEN" | "DELIVERED" | "CANCELLED";
  /** Far contract (DECISIONS 84): its three days, as on the contract row. */
  reserveFrom: Date | null;
  farApprovedAt: Date | null;
  farRejectedAt: Date | null;
  farReservedAt: Date | null;
  state: Pick<ContractState, "ready" | "held" | "short" | "inProduction" | "inTransit" | "outsideWaiting" | "floorWaiting" | "owed" | "waits" | "divisions"> | null;
}

export function contractStep(c: StepInput): ContractStep {
  if (c.status === "CANCELLED") return { key: "cancelled", tone: "bad", title: "العقد ملغي" };
  if (c.status === "DELIVERED") return { key: "delivered", tone: "done", title: "العميل استلم" };
  const s = c.state;
  if (c.reserveFrom && !c.farReservedAt && c.farRejectedAt) return { key: "refused", tone: "bad", title: "مدير الفرع رفض يبعته للمصنع" };
  if (c.reserveFrom && !c.farReservedAt && !c.farApprovedAt) return { key: "manager", tone: "wait", title: "مستني موافقة مدير الفرع" };
  if (!s) return { key: "open", tone: "wait", title: "العقد مفتوح" };
  if (s.ready) return { key: "ready", tone: "good", title: "كامل وجاهز للتسليم" };
  if (s.held > 0) {
    // Only another showroom's display waits for the CEO; the branch manager comes first.
    const ceo = s.waits.some((w) => w.includes("مدير الشركة")) && !s.waits.some((w) => w.includes("مدير الفرع"));
    return ceo ? { key: "ceo", tone: "wait", title: "مستني موافقة مدير الشركة" } : { key: "manager", tone: "wait", title: "مستني موافقة مدير الفرع" };
  }
  if (s.short > 0) return { key: "ask", tone: "bad", title: `ناقص ${s.short} قطعة لسه ما اتطلبتش` };
  // DECISIONS 126: a set of another showroom's floor (not on the system) waits for the CEO.
  if (s.floorWaiting > 0) return { key: "ceo", tone: "wait", title: "مستني موافقة مدير الشركة" };
  if (s.inProduction > 0) {
    if (s.divisions.every((d) => d.ready)) return { key: "receive", tone: "work", title: "اتعمل، ومستني المخزن يستلمه" };
    return { key: "making", tone: "work", title: "بيتصنع في المصنع" };
  }
  if (s.inTransit > 0) return { key: "transit", tone: "work", title: "فيه قطع في الطريق" };
  if (s.outsideWaiting > 0) return { key: "special", tone: "work", title: "مستني التصنيع الخاص يوصل المخزن" };
  if (s.owed === 0) return { key: "outside", tone: "work", title: "كله خارج السيستم" };
  return { key: "open", tone: "wait", title: "العقد مفتوح" };
}

/** «جاهز 3 من 5 قطع»: pieces on the contract over what it still owes the customer. */
export function readyShare(s: Pick<ContractState, "owed" | "reserved" | "inTransit">): { ready: number; owed: number; pct: number } {
  const ready = Math.max(0, Math.min(s.owed, s.reserved - s.inTransit));
  return { ready, owed: s.owed, pct: s.owed ? Math.round((ready / s.owed) * 100) : 0 };
}
