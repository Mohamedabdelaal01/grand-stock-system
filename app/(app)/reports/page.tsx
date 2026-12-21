import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can, roleFor } from "@/lib/permissions";
import { REPORTS, REPORT_HINTS, availableReports } from "@/domain/reports";
import { PageHeader, Section } from "@/components/domain/page";
import { Button } from "@/components/ui/button";

export const metadata = { title: "التقارير" };

export default async function ReportsPage() {
  const actor = await requireActor();
  assertCan(actor, "reports.view");
  const kinds = await availableReports(actor);
  const as = roleFor(actor, "reports.view");
  const scope = as === "BRANCH_MANAGER" ? "تقارير فرعك بس" : as === "WAREHOUSE_MANAGER" ? "تقارير المخزن" : as === "FACTORY_MANAGER" ? "تقارير المصنع" : "تقارير الشركة كلها";
  return (
    <>
      <PageHeader title="التقارير" subtitle={`${scope} — افتح التقرير، اختار اللي عايزه، ونزّله Excel أو PDF بنفس الشكل`} />
      <ul className="grid gap-2 sm:grid-cols-2">
        {kinds.map((k) => (
          <li key={k}>
            <Link href={`/reports/${k}`} className="flex items-center justify-between gap-3 rounded-[10px] border border-sand bg-surface px-4 py-4 hover:border-ink" data-testid={`open-report-${k}`}>
              <span>
                <span className="block text-[17px] font-bold">{REPORTS[k]}</span>
                <span className="block text-[14px] text-ink-2">{REPORT_HINTS[k]}</span>
              </span>
              <ChevronLeft className="size-5 shrink-0 text-ink-2 rtl:rotate-0 ltr:rotate-180" aria-hidden />
            </Link>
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
