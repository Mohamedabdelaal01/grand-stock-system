import type { Tx } from "@/lib/db";
import { branchManagers, factoryManagers, notifyUsers, usersByRole } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { divisionSchedule } from "@/domain/factory/capacity";
import { supplierPlan } from "@/domain/factory/supplier-capacity";
import { contractState, contractStates, type ContractState, type DivisionPart } from "@/domain/contracts/readiness";
import { addDays, cairoToday, dayDate, dayLabel, daysBetween, isoOf } from "@/domain/contracts/dates";

/**
 * Follow-up 03 C5: coordination notifications between the two factory divisions. Each rule fires
 * once: waiting_on_division at most once per contract per Cairo day, promise_at_risk once per slip
 * (re-armed when the contract is back on time), dates_gap once per contract.
 *
 * Owner 2026-12-22 (after the month load test): promise_at_risk warns EARLY, as soon as a part is
 * expected after the day it must be in the warehouse (`warehouseBy`), not after the customer's day.
 *
 * DECISIONS 125: it has two stages, each once per slip — early («ممكن يتأخر», `risk_notified_at`)
 * and late («هيتأخر», a part expected after the customer's day, `late_notified_at`) — so an early
 * warning no longer uses up the alert of a contract that then really is late.
 */
export async function evaluateCoordination(tx: Tx, contractId: string, opts: { readyDivisionId?: string; today?: string } = {}) {
  const today = opts.today ?? cairoToday();
  const contract = await tx.contract.findUnique({
    where: { id: contractId },
    select: { id: true, status: true, contractNumber: true, branchId: true, reserveFrom: true, earliestWhenPromised: true, waitingNotifiedOn: true, riskNotifiedAt: true, lateNotifiedAt: true, datesGapKey: true },
  });
  if (!contract || contract.status !== "OPEN") return { waiting: false, risk: false, gap: false };
  const s = await contractState(tx, contractId, today);
  if (!s) return { waiting: false, risk: false, gap: false };
  const settings = await getSettings(tx);
  const fired = { waiting: false, risk: false, gap: false };
  const data: { waitingNotifiedOn?: Date; riskNotifiedAt?: Date | null; lateNotifiedAt?: Date | null; datesGapKey?: string | null } = {};

  // contract.waiting_on_division: this division's part is done (READY or all received) while
  // another division's part is not READY yet.
  if (opts.readyDivisionId) {
    const mine = s.divisions.find((d) => d.divisionId === opts.readyDivisionId);
    const mineDone = !mine || mine.ready;
    const behind = s.divisions.filter((d) => d.divisionId !== opts.readyDivisionId && !d.ready);
    const already = contract.waitingNotifiedOn && isoOf(contract.waitingNotifiedOn) === today;
    if (mineDone && behind.length && !already) {
      const readyName = (await tx.factoryDivision.findUnique({ where: { id: opts.readyDivisionId }, select: { nameAr: true } }))?.nameAr ?? "المصنع";
      const recipients = await factoryManagers(tx, behind.map((d) => d.divisionId));
      await notifyUsers(tx, recipients, {
        type: "contract.waiting_on_division",
        titleAr: `عقد رقم ${s.contractNumber} جاهز من ${readyName} ومستني جزء قسمك.`,
        bodyAr: behind.map((d) => (d.expected ? `${d.name}: متوقع ${dayLabel(d.expected)}` : `${d.name}: لسه من غير ميعاد`)).join(" — "),
        link: "/factory/shared",
        event: "contract.waiting_on_division",
        wa: { params: [s.contractNumber, readyName], path: "/factory/shared" },
      });
      data.waitingNotifiedOn = dayDate(today);
      fired.waiting = true;
    }
  }

  // contract.promise_at_risk: a part is expected after the day it must be in the warehouse
  // (early), or after the customer's day (late).
  const by = warehouseBy(s, contract, settings.farReserveDays);
  const behind = behindDivisions(s, by);
  const raised = await raiseRisk(tx, contract, s, { late: s.late, behind, by, today });
  if (raised) {
    Object.assign(data, raised);
    fired.risk = true;
  }
  // Back on time re-arms each stage. Work with no date yet (a request, or a «تصنيع» line) may
  // still be planned late — the daily sweep knows, this check doesn't — so the early stage stays
  // as it is until every part has a date.
  if (!s.late && contract.lateNotifiedAt && !noDateRisk(s, today)) data.lateNotifiedAt = null;
  if (!s.late && !behind.length && contract.riskNotifiedAt && !s.divisions.some((d) => d.missingDate) && !s.outsideWaiting) data.riskNotifiedAt = null;

  // contract.dates_gap: the divisions' expected dates differ by more than COORDINATION_GAP_DAYS.
  // Owner 2026-12-22: once per contract (it repeated on every date change); the key stays set.
  const dated = s.divisions.filter((d) => d.expected);
  if (dated.length > 1 && !contract.datesGapKey) {
    const dates = dated.map((d) => d.expected!).sort();
    const gap = daysBetween(dates[0]!, dates[dates.length - 1]!);
    if (gap > settings.coordinationGapDays) {
      const key = dated.map((d) => `${d.code}:${d.expected}`).sort().join("|");
      {
        await notifyUsers(tx, await factoryManagers(tx, dated.map((d) => d.divisionId)), {
          type: "contract.dates_gap",
          titleAr: `فرق في المواعيد على عقد رقم ${s.contractNumber}`,
          bodyAr: dated.map((d) => `${d.name}: ${dayLabel(d.expected!)}`).join(" — "),
          link: "/factory/shared",
          event: "contract.dates_gap",
          wa: { params: [s.contractNumber, gap], path: "/factory/shared" },
        });
        fired.gap = true;
        data.datesGapKey = key;
      }
    }
  }

  if (Object.keys(data).length) await tx.contract.update({ where: { id: contract.id }, data });
  return fired;
}

