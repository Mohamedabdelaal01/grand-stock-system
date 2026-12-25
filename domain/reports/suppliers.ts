import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError } from "@/domain/core/errors";
import { getSettings } from "@/domain/core/settings";
import { cairoToday, daysBetween, isoOf } from "@/domain/contracts/dates";
import { outsideWhat } from "@/domain/contracts/outside";
import { formatDay } from "@/lib/format";
import { dayRange, queryOf, sum, type ReportColumn, type ReportDoc, type ReportParams, type ReportRow, type ReportTone } from "./doc";

/**
 * Owner 2026-12-21 (DECISIONS 115): how each upholstery supplier keeps its word. A request counts
 * for a supplier from «اتطلب من المورد» (supplierOrderedAt); it is "sent" at «المورد بعته»
 * (readyAt, or the warehouse receipt for requests from before that button). The customer's day is
 * the contract's promised date (else the request's needed-by day).
 *
 * Owner 2026-12-22 (gap review): upholstery «تصنيع» lines (DECISIONS 119) count for their supplier
 * the same way — ordered at «اتطلب من المورد», sent at «المورد بعته», received at «وصل المخزن» —
 * so a supplier's record is all his work, not the standard models only.
 */

type Show = "open" | "sent" | "late" | "unordered";
const SHOW: Show[] = ["open", "sent", "late", "unordered"];
const NOT_SET = "لسه ما اتحددش";

const STATE: Record<"unordered" | "open" | "sent" | "received", { label: string; tone: ReportTone }> = {
  unordered: { label: "لسه ما اتطلبش", tone: "neutral" },
  open: { label: "عند المورد", tone: "prod" },
  sent: { label: "المورد بعته", tone: "transit" },
  received: { label: "اتستلم في المخزن", tone: "done" },
};

/** The upholstery division, or null when the actor's own division is another one. */
async function uphDivision(actor: Actor) {
  const uph = await prisma.factoryDivision.findUnique({ where: { code: "UPH" } });
  if (!uph) return null;
  if (actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId && actor.factoryDivisionId !== uph.id) return null;
  return uph;
}

/** Whether this actor's factory division may see the supplier report (wood-only managers can't). */
export async function canSeeSuppliers(actor: Actor) {
  return !!(await uphDivision(actor));
}

