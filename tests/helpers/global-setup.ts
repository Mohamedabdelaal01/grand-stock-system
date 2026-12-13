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
  execSync("npx tsx prisma/seed.ts", { env, stdio: "pipe" });
}
