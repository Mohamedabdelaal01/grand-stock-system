import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can, ROLE_AR } from "@/lib/permissions";
import { isDomainError } from "@/domain/core/errors";
import { userPermissions } from "@/domain/admin/permissions";
import { PageHeader } from "@/components/domain/page";
import { PermissionsForm } from "./form";

export const metadata = { title: "الصلاحيات" };

export default async function PermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "admin.view");
  const { id } = await params;
  let p;
  try {
    p = await userPermissions(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const extra = p.rows.filter((r) => !r.inRole && r.on).length;
  const off = p.rows.filter((r) => r.inRole && !r.on).length;
  return (
    <>
      <PageHeader
        back={{ href: "/admin/users", label: "المستخدمين" }}
        title={`صلاحيات ${p.user.nameAr}`}
        subtitle={`${ROLE_AR[p.user.role]}${p.user.locationName ? ` — ${p.user.locationName}` : ""}${extra ? ` — ${extra} مهمة زيادة` : ""}${off ? ` — ${off} مهمة مقفولة` : ""}`}
      />
      <PermissionsForm userId={p.user.id} rows={p.rows} editable={can(actor, "admin.users")} />
    </>
  );
}
