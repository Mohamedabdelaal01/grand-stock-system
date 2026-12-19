import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { ForbiddenError } from "@/domain/core/errors";
import { openingPlaces } from "@/domain/stock/service";
import { PageHeader, Section } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { ImportCatalog, ImportOpening } from "./client";

export const metadata = { title: "استيراد وتصدير Excel" };

export default async function ExcelPage() {
  const actor = await requireActor();
  if (!can(actor, "catalog.edit") && !can(actor, "units.add")) throw new ForbiddenError();
  const labels = await labelsEnabled(prisma);
  const locations = await prisma.location.findMany({ where: { isActive: true, ...openingPlaces(actor) }, orderBy: [{ type: "desc" }, { sort: "asc" }], select: { id: true, nameAr: true } });
  return (
    <>
      <PageHeader title="استيراد وتصدير Excel" subtitle="أي استيراد بيتراجع كله الأول، ولو فيه سطر غلط مفيش حاجة بتتسجل" />
      {can(actor, "catalog.edit") ? (
        <Section title="الكتالوج">
          <p className="mb-3 text-ink-2">سطر لكل قطعة: كود الموديل، اسمه، الفئة، كود التشطيب، اسمه، القطعة، العدد في الطقم. نزّل الكتالوج الحالي، عدّل عليه، وارفعه.</p>
          <div className="mb-4"><Button asChild><a href="/api/excel/catalog" download>نزّل الكتالوج الحالي</a></Button></div>
          <ImportCatalog />
        </Section>
      ) : null}
      {can(actor, "units.add") ? (
        <Section title="رصيد افتتاحي">
          <p className="mb-3 text-ink-2">نزّل القالب (فيه كل الأكواد)، اكتب الكمية قدام كل قطعة موجودة، واختار المكان وارفع الملف. {labels ? "كل قطعة هتاخد سيريال وملصق." : "القطع بتتسجل في المكان اللي تختاره."}</p>
          <div className="mb-4"><Button asChild><a href="/api/excel/opening-template" download>نزّل القالب</a></Button></div>
          <ImportOpening locations={locations} labels={labels && can(actor, "labels.print")} />
        </Section>
      ) : null}
    </>
  );
}
