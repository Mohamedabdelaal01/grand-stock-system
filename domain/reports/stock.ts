import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import type { Commitment, UnitStatus } from "@/lib/generated/prisma/enums";
import { roleFor } from "@/lib/permissions";
import { completeSets } from "@/domain/contracts/requirements";
import { formatDate } from "@/lib/format";
import {
  piecesText,
  queryOf,
  setsLabel,
  type ReportCard,
  type ReportCardLine,
  type ReportColumn,
  type ReportDoc,
  type ReportGroup,
  type ReportParams,
  type ReportRow,
  type ReportSection,
  type ReportTable,
  type ReportTone,
} from "./doc";

/** Each unit counts in exactly one part, in the same order as the unit badge. */
export type StockBucket = "free" | "held" | "reserved" | "display" | "transit" | "damaged";

export function stockBucket(status: UnitStatus, commitment: Commitment): StockBucket {
  if (status === "DAMAGED") return "damaged";
  if (status === "IN_TRANSIT") return "transit";
  if (commitment === "RESERVED") return "reserved";
  if (commitment === "HELD") return "held";
  if (status === "ON_DISPLAY") return "display";
  return "free";
}

export const BUCKETS: { key: StockBucket; label: string; group: string; tone: ReportTone }[] = [
  { key: "free", label: "متاح", group: "قطع متاحة زيادة", tone: "free" },
  { key: "reserved", label: "محجوز على عقود", group: "محجوز على عقود", tone: "reserved" },
  { key: "held", label: "ممسوك مستني موافقة", group: "ممسوك مستني موافقة", tone: "held" },
  { key: "display", label: "معروض", group: "معروض", tone: "display" },
  { key: "transit", label: "في الطريق", group: "في الطريق", tone: "transit" },
  { key: "damaged", label: "تالف", group: "تالف", tone: "damaged" },
];
const BUCKET_KEYS = BUCKETS.map((b) => b.key) as string[];

const LOC_ORDER = { WAREHOUSE: 0, BRANCH: 1, TRANSIT: 2, FACTORY: 3 } as const;

/** Which places the actor's stock report covers (same rule as before: own branch / warehouse / all). */
async function scopeLocations(actor: Actor) {
  const as = roleFor(actor, "reports.view");
  const where: Prisma.LocationWhereInput =
    as === "BRANCH_MANAGER" ? { id: actor.locationId ?? "-" } : as === "WAREHOUSE_MANAGER" ? { type: { in: ["WAREHOUSE", "TRANSIT"] } } : {};
  const locs = await prisma.location.findMany({ where: { ...where, isActive: true } });
  return locs.sort((a, b) => LOC_ORDER[a.type] - LOC_ORDER[b.type] || a.sort - b.sort);
}

