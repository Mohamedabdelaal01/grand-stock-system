import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { getContract } from "@/domain/queries/contracts";
import { contractDeliveryUnits } from "@/domain/queries/units";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge, UnitStatusBadge } from "@/components/domain/status-badge";
import { DeliverScanner } from "./scanner";

export const metadata = { title: "تسليم بالمسح" };

export default async function DeliverPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "delivery.deliver");
  const { id } = await params;
  let c;
  try {
    c = await getContract(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const units = await contractDeliveryUnits(actor, id);
  const mine = units.filter((u) => u.deliverable);
  const others = units.filter((u) => !u.deliverable);
  const delivered = c.pieces.reduce((s, p) => s + p.segments.filter((x) => x.kind === "delivered").reduce((a, x) => a + x.qty, 0), 0);
  const required = c.pieces.reduce((s, p) => s + p.qtyRequired, 0);
  return (
    <>
      <PageHeader
        back={{ href: "/deliver", label: "كل العقود" }}
        title={<>تسليم عقد <Code>{c.contractNumber}</Code></>}
        subtitle={<span className="flex flex-wrap items-center gap-2">{c.customerName} — {c.branch.nameAr} <ContractBadge status={c.status} /></span>}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          {c.status === "OPEN" ? (
            <DeliverScanner contractId={c.id} />
          ) : (
            <p className="rounded-[10px] bg-success-tint px-4 py-3 font-bold text-success" role="status">
              العقد ده اتقفل ({delivered} من {required} قطعة اتسلّمت).
            </p>
          )}
        </div>
        <div>
          <Section title={`التقدم: ${delivered} من ${required}`}>
            <ContractProgress pieces={c.pieces} />
          </Section>
          <Section title={`قطع تسلّمها انت (${mine.length})`}>
            {mine.length ? (
              <ul className="space-y-1">
                {mine.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <span><Code>{u.serial}</Code> {u.name}</span>
                    <span className="text-[15px] text-ink-2">{u.location}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-2">مفيش قطع متسكّنة في مكانك على العقد ده.</p>
            )}
          </Section>
          {others.length ? (
            <Section title="قطع في أماكن تانية">
              <ul className="space-y-1">
                {others.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2 text-ink-2">
                    <span><Code>{u.serial}</Code> {u.name}</span>
                    <span className="flex items-center gap-2 text-[15px]">{u.location} <UnitStatusBadge status={u.status} commitment={u.commitment} /></span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
}
