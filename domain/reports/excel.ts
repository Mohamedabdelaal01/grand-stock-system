import { readFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { appUrl } from "@/domain/site/urls";
import { formatDateTime } from "@/lib/format";
import type { ReportCard, ReportCell, ReportColumn, ReportDoc, ReportTable, ReportTone } from "./doc";

/** The same colours as the screen (app/globals.css, components/domain/status-badge.tsx). */
const C = {
  ink: "FF1C1917",
  ink2: "FF57534E",
  ink3: "FF78716C",
  cream: "FFFAF7F2",
  band: "FFEDE9E2",
  sand: "FFE8E2D9",
  white: "FFFFFFFF",
  brand: "FFF5851F",
  brandTint: "FFFEF1E4",
};
export const TONE_XL: Record<ReportTone, { fill: string; font: string; border?: string }> = {
  neutral: { fill: C.band, font: C.ink },
  free: { fill: "FFE3EFE8", font: "FF2F6B4A" },
  held: { fill: "FFFEF9C3", font: "FF854D0E" },
  reserved: { fill: C.ink, font: C.cream },
  transit: { fill: "FFDBEAFE", font: "FF1E40AF" },
  display: { fill: "FFCCFBF1", font: "FF0F766E" },
  damaged: { fill: "FFFDE7E4", font: "FFB42318" },
  prod: { fill: "FFE2E8F0", font: "FF475569" },
  done: { fill: C.white, font: C.ink2, border: C.ink2 },
  cancelled: { fill: C.white, font: "FFB42318", border: "FFB42318" },
};

const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const thin = (argb = C.sand): Partial<ExcelJS.Borders> => ({
  top: { style: "thin", color: { argb } },
  bottom: { style: "thin", color: { argb } },
  left: { style: "thin", color: { argb } },
  right: { style: "thin", color: { argb } },
});
const FONT = "Tajawal";

let logoCache: Buffer | null | undefined;
async function logo() {
  if (logoCache !== undefined) return logoCache;
  try {
    logoCache = await readFile(path.join(process.cwd(), "public", "brand", "grand-logo.png"));
  } catch {
    logoCache = null;
  }
  return logoCache;
}

function cellText(v: ReportCell): string | number {
  if (v == null) return "";
  if (typeof v === "object") return v.text;
  return v;
}

function styleTone(cell: ExcelJS.Cell, tone: ReportTone, bold = true) {
  const t = TONE_XL[tone];
  cell.fill = fill(t.fill);
  cell.font = { name: FONT, bold, color: { argb: t.font } };
  cell.border = thin(t.border ?? C.white);
}

function widthOf(doc: ReportDoc): number {
  let w = 0;
  for (const s of doc.sections)
    for (const it of s.items) w = Math.max(w, it.type === "table" ? it.columns.length : 2 + (doc.cardColumns?.groups.length ?? 4));
  return Math.max(w || 6, 4);
}

/** Title block: logo, report name, scope + time, view + filters. */
async function header(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, doc: ReportDoc, width: number, subtitle?: string) {
  const titleSpan = Math.max(1, width - 2);
  ws.mergeCells(1, 1, 1, titleSpan);
  const t = ws.getCell(1, 1);
  t.value = subtitle ? `${doc.title} — ${subtitle}` : doc.title;
  t.font = { name: FONT, size: 18, bold: true, color: { argb: C.ink } };
  t.alignment = { vertical: "middle", horizontal: "right", readingOrder: "rtl" };
  ws.getRow(1).height = 34;
  ws.mergeCells(2, 1, 2, titleSpan);
  const s = ws.getCell(2, 1);
  s.value = `${doc.scope} · اتعمل ${formatDateTime(doc.generatedAt)}`;
  s.font = { name: FONT, size: 11, color: { argb: C.ink2 } };
  s.alignment = { horizontal: "right", readingOrder: "rtl" };
  ws.mergeCells(3, 1, 3, titleSpan);
  const f = ws.getCell(3, 1);
  const view = doc.views.find((v) => v.value === doc.view)?.label;
  f.value = [view ? `العرض: ${view}` : "", ...doc.applied].filter(Boolean).join("  ·  ");
  f.font = { name: FONT, size: 11, color: { argb: C.ink3 } };
  f.alignment = { horizontal: "right", readingOrder: "rtl" };
  // Orange rule under the title, like the active tab on screen.
  for (let c = 1; c <= width; c++) ws.getCell(3, c).border = { bottom: { style: "medium", color: { argb: C.brand } } };
  const img = await logo();
  if (img) {
    const id = wb.addImage({ buffer: img as unknown as ExcelJS.Buffer, extension: "png" });
    ws.addImage(id, { tl: { col: width - 2 + 0.1, row: 0.15 }, ext: { width: 150, height: 46 } });
  }
  return 5;
}

function tiles(ws: ExcelJS.Worksheet, doc: ReportDoc, row: number, width: number) {
  const list = doc.tiles;
  // Even rows: 6 tiles on 5 columns go 3 + 3, not 5 + 1.
  const perRow = Math.ceil(list.length / Math.ceil(list.length / width));
  for (let i = 0; i < list.length; i += perRow) {
    const chunk = list.slice(i, i + perRow);
    chunk.forEach((tile, j) => {
      const v = ws.getCell(row, j + 1);
      v.value = tile.value;
      styleTone(v, tile.tone);
      v.font = { ...v.font, size: 16 };
      v.alignment = { horizontal: "center", vertical: "middle" };
      const l = ws.getCell(row + 1, j + 1);
      l.value = tile.label;
      styleTone(l, tile.tone, false);
      l.font = { ...l.font, size: 10 };
      l.alignment = { horizontal: "center", vertical: "middle", wrapText: true, readingOrder: "rtl" };
      if (tile.active) {
        v.border = { ...thin(C.brand), bottom: undefined };
        l.border = { ...thin(C.brand), top: undefined };
      }
    });
    ws.getRow(row).height = 28;
    ws.getRow(row + 1).height = 30;
    row += 2;
  }
  return row + 1;
}

function sectionTitle(ws: ExcelJS.Worksheet, row: number, width: number, title?: string, subtitle?: string) {
  if (!title) return row;
  ws.mergeCells(row, 1, row, width);
  const c = ws.getCell(row, 1);
  c.value = subtitle ? `${title}  —  ${subtitle}` : title;
  c.font = { name: FONT, size: 13, bold: true, color: { argb: C.ink } };
  c.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
  c.border = { bottom: { style: "thin", color: { argb: C.ink } } };
  ws.getRow(row).height = 24;
  return row + 1;
}

function tableHead(ws: ExcelJS.Worksheet, row: number, labels: string[]) {
  labels.forEach((label, i) => {
    const c = ws.getCell(row, i + 1);
    c.value = label;
    c.fill = fill(C.band);
    c.font = { name: FONT, bold: true, color: { argb: C.ink } };
    c.border = thin();
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true, readingOrder: "rtl" };
  });
  ws.getRow(row).height = 26;
}

