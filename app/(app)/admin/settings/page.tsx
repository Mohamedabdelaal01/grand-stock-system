import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getSettings } from "@/domain/core/settings";
import { PageHeader } from "@/components/domain/page";
import { SettingsForm } from "./form";
import { DomainCard } from "./domain-card";
import { domainStatus } from "@/domain/site/status";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "الإعدادات" };

export default async function SettingsPage() {
  const actor = await requireActor();
  assertCan(actor, "admin.view");
  const s = await getSettings(prisma);
  const domain = await domainStatus();
  return (
    <>
      <PageHeader title="الإعدادات" subtitle="أي تغيير بيتسجل في سجل العمليات" />
      <DomainCard s={domain} canRun={can(actor, "admin.settings")} lastAt={domain.last ? formatDateTime(domain.last.at) : null} />
      <SettingsForm initial={s} readOnly={!can(actor, "admin.settings")} />
    </>
  );
}
