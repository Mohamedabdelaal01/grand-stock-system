import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions";
import { LoginForm } from "./login-form";
import { safeNext } from "@/lib/auth/next";

export const metadata = { title: "الدخول" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const u = await getSessionUser();
  if (u) redirect(u.mustChangePassword ? "/change-password" : safeNext(next) ?? ROLE_HOME[u.role]);
  return (
    <>
      <h1 className="mb-1 text-xl">الدخول</h1>
      <p className="mb-5 text-ink-2">ادخل برقم موبايلك أو اسم المستخدم</p>
      <LoginForm next={safeNext(next) ?? undefined} />
    </>
  );
}
