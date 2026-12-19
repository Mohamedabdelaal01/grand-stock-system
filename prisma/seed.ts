/**
 * Production-safe seed: strictly additive and idempotent. Never resets or deletes data.
 * Creates locations from /config/company.ts, the first ADMIN (from env), categories and piece types.
 */
import "dotenv/config";
import { prisma } from "../lib/db";
import { company } from "../config/company";
import { hashPassword } from "../lib/auth/password";
import { seedDivisions } from "../domain/factory/divisions";

export const CATEGORIES = ["غرف نوم", "غرف سفرة", "انتريهات", "ركنات", "غرف أطفال وشبابي", "مكملات"];
export const PIECE_TYPES = [
  "سرير", "دولاب", "تسريحة", "كومود", "شوفونيرة", "نيش", "بوفيه", "ترابيزة سفرة", "كرسي",
  "كنبة 3", "كنبة 2", "فوتيه", "ركنة", "ترابيزة وسط", "سرير أطفال", "مكتب", "دولاب أطفال", "بوف",
];

async function upsertLocation(code: string, nameAr: string, type: "WAREHOUSE" | "BRANCH" | "FACTORY" | "TRANSIT", sort: number) {
  const existing = await prisma.location.findUnique({ where: { code } });
  if (existing) return existing;
  return prisma.location.create({ data: { code, nameAr, type, sort } });
}

export async function seedBase() {
  let sort = 0;
  for (const w of company.warehouses) await upsertLocation(w.code, w.name, "WAREHOUSE", sort++);
  for (const b of company.branches) await upsertLocation(b.code, b.name, "BRANCH", sort++);
  await upsertLocation(company.factory.code, company.factory.name, "FACTORY", sort++);
  await upsertLocation(company.transit.code, company.transit.name, "TRANSIT", sort++);

  for (const [i, nameAr] of CATEGORIES.entries()) {
    const c = await prisma.category.findUnique({ where: { nameAr } });
    if (!c) await prisma.category.create({ data: { nameAr, sort: i } });
  }
  await seedDivisions(prisma);
  for (const nameAr of PIECE_TYPES) {
    const p = await prisma.pieceType.findUnique({ where: { nameAr } });
    if (!p) await prisma.pieceType.create({ data: { nameAr } });
  }

  const name = process.env.ADMIN_NAME;
  const phone = process.env.ADMIN_PHONE;
  const password = process.env.ADMIN_PASSWORD;
  if (name && phone && password) {
    const exists = await prisma.user.findFirst({ where: { OR: [{ phone }, { username: "admin" }] } });
    if (!exists) {
      await prisma.user.create({
        data: {
          nameAr: name,
          phone,
          username: "admin",
          role: "ADMIN",
          passwordHash: await hashPassword(password),
          mustChangePassword: true,
        },
      });
      console.log("seed: admin user created (username: admin)");
    }
  } else {
    console.warn("seed: ADMIN_NAME / ADMIN_PHONE / ADMIN_PASSWORD not set — admin user not created");
  }
}

async function main() {
  await seedBase();
  console.log("seed: base data ok");
  if (process.env.SEED_DEMO === "true") {
    const { seedDemo } = await import("./seed-demo");
    await seedDemo();
  } else if (process.env.SEED_DEMO === "accounts") {
    const { seedDemoAccounts } = await import("./seed-demo");
    await seedDemoAccounts();
  }
  // Owner 2026-12-19 (DECISIONS 100): only these model codes stay on; the rest are turned off
  // (and their units cancelled when CATALOG_KEEP_VOID_REASON is set).
  if (process.env.CATALOG_KEEP_MODELS) {
    const { keepOnlyModels } = await import("../domain/catalog/keep");
    const { SYSTEM_ACTOR } = await import("../domain/core/actor");
    const r = await keepOnlyModels(SYSTEM_ACTOR, process.env.CATALOG_KEEP_MODELS.split(","), process.env.CATALOG_KEEP_VOID_REASON || undefined);
    console.log("seed: catalog keep-only", JSON.stringify(r));
  }
  // One-time stock load ordered by the owner (DECISIONS 73). Runs once per file marker.
  if (process.env.STOCK_LOAD_FILE) {
    const { readFileSync } = await import("node:fs");
    const { importCatalog } = await import("../domain/catalog/excel");
    const { applyStockLoad } = await import("../domain/stock/load");
    const { SYSTEM_ACTOR } = await import("../domain/core/actor");
    // The website catalog first (adds بوف to every bedroom set); re-importing it adds nothing.
    const cat = await importCatalog(SYSTEM_ACTOR, readFileSync("prisma/data/website-catalog.xlsx"));
    if (!cat.ok) throw new Error(`catalog import failed: ${cat.errors.join(" | ")}`);
    console.log("seed: catalog", JSON.stringify(cat.summary));
    const r = await applyStockLoad(JSON.parse(readFileSync(process.env.STOCK_LOAD_FILE, "utf8")));
    console.log("seed: stock load", JSON.stringify(r));
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  main()
    .then(() => prisma.$disconnect())
    .catch(async (e) => {
      console.error(e);
      await prisma.$disconnect();
      process.exit(1);
    });
}
