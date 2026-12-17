import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { inboxItems } from "@/domain/queries/inbox";
import { expireOverdueFor } from "@/domain/contracts/service";
import { EmptyState, PageHeader, Section, Code } from "@/components/domain/page";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { ToneBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { acceptOfferAction, decideFarContractAction, decideReservationAction, dismissOfferAction, sendShortagesAction } from "@/app/actions/contracts";
import { dayLabel } from "@/domain/contracts/dates";
import { countdown, formatDate, timeAgo } from "@/lib/format";
import { PendingSignups } from "@/components/domain/pending-signups";
import { canUseInbox } from "@/lib/permissions";

export const metadata = { title: "المطلوب مني" };

export default async function InboxPage() {
  const actor = await requireActor();
  if (!canUseInbox(actor) || !actor.locationId) redirect("/");
  await expireOverdueFor(actor, actor.locationId);
  const i = await inboxItems(actor.id, actor.locationId);
  const total = i.holds.length + i.returns.length + i.shortages.length + i.offers.length + i.transfers.length + i.aging.length + i.signups.length + i.far.length;
  return (
    <>
      <PageHeader title="المطلوب مني" subtitle={total ? `${total} حاجة مستنياك` : undefined} action={<Button asChild variant="primary"><Link href="/production/new">طلب تصنيع جديد</Link></Button>} />
      {total === 0 ? <EmptyState title="مفيش حاجة مستنياك دلوقتي" hint="أول ما سيلز يسجل عقد أو قطعة تفضى هتظهر هنا." /> : null}

      <PendingSignups users={i.signups} />

      {i.holds.length ? (
        <Section title="حجوزات مستنية موافقتك">
          <ul className="space-y-2">
            {i.holds.map((h) =>
              h.approverLocationId === actor.locationId ? (
                <li key={h.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-testid="borrow-request">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">{h.branch.nameAr} عايز الطقم المعروض عندك</p>
                    <ToneBadge tone="held">{countdown(h.holdExpiresAt)}</ToneBadge>
                  </div>
                  <p className="text-[15px] text-ink-2">
                    عقد <Code>{h.contract.contractNumber}</Code> — {h.salesName} — المخزن مفيهوش الطقم ده
                  </p>
                  <ul className="mt-1 text-[15px]">
                    {h.allocations.map((a) => (
                      <li key={a.id}>
                        <Code>{a.unit.serial}</Code> {a.unit.pieceSku.pieceType.nameAr} {a.unit.pieceSku.variant.model.nameAr} {a.unit.pieceSku.variant.finish.nameAr}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <ConfirmAction label="وافق" variant="primary" title="تدي الطقم المعروض؟" description={`${h.allocations.length} قطعة هتتحجز على عقد ${h.contract.contractNumber}، وهيتعمل تحويل لـ${h.branch.nameAr} تبعته`} confirmLabel="وافق" action={decideReservationAction} payload={{ reservationId: h.id, approve: true }} success="اتحجز — ابعت التحويل" />
                    <ConfirmAction label="ارفض" variant="danger" title="مش هتدي الطقم؟" description="الطقم هيفضل معروض عندك، والفرع التاني هيعرف السبب" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideReservationAction} payload={{ reservationId: h.id, approve: false }} success="اترفض" />
                  </div>
                </li>
              ) : (
              <li key={h.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/contracts/${h.contractId}`} className="font-bold underline-offset-4 hover:underline">
                    عقد <Code>{h.contract.contractNumber}</Code> — {h.contract.customerName}
                  </Link>
                  <ToneBadge tone="held">{countdown(h.holdExpiresAt)}</ToneBadge>
                </div>
                <p className="text-[15px] text-ink-2">
                  {h.salesName} — {h.allocations.length} قطعة ممسوكة
                </p>
                <ul className="mt-1 text-[15px]">
                  {h.allocations.map((a) => (
                    <li key={a.id}>
                      <Code>{a.unit.serial}</Code> {a.unit.pieceSku.pieceType.nameAr} {a.unit.pieceSku.variant.model.nameAr} {a.unit.pieceSku.variant.finish.nameAr} — {a.unit.location.nameAr}
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap gap-2">
                  <ConfirmAction label="وافق" variant="primary" title="توافق على الحجز؟" description={`${h.allocations.length} قطعة هتتسكّن على العقد ${h.contract.contractNumber}، واللي ناقص هيروح المصنع أوتوماتيك`} confirmLabel="وافق" action={decideReservationAction} payload={{ reservationId: h.id, approve: true }} success="اتسكّنت على العقد" />
                  <ConfirmAction label="ارفض" variant="danger" title="ترفض الحجز؟" description="القطع هترجع متاحة" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideReservationAction} payload={{ reservationId: h.id, approve: false }} success="اترفض" />
                </div>
              </li>
              ),
            )}
          </ul>
        </Section>
      ) : null}

      {i.far.length ? (
        <Section title="عقود تسليمها بعيد مستنية موافقتك">
          <ul className="space-y-2" data-testid="far-contracts">
            {i.far.map((c) => (
              <li key={c.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3">
                <Link href={`/contracts/${c.id}`} className="font-bold underline-offset-4 hover:underline">
                  عقد <Code>{c.contractNumber}</Code> — {c.customerName}
                </Link>
                <p className="text-[15px] text-ink-2">
                  التسليم {c.promisedDeliveryDate ? dayLabel(c.promisedDeliveryDate) : ""} — مش ماسك حاجة من المخزن. لو وافقت القطع هتتبعت للمصنع، وهتتحجز أوتوماتيك يوم {c.reserveFrom ? dayLabel(c.reserveFrom) : ""}.
                </p>
                <ul className="mt-1 text-[15px]">
                  {c.lines.map((l) => (
                    <li key={l.id}>
                      {l.variant.model.nameAr} {l.variant.finish.nameAr} — {l.kind === "SET" ? "طقم" : "قطعة"} × <span className="num">{l.qty}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap gap-2">
                  <ConfirmAction label="وافق وابعت للمصنع" variant="primary" title="تبعت العقد للمصنع؟" description="هيتعمل طلب تصنيع أوتوماتيك لكل القطع" confirmLabel="ابعت للمصنع" action={decideFarContractAction} payload={{ contractId: c.id, approve: true }} success="اتبعت للمصنع" />
                  <ConfirmAction label="ارفض" variant="danger" title="مش هتبعته للمصنع؟" description="السيلز هيشوف السبب" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideFarContractAction} payload={{ contractId: c.id, approve: false }} success="اترفض" />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {i.returns.length ? (
        <Section title="مرتجعات محتاجة قرار">
          <ul className="space-y-2">
            {i.returns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3">
                <div>
                  <p className="font-bold">
                    عقد <Code>{r.contract.contractNumber}</Code> — {r.contract.customerName}
                  </p>
                  <p className="text-[15px] text-ink-2">
                    <Code>{r.code}</Code> — {r.items.map((x) => x.unit.pieceSku.pieceType.nameAr).join("، ")} — {timeAgo(r.createdAt)}
                  </p>
                </div>
                <Button asChild size="sm" variant="primary">
                  <Link href={`/returns/${r.id}`}>خد قرار</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {i.offers.length ? (
        <Section title="قطع فضيت في المخزن">
          <ul className="space-y-2">
            {i.offers.map(({ offer, unit, line }) => (
              <li key={offer.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3">
                <p className="font-bold">القطعة بقت متاحة في المخزن — تسكّنها على العقد بدل التصنيع؟</p>
                <p className="text-[15px]">
                  <Code>{unit.serial}</Code> {unit.pieceSku.pieceType.nameAr} {unit.pieceSku.variant.model.nameAr} {unit.pieceSku.variant.finish.nameAr} — {unit.location.nameAr}
                </p>
                <p className="text-[15px] text-ink-2">
                  لعقد <Code>{line.request.contract?.contractNumber}</Code> — طلب <Code>{line.request.code}</Code>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <ConfirmAction label="سكّن من المخزون" variant="primary" title="تسكّن القطعة على العقد؟" description="الطلب من المصنع هيقل قطعة (ولو خلص هيتلغى)." confirmLabel="سكّن" action={acceptOfferAction} payload={{ offerId: offer.id }} success="اتسكّنت على العقد" />
                  <ConfirmAction label="لا، خلّي المصنع يعملها" title="تتجاهل العرض ده؟" confirmLabel="تجاهل" confirmVariant="secondary" action={dismissOfferAction} payload={{ offerId: offer.id }} success="تمام" variant="ghost" />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {i.shortages.length ? (
        <Section title="نواقص لسه متبعتتش للمصنع">
          <ul className="space-y-2">
            {i.shortages.map((s) => (
              <li key={`${s.contract_id}:${s.variant_id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3">
                <div>
                  <Link href={`/contracts/${s.contract_id}`} className="font-bold underline-offset-4 hover:underline">
                    عقد <Code>{s.contract_number}</Code> — {s.customer_name}
                  </Link>
                  <p className="text-[15px] text-ink-2">
                    {s.model} {s.finish} — ناقص {s.short} قطعة — {formatDate(s.created_at)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <ConfirmAction label="ابعت النواقص للمصنع" variant="primary" title="تبعت نواقص العقد للمصنع؟" description={`هيتعمل طلب تصنيع أوتوماتيك لكل القطع الناقصة في عقد ${s.contract_number}`} confirmLabel="ابعت" action={sendShortagesAction} payload={{ contractId: s.contract_id }} success="اتبعتت للمصنع" />
                  <Button asChild size="sm">
                    <Link href={`/production/new?contract=${s.contract_id}&variant=${s.variant_id}`}>طلب بملف PDF</Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {i.transfers.length ? (
        <Section title="تحويلات جاية لفرعك">
          <ul className="space-y-2">
            {i.transfers.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-3">
                <span>
                  <Code>{t.code}</Code> من {t.fromLocation.nameAr} — {t.items.length} قطعة — {timeAgo(t.dispatchedAt)}
                </span>
                <Button asChild size="sm" variant="primary">
                  <Link href={`/transfers/${t.id}`}>استلم بالمسح</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {i.aging.length ? (
        <Section title={`حجوزات أقدم من ${i.agingDays} يوم`}>
          <ul className="space-y-2">
            {i.aging.map((r) => (
              <li key={r.id}>
                <Link href={`/contracts/${r.contractId}`} className="block rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2">
                  عقد <Code>{r.contract.contractNumber}</Code> — {r.contract.customerName} — {r.allocations.length} قطعة متسكّنة {timeAgo(r.createdAt)} ولسه ما اتسلّمتش
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
