/**
 * D3: fail on destructive SQL in migrations unless the file carries an explicit
 * `-- destructive-approved: <reason>` line. Runs in CI and in `pnpm db:deploy`.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

const RULES: { name: string; re: RegExp }[] = [
  { name: "DROP TABLE", re: /^DROP\s+TABLE\b/i },
  { name: "DROP COLUMN", re: /^ALTER\s+TABLE\b[\s\S]*\bDROP\s+(COLUMN\s+)?(IF\s+EXISTS\s+)?"?\w+"?\s*(,|$|CASCADE|RESTRICT)/i },
  { name: "TRUNCATE", re: /^TRUNCATE\b/i },
  { name: "DELETE FROM", re: /^DELETE\s+FROM\b/i },
  { name: "ALTER ... TYPE", re: /^ALTER\s+TABLE\b[\s\S]*\bALTER\s+(COLUMN\s+)?"?\w+"?\s+(SET\s+DATA\s+)?TYPE\b/i },
];

const APPROVED = /^--\s*destructive-approved:\s*\S.+$/im;

/** Split SQL into statements, ignoring comments and dollar-quoted function bodies. */
export function statements(sql: string): string[] {
  const noBodies = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "$$BODY$$");
  const noComments = noBodies.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  return noComments
    .split(";")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

export function lintSql(sql: string): { approved: boolean; problems: string[] } {
  const approved = APPROVED.test(sql);
  const problems: string[] = [];
  for (const st of statements(sql)) {
    // An ALTER TABLE that only drops a constraint/default/not-null is not data loss.
    const cleaned = st.replace(/\bDROP\s+(CONSTRAINT|DEFAULT|NOT\s+NULL)\b[^,]*/gi, "");
    for (const r of RULES) if (r.re.test(cleaned)) problems.push(`${r.name}: ${st.slice(0, 120)}`);
  }
  return { approved, problems };
}

export function lintDir(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const errors: string[] = [];
  for (const d of readdirSync(dir).sort()) {
    const f = path.join(dir, d, "migration.sql");
    if (!existsSync(f)) continue;
    const { approved, problems } = lintSql(readFileSync(f, "utf8"));
    if (problems.length && !approved) for (const p of problems) errors.push(`${d}: ${p}`);
  }
  return errors;
}

if (process.argv[1] && /lint-migrations\.ts$/.test(process.argv[1])) {
  const dir = process.argv[2] ?? path.join(process.cwd(), "prisma", "migrations");
  const errors = lintDir(dir);
  if (errors.length) {
    console.error("Destructive migration SQL found (add `-- destructive-approved: <reason>` to allow):");
    for (const e of errors) console.error("  " + e);
    console.error("فيه migration ممكن تمسح داتا — اتوقف النشر.");
    process.exit(1);
  }
  console.log("migrations ok: no destructive SQL");
}
