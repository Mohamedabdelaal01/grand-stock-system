import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { catalogTree } from "@/domain/queries/catalog";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { OpeningBalanceForm } from "./form";

export const metadata = { title: "رصيد افتتاحي" };

export default async function OpeningBalancePage() {
  const actor = await requireActor();
  assertCan(actor, "units.add");
  const [tree, locations] = await Promise.all([
    catalogTree(),
    prisma.location.findMany({ where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } }, orderBy: [{ type: "desc" }, { sort: "asc" }], select: { id: true, nameAr: true } }),
  ]);
  return (
    <>
      <PageHeader title="رصيد افتتاحي" subtitle="دخّل القطع الموجودة فعلاً. كل قطعة بتاخد سيريال وملصق QR." />
      {tree.variants.length === 0 ? (
        <EmptyState title="الكتالوج فاضي" hint="ضيف الموديلات والألوان ومكونات الطقم من الكتالوج الأول." />
      ) : (
        <OpeningBalanceForm tree={tree} locations={locations} />
      )}
    </>
  );
}
