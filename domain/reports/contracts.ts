import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { canSeeCustomerPhone, roleFor, scopeContracts } from "@/lib/permissions";
import { contractStates } from "@/domain/contracts/readiness";
import { contractMilestones, milestoneLabel, promisedLabel } from "@/domain/contracts/milestones";
import { formatDate } from "@/lib/format";
import { dayRange, queryOf, sum, type ReportColumn, type ReportDoc, type ReportParams, type ReportRow, type ReportTone } from "./doc";

export type ContractBucket = "waiting" | "preparing" | "ready" | "delivered" | "cancelled";

const BUCKETS: { key: ContractBucket; label: string; tone: ReportTone }[] = [
  { key: "waiting", label: "مستني موافقة", tone: "held" },
  { key: "preparing", label: "ناقص / بيتجهز", tone: "prod" },
  { key: "ready", label: "جاهز للتسليم", tone: "free" },
  { key: "delivered", label: "اتسلّم", tone: "done" },
  { key: "cancelled", label: "اتلغى", tone: "cancelled" },
];
const SHOW = [...BUCKETS.map((b) => b.key as string), "late"];

export async function contractsReportDoc(actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const view = params.view === "branches" ? "branches" : "list";
  const scope = scopeContracts(actor);
  const branches = await prisma.location.findMany({ where: { type: "BRANCH", isActive: true }, orderBy: { sort: "asc" } });
  const visibleBranchIds = (await prisma.contract.groupBy({ by: ["branchId"], where: scope })).map((g) => g.branchId);
  const branchOpts = branches.filter((b) => visibleBranchIds.includes(b.id));
  const branch = params.branch && branchOpts.some((b) => b.id === params.branch) ? params.branch : "";
  const q = params.q?.trim() ?? "";
  const { from, to, range } = dayRange(params.from, params.to);
  const show = params.show && SHOW.includes(params.show) ? params.show : "";

  const where: Prisma.ContractWhereInput = {
    AND: [
      scope,
      branch ? { branchId: branch } : {},
      range ? { createdAt: range } : {},
      q ? { OR: [{ contractNumber: { contains: q } }, { customerName: { contains: q } }] } : {},
    ],
  };
  const contracts = await prisma.contract.findMany({
    where,
    include: { requirements: { select: { qtyRequired: true, qtyDelivered: true } } },
    orderBy: { createdAt: "desc" },
  });
  const states = await contractStates(prisma, contracts.filter((c) => c.status === "OPEN").map((c) => c.id));
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(contracts.map((c) => c.salesUserId))] } }, select: { id: true, nameAr: true } });
  const branchName = new Map(branches.map((b) => [b.id, b.nameAr]));
  const rows = contracts.map((c) => {
    const s = states.get(c.id);
    const bucket: ContractBucket =
      c.status === "DELIVERED" ? "delivered" : c.status === "CANCELLED" ? "cancelled" : s?.ready ? "ready" : (s?.held ?? 0) > 0 ? "waiting" : "preparing";
    return { c, s, bucket, late: c.status === "OPEN" && !!s?.late };
  });
  const shown = rows.filter((r) => !show || (show === "late" ? r.late : r.bucket === show));
  const bucketOf = new Map(BUCKETS.map((b) => [b.key, b]));

  const tiles: ReportDoc["tiles"] = [
    { label: "كل العقود", value: rows.length, tone: "neutral", show: null, active: !show },
    ...BUCKETS.map((b) => ({ label: b.label, value: rows.filter((r) => r.bucket === b.key).length, tone: b.tone, show: b.key, active: show === b.key })),
    { label: "متأخر عن ميعاد العميل", value: rows.filter((r) => r.late).length, tone: "damaged" as const, show: "late", active: show === "late" },
  ];

  let sections: ReportDoc["sections"];
  if (view === "list") {
    const phone = canSeeCustomerPhone(actor);
    const columns: ReportColumn[] = [
      { key: "n", label: "رقم العقد", kind: "code", width: 14 },
      { key: "b", label: "الفرع", width: 22 },
      { key: "s", label: "السيلز", width: 24 },
      { key: "c", label: "العميل", width: 20 },
      ...(phone ? [{ key: "p", label: "الموبايل", kind: "code" as const, width: 14 }] : []),
      { key: "st", label: "الحالة", kind: "badge", width: 18 },
      { key: "pieces", label: "القطع", kind: "num", width: 9 },
      { key: "ready", label: "جاهز منها", kind: "num", width: 10 },
      { key: "done", label: "اتسلّم", kind: "num", width: 9 },
      { key: "fac", label: "خلص في المصنع", kind: "date", width: 17 },
      { key: "wh", label: "وصل المخزن", kind: "date", width: 17 },
      { key: "cust", label: "استلمه العميل", kind: "date", width: 17 },
      { key: "promised", label: "ميعاد العميل", kind: "date", width: 13 },
      { key: "at", label: "اتعمل", kind: "date", width: 12 },
    ];
    const dates = await contractMilestones(prisma, shown.map((r) => r.c.id));
    const tableRows: ReportRow[] = shown.map(({ c, s, bucket, late }) => {
      const b = bucketOf.get(bucket)!;
      const m = dates.get(c.id);
      const cancelled = c.status === "CANCELLED";
      return {
        href: `/contracts/${c.id}`,
        cells: {
          n: c.contractNumber,
          b: branchName.get(c.branchId) ?? "",
          s: users.find((u) => u.id === c.salesUserId)?.nameAr ?? "",
          c: c.customerName,
          ...(phone ? { p: c.customerPhone } : {}),
          st: { text: late ? `${b.label} · متأخر` : b.label, tone: late ? "damaged" : b.tone },
          pieces: c.requirements.reduce((a, r) => a + r.qtyRequired, 0),
          ready: s ? s.reserved : 0,
          done: c.requirements.reduce((a, r) => a + r.qtyDelivered, 0),
          fac: m ? milestoneLabel(m.factory, cancelled) : "—",
          wh: m ? milestoneLabel(m.warehouse, cancelled) : "—",
          cust: m ? milestoneLabel(m.customer, cancelled) : "—",
          promised: promisedLabel(c.promisedDeliveryDate),
          at: formatDate(c.createdAt),
        },
      };
    });
    const totals = { n: "الإجمالي", pieces: sum(tableRows, "pieces"), ready: sum(tableRows, "ready"), done: sum(tableRows, "done") };
    sections = tableRows.length ? [{ title: "العقود", subtitle: `${tableRows.length} عقد`, items: [{ type: "table", columns, rows: tableRows, totals }] }] : [];
  } else {
    const columns: ReportColumn[] = [
      { key: "b", label: "الفرع", width: 18 },
      { key: "all", label: "كل العقود", kind: "num", width: 11 },
      ...BUCKETS.map((b) => ({ key: b.key, label: b.label, kind: "num" as const, width: 13 })),
      { key: "late", label: "متأخر", kind: "num", width: 9 },
    ];
    const tableRows: ReportRow[] = branchOpts
      .filter((br) => shown.some((r) => r.c.branchId === br.id))
      .map((br) => {
        const mine = shown.filter((r) => r.c.branchId === br.id);
        const cells: ReportRow["cells"] = { b: br.nameAr, all: mine.length, late: mine.filter((r) => r.late).length };
        for (const b of BUCKETS) cells[b.key] = mine.filter((r) => r.bucket === b.key).length;
        return { cells, href: `/reports/contracts?${queryOf({ ...params, view: "list", branch: br.id }, ["view", "branch", "from", "to", "q", "show"])}` };
      });
    const totals: Record<string, string | number> = { b: "الإجمالي" };
    for (const c of columns) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    sections = tableRows.length ? [{ title: "بالفرع", items: [{ type: "table", columns, rows: tableRows, totals }] }] : [];
  }

  const as = roleFor(actor, "reports.view");
  return {
    kind: "contracts",
    title: "تقرير العقود",
    scope: as === "BRANCH_MANAGER" ? branchName.get(actor.locationId ?? "") ?? "فرعك" : "الشركة كلها",
    generatedAt: new Date(),
    views: [
      { value: "list", label: "عقد عقد" },
      { value: "branches", label: "بالفرع" },
    ],
    view,
    filters: [
      ...(branchOpts.length > 1
        ? [{ type: "select" as const, name: "branch", label: "الفرع", value: branch, options: [{ value: "", label: "كل الفروع" }, ...branchOpts.map((b) => ({ value: b.id, label: b.nameAr }))] }]
        : []),
      { type: "date", name: "from", label: "من يوم", value: from ?? "" },
      { type: "date", name: "to", label: "لحد يوم", value: to ?? "" },
      { type: "search", name: "q", label: "بحث", value: q, placeholder: "رقم العقد أو اسم العميل" },
    ],
    applied: [
      branch ? `الفرع: ${branchName.get(branch)}` : "",
      from || to ? `الفترة: ${from ?? "…"} → ${to ?? "…"}` : "",
      q ? `بحث: ${q}` : "",
      show ? `المعروض هنا: ${show === "late" ? "المتأخر" : bucketOf.get(show as ContractBucket)!.label} بس` : "",
    ].filter(Boolean),
    tiles,
    sections,
    extraSheets: [],
    empty: "مفيش عقود بالاختيار ده",
    query: queryOf({ ...params, view }, ["view", "branch", "from", "to", "q", "show"]),
  };
}
