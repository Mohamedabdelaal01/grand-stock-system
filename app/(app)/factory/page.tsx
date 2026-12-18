import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/domain/core/errors";
import { factoryDemand, listProduction } from "@/domain/queries/production";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { DemandRow } from "./demand-row";
import { DivisionFilter } from "@/components/domain/division-filter";
import { factoryView } from "@/domain/factory/scope";
import { waitingRequestIds } from "@/domain/factory/shared";
import { can, canSeeFactory } from "@/lib/permissions";
import { restockNeeds } from "@/domain/production/restock";
import { company } from "@/config/company";
import { RestockSection } from "./restock";
import { prisma } from "@/lib/db";
import { divisionSchedule, type DivisionSchedule } from "@/domain/factory/capacity";
import { ScheduleSummary } from "./schedule/schedule-view";

export const metadata = { title: "المطلوب من المصنع" };

export default async function FactoryPage({ searchParams }: { searchParams: Promise<{ div?: string }> }) {
  const actor = await requireActor();
  if (!canSeeFactory(actor)) throw new ForbiddenError();
  const v = await factoryView(actor, (await searchParams).div);
  const divisionIds = v.divisionId
    ? [v.divisionId]
    : (await prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true } })).map((d) => d.id);
  const [demand, open, restock, schedules] = await Promise.all([
    factoryDemand(v.divisionId),
    listProduction(actor, { status: ["NEW", "IN_PROGRESS", "READY"], divisionId: v.divisionId ?? undefined }),
    restockNeeds(v.divisionId),
    Promise.all(divisionIds.map((id) => divisionSchedule(prisma, id))).then((x) => x.filter((s): s is DivisionSchedule => !!s)),
  ]);
  const waiting = await waitingRequestIds(open);
  // C3: requests whose contract waits only on this division go first (urgent still leads).
  const rank = (r: (typeof open)[number]) => (r.priority === "URGENT" ? 0 : 2) - (waiting.has(r.id) ? 1 : 0);
  const sorted = [...open].sort((a, b) => rank(a) - rank(b));
  const rowRank = (variantId: string) => Math.min(3, ...sorted.filter((r) => r.variantId === variantId).map(rank));
  const rows = demand.map((d, i) => ({ d, i, k: rowRank(d.variantId) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.d);
  return (
    <>
      <PageHeader title={v.locked && v.divisionName ? `المطلوب — ${v.divisionName}` : "المطلوب"} subtitle="الطلبات المفتوحة من مديرين الفروع، متجمعة بالموديل" />
      {!v.locked ? <DivisionFilter base="/factory" current={v.code} divisions={v.options} /> : null}
      {schedules.map((s) => (
        <ScheduleSummary key={s.division.id} s={s} href={v.locked ? "/factory/schedule" : `/factory/schedule?div=${s.division.code}`} />
      ))}
      <RestockSection rows={restock} canMake={can(actor, "production.restock")} warehouse={company.warehouses[0]!.name} />
      <h2 className="mb-2 text-lg">طلبات الفروع</h2>
      {demand.length === 0 ? (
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
    </>
  );
}
