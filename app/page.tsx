import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions";

export default async function Root() {
  const u = await requireUser();
  redirect(ROLE_HOME[u.role]);
}
