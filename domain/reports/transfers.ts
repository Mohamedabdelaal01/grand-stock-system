import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { formatDateTime } from "@/lib/format";
import { dayRange, queryOf, sum, type ReportColumn, type ReportDoc, type ReportParams, type ReportRow, type ReportTone } from "./doc";

type TransferBucket = "waiting" | "draft" | "transit" | "received" | "cancelled";
const BUCKETS: { key: TransferBucket; label: string; tone: ReportTone }[] = [
  { key: "waiting", label: "مستني موافقة", tone: "held" },
  { key: "draft", label: "لسه ما اتبعتش", tone: "neutral" },
  { key: "transit", label: "في الطريق", tone: "transit" },
  { key: "received", label: "اتستلم", tone: "done" },
  { key: "cancelled", label: "ملغي أو مرفوض", tone: "cancelled" },
];
const REASON_AR = { DISPLAY: "للعرض في الفرع", DELIVERY: "للتسليم من الفرع", REBALANCE: "توزيع مخزون", RETURN: "مرتجع للمخزن" } as const;
const SHOW = [...BUCKETS.map((b) => b.key as string), "missing"];

export async function transfersReportDoc(_actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const view = params.view === "places" ? "places" : "list";
  const locations = await prisma.location.findMany({ where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } }, orderBy: [{ sort: "asc" }] });
  locations.sort((a, b) => (a.type === b.type ? a.sort - b.sort : a.type === "WAREHOUSE" ? -1 : 1));
  const place = params.loc && locations.some((l) => l.id === params.loc) ? params.loc : "";
  const reason = params.reason && params.reason in REASON_AR ? (params.reason as keyof typeof REASON_AR) : "";
  const { from, to, range } = dayRange(params.from, params.to);
  const q = params.q?.trim() ?? "";
  const show = params.show && SHOW.includes(params.show) ? params.show : "";

  const where: Prisma.TransferWhereInput = {
    AND: [
      place ? { OR: [{ fromLocationId: place }, { toLocationId: place }] } : {},
      reason ? { reason } : {},
      range ? { createdAt: range } : {},
      q ? { OR: [{ code: { contains: q, mode: "insensitive" } }, { items: { some: { unit: { serial: { contains: q, mode: "insensitive" } } } } }] } : {},
    ],
  };
  const transfers = await prisma.transfer.findMany({ where, include: { items: { where: { removed: false }, select: { received: true, missing: true } } }, orderBy: { createdAt: "desc" } });
  const name = new Map((await prisma.location.findMany({ select: { id: true, nameAr: true } })).map((l) => [l.id, l.nameAr]));
  const rows = transfers.map((t) => {
    const bucket: TransferBucket =
      t.status === "DISPATCHED" ? "transit" : t.status === "RECEIVED" ? "received" : t.status === "CANCELLED" ? "cancelled" : t.needsAcceptance && !t.acceptedAt ? "waiting" : "draft";
    return { t, bucket, n: t.items.length, rc: t.items.filter((i) => i.received).length, ms: t.items.filter((i) => i.missing).length };
  });
  const shown = rows.filter((x) => !show || (show === "missing" ? x.ms > 0 : x.bucket === show));
  const bucketOf = new Map(BUCKETS.map((b) => [b.key, b]));

  const tiles: ReportDoc["tiles"] = [
    { label: "كل التحويلات", value: rows.length, tone: "neutral", show: null, active: !show },
    ...BUCKETS.map((b) => ({ label: b.label, value: rows.filter((x) => x.bucket === b.key).length, tone: b.tone, show: b.key, active: show === b.key })),
    { label: "فيها قطع ما وصلتش", value: rows.filter((x) => x.ms > 0).length, tone: "damaged" as const, show: "missing", active: show === "missing" },
  ];

  let sections: ReportDoc["sections"] = [];
  if (view === "list") {
    const columns: ReportColumn[] = [
      { key: "code", label: "الكود", kind: "code", width: 12 },
      { key: "f", label: "من", width: 16 },
      { key: "t", label: "إلى", width: 16 },
      { key: "r", label: "السبب", width: 16 },
      { key: "st", label: "الحالة", kind: "badge", width: 16 },
      { key: "n", label: "القطع", kind: "num", width: 9 },
      { key: "rc", label: "وصل", kind: "num", width: 9 },
      { key: "ms", label: "ما وصلش", kind: "num", width: 10 },
      { key: "da", label: "اتبعت", kind: "date", width: 16 },
      { key: "ra", label: "اتستلم", kind: "date", width: 16 },
    ];
    const tableRows: ReportRow[] = shown.map(({ t, bucket, n, rc, ms }) => {
      const b = bucketOf.get(bucket)!;
      return {
        href: `/transfers/${t.id}`,
        cells: {
          code: t.code,
          f: name.get(t.fromLocationId) ?? "",
          t: name.get(t.toLocationId) ?? "",
          r: REASON_AR[t.reason],
          st: { text: bucket === "cancelled" && t.rejectedAt ? "اترفض" : b.label, tone: b.tone },
          n,
          rc,
          ms,
          da: t.dispatchedAt ? formatDateTime(t.dispatchedAt) : "—",
          ra: t.receivedAt ? formatDateTime(t.receivedAt) : "—",
        },
      };
    });
    if (tableRows.length)
      sections = [
        { title: "التحويلات", subtitle: `${tableRows.length} تحويل`, items: [{ type: "table", columns, rows: tableRows, totals: { code: "الإجمالي", n: sum(tableRows, "n"), rc: sum(tableRows, "rc"), ms: sum(tableRows, "ms") } }] },
      ];
  } else {
    const columns: ReportColumn[] = [
      { key: "l", label: "المكان", width: 18 },
      { key: "out", label: "تحويلات طالعة", kind: "num", width: 14 },
      { key: "outN", label: "قطع طالعة", kind: "num", width: 12 },
      { key: "in", label: "تحويلات داخلة", kind: "num", width: 14 },
      { key: "inN", label: "قطع داخلة", kind: "num", width: 12 },
      { key: "transit", label: "في الطريق ليه", kind: "num", width: 14 },
      { key: "ms", label: "ما وصلش", kind: "num", width: 10 },
    ];
    const live = shown.filter((x) => x.bucket !== "cancelled");
    const tableRows: ReportRow[] = locations
      .map((l) => {
        const out = live.filter((x) => x.t.fromLocationId === l.id);
        const inn = live.filter((x) => x.t.toLocationId === l.id);
        return {
          cells: {
            l: l.nameAr,
            out: out.length,
            outN: out.reduce((a, x) => a + x.n, 0),
            in: inn.length,
            inN: inn.reduce((a, x) => a + x.n, 0),
            transit: inn.filter((x) => x.bucket === "transit").reduce((a, x) => a + x.n, 0),
            ms: inn.reduce((a, x) => a + x.ms, 0),
          },
        } satisfies ReportRow;
      })
      .filter((r) => r.cells.out + r.cells.in > 0);
    if (tableRows.length) sections = [{ title: "بالمكان", subtitle: "من غير الملغي", items: [{ type: "table", columns, rows: tableRows }] }];
  }

  return {
    kind: "transfers",
    title: "تقرير التحويلات",
    scope: "الشركة كلها",
    generatedAt: new Date(),
    views: [
      { value: "list", label: "تحويل تحويل" },
      { value: "places", label: "بالمكان" },
    ],
    view,
    filters: [
      { type: "select", name: "loc", label: "المكان", value: place, options: [{ value: "", label: "كل الأماكن" }, ...locations.map((l) => ({ value: l.id, label: l.nameAr }))] },
      { type: "select", name: "reason", label: "السبب", value: reason, options: [{ value: "", label: "كل الأسباب" }, ...Object.entries(REASON_AR).map(([value, label]) => ({ value, label }))] },
      { type: "date", name: "from", label: "من يوم", value: from ?? "" },
      { type: "date", name: "to", label: "لحد يوم", value: to ?? "" },
      { type: "search", name: "q", label: "بحث", value: q, placeholder: "كود التحويل أو سيريال" },
    ],
    applied: [
      place ? `المكان: ${name.get(place)}` : "",
      reason ? `السبب: ${REASON_AR[reason]}` : "",
      from || to ? `الفترة: ${from ?? "…"} → ${to ?? "…"}` : "",
      q ? `بحث: ${q}` : "",
      show ? `المعروض هنا: ${show === "missing" ? "اللي فيها قطع ما وصلتش" : bucketOf.get(show as TransferBucket)!.label} بس` : "",
    ].filter(Boolean),
    tiles,
    sections,
    extraSheets: [],
    empty: "مفيش تحويلات بالاختيار ده",
    query: queryOf({ ...params, view }, ["view", "loc", "reason", "from", "to", "q", "show"]),
  };
}
