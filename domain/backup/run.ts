import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { prisma, withTx } from "@/lib/db";
import type { BackupKind, BackupReason } from "@/lib/generated/prisma/enums";
import { ceoAndAdmins, notifyUsers } from "@/domain/core/notify";
import { cairoDay } from "@/domain/notifications/facts";
import { storage, type StorageDriver } from "@/lib/storage";
import { offsiteFromEnv, type OffsiteStore } from "./offsite";
import { backupKey, selectForDeletion } from "./retention";
import { pgTool, libpqUrl, run, serverVersionNum, sha256, sha256File, withDatabase } from "./proc";

/** Tables whose row counts are compared after a restore (D6). */
export const BUSINESS_TABLES = [
  "locations", "users", "categories", "piece_types", "finishes", "product_models", "variants", "piece_skus",
  "stock_units", "stock_movements", "contracts", "contract_lines", "contract_requirements", "reservations", "allocations",
  "production_requests", "production_request_lines", "production_receipts", "production_receipt_lines", "attachments",
  "transfers", "transfer_items", "count_sessions", "count_entries", "count_variances", "integrity_alerts",
  "audit_logs", "notifications", "app_settings", "freed_stock_offers",
  "production_rejections", "entity_attachments", "customer_returns", "customer_return_items",
  "factory_divisions",
  "partial_delivery_approvals",
  "unit_missing_parts", "contract_deliveries",
  "contract_changes", "maintenance_requests", "maintenance_request_items",
  "contract_outside_items",
] as const;

export type Snapshot = { counts: Record<string, number>; maxMovementId: string; maxAuditId: string };

