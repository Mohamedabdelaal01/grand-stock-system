"use server";

import { redirect } from "next/navigation";
import { checkLogin, changePassword } from "@/lib/auth/login";
import { clientIp, createSession, destroySession, getSessionUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { safeNext } from "@/lib/auth/next";
import { cookies } from "next/headers";
import { SWITCH_COOKIE, mayActAs } from "@/lib/auth/switch";
import { registerSales } from "@/domain/admin/signup";
import { DomainError } from "@/domain/core/errors";
import { ZodError } from "zod";

export type FormState = { error?: string } | null;
export type SignupState = { error?: string; fieldErrors?: Record<string, string>; done?: { branchName: string } } | null;

/** Public sign-up for sales (owner 2026-12-16): the account waits for the branch manager. */
export async function signupAction(_prev: SignupState, form: FormData): Promise<SignupState> {
  const get = (k: string) => String(form.get(k) ?? "");
  try {
    const r = await registerSales(
      { nameAr: get("nameAr"), phone: get("phone"), username: get("username"), password: get("password"), confirm: get("confirm"), branchId: get("branchId") },
      await clientIp(),
    );
    return { done: { branchName: r.branchName } };
  } catch (e) {
    if (e instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of e.issues) {
        const k = String(i.path[0] ?? "");
        if (k && !fieldErrors[k]) fieldErrors[k] = k === "branchId" ? "اختار فرعك" : i.message;
      }
      return { error: "راجع البيانات", fieldErrors };
    }
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
}

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  const login = String(form.get("login") ?? "");
  const password = String(form.get("password") ?? "");
  if (!login || !password) return { error: "اكتب رقم الموبايل أو اسم المستخدم والباسورد" };
  const res = await checkLogin(login, password, await clientIp());
  if (!res.ok) return { error: res.error };
  await createSession(res.userId);
  if (res.mustChangePassword) redirect("/change-password");
  const u = await prisma.user.findUniqueOrThrow({ where: { id: res.userId } });
  redirect(safeNext(String(form.get("next") ?? "")) ?? ROLE_HOME[u.role]);
}

export async function changePasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  if (u.actingFor) return { error: "ارجع لحسابك الأول (انت دلوقتي شغال مكان حساب تاني)" };
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  if (next !== confirm) return { error: "الباسورد الجديد مش زي التأكيد" };
  const err = await changePassword(u.id, current, next);
  if (err) return { error: err };
  redirect(ROLE_HOME[u.role]);
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

/** Act as another user (or back to yourself with an empty id). See lib/auth/switch.ts. */
export async function switchUserAction(form: FormData) {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  if (!u.switchScope) redirect("/");
  const target = form.get("back") ? "" : String(form.get("userId") ?? "");
  const jar = await cookies();
  const found = target && /^[0-9a-f-]{36}$/i.test(target) ? await prisma.user.findFirst({ where: { id: target, isActive: true } }) : null;
  const as = found && found.id !== (u.realId ?? u.id) && mayActAs(u.switchScope, found) ? found : null;
  if (as) jar.set(SWITCH_COOKIE, as.id, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  else jar.delete(SWITCH_COOKIE);
  await prisma.auditLog.create({
    data: {
      userId: u.realId ?? u.id,
      action: as ? "auth.act_as" : "auth.act_as_end",
      entityType: "user",
      entityId: as?.id ?? null,
      after: as ? { nameAr: as.nameAr, role: as.role } : undefined,
      ip: await clientIp(),
    },
  });
  redirect(as ? ROLE_HOME[as.role] : "/");
}