/**
 * The day everything must be in the warehouse: `farReserveDays` before the customer's day for a
 * far contract (owner: "قبل التسليم ب ٣ ايام تبقي كل حاجة في العقد جاهزة"), the day before for any
 * other. But never before the first day the work allowed when the date was agreed
 * (`earliest_when_promised`, DECISIONS 125): a date picked at the earliest day has no days to
 * spare, and asking for them warned on every such contract the moment it was ordered.
 * Pure; tested in tests/integration/supplier-dates.test.ts.
 */
export function warehouseBy(
  s: Pick<ContractState, "promised">,
  c: { reserveFrom: Date | null; earliestWhenPromised: Date | null },
  farReserveDays: number,
): string | null {
  if (!s.promised) return null;
  const margin = addDays(s.promised, -(c.reserveFrom ? Math.max(1, farReserveDays) : 1));
  const earliest = c.earliestWhenPromised ? isoOf(c.earliestWhenPromised) : null;
  if (!earliest || earliest <= margin) return margin;
  return earliest < s.promised ? earliest : s.promised;
}

type RiskFlags = { riskNotifiedAt: Date | null; lateNotifiedAt: Date | null };

/**
 * Send the stage that is due (once each per slip) and return the flags to store, or null when
 * nothing went out. A contract already alerted as late gets no «ممكن يتأخر» after it. `planned`:
 * the early warning comes from a plan (queue or supplier week), not from an expected date.
 */
async function raiseRisk(
  tx: Tx,
  c: RiskFlags,
  s: ContractState,
  r: { late: boolean; behind: DivisionPart[]; by: string | null; today: string; planned?: { expected: string; note: string | null } },
): Promise<Partial<RiskFlags> | null> {
  const now = new Date();
  if (r.late) {
    if (c.lateNotifiedAt) return null;
    await notifyPromiseAtRisk(tx, s, lateDivisions(s, r.today));
    return { lateNotifiedAt: now, ...(c.riskNotifiedAt ? {} : { riskNotifiedAt: now }) };
  }
  if (!r.behind.length || !r.by || c.riskNotifiedAt || c.lateNotifiedAt) return null;
  await notifyPromiseAtRisk(tx, s, r.behind, r.by, r.planned?.expected, r.planned?.note ?? null);
  return { riskNotifiedAt: now };
}

/** Divisions whose open work is expected after `by` (an expected date that passed counts as today). */
function behindDivisions(s: ContractState, by: string | null): DivisionPart[] {
  if (!by) return [];
  return s.divisions.filter((d) => !d.ready && d.expected && d.expected > by);
}

/**
 * The divisions a late contract waits for: open work expected after the customer's day. Work with
 * no date yet is named too when nothing dated is late (then it is the reason) or the customer's
 * day is close (the 5-day rule); far work still waiting for its start day is not what is late.
 */
function lateDivisions(s: ContractState, today: string): DivisionPart[] {
  if (!s.promised) return [];
  const promised = s.promised;
  const datedLate = (d: DivisionPart) => !!d.expected && d.expected > promised;
  const open = s.divisions.filter((d) => !d.ready);
  const undated = !open.some(datedLate) || daysBetween(today, promised) <= 5;
  return open.filter((d) => datedLate(d) || (undated && d.missingDate));
}

/** A request still without an expected date 5 days (or less) before the customer's date. */
function noDateRisk(s: ContractState, today: string) {
  return !!s.promised && daysBetween(today, s.promised) <= 5 && s.divisions.some((d) => d.missingDate);
}

