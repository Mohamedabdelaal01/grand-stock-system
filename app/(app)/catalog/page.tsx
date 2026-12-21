import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { EmptyState, PageHeader, Section, Code } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { cn } from "@/lib/utils";
import { ModelImage } from "@/components/domain/model-image";
import { EditCategory, EditFinish, EditModel, EditPieceType, VariantEditor } from "./client";
import { supplierDivisions } from "@/config/company";
import { divisionCodeForCategory } from "@/domain/factory/divisions";
import { getSettings } from "@/domain/core/settings";

export const metadata = { title: "الكتالوج" };

const TABS = [
  { v: "models", label: "الموديلات" },
  { v: "finishes", label: "التشطيبات" },
  { v: "categories", label: "الفئات" },
  { v: "pieces", label: "أنواع القطع" },
] as const;

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "catalog.view");
  const edit = can(actor, "catalog.edit");
  const sp = await searchParams;
  const tab = TABS.find((t) => t.v === sp.tab)?.v ?? "models";
  // Follow-up 03: a division manager sees his division's categories and models only.
  const divisionId = actor.role === "FACTORY_MANAGER" ? actor.factoryDivisionId ?? null : null;
  const [categories, finishes, pieceTypes, models, divisions] = await Promise.all([
    prisma.category.findMany({ where: divisionId ? { divisionId } : {}, orderBy: [{ sort: "asc" }, { nameAr: "asc" }], include: { division: true } }),
    prisma.finish.findMany({ orderBy: { nameAr: "asc" } }),
    prisma.pieceType.findMany({ orderBy: { nameAr: "asc" } }),
    prisma.productModel.findMany({
      where: divisionId ? { category: { divisionId } } : {},
      orderBy: { nameAr: "asc" },
      include: { variants: { include: { finish: true, pieces: { include: { pieceType: true }, orderBy: { sku: "asc" } } }, orderBy: { sku: "asc" } } },
    }),
    prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true, nameAr: true } }),
  ]);
  const divisionOpts = actor.role === "ADMIN" ? divisions : undefined;
  const cats = categories.map((c) => ({ id: c.id, nameAr: c.nameAr }));
  // DECISIONS 118: upholstery models carry the supplier who makes them.
  const supplierCats = categories
    .filter((c) => (supplierDivisions as readonly string[]).includes(c.division?.code ?? divisionCodeForCategory(c.nameAr)))
    .map((c) => c.id);
  const suppliers = supplierCats.length ? (await getSettings(prisma)).suppliers : [];
  const fins = finishes.filter((f) => f.isActive).map((f) => ({ id: f.id, nameAr: f.nameAr }));
  const pts = pieceTypes.filter((p) => p.isActive).map((p) => ({ id: p.id, nameAr: p.nameAr }));
  const inactive = <ToneBadge tone="done">موقوف</ToneBadge>;

  return (
    <>
      <PageHeader title="الكتالوج" subtitle="الموديل + التشطيب = منتج، وكل منتج ليه قطع الطقم بتاعته" />
      <nav aria-label="أقسام الكتالوج" className="mb-5 flex gap-2 overflow-x-auto">
        {TABS.map((t) => (
          <Link key={t.v} href={`/catalog?tab=${t.v}`} aria-current={tab === t.v ? "page" : undefined}
            className={cn("shrink-0 rounded-full border px-4 py-2 text-[15px]", tab === t.v ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "models" ? (
        <Section title={`الموديلات (${models.length})`} action={edit ? <EditModel categories={cats} suppliers={suppliers} supplierCategoryIds={supplierCats} /> : undefined}>
          {models.length === 0 ? <EmptyState title="لسه مفيش موديلات" hint="ابدأ بإضافة موديل، وبعدين ضيف له التشطيبات وقطع الطقم." /> : null}
          {categories.map((c) => {
            const list = models.filter((m) => m.categoryId === c.id);
            if (!list.length) return null;
            return (
              <div key={c.id} className="mb-5">
                <h3 className="mb-2 text-[15px] font-bold text-ink-2">{c.nameAr}</h3>
                <ul className="space-y-2">
                  {list.map((m) => (
                    <li key={m.id} className="rounded-[10px] border border-sand bg-surface p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <ModelImage url={m.imageUrl} name={m.nameAr} size="md" />
                          <div>
                            <p className="font-bold">{m.nameAr} <Code className="text-ink-2">{m.code}</Code> {!m.isActive ? inactive : null}</p>
                            {supplierCats.includes(m.categoryId) ? (
                              <p className="text-[14px] text-ink-2" data-testid={`model-supplier-${m.code}`}>المورد: {m.defaultSupplier ?? "بيتختار في كل طلب"}</p>
                            ) : null}
                          </div>
                        </div>
                        {edit ? (
                          <span className="flex gap-2">
                            <EditModel categories={cats} suppliers={suppliers} supplierCategoryIds={supplierCats} model={{ id: m.id, code: m.code, nameAr: m.nameAr, categoryId: m.categoryId, description: m.description, imageUrl: m.imageUrl, isActive: m.isActive, defaultSupplier: m.defaultSupplier }} />
                            <VariantEditor modelId={m.id} modelName={m.nameAr} finishes={fins.filter((f) => !m.variants.some((v) => v.finishId === f.id))} pieceTypes={pts} />
                          </span>
                        ) : null}
                      </div>
                      {m.description ? <p className="text-[15px] text-ink-2">{m.description}</p> : null}
                      {m.variants.length ? (
                        <ul className="mt-3 space-y-2">
                          {m.variants.map((v) => {
                            const active = v.pieces.filter((p) => p.isActive);
                            return (
                              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-band px-3 py-2">
                                <div>
                                  <p className="font-medium">{v.finish.nameAr} <Code className="text-ink-2">{v.sku}</Code> {!v.isActive ? inactive : null}</p>
                                  <p className="text-[15px] text-ink-2">{active.map((p) => `${p.pieceType.nameAr}${p.qtyPerSet > 1 ? ` ×${p.qtyPerSet}` : ""}`).join("، ") || "مفيش قطع"}</p>
                                </div>
                                {edit ? (
                                  <VariantEditor
                                    modelId={m.id}
                                    modelName={m.nameAr}
                                    finishes={[{ id: v.finishId, nameAr: v.finish.nameAr }]}
                                    pieceTypes={pts}
                                    variant={{ id: v.id, finishName: v.finish.nameAr, isActive: v.isActive, pieces: active.map((p) => ({ pieceTypeId: p.pieceTypeId, qtyPerSet: p.qtyPerSet })) }}
                                  />
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="mt-2 text-[15px] text-ink-2">لسه مفيش تشطيبات للموديل ده.</p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </Section>
      ) : null}

      {tab === "finishes" ? (
        <Section title={`التشطيبات (${finishes.length})`} action={edit ? <EditFinish /> : undefined}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {finishes.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3">
                <span>{f.nameAr} <Code className="text-ink-2">{f.code}</Code> {!f.isActive ? inactive : null}</span>
                {edit ? <EditFinish finish={{ id: f.id, code: f.code, nameAr: f.nameAr, isActive: f.isActive }} /> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "categories" ? (
        <Section title={`الفئات (${categories.length})`} action={edit ? <EditCategory divisions={divisionOpts} /> : undefined}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3">
                <span>
                  {c.nameAr} {!c.isActive ? inactive : null}
                  {c.division ? <span className="block text-[14px] text-ink-2">{c.division.nameAr}</span> : null}
                </span>
                {edit ? <EditCategory divisions={divisionOpts} category={{ id: c.id, nameAr: c.nameAr, sort: c.sort, isActive: c.isActive, divisionId: c.divisionId }} /> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "pieces" ? (
        <Section title={`أنواع القطع (${pieceTypes.length})`} action={edit ? <EditPieceType /> : undefined}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {pieceTypes.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3">
                <span>{p.nameAr} {!p.isActive ? inactive : null}</span>
                {edit ? <EditPieceType pieceType={{ id: p.id, nameAr: p.nameAr, isActive: p.isActive }} /> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
