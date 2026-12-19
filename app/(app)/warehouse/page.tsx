import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { warehouseFeed } from "@/domain/queries/ops";
import { EmptyState, PageHeader, Section, Code, Stat } from "@/components/domain/page";
import { PurposeBadge, UrgentBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { formatNumber, timeAgo } from "@/lib/format";
import { actsAs } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";

export const metadata = { title: "المخزن" };

export default async function WarehousePage() {
  const actor = await requireActor();
  if (actor.role !== "WAREHOUSE_MANAGER" && !actsAs(actor, "production.receive", "WAREHOUSE_MANAGER")) redirect("/");
  const f = await warehouseFeed();
  const labels = await labelsEnabled(prisma);
  const nothing = !f.ready.length && !f.dispatched.length && !f.drafts.length && !f.toApprove.length && !(labels && f.labels) && !f.readyContracts && !f.waiting.length;
  return (
    <>
      <PageHeader
        title="المخزن"
        subtitle="اللي مستنيك النهارده"
        action={<Button asChild variant="primary"><Link href="/deliver">سلّم لعميل</Link></Button>}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="مستني استلام" value={formatNumber(f.ready.length)} href="#ready" />
        <Stat label="عقود جاهزة للتسليم" value={formatNumber(f.readyContracts)} href="/deliver" />
        {labels ? <Stat label="ملصقات مستنية طباعة" value={formatNumber(f.labels)} href="/labels" /> : <Stat label="تحويلات جاية للمخزن" value={formatNumber(f.dispatched.length)} href="/transfers" />}
        <Stat label="قطع تالفة في المخزن" value={formatNumber(f.damaged)} href="/units?status=DAMAGED" />
      </div>

      {nothing ? <EmptyState title="مفيش حاجة مستنياك دلوقتي" hint="أول ما المصنع يخلّص طلب أو تحويل يوصل هيظهر هنا." /> : null}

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

      {f.ready.length ? (
        <Section title="مستني استلام من المصنع أو المورد">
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
                    {r.supplierOrderedAt ? `اتطلب من ${r.supplier ?? "المورد"} ${timeAgo(r.supplierOrderedAt)}` : `جاهز ${r.readyAt ? timeAgo(r.readyAt) : ""}`}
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
