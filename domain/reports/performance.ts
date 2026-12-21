import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError } from "@/domain/core/errors";
import { roleFor } from "@/lib/permissions";
import { cairoToday, isoOf } from "@/domain/contracts/dates";
import { dayRange, queryOf, sum, type ReportColumn, type ReportDoc, type ReportParams, type ReportRow, type ReportTone } from "./doc";

/**
 * Owner 2026-12-21 (DECISIONS 116): each branch and each salesperson over a period — contracts
 * written, delivered, delivered after the customer's day, past the day and still not delivered,
 * cancelled. A contract belongs to the period of the day it was written. The CEO sees every
 * branch; a branch manager sees his own branch and its people.
 */

type Show = "delivered" | "deliveredLate" | "lateNow" | "cancelled" | "open";
const SHOW: Show[] = ["open", "delivered", "deliveredLate", "lateNow", "cancelled"];
const SHOW_AR: Record<Show, string> = {
  open: "لسه مفتوحة",
  delivered: "اتسلّمت",
  deliveredLate: "اتسلّمت بعد ميعاد العميل",
  lateNow: "عدّى ميعادها ولسه ما اتسلّمتش",
  cancelled: "اتلغت",
};

export async function performanceReportDoc(actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const as = roleFor(actor, "reports.view");
  const ownBranch = as === "BRANCH_MANAGER" ? actor.locationId : null;
  if (as === "BRANCH_MANAGER" && !ownBranch) throw new ForbiddenError("الحساب ده مش مربوط بفرع");
  const view = ownBranch || params.view === "sales" ? "sales" : "branches";
  const today = cairoToday();
  // No period picked → this month so far.
  const picked = !!(params.from || params.to);
  const { from, to, range } = dayRange(picked ? params.from : `${today.slice(0, 8)}01`, picked ? params.to : today);
  const show = SHOW.includes(params.show as Show) ? (params.show as Show) : "";

  const branches = await prisma.location.findMany({ where: { type: "BRANCH" }, orderBy: { sort: "asc" } });
  const branchOpts = ownBranch ? branches.filter((b) => b.id === ownBranch) : branches.filter((b) => b.isActive);
  const branch = ownBranch ?? (params.branch && branchOpts.some((b) => b.id === params.branch) ? params.branch : "");

  const contracts = await prisma.contract.findMany({
    where: { AND: [branch ? { branchId: branch } : {}, range ? { createdAt: range } : {}] satisfies Prisma.ContractWhereInput[] },
    select: {
      id: true,
      branchId: true,
      salesUserId: true,
      status: true,
      deliveredAt: true,
      promisedDeliveryDate: true,
      requirements: { select: { qtyRequired: true } },
    },
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(contracts.map((c) => c.salesUserId))] } }, select: { id: true, nameAr: true, role: true, locationId: true } });
  const userOf = new Map(users.map((u) => [u.id, u]));
  const branchName = new Map(branches.map((b) => [b.id, b.nameAr]));

  const rows = contracts.map((c) => {
    const promised = c.promisedDeliveryDate ? isoOf(c.promisedDeliveryDate) : null;
    const delivered = c.status === "DELIVERED";
    return {
      c,
      delivered,
      deliveredLate: delivered && !!promised && !!c.deliveredAt && cairoToday(c.deliveredAt) > promised,
      lateNow: c.status === "OPEN" && !!promised && today > promised,
      cancelled: c.status === "CANCELLED",
      open: c.status === "OPEN",
      pieces: c.status === "CANCELLED" ? 0 : c.requirements.reduce((a, r) => a + r.qtyRequired, 0),
    };
  });
  const shown = rows.filter((r) => !show || r[show]);
  const count = (list: typeof rows, k: Show) => list.filter((r) => r[k]).length;

  const tiles: ReportDoc["tiles"] = [
    { label: "العقود اللي اتكتبت", value: rows.length, tone: "neutral", show: null, active: !show },
    { label: "لسه مفتوحة", value: count(rows, "open"), tone: "prod", show: "open", active: show === "open" },
    { label: "اتسلّمت", value: count(rows, "delivered"), tone: "done", show: "delivered", active: show === "delivered" },
    { label: "اتسلّمت متأخر", value: count(rows, "deliveredLate"), tone: "held", show: "deliveredLate", active: show === "deliveredLate" },
    { label: "متأخرة دلوقتي", value: count(rows, "lateNow"), tone: "damaged", show: "lateNow", active: show === "lateNow" },
    { label: "اتلغت", value: count(rows, "cancelled"), tone: "cancelled", show: "cancelled", active: show === "cancelled" },
  ];

  const numCols: ReportColumn[] = [
    { key: "n", label: "اتكتبت", kind: "num", width: 9 },
    { key: "pc", label: "القطع", kind: "num", width: 9 },
    { key: "open", label: "مفتوحة", kind: "num", width: 9 },
    { key: "delivered", label: "اتسلّمت", kind: "num", width: 9 },
    { key: "deliveredLate", label: "اتسلّمت متأخر", kind: "num", width: 12 },
    { key: "lateNow", label: "متأخرة دلوقتي", kind: "num", width: 12 },
    { key: "cancelled", label: "اتلغت", kind: "num", width: 8 },
    { key: "ok", label: "اتسلّمت في الميعاد", width: 14 },
  ];
  const cellsOf = (list: typeof rows): ReportRow["cells"] => {
    const timed = list.filter((r) => r.delivered && r.c.promisedDeliveryDate);
    const onTime = timed.filter((r) => !r.deliveredLate).length;
    const tone: ReportTone = onTime === timed.length ? "done" : onTime / timed.length >= 0.8 ? "held" : "damaged";
    return {
      n: list.length,
      pc: list.reduce((a, r) => a + r.pieces, 0),
      open: count(list, "open"),
      delivered: count(list, "delivered"),
      deliveredLate: count(list, "deliveredLate"),
      lateNow: count(list, "lateNow"),
      cancelled: count(list, "cancelled"),
      ok: timed.length ? { text: `${Math.round((onTime / timed.length) * 100)}%`, tone } : "—",
    };
  };
  const group = (key: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, typeof rows>();
    for (const r of shown) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return m;
  };

  let sections: ReportDoc["sections"] = [];
  if (view === "branches") {
    const columns: ReportColumn[] = [{ key: "b", label: "الفرع", width: 16 }, ...numCols];
    const byBranch = group((r) => r.c.branchId);
    const tableRows: ReportRow[] = branches
      .filter((b) => byBranch.has(b.id))
      .map((b) => ({
        href: `/reports/performance?${queryOf({ ...params, view: "sales", branch: b.id, from, to }, ["view", "branch", "from", "to", "show"])}`,
        cells: { b: b.nameAr, ...cellsOf(byBranch.get(b.id)!) },
      }));
    const totals: Record<string, string | number> = { b: "الإجمالي" };
    for (const c of numCols) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    if (tableRows.length) sections = [{ title: "بالفرع", subtitle: "دوس على الفرع تشوف السيلز بتوعه", items: [{ type: "table", columns, rows: tableRows, totals }] }];
  } else {
    const columns: ReportColumn[] = [{ key: "u", label: "السيلز", width: 18 }, { key: "b", label: "الفرع", width: 14 }, ...numCols];
    const bySales = group((r) => `${r.c.salesUserId}|${r.c.branchId}`);
    const tableRows: ReportRow[] = [...bySales.entries()]
      .map(([k, list]) => {
        const [userId, branchId] = k.split("|") as [string, string];
        const u = userOf.get(userId);
        const row: ReportRow = { cells: { u: `${u?.nameAr ?? ""}${u?.role === "BRANCH_MANAGER" ? " (مدير الفرع)" : ""}`, b: branchName.get(branchId) ?? "", ...cellsOf(list) } };
        return row;
      })
      .sort((a, b) => (b.cells.n as number) - (a.cells.n as number));
    const totals: Record<string, string | number> = { u: "الإجمالي" };
    for (const c of numCols) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    if (tableRows.length) sections = [{ title: "بالسيلز", subtitle: "اللي كتب عقود أكتر الأول", items: [{ type: "table", columns, rows: tableRows, totals }] }];
  }

  return {
    kind: "performance",
    title: "أداء الفروع والسيلز",
    scope: ownBranch ? (branchName.get(ownBranch) ?? "فرعك") : branch ? (branchName.get(branch) ?? "") : "الشركة كلها",
    generatedAt: new Date(),
    views: ownBranch
      ? [{ value: "sales", label: "بالسيلز" }]
      : [
          { value: "branches", label: "بالفرع" },
          { value: "sales", label: "بالسيلز" },
        ],
    view,
    filters: [
      ...(branchOpts.length > 1
        ? [{ type: "select" as const, name: "branch", label: "الفرع", value: branch, options: [{ value: "", label: "كل الفروع" }, ...branchOpts.map((b) => ({ value: b.id, label: b.nameAr }))] }]
        : []),
      { type: "date", name: "from", label: "العقود اللي اتكتبت من يوم", value: from ?? "" },
      { type: "date", name: "to", label: "لحد يوم", value: to ?? "" },
    ],
    applied: [
      !ownBranch && branch ? `الفرع: ${branchName.get(branch)}` : "",
      `الفترة: ${from ?? "…"} → ${to ?? "…"}${picked ? "" : " (الشهر ده)"}`,
      show ? `المعروض هنا: ${SHOW_AR[show]} بس` : "",
    ].filter(Boolean),
    tiles,
    sections,
    extraSheets: [],
    empty: "مفيش عقود اتكتبت في الفترة دي",
    query: queryOf({ ...params, view, from, to }, ["view", "branch", "from", "to", "show"]),
  };
}
