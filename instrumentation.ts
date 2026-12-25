/** Fail fast at boot with a clear Arabic + English message if env vars are missing. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { env } = await import("@/lib/env");
    env();
    // Owner 2026-12-21: the demo's «آلة الزمن» (TIME_MACHINE=on, never on the production domain).
    const { installClock, syncClock } = await import("@/domain/core/clock");
    if (installClock()) {
      const { prisma } = await import("@/lib/db");
      await syncClock(prisma);
    }
  }
}
