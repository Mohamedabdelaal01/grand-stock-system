import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { ChangePasswordForm } from "./form";

export const metadata = { title: "غيّر الباسورد" };

export default async function ChangePasswordPage() {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  return (
    <>
      <h1 className="mb-1 text-xl">غيّر الباسورد</h1>
      <p className="mb-5 text-ink-2">
        {u.mustChangePassword ? `أهلاً ${u.nameAr} — لازم تختار باسورد جديد قبل ما تبدأ.` : "اختار باسورد جديد."}
      </p>
      <ChangePasswordForm />
    </>
  );
}
