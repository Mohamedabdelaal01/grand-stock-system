import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { warehouseFeed } from "@/domain/queries/ops";
import { EmptyState, PageHeader, Section, Code, Stat } from "@/components/domain/page";
import { PurposeBadge, ToneBadge, UrgentBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { formatDate, formatDay, formatNumber, isoDay, timeAgo } from "@/lib/format";
import { cairoToday } from "@/domain/contracts/dates";
import { cn } from "@/lib/utils";
import { actsAs } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { binsOverview, openMissingPartsCount } from "@/domain/queries/places";
import { outsideOnTheWay } from "@/domain/contracts/outside";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { outsideArrivedAction } from "@/app/actions/production";

export const metadata = { title: "المخزن" };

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
  const today = cairoToday();
  const labels = await labelsEnabled(prisma);
  // DECISIONS 106: pieces with no bay yet, and parts still missing from pieces here.
  const [bins, missingParts, outsideAll] = await Promise.all([binsOverview(), openMissingPartsCount(actor), outsideOnTheWay(actor)]);
  // Owner 2026-12-21: «تصنيع» lines the factory finished (or the supplier sent): «وصل المخزن».
  const outsideComing = outsideAll.filter((o) => o.finished);
  const nothing = !outsideComing.length && !f.ready.length && !f.fromSuppliers.length && !f.dispatched.length && !f.drafts.length && !f.toApprove.length && !(labels && f.labels) && !f.readyContracts && !f.waiting.length;
  return (
    <>
      <PageHeader
        title="المخزن"
        subtitle="اللي مستنيك النهارده"
        action={<Button asChild variant="primary"><Link href="/deliver">سلّم لعميل</Link></Button>}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="جاي من الموردين" value={formatNumber(f.fromSuppliers.length)} href="#suppliers" />
        {outsideComing.length ? <Stat label="تصنيع خاص جاي" value={formatNumber(outsideComing.length)} href="#outside-coming" /> : null}
        <Stat label="جاهز في المصنع" value={formatNumber(f.ready.length)} href="#ready" />
        <Stat label="عقود جاهزة للتسليم" value={formatNumber(f.readyContracts)} href="/deliver" />
        {labels ? <Stat label="ملصقات مستنية طباعة" value={formatNumber(f.labels)} href="/labels" /> : <Stat label="تحويلات جاية للمخزن" value={formatNumber(f.dispatched.length)} href="/transfers" />}
        <Stat label="قطع تالفة في المخزن" value={formatNumber(f.damaged)} href="/units?status=DAMAGED" />
        <Stat label="قطع من غير باكية" value={formatNumber(bins.none)} href="/warehouse/bins?bin=__none" />
        <Stat label="أجزاء ناقصة" value={formatNumber(missingParts)} href="/warehouse/parts" />
      </div>

      {nothing ? <EmptyState title="مفيش حاجة مستنياك دلوقتي" hint="أول ما المصنع يخلّص طلب أو تحويل يوصل هيظهر هنا." /> : null}

      {outsideComing.length ? (
        <Section title={`تصنيع خاص جاي للمخزن (${outsideComing.length})`}>
          <p className="mb-2 text-[15px] text-ink-2">خارج السيستم: من غير عدّ ولا سيريال. أول ما يوصل دوس «وصل المخزن»، والعقد ما بيبقاش جاهز غير بعدها.</p>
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

      {f.waiting.length ? (
        <Section title={`عقود مستنية اكتمال (${f.waiting.length})`}>
          <p className="mb-2 text-[15px] text-ink-2">القطع دي متسكّنة ومستنية باقي العقد — العميل بيستلم العقد كامل مرة واحدة.</p>
          <ul id="waiting" className="space-y-2">
            {f.waiting.map((w) => (
              <li key={w.id}>
                <Link href={`/contracts/${w.id}`} className="block rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">عقد <Code>{w.contractNumber}</Code> — {w.branch}</span>
                    <span className="num text-ink-2">جاهز {w.reserved} من {w.owed}</span>
                  </div>
                  <ul className="mt-1 text-[15px] text-ink-2">
                    {w.waits.map((x) => <li key={x}>{x}</li>)}
                  </ul>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {f.fromSuppliers.length ? (
        <Section title={`جايلي من موردين الانتريهات (${formatNumber(f.fromSuppliers.length)})`}>
          <p className="mb-2 text-[15px] text-ink-2">المورد بيبعتها على المخزن على طول. اللي مدير الانتريهات قال إن المورد بعته فوق: لما العربية توصل افتحه وسجّل الاستلام. اللي لسه عند المورد مستني منه «المورد بعته».</p>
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
          <ul className="space-y-2" data-testid="supplier-list">
            {supplierRows.map((r) => {
              const expected = r.expectedReadyDate ? isoDay(r.expectedReadyDate) : null;
              return (
                <li key={r.id}>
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
            })}
          </ul>
        </Section>
      ) : null}

      {f.ready.length ? (
        <Section title="جاهز في المصنع ومستني استلام">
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
                    <Code>{r.code}</Code> — {r.branch.nameAr} —{" "}
                    جاهز {r.readyAt ? timeAgo(r.readyAt) : ""}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {f.dispatched.length ? (
        <Section title="تحويلات جاية للمخزن">
          <ul className="space-y-2">
            {f.dispatched.map((t) => (
              <li key={t.id}>
                <Link href={`/transfers/${t.id}`} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  <span><Code>{t.code}</Code> من {t.fromLocation.nameAr}</span>
                  <span className="text-ink-2">{formatNumber(t._count.items)} قطعة — استلمها من صفحة التحويل</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {f.drafts.length ? (
        <Section title="تحويلات لسه ما اتبعتتش" action={<Button asChild size="sm"><Link href="/transfers/new">تحويل جديد</Link></Button>}>
          <ul className="space-y-2">
            {f.drafts.map((t) => (
              <li key={t.id}>
                <Link href={`/transfers/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  <span><Code>{t.code}</Code> {t.fromLocation.nameAr} ← {t.toLocation.nameAr}</span>
                  <span className="text-ink-2">{formatNumber(t._count.items)} قطعة</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {f.toApprove.length ? (
        <Section title="جرد مستني اعتمادك">
          <ul className="space-y-2">
            {f.toApprove.map((s) => (
              <li key={s.id}>
                <Link href={`/counts/${s.id}`} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  <span><Code>{s.code}</Code> — {s.location.nameAr}</span>
                  <span className="text-ink-2">{s.submittedAt ? timeAgo(s.submittedAt) : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
