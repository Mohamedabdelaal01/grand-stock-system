"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { createTransferAction } from "@/app/actions/ops";
import { REASON_AR } from "../reasons";

type Loc = { id: string; nameAr: string; type: string };

export function NewTransferForm({ locations }: { locations: Loc[] }) {
  const router = useRouter();
  const wh = locations.find((l) => l.type === "WAREHOUSE");
  const [from, setFrom] = useState(wh?.id ?? "");
  const [to, setTo] = useState(locations.find((l) => l.type === "BRANCH")?.id ?? "");
  const [reason, setReason] = useState<keyof typeof REASON_AR>("DISPLAY");
  const [note, setNote] = useState("");
  const a = useAction(createTransferAction, { success: (r) => `اتعمل التحويل ${r.code}`, onSuccess: (r) => router.push(`/transfers/${r.id}`) });
  const same = from === to;
  return (
    <form
      className="max-w-lg rounded-[10px] border border-sand bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run({ fromLocationId: from, toLocationId: to, reason, note: note.trim() || null });
      }}
    >
      <Field label="من" htmlFor="tf">
        <Select id="tf" value={from} onChange={(e) => setFrom(e.target.value)}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
      </Field>
      <Field label="إلى" htmlFor="tt" error={same ? "لازم يكون مكان تاني" : undefined}>
        <Select id="tt" value={to} onChange={(e) => setTo(e.target.value)}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
      </Field>
      <Field label="السبب" htmlFor="tr">
        <Select id="tr" value={reason} onChange={(e) => setReason(e.target.value as keyof typeof REASON_AR)}>
          {Object.entries(REASON_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </Field>
      <Field label="ملاحظة (اختياري)" htmlFor="tn">
        <Textarea id="tn" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Button type="submit" variant="primary" disabled={same || !from || !to || a.pending}>
        {a.pending ? "بيتعمل..." : "اعمل التحويل وابدأ امسح"}
      </Button>
    </form>
  );
}