function cardHeader(ws: ExcelJS.Worksheet, row: number, width: number, title: string, subtitle?: string) {
  ws.mergeCells(row, 1, row, width);
  const h = ws.getCell(row, 1);
  h.value = {
    richText: [
      { text: title, font: { name: FONT, bold: true, size: 13, color: { argb: C.ink } } },
      ...(subtitle ? [{ text: `    ${subtitle}`, font: { name: FONT, size: 10, color: { argb: C.ink3 } } }] : []),
    ],
  };
  h.fill = fill(C.cream);
  h.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
  h.border = { top: { style: "thin", color: { argb: C.sand } }, right: { style: "thick", color: { argb: C.brand } } };
  ws.getRow(row).height = 24;
  return row + 1;
}

function writeTable(ws: ExcelJS.Worksheet, row: number, t: ReportTable) {
  if (t.title) row = cardHeader(ws, row, t.columns.length, t.title, t.subtitle);
  tableHead(ws, row, t.columns.map((c) => c.label));
  row++;
  for (const r of t.rows) {
    writeCells(ws, row, t.columns, r.cells, r.href);
    row++;
  }
  if (t.totals) {
    t.columns.forEach((col, i) => {
      const c = ws.getCell(row, i + 1);
      c.value = cellText(t.totals![col.key] ?? null);
      c.fill = fill(C.band);
      c.font = { name: FONT, bold: true };
      c.border = thin();
      c.alignment = { horizontal: col.kind === "num" ? "center" : "right", readingOrder: "rtl" };
    });
    row++;
  }
  return row + 1;
}

