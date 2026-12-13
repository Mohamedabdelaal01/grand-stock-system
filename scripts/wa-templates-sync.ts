/**
 * pnpm wa:templates:sync — creates the WhatsApp templates that Meta does not have yet and reads
 * the status of all of them. Refuses to run until APP_URL is the production domain and the
 * domain check passes (button URLs are locked by Meta after approval). No override flag.
 */
import "dotenv/config";
import { prisma } from "@/lib/db";
import { waConfig } from "@/domain/notifications/whatsapp/config";
import { syncGate, syncTemplates } from "@/domain/notifications/whatsapp/sync";

async function main() {
  const gate = await syncGate();
  if (!gate.ok) {
    console.error("مزامنة القوالب اترفضت | Template sync refused:");
    for (const r of gate.reasons) console.error(`✘ ${r.ar} | ${r.en}`);
    for (const s of gate.check?.steps ?? []) console.error(`${s.ok ? "✔" : "✘"} ${s.ar} | ${s.en}`);
    await prisma.$disconnect();
    process.exit(2);
  }
  const r = await syncTemplates(waConfig());
  console.log(`اتعمل ${r.created.length} قالب جديد | created ${r.created.length}`);
  for (const u of r.updated) console.log(`• ${u.name}: ${u.status}`);
  for (const e of r.errors) console.error(`✘ ${e.name}: ${e.message}`);
  await prisma.$disconnect();
  process.exit(r.errors.length ? 1 : 0);
}

main().catch(async (e) => {
  console.error(`wa:templates:sync error | خطأ: ${(e as Error).message}`);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
