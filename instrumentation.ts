/** Fail fast at boot with a clear Arabic + English message if env vars are missing. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { env } = await import("@/lib/env");
    env();
  }
}
