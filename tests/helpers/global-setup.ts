import { execSync } from "node:child_process";
import { Client } from "pg";

/** Recreate the test schema once per run and apply all migrations + the base seed. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://grand:grand@localhost:5432/grand_test";
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await c.end();
  const env = { ...process.env, DATABASE_URL: url, ADMIN_NAME: "أدمن", ADMIN_PHONE: "01099999999", ADMIN_PASSWORD: "Admin@2026" };
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });
  // Far contracts (owner 2026-12-16) are off for the suite: most tests register contracts weeks
  // out and expect stock to be held. tests/integration/far-contracts.test.ts turns it on.
  const c2 = new Client({ connectionString: url });
  await c2.connect();
  await c2.query(`INSERT INTO app_settings (key, value) VALUES ('farContractDays', '0'::jsonb)`);
  await c2.end();
  execSync("npx tsx prisma/seed.ts", { env, stdio: "pipe" });
}
