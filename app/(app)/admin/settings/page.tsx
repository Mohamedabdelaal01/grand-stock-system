import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getSettings } from "@/domain/core/settings";
import { PageHeader } from "@/components/domain/page";
import { SettingsForm } from "./form";

export const metadata = { title: "الإعدادات" };

export default async function SettingsPage() {
  const actor = await requireActor();
  assertCan(actor, "admin.view");
  const s = await getSettings(prisma);
  return (
    <>
      <PageHeader title="الإعدادات" subtitle="أي تغيير بيتسجل في سجل العمليات" />
      <SettingsForm initial={s} readOnly={!can(actor, "admin.settings")} />
    </>
  );
}
