import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { SESSION_COOKIE, SESSION_DAYS, newToken, sessionCookieOptions, tokenHash } from "./tokens";
import { SWITCH_COOKIE, mayActAs, switchScope, type SwitchScope } from "./switch";

const DAY = 86_400_000;

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function createSession(userId: string) {
  const token = newToken();
  const h = await headers();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * DAY);
  await prisma.session.create({
    data: { userId, tokenHash: tokenHash(token), expiresAt, ip: await clientIp(), ua: h.get("user-agent")?.slice(0, 300) ?? null },
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: tokenHash(token) } });
  jar.delete(SESSION_COOKIE);
  jar.delete(SWITCH_COOKIE);
}

export interface SessionUser {
  id: string;
  nameAr: string;
  role: Actor["role"];
  locationId: string | null;
  locationName: string | null;
  factoryDivisionId: string | null;
  factoryDivisionName: string | null;
  mustChangePassword: boolean;
  username: string;
  phone: string;
  /** The logged-in person may act as other users (lib/auth/switch.ts): whom. */
  switchScope: SwitchScope | null;
  canSwitch: boolean;
  /** Set while acting as someone else — the real person's own name and id. */
  actingFor: string | null;
  realId: string | null;
  /** Admin "الصلاحيات": tasks given on top of the role, and tasks turned off. */
  grants: string[];
  denies: string[];
}

/** Validate the session cookie (once per request). Sliding expiry: extended at most daily. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const s = await prisma.session.findUnique({
    where: { tokenHash: tokenHash(token) },
    include: { user: { include: { location: true, factoryDivision: true } } },
  });
  if (!s || s.expiresAt.getTime() < Date.now() || !s.user.isActive) return null;
  if (s.expiresAt.getTime() - Date.now() < (SESSION_DAYS - 1) * DAY) {
    await prisma.session.update({ where: { id: s.id }, data: { expiresAt: new Date(Date.now() + SESSION_DAYS * DAY) } });
  }
  const real = s.user;
  const scope = switchScope(real);
  const asId = scope ? jar.get(SWITCH_COOKIE)?.value : undefined;
  const target =
    asId && asId !== real.id && /^[0-9a-f-]{36}$/i.test(asId)
      ? await prisma.user.findFirst({ where: { id: asId, isActive: true }, include: { location: true, factoryDivision: true } })
      : null;
  const as = target && mayActAs(scope, target) ? target : null;
  const u = as ?? real;
  return {
    switchScope: scope,
    canSwitch: !!scope,
    actingFor: as ? real.nameAr : null,
    realId: as ? real.id : null,
    id: u.id,
    nameAr: u.nameAr,
    role: u.role,
    locationId: u.locationId,
    locationName: u.location?.nameAr ?? null,
    factoryDivisionId: u.factoryDivisionId,
    factoryDivisionName: u.factoryDivision?.nameAr ?? null,
    mustChangePassword: real.mustChangePassword,
    username: u.username,
    phone: u.phone,
    grants: u.permGrants,
    denies: u.permDenies,
  };
});

export async function getActor(): Promise<Actor | null> {
  const u = await getSessionUser();
  if (!u) return null;
  return actorOf(u);
}

async function actorOf(u: SessionUser): Promise<Actor> {
  return { id: u.id, role: u.role, locationId: u.locationId, nameAr: u.nameAr, factoryDivisionId: u.factoryDivisionId, grants: u.grants, denies: u.denies, ip: await clientIp(), realId: u.realId };
}

/** For pages: redirect to login (or to the forced password change). */
export async function requireUser(next?: string): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  if (u.mustChangePassword) redirect("/change-password");
  return u;
}

export async function requireActor(): Promise<Actor> {
  return actorOf(await requireUser());
}
