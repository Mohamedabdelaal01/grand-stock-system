import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { LocalOffsiteStore } from "@/domain/backup/offsite";
import { libpqUrl, sha256, withDatabase } from "@/domain/backup/proc";
import { backupKey } from "@/domain/backup/retention";
import { BUSINESS_TABLES, dumpDatabase, integrityCheck, mirrorPdfs, restoreTest, runBackup, verifyArchive, type BackupDeps } from "@/domain/backup/run";
import { resolveIntegrityAlert } from "@/domain/backup/manual";
import { getBackupStatus } from "@/domain/backup/status";
import { preDeployBackup } from "@/scripts/db-deploy";
import { addUnits, makeUser, makeVariant } from "../helpers/fixtures";

const dbUrl = () => process.env.DATABASE_URL!;
let work: string;
let identity: string;
let publicKey: string;
let offsiteDir: string;

function deps(extra: Partial<BackupDeps> = {}): BackupDeps {
  return { databaseUrl: dbUrl(), offsite: new LocalOffsiteStore(offsiteDir), primary: storage(), agePublicKey: publicKey, ...extra };
}

async function makePdf(linked = true, corruptHash = false) {
  const u = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const body = Buffer.from(`%PDF-1.4\n% test ${crypto.randomUUID()}\n%%EOF\n`);
  const key = `test/${crypto.randomUUID()}.pdf`;
  await storage().put(key, body, "application/pdf");
  return prisma.attachment.create({
    data: { storageKey: key, originalName: "a.pdf", mime: "application/pdf", sizeBytes: body.length, sha256: corruptHash ? "b".repeat(64) : sha256(body), uploadedBy: u.id, linked },
  });
}

beforeAll(async () => {
  work = mkdtempSync(path.join(tmpdir(), "grand-backup-test-"));
  offsiteDir = path.join(work, "offsite");
  identity = path.join(work, "key.txt");
  execFileSync("age-keygen", ["-o", identity], { stdio: "pipe" });
  publicKey = readFileSync(identity, "utf8").match(/public key: (age1[0-9a-z]+)/)![1]!;
  // Attachments made by other test files may have no file behind them; this file mirrors only its own.
  await prisma.$executeRawUnsafe(`UPDATE attachments SET offsite_synced_at = now() WHERE linked AND offsite_synced_at IS NULL`);
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(`UPDATE attachments SET offsite_synced_at = now() WHERE linked AND offsite_synced_at IS NULL`);
});

