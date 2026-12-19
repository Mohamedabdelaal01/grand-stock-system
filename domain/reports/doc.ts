import { fromZonedTime } from "date-fns-tz";
import { TZ } from "@/lib/format";

/**
 * Owner 2026-12-18 (DECISIONS 96): every report is one `ReportDoc`. The page and the downloaded
 * Excel are both drawn from it, so the file looks and reads exactly like the screen (same tiles,
 * same cards, same tables, same colours, same order). Builders live next to this file.
 */

export type ReportTone = "neutral" | "free" | "held" | "reserved" | "transit" | "display" | "damaged" | "prod" | "done" | "cancelled";

export type ReportParams = Record<string, string | undefined>;

export interface ReportSerial {
  serial: string;
  href: string;
}

export interface ReportOption {
  value: string;
  label: string;
}

export type ReportFilter =
  | { type: "select"; name: string; label: string; value: string; options: ReportOption[] }
  | { type: "search"; name: string; label: string; value: string; placeholder: string }
  | { type: "date"; name: string; label: string; value: string };

export interface ReportTile {
  label: string;
  value: number;
  tone: ReportTone;
  /** Clicking the tile shows only that part (`show=<value>`); the "all" tile clears it. */
  show?: string | null;
  active?: boolean;
}

/** A coloured group on a card line ("محجوز على عقود: دولاب 1"). */
export interface ReportGroup {
  key: string;
  label: string;
  tone: ReportTone;
  text: string;
  serials: ReportSerial[];
}

export interface ReportCardLine {
  place: string;
  headline: string;
  headlineTone: ReportTone;
  /** Serials of the free pieces (the full sets and what's left over). */
  headlineSerials: ReportSerial[];
  groups: ReportGroup[];
}

export interface ReportCard {
  type: "card";
  title: string;
  subtitle: string;
  image: string | null;
  lines: ReportCardLine[];
}

export interface ReportColumn {
  key: string;
  label: string;
  /** num: centred, summed in the totals row. code: LTR mono. badge: coloured pill. */
  kind?: "text" | "num" | "code" | "badge" | "date";
  width?: number;
}

export type ReportCell = string | number | null | { text: string; tone: ReportTone };

export interface ReportRow {
  cells: Record<string, ReportCell>;
  href?: string;
  /** Serials behind the numbers (shown when the row is opened; own sheet in Excel). */
  details?: { label: string; serials: ReportSerial[] }[];
}

export interface ReportTable {
  type: "table";
  /** Optional card header above the table (one model in the pieces view). */
  title?: string;
  subtitle?: string;
  image?: string | null;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: Record<string, ReportCell>;
}

export interface ReportSection {
  title?: string;
  subtitle?: string;
  items: (ReportCard | ReportTable)[];
}

/** For Excel: the coloured columns a card line spreads over (cards only). */
export interface ReportCardColumns {
  headline: string;
  groups: { key: string; label: string; tone: ReportTone }[];
}

/** Plain list sheet added to the Excel after the main one (every serial behind the report). */
export interface ReportSheet {
  name: string;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
}

export interface ReportDoc {
  kind: string;
  title: string;
  scope: string;
  generatedAt: Date;
  views: ReportOption[];
  view: string;
  filters: ReportFilter[];
  /** Human words for the filters in force ("المكان: المخزن الرئيسي"), printed under the title. */
  applied: string[];
  tiles: ReportTile[];
  sections: ReportSection[];
  cardColumns?: ReportCardColumns;
  extraSheets: ReportSheet[];
  empty: string;
  /** Query string for the same view and filters (Excel link, PDF). */
  query: string;
}

/** Arabic count words: 1 طقم / 2 طقمين / 3–10 أطقم / 11+ طقم. */
export function setsLabel(n: number) {
  if (n === 0) return "مفيش طقم كامل متاح";
  if (n === 1) return "طقم كامل متاح";
  if (n === 2) return "طقمين كاملين متاحين";
  if (n <= 10) return `${n} أطقم كاملة متاحة`;
  return `${n} طقم كامل متاح`;
}

export function queryOf(params: ReportParams, keep: readonly string[]) {
  const u = new URLSearchParams();
  for (const k of keep) {
    const v = params[k];
    if (v) u.set(k, v);
  }
  return u.toString();
}

/** "سرير 1، تسريحة 2" — pieces in their catalog order. */
export function piecesText(counts: { name: string; n: number }[]) {
  return counts
    .filter((c) => c.n > 0)
    .map((c) => `${c.name} ${c.n}`)
    .join("، ");
}

/** Date filters arrive as yyyy-mm-dd (Cairo day); bounds cover the whole day in Cairo. */
export function dayRange(from?: string, to?: string) {
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const f = ok(from);
  const t = ok(to);
  const range: { gte?: Date; lte?: Date } = {};
  if (f) range.gte = fromZonedTime(`${f}T00:00:00`, TZ);
  if (t) range.lte = fromZonedTime(`${t}T23:59:59.999`, TZ);
  return { from: f, to: t, range: f || t ? range : undefined };
}

/** Sum of a number column, for the totals row. */
export function sum(rows: ReportRow[], key: string) {
  return rows.reduce((s, r) => s + (typeof r.cells[key] === "number" ? (r.cells[key] as number) : 0), 0);
}

/**
 * DECISIONS 105: while the pieces carry no labels, a report shows no serials. The numbers stay;
 * the serial chips behind them go, and the Excel's serials sheet becomes a plain pieces sheet.
 */
export function withoutSerials(doc: ReportDoc): ReportDoc {
  const notSerial = (c: ReportColumn) => c.key !== "serial";
  return {
    ...doc,
    sections: doc.sections.map((s) => ({
      ...s,
      items: s.items.map((it) =>
        it.type === "card"
          ? { ...it, lines: it.lines.map((l) => ({ ...l, headlineSerials: [], groups: l.groups.map((g) => ({ ...g, serials: [] })) })) }
          : {
              ...it,
              columns: it.columns.filter(notSerial),
              rows: it.rows.map(({ details: _d, cells, ...r }) => ({ ...r, cells: Object.fromEntries(Object.entries(cells).filter(([k]) => k !== "serial")) })),
            },
      ),
    })),
    extraSheets: doc.extraSheets.map((sh) => ({
      ...sh,
      name: sh.name === "السيريالات" ? "القطع" : sh.name,
      columns: sh.columns.filter(notSerial),
      rows: sh.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "serial"))),
    })),
  };
}
