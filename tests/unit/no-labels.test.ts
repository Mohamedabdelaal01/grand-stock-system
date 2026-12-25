import { describe, expect, it } from "vitest";
import { computeQuantityVariances } from "@/domain/counts/service";
import { withoutSerials, type ReportDoc } from "@/domain/reports/doc";
import { navFor } from "@/lib/nav";

const day = (n: number) => new Date(Date.UTC(2026, 11, n));

describe("computeQuantityVariances (DECISIONS 105)", () => {
  const expected = [
    { id: "a1", pieceSkuId: "A", commitment: "RESERVED", createdAt: day(1) },
    { id: "a2", pieceSkuId: "A", commitment: "FREE", createdAt: day(2) },
    { id: "a3", pieceSkuId: "A", commitment: "FREE", createdAt: day(3) },
    { id: "b1", pieceSkuId: "B", commitment: "FREE", createdAt: day(1) },
  ];
  it("calls free pieces lost before a piece on a contract", () => {
    const v = computeQuantityVariances(expected, new Map([["A", 1], ["B", 1]]), []);
    expect(v).toEqual([
      { unitId: "a3", pieceSkuId: "A", kind: "MISSING" },
      { unitId: "a2", pieceSkuId: "A", kind: "MISSING" },
    ]);
  });
  it("a piece nobody typed counts as zero", () => {
    expect(computeQuantityVariances(expected, new Map([["A", 3]]), [])).toEqual([{ unitId: "b1", pieceSkuId: "B", kind: "MISSING" }]);
  });
  it("brings lost units back first, the rest are extra", () => {
    const v = computeQuantityVariances(expected, new Map([["A", 3], ["B", 3], ["C", 1]]), [{ id: "lostB", pieceSkuId: "B" }]);
    expect(v).toEqual([
      { unitId: "lostB", pieceSkuId: "B", kind: "UNEXPECTED" },
      { unitId: null, pieceSkuId: "B", kind: "EXTRA" },
      { unitId: null, pieceSkuId: "C", kind: "EXTRA" },
    ]);
  });
  it("matching numbers give no variance", () => {
    expect(computeQuantityVariances(expected, new Map([["A", 3], ["B", 1]]), [])).toEqual([]);
  });
});

describe("withoutSerials", () => {
  const doc: ReportDoc = {
    kind: "stock",
    title: "t",
    scope: "s",
    generatedAt: day(1),
    views: [],
    view: "sets",
    filters: [],
    applied: [],
    tiles: [{ label: "x", value: 3, tone: "free" }],
    sections: [
      {
        items: [
          { type: "card", title: "c", subtitle: "", image: null, lines: [{ place: "p", headline: "h", headlineTone: "free", headlineSerials: [{ serial: "U-1", href: "/u" }], groups: [{ key: "g", label: "l", tone: "held", text: "t", serials: [{ serial: "U-2", href: "/u" }] }] }] },
          { type: "table", columns: [{ key: "serial", label: "السيريال" }, { key: "n", label: "n", kind: "num" }], rows: [{ cells: { serial: "U-3", n: 1 }, details: [{ label: "d", serials: [{ serial: "U-4", href: "/u" }] }] }] },
        ],
      },
    ],
    extraSheets: [{ name: "السيريالات", columns: [{ key: "serial", label: "السيريال" }, { key: "piece", label: "القطعة" }], rows: [{ serial: "U-1", piece: "سرير" }] }],
    empty: "",
    query: "",
  };
  it("keeps the numbers and drops every serial", () => {
    const d = withoutSerials(doc);
    expect(JSON.stringify(d)).not.toContain("U-");
    expect(d.tiles).toEqual(doc.tiles);
    expect(d.extraSheets[0]).toEqual({ name: "القطع", columns: [{ key: "piece", label: "القطعة" }], rows: [{ piece: "سرير" }] });
  });
});

describe("navFor without labels", () => {
  it("hides the label printing page", () => {
    const u = { role: "WAREHOUSE_MANAGER" as const, locationId: null };
    const all = (labels?: boolean) => {
      const n = navFor(u, labels === undefined ? {} : { labels });
      return [...n.daily, ...n.rare.flatMap((g) => g.items)].map((l) => l.href);
    };
    expect(all()).toContain("/labels");
    expect(all(false)).not.toContain("/labels");
  });
});
