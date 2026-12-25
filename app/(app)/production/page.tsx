import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan, can } from "@/lib/permissions";
import { listProduction } from "@/domain/queries/production";
import { outsideRequests, type FactoryOutsideRow } from "@/domain/contracts/outside";
import { formatSets } from "@/domain/factory/capacity";
import { EmptyState, PageHeader, Section } from "@/components/domain/page";
import { ProductionRow } from "@/components/domain/production-row";
import { ToneBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "طلبات التصنيع" };

/**
 * Owner 2026-12-21: «طلبات التصنيع» split in two — «طلبات الاستاندر» (production requests) and
 * «طلبات المخصوص» (the contracts' «تصنيع» lines, made by the old system), each with its contract.
 */
export default async function ProductionListPage({ searchParams }: { searchParams: Promise<{ branch?: string; model?: string; kind?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "production.view");
  const canNew = actsAs(actor, "production.create", "BRANCH_MANAGER");
  const sp = await searchParams;
  const special = sp.kind === "outside";
  const [rows, outside] = await Promise.all([listProduction(actor, { branchId: sp.branch || undefined, modelId: sp.model || undefined }), outsideRequests(actor)]);
  const filtered = !!(sp.branch || sp.model);
  const open = rows.filter((r) => ["NEW", "IN_PROGRESS", "READY"].includes(r.status));
  const closed = rows.filter((r) => !["NEW", "IN_PROGRESS", "READY"].includes(r.status)).reverse().slice(0, 50);
  const outsideOpen = outside.filter((o) => o.open);
  const outsideClosed = outside.filter((o) => !o.open);
  const linkContract = can(actor, "contract.view");
  const tabs = [
    { label: "طلبات الاستاندر", count: open.length, href: "/production", on: !special },
    { label: "طلبات المخصوص", count: outsideOpen.length, href: "/production?kind=outside", on: special },
  ];
  return (
    <>
      <PageHeader
        title="طلبات التصنيع"
        subtitle={filtered && !special ? <Link href="/production" className="underline underline-offset-4">فيه فلتر — اعرض الكل</Link> : undefined}
        action={canNew ? <Button asChild variant="primary"><Link href="/production/new">طلب تصنيع جديد</Link></Button> : undefined}
      />
      <nav aria-label="نوع الطلبات" className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={t.on ? "page" : undefined}
            className={cn("inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[15px]", t.on ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2")}
          >
            {t.label}
            <span className={cn("num rounded-full px-2 text-[14px]", t.on ? "bg-surface/20" : "bg-band")}>{t.count}</span>
          </Link>
        ))}
      </nav>
      {special ? (
        <>
          <p className="mb-3 text-[15px] text-ink-2">«تصنيع» في العقود: بيتعمل ويتسلّم من السيستم القديم، والسيستم بيحسبه في طاقة المصنع والموردين.</p>
          <Section title={`الشغالة (${outsideOpen.length})`}>
            {outsideOpen.length === 0 ? (
              <EmptyState title="مفيش طلبات مخصوص شغالة" />
            ) : (
              <ul className="space-y-2" data-testid="outside-requests">{outsideOpen.map((o) => <li key={o.id}><OutsideRow o={o} link={linkContract} /></li>)}</ul>
            )}
          </Section>
          {outsideClosed.length ? (
            <Section title="اللي خلصت (آخر 30 يوم)">
              <ul className="space-y-2">{outsideClosed.map((o) => <li key={o.id}><OutsideRow o={o} link={linkContract} /></li>)}</ul>
            </Section>
          ) : null}
        </>
      ) : (
        <>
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
      )}
    </>
  );
}

function OutsideRow({ o, link }: { o: FactoryOutsideRow; link: boolean }) {
  const body = (
    <>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">
          عقد <bdi dir="ltr" className="num">{o.contractNumber}</bdi> — {o.category} تصنيع
        </p>
        <ToneBadge tone={o.open ? "prod" : "done"}>{o.statusText}</ToneBadge>
      </div>
      <p className="text-[15px]">{o.what}</p>
      <p className="text-[15px]">{o.note}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-ink-2">
        <span>{o.branch}</span>
        <span>{o.divisionName}</span>
        <span>
          <span className="num">{formatSets(o.sets)}</span> طقم من الطاقة
        </span>
        {o.promised ? <span>ميعاد العميل {formatDay(o.promised)}</span> : null}
      </div>
    </>
  );
  return link ? (
    <Link href={`/contracts/${o.contractId}`} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
      {body}
    </Link>
  ) : (
    <div className="rounded-[10px] border border-sand bg-surface px-4 py-3">{body}</div>
  );
}
