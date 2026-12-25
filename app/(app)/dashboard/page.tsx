import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { ceoDashboard } from "@/domain/queries/dashboard";
import { qualitySummary } from "@/domain/queries/quality";
import { returnsSummary } from "@/domain/queries/returns";
import { getBackupStatus } from "@/domain/backup/status";
import { whatsappCeoCard } from "@/domain/queries/whatsapp";
import { factoryByDivision, recentPartialApprovals } from "@/domain/queries/factory-dashboard";
import { dayLabel } from "@/domain/contracts/dates";
import { borrowsAwaitingApproval, transfersAwaitingApproval } from "@/domain/queries/ops";
import { floorRequestsAwaiting } from "@/domain/contracts/outside";
import { FloorRequests } from "@/components/domain/floor-requests";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { ToneBadge } from "@/components/domain/status-badge";
import { decideReservationAction } from "@/app/actions/contracts";
import { Code, PageHeader, Section, Stat } from "@/components/domain/page";
import { BackupCard } from "@/components/domain/backup-card";
import { Table, THead, TH, TR, TD } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { STATUS_AR } from "@/domain/stock/state";
import { countdown, formatNumber } from "@/lib/format";
import { can } from "@/lib/permissions";
import { Serial } from "@/components/domain/serial";

export const metadata = { title: "لوحة الأرقام" };

const COLS = ["IN_STOCK", "ON_DISPLAY", "IN_TRANSIT", "DAMAGED", "LOST"] as const;

function N({ v, href }: { v: number; href: string }) {
  if (!v) return <span className="text-ink-3 num">0</span>;
  return <Link href={href} className="font-medium underline-offset-4 hover:underline num">{formatNumber(v)}</Link>;
}

