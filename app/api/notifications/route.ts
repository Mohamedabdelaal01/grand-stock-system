import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Unread count + latest items for the bell. */
export async function GET() {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const [unread, items] = await Promise.all([
    prisma.notification.count({ where: { userId: u.id, readAt: null } }),
    prisma.notification.findMany({ where: { userId: u.id }, orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  return NextResponse.json({ unread, items });
}
