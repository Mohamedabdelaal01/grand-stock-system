/**
 * Nightly backup job (Railway cron service, 01:00 UTC = 03:00 Cairo):
 *   pnpm job:backup [--reason SCHEDULED|PRE_DEPLOY|MANUAL] [--restore-test] [--no-integrity]
 * Exits non-zero if any step failed (D4–D8).
 */
import "dotenv/config";
import { toZonedTime } from "date-fns-tz";
import { runBackup, depsFromEnv } from "@/domain/backup/run";
import { prisma } from "@/lib/db";
import { settings } from "@/config/company";

function arg(name: string) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const reason = (arg("--reason") ?? "SCHEDULED").toUpperCase();
  if (!["SCHEDULED", "PRE_DEPLOY", "MANUAL"].includes(reason)) throw new Error(`unknown --reason ${reason}`);
  const sunday = toZonedTime(new Date(), settings.timezone).getDay() === 0;
  const restoreTest = process.argv.includes("--restore-test") || process.env.BACKUP_RESTORE_TEST === "always" || (reason === "SCHEDULED" && sunday);
  const summary = await runBackup(depsFromEnv(), {
    reason: reason as "SCHEDULED" | "PRE_DEPLOY" | "MANUAL",
    restoreTest,
    integrity: !process.argv.includes("--no-integrity") && reason === "SCHEDULED",
    mirrorPdfs: reason !== "PRE_DEPLOY",
    prune: reason === "SCHEDULED",
  });
  console.log(JSON.stringify({ ok: true, reason, restoreTest, summary }));
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(JSON.stringify({ ok: false, error: (e as Error).message }));
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
