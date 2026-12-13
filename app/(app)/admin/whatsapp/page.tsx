import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, ROLE_AR } from "@/lib/permissions";
import { DELIVERY_STATUS_AR, TEMPLATE_STATUS_AR, whatsappAdminView } from "@/domain/queries/whatsapp";
import { EVENTS } from "@/domain/notifications/catalog";
import { PageHeader, Section, Stat } from "@/components/domain/page";
import { Table, THead, TH, TR, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatDateTime, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ResendButton, SyncTemplatesButton } from "./controls";

export const metadata = { title: "واتساب" };

const STATUS_TONE: Record<string, string> = {
  SENT: "bg-success-tint text-success",
  DELIVERED: "bg-success-tint text-success",
  READ: "bg-success-tint text-success",
  FAILED: "bg-danger-tint text-danger",
  SKIPPED: "bg-band text-ink-2",
  PENDING: "bg-held-tint text-held",
  DEFERRED: "bg-held-tint text-held",
  SENDING: "bg-transit-tint text-transit",
  GROUPED: "bg-band text-ink-2",
  APPROVED: "bg-success-tint text-success",
  REJECTED: "bg-danger-tint text-danger",
  PAUSED: "bg-danger-tint text-danger",
  DISABLED: "bg-band text-ink-2",
  DRAFT: "bg-band text-ink-2",
};

