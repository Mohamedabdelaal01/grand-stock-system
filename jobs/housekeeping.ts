/** Every 15 minutes (Railway cron service): pnpm job:housekeeping */
import "dotenv/config";
import { housekeeping } from "@/domain/jobs/housekeeping";
import { prisma } from "@/lib/db";
import { installClock, syncClock } from "@/domain/core/clock";

(installClock() ? syncClock(prisma, 0) : Promise.resolve())
  .then(() => housekeeping())
  .then(async (r) => {
    console.log(JSON.stringify({ ok: true, ...r }));
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(JSON.stringify({ ok: false, error: (e as Error).message }));
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
