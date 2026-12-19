import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { can, roleFor } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { countSheet, getCount, skuName } from "@/domain/queries/ops";
import { pieceName, movementLabel } from "@/domain/queries/units";
import { movementsDuringSession } from "@/domain/counts/service";
import { getSettings } from "@/domain/core/settings";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code, Stat } from "@/components/domain/page";
import { CountBadge, ToneBadge, type Tone } from "@/components/domain/status-badge";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { reopenCountAction, submitCountAction } from "@/app/actions/ops";
import { formatDateTime, formatNumber } from "@/lib/format";
import { CountScanner, UndoEntry, ApproveVariances, QuantityCounter } from "./client";
import { Serial } from "@/components/domain/serial";

export const metadata = { title: "جلسة جرد" };

const KIND: Record<string, { label: string; tone: Tone; hint: string }> = {
  MISSING: { label: "ناقصة", tone: "damaged", hint: "متسجلة هنا وما اتمسحتش — لو اعتمدت هتتسجل مفقودة" },
  UNEXPECTED: { label: "زيادة", tone: "free", hint: "اتمسحت ومش متوقعة — لو كانت مفقودة هترجع" },
  WRONG_LOCATION: { label: "مكانها غلط", tone: "transit", hint: "متسجلة في مكان تاني — لو اعتمدت مكانها هيتصحح لهنا" },
  UNKNOWN_LABEL: { label: "كود مش متسجل", tone: "neutral", hint: "مش هيتعمل فيها حاجة — راجع الملصق" },
  EXTRA: { label: "زيادة", tone: "free", hint: "اتعدّت زيادة عن المتسجل — لو اعتمدت هتتسجل قطعة جديدة هنا" },
};

/** DECISIONS 105: the same kinds, worded for a count by quantity. */
const QTY_HINT: Record<string, string> = {
  MISSING: "العدد أقل من المتسجل — لو اعتمدت قطعة هتتسجل مفقودة",
  UNEXPECTED: "العدد أكتر من المتسجل وفيه قطعة زيها كانت مفقودة — لو اعتمدت هترجع هنا",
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
  const qty = s.mode === "QUANTITY";
  const sheet = qty && canScan ? await countSheet(s) : null;
  const counted = s.quantities.reduce((n, q) => n + q.quantity, 0);
  const hint = (kind: string) => (qty && QTY_HINT[kind]) || KIND[kind]!.hint;
  const vName = (v: (typeof s.variances)[number]) => (v.unit ? pieceName(v.unit) : v.pieceSku ? skuName(v.pieceSku) : "");
  return (
    <>
      <PageHeader
        back={{ href: "/counts", label: "الجرد" }}
        title={<>جرد <Code>{s.code}</Code></>}
        subtitle={<span className="flex flex-wrap items-center gap-2">{s.location.nameAr} — {s.categoryName ?? "جرد كامل"} <CountBadge status={s.status} /></span>}
      />

      {canScan && sheet ? (
        <div className="max-w-2xl space-y-4">
          <QuantityCounter sessionId={s.id} rows={sheet.rows} others={sheet.others} />
          {expected !== null ? <p className="text-[15px] text-ink-2">المتسجل في المكان ده: {formatNumber(expected)} قطعة.</p> : null}
          <ConfirmAction label="خلّصت — ابعت للاعتماد" variant="primary" title="خلّصت العدّ؟"
            description="أي قطعة في القايمة ما كتبتلهاش عدد هتتحسب صفر. بعد الإرسال مش هتقدر تغيّر الأرقام إلا لو مدير المخزن رجّع الجلسة."
            confirmLabel="ابعت للاعتماد" action={submitCountAction} payload={{ sessionId: s.id }} success="اتبعتت للاعتماد" />
        </div>
      ) : null}

      {canScan && !qty ? (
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
        <p className="rounded-[10px] bg-band px-4 py-3" role="status">الجلسة مفتوحة والعدّاد {s.userName(s.assignedTo) || "مدير المخزن"} شغال عليها — {qty ? `${formatNumber(counted)} قطعة اتعدّت` : `${formatNumber(s._count.entries)} مسحة`} لحد دلوقتي.</p>
      ) : null}

      {s.status !== "OPEN" ? (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={qty ? "اتعدّ" : "اتمسح"} value={formatNumber(qty ? counted : s._count.entries)} />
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
                      <li key={String(m.id)} className="rounded-[10px] bg-surface px-3 py-2"><Serial>{m.unit.serial}</Serial>{qty ? `${pieceName(m.unit)} — ` : ""}{movementLabel(m.type)} — {formatDateTime(m.createdAt)}</li>
                    ))}
                  </ul>
                </Section>
              ) : null}
              {qty ? <QuantityTable rows={s.quantities} /> : null}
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
                    hint: hint(v.kind),
                    serial: v.unit?.serial ?? v.scannedSerial ?? "",
                    name: vName(v),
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
            <>
            {qty ? <QuantityTable rows={s.quantities} /> : null}
            <Section title="اللي اتعمل">
              <p className="mb-2 text-ink-2">اعتمدها {s.userName(s.approvedBy)} {s.approvedAt ? `— ${formatDateTime(s.approvedAt)}` : ""}</p>
              <ul className="space-y-1">
                {s.variances.filter((v) => v.resolution === "ADJUST").map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <span>{v.unit ? <Link href={`/units/${v.unit.id}`} className="hover:underline"><Serial>{v.unit.serial}</Serial>{pieceName(v.unit)}</Link> : v.scannedSerial ? <Code>{v.scannedSerial}</Code> : vName(v)}</span>
                    <ToneBadge tone={KIND[v.kind]!.tone}>{KIND[v.kind]!.label}</ToneBadge>
                  </li>
                ))}
              </ul>
            </Section>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** DECISIONS 105: what was counted next to what the system had, per piece (after submitting). */
function QuantityTable({ rows }: { rows: { id: string; quantity: number; expected: number | null; pieceSku: Parameters<typeof skuName>[0] }[] }) {
  const list = rows.filter((r) => r.expected !== null).map((r) => ({ ...r, name: skuName(r.pieceSku), diff: r.quantity - (r.expected ?? 0) })).sort((a, b) => a.name.localeCompare(b.name, "ar"));
  if (!list.length) return null;
  return (
    <Section title="العدّ قطعة قطعة">
      <div className="overflow-x-auto rounded-[10px] border border-sand">
        <table className="w-full text-[15px]" data-testid="count-quantities">
          <thead className="bg-cream text-ink-2">
            <tr>
              <th className="px-3 py-2 text-start font-medium">القطعة</th>
              <th className="px-3 py-2 font-medium">المتسجل</th>
              <th className="px-3 py-2 font-medium">اتعدّ</th>
              <th className="px-3 py-2 font-medium">الفرق</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sand bg-surface">
            {list.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2">{r.name}</td>
                <td className="px-3 py-2 text-center num">{formatNumber(r.expected ?? 0)}</td>
                <td className="px-3 py-2 text-center num">{formatNumber(r.quantity)}</td>
                <td className={`px-3 py-2 text-center num ${r.diff < 0 ? "text-danger" : r.diff > 0 ? "text-success" : "text-ink-3"}`}>{r.diff > 0 ? `+${formatNumber(r.diff)}` : formatNumber(r.diff)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
