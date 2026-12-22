"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { promisedDateFloorAction, updatePromisedDateAction } from "@/app/actions/contracts";
import { weekdayLabel } from "@/domain/contracts/dates";

/**
 * Follow-up 03 B: the contract's branch manager moves the customer's date (reason required).
 * DECISIONS 125: later is free; earlier stops at the day the unfinished work allows, shown here.
 */
export function PromisedDateEdit({ contractId, current, today }: { contractId: string; current: string | null; today: string }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(current ?? "");
  const [reason, setReason] = useState("");
  const [floor, setFloor] = useState<{ day: string; why: string | null } | null>(null);
  const a = useAction(updatePromisedDateAction, { success: "الميعاد اتغيّر — السيلز والمصنع جالهم إشعار", onSuccess: () => setOpen(false) });
  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (o) void promisedDateFloorAction({ contractId }).then((r) => setFloor(r.ok ? r.data : null));
  };
  // Earlier than the floor is refused by the server too; a day already behind it can only move later.
  const min = floor && floor.day > today ? (current && floor.day > current ? current : floor.day) : today;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm">غيّر الميعاد</Button>
      </DialogTrigger>
      <DialogContent title="ميعاد التسليم للعميل">
        <Field label="الميعاد الجديد" htmlFor="pd" error={a.fieldErrors.date}>
          <Input id="pd" type="date" min={min} value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="w-48" />
        </Field>
        {floor && floor.day > today ? (
          <p className="mb-3 text-[15px] text-ink-2" data-testid="date-floor">
            {current && floor.day >= current ? "الميعاد ده مينفعش يتقدّم. " : ""}
            أقرب ميعاد ممكن: <b>{weekdayLabel(floor.day)}</b>
            {floor.why ? ` — ${floor.why}` : ""}
          </p>
        ) : null}
        <Field label="السبب" htmlFor="pr" error={a.fieldErrors.reason} hint="بيوصل للسيلز ولمديرين أقسام المصنع اللي شغالين على العقد">
          <Textarea id="pr" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
        </Field>
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending || !date || reason.trim().length < 3} onClick={() => a.run({ contractId, date, reason })}>
          {a.pending ? "بيتحفظ..." : "احفظ"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
