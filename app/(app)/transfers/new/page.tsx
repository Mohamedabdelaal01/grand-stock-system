import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { catalogTree } from "@/domain/queries/catalog";
import { PageHeader } from "@/components/domain/page";
import { NewTransferForm } from "./form";

export const metadata = { title: "نقل جديد" };

/** Free pieces at a place that can leave now (in stock or on display, not in another open transfer). */
async function freeAt(locationId: string) {
  const rows = await prisma.$queryRaw<{ piece_sku_id: string; n: number }[]>`
    SELECT u.piece_sku_id, count(*)::int AS n FROM stock_units u
    WHERE u.location_id = ${locationId}::uuid AND u.status IN ('IN_STOCK', 'ON_DISPLAY') AND u.commitment = 'FREE'
      AND NOT EXISTS (SELECT 1 FROM transfer_items ti JOIN transfers t ON t.id = ti.transfer_id
                      WHERE ti.unit_id = u.id AND NOT ti.removed AND t.status IN ('DRAFT', 'DISPATCHED'))
    GROUP BY u.piece_sku_id`;
  return Object.fromEntries(rows.map((r) => [r.piece_sku_id, Number(r.n)]));
}

export default async function NewTransferPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "transfer.manage")) redirect("/transfers");
  const sp = await searchParams;
  const locations = await prisma.location.findMany({
    where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } },
    orderBy: [{ type: "desc" }, { sort: "asc" }],
    select: { id: true, nameAr: true, type: true },
  });
  // A branch manager sends from his own showroom; the warehouse manager from any place.
  const fromId =
    actor.role === "BRANCH_MANAGER"
      ? actor.locationId ?? ""
      : locations.find((l) => l.id === sp.from)?.id ?? locations.find((l) => l.type === "WAREHOUSE")?.id ?? "";
  const [free, tree] = await Promise.all([fromId ? freeAt(fromId) : Promise.resolve({} as Record<string, number>), catalogTree()]);
  const variants = tree.variants.filter((v) => v.pieces.some((p) => (free[p.id] ?? 0) > 0));
  const models = tree.models.filter((m) => variants.some((v) => v.modelId === m.id));
  return (
    <>
      <PageHeader back={{ href: "/transfers", label: "التحويلات" }} title="نقل قطع أو أطقم" subtitle="اختار الموديل والقطع، واللي رايح له بيوافق الأول" />
      <NewTransferForm
        key={fromId}
        locations={locations}
        fromId={fromId}
        fromFixed={actor.role === "BRANCH_MANAGER"}
        senderIsWarehouse={actor.role === "WAREHOUSE_MANAGER"}
        tree={{ ...tree, models, variants }}
        free={free}
      />
    </>
  );
}
