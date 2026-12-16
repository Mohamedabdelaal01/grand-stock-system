import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getBackupStatus } from "@/domain/backup/status";
import { can } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function tokenOk(req: Request) {
  const want = process.env.HEALTH_TOKEN;
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? new URL(req.url).searchParams.get("token") ?? "";
  if (!want || !got || want.length !== got.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

/** D8 status as JSON for ADMIN/CEO or an external monitor holding HEALTH_TOKEN. 503 when unhealthy. */
export async function GET(req: Request) {
  const u = await getSessionUser();
  if (!tokenOk(req) && !can(u, "backup.view")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const s = await getBackupStatus();
  return NextResponse.json({ ok: s.problems.length === 0, ...s }, { status: s.problems.length ? 503 : 200 });
}
