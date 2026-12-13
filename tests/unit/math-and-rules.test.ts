import { describe, expect, it } from "vitest";
import { completeSets, expandLine, shortOf } from "@/domain/contracts/requirements";
import { parseScan } from "@/domain/contracts/delivery";
import { computeVariances } from "@/domain/counts/service";
import { EG_MOBILE, normalizeDigits, phoneSchema } from "@/domain/core/validation";
import { lintSql } from "@/scripts/lint-migrations";
import { formatNumber } from "@/lib/format";

describe("requirement math", () => {
  it("expands a SET by the bill of pieces and a PIECE as-is", () => {
    const setPieces = [{ pieceSkuId: "bed", qtyPerSet: 1 }, { pieceSkuId: "ns", qtyPerSet: 2 }];
    expect(expandLine({ kind: "SET", qty: 2, setPieces })).toEqual([{ pieceSkuId: "bed", qty: 2 }, { pieceSkuId: "ns", qty: 4 }]);
    expect(expandLine({ kind: "PIECE", qty: 3, pieceSkuId: "ns", setPieces })).toEqual([{ pieceSkuId: "ns", qty: 3 }]);
    expect(expandLine({ kind: "PIECE", qty: 3, pieceSkuId: null, setPieces })).toEqual([]);
  });
  it("short = required − delivered − held − reserved − in production, never negative", () => {
    expect(shortOf({ qtyRequired: 4, qtyDelivered: 1, qtyHeld: 1, qtyReserved: 0, qtyInProduction: 1 })).toBe(1);
    expect(shortOf({ qtyRequired: 2, qtyDelivered: 0, qtyHeld: 2, qtyReserved: 1, qtyInProduction: 0 })).toBe(0);
    expect(shortOf({ qtyRequired: 2, qtyDelivered: 0, qtyHeld: 0, qtyReserved: 0, qtyInProduction: 0 })).toBe(2);
  });
  it("complete sets = MIN over pieces of floor(free / qty_per_set)", () => {
    expect(completeSets([{ qtyPerSet: 1, free: 3 }, { qtyPerSet: 2, free: 5 }])).toBe(2);
    expect(completeSets([{ qtyPerSet: 1, free: 3 }, { qtyPerSet: 8, free: 7 }])).toBe(0);
    expect(completeSets([])).toBe(0);
  });
});

describe("scan parsing", () => {
  it("accepts serials, bare numbers, tokens and QR URLs", () => {
    expect(parseScan("U-000123")).toEqual({ serial: "U-000123" });
    expect(parseScan("u123")).toEqual({ serial: "U-000123" });
    expect(parseScan("١٢٣")).toEqual({ serial: "U-000123" });
    const t = "3f1d9a7e-2b4c-4d5e-8f60-1a2b3c4d5e6f";
    expect(parseScan(t)).toEqual({ token: t });
    expect(parseScan(`https://x.test/u/${t.toUpperCase()}`)).toEqual({ token: t });
  });
});

describe("count variances", () => {
  it("classifies missing, unexpected, wrong location and unknown labels", () => {
    const v = computeVariances(
      [{ id: "a" }, { id: "b" }],
      [
        { unitId: "a", serial: "U-1", unit: { locationId: "L", status: "IN_STOCK" } },
        { unitId: "c", serial: "U-3", unit: { locationId: "OTHER", status: "IN_STOCK" } },
        { unitId: "d", serial: "U-4", unit: { locationId: "L", status: "LOST" } },
        { unitId: null, serial: "XX" },
        { unitId: "a", serial: "U-1", unit: { locationId: "L", status: "IN_STOCK" } },
      ],
      "L",
    );
    expect(v.map((x) => x.kind).sort()).toEqual(["MISSING", "UNEXPECTED", "UNKNOWN_LABEL", "WRONG_LOCATION"]);
    expect(v.find((x) => x.kind === "MISSING")!.unitId).toBe("b");
  });
});

describe("validation", () => {
  it("Egyptian mobiles", () => {
    expect(EG_MOBILE.test("01012345678")).toBe(true);
    expect(EG_MOBILE.test("01512345678")).toBe(true);
    expect(EG_MOBILE.test("01312345678")).toBe(false);
    expect(EG_MOBILE.test("0101234567")).toBe(false);
    expect(phoneSchema.parse("٠١٠ ١٢٣٤ ٥٦٧٨")).toBe("01012345678");
    expect(normalizeDigits("۱۲۳")).toBe("123");
  });
  it("number formatting per DIGITS", () => {
    expect(formatNumber(1234, "latin")).toBe("1,234");
    expect(formatNumber(12, "arabic-indic")).toBe("١٢");
  });
});

describe("migration linter (D3)", () => {
  it("rejects destructive statements", () => {
    expect(lintSql('ALTER TABLE "users" DROP COLUMN "phone";').problems).toHaveLength(1);
    expect(lintSql('DROP TABLE "contracts";').problems).toHaveLength(1);
    expect(lintSql("TRUNCATE stock_units;").problems).toHaveLength(1);
    expect(lintSql("DELETE FROM contracts WHERE true;").problems).toHaveLength(1);
    expect(lintSql('ALTER TABLE "users" ALTER COLUMN "phone" SET DATA TYPE INTEGER;').problems).toHaveLength(1);
  });
  it("allows ALTER TYPE … ADD VALUE (new enum values are additive)", () => {
    expect(lintSql(`ALTER TYPE "MovementType" ADD VALUE 'CUSTOMER_RETURN';`).problems).toHaveLength(0);
    expect(lintSql(`ALTER TYPE "UnitStatus" ADD VALUE IF NOT EXISTS 'X' AFTER 'LOST';`).problems).toHaveLength(0);
  });
  it("still blocks ALTER TABLE … ALTER COLUMN … TYPE", () => {
    expect(lintSql('ALTER TABLE "contracts" ALTER COLUMN "contract_number" TYPE INTEGER USING contract_number::int;').problems).toEqual([
      expect.stringMatching(/^ALTER \.\.\. TYPE/),
    ]);
    expect(lintSql('ALTER TABLE "stock_units" ALTER "version" TYPE BIGINT;').problems).toHaveLength(1);
  });
  it("accepts additive SQL, trigger bodies and approved destructive migrations", () => {
    expect(lintSql('ALTER TABLE "users" ADD COLUMN "x" TEXT;').problems).toHaveLength(0);
    expect(lintSql('ALTER TABLE "users" DROP CONSTRAINT "x_fk";').problems).toHaveLength(0);
    expect(lintSql("CREATE TRIGGER t BEFORE TRUNCATE ON x FOR EACH STATEMENT EXECUTE FUNCTION f();").problems).toHaveLength(0);
    expect(lintSql("CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN DELETE FROM x; END; $$ LANGUAGE plpgsql;").problems).toHaveLength(0);
    const ok = lintSql('-- destructive-approved: column was never used\nALTER TABLE "users" DROP COLUMN "x";');
    expect(ok.problems).toHaveLength(1);
    expect(ok.approved).toBe(true);
  });
});
