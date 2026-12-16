import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { listProduction } from "@/domain/queries/production";
import { EmptyState, PageHeader, Section } from "@/components/domain/page";
import { ProductionRow } from "@/components/domain/production-row";
import { Button } from "@/components/ui/button";

export const metadata = { title: "طلبات التصنيع" };

export default async function ProductionListPage({ searchParams }: { searchParams: Promise<{ branch?: string; model?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "production.view");
  const canNew = actsAs(actor, "production.create", "BRANCH_MANAGER");
  const sp = await searchParams;
  const rows = await listProduction(actor, { branchId: sp.branch || undefined, modelId: sp.model || undefined });
  const filtered = !!(sp.branch || sp.model);
  const open = rows.filter((r) => ["NEW", "IN_PROGRESS", "READY"].includes(r.status));
  const closed = rows.filter((r) => !["NEW", "IN_PROGRESS", "READY"].includes(r.status)).reverse().slice(0, 50);
  return (
    <>
      <PageHeader
        title="طلبات التصنيع"
        subtitle={filtered ? <Link href="/production" className="underline underline-offset-4">فيه فلتر — اعرض الكل</Link> : undefined}
        action={canNew ? <Button asChild variant="primary"><Link href="/production/new">طلب تصنيع جديد</Link></Button> : undefined}
      />
      <Section title={`الشغالة (${open.length})`}>
        {open.length === 0 ? (
          <EmptyState title="مفيش طلبات شغالة" hint={canNew ? "اعمل طلب من النواقص في (المطلوب مني) أو من زرار (طلب تصنيع جديد)." : undefined} />
        ) : (
          <ul className="space-y-2">{open.map((r) => <li key={r.id}><ProductionRow r={r} /></li>)}</ul>
        )}
      </Section>
      {closed.length ? (
        <Section title="اللي خلصت أو اتلغت">
          <ul className="space-y-2">{closed.map((r) => <li key={r.id}><ProductionRow r={r} /></li>)}</ul>
        </Section>
      ) : null}
    </>
  );
}
