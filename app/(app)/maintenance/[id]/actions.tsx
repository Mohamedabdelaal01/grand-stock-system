"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { completeMaintenanceAction, scheduleMaintenanceAction } from "@/app/actions/maintenance";

const OTHER = "__other";

/** Who goes and when (DECISIONS 114): a technician from the admin list, or a typed name. */
export function ScheduleMaintenance({ maintenanceId, staff, today, again }: { maintenanceId: string; staff: string[]; today: string; again: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(staff[0] ?? OTHER);
  const [typed, setTyped] = useState("");
  const [date, setDate] = useState(today);
  const a = useAction(scheduleMaintenanceAction, {
    success: "الميعاد اتحدد — السيلز ومدير الفرع جالهم إشعار",
    onSuccess: () => {
      setOpen(false);
      router.refresh();
    },
  });
  const technician = pick === OTHER ? typed.trim() : pick;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={again ? "secondary" : "primary"}>{again ? "غيّر الميعاد" : "حدد مين يروح"}</Button>
      </DialogTrigger>
      <DialogContent title="مين هيروح للعميل وإمتى">
        {staff.length ? (
          <Field label="الفني" htmlFor="mtech">
            <Select id="mtech" value={pick} onChange={(e) => setPick(e.target.value)}>
              {staff.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
              <option value={OTHER}>حد تاني</option>
            </Select>
          </Field>
        ) : null}
        {pick === OTHER ? (
          <Field label={staff.length ? "اسمه" : "الفني"} htmlFor="mtyped" error={a.fieldErrors.technician}>
            <Input id="mtyped" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
        ) : null}
        <Field label="اليوم" htmlFor="mdate" error={a.fieldErrors.visitDate}>
          <Input id="mdate" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="w-48" />
        </Field>
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending || technician.length < 2 || !date} onClick={() => a.run({ maintenanceId, technician, visitDate: date })}>
          {a.pending ? "بيتحفظ..." : "احفظ"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

/** «خلصت» with what was done. */
export function CompleteMaintenance({ maintenanceId }: { maintenanceId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const a = useAction(completeMaintenanceAction, {
    success: "الصيانة اتقفلت",
    onSuccess: () => {
      setOpen(false);
      router.refresh();
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>خلصت</Button>
      </DialogTrigger>
      <DialogContent title="الصيانة خلصت؟">
        <Field label="اتعمل إيه" htmlFor="mnote" error={a.fieldErrors.note} hint="مثلاً: اتغيّرت المفصلة واتظبط الباب">
          <Textarea id="mnote" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending || note.trim().length < 3} onClick={() => a.run({ maintenanceId, note: note.trim() })}>
          {a.pending ? "بيتحفظ..." : "اقفل الطلب"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