/** `early`: the warehouse day it misses (an early warning); null = already past the customer's day. */
async function notifyPromiseAtRisk(tx: Tx, s: ContractState, late: DivisionPart[], early: string | null = null, expectedDay?: string, note: string | null = null) {
  const lateNames = late.map((d) => d.name).join(" و") || "المصنع";
  const exp = expectedDay ?? s.expectedComplete;
  const expected = exp ? dayLabel(exp) : "لسه من غير ميعاد";
  const promised = s.promised ? dayLabel(s.promised) : "-";
  const n = {
    type: "contract.promise_at_risk",
    titleAr: early ? `عقد رقم ${s.contractNumber} ممكن يتأخر عن ميعاد العميل (${promised})` : `عقد رقم ${s.contractNumber} هيتأخر عن ميعاد العميل (${promised})`,
    bodyAr: early
      ? `لازم يكون في المخزن يوم ${dayLabel(early)}، والمتوقع ${expected} — عند ${lateNames}${note ? ` — ${note}` : ""}`
      : `متوقع يكتمل ${expected} — الجزء المتأخر عند ${lateNames}`,
    event: "contract.promise_at_risk" as const,
  };
  if (early) {
    // Owner 2026-12-22: the early warning reaches the CEO too (in the app).
    await notifyUsers(tx, await usersByRole(tx, "CEO"), { ...n, link: `/contracts/${s.contractId}`, event: undefined });
  }
  await notifyUsers(tx, await branchManagers(tx, s.branchId), {
    ...n,
    link: `/contracts/${s.contractId}`,
    wa: { params: [s.contractNumber, expected, promised, lateNames], path: `/contracts/${s.contractId}` },
  });
  if (late.length) {
    await notifyUsers(tx, await factoryManagers(tx, late.map((d) => d.divisionId)), {
      ...n,
      link: "/factory/shared",
      wa: { params: [s.contractNumber, expected, promised, lateNames], path: "/factory/shared" },
    });
  }
}

const riskSelect = { id: true, reserveFrom: true, earliestWhenPromised: true, riskNotifiedAt: true, lateNotifiedAt: true } as const;

/**
 * Housekeeping: contracts whose customer date is 5 days away or less while a request still has
 * no expected date get the late alert (once), and the CEO gets one daily digest line.
 */
export async function coordinationSweep(tx: Tx, today = cairoToday()) {
  const soon = await tx.contract.findMany({
    where: {
      status: "OPEN",
      lateNotifiedAt: null,
      promisedDeliveryDate: { lte: dayDate(addDays(today, 5)) },
      prodRequests: { some: { status: { in: ["NEW", "IN_PROGRESS"] }, expectedReadyDate: null } },
    },
    select: riskSelect,
  });
  let risk = 0;
  for (const c of soon) {
    const s = await contractState(tx, c.id, today);
    if (!s || !noDateRisk(s, today)) continue;
    const raised = await raiseRisk(tx, c, s, { late: true, behind: [], by: null, today });
    if (!raised) continue;
    await tx.contract.update({ where: { id: c.id }, data: raised });
    risk++;
  }
  risk += await behindSweep(tx, today);
  risk += await plannedLateSweep(tx, today);
  return { risk, digest: await ceoDigest(tx, today) };
}

/**
 * Owner 2026-12-22: an expected date that passed without the work being ready counts as today, so
 * a contract can fall behind without anything moving. Check open work daily.
 */
async function behindSweep(tx: Tx, today: string) {
  const settings = await getSettings(tx);
  const open = await tx.contract.findMany({
    where: {
      status: "OPEN",
      OR: [{ riskNotifiedAt: null }, { lateNotifiedAt: null }],
      promisedDeliveryDate: { not: null },
      prodRequests: { some: { status: { in: ["NEW", "IN_PROGRESS"] }, expectedReadyDate: { lt: dayDate(today) } } },
    },
    select: riskSelect,
  });
  let n = 0;
  for (const c of open) {
    const s = await contractState(tx, c.id, today);
    if (!s) continue;
    const by = warehouseBy(s, c, settings.farReserveDays);
    const raised = await raiseRisk(tx, c, s, { late: s.late, behind: behindDivisions(s, by), by, today });
    if (!raised) continue;
    await tx.contract.update({ where: { id: c.id }, data: raised });
    n++;
  }
  return n;
}

/** Why a planned finish is late, for the warning's last words. */
const NOT_ORDERED = "لسه ما اتطلبش من المورد";
const SUPPLIER_BUSY = "المورد مش هيلحق على حسب الشغل اللي عنده";

