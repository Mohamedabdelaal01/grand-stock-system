"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { factoryInfoAction } from "@/app/actions/production";

export function FactoryInfoForm({ id, expected, note }: { id: string; expected: string; note: string }) {
  const [date, setDate] = useState(expected);
  const [text, setText] = useState(note);
  const a = useAction(factoryInfoAction, { success: "اتحفظ — الفرع جاله إشعار" });
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4">
      <Field label="متوقع يخلص يوم" htmlFor="exp">
        <Input id="exp" type="date" value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="max-w-56" />
      </Field>
      <Field label="ملاحظة للفرع" htmlFor="fnote">
        <Textarea id="fnote" value={text} onChange={(e) => setText(e.target.value)} rows={2} />
      </Field>
      <Button disabled={a.pending} onClick={() => a.run({ productionRequestId: id, expectedReadyDate: date || null, factoryNote: text || null })}>
        {a.pending ? "لحظة..." : "احفظ"}
      </Button>
    </div>
  );
}
