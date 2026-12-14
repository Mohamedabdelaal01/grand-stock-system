import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/domain/core/errors";
import { factoryDemand, listProduction } from "@/domain/queries/production";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { DemandRow } from "./demand-row";
import { DivisionFilter } from "@/components/domain/division-filter";
import { factoryView } from "@/domain/factory/scope";

export const metadata = { title: "المطلوب من المصنع" };

export default async function FactoryPage({ searchParams }: { searchParams: Promise<{ div?: string }> }) {
  const actor = await requireActor();
  if (!["FACTORY_MANAGER", "CEO", "ADMIN"].includes(actor.role)) throw new ForbiddenError();
  const v = await factoryView(actor, (await searchParams).div);
  const [demand, open] = await Promise.all([
    factoryDemand(v.divisionId),
    listProduction(actor, { status: ["NEW", "IN_PROGRESS", "READY"], divisionId: v.divisionId ?? undefined }),
  ]);
  return (
    <>
      <PageHeader title={v.locked && v.divisionName ? `المطلوب — ${v.divisionName}` : "المطلوب"} subtitle="الطلبات المفتوحة من مديرين الفروع، متجمعة بالموديل" />
      {!v.locked ? <DivisionFilter base="/factory" current={v.code} divisions={v.options} /> : null}
      {demand.length === 0 ? (
        <EmptyState title="مفيش طلبات مفتوحة" hint="أول ما مدير فرع يبعت طلب تصنيع هيظهر هنا على طول." />
      ) : (
        <div className="space-y-2">
          <div className="hidden grid-cols-[2fr_1.4fr_repeat(4,1fr)_1.2fr] gap-2 rounded-[10px] bg-band px-4 py-2 text-[14px] font-medium lg:grid">
            <span>الموديل</span><span>مطلوب جديد</span><span>تحت التصنيع</span><span>جاهز مستني استلام</span><span>متاح في المخزن دلوقتي</span><span>عدد الطلبات</span><span>أقدم طلب</span>
          </div>
          {demand.map((d) => (
            <DemandRow
              key={d.variantId}
              d={{ ...d, oldest: d.oldest?.toISOString() ?? null }}
              requests={open
                .filter((r) => r.variantId === d.variantId)
                .map((r) => ({
                  id: r.id,
                  code: r.code,
                  status: r.status,
                  branch: r.branch.nameAr,
                  purpose: r.purpose,
                  contractNumber: r.contract?.contractNumber ?? null,
                  urgent: r.priority === "URGENT",
                  lines: r.lines.filter((l) => l.qty - l.qtyReceived > 0).map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty - l.qtyReceived}`).join("، "),
                }))}
            />
          ))}
        </div>
      )}
    </>
  );
}
