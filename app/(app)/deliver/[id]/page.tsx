import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { getContract } from "@/domain/queries/contracts";
import { isDomainError } from "@/domain/core/errors";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { deliveryPlan, type DeliveryPlan } from "@/domain/contracts/delivery";
import { contractState } from "@/domain/contracts/readiness";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge } from "@/components/domain/status-badge";
import { DeliverScanner } from "./scanner";
import { getSettings } from "@/domain/core/settings";
import { contractDeliveries, unitPlaces } from "@/domain/queries/places";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "تسليم عقد" };

export default async function DeliverPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const labels = await labelsEnabled(prisma);
  assertCan(actor, "delivery.deliver");
  const { id } = await params;
  let c;
  try {
    c = await getContract(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  // D3: the delivery opens only for a ready contract (or the branch manager's exception);
  // otherwise it is refused with the exact missing parts.
  let plan: DeliveryPlan | null = null;
  let refusal: string | null = null;
  if (c.status === "OPEN") {
    try {
      plan = await deliveryPlan(prisma, actor, id);
    } catch (e) {
      if (!isDomainError(e)) throw e;
      refusal = e.message;
    }
  }
  // DECISIONS 106: each piece's bay and missing parts; who hands over and who carries it.
  const places = plan ? await unitPlaces(plan.units.map((u) => u.unitId)) : new Map();
  const { deliveryStaff, shippers } = await getSettings(prisma);
  const handovers = await contractDeliveries(id);
  const state = refusal?.startsWith("العقد لسه مش جاهز") ? await contractState(prisma, id) : null;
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
          {plan ? (
            <>
              <p className="mb-3 text-[15px] text-ink-2">
                {plan.approvalId ? "تسليم جزئي بموافقة مدير الفرع" : "العقد جاهز كله"} —{" "}
                {plan.others.length ? `سلّم القطع اللي في ${plan.locationName} (${plan.units.length})` : `كل القطع في ${plan.locationName}`}. {labels ? "امسح كل قطعة وهي خارجة، وبعدين اضغط سلّم." : "علّم كل قطعة وهي خارجة، وبعدين اضغط سلّم."}
              </p>
              {plan.others.length ? (
                <p className="mb-3 rounded-[10px] border border-sand bg-surface px-3 py-2 text-[15px]" data-testid="delivery-others">
                  الباقي بيتسلّم من مكانه: {plan.others.map((o) => `${o.locationName} (${o.count} قطعة)`).join("، ")}.
                </p>
              ) : null}
              <DeliverScanner
                contractId={c.id}
                units={plan.units.map((u) => ({ unitId: u.unitId, serial: u.serial, piece: u.piece, bin: places.get(u.unitId)?.bin ?? null, parts: (places.get(u.unitId)?.parts ?? []).map((p: { note: string }) => p.note) }))}
                partial={!!plan.approvalId}
                outside={plan.outside}
                staff={deliveryStaff}
                shippers={shippers}
              />
            </>
          ) : refusal ? (
            <div role="alert" className="rounded-[10px] border border-danger bg-danger-tint px-4 py-3 text-danger">
              <p className="font-bold">{refusal.split(" — ")[0]}</p>
              {state?.waits.length ? (
                <ul className="mt-2 list-disc ps-5">
                  {state.waits.map((w) => <li key={w}>{w}</li>)}
                </ul>
              ) : (
                <p className="mt-1">{refusal}</p>
              )}
            </div>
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
          {handovers.length ? (
            <Section title="اتسلّم قبل كده">
              <ul className="space-y-1 text-[15px]" data-testid="handovers">
                {handovers.map((h) => (
                  <li key={h.id}>
                    {formatDateTime(h.at)} — {h.units} قطعة من {h.place}
                    {h.handedBy ? ` — سلّمها ${h.handedBy}` : ""}
                    {h.shippedBy ? ` — شحن ${h.shippedBy}` : ""}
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
