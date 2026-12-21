"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { runDailyJobsAction, setTodayAction } from "@/app/actions/admin";

const plus = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function TimeMachineForm({ today, realToday, max }: { today: string; realToday: string; max: string }) {
  const [day, setDay] = useState(today);
  // A full reload so every page (and this browser's own clock) starts from the new day.
  const reload = () => window.location.reload();
  const set = useAction(setTodayAction, { success: (o) => `السيستم بقى شايف النهارده ${o.today}`, onSuccess: reload });
  const jobs = useAction(runDailyJobsAction, { success: "اتشغّلت مهام اليوم", onSuccess: reload });
  const busy = set.pending || jobs.pending;
  return (
    <div className="space-y-3" data-testid="time-machine-form">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="خلّي النهارده" htmlFor="tm-day">
          <Input id="tm-day" type="date" dir="ltr" min={realToday} max={max} value={day} onChange={(e) => setDay(e.target.value)} className="w-44" />
        </Field>
        <Button variant="primary" className="mb-4" disabled={busy || !day || day === today} onClick={() => void set.run({ day })}>
          روح لليوم ده
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void set.run({ day: plus(today, 1) })}>
          يوم لقدّام
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void set.run({ day: plus(today, 7) })}>
          أسبوع لقدّام
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void jobs.run({})}>
          شغّل مهام اليوم تاني
        </Button>
        <Button size="sm" variant="ghost" disabled={busy || today === realToday} onClick={() => void set.run({ day: null })}>
          رجّع للنهارده الحقيقي
        </Button>
      </div>
    </div>
  );
}