export interface BackupDeps {
  databaseUrl: string;
  offsite: OffsiteStore;
  primary: StorageDriver;
  agePublicKey: string;
  now?: () => Date;
  webhookUrl?: string;
  heartbeatUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface BackupOptions {
  reason: BackupReason;
  restoreTest?: boolean;
  integrity?: boolean;
  mirrorPdfs?: boolean;
  prune?: boolean;
}

async function startRun(kind: BackupKind, reason: BackupReason) {
  return prisma.backupRun.create({ data: { kind, reason, status: "RUNNING" } });
}

async function finishRun(id: string, data: { status: "OK" | "FAILED"; sizeBytes?: number; objectKey?: string; sha256?: string; details?: object; error?: string }) {
  await prisma.backupRun.update({
    where: { id },
    data: {
      status: data.status,
      finishedAt: new Date(),
      sizeBytes: data.sizeBytes !== undefined ? BigInt(data.sizeBytes) : undefined,
      objectKey: data.objectKey,
      sha256: data.sha256,
      details: data.details as never,
      error: data.error?.slice(0, 4000),
    },
  });
}

async function snapshotCounts(c: Client): Promise<Snapshot> {
  const counts: Record<string, number> = {};
  // The PRE_DEPLOY backup runs before the migration that creates a new table: count only the
  // tables that exist (a table missing on both sides of a restore test compares equal).
  const present = new Set(
    (await c.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ANY($1)`, [[...BUSINESS_TABLES]])).rows.map((r) => r.t),
  );
  for (const t of BUSINESS_TABLES) {
    if (!present.has(t)) continue;
    const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${t}"`);
    counts[t] = Number(r.rows[0]!.n);
  }
  const m = await c.query<{ m: string | null }>(`SELECT max(id)::text AS m FROM stock_movements`);
  const a = await c.query<{ m: string | null }>(`SELECT max(id)::text AS m FROM audit_logs`);
  return { counts, maxMovementId: m.rows[0]!.m ?? "0", maxAuditId: a.rows[0]!.m ?? "0" };
}

/**
 * D4: consistent pg_dump. Counts are read inside the same exported snapshot, so the restore
 * test can demand an exact match.
 */
export async function dumpDatabase(databaseUrl: string, file: string): Promise<Snapshot> {
  const url = libpqUrl(databaseUrl);
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snap = (await c.query<{ s: string }>("SELECT pg_export_snapshot() AS s")).rows[0]!.s;
    const counts = await snapshotCounts(c);
    const ver = Number((await c.query<{ v: string }>("SELECT current_setting('server_version_num') AS v")).rows[0]!.v);
    await run(await pgTool("pg_dump", ver), ["--format=custom", "--no-owner", "--no-acl", `--snapshot=${snap}`, `--file=${file}`, `--dbname=${url}`]);
    await c.query("COMMIT");
    return counts;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

/** pg_restore --list must parse the archive and show the core tables' data. */
export async function verifyArchive(file: string, serverVersion: number | null = null): Promise<number> {
  const list = await run(await pgTool("pg_restore", serverVersion), ["--list", file]);
  for (const t of ["stock_units", "stock_movements", "contracts", "audit_logs"]) {
    if (!new RegExp(`TABLE DATA public ${t} `).test(list)) throw new Error(`backup archive is missing table data for ${t}`);
  }
  return list.split("\n").filter((l) => l && !l.startsWith(";")).length;
}

export async function encryptFile(input: string, output: string, publicKey: string) {
  if (!/^age1[0-9a-z]{58}$/.test(publicKey.trim())) throw new Error("BACKUP_AGE_PUBLIC_KEY is not a valid age public key (age1…)");
  await run("age", ["--encrypt", "--recipient", publicKey.trim(), "--output", output, input]);
}

/** D6: restore the plain dump into a scratch database and compare it with the snapshot. */
export async function restoreTest(databaseUrl: string, file: string, expected: Snapshot, now = new Date()) {
  const url = libpqUrl(databaseUrl);
  const name = `restore_test_${now.toISOString().replace(/\D/g, "").slice(0, 14)}`;
  const admin = new Client({ connectionString: url });
  await admin.connect();
  const target = withDatabase(url, name);
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const ver = Number((await admin.query<{ v: string }>("SELECT current_setting('server_version_num') AS v")).rows[0]!.v);
    await run(await pgTool("pg_restore", ver), ["--no-owner", "--no-acl", "--exit-on-error", `--dbname=${target}`, file]);
    const c = new Client({ connectionString: target });
    await c.connect();
    let got: Snapshot;
    try {
      got = await snapshotCounts(c);
    } finally {
      await c.end();
    }
    const diffs: string[] = [];
    for (const t of BUSINESS_TABLES) if (got.counts[t] !== expected.counts[t]) diffs.push(`${t}: ${expected.counts[t]} → ${got.counts[t]}`);
    if (got.maxMovementId !== expected.maxMovementId) diffs.push(`stock_movements max id ${expected.maxMovementId} → ${got.maxMovementId}`);
    if (got.maxAuditId !== expected.maxAuditId) diffs.push(`audit_logs max id ${expected.maxAuditId} → ${got.maxAuditId}`);
    if (diffs.length) throw new Error(`restore test mismatch: ${diffs.join("; ")}`);
    return { database: name, tables: BUSINESS_TABLES.length, rows: Object.values(got.counts).reduce((a, b) => a + b, 0) };
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => undefined);
    await admin.end();
  }
}

/** D5: copy linked files (request PDFs, rejection and return photos) not yet mirrored to `files/<storage_key>` and verify their checksum. */
export async function mirrorPdfs(primary: StorageDriver, offsite: OffsiteStore) {
  const pending = await prisma.attachment.findMany({ where: { linked: true, offsiteSyncedAt: null }, take: 500, orderBy: { createdAt: "asc" } });
  let copied = 0;
  const failed: string[] = [];
  for (const a of pending) {
    try {
      const buf = await primary.getBuffer(a.storageKey);
      if (sha256(buf) !== a.sha256) throw new Error("checksum mismatch in primary storage");
      const key = `files/${a.storageKey}`;
      await offsite.putBuffer(key, buf, a.mime);
      const size = await offsite.size(key);
      if (size !== buf.length) throw new Error(`off-site size ${size} ≠ ${buf.length}`);
      await prisma.attachment.update({ where: { id: a.id }, data: { offsiteSyncedAt: new Date() } });
      copied++;
    } catch (e) {
      failed.push(`${a.storageKey}: ${(e as Error).message}`);
    }
  }
  return { pending: pending.length, copied, failed };
}