/**
 * Owner 2026-12-22: work the factory has not given a date for yet still has a planned finish —
 * in the division's queue (`divisionSchedule`), or, for upholstery not ordered yet, the lead days
 * after its order day behind what its supplier has (`supplierPlan`, DECISIONS 125). When that plan
 * ends after the day the contract must be in the warehouse, warn early (once, like
 * promise_at_risk). An upholstery request left unordered past its order day slips a day every
 * day, so this says so the day after instead of five days before the customer.
 */
async function plannedLateSweep(tx: Tx, today: string) {
  const settings = await getSettings(tx);
  const divisions = await tx.factoryDivision.findMany({ select: { id: true, nameAr: true } });
  // Per contract and division: the latest planned finish of its undated work, and why.
  const planned = new Map<string, Map<string, { end: string; note: string | null }>>();
  const add = (contractId: string, divisionId: string, end: string, note: string | null) => {
    const byDivision = planned.get(contractId) ?? new Map<string, { end: string; note: string | null }>();
    const p = byDivision.get(divisionId);
    if (!p || end > p.end) byDivision.set(divisionId, { end, note });
    planned.set(contractId, byDivision);
  };
  for (const d of divisions) {
    const sched = await divisionSchedule(tx, d.id, today);
    for (const q of sched?.queue ?? []) {
      if (!q.contractId || q.expectedReadyDate) continue;
      add(q.contractId, d.id, q.endDay, null);
    }
  }
  const suppliers = await supplierPlan(tx, today);
  for (const w of suppliers.waiting) {
    if (!w.contractId) continue;
    const f = suppliers.finish.get(w.id)!;
    // Later than the lead days after its order day = the supplier's week is what holds it.
    add(w.contractId, w.divisionId, f.finish, f.finish > addDays(f.orderDay, suppliers.leadDays) ? SUPPLIER_BUSY : NOT_ORDERED);
  }
  if (!planned.size) return 0;
  const contracts = await tx.contract.findMany({
    where: { id: { in: [...planned.keys()] }, status: "OPEN", riskNotifiedAt: null, lateNotifiedAt: null, promisedDeliveryDate: { not: null } },
    select: riskSelect,
  });
  let n = 0;
  for (const c of contracts) {
    const s = await contractState(tx, c.id, today);
    const by = s ? warehouseBy(s, c, settings.farReserveDays) : null;
    if (!s || !by) continue;
    // Only the divisions whose own plan misses the day are named and told.
    const behind = [...planned.get(c.id)!].filter(([, p]) => p.end > by);
    if (!behind.length) continue;
    const worst = behind.reduce((a, b) => (b[1].end > a[1].end ? b : a))[1];
    const parts = divisions
      .filter((d) => behind.some(([id]) => id === d.id))
      .map((d) => s.divisions.find((x) => x.divisionId === d.id) ?? { divisionId: d.id, code: "", name: d.nameAr, requests: [], ready: false, expected: worst.end, missingDate: false });
    const raised = await raiseRisk(tx, c, s, { late: false, behind: parts, by, today, planned: { expected: worst.end, note: worst.note } });
    if (!raised) continue;
    await tx.contract.update({ where: { id: c.id }, data: raised });
    n++;
  }
  return n;
}

export const DIGEST_KEY = "coordination.digest_day";

/** One in-app line a day for the CEO: how many open contracts will miss the customer's date. */
export async function ceoDigest(tx: Tx, today = cairoToday()) {
  const last = await tx.appSetting.findUnique({ where: { key: DIGEST_KEY } });
  if ((last?.value as { day?: string } | null)?.day === today) return 0;
  const open = await tx.contract.findMany({ where: { status: "OPEN", promisedDeliveryDate: { not: null } }, select: { id: true } });
  const states = [...(await contractStates(tx, open.map((c) => c.id), today)).values()];
  const late = states.filter((s) => s.late);
  await tx.appSetting.upsert({ where: { key: DIGEST_KEY }, create: { key: DIGEST_KEY, value: { day: today } }, update: { value: { day: today } } });
  if (!late.length) return 0;
  const names = [...new Set(late.flatMap((s) => lateDivisions(s, today).map((d) => d.name)))];
  await notifyUsers(tx, await usersByRole(tx, "CEO"), {
    type: "contract.promise_at_risk",
    titleAr: `${late.length} عقد متأخرين عن ميعاد العميل`,
    bodyAr: `${late.slice(0, 5).map((s) => s.contractNumber).join("، ")}${late.length > 5 ? " …" : ""}${names.length ? ` — عند ${names.join(" و")}` : ""}`,
    link: "/dashboard",
  });
  return 1;
}

