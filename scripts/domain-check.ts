/**
 * pnpm domain:check — confirms the production domain reaches this system (Phase A).
 * Prints one Arabic + English line per check, saves the result for the admin page, and
 * exits non-zero on any failure.
 */
import "dotenv/config";
import { checkDomain, saveDomainCheck } from "@/domain/site/check";
import { prisma } from "@/lib/db";

async function main() {
  const r = await checkDomain();
  console.log(`Domain: ${r.domain}`);
  for (const s of r.steps) console.log(`${s.ok ? "✔" : "✘"} ${s.ar} | ${s.en}`);
  await saveDomainCheck(r).catch((e) => console.warn(`(result not saved: ${(e as Error).message})`));
  console.log(r.ok ? "الدومين شغال تمام | Domain check passed" : "فيه مشكلة في الدومين | Domain check failed");
  await prisma.$disconnect();
  process.exit(r.ok ? 0 : 1);
}

main().catch(async (e) => {
  console.error(`domain:check error | خطأ: ${(e as Error).message}`);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
