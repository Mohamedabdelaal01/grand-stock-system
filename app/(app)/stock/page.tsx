import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { stockCards } from "@/domain/queries/stock";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { StockCardView } from "./stock-card";

export const metadata = { title: "المخزون" };

export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "stock.view");
  const sp = await searchParams;
  const [{ cards, locations }, categories] = await Promise.all([
    stockCards({ q: sp.q, categoryId: sp.cat || undefined }),
    prisma.category.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } }),
  ]);
  return (
    <>
      <PageHeader title="المخزون" subtitle="الأطقم الكاملة المتاحة في كل مكان — دوس على الكارت عشان تشوف القطع" />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="دوّر بالموديل أو الكود أو الفئة" className="min-w-0 flex-1 basis-56" aria-label="بحث" />
        <Select name="cat" defaultValue={sp.cat ?? ""} aria-label="الفئة" className="w-auto basis-40">
          <option value="">كل الفئات</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nameAr}
            </option>
          ))}
        </Select>
        <Button type="submit">بحث</Button>
      </form>
      {cards.length === 0 ? (
        <EmptyState title="مفيش موديلات بالبحث ده" hint="جرّب كلمة تانية، أو اطلب من مدير المخزن يضيف الموديل في الكتالوج." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {cards.map((c) => (
            <StockCardView key={c.variantId} card={c} locations={locations.map((l) => ({ id: l.id, name: l.nameAr, type: l.type }))} />
          ))}
        </div>
      )}
    </>
  );
}
