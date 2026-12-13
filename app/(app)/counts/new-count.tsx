"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { createCountAction } from "@/app/actions/ops";

type Opt = { id: string; nameAr: string };

export function NewCountForm({ locations, categories, counters }: { locations: Opt[]; categories: Opt[]; counters: (Opt & { role: string })[] }) {
  const router = useRouter();
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [cat, setCat] = useState("");
  const [who, setWho] = useState(counters.find((c) => c.role === "COUNTER")?.id ?? "");
  const [blind, setBlind] = useState(true);
  const a = useAction(createCountAction, { success: (r) => `اتفتحت جلسة ${r.code}`, onSuccess: (r) => router.push(`/counts/${r.id}`) });
  return (
    <form
      className="grid gap-x-3 rounded-[10px] border border-sand bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run({ locationId: loc, categoryId: cat || null, assignedTo: who || null, isBlind: blind });
      }}
    >
      <Field label="المكان" htmlFor="cl">
        <Select id="cl" value={loc} onChange={(e) => setLoc(e.target.value)}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
      </Field>
      <Field label="القسم" htmlFor="cc">
        <Select id="cc" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">كل الأقسام (جرد كامل)</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.nameAr}</option>)}
        </Select>
      </Field>
      <Field label="العدّاد" htmlFor="cw">
        <Select id="cw" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">أنا هعدّ بنفسي</option>
          {counters.map((c) => <option key={c.id} value={c.id}>{c.nameAr}</option>)}
        </Select>
      </Field>
      <div className="flex flex-col justify-end pb-4">
        <label className="flex min-h-12 items-center gap-2">
          <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} className="size-5 accent-ink" />
          جرد أعمى (العدّاد ما يشوفش المتوقع)
        </label>
      </div>
      <div className="sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="primary" disabled={!loc || a.pending}>{a.pending ? "بتتفتح..." : "افتح الجلسة"}</Button>
      </div>
    </form>
  );
}
