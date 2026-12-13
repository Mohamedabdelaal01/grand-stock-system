/**
 * Railway pre-deploy command (`pnpm db:deploy`), D3:
 *   1. lint migrations (refuse destructive SQL unless explicitly approved)
 *   2. if migrations are pending on a non-empty database → PRE_DEPLOY off-site backup first;
 *      in production a failed/unconfigured backup aborts (override: ALLOW_MIGRATE_WITHOUT_BACKUP=true)
 *   3. prisma migrate deploy
 *   4. additive, idempotent seed (never resets data)
 */
import "dotenv/config";
import { readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { lintDir } from "./lint-migrations";
import { libpqUrl, run } from "@/domain/backup/proc";
import { depsFromEnv, runBackup } from "@/domain/backup/run";
import { offsiteConfigured } from "@/domain/backup/status";
import { prisma } from "@/lib/db";

const say = (ar: string, en: string) => console.log(`[db:deploy] ${en} | ${ar}`);

export async function pendingMigrations(databaseUrl: string, dir: string): Promise<{ fresh: boolean; pending: string[] }> {
  const all = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  const c = new Client({ connectionString: libpqUrl(databaseUrl) });
  await c.connect();
  try {
    const t = await c.query<{ ok: boolean }>("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS ok");
    if (!t.rows[0]!.ok) return { fresh: true, pending: all };
    const applied = await c.query<{ migration_name: string }>("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL");
    const done = new Set(applied.rows.map((r) => r.migration_name));
    return { fresh: false, pending: all.filter((m) => !done.has(m)) };
  } finally {
    await c.end();
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing | متغير DATABASE_URL ناقص");
  const dir = path.join(process.cwd(), "prisma", "migrations");
  const prod = process.env.NODE_ENV === "production";
  const override = process.env.ALLOW_MIGRATE_WITHOUT_BACKUP === "true";

  const problems = lintDir(dir);
  if (problems.length) {
    for (const p of problems) console.error("  " + p);
    throw new Error("Destructive migration SQL found | فيه migration ممكن تمسح داتا — النشر اتوقف");
  }
  say("الـ migrations سليمة", "migrations lint ok");

  const { fresh, pending } = await pendingMigrations(url, dir);
  if (pending.length && !fresh) {
    say(`فيه ${pending.length} تحديث لقاعدة البيانات — بناخد نسخة احتياطية الأول`, `${pending.length} pending migration(s); taking PRE_DEPLOY backup`);
    try {
      if (!offsiteConfigured()) throw new Error("off-site backup is not configured");
      await runBackup(depsFromEnv(), { reason: "PRE_DEPLOY", restoreTest: false, integrity: false, mirrorPdfs: false, prune: false });
      say("النسخة الاحتياطية تمت", "PRE_DEPLOY backup ok");
    } catch (e) {
      const msg = (e as Error).message;
      if (prod && !override) {
        throw new Error(`PRE_DEPLOY backup failed, refusing to migrate: ${msg} | النسخة الاحتياطية فشلت فمش هنحدّث قاعدة البيانات (ALLOW_MIGRATE_WITHOUT_BACKUP=true للتجاوز)`);
      }
      console.warn(`[db:deploy] WARNING: continuing without backup (${prod ? "override set" : "not production"}): ${msg}`);
    }
  } else {
    say(fresh ? "قاعدة بيانات جديدة" : "مفيش تحديثات", fresh ? "fresh database" : "no pending migrations");
  }

  await run("npx", ["prisma", "migrate", "deploy"]);
  say("قاعدة البيانات اتحدثت", "migrate deploy ok");
  await run("npx", ["tsx", "prisma/seed.ts"]);
  say("البيانات الأساسية تمام", "seed ok");
}

if (process.argv[1] && /db-deploy\.ts$/.test(process.argv[1])) {
  main()
    .then(() => prisma.$disconnect())
    .catch(async (e) => {
      console.error(`[db:deploy] ${(e as Error).message}`);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(1);
    });
}
