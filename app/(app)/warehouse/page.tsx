import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { warehouseFeed } from "@/domain/queries/ops";
import { EmptyState, Fold, PageHeader, Section, Code } from "@/components/domain/page";
import { PurposeBadge, ToneBadge, UrgentBadge } from "@/components/domain/status-badge";
import { formatDate, formatDay, formatNumber, isoDay, timeAgo } from "@/lib/format";
import { cairoToday } from "@/domain/contracts/dates";
import { cn } from "@/lib/utils";
import { actsAs } from "@/lib/permissions";
import { outsideOnTheWay } from "@/domain/contracts/outside";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { outsideArrivedAction } from "@/app/actions/production";

export const metadata = { title: "استلام بضاعة" };

type SupplierRequest = Awaited<ReturnType<typeof warehouseFeed>>["fromSuppliers"][number];

/** DECISIONS 104: one upholstery request on its way from a supplier. */
function SupplierRow({ r }: { r: SupplierRequest }) {
  const today = cairoToday();
  const expected = r.expectedReadyDate ? isoDay(r.expectedReadyDate) : null;
  return (
    <li>
      <Link href={`/production/${r.id}`} className="block rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold">{r.variant.model.nameAr} — {r.variant.finish.nameAr}</span>
          <span className="flex gap-1">
            {r.status === "READY" ? <ToneBadge tone="free">المورد بعته — سجّل الاستلام</ToneBadge> : <ToneBadge tone="prod">لسه عند المورد</ToneBadge>}
            {r.priority === "URGENT" ? <UrgentBadge /> : null}
            <PurposeBadge purpose={r.purpose} contractNumber={r.contract?.contractNumber} />
          </span>
        </div>
        <p className="text-[15px]">{r.lines.map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty - l.qtyReceived}`).join("، ")}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-[15px] text-ink-2">
          <span>بيتصنع عند <b className="text-ink">{r.supplier ?? "المورد"}</b></span>
          <span>— اتطلب {r.supplierOrderedAt ? formatDate(r.supplierOrderedAt) : ""}</span>
          {r.status === "READY" && r.readyAt ? <span>— بعته {timeAgo(r.readyAt)}</span> : null}
          {r.status !== "READY" && expected ? (
            expected < today ? <ToneBadge tone="damaged">كان متوقع {formatDay(expected)}</ToneBadge> : <span>— متوقع يوصل {formatDay(expected)}</span>
          ) : null}
        </p>
        <p className="text-[15px] text-ink-2"><Code>{r.code}</Code> — {r.branch.nameAr} — رايح لـ {r.destination.nameAr}</p>
      </Link>
    </li>
  );
}

export default async function WarehousePage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const actor = await requireActor();
  if (actor.role !== "WAREHOUSE_MANAGER" && !actsAs(actor, "production.receive", "WAREHOUSE_MANAGER")) redirect("/");
  const f = await warehouseFeed();
  const sp = await searchParams;
  // DECISIONS 104: what the upholstery suppliers are making for us, filtered by supplier.
  const supplierCounts = new Map<string, number>();
  for (const r of f.fromSuppliers) supplierCounts.set(r.supplier ?? "—", (supplierCounts.get(r.supplier ?? "—") ?? 0) + 1);
  const supplierPick = sp.supplier && supplierCounts.has(sp.supplier) ? sp.supplier : null;
  const supplierRows = supplierPick ? f.fromSuppliers.filter((r) => (r.supplier ?? "—") === supplierPick) : f.fromSuppliers;
  const sent = supplierRows.filter((r) => r.status === "READY");
  const making = supplierRows.filter((r) => r.status !== "READY");
  // Owner 2026-12-21: «تصنيع» lines the factory finished (or the supplier sent): «وصل المخزن».
  const outsideComing = (await outsideOnTheWay(actor)).filter((o) => o.finished);
  // DECISIONS 123: only what is received here. Deliveries, transfers out, counts and labels that wait
  // for the manager are on the home page, each with its own page.
  const nothing = !outsideComing.length && !f.ready.length && !f.fromSuppliers.length && !f.dispatched.length;
  return (
    <>
      <PageHeader
        title="استلام بضاعة"
        subtitle="وصلت عربية؟ افتح الطلب بتاعها واكتب استلمت كام."
      />
      {nothing ? <EmptyState title="مفيش بضاعة جاية دلوقتي" hint="أول ما المصنع يخلّص طلب، أو مورد يبعت، أو فرع ينقل لك قطع، هتلاقيها هنا." /> : null}

      {f.ready.length ? (
        <Section title={`خلص في المصنع (${formatNumber(f.ready.length)})`}>
          <ul id="ready" className="space-y-2">
            {f.ready.map((r) => (
              <li key={r.id}>
                <Link href={`/production/${r.id}`} className="block rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">{r.variant.model.nameAr} — {r.variant.finish.nameAr}</span>
                    <span className="flex gap-1">
                      {r.priority === "URGENT" ? <UrgentBadge /> : null}
                      <PurposeBadge purpose={r.purpose} contractNumber={r.contract?.contractNumber} />
                    </span>
                  </div>
                  <p className="text-[15px] text-ink-2">
                    {r.branch.nameAr} — خلص {r.readyAt ? timeAgo(r.readyAt) : ""} — <Code>{r.code}</Code>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {outsideComing.length ? (
        <Section title={`تصنيع خاص جاي للمخزن (${outsideComing.length})`}>
          <p className="mb-2 text-[15px] text-ink-2">أول ما يوصل دوس «وصل المخزن». العقد مش هيبقى جاهز غير بعدها.</p>
          <ul id="outside-coming" className="space-y-2" data-testid="outside-coming">
            {outsideComing.map((o) => (
              <li key={o.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-testid={`outside-coming-${o.contractNumber}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/contracts/${o.contractId}`} className="font-bold underline-offset-4 hover:underline">
                    عقد <Code>{o.contractNumber}</Code> — {o.branch}
                  </Link>
                  <ToneBadge tone="free">{o.from === "المصنع" ? "المصنع خلّصه" : `${o.from} بعته`}</ToneBadge>
                </div>
                <p className="text-[15px]">{o.label}</p>
                <p className="text-[15px] text-ink-2">
                  {o.note}
                  {o.promised ? <> — ميعاد العميل {formatDay(o.promised)}</> : null}
                </p>
                <div className="mt-2">
                  <ConfirmAction
                    label="وصل المخزن"
                    variant="primary"
                    size="sm"
                    title="وصل المخزن؟"
                    description={o.label}
                    confirmLabel="وصل"
                    action={outsideArrivedAction}
                    payload={{ itemId: o.id }}
                    success="اتسجّل إنه وصل المخزن"
                  />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {f.dispatched.length ? (
        <Section title={`جاي من الفروع (${formatNumber(f.dispatched.length)})`}>
          <ul className="space-y-2">
            {f.dispatched.map((t) => (
              <li key={t.id}>
                <Link href={`/transfers/${t.id}`} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  <span><Code>{t.code}</Code> من {t.fromLocation.nameAr}</span>
                  <span className="text-ink-2">{formatNumber(t._count.items)} قطعة — افتح واستلم</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {f.fromSuppliers.length ? (
        <Section title={`من موردين الانتريهات (${formatNumber(f.fromSuppliers.length)})`}>
          <nav id="suppliers" aria-label="المورد" className="mb-3 flex flex-wrap gap-2">
            {[{ name: null as string | null, count: f.fromSuppliers.length }, ...[...supplierCounts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))].map((x) => (
              <Link
                key={x.name ?? "all"}
                href={x.name ? `/warehouse?supplier=${encodeURIComponent(x.name)}#suppliers` : "/warehouse#suppliers"}
                aria-current={supplierPick === x.name ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[15px]",
                  supplierPick === x.name ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2",
                )}
              >
                {x.name ?? "كل الموردين"} <span className="num">{formatNumber(x.count)}</span>
              </Link>
            ))}
          </nav>
          <div data-testid="supplier-list">
            {sent.length ? (
              <ul className="mb-3 space-y-2">{sent.map((r) => <SupplierRow key={r.id} r={r} />)}</ul>
            ) : (
              <p className="mb-3 rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-4 text-center text-ink-2">مفيش حاجة في الطريق دلوقتي. أول ما مورد يبعت هتلاقيها هنا.</p>
            )}
            {making.length ? (
              <Fold key={sp.supplier ?? ""} title="لسه بيتصنع عند الموردين" count={making.length} open={!!sp.supplier}>
                <ul className="space-y-2">{making.map((r) => <SupplierRow key={r.id} r={r} />)}</ul>
              </Fold>
            ) : null}
          </div>
        </Section>
      ) : null}
    </>
  );
}