function writeCells(ws: ExcelJS.Worksheet, row: number, columns: ReportColumn[], cells: Record<string, ReportCell>, href?: string) {
  columns.forEach((col, i) => {
    const c = ws.getCell(row, i + 1);
    const v = cells[col.key] ?? null;
    c.border = thin();
    c.font = { name: FONT, color: { argb: C.ink } };
    c.alignment = { horizontal: col.kind === "num" || col.kind === "date" || col.kind === "code" ? "center" : "right", vertical: "middle", readingOrder: "rtl" };
    if (v && typeof v === "object") {
      c.value = v.text;
      styleTone(c, v.tone);
      c.alignment = { horizontal: "center", vertical: "middle", readingOrder: "rtl" };
      return;
    }
    if (col.kind === "num" && v === 0) {
      c.value = 0;
      c.font = { name: FONT, color: { argb: C.ink3 } };
      return;
    }
    if (i === 0 && href && v != null && v !== "") {
      c.value = { text: String(v), hyperlink: appUrl(href) };
      c.font = { name: FONT, color: { argb: C.ink }, underline: true };
      return;
    }
    c.value = v ?? "";
  });
}

function writeCards(ws: ExcelJS.Worksheet, row: number, cards: ReportCard[], doc: ReportDoc, width: number) {
  const groups = doc.cardColumns?.groups ?? [];
  tableHead(ws, row, ["المكان", doc.cardColumns?.headline ?? "", ...groups.map((g) => g.label)]);
  row++;
  for (const card of cards) {
    row = cardHeader(ws, row, width, card.title, card.subtitle);
    for (const line of card.lines) {
      const p = ws.getCell(row, 1);
      p.value = line.place;
      p.font = { name: FONT, bold: true };
      p.border = thin();
      p.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
      const hl = ws.getCell(row, 2);
      hl.value = line.headline;
      styleTone(hl, line.headlineTone);
      hl.alignment = { horizontal: "center", vertical: "middle", wrapText: true, readingOrder: "rtl" };
      groups.forEach((g, i) => {
        const c = ws.getCell(row, 3 + i);
        const found = line.groups.find((x) => x.key === g.key);
        c.border = thin();
        c.alignment = { horizontal: "center", vertical: "middle", wrapText: true, readingOrder: "rtl" };
        if (found) {
          c.value = found.text;
          styleTone(c, found.tone, false);
          c.alignment = { horizontal: "center", vertical: "middle", wrapText: true, readingOrder: "rtl" };
        }
      });
      ws.getRow(row).height = 30;
      row++;
    }
  }
  return row + 1;
}

function setWidths(ws: ExcelJS.Worksheet, doc: ReportDoc, width: number) {
  const widths = Array.from({ length: width }, () => 12);
  for (const s of doc.sections)
    for (const it of s.items) {
      if (it.type === "table") it.columns.forEach((c, i) => (widths[i] = Math.max(widths[i]!, c.width ?? 14)));
      else {
        widths[0] = Math.max(widths[0]!, 18);
        widths[1] = Math.max(widths[1]!, 20);
        for (let i = 2; i < width; i++) widths[i] = Math.max(widths[i]!, 22);
      }
    }
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
}

function pageSetup(ws: ExcelJS.Worksheet) {
  ws.views = [{ rightToLeft: true, showGridLines: false }];
  ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
  ws.headerFooter = { oddFooter: "&Cصفحة &P من &N" };
}

/** Draws the report exactly as the page shows it, then any list sheets (serials). */
export async function reportWorkbook(doc: ReportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Grand Stock";
  wb.created = doc.generatedAt;
  const width = widthOf(doc);
  const ws = wb.addWorksheet(doc.title.replace(/^تقرير /, "").slice(0, 31));
  pageSetup(ws);
  setWidths(ws, doc, width);
  let row = await header(wb, ws, doc, width);
  row = tiles(ws, doc, row, width);
  if (!doc.sections.length) {
    ws.mergeCells(row, 1, row, width);
    const c = ws.getCell(row, 1);
    c.value = doc.empty;
    c.font = { name: FONT, bold: true, color: { argb: C.ink2 } };
    c.alignment = { horizontal: "center" };
  }
  for (const s of doc.sections) {
    row = sectionTitle(ws, row, width, s.title, s.subtitle);
    const cards = s.items.filter((i): i is ReportCard => i.type === "card");
    if (cards.length) row = writeCards(ws, row, cards, doc, width);
    for (const t of s.items) if (t.type === "table") row = writeTable(ws, row, t);
  }
  for (const extra of doc.extraSheets) {
    const xs = wb.addWorksheet(extra.name.slice(0, 31));
    pageSetup(xs);
    const w = extra.columns.length;
    extra.columns.forEach((c, i) => (xs.getColumn(i + 1).width = c.width ?? 14));
    let r = await header(wb, xs, doc, w, extra.name);
    xs.views = [{ rightToLeft: true, showGridLines: false, state: "frozen", ySplit: r }];
    tableHead(xs, r, extra.columns.map((c) => c.label));
    r++;
    for (const cells of extra.rows) writeCells(xs, r++, extra.columns, cells);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
