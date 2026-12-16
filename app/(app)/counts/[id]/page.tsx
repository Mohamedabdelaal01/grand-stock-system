import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { can, roleFor } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getCount } from "@/domain/queries/ops";
import { pieceName, movementLabel } from "@/domain/queries/units";
import { movementsDuringSession } from "@/domain/counts/service";
import { getSettings } from "@/domain/core/settings";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code, Stat } from "@/components/domain/page";
import { CountBadge, ToneBadge, type Tone } from "@/components/domain/status-badge";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { reopenCountAction, submitCountAction } from "@/app/actions/ops";
import { formatDateTime, formatNumber } from "@/lib/format";
import { CountScanner, UndoEntry, ApproveVariances } from "./client";

export const metadata = { title: "جلسة جرد" };

const KIND: Record<string, { label: string; tone: Tone; hint: string }> = {
  MISSING: { label: "ناقصة", tone: "damaged", hint: "متسجلة هنا وما اتمسحتش — لو اعتمدت هتتسجل مفقودة" },
  UNEXPECTED: { label: "زيادة", tone: "free", hint: "اتمسحت ومش متوقعة — لو كانت مفقودة هترجع" },
  WRONG_LOCATION: { label: "مكانها غلط", tone: "transit", hint: "متسجلة في مكان تاني — لو اعتمدت مكانها هيتصحح لهنا" },
  UNKNOWN_LABEL: { label: "كود مش متسجل", tone: "neutral", hint: "مش هيتعمل فيها حاجة — راجع الملصق" },
};

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let s;
  try {
    s = await getCount(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const scanAs = roleFor(actor, "count.scan");
  const canScan = s.status === "OPEN" && (scanAs === "WAREHOUSE_MANAGER" || (scanAs === "COUNTER" && s.assignedTo === actor.id));
  const showExpected = !s.isBlind || (scanAs !== "COUNTER" && actor.role !== "COUNTER");
  const expected = showExpected
    ? await prisma.stockUnit.count({
        where: {
          locationId: s.locationId,
          status: { in: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"] },
          ...(s.scope === "CATEGORY" && s.scopeRef ? { pieceSku: { variant: { model: { categoryId: s.scopeRef } } } } : {}),
        },
      })
    : null;
  const pending = s.variances.filter((v) => v.resolution === null);
  const settings = await getSettings(prisma);
  const adjustable = pending.filter((v) => v.kind !== "UNKNOWN_LABEL").length;
  const needsCeo = adjustable > settings.countApprovalThreshold;
  const mayApprove = s.status === "SUBMITTED" && can(actor, "count.approve") && (needsCeo ? roleFor(actor, "count.approve") === "CEO" : true);
  const moves = s.status === "SUBMITTED" ? await movementsDuringSession(s.id) : [];
  return (
    <>
      <PageHeader
        back={{ href: "/counts", label: "الجرد" }}
        title={<>جرد <Code>{s.code}</Code></>}
        subtitle={<span className="flex flex-wrap items-center gap-2">{s.location.nameAr} — {s.categoryName ?? "جرد كامل"} <CountBadge status={s.status} /></span>}
      />

      {canScan ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <CountScanner sessionId={s.id} />
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Stat label="اتمسح" value={formatNumber(s._count.entries)} />
              {expected !== null ? <Stat label="المتوقع" value={formatNumber(expected)} /> : <Stat label="المتوقع" value="—" hint="جرد أعمى" />}
            </div>
            <Section title="آخر 5 مسحات">
              {s.entries.length === 0 ? (
                <p className="text-ink-2">لسه ما اتمسحش حاجة.</p>
              ) : (
                <ul className="space-y-1">
                  {s.entries.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                      <span><Code>{e.scannedSerial}</Code> {e.unit ? pieceName(e.unit) : <span className="text-danger">كود مش متسجل</span>}</span>
                      <UndoEntry entryId={e.id} />
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <ConfirmAction label="خلّصت — ابعت للاعتماد" variant="primary" title="خلّصت العدّ؟"
              description={`${s._count.entries} مسحة. بعد الإرسال مش هتقدر تمسح تاني إلا لو مدير المخزن رجّع الجلسة.`}
              confirmLabel="ابعت للاعتماد" action={submitCountAction} payload={{ sessionId: s.id }} success="اتبعتت للاعتماد" />
          </div>
        </div>
      ) : null}

      {s.status === "OPEN" && !canScan ? (
        <p className="rounded-[10px] bg-band px-4 py-3" role="status">الجلسة مفتوحة والعدّاد {s.userName(s.assignedTo) || "مدير المخزن"} شغال عليها — {formatNumber(s._count.entries)} مسحة لحد دلوقتي.</p>
      ) : null}

      {s.status !== "OPEN" ? (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="اتمسح" value={formatNumber(s._count.entries)} />
            {expected !== null ? <Stat label="المتوقع دلوقتي" value={formatNumber(expected)} /> : null}
            <Stat label="فروق" value={formatNumber(s.status === "SUBMITTED" ? pending.length : s.variances.filter((v) => v.resolution === "ADJUST").length)} hint={s.status === "SUBMITTED" ? undefined : "اتعدّلت"} />
            {s.submittedAt ? <Stat label="اتبعتت" value={formatDateTime(s.submittedAt)} /> : null}
          </div>

          {s.status === "SUBMITTED" ? (
            <>
              {needsCeo ? (
                <p className="mb-4 rounded-[10px] bg-held-tint px-4 py-3 text-held" role="status">
                  الفروق {adjustable} قطعة — أكتر من {settings.countApprovalThreshold}، فالاعتماد لمدير الشركة.
                </p>
              ) : null}
              {moves.length ? (
                <Section title="حركات حصلت على المكان أثناء الجرد">
                  <p className="mb-2 text-[15px] text-ink-2">راجعها قبل ما تعتمد — ممكن تكون سبب الفرق.</p>
                  <ul className="space-y-1 text-[15px]">
                    {moves.map((m) => (
                      <li key={String(m.id)} className="rounded-[10px] bg-surface px-3 py-2"><Code>{m.unit.serial}</Code> {movementLabel(m.type)} — {formatDateTime(m.createdAt)}</li>
                    ))}
                  </ul>
                </Section>
              ) : null}
              <Section title={`الفروق (${pending.length})`}>
                {pending.length === 0 ? <p className="mb-3 text-ink-2">مفيش فروق — العدّ مطابق.</p> : null}
                <ApproveVariances
                  sessionId={s.id}
                  mayApprove={mayApprove}
                  rows={pending.map((v) => ({
                    id: v.id,
                    kind: v.kind,
                    kindLabel: KIND[v.kind]!.label,
                    tone: KIND[v.kind]!.tone,
                    hint: KIND[v.kind]!.hint,
                    serial: v.unit?.serial ?? v.scannedSerial ?? "",
                    name: v.unit ? pieceName(v.unit) : "",
                    unitId: v.unitId,
                    location: v.unit?.location.nameAr ?? null,
                  }))}
                />
              </Section>
              {can(actor, "count.manage") ? (
                <div className="flex flex-wrap gap-2">
                  <ConfirmAction label="رجّعها للعدّ تاني" title="ترجّع الجلسة للعدّ؟" description="العدّاد هيقدر يكمّل مسح، والفروق هتتحسب من جديد." confirmLabel="رجّعها" action={reopenCountAction} payload={{ sessionId: s.id, to: "OPEN" }} success="الجلسة رجعت مفتوحة" />
                  <ConfirmAction label="إلغاء الجلسة" variant="ghost" title="تلغي الجلسة؟" description="مفيش أي تعديل هيحصل على المخزون." confirmLabel="إلغاء" confirmVariant="dangerSolid" action={reopenCountAction} payload={{ sessionId: s.id, to: "CANCELLED" }} success="الجلسة اتلغت" />
                </div>
              ) : null}
            </>
          ) : null}

          {s.status === "APPROVED" ? (
            <Section title="اللي اتعمل">
              <p className="mb-2 text-ink-2">اعتمدها {s.userName(s.approvedBy)} {s.approvedAt ? `— ${formatDateTime(s.approvedAt)}` : ""}</p>
              <ul className="space-y-1">
                {s.variances.filter((v) => v.resolution === "ADJUST").map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <span>{v.unit ? <Link href={`/units/${v.unit.id}`} className="hover:underline"><Code>{v.unit.serial}</Code> {pieceName(v.unit)}</Link> : <Code>{v.scannedSerial}</Code>}</span>
                    <ToneBadge tone={KIND[v.kind]!.tone}>{KIND[v.kind]!.label}</ToneBadge>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </>
      ) : null}
    </>
  );
}