describe("D4/D5/D6 backup → restore cycle", () => {
  it("dumps, encrypts, uploads, verifies, mirrors PDFs, runs the restore test, and the file restores into an empty database", async () => {
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 3);
    const pdf = await makePdf();
    const now = new Date();

    const summary = await runBackup(deps({ now: () => now }), { reason: "MANUAL", restoreTest: true, integrity: true, mirrorPdfs: true, prune: true });

    const key = backupKey(now, "MANUAL");
    expect((summary.db as { key: string }).key).toBe(key);
    expect(BUSINESS_TABLES).toHaveLength(42);
    expect(summary.restoreTest).toMatchObject({ tables: BUSINESS_TABLES.length });
    expect(summary.files).toMatchObject({ copied: 1, failed: [] });
    const runs = await prisma.backupRun.findMany({ where: { startedAt: { gte: new Date(now.getTime() - 1000) } } });
    expect(runs.map((r) => `${r.kind}:${r.status}`).sort()).toEqual(["DB:OK", "FILES:OK", "INTEGRITY:OK", "RESTORE_TEST:OK"]);
    const dbRun = runs.find((r) => r.kind === "DB")!;
    expect(dbRun.objectKey).toBe(key);
    expect(Number(dbRun.sizeBytes)).toBe(statSync(path.join(offsiteDir, key)).size);

    // PDF mirrored with the same bytes and marked synced
    const synced = await prisma.attachment.findUniqueOrThrow({ where: { id: pdf.id } });
    expect(synced.offsiteSyncedAt).not.toBeNull();
    expect(sha256(readFileSync(path.join(offsiteDir, "files", pdf.storageKey)))).toBe(pdf.sha256);

    // The off-site file is encrypted (not a pg_dump archive) …
    const enc = readFileSync(path.join(offsiteDir, key));
    expect(enc.subarray(0, 5).toString()).not.toBe("PGDMP");
    // … and with the private key it restores into an empty database with the same data.
    const plain = path.join(work, "restored.dump");
    execFileSync("age", ["--decrypt", "--identity", identity, "--output", plain, path.join(offsiteDir, key)]);
    const name = `restore_cycle_${Date.now()}`;
    const admin = new Client({ connectionString: libpqUrl(dbUrl()) });
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      execFileSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", `--dbname=${withDatabase(libpqUrl(dbUrl()), name)}`, plain]);
      const c = new Client({ connectionString: withDatabase(libpqUrl(dbUrl()), name) });
      await c.connect();
      const got = await c.query<{ n: string }>(`SELECT count(*)::text n FROM stock_units WHERE piece_sku_id = $1`, [v.skus["سرير"]!.id]);
      await c.end();
      expect(Number(got.rows[0]!.n)).toBe(3);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    }

    // no stale restore-test database left behind
    const left = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM pg_database WHERE datname LIKE 'restore_test_%'`);
    expect(Number(left[0]!.n)).toBe(0);
  });

  it("retention prunes old daily files and keeps monthly ones", async () => {
    const store = new LocalOffsiteStore(offsiteDir);
    const now = new Date("2026-12-13T01:00:00Z");
    const f = path.join(work, "dummy");
    execFileSync("sh", ["-c", `echo x > ${f}`]);
    const old1 = backupKey(new Date("2026-09-01T01:00:00Z"), "SCHEDULED");
    const old2 = backupKey(new Date("2026-09-02T01:00:00Z"), "SCHEDULED");
    const recent = backupKey(new Date("2026-12-01T01:00:00Z"), "SCHEDULED");
    for (const k of [old1, old2, recent]) await store.putFile(k, f);
    await runBackup(deps({ now: () => now }), { reason: "SCHEDULED", integrity: false, mirrorPdfs: false });
    const keys = await store.list("db/");
    expect(keys).toContain(old1);
    expect(keys).not.toContain(old2);
    expect(keys).toContain(recent);
  });
});

describe("D4 truncated dump detection", () => {
  it("verifyArchive and the restore test both reject a cut-off dump", async () => {
    const file = path.join(work, "full.dump");
    const snap = await dumpDatabase(dbUrl(), file);
    await expect(verifyArchive(file)).resolves.toBeGreaterThan(30);
    // Cut inside the table of contents: `pg_restore --list` reads nothing after it, so a third of a
    // dump that carries a lot of rows (the files that ran before this one) would still list fine.
    truncateSync(file, Math.min(Math.floor(statSync(file).size / 3), 4096));
    await expect(verifyArchive(file)).rejects.toThrow();
    await expect(restoreTest(dbUrl(), file, snap, new Date(Date.now() + 1000))).rejects.toThrow();
  });

  it("the restore test reports a count mismatch", async () => {
    const file = path.join(work, "full2.dump");
    const snap = await dumpDatabase(dbUrl(), file);
    const tampered = { ...snap, counts: { ...snap.counts, stock_units: snap.counts.stock_units! + 1 } };
    await expect(restoreTest(dbUrl(), file, tampered, new Date(Date.now() + 2000))).rejects.toThrow(/stock_units/);
  });
});

describe("PRE_DEPLOY backup before a migration adds a table", () => {
  it("counts only the tables that exist yet, and the restore test still matches", async () => {
    // Production 2026-12-19: the pre-deploy backup ran before the migration that created
    // contract_deliveries and refused to migrate ("relation does not exist").
    await prisma.$executeRawUnsafe(`ALTER TABLE contract_deliveries RENAME TO contract_deliveries_later`);
    try {
      const file = path.join(work, "before-migration.dump");
      const snap = await dumpDatabase(dbUrl(), file);
      expect(snap.counts).not.toHaveProperty("contract_deliveries");
      expect(snap.counts).toHaveProperty("stock_units");
      await expect(restoreTest(dbUrl(), file, snap, new Date(Date.now() + 3000))).resolves.toMatchObject({ tables: BUSINESS_TABLES.length });
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE contract_deliveries_later RENAME TO contract_deliveries`);
    }
  });
});

describe("D5 PDF mirror checksum", () => {
  it("refuses to mirror a PDF whose bytes no longer match its checksum and leaves it pending", async () => {
    const bad = await makePdf(true, true);
    const res = await mirrorPdfs(storage(), new LocalOffsiteStore(offsiteDir));
    expect(res.failed.join()).toMatch(/checksum mismatch/);
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: bad.id } });
    expect(row.offsiteSyncedAt).toBeNull();
    expect((await getBackupStatus()).pendingPdfs).toBeGreaterThanOrEqual(1);
    // keep later runs in this file clean
    await prisma.attachment.update({ where: { id: bad.id }, data: { offsiteSyncedAt: new Date() } });
  });
});

