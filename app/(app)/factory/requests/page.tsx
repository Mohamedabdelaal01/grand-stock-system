import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/domain/core/errors";
import { listProduction } from "@/domain/queries/production";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { ProductionRow } from "@/components/domain/production-row";
import { DivisionFilter } from "@/components/domain/division-filter";
import { factoryView } from "@/domain/factory/scope";
import { waitingRequestIds } from "@/domain/factory/shared";
import { ToneBadge } from "@/components/domain/status-badge";
import { can, canSeeFactory } from "@/lib/permissions";

export const metadata = { title: "الطلبات بالكروت" };

const COLUMNS = [
  { status: "NEW", title: "جديد" },
  { status: "IN_PROGRESS", title: "تحت التصنيع" },
  { status: "READY", title: "جاهز للاستلام" },
] as const;

export default async function FactoryRequestsPage({ searchParams }: { searchParams: Promise<{ div?: string }> }) {
  const actor = await requireActor();
  if (!canSeeFactory(actor) && !can(actor, "production.receive")) throw new ForbiddenError();
  const v = await factoryView(actor, (await searchParams).div);
  const rows = await listProduction(actor, { status: ["NEW", "IN_PROGRESS", "READY"], divisionId: v.divisionId ?? undefined });
  const waiting = await waitingRequestIds(rows);
  const chip = (id: string) => (waiting.has(id) ? <ToneBadge tone="held">العقد مستنيك</ToneBadge> : undefined);
  return (
    <>
      <PageHeader title={v.locked && v.divisionName ? `الطلبات بالكروت — ${v.divisionName}` : "الطلبات بالكروت"} subtitle="العاجل الأول، وبعده الأقدم" />
      {!v.locked ? <DivisionFilter base="/factory/requests" current={v.code} divisions={v.options} /> : null}
      {rows.length === 0 ? (
        <EmptyState title="مفيش طلبات مفتوحة" />
      ) : (
        <>
          <ul className="space-y-2 lg:hidden">
            {rows.map((r) => <li key={r.id}><ProductionRow r={r} chip={chip(r.id)} /></li>)}
          </ul>
          <div className="hidden gap-4 lg:grid lg:grid-cols-3">
            {COLUMNS.map((c) => {
              const list = rows.filter((r) => r.status === c.status);
              return (
                <section key={c.status} className="rounded-[10px] bg-band p-3">
                  <h2 className="mb-2 text-base">{c.title} <span className="num text-ink-2">({list.length})</span></h2>
                  <ul className="space-y-2">{list.map((r) => <li key={r.id}><ProductionRow r={r} chip={chip(r.id)} /></li>)}</ul>
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
