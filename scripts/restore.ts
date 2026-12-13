/**
 * D10 restore tool. Run on a trusted machine that holds the age private key file:
 *
 *   pnpm restore -- --from db/2026/12/13/20261213T010000Z-SCHEDULED.dump.age \
 *                   --target "postgresql://user:pass@host:5432/db" --identity ./key.txt
 *   pnpm restore -- --latest --target "…" --identity ./key.txt [--files] [--force]
 *
 * --files  also copies every PDF from the off-site mirror back to the primary bucket (S3_* vars).
 * --force  allows restoring into a database that already has tables.
 * Off-site bucket: BACKUP_S3_* (or BACKUP_LOCAL_DIR).
 */
import "dotenv/config";
import { mkdtemp, rm, stat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { offsiteFromEnv } from "@/domain/backup/offsite";
import { backupDate } from "@/domain/backup/retention";
import { libpqUrl, pgTool, run, serverVersionNum } from "@/domain/backup/proc";
import { storage } from "@/lib/storage";

function arg(name: string) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const has = (name: string) => process.argv.includes(name);
const say = (ar: string, en: string) => console.log(`• ${ar}\n  ${en}`);

async function main() {
  const target = arg("--target");
  const identity = arg("--identity");
  if (!target || !identity) throw new Error("لازم --target و --identity | --target and --identity are required");
  const offsite = offsiteFromEnv();
  if (!offsite) throw new Error("متغيرات BACKUP_S3_* مش موجودة | BACKUP_S3_* variables are missing");

  let key = arg("--from");
  if (!key && has("--latest")) {
    const keys = (await offsite.list("db/")).filter((k) => backupDate(k));
    keys.sort((a, b) => backupDate(a)!.getTime() - backupDate(b)!.getTime());
    key = keys.at(-1);
  }
  if (!key) throw new Error("حدد النسخة بـ --from أو استخدم --latest | pass --from <key> or --latest");

  const url = libpqUrl(target);
  const c = new Client({ connectionString: url });
  await c.connect();
  const tables = Number((await c.query<{ n: string }>("SELECT count(*)::text AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0]!.n);
  await c.end();
  if (tables > 0 && !has("--force")) {
    throw new Error(`قاعدة البيانات دي فيها ${tables} جدول — مش هكتب فوقها من غير --force | target database is not empty (${tables} tables); refusing without --force`);
  }

  const dir = await mkdtemp(path.join(tmpdir(), "grand-restore-"));
  try {
    const enc = path.join(dir, "db.dump.age");
    const plain = path.join(dir, "db.dump");
    say(`بنزّل النسخة ${key}`, `Downloading ${key}`);
    await offsite.download(key, enc);
    say("بنفك التشفير", "Decrypting");
    await run("age", ["--decrypt", "--identity", identity, "--output", plain, enc]);
    const pgRestore = await pgTool("pg_restore", await serverVersionNum(url));
    await run(pgRestore, ["--list", plain]);
    say("بنرجّع الداتا", "Restoring into the target database");
    await run(pgRestore, ["--no-owner", "--no-acl", "--exit-on-error", ...(has("--force") ? ["--clean", "--if-exists"] : []), `--dbname=${url}`, plain]);
    say(`تم — حجم النسخة ${(await stat(plain)).size} بايت`, "Database restored");

    if (has("--files")) {
      const primary = storage();
      const keys = await offsite.list("files/");
      let n = 0;
      for (const k of keys) {
        const storageKey = k.slice("files/".length);
        if (await primary.exists(storageKey)) continue;
        const f = path.join(dir, "f.bin");
        await offsite.download(k, f);
        await primary.put(storageKey, await readFile(f), "application/pdf");
        n++;
      }
      say(`رجّعنا ${n} ملف PDF`, `Re-uploaded ${n} PDFs to the primary bucket`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
});
