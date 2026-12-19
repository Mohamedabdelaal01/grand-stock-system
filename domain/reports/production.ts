import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import type { ProductionStatus } from "@/lib/generated/prisma/enums";
import { roleFor, scopeProduction } from "@/lib/permissions";
import { cairoToday, isoOf } from "@/domain/contracts/dates";
import { formatDate, formatDay } from "@/lib/format";
import { dayRange, queryOf, sum, type ReportColumn, type ReportDoc, type ReportParams, type ReportRow, type ReportTone } from "./doc";

const STATUSES: { key: ProductionStatus; label: string; tone: ReportTone }[] = [
  { key: "NEW", label: "جديد", tone: "neutral" },
  { key: "IN_PROGRESS", label: "تحت التصنيع", tone: "prod" },
  { key: "READY", label: "جاهز للاستلام", tone: "free" },
  { key: "RECEIVED", label: "اتستلم", tone: "done" },
  { key: "CANCELLED", label: "ملغي", tone: "cancelled" },
];
const PURPOSE_AR = { CONTRACT: "لعقد", DISPLAY: "للعرض", STOCK: "للمخزون" } as const;
const SHOW = [...STATUSES.map((s) => s.key as string), "late"];

export async function productionReportDoc(actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const view = params.view === "models" ? "models" : "list";
  const scope = scopeProduction(actor);
  const divisions = await prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } });
  const boundDivision = actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId ? actor.factoryDivisionId : null;
  const divisionOpts = boundDivision ? divisions.filter((d) => d.id === boundDivision) : divisions;
  const division = params.division && divisionOpts.some((d) => d.id === params.division) ? params.division : "";
  const purpose = params.purpose && params.purpose in PURPOSE_AR ? (params.purpose as keyof typeof PURPOSE_AR) : "";
  const { from, to, range } = dayRange(params.from, params.to);
  const q = params.q?.trim() ?? "";
  const show = params.show && SHOW.includes(params.show) ? params.show : "";
  const today = cairoToday();

  const requests = await prisma.productionRequest.findMany({
    where: {
      AND: [
        scope,
        division ? { divisionId: division } : {},
        purpose ? { purpose } : {},
        range ? { createdAt: range } : {},
        q
          ? {
              OR: [
                { code: { contains: q, mode: "insensitive" } },
                { variant: { model: { nameAr: { contains: q } } } },
                { variant: { sku: { contains: q, mode: "insensitive" } } },
                { contract: { contractNumber: { contains: q } } },
              ],
            }
          : {},
      ] satisfies Prisma.ProductionRequestWhereInput[],
    },
    include: {
      division: true,
      variant: { include: { model: { include: { category: true } }, finish: true } },
      lines: { select: { qty: true, qtyReceived: true } },
      contract: { select: { contractNumber: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const branchName = new Map((await prisma.location.findMany({ select: { id: true, nameAr: true } })).map((l) => [l.id, l.nameAr]));
  const rows = requests.map((r) => ({
    r,
    late: (r.status === "NEW" || r.status === "IN_PROGRESS") && !!r.expectedReadyDate && isoOf(r.expectedReadyDate) < today,
    qty: r.lines.reduce((a, l) => a + l.qty, 0),
    received: r.lines.reduce((a, l) => a + l.qtyReceived, 0),
  }));
  const shown = rows.filter((x) => !show || (show === "late" ? x.late : x.r.status === show));
  const statusOf = new Map(STATUSES.map((s) => [s.key, s]));
  const modelName = (v: (typeof requests)[number]["variant"]) => (v.finish.nameAr === "استاندر" ? v.model.nameAr : `${v.model.nameAr} — ${v.finish.nameAr}`);

  const tiles: ReportDoc["tiles"] = [
    { label: "كل الطلبات", value: rows.length, tone: "neutral", show: null, active: !show },
    ...STATUSES.map((s) => ({ label: s.label, value: rows.filter((x) => x.r.status === s.key).length, tone: s.tone, show: s.key, active: show === s.key })),
    { label: "عدّى ميعاده", value: rows.filter((x) => x.late).length, tone: "damaged" as const, show: "late", active: show === "late" },
  ];

  let sections: ReportDoc["sections"] = [];
  if (view === "list") {
    const columns: ReportColumn[] = [
      { key: "code", label: "الكود", kind: "code", width: 12 },
      { key: "dv", label: "قسم المصنع", width: 14 },
      { key: "m", label: "الموديل", width: 24 },
      { key: "p", label: "الغرض", width: 16 },
      { key: "b", label: "الفرع", width: 14 },
      { key: "st", label: "الحالة", kind: "badge", width: 18 },
      { key: "q", label: "القطع", kind: "num", width: 9 },
      { key: "rc", label: "اتستلم", kind: "num", width: 9 },
      { key: "sp", label: "المورد", width: 14 },
      { key: "er", label: "متوقع يجهز", kind: "date", width: 13 },
      { key: "at", label: "اتعمل", kind: "date", width: 12 },
    ];
    const tableRows: ReportRow[] = shown.map(({ r, late, qty, received }) => {
      const s = statusOf.get(r.status)!;
      return {
        href: `/production/${r.id}`,
        cells: {
          code: r.code,
          dv: r.division.nameAr,
          m: modelName(r.variant),
          p: r.purpose === "CONTRACT" ? `عقد ${r.contract?.contractNumber ?? ""}` : PURPOSE_AR[r.purpose],
          b: branchName.get(r.branchId) ?? "",
          st: { text: `${s.label}${late ? " · عدّى ميعاده" : ""}${r.priority === "URGENT" ? " · عاجل" : ""}`, tone: late ? "damaged" : s.tone },
          q: qty,
          rc: received,
          sp: r.supplier ?? "—",
          er: r.expectedReadyDate ? formatDay(r.expectedReadyDate) : "—",
          at: formatDate(r.createdAt),
        },
      };
    });
    if (tableRows.length)
      sections = [{ title: "طلبات التصنيع", subtitle: `${tableRows.length} طلب`, items: [{ type: "table", columns, rows: tableRows, totals: { code: "الإجمالي", q: sum(tableRows, "q"), rc: sum(tableRows, "rc") } }] }];
  } else {
    const columns: ReportColumn[] = [
      { key: "m", label: "الموديل", width: 26 },
      { key: "c", label: "الفئة", width: 14 },
      ...STATUSES.map((s) => ({ key: s.key, label: s.label, kind: "num" as const, width: 13 })),
      { key: "q", label: "القطع", kind: "num", width: 9 },
    ];
    const byVariant = new Map<string, typeof shown>();
    for (const x of shown) byVariant.set(x.r.variantId, [...(byVariant.get(x.r.variantId) ?? []), x]);
    const tableRows: ReportRow[] = [...byVariant.values()]
      .sort((a, b) => a[0]!.r.variant.model.category.sort - b[0]!.r.variant.model.category.sort || modelName(a[0]!.r.variant).localeCompare(modelName(b[0]!.r.variant), "ar"))
      .map((list) => {
        const v = list[0]!.r.variant;
        const cells: ReportRow["cells"] = { m: modelName(v), c: v.model.category.nameAr, q: list.reduce((a, x) => a + x.qty, 0) };
        for (const s of STATUSES) cells[s.key] = list.filter((x) => x.r.status === s.key).length;
        return { cells };
      });
    const totals: Record<string, string | number> = { m: "الإجمالي" };
    for (const c of columns) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    if (tableRows.length) sections = [{ title: "بالموديل", subtitle: "عدد الطلبات في كل حالة", items: [{ type: "table", columns, rows: tableRows, totals }] }];
  }

  const as = roleFor(actor, "reports.view");
  return {
    kind: "production",
    title: "تقرير طلبات التصنيع",
    scope:
      as === "BRANCH_MANAGER" ? branchName.get(actor.locationId ?? "") ?? "فرعك" : boundDivision ? divisions.find((d) => d.id === boundDivision)?.nameAr ?? "قسمك" : as === "FACTORY_MANAGER" ? "المصنع" : "الشركة كلها",
    generatedAt: new Date(),
    views: [
      { value: "list", label: "طلب طلب" },
      { value: "models", label: "بالموديل" },
    ],
    view,
    filters: [
      ...(divisionOpts.length > 1
        ? [{ type: "select" as const, name: "division", label: "قسم المصنع", value: division, options: [{ value: "", label: "كل الأقسام" }, ...divisionOpts.map((d) => ({ value: d.id, label: d.nameAr }))] }]
        : []),
      {
        type: "select",
        name: "purpose",
        label: "الغرض",
        value: purpose,
        options: [{ value: "", label: "كل الأغراض" }, ...Object.entries(PURPOSE_AR).map(([value, label]) => ({ value, label }))],
      },
      { type: "date", name: "from", label: "من يوم", value: from ?? "" },
      { type: "date", name: "to", label: "لحد يوم", value: to ?? "" },
      { type: "search", name: "q", label: "بحث", value: q, placeholder: "الكود أو الموديل أو رقم العقد" },
    ],
    applied: [
      division ? `القسم: ${divisions.find((d) => d.id === division)?.nameAr}` : "",
      purpose ? `الغرض: ${PURPOSE_AR[purpose]}` : "",
      from || to ? `الفترة: ${from ?? "…"} → ${to ?? "…"}` : "",
      q ? `بحث: ${q}` : "",
      show ? `المعروض هنا: ${show === "late" ? "اللي عدّى ميعاده" : statusOf.get(show as ProductionStatus)!.label} بس` : "",
    ].filter(Boolean),
    tiles,
    sections,
    extraSheets: [],
    empty: "مفيش طلبات تصنيع بالاختيار ده",
    query: queryOf({ ...params, view }, ["view", "division", "purpose", "from", "to", "q", "show"]),
  };
}
