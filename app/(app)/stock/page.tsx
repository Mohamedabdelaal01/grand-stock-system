import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { stockCards } from "@/domain/queries/stock";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { StockCardView } from "./stock-card";

export const metadata = { title: "المخزون" };

export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string; avail?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "stock.view");
  const sp = await searchParams;
  const onlyFree = sp.avail === "free";
  const [{ cards: all, locations }, categories] = await Promise.all([
    stockCards({ q: sp.q, categoryId: sp.cat || undefined }),
    prisma.category.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } }),
  ]);
  // "المتاح بس": models with at least one free piece (in stock or on display), so sales see less.
  const cards = onlyFree ? all.filter((c) => c.totalFree > 0) : all;
  const link = (avail?: string) => {
    const u = new URLSearchParams();
    if (sp.q) u.set("q", sp.q);
    if (sp.cat) u.set("cat", sp.cat);
    if (avail) u.set("avail", avail);
    const qs = u.toString();
    return qs ? `/stock?${qs}` : "/stock";
  };
  return (
    <>
      <PageHeader title="المخزون" subtitle="الأطقم الكاملة المتاحة في كل مكان — دوس على الكارت عشان تشوف القطع" />
      <LiveSearchForm className="mb-4 flex flex-wrap gap-2">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="دوّر بالموديل أو الكود أو الفئة" className="min-w-0 flex-1 basis-56" aria-label="بحث" />
        <Select name="cat" defaultValue={sp.cat ?? ""} aria-label="الفئة" className="w-auto basis-40">
          <option value="">كل الفئات</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nameAr}
            </option>
          ))}
        </Select>
        {onlyFree ? <input type="hidden" name="avail" value="free" /> : null}
        <Button type="submit">بحث</Button>
      </LiveSearchForm>
      <nav className="mb-4 flex flex-wrap items-center gap-2 text-[15px]" aria-label="اللي يظهر" data-testid="stock-avail">
        <Link href={link()} aria-current={!onlyFree ? "page" : undefined} className={cn("rounded-full border px-4 py-1.5", !onlyFree ? "border-ink bg-band font-medium" : "border-sand")}>
          الكل
        </Link>
        <Link href={link("free")} aria-current={onlyFree ? "page" : undefined} className={cn("rounded-full border px-4 py-1.5", onlyFree ? "border-ink bg-band font-medium" : "border-sand")}>
          المتاح بس
        </Link>
        <span className="text-ink-3">{cards.length} موديل</span>
      </nav>
      {cards.length === 0 ? (
        onlyFree ? (
          <EmptyState title="مفيش حاجة متاحة بالبحث ده" hint="دوس على الكل عشان تشوف كل الموديلات حتى اللي مش متاحة دلوقتي." />
        ) : (
          <EmptyState title="مفيش موديلات بالبحث ده" hint="جرّب كلمة تانية، أو اطلب من مدير المخزن يضيف الموديل في الكتالوج." />
        )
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
