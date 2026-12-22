"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { changeDateFromOutsideAction, changeDateFromSupplierAction } from "@/app/actions/production";
import { Section } from "@/components/domain/page";
import { ToneBadge, UrgentBadge } from "@/components/domain/status-badge";
import type { SupplierDueRow } from "@/domain/production/supplier-follow-up";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

const PURPOSE_AR = { CONTRACT: "عقد", DISPLAY: "عرض", STOCK: "مخزون" } as const;
const NO_SUPPLIER = "من غير مورد";
/** The nearest ones; the rest is one press away so the requests under it stay in reach. */
const FIRST = 3;

/** "متأخر يومين" / "التسليم النهارده" / "فاضل 3 أيام". */
export function daysLeftText(n: number): string {
  const count = (k: number) => (k === 1 ? "يوم" : k === 2 ? "يومين" : `${k} أيام`);
  if (n < 0) return `متأخر ${count(-n)}`;
  if (n === 0) return "التسليم النهارده";
  return `فاضل ${count(n)}`;
}

/**
 * Owner 2026-12-21 (DECISIONS 111): what must still come from the upholstery suppliers within
 * `days` of the customer's day, by supplier, so the manager calls each one about his orders.
 */
export function SupplierFollowUp({ rows, days, canMove, today }: { rows: SupplierDueRow[]; days: number; canMove: boolean; today: string }) {
  const [pick, setPick] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.supplier ?? NO_SUPPLIER, (counts.get(r.supplier ?? NO_SUPPLIER) ?? 0) + 1);
  const chosen = pick && counts.has(pick) ? pick : null;
  const shown = chosen ? rows.filter((r) => (r.supplier ?? NO_SUPPLIER) === chosen) : rows;
  const late = rows.filter((r) => r.daysLeft < 0).length;

  return (
    <Section title={`تابع مع المورد (${rows.length})`}>
      <div id="supplier-follow-up" className="scroll-mt-20" />
      <p className="mb-2 text-[15px] text-ink-2">
        طلبات لسه ما وصلتش المخزن: العميل مستلم خلال {days} أيام{late ? " أو ميعاده عدّى" : ""}، أو ميعاد المورد نفسه قرّب، أو جه يوم طلبها من المورد. كلّم كل مورد على طلباته.
      </p>
      {rows.length === 0 ? (
        <p className="rounded-[10px] border border-sand bg-surface px-3 py-3 text-ink-2" data-testid="follow-up-empty">
          مفيش طلبات قربت على ميعاد العميل ولسه عند المورد.
        </p>
      ) : (
        <>
          {counts.size > 1 ? (
            <nav aria-label="المورد" className="mb-3 flex flex-wrap gap-2">
              {[{ name: null as string | null, count: rows.length }, ...[...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))].map((x) => (
                <button
                  key={x.name ?? "all"}
                  type="button"
                  onClick={() => setPick(x.name)}
                  aria-pressed={chosen === x.name}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-[15px]",
                    chosen === x.name ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2",
                  )}
                >
                  {x.name ?? "كل الموردين"} <span className="num">{x.count}</span>
                </button>
              ))}
            </nav>
          ) : null}
          <ul className="space-y-2" data-testid="supplier-follow-up">
            {(all ? shown : shown.slice(0, FIRST)).map((r) => (
              <li
                key={r.id}
                data-follow-up={r.id}
                className={cn("rounded-[10px] border bg-surface px-3 py-3", r.daysLeft <= 0 ? "border-danger" : "border-sand")}
              >
                <Link href={r.kind === "OUTSIDE" ? "/factory#outside" : `/production/${r.id}`} className="block hover:opacity-80">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">
                      {r.contractNumber ? <>عقد <bdi className="num">{r.contractNumber}</bdi></> : PURPOSE_AR[r.purpose]} — {r.model} {r.finish}
                    </p>
                    <div className="flex items-center gap-1.5">
                      {r.kind === "OUTSIDE" ? <ToneBadge tone="transit">تصنيع خاص</ToneBadge> : null}
                      {r.urgent ? <UrgentBadge /> : null}
                      <ToneBadge tone={r.daysLeft <= 0 ? "damaged" : "held"}>{daysLeftText(r.daysLeft)}</ToneBadge>
                    </div>
                  </div>
                  <p className="text-[15px]">لسه جاي: {r.pieces || "—"}</p>
                  <p className="text-[15px] text-ink-2">
                    تسليم العميل <span className="num">{formatDay(r.due)}</span> — {r.branch}
                  </p>
                  <p className="text-[15px]">
                    {r.sent ? (
                      <>
                        <b>{r.supplier ?? "المورد"}</b> بعته <span className="text-ink-2">— في الطريق للمخزن، {r.kind === "OUTSIDE" ? "المخزن لسه ما سجّلش إنه وصل" : "المخزن لسه ما سجّلش الاستلام"}</span>
                      </>
                    ) : r.orderedDay ? (
                      <>
                        عند <b>{r.supplier ?? "المورد"}</b> <span className="text-ink-2">— اتطلب <span className="num">{formatDay(r.orderedDay)}</span>
                        {r.expected ? <> · متوقع <span className="num">{formatDay(r.expected)}</span></> : null}</span>
                        {r.expected && r.expected < today ? <span className="font-medium text-danger" data-testid="supplier-day-passed"> — ميعاد المورد عدّى</span> : null}
                      </>
                    ) : r.orderOn && r.orderOn <= today ? (
                      <span className="font-medium text-danger" data-testid="order-today">
                        {r.orderOn === today ? "اطلبه من المورد النهارده" : <>كان لازم يتطلب من المورد يوم <span className="num">{formatDay(r.orderOn)}</span></>}
                        {r.supplier ? ` (${r.supplier})` : ""}
                      </span>
                    ) : (
                      <span className="font-medium text-danger">لسه ما اتطلبش من المورد{r.supplier ? ` (${r.supplier})` : ""}</span>
                    )}
                  </p>
                </Link>
                {canMove && r.contractNumber ? (
                  <div className="mt-2">
                    <MoveDate r={r} today={today} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {!all && shown.length > FIRST ? (
            <Button className="mt-2 min-h-12 w-full sm:w-auto" onClick={() => setAll(true)}>
              اعرض الباقي (<span className="num">{shown.length - FIRST}</span>)
            </Button>
          ) : null}
        </>
      )}
    </Section>
  );
}

/**
 * Owner 2026-12-21 (DECISIONS 112): after the call with the supplier, move the customer's date
 * with a reason; the branch manager and the salesperson are told and the contract page shows it.
 */
function MoveDate({ r, today }: { r: SupplierDueRow; today: string }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const done = {
    success: "الميعاد اتغيّر — مدير الفرع والسيلز جالهم إشعار",
    onSuccess: () => {
      setOpen(false);
      setDate("");
      setReason("");
    },
  };
  // A «تصنيع» line has no request: it moves the same contract date by its own id.
  const byRequest = useAction(changeDateFromSupplierAction, done);
  const byLine = useAction(changeDateFromOutsideAction, done);
  const a = r.kind === "OUTSIDE" ? byLine : byRequest;
  const save = () => (r.kind === "OUTSIDE" ? byLine.run({ itemId: r.id, date, reason }) : byRequest.run({ productionRequestId: r.id, date, reason }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">غيّر ميعاد التسليم</Button>
      </DialogTrigger>
      <DialogContent title={`ميعاد تسليم عقد ${r.contractNumber}`}>
        <p className="mb-3 text-[15px] text-ink-2">
          الميعاد دلوقتي <span className="num">{formatDay(r.due)}</span>. لو المورد قالك ميعاد تاني، اكتبه هنا مع السبب.
        </p>
        <Field label="الميعاد الجديد للعميل" htmlFor={`sd-${r.id}`} error={a.fieldErrors.date}>
          <Input id={`sd-${r.id}`} type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="w-48" />
        </Field>
        <Field label="السبب" htmlFor={`sr-${r.id}`} error={a.fieldErrors.reason} hint="بيوصل لمدير الفرع وللسيلز عشان يكلّموا العميل، وبيظهر في صفحة العقد">
          <Textarea id={`sr-${r.id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={`مثلاً: ${r.supplier ?? "المورد"} مستني القماش`} />
        </Field>
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending || !date || reason.trim().length < 3} onClick={save}>
          {a.pending ? "بيتحفظ..." : "احفظ"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
