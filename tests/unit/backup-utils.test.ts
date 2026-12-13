import { describe, expect, it } from "vitest";
import { backupDate, backupKey, selectForDeletion } from "@/domain/backup/retention";
import { libpqUrl, sha256, withDatabase } from "@/domain/backup/proc";
import { safeNext } from "@/lib/auth/next";

describe("backup keys and retention (D4)", () => {
  it("builds dated keys and parses them back", () => {
    const at = new Date("2026-03-05T01:02:03.456Z");
    const k = backupKey(at, "SCHEDULED");
    expect(k).toBe("db/2026/03/05/20260305T010203Z-SCHEDULED.dump.age");
    expect(backupDate(k)?.toISOString()).toBe("2026-03-05T01:02:03.000Z");
    expect(backupDate("files/x.pdf")).toBeNull();
  });

  it("keeps 35 days of dailies, then the first of each month for 24 months", () => {
    const now = new Date("2026-12-13T01:00:00Z");
    const keys: string[] = [];
    for (let d = 0; d < 800; d++) keys.push(backupKey(new Date(now.getTime() - d * 86_400_000), "SCHEDULED"));
    keys.push("db/notes.txt");
    const del = new Set(selectForDeletion(keys, now));
    const kept = keys.filter((k) => !del.has(k) && backupDate(k));
    // every backup of the last 35 days is kept
    for (let d = 0; d <= 35; d++) expect(kept).toContain(backupKey(new Date(now.getTime() - d * 86_400_000), "SCHEDULED"));
    // older ones: at most one per month, and none older than the 24-month horizon
    const older = kept.filter((k) => now.getTime() - backupDate(k)!.getTime() > 35 * 86_400_000);
    const months = older.map((k) => k.slice(3, 10));
    expect(new Set(months).size).toBe(months.length);
    expect(older.every((k) => backupDate(k)! >= new Date("2024-12-01T00:00:00Z"))).toBe(true);
    expect(older.length).toBeGreaterThanOrEqual(22);
    expect(del.has("db/notes.txt")).toBe(false);
  });

  it("never deletes anything when all backups are recent", () => {
    const now = new Date();
    expect(selectForDeletion([backupKey(now, "MANUAL"), backupKey(new Date(now.getTime() - 86_400_000), "SCHEDULED")], now)).toEqual([]);
  });
});

describe("process helpers", () => {
  it("strips Prisma-only parameters for pg_dump", () => {
    const u = libpqUrl("postgresql://a:b@h:5432/db?schema=public&connection_limit=5&sslmode=require");
    expect(u).toContain("sslmode=require");
    expect(u).not.toContain("schema=");
    expect(u).not.toContain("connection_limit");
    expect(withDatabase(u, "other")).toMatch(/h:5432\/other\?sslmode=require$/);
  });
  it("hashes", () => {
    expect(sha256(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("post-login redirect (no open redirect)", () => {
  it.each([
    ["/contracts/1", "/contracts/1"],
    ["/u/abc", "/u/abc"],
    ["//evil.com", null],
    ["/\\evil.com", null],
    ["https://evil.com", null],
    ["/x?u=https://evil.com", null],
    ["/login?next=/x", null],
    ["/api/export/full", null],
    ["", null],
    [undefined, null],
  ])("%s → %s", (input, out) => {
    expect(safeNext(input as string | undefined)).toBe(out);
  });
});