export default async function DashboardPage() {
  const actor = await requireActor();
  if (!can(actor, "dashboard.view")) redirect("/");
  const [d, backup, quality, returns, wa, factory, partials, transfers, borrows, floor] = await Promise.all([
    ceoDashboard(actor), getBackupStatus(), can(actor, "quality.view") ? qualitySummary(actor) : null, returnsSummary(actor), whatsappCeoCard(), factoryByDivision(), recentPartialApprovals(), transfersAwaitingApproval(actor), borrowsAwaitingApproval(actor), floorRequestsAwaiting(actor),
  ]);
  const now = new Date();
  const pct = d.countAccuracy === null ? "—" : `${formatNumber(Math.round(d.countAccuracy * 1000) / 10)}%`;
  return (
    <>
      <PageHeader title="لوحة الأرقام" action={<Button asChild><a href="/api/export/full">تنزيل نسخة كاملة Excel</a></Button>} />
      {borrows.length ? (
        <Section id="borrows" title={`قطع معروضة مستنية موافقتك (${borrows.length})`}>
          <ul className="space-y-2">
            {borrows.map((h) => (
              <li key={h.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-testid="borrow-request">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">{h.branch.nameAr} عايز قطع من المعروض في {h.approverLocation?.nameAr}</p>
                  <ToneBadge tone="held">{countdown(h.holdExpiresAt)}</ToneBadge>
                </div>
                <p className="text-[15px] text-ink-2">
                  عقد <Code>{h.contract.contractNumber}</Code> — {h.contract.customerName} — {h.salesName}
                </p>
                <ul className="mt-1 text-[15px]">
                  {h.allocations.map((a) => (
                    <li key={a.id}>
                      <Serial>{a.unit.serial}</Serial>{a.unit.pieceSku.pieceType.nameAr} {a.unit.pieceSku.variant.model.nameAr} {a.unit.pieceSku.variant.finish.nameAr}
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap gap-2">
                  <ConfirmAction label="وافق" variant="primary" title="تتباع القطع المعروضة؟" description={`${h.allocations.length} قطعة هتتحجز على عقد ${h.contract.contractNumber}، والعميل هيستلمها من ${h.approverLocation?.nameAr}`} confirmLabel="وافق" action={decideReservationAction} payload={{ reservationId: h.id, approve: true }} success="اتحجزت على العقد" />
                  <ConfirmAction label="ارفض" variant="danger" title="القطع تفضل معروضة؟" description="القطع هتفضل في المعرض، والعقد هيطلبها من المصنع" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideReservationAction} payload={{ reservationId: h.id, approve: false }} success="اترفض" />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <FloorRequests rows={floor} />

      {transfers.length ? (
        <Section id="transfers" title={`نقل مستني موافقتك (${transfers.length})`}>
          <ul className="space-y-2" data-testid="transfers-awaiting">
            {transfers.map((t) => (
              <li key={t.id}>
                <Link href={`/transfers/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2 hover:border-ink-2">
                  <span className="font-medium">نقل <Code>{t.code}</Code>: {t.fromLocation.nameAr} ← {t.toLocation.nameAr}</span>
                  <span className="text-[15px] num">{formatNumber(t._count.items)} قطعة — وافق أو ارفض</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="حجوزات مستنية موافقة" value={formatNumber(d.holdsTotal)} href="/contracts?waiting=1" />
        <Stat label="طلبات تصنيع شغالة" value={formatNumber(d.prodOpen)} hint={`${formatNumber(d.prodReady)} جاهز للاستلام`} href="/production" />
        <Stat label="متوسط الطلب لحد ما يجهز" value={d.avgReadyDays === null ? "—" : `${formatNumber(Math.round(d.avgReadyDays * 10) / 10)} يوم`} hint="آخر 90 يوم" href="/factory/requests" />
        <Stat label="حجوزات قديمة ما اتسلّمتش" value={formatNumber(d.agingCount)} href="/contracts?aging=1" />
        <Stat label="دقة الجرد" value={pct} hint={`${formatNumber(d.countSessions)} جلسة في 90 يوم`} href="/counts" />
        <Stat label="مخزون أقدم من 90 يوم" value={formatNumber(d.agedTotal)} hint="متاح ومش متسكّن" href="/units?aged=1" />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
          <Section title="القطع حسب المكان والحالة">
            <div className="overflow-x-auto rounded-[10px] border border-sand bg-surface">
              <Table>
                <THead>
                  <TR>
                    <TH>المكان</TH>
                    {COLS.map((c) => <TH key={c} className="text-center">{STATUS_AR[c]}</TH>)}
                    <TH className="text-center">الإجمالي</TH>
                  </TR>
                </THead>
                <tbody>
                  {d.unitsByLocation.map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">{r.name}</TD>
                      {COLS.map((c) => <TD key={c} className="text-center"><N v={r.counts[c] ?? 0} href={`/units?loc=${r.id}&status=${c}`} /></TD>)}
                      <TD className="text-center"><N v={r.total} href={`/units?loc=${r.id}`} /></TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </div>
          </Section>

          <Section title="المصنع" action={<Link href="/factory/shared" className="text-[15px] underline underline-offset-4">العقود المشتركة</Link>}>
            <div className="overflow-x-auto rounded-[10px] border border-sand bg-surface" data-testid="factory-divisions">
              <Table>
                <THead>
                  <TR>
                    <TH>القسم</TH>
                    <TH className="text-center">مفتوح</TH>
                    <TH className="text-center">بدأ</TH>
                    <TH className="text-center">جاهز ومستني استلام</TH>
                    <TH className="text-center">متوسط الأيام لحد ما يجهز</TH>
                    <TH className="text-center">متأخر عن &quot;مطلوب قبل&quot;</TH>
                    <TH className="text-center">عقود مستنياه هو بس</TH>
                    <TH className="text-center">اترفض في الاستلام</TH>
                  </TR>
                </THead>
                <tbody>
                  {factory.divisions.map((x) => (
                    <TR key={x.id}>
                      <TD className="font-medium"><Link href={`/factory?div=${x.code}`} className="underline-offset-4 hover:underline">{x.name}</Link></TD>
                      <TD className="text-center num">{formatNumber(x.open)}</TD>
                      <TD className="text-center num">{formatNumber(x.started)}</TD>
                      <TD className="text-center num">{formatNumber(x.readyNotReceived)}</TD>
                      <TD className="text-center num">{x.avgReadyDays === null ? "—" : formatNumber(Math.round(x.avgReadyDays * 10) / 10)}</TD>
                      <TD className={x.lateVsNeeded ? "text-center num text-danger" : "text-center num"}>{formatNumber(x.lateVsNeeded)}</TD>
                      <TD className="text-center"><N v={x.waitingOnly} href={`/factory/shared?div=${x.code}`} /></TD>
                      <TD className="text-center num">{formatNumber(x.rejected)}</TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </div>
            <p className="mt-1 text-[14px] text-ink-2">المتوسط والمرفوض عن آخر 30 يوم.</p>
          </Section>

          <Section title={`عقود متأخرة عن ميعاد العميل (${factory.lateContracts.length})`}>
            {factory.lateContracts.length ? (
              <ul className="space-y-2" data-testid="late-contracts">
                {factory.lateContracts.map((c) => (
                  <li key={c.id}>
                    <Link href={`/contracts/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2 hover:border-ink-2">
                      <span className="font-medium">عقد <Code>{c.contractNumber}</Code> — {c.branch}</span>
                      <span className="text-[15px]">
                        ميعاد العميل {dayLabel(c.promised)} · متوقع {c.expected ? dayLabel(c.expected) : "—"}
                        {c.lateDivisions.length ? <span className="text-danger"> · متأخر عند {c.lateDivisions.join(" و")}</span> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-2">كل العقود ماشية على ميعاد العميل.</p>
            )}
          </Section>

          {partials.length ? (
            <Section title="موافقات تسليم جزئي (آخر 7 أيام)">
              <ul className="space-y-2">
                {partials.map((a) => (
                  <li key={a.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2 text-[15px]">
                    <Link href={`/contracts/${a.contract.id}`} className="font-medium underline-offset-4 hover:underline">عقد <Code>{a.contract.contractNumber}</Code> — {a.contract.branch.nameAr}</Link>
                    <p>{a.approver.nameAr}: {a.reason} — {a.unitIds.length} قطعة — {a.usedAt ? "اتسلّمت" : a.expiresAt > now ? "لسه شغالة" : "انتهت"}</p>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <Section title="العقود المفتوحة حسب الفرع والسيلز">
            <ul className="grid gap-2 md:grid-cols-2">
              {d.contractsByBranch.map((b) => (
                <li key={b.id} className="rounded-[10px] border border-sand bg-surface p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <Link href={`/contracts?branch=${b.id}`} className="font-bold underline-offset-4 hover:underline">{b.name}</Link>
                    <span className="num">{formatNumber(b.total)} عقد{b.holds ? ` — ${formatNumber(b.holds)} مستني موافقة` : ""}</span>
                  </div>
                  {b.sales.length ? (
                    <ul className="space-y-1 text-[15px]">
                      {b.sales.map((s) => (
                        <li key={s.id} className="flex justify-between gap-2">
                          <Link href={`/contracts?branch=${b.id}&sales=${s.id}`} className="underline-offset-4 hover:underline">{s.name}</Link>
                          <span className="num">{formatNumber(s.count)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-[15px] text-ink-3">مفيش عقود مفتوحة</p>}
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <div>
          <Section title="النسخ الاحتياطي"><BackupCard s={backup} /></Section>
          <Section title="واتساب" action={actor.role === "ADMIN" ? <Link href="/admin/whatsapp" className="text-[15px] underline underline-offset-4">التفاصيل</Link> : <Link href="/me/notifications" className="text-[15px] underline underline-offset-4">إعداداتي</Link>}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-[10px] border border-sand bg-surface p-4 text-[15px]">
              <dt className="text-ink-2">الحالة</dt><dd className="font-medium">{wa.enabled ? "شغال" : "مقفول"}</dd>
              <dt className="text-ink-2">رسايل الشهر</dt><dd className="font-medium num">{formatNumber(wa.used)} / {formatNumber(wa.limit)}</dd>
              <dt className="text-ink-2">التكلفة التقريبية</dt><dd className="font-medium num">${formatNumber(wa.estCostUsd)}</dd>
              <dt className="text-ink-2">اتبعت النهارده</dt><dd className="font-medium num">{formatNumber(wa.sentToday)}</dd>
              <dt className="text-ink-2">فشل النهارده</dt><dd className={wa.failedToday ? "font-medium text-danger num" : "font-medium num"}>{formatNumber(wa.failedToday)}</dd>
              <dt className="text-ink-2">شغّلوا واتساب</dt><dd className="font-medium num">{formatNumber(wa.optedIn)} من {formatNumber(wa.active)}</dd>
            </dl>
          </Section>
          <Section title="المرتجعات" action={<Link href="/returns" className="text-[15px] underline underline-offset-4">التفاصيل</Link>}>
            <div className="rounded-[10px] border border-sand bg-surface p-4">
              <p className="mb-1">
                <Link href="/returns" className="text-2xl font-bold num underline-offset-4 hover:underline">{formatNumber(returns.total)}</Link>{" "}
                قطعة رجعت من العملاء الشهر ده
                {returns.share !== null ? (
                  <span className="text-ink-2"> — {formatNumber(Math.round(returns.share * 1000) / 10)}% من {formatNumber(returns.delivered)} قطعة اتسلّمت</span>
                ) : null}
              </p>
              <p className="mb-2">
                <Link href="/returns?pending=1" className="underline-offset-4 hover:underline">
                  مستنية قرار: <span className="num">{formatNumber(returns.pending)}</span>
                </Link>
              </p>
              {returns.byReason.length ? (
                <>
                  <p className="mt-3 text-[15px] font-medium">حسب السبب</p>
                  <ul className="space-y-1">
                    {returns.byReason.map((r) => (
                      <li key={r.reason} className="flex justify-between gap-2">
                        <Link href={`/returns?reason=${r.reason}`} className="underline-offset-4 hover:underline">{r.reasonAr}</Link>
                        <span className="num">{formatNumber(r.qty)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-[15px] font-medium">حسب الموديل</p>
                  <ul className="space-y-1">
                    {returns.byModel.slice(0, 5).map((m) => (
                      <li key={m.modelId} className="flex justify-between gap-2">
                        <Link href={`/returns?model=${m.modelId}`} className="underline-offset-4 hover:underline">{m.model}</Link>
                        <span className="num">{formatNumber(m.qty)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </div>
          </Section>
          {quality ? (
          <Section title="جودة المصنع" action={<Link href="/quality" className="text-[15px] underline underline-offset-4">التفاصيل</Link>}>
            <div className="rounded-[10px] border border-sand bg-surface p-4">
              <p className="mb-2">
                <Link href="/quality" className="text-2xl font-bold num underline-offset-4 hover:underline">{formatNumber(quality.total)}</Link>{" "}
                قطعة اترفضت في الاستلام الشهر ده
                {quality.reworked ? <span className="text-ink-2"> — {formatNumber(quality.reworked)} طلب رجع للتصنيع</span> : null}
              </p>
              {quality.byReason.length ? (
                <>
                  <p className="mt-3 text-[15px] font-medium">حسب السبب</p>
                  <ul className="space-y-1">
                    {quality.byReason.map((r) => (
                      <li key={r.reason} className="flex justify-between gap-2">
                        <Link href={`/quality?reason=${r.reason}`} className="underline-offset-4 hover:underline">{r.reasonAr}</Link>
                        <span className="num">{formatNumber(r.qty)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-[15px] font-medium">حسب الموديل</p>
                  <ul className="space-y-1">
                    {quality.byModel.slice(0, 5).map((m) => (
                      <li key={m.modelId} className="flex justify-between gap-2">
                        <Link href={`/quality?model=${m.modelId}`} className="underline-offset-4 hover:underline">{m.model}</Link>
                        <span className="num">{formatNumber(m.qty)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : <p className="text-ink-2">مفيش قطع اترفضت الشهر ده.</p>}
            </div>
          </Section>
          ) : null}
          <Section title="طلبات التصنيع حسب الموديل">
            {d.prodByModel.length ? (
              <ul className="space-y-1">
                {d.prodByModel.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <Link href={`/production?model=${m.id}`} className="underline-offset-4 hover:underline">{m.name}</Link>
                    <span className="num">{formatNumber(m.count)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-ink-2">مفيش طلبات شغالة.</p>}
          </Section>
          <Section title="طلبات التصنيع حسب الفرع">
            {d.prodByBranch.length ? (
              <ul className="space-y-1">
                {d.prodByBranch.map((b) => (
                  <li key={b.id} className="flex justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <Link href={`/production?branch=${b.id}`} className="underline-offset-4 hover:underline">{b.name}</Link>
                    <span className="num">{formatNumber(b.count)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-ink-2">مفيش طلبات شغالة.</p>}
          </Section>
          {d.agedStock.length ? (
            <Section title="مخزون أقدم من 90 يوم">
              <ul className="space-y-1">
                {d.agedStock.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <Link href={`/units?aged=1&loc=${a.id}`} className="underline-offset-4 hover:underline">{a.name}</Link>
                    <span className="num">{formatNumber(a.count)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
}
