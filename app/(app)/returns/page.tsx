import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { listReturns } from "@/domain/queries/returns";
import { RETURN_REASON_AR, RETURN_REASONS } from "@/domain/returns/labels";
import type { ReturnReason } from "@/lib/generated/prisma/enums";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { ReturnCard } from "@/components/domain/return-card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const metadata = { title: "المرتجعات" };

/** C6 list and drill-down (CEO card): filter by status, reason, model; month by default. */
export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ reason?: string; model?: string; pending?: string; all?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "return.view");
  const sp = await searchParams;
  const reason = RETURN_REASONS.includes(sp.reason as ReturnReason) ? (sp.reason as ReturnReason) : undefined;
  const rows = await listReturns(actor, {
    reason,
    modelId: sp.model,
    status: sp.pending ? "PENDING_DECISION" : undefined,
    month: !sp.all && !sp.pending,
  });
  const chip = (href: string, label: string, active: boolean) => (
    <Link href={href} className={cn("rounded-full border px-3 py-1.5 text-[15px]", active ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader
        title="المرتجعات"
        subtitle={sp.pending ? "مستنية قرار" : sp.all ? "كل المرتجعات" : "الشهر ده"}
        action={can(actor, "return.record") ? <Button asChild variant="primary"><Link href="/returns/new">مرتجع من عميل</Link></Button> : undefined}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {chip("/returns", "الشهر ده", !sp.all && !sp.pending && !reason && !sp.model)}
        {chip("/returns?pending=1", "مستنية قرار", !!sp.pending)}
        {chip("/returns?all=1", "الكل", !!sp.all && !reason)}
        {RETURN_REASONS.map((r) => (
          <span key={r}>{chip(`/returns?reason=${r}`, RETURN_REASON_AR[r], reason === r)}</span>
        ))}
      </div>
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id}>
              <ReturnCard r={r} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="مفيش مرتجعات هنا" />
      )}
    </>
  );
}
