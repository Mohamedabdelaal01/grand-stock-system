import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/domain/core/errors";
import { factoryDemand, factorySheet, listProduction } from "@/domain/queries/production";
import { FactorySheet } from "./sheet";
import { parseQuick } from "./quick";
import { getSettings } from "@/domain/core/settings";
import { cairoToday } from "@/domain/contracts/dates";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { supplierDivisions } from "@/config/company";
import { EmptyState, Fold, PageHeader } from "@/components/domain/page";
import { DemandRow } from "./demand-row";
import { DivisionFilter } from "@/components/domain/division-filter";
import { factoryView } from "@/domain/factory/scope";
import { waitingRequestIds } from "@/domain/factory/shared";
import { can, canSeeFactory } from "@/lib/permissions";
import { stockLevels } from "@/domain/production/restock";
import { company } from "@/config/company";
import { StockPanel } from "./restock";
import { prisma } from "@/lib/db";
import { divisionSchedule, formatSets, type DivisionSchedule } from "@/domain/factory/capacity";
import { ScheduleSummary } from "./schedule/schedule-view";
import { supplierFollowUp } from "@/domain/production/supplier-follow-up";
import { SupplierFollowUp } from "./supplier-follow-up";
import { supplierLoads } from "@/domain/factory/supplier-capacity";
import { SupplierLoads } from "./supplier-loads";
import { factoryOutsideItems } from "@/domain/contracts/outside";
import { OutsideSheet } from "./outside-sheet";

export const metadata = { title: "طلبات المصنع" };