export default async function WhatsappAdminPage({ searchParams }: { searchParams: Promise<{ status?: string; event?: string; page?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "admin.settings");
  const q = await searchParams;
  const v = await whatsappAdminView({ status: q.status, event: q.event, page: Number(q.page) || 1 });
  const link = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ status: q.status, event: q.event, ...over }).filter(([, x]) => x) as [string, string][]);
    const s = p.toString();
    return `/admin/whatsapp${s ? `?${s}` : ""}`;
  };
  return (
    <>
      <PageHeader title="واتساب" subtitle="إشعارات السيستم على واتساب: الحالة والقوالب والرسايل" />

      {v.problems.length ? (
        <ul role="alert" className="mb-4 list-disc space-y-1 rounded-[10px] border border-danger bg-danger-tint p-4 ps-8 text-[15px] text-danger">
          {v.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      ) : null}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="الحالة" value={v.config.enabled ? "شغال" : "مقفول"} hint={`طريقة الإرسال: ${v.config.driver === "cloud" ? "ميتا" : "سجل بس (log)"}`} />
        <Stat label="عامل الإرسال" value={v.worker.lastBeatAt ? (v.worker.stale ? "واقف" : "شغال") : "ما اشتغلش"} hint={v.worker.lastBeatAt ? `آخر نبضة ${formatDateTime(v.worker.lastBeatAt)}` : undefined} />
        <Stat label={`رسايل الشهر (${v.month.key})`} value={`${formatNumber(v.month.used)} / ${formatNumber(v.month.limit)}`} hint={`${formatNumber(v.month.pct)}% من الحد`} />
        <Stat label="التكلفة التقريبية" value={`$${formatNumber(v.month.estCostUsd)}`} hint={`على أساس $${v.config.estCostUsd} للرسالة`} />
      </div>
      <p className={cn("mb-6 text-[15px]", v.worker.stale && v.config.enabled ? "text-danger" : "text-ink-2")}>
        النهارده: {Object.entries(v.today).map(([s, n]) => `${DELIVERY_STATUS_AR[s] ?? s} ${formatNumber(n)}`).join("، ") || "مفيش رسايل"} — ساعات الهدوء {v.config.quietHours}، الملخص اليومي {v.config.summaryTime} بتوقيت القاهرة
        {v.config.driver === "cloud" && !v.config.metaReady ? " — متغيرات ميتا ناقصة" : ""}
      </p>

      <Section title="القوالب" action={<SyncTemplatesButton />}>
        <div className="overflow-x-auto rounded-[10px] border border-sand bg-surface">
          <Table>
            <THead><TR><TH>القالب</TH><TH>الحالة</TH><TH>آخر مزامنة</TH><TH>سبب الرفض</TH></TR></THead>
            <tbody>
              {v.templates.map((t) => (
                <TR key={t.name}>
                  <TD><bdi dir="ltr" className="text-[14px]">{t.name}</bdi></TD>
                  <TD><Badge className={STATUS_TONE[t.status]}>{TEMPLATE_STATUS_AR[t.status] ?? t.status}</Badge></TD>
                  <TD className="text-[14px]">{t.lastSyncedAt ? formatDateTime(t.lastSyncedAt) : "-"}</TD>
                  <TD className="text-[14px]">{t.rejectedReason ?? "-"}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </div>
      </Section>

      <Section title="الرسايل">
        <nav aria-label="فلترة الرسايل" className="mb-3 flex flex-wrap gap-2 text-[15px]">
          <Link href={link({ status: undefined, page: undefined })} className={cn("rounded-full border px-3 py-1", !q.status ? "border-ink bg-band" : "border-sand")}>الكل</Link>
          {Object.entries(DELIVERY_STATUS_AR).map(([k, label]) => (
            <Link key={k} href={link({ status: k, page: undefined })} className={cn("rounded-full border px-3 py-1", q.status === k ? "border-ink bg-band" : "border-sand")}>{label}</Link>
          ))}
        </nav>
        <form className="mb-3 flex flex-wrap items-center gap-2 text-[15px]" action="/admin/whatsapp">
          {q.status ? <input type="hidden" name="status" value={q.status} /> : null}
          <label htmlFor="wa-event" className="text-ink-2">نوع الإشعار</label>
          <select id="wa-event" name="event" defaultValue={q.event ?? ""} className="h-10 rounded-[10px] border border-sand bg-surface px-3">
            <option value="">الكل</option>
            {Object.entries(EVENTS).map(([k, d]) => <option key={k} value={k}>{d.labelAr}</option>)}
          </select>
          <button type="submit" className="h-10 rounded-full border border-ink px-4">فلتر</button>
        </form>
        <div className="overflow-x-auto rounded-[10px] border border-sand bg-surface">
          <Table>
            <THead><TR><TH>الوقت</TH><TH>المستلم</TH><TH>الإشعار</TH><TH>الحالة</TH><TH>محاولات</TH><TH>التفاصيل</TH><TH /></TR></THead>
            <tbody>
              {v.deliveries.length ? v.deliveries.map((d) => (
                <TR key={d.id}>
                  <TD className="text-[14px] whitespace-nowrap">{formatDateTime(d.createdAt)}</TD>
                  <TD>{d.user}<span className="block text-[13px] text-ink-2">{ROLE_AR[d.role]} — <bdi dir="ltr" className="num">{d.to}</bdi></span></TD>
                  <TD className="text-[14px]">{d.eventAr}</TD>
                  <TD><Badge className={STATUS_TONE[d.status]}>{DELIVERY_STATUS_AR[d.status] ?? d.status}</Badge></TD>
                  <TD className="text-center num">{d.attempts}</TD>
                  <TD className="text-[14px]">{d.reason ?? (d.errorCode ? `${d.errorCode}${d.errorMessage ? ` — ${d.errorMessage}` : ""}` : "-")}</TD>
                  <TD>{d.canResend ? <ResendButton id={d.id} /> : null}</TD>
                </TR>
              )) : (
                <TR><TD colSpan={7} className="py-6 text-center text-ink-2">مفيش رسايل</TD></TR>
              )}
            </tbody>
          </Table>
        </div>
        {v.pages > 1 ? (
          <nav aria-label="الصفحات" className="mt-3 flex items-center gap-3 text-[15px]">
            {v.page > 1 ? <Link className="underline underline-offset-4" href={link({ page: String(v.page - 1) })}>الأحدث</Link> : null}
            <span className="num">{v.page} / {v.pages}</span>
            {v.page < v.pages ? <Link className="underline underline-offset-4" href={link({ page: String(v.page + 1) })}>الأقدم</Link> : null}
          </nav>
        ) : null}
      </Section>

      <div className="grid gap-6 md:grid-cols-2">
        <Section title={`ما شغّلوش واتساب (${formatNumber(v.notOptedIn.length)})`}>
          <ul className="rounded-[10px] border border-sand bg-surface text-[15px]">
            {v.notOptedIn.length ? v.notOptedIn.map((u) => <li key={u.id} className="border-b border-sand px-4 py-2 last:border-b-0">{u.nameAr} <span className="text-ink-2">— {ROLE_AR[u.role]}</span></li>) : <li className="px-4 py-3 text-ink-2">الكل شغّلها</li>}
          </ul>
          <p className="mt-2 text-[14px] text-ink-2">التشغيل بيكون من الشخص نفسه بس، من إعدادات الإشعارات عنده.</p>
        </Section>
        <Section title={`أرقام مش صحيحة (${formatNumber(v.invalidNumbers.length)})`}>
          <ul className="rounded-[10px] border border-sand bg-surface text-[15px]">
            {v.invalidNumbers.length ? v.invalidNumbers.map((u) => (
              <li key={u.id} className="border-b border-sand px-4 py-2 last:border-b-0">{u.nameAr} <span className="text-ink-2">— <bdi dir="ltr" className="num">{u.phone}</bdi></span></li>
            )) : <li className="px-4 py-3 text-ink-2">كل الأرقام سليمة</li>}
          </ul>
        </Section>
      </div>
    </>
  );
}