describe("D7 integrity check", () => {
  it("flags a unit changed outside the movement ledger, once, and the admin can close it", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const [id] = await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    await prisma.$executeRawUnsafe(`UPDATE stock_units SET status = 'DAMAGED' WHERE id = $1`, id);

    const first = await integrityCheck();
    expect(first.newAlerts).toBeGreaterThanOrEqual(1);
    const alert = await prisma.integrityAlert.findFirstOrThrow({ where: { unitId: id, resolvedAt: null } });
    expect(alert.expected).toMatchObject({ status: "IN_STOCK" });
    expect(alert.actual).toMatchObject({ status: "DAMAGED" });
    const n = await prisma.notification.count({ where: { type: "integrity.alert" } });
    expect(n).toBeGreaterThan(0);
    expect((await getBackupStatus()).problems.join()).toMatch(/تنبيه سلامة/);

    const second = await integrityCheck();
    expect(await prisma.integrityAlert.count({ where: { unitId: id } })).toBe(1);
    expect(second.mismatches).toBeGreaterThanOrEqual(1);

    const admin = await makeUser("ADMIN");
    await expect(resolveIntegrityAlert(admin, alert.id, "")).rejects.toThrow();
    await resolveIntegrityAlert(admin, alert.id, "اتراجعت يدوي");
    expect((await prisma.integrityAlert.findUniqueOrThrow({ where: { id: alert.id } })).resolvedAt).not.toBeNull();
    const sales = await makeUser("SALES", "FSL");
    await expect(resolveIntegrityAlert(sales, alert.id, "محاولة")).rejects.toThrow();
  });
});

describe("D8 failed backup alerts", () => {
  it("records the failure, notifies CEO and admins, calls the webhook, skips the heartbeat, and raises the banner", async () => {
    const ceo = await makeUser("CEO");
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const before = new Date();
    await expect(
      runBackup(deps({ agePublicKey: "not-a-key", webhookUrl: "https://hooks.example/x", heartbeatUrl: "https://hb.example/x", fetchImpl }), {
        reason: "SCHEDULED",
        integrity: false,
        mirrorPdfs: false,
      }),
    ).rejects.toThrow(/DB:/);

    const failed = await prisma.backupRun.findFirstOrThrow({ where: { kind: "DB", status: "FAILED", startedAt: { gte: before } } });
    expect(failed.error).toMatch(/age public key/);
    const note = await prisma.notification.findFirst({ where: { userId: ceo.id, type: "backup.failed" } });
    expect(note?.link).toBe("/backups");
    const urls = fetchImpl.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls).toEqual(["https://hooks.example/x"]);
    const status = await getBackupStatus();
    expect(status.problems).toContain("آخر تشغيل للنسخ الاحتياطي فشل");
    expect(status.lastFailedAt).not.toBeNull();
  });

  it("a successful run pings the heartbeat and clears the failed-run banner", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    await runBackup(deps({ heartbeatUrl: "https://hb.example/x", fetchImpl }), { reason: "MANUAL", integrity: false, mirrorPdfs: false, prune: false });
    expect(fetchImpl.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual(["https://hb.example/x"]);
    expect((await getBackupStatus()).problems).not.toContain("آخر تشغيل للنسخ الاحتياطي فشل");
  });
});

describe("D3 db:deploy guard", () => {
  const failing = () => Promise.reject(new Error("bucket unreachable"));
  it("refuses to migrate in production when the PRE_DEPLOY backup fails", async () => {
    await expect(preDeployBackup({ prod: true, override: false, configured: true, backup: failing })).rejects.toThrow(/refusing to migrate/);
  });
  it("refuses in production when off-site backup is not configured", async () => {
    const backup = vi.fn(async () => ({}));
    await expect(preDeployBackup({ prod: true, override: false, configured: false, backup })).rejects.toThrow(/not configured/);
    expect(backup).not.toHaveBeenCalled();
  });
  it("continues with a warning when overridden or outside production", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(preDeployBackup({ prod: true, override: true, configured: true, backup: failing })).resolves.toBe("skipped");
    await expect(preDeployBackup({ prod: false, override: false, configured: true, backup: failing })).resolves.toBe("skipped");
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
  it("runs the backup before migrating when it is configured", async () => {
    const backup = vi.fn(async () => ({}));
    await expect(preDeployBackup({ prod: true, override: false, configured: true, backup })).resolves.toBe("ok");
    expect(backup).toHaveBeenCalledOnce();
  });
});
