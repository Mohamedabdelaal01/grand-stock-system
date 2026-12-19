"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { approvePartialDeliveryAction } from "@/app/actions/contracts";
import { Serial } from "@/components/domain/serial";

interface U {
  unitId: string;
  serial: string;
  piece: string;
  location: string;
}

/** Follow-up 03 D3 exception: one partial delivery of the picked units, 48 hours, reason required. */
export function PartialApproval({ contractId, units }: { contractId: string; units: U[] }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const a = useAction(approvePartialDeliveryAction, { success: "الموافقة اتسجلت — المخزن يقدر يسلّم القطع دي مرة واحدة خلال 48 ساعة", onSuccess: () => setOpen(false) });
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">موافقة على تسليم جزئي</Button>
      </DialogTrigger>
      <DialogContent title="موافقة على تسليم جزئي">
        <p className="mb-3 text-[15px] text-ink-2">استثناء لمرة واحدة بس، وبيتسجل باسمك. القطع لازم تكون في مكان واحد.</p>
        <fieldset className="mb-3 space-y-1">
          <legend className="mb-1 font-medium">القطع اللي هتتسلّم</legend>
          {units.map((u) => (
            <label key={u.unitId} className="flex min-h-11 items-center gap-2 rounded-[10px] bg-surface px-3">
              <input type="checkbox" className="size-5" checked={picked.includes(u.unitId)} onChange={() => toggle(u.unitId)} />
              <Serial>{u.serial}</Serial>{u.piece} <span className="text-[14px] text-ink-2">— {u.location}</span>
            </label>
          ))}
        </fieldset>
        <Field label="السبب" htmlFor="pa-reason" error={a.fieldErrors.reason} hint="مثلاً: العميل طلب كتابة يستلم الانتريه الأول">
          <Textarea id="pa-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
        </Field>
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending || !picked.length || reason.trim().length < 3} onClick={() => a.run({ contractId, unitIds: picked, reason })}>
          {a.pending ? "بيتسجل..." : `وافق على ${picked.length} قطعة`}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
