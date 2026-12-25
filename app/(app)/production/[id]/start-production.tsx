"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { advanceProductionAction } from "@/app/actions/production";
import { weekdayLabel } from "@/domain/contracts/dates";

/** Follow-up 03 C4: starting a request needs the expected ready date (entered or confirmed). */
export function StartProduction({ id, expected, planned, today, className }: { id: string; expected: string; planned?: string | null; today: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(expected);
  const a = useAction(advanceProductionAction, { success: "المصنع بدأ — الفرع جاله إشعار", onSuccess: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="primary" className={className}>ابدأ التصنيع</Button>
      </DialogTrigger>
      <DialogContent title="تبدأ تصنيع الطلب ده؟">
        <Field label="متوقع يجهز يوم" htmlFor="start-exp" error={a.fieldErrors.expectedReadyDate} hint={`${planned ? `حسب جدول المصنع يخلص ${weekdayLabel(planned)}. ` : ""}الميعاد ده بيوصل للفرع وللقسم التاني لو العقد مشترك`}>
          <Input id="start-exp" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="w-48" />
        </Field>
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending || !date} onClick={() => a.run({ productionRequestId: id, to: "IN_PROGRESS", expectedReadyDate: date })}>
          {a.pending ? "لحظة..." : "ابدأ"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