export async function suppliersReportDoc(actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const uph = await uphDivision(actor);
  if (!uph) throw new ForbiddenError("تقرير الموردين للانتريهات والركنات بس");
  const view = params.view === "list" ? "list" : "suppliers";
  const { from, to, range } = dayRange(params.from, params.to);
  const q = params.q?.trim() ?? "";
  const show = SHOW.includes(params.show as Show) ? (params.show as Show) : "";
  const today = cairoToday();
  const settings = await getSettings(prisma);

  const requests = await prisma.productionRequest.findMany({
    where: { divisionId: uph.id, status: { not: "CANCELLED" } },
    include: {
      variant: { include: { model: true, finish: true } },
      lines: { select: { qty: true } },
      contract: { select: { contractNumber: true, promisedDeliveryDate: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const modelName = (v: (typeof requests)[number]["variant"]) => (v.finish.nameAr === "استاندر" ? v.model.nameAr : `${v.model.nameAr} — ${v.finish.nameAr}`);
  const fromRequests = requests
    // Received before anyone pressed «اتطلب من المورد» (older stock requests): not the supplier's record.
    .filter((r) => r.supplierOrderedAt || r.status === "NEW" || r.status === "IN_PROGRESS")
    .map((r) => {
      const ordered = r.supplierOrderedAt ? cairoToday(r.supplierOrderedAt) : null;
      const sentAt = r.readyAt ?? r.receivedAt;
      const customer = r.contract?.promisedDeliveryDate ?? r.neededBy;
      const state: keyof typeof STATE = !ordered ? "unordered" : r.status === "RECEIVED" ? "received" : r.status === "READY" ? "sent" : "open";
      return {
        id: r.id,
        code: r.code,
        href: `/production/${r.id}`,
        at: r.supplierOrderedAt ?? r.createdAt,
        contractNumber: r.contract?.contractNumber ?? null,
        supplier: r.supplier?.trim() || NOT_SET,
        ordered,
        sent: ordered && sentAt ? cairoToday(sentAt) : null,
        customerDay: customer ? isoOf(customer) : null,
        state,
        qty: r.lines.reduce((a, l) => a + l.qty, 0),
        model: modelName(r.variant),
      };
    });
  // «تصنيع» lines of the division the factory already knows of (a far contract's after its approval).
  const outside = await prisma.contractOutsideItem.findMany({
    where: {
      kind: "MADE",
      divisionId: uph.id,
      status: { not: "CANCELLED" },
      contract: { status: { not: "CANCELLED" }, farRejectedAt: null, OR: [{ reserveFrom: null }, { farApprovedAt: { not: null } }, { farReservedAt: { not: null } }] },
    },
    include: { category: { select: { nameAr: true } }, contract: { select: { contractNumber: true, promisedDeliveryDate: true } } },
    orderBy: { createdAt: "desc" },
  });
  const fromOutside = outside
    // Finished without ever being ordered (closed with the contract): not the supplier's record.
    .filter((o) => o.supplierOrderedAt || o.status === "OPEN")
    .map((o) => {
      const ordered = o.supplierOrderedAt ? cairoToday(o.supplierOrderedAt) : null;
      const state: keyof typeof STATE = !ordered ? "unordered" : o.arrivedAt || o.handedOverAt ? "received" : o.status === "DONE" ? "sent" : "open";
      return {
        id: o.id,
        code: "تصنيع خاص",
        href: "/factory#outside",
        at: o.supplierOrderedAt ?? o.createdAt,
        contractNumber: o.contract.contractNumber as string | null,
        supplier: o.supplier?.trim() || NOT_SET,
        ordered,
        sent: ordered && o.doneAt ? cairoToday(o.doneAt) : null,
        customerDay: o.contract.promisedDeliveryDate ? isoOf(o.contract.promisedDeliveryDate) : null,
        state,
        qty: o.qty,
        model: `${o.category.nameAr} تصنيع (${outsideWhat(o)}) — ${o.note}`,
      };
    });
  const all = [...fromRequests, ...fromOutside]
    .map((x) => ({
      ...x,
      days: x.ordered && x.sent ? daysBetween(x.ordered, x.sent) : null,
      late: !!x.customerDay && (x.sent ? x.sent > x.customerDay : today > x.customerDay),
    }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());

  const supplierOpts = [...new Set([...settings.suppliers.filter((s) => s !== "المصنع"), ...all.map((x) => x.supplier).filter((s) => s !== NOT_SET)])];
  const supplier = params.supplier && supplierOpts.includes(params.supplier) ? params.supplier : "";
  // The period is the day it was ordered from the supplier (the request's day while not ordered yet).
  const inRange = (x: (typeof all)[number]) => {
    if (!range) return true;
    return (!range.gte || x.at >= range.gte) && (!range.lte || x.at <= range.lte);
  };
  const rows = all.filter(
    (x) =>
      inRange(x) &&
      (!supplier || x.supplier === supplier) &&
      (!q || x.code.toLowerCase().includes(q.toLowerCase()) || x.model.includes(q) || (x.contractNumber ?? "").includes(q)),
  );
  const isOpen = (x: (typeof rows)[number]) => x.state === "open";
  const isSent = (x: (typeof rows)[number]) => x.state === "sent" || x.state === "received";
  const shown = rows.filter((x) => !show || (show === "open" ? isOpen(x) : show === "sent" ? isSent(x) : show === "late" ? x.late && x.state !== "unordered" : x.state === "unordered"));

  const tiles: ReportDoc["tiles"] = [
    { label: "كل الطلبات", value: rows.length, tone: "neutral", show: null, active: !show },
    { label: "لسه ما اتطلبش من المورد", value: rows.filter((x) => x.state === "unordered").length, tone: "neutral", show: "unordered", active: show === "unordered" },
    { label: "عند المورد", value: rows.filter(isOpen).length, tone: "prod", show: "open", active: show === "open" },
    { label: "المورد بعته", value: rows.filter(isSent).length, tone: "done", show: "sent", active: show === "sent" },
    { label: "متأخر عن ميعاد العميل", value: rows.filter((x) => x.late && x.state !== "unordered").length, tone: "damaged", show: "late", active: show === "late" },
  ];

  let sections: ReportDoc["sections"] = [];
  if (view === "suppliers") {
    const columns: ReportColumn[] = [
      { key: "s", label: "المورد", width: 18 },
      { key: "n", label: "اتطلب منه", kind: "num", width: 11 },
      { key: "q", label: "القطع", kind: "num", width: 9 },
      { key: "o", label: "عنده دلوقتي", kind: "num", width: 12 },
      { key: "ol", label: "عنده ومتأخر", kind: "num", width: 12 },
      { key: "d", label: "بعت", kind: "num", width: 9 },
      { key: "dl", label: "بعت متأخر", kind: "num", width: 11 },
      { key: "avg", label: "متوسط الأيام لحد ما بعت", width: 14 },
      { key: "ok", label: "في الميعاد", width: 12 },
    ];
    const bySupplier = new Map<string, typeof shown>();
    for (const x of shown) if (x.state !== "unordered") bySupplier.set(x.supplier, [...(bySupplier.get(x.supplier) ?? []), x]);
    const tableRows: ReportRow[] = [...bySupplier.entries()]
      .map(([s, list]) => {
        const sent = list.filter(isSent);
        const timed = sent.filter((x) => x.customerDay);
        const days = sent.map((x) => x.days).filter((d): d is number => d !== null);
        const onTime = timed.filter((x) => !x.late).length;
        const lateOpen = list.filter((x) => isOpen(x) && x.late).length;
        return {
          sortKey: lateOpen,
          row: {
            href: `/reports/suppliers?${queryOf({ ...params, view: "list", supplier: s }, ["view", "supplier", "from", "to", "q", "show"])}`,
            cells: {
              s,
              n: list.length,
              q: list.reduce((a, x) => a + x.qty, 0),
              o: list.filter(isOpen).length,
              ol: lateOpen,
              d: sent.length,
              dl: sent.filter((x) => x.late).length,
              avg: days.length ? `${Math.round((days.reduce((a, d) => a + d, 0) / days.length) * 10) / 10} يوم` : "—",
              ok: timed.length ? { text: `${Math.round((onTime / timed.length) * 100)}%`, tone: onTime === timed.length ? "done" : onTime / timed.length >= 0.8 ? "held" : "damaged" } : "—",
            },
          } satisfies ReportRow,
        };
      })
      .sort((a, b) => b.sortKey - a.sortKey || (b.row.cells.n as number) - (a.row.cells.n as number))
      .map((x) => x.row);
    const totals: Record<string, string | number> = { s: "الإجمالي" };
    for (const c of columns) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    if (tableRows.length)
      sections = [{ title: "بالمورد", subtitle: "اللي عنده طلبات متأخرة الأول. «في الميعاد» = بعت قبل ميعاد العميل أو فيه", items: [{ type: "table", columns, rows: tableRows, totals }] }];
  } else {
    const columns: ReportColumn[] = [
      { key: "code", label: "الكود", kind: "code", width: 12 },
      { key: "s", label: "المورد", width: 14 },
      { key: "m", label: "الموديل", width: 22 },
      { key: "c", label: "العقد", kind: "code", width: 12 },
      { key: "q", label: "القطع", kind: "num", width: 8 },
      { key: "od", label: "اتطلب يوم", kind: "date", width: 12 },
      { key: "sd", label: "بعته يوم", kind: "date", width: 12 },
      { key: "days", label: "أيام", kind: "num", width: 7 },
      { key: "cd", label: "ميعاد العميل", kind: "date", width: 12 },
      { key: "st", label: "الحالة", kind: "badge", width: 22 },
    ];
    const tableRows: ReportRow[] = shown.map((x) => {
      const st = STATE[x.state];
      return {
        href: x.href,
        cells: {
          code: x.code,
          s: x.supplier,
          m: x.model,
          c: x.contractNumber ?? "—",
          q: x.qty,
          od: x.ordered ? formatDay(x.ordered) : "—",
          sd: x.sent ? formatDay(x.sent) : "—",
          days: x.days ?? (x.ordered && x.state === "open" ? daysBetween(x.ordered, today) : null),
          cd: x.customerDay ? formatDay(x.customerDay) : "—",
          st: { text: `${st.label}${x.late && x.state !== "unordered" ? " · متأخر" : ""}`, tone: x.late && x.state !== "unordered" ? "damaged" : st.tone },
        },
      };
    });
    if (tableRows.length)
      sections = [
        {
          title: "طلب طلب",
          subtitle: `${tableRows.length} طلب — «أيام» لحد ما بعت، أو من ساعة ما اتطلب لو لسه عنده`,
          items: [{ type: "table", columns, rows: tableRows, totals: { code: "الإجمالي", q: sum(tableRows, "q") } }],
        },
      ];
  }

  const SHOW_AR: Record<Show, string> = { open: "اللي عند المورد", sent: "اللي المورد بعته", late: "المتأخر عن ميعاد العميل", unordered: "اللي لسه ما اتطلبش" };
  return {
    kind: "suppliers",
    title: "تقرير موردين الانتريهات",
    scope: uph.nameAr,
    generatedAt: new Date(),
    views: [
      { value: "suppliers", label: "بالمورد" },
      { value: "list", label: "طلب طلب" },
    ],
    view,
    filters: [
      { type: "select", name: "supplier", label: "المورد", value: supplier, options: [{ value: "", label: "كل الموردين" }, ...supplierOpts.map((s) => ({ value: s, label: s }))] },
      { type: "date", name: "from", label: "اتطلب من يوم", value: from ?? "" },
      { type: "date", name: "to", label: "لحد يوم", value: to ?? "" },
      { type: "search", name: "q", label: "بحث", value: q, placeholder: "الكود أو الموديل أو رقم العقد" },
    ],
    applied: [
      supplier ? `المورد: ${supplier}` : "",
      from || to ? `الفترة: ${from ?? "…"} → ${to ?? "…"}` : "",
      q ? `بحث: ${q}` : "",
      show ? `المعروض هنا: ${SHOW_AR[show]} بس` : "",
    ].filter(Boolean),
    tiles,
    sections,
    extraSheets: [],
    empty: "مفيش طلبات موردين بالاختيار ده",
    query: queryOf({ ...params, view }, ["view", "supplier", "from", "to", "q", "show"]),
  };
}
