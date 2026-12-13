import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/lib/generated/prisma/client";

/**
 * Prisma 7 client with the pg driver adapter. One instance per process.
 * Every multi-step mutation runs through `withTx` (D2: atomic writes).
 */
function create() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL ناقص | DATABASE_URL is missing");
  }
  const adapter = new PrismaPg({ connectionString, max: Number(process.env.DB_POOL_MAX ?? 10) });
  return new PrismaClient({ adapter });
}

const g = globalThis as unknown as { __prisma?: PrismaClient };

function client(): PrismaClient {
  if (!g.__prisma) g.__prisma = create();
  return g.__prisma;
}

/** Lazily created so modules can be imported (and unit-tested) without a database. */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_t, prop) {
    const c = client() as unknown as Record<string | symbol, unknown>;
    const v = c[prop];
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(c) : v;
  },
});

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

export async function withTx<T>(fn: (tx: Tx) => Promise<T>, opts?: { timeoutMs?: number }): Promise<T> {
  return prisma.$transaction(fn, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    maxWait: 10_000,
    timeout: opts?.timeoutMs ?? 30_000,
  });
}

export { Prisma };
