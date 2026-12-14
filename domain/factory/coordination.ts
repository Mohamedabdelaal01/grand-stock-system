import type { Tx } from "@/lib/db";
import { branchManagers, factoryManagers, notifyUsers, usersByRole } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { contractState, contractStates, type ContractState, type DivisionPart } from "@/domain/contracts/readiness";
import { addDays, cairoToday, dayDate, dayLabel, daysBetween, isoOf } from "@/domain/contracts/dates";

/**
 * Follow-up 03 C5: coordination notifications between the two factory divisions. Each rule fires
 * once: waiting_on_division at most once per contract per Cairo day, promise_at_risk once per slip
 * past the customer's date (re-armed when the contract is back on time), dates_gap once per change
 * of the divisions' dates while the gap stays above COORDINATION_GAP_DAYS.
 */
export async function evaluateCoordination(tx: Tx, contractId: string, opts: { readyDivisionId?: string; today?: string } = {}) {
  const today = opts.today ?? cairoToday();
  const contract = await tx.contract.findUnique({
    where: { id: contractId },
    select: { id: true, status: true, contractNumber: true, branchId: true, waitingNotifiedOn: true, riskNotifiedAt: true, datesGapKey: true },
  });
  if (!contract || contract.status !== "OPEN") return { waiting: false, risk: false, gap: false };
  const s = await contractState(tx, contractId, today);
  if (!s) return { waiting: false, risk: false, gap: false };
  const settings = await getSettings(tx);
  const fired = { waiting: false, risk: false, gap: false };
  const data: { waitingNotifiedOn?: Date; riskNotifiedAt?: Date | null; datesGapKey?: string | null } = {};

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

  // contract.promise_at_risk: the expected complete date moved past the promised date.
  if (s.late && !contract.riskNotifiedAt) {
    await notifyPromiseAtRisk(tx, s, lateDivisions(s));
    data.riskNotifiedAt = new Date();
    fired.risk = true;
  } else if (!s.late && contract.riskNotifiedAt && !noDateRisk(s, today)) {
    data.riskNotifiedAt = null;
  }

  // contract.dates_gap: the divisions' expected dates differ by more than COORDINATION_GAP_DAYS.
  const dated = s.divisions.filter((d) => d.expected);
  let key: string | null = null;
  if (dated.length > 1) {
    const dates = dated.map((d) => d.expected!).sort();
    const gap = daysBetween(dates[0]!, dates[dates.length - 1]!);
    if (gap > settings.coordinationGapDays) {
      key = dated.map((d) => `${d.code}:${d.expected}`).sort().join("|");
      if (key !== contract.datesGapKey) {
        await notifyUsers(tx, await factoryManagers(tx, dated.map((d) => d.divisionId)), {
          type: "contract.dates_gap",
          titleAr: `فرق في المواعيد على عقد رقم ${s.contractNumber}`,
          bodyAr: dated.map((d) => `${d.name}: ${dayLabel(d.expected!)}`).join(" — "),
          link: "/factory/shared",
          event: "contract.dates_gap",
          wa: { params: [s.contractNumber, gap], path: "/factory/shared" },
        });
        fired.gap = true;
      }
    }
  }
  if (key !== contract.datesGapKey) data.datesGapKey = key;

  if (Object.keys(data).length) await tx.contract.update({ where: { id: contract.id }, data });
  return fired;
}

function lateDivisions(s: ContractState): DivisionPart[] {
  if (!s.promised) return [];
  return s.divisions.filter((d) => !d.ready && ((d.expected && d.expected > s.promised!) || d.missingDate));
}

/** A request still without an expected date 5 days (or less) before the customer's date. */
function noDateRisk(s: ContractState, today: string) {
  return !!s.promised && daysBetween(today, s.promised) <= 5 && s.divisions.some((d) => d.missingDate);
}

async function notifyPromiseAtRisk(tx: Tx, s: ContractState, late: DivisionPart[]) {
  const lateNames = late.map((d) => d.name).join(" و") || "المصنع";
  const expected = s.expectedComplete ? dayLabel(s.expectedComplete) : "لسه من غير ميعاد";
  const promised = s.promised ? dayLabel(s.promised) : "-";
  const n = {
    type: "contract.promise_at_risk",
    titleAr: `عقد رقم ${s.contractNumber} هيتأخر عن ميعاد العميل (${promised})`,
    bodyAr: `متوقع يكتمل ${expected} — الجزء المتأخر عند ${lateNames}`,
    event: "contract.promise_at_risk" as const,
  };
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

/**
 * Housekeeping: contracts whose customer date is 5 days away or less while a request still has
 * no expected date get promise_at_risk (once), and the CEO gets one daily digest line.
 */
export async function coordinationSweep(tx: Tx, today = cairoToday()) {
  const soon = await tx.contract.findMany({
    where: {
      status: "OPEN",
      riskNotifiedAt: null,
      promisedDeliveryDate: { lte: dayDate(addDays(today, 5)) },
      prodRequests: { some: { status: { in: ["NEW", "IN_PROGRESS"] }, expectedReadyDate: null } },
    },
    select: { id: true },
  });
  let risk = 0;
  for (const c of soon) {
    const s = await contractState(tx, c.id, today);
    if (!s || !noDateRisk(s, today)) continue;
    await notifyPromiseAtRisk(tx, s, lateDivisions(s));
    await tx.contract.update({ where: { id: c.id }, data: { riskNotifiedAt: new Date() } });
    risk++;
  }
  return { risk, digest: await ceoDigest(tx, today) };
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
  const names = [...new Set(late.flatMap((s) => lateDivisions(s).map((d) => d.name)))];
  await notifyUsers(tx, await usersByRole(tx, "CEO"), {
    type: "contract.promise_at_risk",
    titleAr: `${late.length} عقد متأخرين عن ميعاد العميل`,
    bodyAr: `${late.slice(0, 5).map((s) => s.contractNumber).join("، ")}${late.length > 5 ? " …" : ""}${names.length ? ` — عند ${names.join(" و")}` : ""}`,
    link: "/dashboard",
  });
  return 1;
}

