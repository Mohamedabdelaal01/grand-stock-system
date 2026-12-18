import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import type { CountStatus } from "@/lib/generated/prisma/enums";
import { formatDate } from "@/lib/format";
import { dayRange, queryOf, sum, type ReportColumn, type ReportDoc, type ReportParams, type ReportRow, type ReportTone } from "./doc";

const STATUSES: { key: CountStatus; label: string; tone: ReportTone }[] = [
  { key: "OPEN", label: "شغالة", tone: "transit" },
  { key: "SUBMITTED", label: "مستنية اعتماد", tone: "held" },
  { key: "APPROVED", label: "اتعتمدت", tone: "done" },
  { key: "CANCELLED", label: "ملغية", tone: "cancelled" },
];
const SHOW = [...STATUSES.map((s) => s.key as string), "variance"];

export async function countsReportDoc(_actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const view = params.view === "places" ? "places" : "list";
  const locations = await prisma.location.findMany({ where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } } });
  locations.sort((a, b) => (a.type === b.type ? a.sort - b.sort : a.type === "WAREHOUSE" ? -1 : 1));
  const place = params.loc && locations.some((l) => l.id === params.loc) ? params.loc : "";
  const { from, to, range } = dayRange(params.from, params.to);
  const show = params.show && SHOW.includes(params.show) ? params.show : "";

  const where: Prisma.CountSessionWhereInput = { AND: [place ? { locationId: place } : {}, range ? { createdAt: range } : {}] };
  const sessions = await prisma.countSession.findMany({
    where,
    include: { _count: { select: { entries: { where: { voided: false } } } }, variances: { select: { kind: true, resolution: true } } },
    orderBy: { createdAt: "desc" },
  });
  const name = new Map((await prisma.location.findMany({ select: { id: true, nameAr: true } })).map((l) => [l.id, l.nameAr]));
  const rows = sessions.map((s) => {
    const k = (kind: string) => s.variances.filter((v) => v.kind === kind).length;
    return {
      s,
      e: s._count.entries,
      mi: k("MISSING"),
      ex: k("UNEXPECTED"),
      wl: k("WRONG_LOCATION"),
      uk: k("UNKNOWN_LABEL"),
      v: s.variances.length,
      a: s.variances.filter((v) => v.resolution === "ADJUST").length,
    };
  });
  const shown = rows.filter((x) => !show || (show === "variance" ? x.v > 0 : x.s.status === show));
  const statusOf = new Map(STATUSES.map((s) => [s.key, s]));

  const tiles: ReportDoc["tiles"] = [
    { label: "كل الجلسات", value: rows.length, tone: "neutral", show: null, active: !show },
    ...STATUSES.map((s) => ({ label: s.label, value: rows.filter((x) => x.s.status === s.key).length, tone: s.tone, show: s.key, active: show === s.key })),
    { label: "فيها فروق", value: rows.filter((x) => x.v > 0).length, tone: "damaged" as const, show: "variance", active: show === "variance" },
  ];

  const diffCols: ReportColumn[] = [
    { key: "mi", label: "ناقص", kind: "num", width: 9 },
    { key: "ex", label: "زيادة", kind: "num", width: 9 },
    { key: "wl", label: "مكان غلط", kind: "num", width: 11 },
    { key: "uk", label: "كود مش متسجل", kind: "num", width: 14 },
    { key: "a", label: "اتعدّل", kind: "num", width: 9 },
  ];
  let sections: ReportDoc["sections"] = [];
  if (view === "list") {
    const columns: ReportColumn[] = [
      { key: "code", label: "الكود", kind: "code", width: 12 },
      { key: "l", label: "المكان", width: 18 },
      { key: "sc", label: "النطاق", width: 12 },
      { key: "st", label: "الحالة", kind: "badge", width: 16 },
      { key: "e", label: "المسحات", kind: "num", width: 10 },
      ...diffCols,
      { key: "at", label: "اتعملت", kind: "date", width: 12 },
    ];
    const tableRows: ReportRow[] = shown.map((x) => {
      const st = statusOf.get(x.s.status)!;
      return {
        href: `/counts/${x.s.id}`,
        cells: { code: x.s.code, l: name.get(x.s.locationId) ?? "", sc: x.s.scope === "FULL" ? "كامل" : "فئة", st: { text: st.label, tone: st.tone }, e: x.e, mi: x.mi, ex: x.ex, wl: x.wl, uk: x.uk, a: x.a, at: formatDate(x.s.createdAt) },
      };
    });
    const totals: Record<string, string | number> = { code: "الإجمالي" };
    for (const c of columns) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    if (tableRows.length) sections = [{ title: "جلسات الجرد", subtitle: `${tableRows.length} جلسة`, items: [{ type: "table", columns, rows: tableRows, totals }] }];
  } else {
    const columns: ReportColumn[] = [
      { key: "l", label: "المكان", width: 18 },
      { key: "n", label: "الجلسات", kind: "num", width: 10 },
      { key: "last", label: "آخر جرد معتمد", kind: "date", width: 15 },
      ...diffCols,
    ];
    const tableRows: ReportRow[] = locations
      .map((l) => {
        const mine = shown.filter((x) => x.s.locationId === l.id);
        const last = mine.filter((x) => x.s.status === "APPROVED" && x.s.approvedAt).sort((a, b) => b.s.approvedAt!.getTime() - a.s.approvedAt!.getTime())[0];
        return {
          cells: {
            l: l.nameAr,
            n: mine.length,
            last: last ? formatDate(last.s.approvedAt) : "—",
            mi: mine.reduce((a, x) => a + x.mi, 0),
            ex: mine.reduce((a, x) => a + x.ex, 0),
            wl: mine.reduce((a, x) => a + x.wl, 0),
            uk: mine.reduce((a, x) => a + x.uk, 0),
            a: mine.reduce((a, x) => a + x.a, 0),
          },
        };
      })
      .filter((r) => r.cells.n > 0);
    const totals: Record<string, string | number> = { l: "الإجمالي" };
    for (const c of columns) if (c.kind === "num") totals[c.key] = sum(tableRows, c.key);
    if (tableRows.length) sections = [{ title: "بالمكان", items: [{ type: "table", columns, rows: tableRows, totals }] }];
  }

  return {
    kind: "counts",
    title: "تقرير الجرد",
    scope: "الشركة كلها",
    generatedAt: new Date(),
    views: [
      { value: "list", label: "جلسة جلسة" },
      { value: "places", label: "بالمكان" },
    ],
    view,
    filters: [
      { type: "select", name: "loc", label: "المكان", value: place, options: [{ value: "", label: "كل الأماكن" }, ...locations.map((l) => ({ value: l.id, label: l.nameAr }))] },
      { type: "date", name: "from", label: "من يوم", value: from ?? "" },
      { type: "date", name: "to", label: "لحد يوم", value: to ?? "" },
    ],
    applied: [
      place ? `المكان: ${name.get(place)}` : "",
      from || to ? `الفترة: ${from ?? "…"} → ${to ?? "…"}` : "",
      show ? `المعروض هنا: ${show === "variance" ? "اللي فيها فروق" : statusOf.get(show as CountStatus)!.label} بس` : "",
    ].filter(Boolean),
    tiles,
    sections,
    extraSheets: [],
    empty: "مفيش جلسات جرد بالاختيار ده",
    query: queryOf({ ...params, view }, ["view", "loc", "from", "to", "show"]),
  };
}
