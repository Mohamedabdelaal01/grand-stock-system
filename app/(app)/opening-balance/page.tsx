import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getSettings, labelsEnabled } from "@/domain/core/settings";
import { catalogTree } from "@/domain/queries/catalog";
import { openingPlaces } from "@/domain/stock/service";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { OpeningBalanceForm } from "./form";

export const metadata = { title: "رصيد افتتاحي" };

export default async function OpeningBalancePage() {
  const actor = await requireActor();
  assertCan(actor, "units.opening");
  const own = actsAs(actor, "units.opening", "BRANCH_MANAGER");
  const [tree, locations, labels] = await Promise.all([
    catalogTree(),
    prisma.location.findMany({ where: { isActive: true, ...openingPlaces(actor) }, orderBy: [{ type: "desc" }, { sort: "asc" }], select: { id: true, nameAr: true, type: true } }),
    labelsEnabled(prisma),
  ]);
  const { warehouseBins } = await getSettings(prisma);
  return (
    <>
      <PageHeader
        title={own ? "رصيد المعرض" : "رصيد افتتاحي"}
        subtitle={
          own
            ? `سجّل القطع المعروضة في فرعك دلوقتي، ولو لونها مختلف اكتب الكود وصوّرها.${labels ? " كل قطعة بتاخد سيريال، ومدير المخزن بيطبع ملصقاتها." : ""}`
            : `دخّل القطع الموجودة فعلاً بالعدد.${locations.some((l) => l.type === "BRANCH") ? " المعارض كلها معروض." : ""}${labels ? " كل قطعة بتاخد سيريال وملصق QR." : ""}`
        }
      />
      {tree.variants.length === 0 ? (
        <EmptyState title="الكتالوج فاضي" hint="ضيف الموديلات والألوان ومكونات الطقم من الكتالوج الأول." />
      ) : (
        <OpeningBalanceForm tree={tree} locations={locations} labels={labels} canPrint={labels && can(actor, "labels.print")} showroom={own} bins={warehouseBins} />
      )}
    </>
  );
}
