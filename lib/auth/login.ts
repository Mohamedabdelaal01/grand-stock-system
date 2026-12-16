import { prisma } from "@/lib/db";
import { normalizeDigits } from "@/domain/core/validation";
import { hashPassword, passwordProblem, verifyPassword } from "./password";

export const LOGIN_LIMIT_PER_MIN = 5;

export type LoginResult =
  | { ok: true; userId: string; mustChangePassword: boolean }
  | { ok: false; error: string };

/** Verify credentials (phone or username) with a DB-backed limit of 5 attempts/min/IP. */
export async function checkLogin(loginRaw: string, password: string, ip: string | null): Promise<LoginResult> {
  const ipKey = ip ?? "unknown";
  const recent = await prisma.loginAttempt.count({
    where: { ip: ipKey, success: false, createdAt: { gte: new Date(Date.now() - 60_000) } },
  });
  if (recent >= LOGIN_LIMIT_PER_MIN) {
    return { ok: false, error: "محاولات كتير — استنى دقيقة وجرّب تاني" };
  }
  const login = normalizeDigits(loginRaw).trim().toLowerCase();
  const user = await prisma.user.findFirst({ where: { OR: [{ phone: login }, { username: login }] } });
  const passwordOk = !!user && (await verifyPassword(user.passwordHash, password));
  const valid = passwordOk && !!user && user.isActive;
  await prisma.loginAttempt.create({ data: { ip: ipKey, login: login.slice(0, 60), success: valid } });
  // Self-registered sales (owner 2026-12-16): say why, but only to someone who knows the password.
  if (passwordOk && user && !user.isActive && user.signupStatus === "PENDING") {
    return { ok: false, error: "حسابك لسه مستني موافقة مدير الفرع" };
  }
  if (passwordOk && user && !user.isActive && user.signupStatus === "REJECTED") {
    return { ok: false, error: `مدير الفرع رفض طلب الحساب${user.signupRejectReason ? `: ${user.signupRejectReason}` : ""}` };
  }
  if (!valid || !user) return { ok: false, error: "رقم الموبايل/اسم المستخدم أو الباسورد غلط" };
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  return { ok: true, userId: user.id, mustChangePassword: user.mustChangePassword };
}

export async function changePassword(userId: string, current: string, next: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return "المستخدم مش موجود";
  if (!(await verifyPassword(user.passwordHash, current))) return "الباسورد الحالي غلط";
  const problem = passwordProblem(next);
  if (problem) return problem;
  if (current === next) return "اختار باسورد جديد غير القديم";
  const passwordHash = await hashPassword(next);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false } });
    await tx.auditLog.create({ data: { userId, action: "user.change_password", entityType: "user", entityId: userId } });
  });
  return null;
}
