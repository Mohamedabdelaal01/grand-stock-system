import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/domain/core/errors";
import { factoryView } from "@/domain/factory/scope";
import { CHIP_AR, sharedContracts, type SharedChip } from "@/domain/factory/shared";
import type { DivisionPart } from "@/domain/contracts/readiness";
import { dayLabel } from "@/domain/contracts/dates";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { DivisionFilter } from "@/components/domain/division-filter";
import { ProductionBadge, ToneBadge, type Tone } from "@/components/domain/status-badge";
import { canSeeFactory } from "@/lib/permissions";

export const metadata = { title: "عقود مشتركة" };

const CHIP_TONE: Record<SharedChip, Tone> = { waiting: "held", gap: "transit", late: "damaged", together: "free" };

function Part({ title, part }: { title: string; part: DivisionPart }) {
  return (
    <div className="rounded-[10px] bg-band px-3 py-2">
      <p className="text-[14px] text-ink-2">{title}</p>
      <ul className="space-y-1">
        {part.requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2">
            <Link href={`/production/${r.id}`} className="underline underline-offset-4"><Code>{r.code}</Code></Link>
            <span>{r.model}</span>
            <ProductionBadge status={r.status} />
            <span className="text-[14px] text-ink-2">{r.status === "READY" ? "جاهز" : r.expectedReadyDate ? `متوقع ${dayLabel(r.expectedReadyDate)}` : "من غير ميعاد"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function FactorySharedPage({ searchParams }: { searchParams: Promise<{ div?: string }> }) {
  const actor = await requireActor();
  if (!canSeeFactory(actor)) throw new ForbiddenError();
  const v = await factoryView(actor, (await searchParams).div);
  const rows = await sharedContracts(actor, v.divisionId);
  return (
    <>
      <PageHeader
        title={v.locked && v.divisionName ? `عقود مشتركة — ${v.divisionName}` : "عقود مشتركة"}
        subtitle="عقود ليها جزء عند قسم وجزء عند القسم التاني أو جاهز في المخزن — العميل بيستلم العقد كامل مرة واحدة"
      />
      {!v.locked ? <DivisionFilter base="/factory/shared" current={v.code} divisions={v.options} /> : null}
      {rows.length === 0 ? (
        <EmptyState title="مفيش عقود مشتركة مفتوحة" hint="أول ما عقد يبقى ليه طلبات في القسمين هيظهر هنا." />
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.contractId} data-testid="shared-row" className="rounded-[10px] border border-sand bg-surface p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">
                  عقد <Code>{r.contractNumber}</Code> — {r.branch}
                </p>
                <ToneBadge tone={CHIP_TONE[r.chip]}>
                  {r.chip === "waiting" && r.waitingName ? `العقد مستني ${r.waitingName}` : CHIP_AR[r.chip]}
                </ToneBadge>
              </div>
              <p className="mb-2 text-[15px]">
                <span className="text-ink-2">ميعاد العميل: </span>{r.promised ? dayLabel(r.promised) : "—"}
                <span className="text-ink-2"> · متوقع يكتمل: </span>
                {r.expectedUnknown ? "لسه مستني تاريخ" : r.expectedComplete ? dayLabel(r.expectedComplete) : "—"}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {r.mine ? <Part title="جزء قسمك" part={r.mine} /> : null}
                {r.others.map((d) => <Part key={d.divisionId} title={r.mine ? `الطرف التاني: ${d.name}` : d.name} part={d} />)}
                {r.inStock ? (
                  <div className="rounded-[10px] bg-band px-3 py-2">
                    <p className="text-[14px] text-ink-2">جاهز في المخزن</p>
                    <p className="num">{r.inStock} قطعة</p>
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
