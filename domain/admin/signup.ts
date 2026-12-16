/**
 * Owner 2026-12-16: a salesperson registers himself (name, phone, username, password, branch).
 * The account stays closed (is_active = false, signup_status PENDING) until the branch manager of
 * that branch, or ADMIN, approves it. Sales only; every other role is still made by ADMIN.
 */
import { z } from "zod";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { notifyUsers, usersWithPermission } from "@/domain/core/notify";
import { normalizeDigits, phoneSchema, reasonSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, roleFor, type PermSubject } from "@/lib/permissions";
import { hashPassword, passwordProblem } from "@/lib/auth/password";

/** Sign-ups allowed per IP in SIGNUP_WINDOW_MS (rows in login_attempts with login "signup:…"). */
export const SIGNUP_LIMIT = 3;
const SIGNUP_WINDOW_MS = 10 * 60_000;

export const signupSchema = z
  .object({
    nameAr: z.string().trim().min(2, { message: "اكتب اسمك" }).max(80),
    phone: phoneSchema,
    username: z
      .string()
      .transform((s) => normalizeDigits(s).trim().toLowerCase())
      .pipe(z.string().regex(/^[a-z0-9._-]{3,30}$/, { message: "اسم المستخدم حروف إنجليزي صغيرة وأرقام (3 لـ 30)" })),
    password: z.string().min(1, { message: "اكتب باسورد" }),
    confirm: z.string(),
    branchId: uuidSchema,
  })
  .superRefine((v, ctx) => {
    const p = passwordProblem(v.password);
    if (p) ctx.addIssue({ code: "custom", path: ["password"], message: p });
    if (v.password !== v.confirm) ctx.addIssue({ code: "custom", path: ["confirm"], message: "الباسوردين مش زي بعض" });
  });
export type SignupInput = z.input<typeof signupSchema>;

/** Public: create a closed SALES account waiting for the branch manager. */
export async function registerSales(raw: SignupInput, ip: string | null) {
  const input = signupSchema.parse(raw);
  const ipKey = ip ?? "unknown";
  const recent = await prisma.loginAttempt.count({
    where: { ip: ipKey, login: { startsWith: "signup:" }, createdAt: { gte: new Date(Date.now() - SIGNUP_WINDOW_MS) } },
  });
  if (recent >= SIGNUP_LIMIT) throw new DomainError("طلبات كتير من نفس الجهاز — استنى شوية وجرّب تاني", "SIGNUP_LIMIT");
  await prisma.loginAttempt.create({ data: { ip: ipKey, login: `signup:${input.username}`.slice(0, 60), success: true } });

  return withTx(async (tx) => {
    const branch = await tx.location.findUnique({ where: { id: input.branchId } });
    if (!branch || branch.type !== "BRANCH" || !branch.isActive) throw new DomainError("اختار فرعك");
    const dups = await tx.user.findMany({ where: { OR: [{ phone: input.phone }, { username: input.username }] } });
    // A rejected request may be sent again with the same phone/username: reuse that row.
    const reuse = dups.length === 1 && dups[0]!.signupStatus === "REJECTED" ? dups[0]! : null;
    if (dups.length && !reuse) {
      const d = dups[0]!;
      if (d.signupStatus === "PENDING") throw new DomainError("فيه طلب حساب بالبيانات دي مستني موافقة مدير الفرع", "SIGNUP_PENDING");
      throw new DomainError(d.phone === input.phone ? "رقم الموبايل ده متسجل لحساب تاني" : "اسم المستخدم ده مستخدم — اختار غيره", "SIGNUP_DUPLICATE");
    }
    const data = {
      nameAr: input.nameAr,
      phone: input.phone,
      username: input.username,
      passwordHash: await hashPassword(input.password),
      role: "SALES" as const,
      locationId: branch.id,
      isActive: false,
      mustChangePassword: false,
      signupStatus: "PENDING" as const,
      signupBranchId: branch.id,
      signupDecidedBy: null,
      signupDecidedAt: null,
      signupRejectReason: null,
    };
    const u = reuse ? await tx.user.update({ where: { id: reuse.id }, data }) : await tx.user.create({ data });
    await audit(tx, { ...SYSTEM_ACTOR, ip }, "user.signup", "user", u.id, null, { nameAr: u.nameAr, phone: u.phone, username: u.username, branchId: branch.id });
    const admins = (await tx.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true } })).map((x) => x.id);
    await notifyUsers(tx, [...(await usersWithPermission(tx, "user.signup.decide", branch.id)), ...admins], {
      type: "user.signup",
      titleAr: `${input.nameAr} سجّل حساب سيلز في ${branch.nameAr}`,
      bodyAr: "الحساب مقفول لحد ما توافق عليه",
      link: "/inbox",
    });
    return { id: u.id, branchName: branch.nameAr };
  });
}

/** Branch manager (own branch) or ADMIN approves or rejects a pending sign-up. */
export async function decideSignup(actor: Actor, input: { userId: string; approve: boolean; reason?: string | null }) {
  assertCan(actor, "user.signup.decide", "الموافقة على الحسابات لمدير الفرع أو الأدمن");
  const reason = input.approve ? null : reasonSchema.parse(input.reason ?? "");
  return withTx(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId}::uuid FOR UPDATE`;
    const u = await tx.user.findUnique({ where: { id: input.userId } });
    if (!u || !u.signupStatus) throw new NotFoundError("طلب الحساب مش موجود");
    if (roleFor(actor, "user.signup.decide") === "BRANCH_MANAGER" && actor.locationId !== u.signupBranchId) throw new ForbiddenError("الحساب ده مش في فرعك");
    if (u.signupStatus !== "PENDING") throw new DomainError("الطلب ده اتاخد فيه قرار قبل كده", "NOT_PENDING");
    const after = await tx.user.update({
      where: { id: u.id },
      data: input.approve
        ? { isActive: true, signupStatus: "APPROVED", signupDecidedBy: actor.id, signupDecidedAt: new Date() }
        : { signupStatus: "REJECTED", signupDecidedBy: actor.id, signupDecidedAt: new Date(), signupRejectReason: reason },
    });
    await audit(tx, actor, input.approve ? "user.signup.approve" : "user.signup.reject", "user", u.id, { signupStatus: "PENDING", isActive: false }, {
      signupStatus: after.signupStatus,
      isActive: after.isActive,
      reason,
    });
    if (input.approve) {
      await notifyUsers(tx, [u.id], {
        type: "user.signup.approved",
        titleAr: "أهلاً بيك! حسابك اتفعّل",
        bodyAr: `${actor.nameAr} وافق على حسابك`,
        link: "/stock",
      });
    }
    return { status: after.signupStatus };
  });
}

/** Pending sign-ups an actor can decide: own branch for a manager, all for ADMIN. */
export async function pendingSignups(actor: PermSubject & Pick<Actor, "locationId">) {
  const as = roleFor(actor, "user.signup.decide");
  if (!as) return [];
  const own = as === "BRANCH_MANAGER";
  if (own && !actor.locationId) return [];
  return prisma.user.findMany({
    where: { signupStatus: "PENDING", ...(own ? { signupBranchId: actor.locationId! } : {}) },
    include: { location: true },
    orderBy: { createdAt: "asc" },
  });
}
