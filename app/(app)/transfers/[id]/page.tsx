import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { getTransfer } from "@/domain/queries/ops";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ToneBadge, TransferBadge } from "@/components/domain/status-badge";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { Button } from "@/components/ui/button";
import { acceptTransferAction, cancelTransferAction, dispatchTransferAction, finishTransferAction, receiveTransferAllAction, rejectTransferAction } from "@/app/actions/ops";
import { isReceiverOf, isSenderOf } from "@/domain/transfers/service";
import { formatDateTime } from "@/lib/format";
import { REASON_AR } from "../reasons";
import { DraftScanner, ReceiveOne, ReceiveScanner, RemoveItem } from "./client";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { Serial } from "@/components/domain/serial";

export const metadata = { title: "تحويل" };

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "transfer.view");
  const { id } = await params;
  let t;
  try {
    t = await getTransfer(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const manage = isSenderOf(actor, t.fromLocation);
  const isReceiver = isReceiverOf(actor, t.toLocation);
  const approver = can(actor, "transfer.approve");
  const waiting = t.status === "DRAFT" && t.needsAcceptance && !t.acceptedAt;
  const editable = t.status === "DRAFT" && manage && !t.needsAcceptance;
  const received = t.rows.filter((r) => r.received).length;
  const labels = await labelsEnabled(prisma);
  const missing = t.rows.filter((r) => r.missing).length;
  return (
    <>
      <PageHeader
        back={{ href: "/transfers", label: "التحويلات" }}
        title={<>تحويل <Code>{t.code}</Code></>}
        subtitle={<span className="flex flex-wrap items-center gap-2">{t.fromLocation.nameAr} ← {t.toLocation.nameAr} — {REASON_AR[t.reason]} <TransferBadge status={t.status} t={t} /></span>}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {waiting && approver ? (
            <div className="space-y-3 rounded-[10px] border border-sand bg-surface p-4" data-testid="transfer-incoming">
              <p className="font-medium">{t.fromLocation.nameAr} عايز يبعت {t.rows.length} قطعة لـ{t.toLocation.nameAr} — وافق أو ارفض.</p>
              <div className="flex flex-wrap gap-2">
                <ConfirmAction label="وافق" variant="primary" title="توافق على النقل؟"
                  description={`${t.fromLocation.nameAr} هيتبلّغ يبعت القطع، و${t.toLocation.nameAr} يستلمها لما توصل.`}
                  confirmLabel="وافق" action={acceptTransferAction} payload={{ transferId: t.id }} success="وافقت — هيتبلّغوا يبعتوا" />
                <ConfirmAction label="ارفض" variant="ghost" title="ترفض النقل؟" description="القطع هتفضل مكانها، واللي بعتها واللي كان هيستلمها هيتبلّغوا بالسبب."
                  confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required"
                  action={rejectTransferAction} payload={{ transferId: t.id }} success="النقل اترفض" />
              </div>
            </div>
          ) : null}
          {waiting && !approver && isReceiver && !manage ? (
            <p className="rounded-[10px] bg-held-tint px-4 py-3 text-held" role="status">{t.fromLocation.nameAr} عايز يبعتلك {t.rows.length} قطعة — مستني موافقة مدير الشركة، وهيوصلك إشعار.</p>
          ) : null}
          {waiting && manage ? (
            <>
              <p className="rounded-[10px] bg-held-tint px-4 py-3 text-held" role="status">مستني موافقة مدير الشركة — هيوصلك إشعار لما يرد.</p>
              <ConfirmAction label="إلغاء النقل" variant="ghost" title="تلغي النقل؟" description="القطع هتفضل مكانها." confirmLabel="إلغاء النقل" confirmVariant="dangerSolid"
                action={cancelTransferAction} payload={{ transferId: t.id }} success="النقل اتلغى" />
            </>
          ) : null}
          {t.status === "DRAFT" && manage && !waiting ? (
            <>
              {editable && labels ? <DraftScanner transferId={t.id} /> : null}
              {t.needsAcceptance ? <p className="rounded-[10px] bg-success-tint px-4 py-3 text-success" role="status">مدير الشركة وافق — ابعت القطع ودوس &quot;ابعت&quot;.</p> : null}
              <div className="flex flex-wrap gap-2">
                <ConfirmAction label={`ابعت التحويل (${t.rows.length} قطعة)`} variant="primary" title="تبعت التحويل؟"
                  description={`${t.rows.length} قطعة هتبقى (في الطريق) لحد ما ${t.toLocation.nameAr} يستلمها.`}
                  confirmLabel="ابعت" action={dispatchTransferAction} payload={{ transferId: t.id }} success="التحويل اتبعت" />
                <ConfirmAction label="إلغاء التحويل" variant="ghost" title="تلغي التحويل؟" description="القطع هتفضل مكانها." confirmLabel="إلغاء التحويل" confirmVariant="dangerSolid"
                  action={cancelTransferAction} payload={{ transferId: t.id }} success="التحويل اتلغى" />
              </div>
            </>
          ) : null}
          {t.status === "DISPATCHED" && isReceiver ? (
            <>
              {received < t.rows.length ? (
                <ConfirmAction label={`استلمت كل القطع (${t.rows.length - received})`} variant="primary" title="استلمت كل القطع؟"
                  description={`${t.rows.length - received} قطعة هتتسجل في ${t.toLocation.nameAr}${t.reason === "DISPLAY" ? " كمعروضة" : ""}. لو حاجة ما وصلتش ${labels ? "امسح اللي وصل بس" : "دوس «وصلت» قدام اللي وصل بس"} وبعدين اقفل الاستلام.`}
                  confirmLabel="استلمت" action={receiveTransferAllAction} payload={{ transferId: t.id }} success="القطع اتستلمت" />
              ) : null}
              {labels ? (
                <>
                  <p className="text-[15px] text-ink-2">أو امسح كل قطعة لوحدها:</p>
                  <ReceiveScanner transferId={t.id} />
                </>
              ) : (
                <p className="text-[15px] text-ink-2">أو دوس «وصلت» قدام كل قطعة وصلت تحت.</p>
              )}
              <ConfirmAction label="قفل الاستلام" title="تقفل الاستلام؟"
                description={received < t.rows.length ? `${t.rows.length - received} قطعة ${labels ? "ما اتمسحتش" : "ما اتعلّمش إنها وصلت"} — هتتسجل إنها ما وصلتش ومدير المخزن هيتبلّغ.` : "كل القطع اتستلمت."}
                confirmLabel="قفل الاستلام" confirmVariant={received < t.rows.length ? "dangerSolid" : "primary"}
                action={finishTransferAction} payload={{ transferId: t.id }} success="الاستلام اتقفل" />
            </>
          ) : null}
          {t.status === "DISPATCHED" && !isReceiver ? (
            <p className="rounded-[10px] bg-transit-tint px-4 py-3 text-transit" role="status">التحويل في الطريق — {t.toLocation.nameAr} هيستلمه.</p>
          ) : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-[10px] border border-sand bg-surface p-4 text-[15px]">
            <dt className="text-ink-2">عمله</dt><dd>{t.createdByName} — {formatDateTime(t.createdAt)}</dd>
            {t.dispatchedAt ? (<><dt className="text-ink-2">اتبعت</dt><dd>{formatDateTime(t.dispatchedAt)}</dd></>) : null}
            {t.receivedAt ? (<><dt className="text-ink-2">اتستلم</dt><dd>{t.receivedByName} — {formatDateTime(t.receivedAt)}</dd></>) : null}
            {t.productionRequest ? (<><dt className="text-ink-2">طلب تصنيع</dt><dd><Link className="underline underline-offset-4" href={`/production/${t.productionRequest.id}`}><Code>{t.productionRequest.code}</Code></Link></dd></>) : null}
            {t.acceptedAt ? (<><dt className="text-ink-2">اتوافق</dt><dd>{t.acceptedByName} — {formatDateTime(t.acceptedAt)}</dd></>) : null}
            {t.rejectedAt ? (<><dt className="text-ink-2">اترفض</dt><dd>{t.rejectedByName} — {formatDateTime(t.rejectedAt)}: {t.rejectReason}</dd></>) : null}
            {t.note ? (<><dt className="text-ink-2">ملاحظة</dt><dd>{t.note}</dd></>) : null}
          </dl>
        </div>
        <Section title={t.status === "DRAFT" ? `القطع (${t.rows.length})` : `القطع: اتستلم ${received} من ${t.rows.length}${missing ? ` — ${missing} ما وصلتش` : ""}`}
          action={can(actor, "labels.print") && t.rows.length ? <Button asChild size="sm"><a href={`/labels?units=${t.rows.map((r) => r.id).join(",")}`} target="_blank" rel="noopener">اطبع ملصقاتها</a></Button> : undefined}>
          {t.rows.length === 0 ? (
            <p className="text-ink-2">{editable && labels ? "لسه مفيش قطع — امسح القطع اللي خارجة." : "مفيش قطع."}</p>
          ) : (
            <ul className="space-y-1">
              {t.rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                  <Link href={`/units/${r.id}`} className="hover:underline"><Serial>{r.serial}</Serial>{r.name}</Link>
                  <span className="flex items-center gap-2">
                    {r.received ? <ToneBadge tone="free">اتستلمت</ToneBadge> : r.missing ? <ToneBadge tone="damaged">ما وصلتش</ToneBadge> : t.status === "DISPATCHED" ? <ToneBadge tone="transit">في الطريق</ToneBadge> : null}
                    {editable ? <RemoveItem transferId={t.id} unitId={r.id} /> : null}
                    {!labels && t.status === "DISPATCHED" && isReceiver && !r.received ? <ReceiveOne transferId={t.id} serial={r.serial} /> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
