"use server";

import { redirect } from "next/navigation";
import { checkLogin, changePassword } from "@/lib/auth/login";
import { clientIp, createSession, destroySession, getSessionUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { safeNext } from "@/lib/auth/next";
import { cookies } from "next/headers";
import { SWITCH_COOKIE } from "@/lib/auth/switch";

export type FormState = { error?: string } | null;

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
  if (u.actingFor) return { error: "ارجع لحسابك الأول (انت دلوقتي بتجرّب كحساب تاني)" };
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

/** Demo only: act as another user (or back to yourself with an empty id). See lib/auth/switch.ts. */
export async function switchUserAction(form: FormData) {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  if (!u.canSwitch) redirect("/");
  const target = form.get("back") ? "" : String(form.get("userId") ?? "");
  const jar = await cookies();
  const as = target ? await prisma.user.findFirst({ where: { id: target, isActive: true } }) : null;
  if (as) jar.set(SWITCH_COOKIE, as.id, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  else jar.delete(SWITCH_COOKIE);
  redirect(as ? ROLE_HOME[as.role] : "/");
}