export default async function FactoryPage({ searchParams }: { searchParams: Promise<{ div?: string; view?: string; show?: string }> }) {
  const actor = await requireActor();
  if (!canSeeFactory(actor)) throw new ForbiddenError();
  const sp = await searchParams;
  const v = await factoryView(actor, sp.div);
  // Owner 2026-12-19 (DECISIONS 102): the sheet (one row per request) is the default; by model is the
  // old view. The supplier column only where a division picks suppliers (انتريهات وركنات).
  const byModel = sp.view === "models";
  const showSupplier = !v.code || (supplierDivisions as readonly string[]).includes(v.code);
  const divisionIds = v.divisionId
    ? [v.divisionId]
    : (await prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true } })).map((d) => d.id);
  const [demand, open, restock, schedules, sheet, settings, followUp, loads, outside] = await Promise.all([
    factoryDemand(v.divisionId),
    listProduction(actor, { status: ["NEW", "IN_PROGRESS", "READY"], divisionId: v.divisionId ?? undefined }),
    stockLevels(v.divisionId),
    Promise.all(divisionIds.map((id) => divisionSchedule(prisma, id))).then((x) => x.filter((s): s is DivisionSchedule => !!s)),
    byModel ? Promise.resolve([]) : factorySheet(actor, v.divisionId),
    getSettings(prisma),
    // Owner 2026-12-21 (DECISIONS 111): upholstery due from its supplier within N days of the customer.
    showSupplier ? supplierFollowUp(actor, v.divisionId) : Promise.resolve({ days: 0, rows: [] }),
    // Owner 2026-12-21 (DECISIONS 117): what each supplier has against his week.
    showSupplier ? supplierLoads(prisma).then((x) => x.loads) : Promise.resolve([]),
    // DECISIONS 119: «تصنيع» lines of contracts (the old system makes them; they take room here).
    factoryOutsideItems(actor, v.divisionId),
  ]);
  const supplierHints = Object.fromEntries(loads.filter((l) => l.weekly > 0).map((l) => [l.supplier, `${formatSets(l.atSupplier)}/${formatSets(l.weekly)}`]));
  const waiting = await waitingRequestIds(open);
  // C3: requests whose contract waits only on this division go first (urgent still leads).
  const rank = (r: (typeof open)[number]) => (r.priority === "URGENT" ? 0 : 2) - (waiting.has(r.id) ? 1 : 0);
  const sorted = [...open].sort((a, b) => rank(a) - rank(b));
  const rowRank = (variantId: string) => Math.min(3, ...sorted.filter((r) => r.variantId === variantId).map(rank));
  const rows = demand.map((d, i) => ({ d, i, k: rowRank(d.variantId) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.d);
  return (
    <>
      <PageHeader title="طلبات المصنع" subtitle={v.locked && v.divisionName ? v.divisionName : undefined} />
      {!v.locked ? <DivisionFilter base={byModel ? "/factory?view=models" : "/factory"} current={v.code} divisions={v.options} /> : null}
      {followUp.days > 0 && followUp.rows.length ? <SupplierFollowUp rows={followUp.rows} days={followUp.days} canMove={can(actor, "production.advance")} today={cairoToday()} /> : null}
      {/* Owner 2026-12-21: the warehouse stock beside the requests (left on a computer, folded on top on a phone). */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <aside className="lg:col-start-2 lg:row-start-1" aria-label="المخزون">
          <StockPanel
            rows={restock}
            canMake={can(actor, "production.restock")}
            canTarget={can(actor, "stock.target")}
            sharedTarget={Number(settings.lowStockSets) || 0}
            warehouse={company.warehouses[0]!.name}
          />
        </aside>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {/* On a phone the schedule is its own tab; the requests come first. */}
          <div className="hidden lg:block">
            {schedules.map((s) => (
              <ScheduleSummary key={s.division.id} s={s} href={v.locked ? "/factory/schedule" : `/factory/schedule?div=${s.division.code}`} />
            ))}
          </div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 id="sheet" className="scroll-mt-20 text-lg">طلبات الفروع الاستاندر</h2>
            <nav aria-label="طريقة العرض" className={cn("gap-2", byModel ? "flex" : "hidden lg:flex")}>
              {[
                { label: "كل طلب لوحده", models: false },
                { label: "متجمعة بالموديل", models: true },
              ].map((t) => {
                const q = new URLSearchParams({ ...(t.models ? { view: "models" } : {}), ...(sp.div ? { div: sp.div } : {}) }).toString();
                return (
                  <Link
                    key={t.label}
                    href={q ? `/factory?${q}` : "/factory"}
                    aria-current={byModel === t.models ? "page" : undefined}
                    className={cn(
                      "inline-flex min-h-11 items-center rounded-full border px-4 text-[15px]",
                      byModel === t.models ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2",
                    )}
                  >
                    {t.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          {!byModel ? (
            sheet.length === 0 ? (
              <EmptyState title="مفيش طلبات مفتوحة" hint="أول ما مدير فرع يبعت طلب تصنيع هيظهر هنا على طول." />
            ) : (
              <FactorySheet
                key={sp.show ?? "all"}
                show={parseQuick(sp.show)}
                rows={sheet}
                suppliers={settings.suppliers}
                supplierHints={supplierHints}
                showSupplier={showSupplier}
                canEdit={can(actor, "production.advance")}
                canCancel={can(actor, "production.cancel")}
                today={cairoToday()}
              />
            )
          ) : demand.length === 0 ? (
            <EmptyState title="مفيش طلبات مفتوحة" hint="أول ما مدير فرع يبعت طلب تصنيع هيظهر هنا على طول." />
          ) : (
            <div className="space-y-2">
              <div className="hidden grid-cols-[2fr_1.4fr_repeat(4,1fr)_1.2fr] gap-2 rounded-[10px] bg-band px-4 py-2 text-[14px] font-medium lg:grid">
                <span>الموديل</span><span>مطلوب جديد</span><span>تحت التصنيع</span><span>جاهز مستني استلام</span><span>متاح في المخزن دلوقتي</span><span>عدد الطلبات</span><span>أقدم طلب</span>
              </div>
              {rows.map((d) => (
                <DemandRow
                  key={d.variantId}
                  d={{ ...d, oldest: d.oldest?.toISOString() ?? null }}
                  requests={sorted
                    .filter((r) => r.variantId === d.variantId)
                    .map((r) => ({
                      id: r.id,
                      code: r.code,
                      status: r.status,
                      branch: r.branch.nameAr,
                      purpose: r.purpose,
                      contractNumber: r.contract?.contractNumber ?? null,
                      urgent: r.priority === "URGENT",
                      waiting: waiting.has(r.id),
                      lines: r.lines.filter((l) => l.qty - l.qtyReceived > 0).map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty - l.qtyReceived}`).join("، "),
                    }))}
                />
              ))}
            </div>
          )}
          <div className="mt-6">
            {/* Owner 2026-12-21: «طلبات المخصوص» as a sheet like «طلبات الفروع الاستاندر». */}
            <OutsideSheet rows={outside} suppliers={settings.suppliers} supplierHints={supplierHints} showSupplier={showSupplier} canEdit={can(actor, "production.advance")} today={cairoToday()} />
            {loads.length ? (
              <Fold title="شغل الموردين: كل واحد عنده كام طقم" count={loads.filter((l) => l.requests > 0).length}>
                <SupplierLoads loads={loads} />
              </Fold>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
