import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { SignupForm } from "./signup-form";

export const metadata = { title: "حساب سيلز جديد" };

export default async function SignupPage() {
  const u = await getSessionUser();
  if (u) redirect(ROLE_HOME[u.role]);
  const branches = await prisma.location.findMany({ where: { type: "BRANCH", isActive: true }, orderBy: [{ sort: "asc" }, { nameAr: "asc" }], select: { id: true, nameAr: true } });
  return (
    <>
      <h1 className="mb-1 text-xl">حساب سيلز جديد</h1>
      <p className="mb-5 text-ink-2">سجّل بياناتك، ومدير فرعك هيوافق على الحساب.</p>
      <SignupForm branches={branches} />
      <p className="mt-4 text-[15px] text-ink-2">
        عندك حساب؟{" "}
        <Link href="/login" className="font-medium text-ink underline underline-offset-4">
          ادخل
        </Link>
      </p>
    </>
  );
}