export async function stockReportDoc(actor: Actor, params: ReportParams): Promise<ReportDoc> {
  const view = params.view === "pieces" ? "pieces" : "sets";
  const locations = await scopeLocations(actor);
  const locIds = locations.map((l) => l.id);
  const place = params.loc && locIds.includes(params.loc) ? params.loc : "";
  const categories = await prisma.category.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } });
  const cat = params.cat && categories.some((c) => c.id === params.cat) ? params.cat : "";
  const q = params.q?.trim() ?? "";
  const show = params.show && BUCKET_KEYS.includes(params.show) ? (params.show as StockBucket) : "";

  const variantWhere: Prisma.VariantWhereInput = {
    ...(cat ? { model: { categoryId: cat } } : {}),
    ...(q
      ? {
          OR: [
            { sku: { contains: q, mode: "insensitive" } },
            { model: { nameAr: { contains: q } } },
            { model: { code: { contains: q, mode: "insensitive" } } },
            { finish: { nameAr: { contains: q } } },
          ],
        }
      : {}),
  };
  const units = await prisma.stockUnit.findMany({
    where: {
      status: { notIn: ["DELIVERED", "VOID", "LOST"] },
      locationId: place ? place : { in: locIds },
      pieceSku: { variant: variantWhere },
    },
    select: { id: true, serial: true, status: true, commitment: true, locationId: true, pieceSkuId: true, createdAt: true },
    orderBy: { serial: "asc" },
  });
  const all = units.map((u) => ({ ...u, bucket: stockBucket(u.status, u.commitment) }));
  const shown = show ? all.filter((u) => u.bucket === show) : all;

  const skuIds = [...new Set(all.map((u) => u.pieceSkuId))];
  const skus = await prisma.pieceSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, variantId: true } });
  const variantIds = [...new Set(skus.map((s) => s.variantId))];
  const variants = await prisma.variant.findMany({
    where: { id: { in: variantIds } },
    include: {
      model: { include: { category: true } },
      finish: true,
      pieces: { where: { isActive: true }, include: { pieceType: true }, orderBy: { sku: "asc" } },
    },
  });
  // Pieces that were turned off in the catalog but still have units keep their own row.
  const extraSkus = await prisma.pieceSku.findMany({
    where: { id: { in: skuIds.filter((id) => !variants.some((v) => v.pieces.some((p) => p.id === id))) } },
    include: { pieceType: true },
  });
  variants.sort(
    (a, b) => a.model.category.sort - b.model.category.sort || a.model.nameAr.localeCompare(b.model.nameAr, "ar") || a.finish.nameAr.localeCompare(b.finish.nameAr, "ar"),
  );
  const locName = new Map(locations.map((l) => [l.id, l.nameAr]));
  const serialOf = (u: { serial: string; id: string }) => ({ serial: u.serial, href: `/units/${u.id}` });
  const standardName = (name: string) => name === "استاندر";

  // ----- tiles (from every unit in scope; the "show" choice only narrows what's listed) -----
  const count = (b: StockBucket) => all.filter((u) => u.bucket === b).length;
  let fullSetsTotal = 0;
  const piecesOf = (v: (typeof variants)[number]) => [
    ...v.pieces.map((p) => ({ id: p.id, name: p.pieceType.nameAr, sku: p.sku, qtyPerSet: p.qtyPerSet, inSet: true })),
    ...extraSkus.filter((s) => s.variantId === v.id).map((p) => ({ id: p.id, name: p.pieceType.nameAr, sku: p.sku, qtyPerSet: p.qtyPerSet, inSet: false })),
  ];
  const variantOfSku = new Map(skus.map((s) => [s.id, s.variantId]));
  const byVariant = (pool: typeof all) => {
    const m = new Map<string, typeof all>();
    for (const u of pool) {
      const k = variantOfSku.get(u.pieceSkuId)!;
      const list = m.get(k);
      if (list) list.push(u);
      else m.set(k, [u]);
    }
    return m;
  };
  const allByVariant = byVariant(all);
  const shownByVariant = byVariant(shown);
  const fullSetsAt = (v: (typeof variants)[number], locId: string, pool: typeof all) => {
    const set = piecesOf(v).filter((p) => p.inSet);
    return completeSets(set.map((p) => ({ qtyPerSet: p.qtyPerSet, free: pool.filter((u) => u.pieceSkuId === p.id && u.locationId === locId && u.bucket === "free").length })));
  };
  for (const v of variants) for (const l of locIds) fullSetsTotal += fullSetsAt(v, l, allByVariant.get(v.id) ?? []);

  const tiles: ReportDoc["tiles"] = [
    { label: "كل القطع", value: all.length, tone: "neutral", show: null, active: !show },
    { label: "أطقم كاملة متاحة", value: fullSetsTotal, tone: "free", show: "free", active: false },
    ...BUCKETS.filter((b) => ["free", "reserved", "display"].includes(b.key) || count(b.key) > 0 || show === b.key).map((b) => ({
      label: b.key === "free" ? "قطع متاحة" : b.label,
      value: count(b.key),
      tone: b.tone,
      show: b.key,
      active: show === b.key,
    })),
  ];

  // ----- sections -----
  const sections: ReportSection[] = [];
  const presentVariants = variants.filter((v) => shownByVariant.has(v.id));
  let cardColumns: ReportDoc["cardColumns"];
  if (view === "sets") {
    cardColumns = { headline: "أطقم كاملة", groups: BUCKETS.map((b) => ({ key: b.key, label: b.group, tone: b.tone })) };
    const byCategory = new Map<string, ReportCard[]>();
    for (const v of presentVariants) {
      const pieces = piecesOf(v);
      const lines: ReportCardLine[] = [];
      for (const l of locations) {
        const here = (shownByVariant.get(v.id) ?? []).filter((u) => u.locationId === l.id);
        if (!here.length) continue;
        const sets = fullSetsAt(v, l.id, here);
        const groups: ReportGroup[] = [];
        for (const b of BUCKETS) {
          const inB = here.filter((u) => u.bucket === b.key);
          if (!inB.length) continue;
          // Pieces that make the full sets are told as sets; only the leftovers are listed.
          const used = new Map<string, number>();
          if (b.key === "free") for (const p of pieces) if (p.inSet) used.set(p.id, sets * p.qtyPerSet);
          let displaySets = 0;
          if (b.key === "display") {
            const set = pieces.filter((p) => p.inSet);
            displaySets = completeSets(set.map((p) => ({ qtyPerSet: p.qtyPerSet, free: inB.filter((u) => u.pieceSkuId === p.id).length })));
            for (const p of set) used.set(p.id, displaySets * p.qtyPerSet);
          }
          const left = pieces.map((p) => ({ name: p.name, n: inB.filter((u) => u.pieceSkuId === p.id).length - (used.get(p.id) ?? 0) }));
          const parts = [
            displaySets ? (displaySets === 1 ? "طقم كامل" : `${displaySets} أطقم كاملة`) : "",
            piecesText(left),
          ].filter(Boolean);
          if (!parts.length) continue;
          groups.push({ key: b.key, label: b.group, tone: b.tone, text: parts.join(" + "), serials: inB.map(serialOf) });
        }
        const setSerials = sets ? here.filter((u) => u.bucket === "free").map(serialOf) : [];
        lines.push({ place: l.nameAr, headline: setsLabel(sets), headlineTone: sets > 0 ? "free" : "neutral", headlineSerials: setSerials, groups });
      }
      if (!lines.length) continue;
      const card: ReportCard = {
        type: "card",
        title: standardName(v.finish.nameAr) ? v.model.nameAr : `${v.model.nameAr} — ${v.finish.nameAr}`,
        subtitle: `${v.model.category.nameAr} · الطقم: ${piecesText(pieces.filter((p) => p.inSet).map((p) => ({ name: p.name, n: p.qtyPerSet })))}`,
        image: v.model.imageUrl,
        lines,
      };
      const list = byCategory.get(v.model.category.nameAr) ?? [];
      list.push(card);
      byCategory.set(v.model.category.nameAr, list);
    }
    for (const [title, items] of byCategory) sections.push({ title, subtitle: `${items.length} موديل`, items });
    // Excel columns only for the parts that show up somewhere (no empty "تالف" column).
    const used = new Set(sections.flatMap((s) => s.items.flatMap((c) => (c.type === "card" ? c.lines.flatMap((l) => l.groups.map((g) => g.key)) : []))));
    cardColumns.groups = cardColumns.groups.filter((g) => used.has(g.key));
  } else {
    const usedBuckets = BUCKETS.filter((b) => shown.some((u) => u.bucket === b.key));
    const columns: ReportColumn[] = [
      { key: "piece", label: "القطعة", width: 22 },
      ...usedBuckets.map((b) => ({ key: b.key, label: b.label, kind: "num" as const, width: 14 })),
      { key: "total", label: "الإجمالي", kind: "num", width: 12 },
    ];
    const byCategory = new Map<string, ReportTable[]>();
    for (const v of presentVariants) {
      const rows: ReportRow[] = [];
      for (const p of piecesOf(v)) {
        const mine = (shownByVariant.get(v.id) ?? []).filter((u) => u.pieceSkuId === p.id);
        if (!mine.length) continue;
        const cells: ReportRow["cells"] = { piece: p.name, total: mine.length };
        for (const b of usedBuckets) cells[b.key] = mine.filter((u) => u.bucket === b.key).length;
        const details = locations.flatMap((l) =>
          usedBuckets
            .map((b) => ({ label: `${l.nameAr} · ${b.label}`, serials: mine.filter((u) => u.locationId === l.id && u.bucket === b.key).map(serialOf) }))
            .filter((d) => d.serials.length),
        );
        rows.push({ cells, details });
      }
      const totals: Record<string, number | string> = { piece: "الإجمالي" };
      for (const c of columns) if (c.kind === "num") totals[c.key] = rows.reduce((s, r) => s + Number(r.cells[c.key] ?? 0), 0);
      const list = byCategory.get(v.model.category.nameAr) ?? [];
      list.push({
        type: "table",
        title: standardName(v.finish.nameAr) ? v.model.nameAr : `${v.model.nameAr} — ${v.finish.nameAr}`,
        subtitle: place ? locName.get(place) : locations.length > 1 ? "كل الأماكن" : locations[0]?.nameAr,
        image: v.model.imageUrl,
        columns,
        rows,
        totals,
      });
      byCategory.set(v.model.category.nameAr, list);
    }
    for (const [title, items] of byCategory) {
      const n = items.reduce((s, t) => s + Number(t.totals?.total ?? 0), 0);
      sections.push({ title, subtitle: `${items.length} موديل · ${n} قطعة`, items });
    }
  }

  // ----- serials sheet for the Excel -----
  const skuInfo = new Map<string, { model: string; category: string; finish: string; piece: string; sku: string }>();
  for (const v of variants)
    for (const p of piecesOf(v)) skuInfo.set(p.id, { model: v.model.nameAr, category: v.model.category.nameAr, finish: v.finish.nameAr, piece: p.name, sku: p.sku });
  const label = new Map(BUCKETS.map((b) => [b.key, b]));
  const serialRows = shown
    .map((u) => ({ u, i: skuInfo.get(u.pieceSkuId) }))
    .filter((x) => x.i)
    .map(({ u, i }) => ({
      serial: u.serial,
      category: i!.category,
      model: i!.model,
      finish: i!.finish,
      piece: i!.piece,
      sku: i!.sku,
      place: locName.get(u.locationId) ?? "",
      state: { text: label.get(u.bucket)!.label, tone: label.get(u.bucket)!.tone },
      since: formatDate(u.createdAt),
    }));

  const as = roleFor(actor, "reports.view");
  const applied = [
    place ? `المكان: ${locName.get(place)}` : "",
    cat ? `الفئة: ${categories.find((c) => c.id === cat)?.nameAr}` : "",
    q ? `بحث: ${q}` : "",
    show ? `المعروض هنا: ${label.get(show)!.label} بس` : "",
  ].filter(Boolean);
  return {
    kind: "stock",
    title: "تقرير المخزون",
    scope: as === "BRANCH_MANAGER" ? locations[0]?.nameAr ?? "فرعك" : as === "WAREHOUSE_MANAGER" ? "المخزن" : "الشركة كلها",
    generatedAt: new Date(),
    views: [
      { value: "sets", label: "أطقم" },
      { value: "pieces", label: "قطع منفردة" },
    ],
    view,
    filters: [
      ...(locations.length > 1
        ? [{ type: "select" as const, name: "loc", label: "المكان", value: place, options: [{ value: "", label: "كل الأماكن" }, ...locations.map((l) => ({ value: l.id, label: l.nameAr }))] }]
        : []),
      { type: "select", name: "cat", label: "الفئة", value: cat, options: [{ value: "", label: "كل الفئات" }, ...categories.map((c) => ({ value: c.id, label: c.nameAr }))] },
      { type: "search", name: "q", label: "بحث", value: q, placeholder: "اسم الموديل أو الكود" },
    ],
    applied,
    tiles,
    sections,
    cardColumns,
    extraSheets: [
      {
        name: "السيريالات",
        columns: [
          { key: "serial", label: "السيريال", kind: "code", width: 14 },
          { key: "category", label: "الفئة", width: 16 },
          { key: "model", label: "الموديل", width: 22 },
          { key: "finish", label: "التشطيب", width: 12 },
          { key: "piece", label: "القطعة", width: 14 },
          { key: "sku", label: "الكود", kind: "code", width: 22 },
          { key: "place", label: "المكان", width: 18 },
          { key: "state", label: "الحالة", kind: "badge", width: 20 },
          { key: "since", label: "من تاريخ", kind: "date", width: 12 },
        ],
        rows: serialRows,
      },
    ],
    empty: show || q || cat || place ? "مفيش قطع بالاختيار ده" : "مفيش قطع في المخزون لسه",
    query: queryOf({ ...params, view }, ["view", "loc", "cat", "q", "show"]),
  };
}
