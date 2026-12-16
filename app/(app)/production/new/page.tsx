import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { catalogTree } from "@/domain/queries/catalog";
import { branchShortages } from "@/domain/queries/production";
import { getSettings } from "@/domain/core/settings";
import { PageHeader } from "@/components/domain/page";
import { ProductionForm } from "./form";
import { cairoToday } from "@/domain/contracts/dates";
import { actsAs } from "@/lib/permissions";

export const metadata = { title: "طلب تصنيع جديد" };

export default async function NewProductionPage({ searchParams }: { searchParams: Promise<{ contract?: string; variant?: string; purpose?: string }> }) {
  const actor = await requireActor();
  if (!actsAs(actor, "production.create", "BRANCH_MANAGER") || !actor.locationId) redirect("/");
  const sp = await searchParams;
  const [tree, contracts, warehouses, settings] = await Promise.all([
    catalogTree(),
    branchShortages(actor.locationId),
    prisma.location.findMany({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } }),
    getSettings(prisma),
  ]);
  return (
    <>
      <PageHeader back={{ href: "/production", label: "طلبات التصنيع" }} title="طلب تصنيع جديد" subtitle="الطلب هيوصل لمدير المصنع على طول" />
      <ProductionForm
        tree={tree}
        contracts={contracts}
        warehouses={warehouses.map((w) => ({ id: w.id, name: w.nameAr }))}
        initial={{ contractId: sp.contract, variantId: sp.variant, purpose: sp.purpose }}
        pdfMaxMb={settings.pdfMaxMb}
        bufferDays={settings.productionBufferDays}
        today={cairoToday()}
      />
    </>
  );
}
