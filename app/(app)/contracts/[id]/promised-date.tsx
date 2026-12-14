"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { updatePromisedDateAction } from "@/app/actions/contracts";

/** Follow-up 03 B: the contract's branch manager moves the customer's date (reason required). */
export function PromisedDateEdit({ contractId, current, today }: { contractId: string; current: string | null; today: string }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(current ?? "");
  const [reason, setReason] = useState("");
  const a = useAction(updatePromisedDateAction, { success: "الميعاد اتغيّر — السيلز والمصنع جالهم إشعار", onSuccess: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">غيّر الميعاد</Button>
      </DialogTrigger>
      <DialogContent title="ميعاد التسليم للعميل">
        <Field label="الميعاد الجديد" htmlFor="pd" error={a.fieldErrors.date}>
          <Input id="pd" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="w-48" />
        </Field>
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
