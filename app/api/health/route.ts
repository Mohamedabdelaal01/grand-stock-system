import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { APP_NAME, buildId } from "@/domain/site/build";

export const dynamic = "force-dynamic";

/**
 * Railway healthcheck: 200 only when the database answers. `app` and `build` let
 * `pnpm domain:check` confirm that the domain reaches this very deployment.
 */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, db: "up", app: APP_NAME, build: buildId(), at: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, db: "down", app: APP_NAME, build: buildId() }, { status: 503 });
  }
}
