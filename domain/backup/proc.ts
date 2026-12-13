import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** libpq rejects Prisma-only URL parameters (schema, connection_limit…); strip them. */
export function libpqUrl(url: string): string {
  const u = new URL(url);
  for (const k of ["schema", "connection_limit", "pool_timeout", "pgbouncer", "socket_timeout", "statement_cache_size"]) u.searchParams.delete(k);
  return u.toString();
}

export function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/** Run a command; resolve with stdout, reject with stderr on a non-zero exit. */
export function run(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...opts.env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(new Error(`${cmd}: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim().slice(0, 2000)}`))));
    if (opts.input) p.stdin.end(opts.input);
    else p.stdin.end();
  });
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const c of createReadStream(file)) h.update(c as Buffer);
  return h.digest("hex");
}

export function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * pg_dump / pg_restore matching the server's major version. The Docker image ships several
 * client versions side by side (/usr/lib/postgresql/<major>/bin); a newer client can write
 * settings an older server rejects, so the matching one is preferred. PG_BIN_DIR overrides.
 */
export async function pgTool(tool: "pg_dump" | "pg_restore", serverVersionNum: number | null): Promise<string> {
  const { existsSync } = await import("node:fs");
  if (process.env.PG_BIN_DIR) return `${process.env.PG_BIN_DIR}/${tool}`;
  if (serverVersionNum) {
    const major = Math.floor(serverVersionNum / 10000);
    const p = `/usr/lib/postgresql/${major}/bin/${tool}`;
    if (existsSync(p)) return p;
  }
  return tool;
}

export async function serverVersionNum(databaseUrl: string): Promise<number | null> {
  const { Client } = await import("pg");
  const c = new Client({ connectionString: libpqUrl(databaseUrl) });
  try {
    await c.connect();
    const r = await c.query<{ v: string }>("SELECT current_setting('server_version_num') AS v");
    return Number(r.rows[0]!.v);
  } catch {
    return null;
  } finally {
    await c.end().catch(() => undefined);
  }
}