/** D7: every unit's latest movement must match its current state. */
export async function integrityCheck() {
  const rows = await prisma.$queryRaw<
    { id: string; location_id: string; status: string; commitment: string; m_loc: string | null; m_status: string | null; m_commit: string | null }[]
  >`SELECT u.id, u.location_id, u.status::text, u.commitment::text,
           m.to_location_id AS m_loc, m.to_status::text AS m_status, m.to_commitment::text AS m_commit
      FROM stock_units u
      LEFT JOIN LATERAL (
        SELECT to_location_id, to_status, to_commitment FROM stock_movements
         WHERE unit_id = u.id ORDER BY id DESC LIMIT 1
      ) m ON true
     WHERE m.to_location_id IS DISTINCT FROM u.location_id
        OR m.to_status::text IS DISTINCT FROM u.status::text
        OR m.to_commitment::text IS DISTINCT FROM u.commitment::text`;
  const open = await prisma.integrityAlert.findMany({ where: { resolvedAt: null }, select: { unitId: true } });
  const known = new Set(open.map((o) => o.unitId));
  const fresh = rows.filter((r) => !known.has(r.id));
  if (fresh.length) {
    await withTx(async (tx) => {
      await tx.integrityAlert.createMany({
        data: fresh.map((r) => ({
          unitId: r.id,
          expected: { locationId: r.m_loc, status: r.m_status, commitment: r.m_commit },
          actual: { locationId: r.location_id, status: r.status, commitment: r.commitment },
        })),
      });
      await notifyUsers(tx, await ceoAndAdmins(tx), {
        type: "integrity.alert",
        titleAr: `تنبيه سلامة بيانات: ${fresh.length} قطعة حالتها مش مطابقة لسجل الحركات`,
        bodyAr: "راجع صفحة النسخ الاحتياطي",
        link: "/backups",
        event: "system.integrity_alert",
        wa: { params: [`${fresh.length} قطعة حالتها مش مطابقة لسجل الحركات`], path: "backups" },
      });
    });
  }
  return { mismatches: rows.length, newAlerts: fresh.length };
}

async function postJson(fetchImpl: typeof fetch, url: string, body: unknown) {
  try {
    await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  } catch {
    // Alerts are best effort; the failure itself is already recorded and shown in the app.
  }
}

async function alertFailure(deps: BackupDeps, kind: string, error: string) {
  await withTx(async (tx) => {
    await notifyUsers(tx, await ceoAndAdmins(tx), {
      type: "backup.failed",
      titleAr: "النسخ الاحتياطي فشل",
      bodyAr: `${kind}: ${error.slice(0, 200)}`,
      link: "/backups",
      event: "system.backup_failed",
      wa: { params: [cairoDay(new Date())], path: "backups" },
    });
  }).catch(() => undefined);
  if (deps.webhookUrl) await postJson(deps.fetchImpl ?? fetch, deps.webhookUrl, { app: "grand-stock", event: "backup.failed", kind, error, at: new Date().toISOString() });
}

/**
 * The whole nightly job: dump → verify → encrypt → upload → verify → record, then PDFs mirror,
 * retention, restore test (Sundays or on demand) and the integrity check. Throws (non-zero exit)
 * if any step failed.
 */
