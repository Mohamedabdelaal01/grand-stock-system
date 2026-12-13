"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { saveLocationAction } from "@/app/actions/admin";

type T = "WAREHOUSE" | "BRANCH" | "FACTORY";
type L = { id: string; code: string; nameAr: string; type: T; isActive: boolean; sort: number };

export function LocationDialog({ location }: { location?: L }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ code: location?.code ?? "", nameAr: location?.nameAr ?? "", type: (location?.type ?? "BRANCH") as T, isActive: location?.isActive ?? true, sort: String(location?.sort ?? 0) });
  const a = useAction(saveLocationAction, { success: "اتحفظ", onSuccess: () => setOpen(false) });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={location ? "ghost" : "primary"} size={location ? "sm" : "md"}>
          {location ? "تعديل" : <><Plus className="size-4" aria-hidden /> مكان جديد</>}
        </Button>
      </DialogTrigger>
      <DialogContent title={location ? `تعديل ${location.nameAr}` : "مكان جديد"}>
        <Field label="الاسم" htmlFor="ln" error={a.fieldErrors.nameAr}><Input id="ln" value={f.nameAr} onChange={(e) => set("nameAr", e.target.value)} /></Field>
        <Field label="الكود (إنجليزي)" htmlFor="lc" error={a.fieldErrors.code} hint="بيظهر في رقم العقد والتقارير، مثلاً NSR">
          <Input id="lc" value={f.code} onChange={(e) => set("code", e.target.value.toUpperCase())} dir="ltr" className="text-start font-mono" />
        </Field>
        <Field label="النوع" htmlFor="lt">
          <Select id="lt" value={f.type} onChange={(e) => set("type", e.target.value as T)}>
            <option value="BRANCH">فرع</option>
            <option value="WAREHOUSE">مخزن</option>
            <option value="FACTORY">مصنع</option>
          </Select>
        </Field>
        <Field label="الترتيب" htmlFor="ls"><Input id="ls" value={f.sort} onChange={(e) => set("sort", e.target.value)} dir="ltr" inputMode="numeric" className="w-24 text-center" /></Field>
        {location ? (
          <label className="mb-4 flex min-h-12 items-center gap-2">
            <input type="checkbox" className="size-5 accent-ink" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            شغّال (مينفعش يتوقف وفيه قطع)
          </label>
        ) : null}
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending} onClick={() => a.run({ id: location?.id, ...f, sort: Number(f.sort) || 0 })}>احفظ</Button>
      </DialogContent>
    </Dialog>
  );
}
