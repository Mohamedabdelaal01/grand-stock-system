import { prisma } from "@/lib/db";
import { contractStates, type ContractState } from "@/domain/contracts/readiness";
import { waitingDivision } from "@/domain/factory/shared";
import { cairoToday, dayDate } from "@/domain/contracts/dates";

const DAY = 86_400_000;

/**
 * Follow-up 03 E: the CEO's factory section split by division, the contracts late against the
 * customer's date (with the late division) and the active partial-delivery approvals.
 */
export async function factoryByDivision(today = cairoToday()) {
  const since = new Date(Date.now() - 30 * DAY);
  const [divisions, grouped, readyRows, lateNeeded, rejected, openContracts] = await Promise.all([
    prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } }),
    prisma.productionRequest.groupBy({ by: ["divisionId", "status"], where: { status: { in: ["NEW", "IN_PROGRESS", "READY"] } }, _count: { _all: true } }),
    prisma.productionRequest.findMany({ where: { readyAt: { gte: since } }, select: { divisionId: true, createdAt: true, readyAt: true } }),
    prisma.productionRequest.groupBy({
      by: ["divisionId"],
      where: { status: { in: ["NEW", "IN_PROGRESS"] }, neededBy: { lt: dayDate(today) } },
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ division_id: string; n: number }[]>`
      SELECT pr.division_id, COALESCE(SUM(r.qty), 0)::int AS n
        FROM production_rejections r
        JOIN production_request_lines l ON l.id = r.request_line_id
        JOIN production_requests pr ON pr.id = l.request_id
       WHERE r.created_at >= ${since.toISOString()}::timestamptz
       GROUP BY pr.division_id`,
    prisma.contract.findMany({
      where: { status: "OPEN", prodRequests: { some: { status: { in: ["NEW", "IN_PROGRESS", "READY"] } } } },
      select: { id: true },
    }),
  ]);
  const states = [...(await contractStates(prisma, openContracts.map((c) => c.id), today)).values()];
  const count = (divisionId: string, status: string) => grouped.find((g) => g.divisionId === divisionId && g.status === status)?._count._all ?? 0;
  const rows = divisions.map((d) => {
    const ready = readyRows.filter((r) => r.divisionId === d.id && r.readyAt);
    const avg = ready.length ? ready.reduce((s, r) => s + (r.readyAt!.getTime() - r.createdAt.getTime()), 0) / ready.length / DAY : null;
    return {
      id: d.id,
      code: d.code,
      name: d.nameAr,
      open: count(d.id, "NEW") + count(d.id, "IN_PROGRESS") + count(d.id, "READY"),
      started: count(d.id, "IN_PROGRESS"),
      readyNotReceived: count(d.id, "READY"),
      avgReadyDays: avg,
      lateVsNeeded: lateNeeded.find((l) => l.divisionId === d.id)?._count._all ?? 0,
      waitingOnly: states.filter((s) => waitingDivision(s)?.divisionId === d.id).length,
      rejected: rejected.find((r) => r.division_id === d.id)?.n ?? 0,
    };
  });
  return { divisions: rows, lateContracts: await lateContracts(states) };
}

/** Open contracts whose expected complete date is after the customer's date. */
async function lateContracts(states: ContractState[]) {
  const late = states.filter((s) => s.late);
  if (!late.length) return [];
  const branches = new Map(
    (await prisma.contract.findMany({ where: { id: { in: late.map((s) => s.contractId) } }, select: { id: true, branch: { select: { nameAr: true } } } })).map((c) => [c.id, c.branch.nameAr]),
  );
  return late
    .map((s) => ({
      id: s.contractId,
      contractNumber: s.contractNumber,
      branch: branches.get(s.contractId) ?? "",
      promised: s.promised!,
      expected: s.expectedComplete,
      lateDivisions: s.divisions.filter((d) => !d.ready && d.expected && d.expected > s.promised!).map((d) => d.name),
    }))
    .sort((a, b) => a.promised.localeCompare(b.promised));
}

/** Partial-delivery approvals of the last 7 days (used, active or expired) for the CEO. */
export async function recentPartialApprovals() {
  return prisma.partialDeliveryApproval.findMany({
    where: { createdAt: { gte: new Date(Date.now() - 7 * DAY) } },
    include: { contract: { select: { id: true, contractNumber: true, branch: { select: { nameAr: true } } } }, approver: { select: { nameAr: true } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
}
