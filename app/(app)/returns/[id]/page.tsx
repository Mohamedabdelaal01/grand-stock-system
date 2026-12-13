import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { getReturn } from "@/domain/queries/returns";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ReturnCard } from "@/components/domain/return-card";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { Button } from "@/components/ui/button";
import { decideReturnAction } from "@/app/actions/returns";

export const metadata = { title: "مرتجع" };

export default async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let r;
  try {
    r = await getReturn(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const canDecide = r.status === "PENDING_DECISION" && can(actor, "return.decide") && actor.locationId === r.branchId;
  return (
    <>
      <PageHeader
        back={r.contract ? { href: `/contracts/${r.contract.id}`, label: "العقد" } : { href: "/quality", label: "الجودة" }}
        title={
          <>
            مرتجع <Code>{r.code}</Code>
          </>
        }
        subtitle={r.contract ? `${r.contract.customerName} — ${r.branchName}` : undefined}
        action={r.contract ? <Button asChild><Link href={`/contracts/${r.contract.id}`}>افتح العقد</Link></Button> : undefined}
      />
      <ReturnCard r={r} link={false} />
      {canDecide ? (
        <Section title="القرار" className="mt-5">
          <p className="mb-3 text-ink-2">القطعة الراجعة هتطلع من المتسلّم. لو العميل عايز بديل، القطعة هتظهر ناقصة على العقد وتقدر تسكّنها من المخزون أو تطلب تصنيعها.</p>
          <div className="flex flex-wrap gap-2">
            <ConfirmAction
              label="العميل عايز بديل"
              variant="primary"
              title="العميل عايز بديل؟"
              description="القطعة هترجع ناقصة على العقد، ولو العقد كان اتسلّم هيرجع مفتوح."
              confirmLabel="بديل"
              reason="required"
              action={decideReturnAction}
              payload={{ returnId: r.id, decision: "REPLACEMENT" }}
              success="اتسجل القرار — القطعة بقت ناقصة على العقد"
            />
            <ConfirmAction
              label="من غير بديل"
              title="من غير بديل؟"
              description="القطعة هتتشال من العقد."
              confirmLabel="من غير بديل"
              confirmVariant="secondary"
              reason="required"
              action={decideReturnAction}
              payload={{ returnId: r.id, decision: "NO_REPLACEMENT" }}
              success="اتسجل القرار"
            />
          </div>
        </Section>
      ) : null}
    </>
  );
}
