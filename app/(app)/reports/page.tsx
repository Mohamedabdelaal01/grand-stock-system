import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { REPORTS, reportsFor } from "@/domain/export/excel";
import { PageHeader, Section } from "@/components/domain/page";
import { Button } from "@/components/ui/button";

export const metadata = { title: "التقارير" };

export default async function ReportsPage() {
  const actor = await requireActor();
  assertCan(actor, "reports.view");
  const kinds = reportsFor(actor);
  const scope =
    actor.role === "BRANCH_MANAGER" ? "تقارير فرعك بس" : actor.role === "WAREHOUSE_MANAGER" ? "تقارير المخزن" : actor.role === "FACTORY_MANAGER" ? "تقارير المصنع" : "تقارير الشركة كلها";
  return (
    <>
      <PageHeader title="التقارير" subtitle={`${scope} — كل تقرير بينزل ملف Excel بآخر بيانات`} />
      <ul className="grid gap-2 sm:grid-cols-2">
        {kinds.map((k) => (
          <li key={k} className="flex items-center justify-between gap-3 rounded-[10px] border border-sand bg-surface px-4 py-3">
            <span className="font-medium">{REPORTS[k]}</span>
            <Button asChild size="sm"><a href={`/api/reports/${k}`}>نزّل Excel</a></Button>
          </li>
        ))}
      </ul>
      {can(actor, "backup.export") ? (
        <Section title="نسخة كاملة" className="mt-8">
          <p className="mb-3 text-ink-2">ملف واحد فيه كل العقود والحجوزات والقطع والحركات وطلبات التصنيع والتحويلات والجرد.</p>
          <Button asChild><a href="/api/export/full">تنزيل نسخة كاملة Excel</a></Button>
        </Section>
      ) : null}
    </>
  );
}