export async function runBackup(deps: BackupDeps, opts: BackupOptions) {
  const now = deps.now?.() ?? new Date();
  const dir = await mkdtemp(path.join(tmpdir(), "grand-backup-"));
  const failures: string[] = [];
  const summary: Record<string, unknown> = {};
  try {
    // ---- D4 database ----
    const dbRun = await startRun("DB", opts.reason);
    const plain = path.join(dir, "db.dump");
    const enc = path.join(dir, "db.dump.age");
    let snapshot: Snapshot | null = null;
    try {
      snapshot = await dumpDatabase(deps.databaseUrl, plain);
      const entries = await verifyArchive(plain, await serverVersionNum(deps.databaseUrl));
      await encryptFile(plain, enc, deps.agePublicKey);
      const size = (await stat(enc)).size;
      const hash = await sha256File(enc);
      const key = backupKey(now, opts.reason);
      await deps.offsite.putFile(key, enc);
      const remoteSize = await deps.offsite.size(key);
      if (remoteSize !== size) throw new Error(`uploaded size ${remoteSize} ≠ local ${size}`);
      const check = path.join(dir, "check.age");
      await deps.offsite.download(key, check);
      if ((await sha256File(check)) !== hash) throw new Error("uploaded file checksum does not match");
      await rm(check, { force: true });
      await finishRun(dbRun.id, { status: "OK", sizeBytes: size, objectKey: key, sha256: hash, details: { entries, plainBytes: (await stat(plain)).size, counts: snapshot.counts } });
      summary.db = { key, size };
    } catch (e) {
      const msg = (e as Error).message;
      failures.push(`DB: ${msg}`);
      await finishRun(dbRun.id, { status: "FAILED", error: msg });
      await alertFailure(deps, "DB", msg);
    }

    // ---- D6 restore test ----
    if (opts.restoreTest && snapshot) {
      const r = await startRun("RESTORE_TEST", opts.reason);
      try {
        const res = await restoreTest(deps.databaseUrl, plain, snapshot, now);
        await finishRun(r.id, { status: "OK", details: res });
        summary.restoreTest = res;
      } catch (e) {
        const msg = (e as Error).message;
        failures.push(`RESTORE_TEST: ${msg}`);
        await finishRun(r.id, { status: "FAILED", error: msg });
        await alertFailure(deps, "RESTORE_TEST", msg);
      }
    }
    await rm(plain, { force: true });

    // ---- D5 PDFs ----
    if (opts.mirrorPdfs !== false) {
      const r = await startRun("FILES", opts.reason);
      try {
        const res = await mirrorPdfs(deps.primary, deps.offsite);
        if (res.failed.length) throw new Error(`${res.failed.length} PDF(s) failed: ${res.failed.slice(0, 5).join("; ")}`);
        await finishRun(r.id, { status: "OK", details: res });
        summary.files = res;
      } catch (e) {
        const msg = (e as Error).message;
        failures.push(`FILES: ${msg}`);
        await finishRun(r.id, { status: "FAILED", error: msg });
        await alertFailure(deps, "FILES", msg);
      }
    }

    // ---- retention ----
    if (opts.prune !== false && !failures.some((f) => f.startsWith("DB"))) {
      try {
        const keys = await deps.offsite.list("db/");
        const del = selectForDeletion(keys, now);
        for (const k of del) await deps.offsite.delete(k);
        summary.pruned = del.length;
      } catch (e) {
        failures.push(`PRUNE: ${(e as Error).message}`);
      }
    }

    // ---- D7 integrity ----
    if (opts.integrity !== false) {
      const r = await startRun("INTEGRITY", opts.reason);
      try {
        const res = await integrityCheck();
        await finishRun(r.id, { status: "OK", details: res });
        summary.integrity = res;
      } catch (e) {
        const msg = (e as Error).message;
        failures.push(`INTEGRITY: ${msg}`);
        await finishRun(r.id, { status: "FAILED", error: msg });
        await alertFailure(deps, "INTEGRITY", msg);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (failures.length) throw new Error(failures.join(" | "));
  if (deps.heartbeatUrl) {
    try {
      await (deps.fetchImpl ?? fetch)(deps.heartbeatUrl, { signal: AbortSignal.timeout(10_000) });
    } catch {
      // A missed heartbeat is what the external monitor is for.
    }
  }
  return summary;
}

/** Build deps from the environment (used by the job, the manual button and db:deploy). */
export function depsFromEnv(env = process.env): BackupDeps {
  const offsite = offsiteFromEnv(env);
  if (!offsite) throw new Error("Off-site backup is not configured (BACKUP_S3_* variables) | النسخ الخارجي مش متظبط");
  if (!env.BACKUP_AGE_PUBLIC_KEY) throw new Error("BACKUP_AGE_PUBLIC_KEY is missing | مفتاح التشفير العام ناقص");
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is missing");
  return {
    databaseUrl: env.DATABASE_URL,
    offsite,
    primary: storage(),
    agePublicKey: env.BACKUP_AGE_PUBLIC_KEY,
    webhookUrl: env.BACKUP_ALERT_WEBHOOK_URL || undefined,
    heartbeatUrl: env.BACKUP_HEARTBEAT_URL || undefined,
  };
}
