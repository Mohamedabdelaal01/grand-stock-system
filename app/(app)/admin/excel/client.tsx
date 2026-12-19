"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { importCatalogAction, importOpeningAction } from "@/app/actions/admin";

function Errors({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <div role="alert" className="mt-3 rounded-[10px] bg-danger-tint p-3 text-[15px] text-danger">
      <p className="font-bold">مفيش حاجة اتسجلت — صلّح الأخطاء دي وارفع تاني:</p>
      <ul className="mt-1 list-disc ps-5">{list.map((e) => <li key={e}>{e}</li>)}</ul>
    </div>
  );
}

export function ImportCatalog() {
  const ref = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  return (
    <form
      ref={ref}
      className="rounded-[10px] border border-sand bg-surface p-4"
      action={(fd) =>
        start(async () => {
          setErrors([]);
          setDone(null);
          const r = await importCatalogAction(fd).catch(() => ({ ok: false as const, error: "ما اتسجلش — جرّب تاني" }));
          if (!r.ok) { toast.error(r.error); setErrors([r.error]); return; }
          if (!r.data.ok) { setErrors(r.data.errors); return; }
          const s = r.data.summary!;
          const msg = `اتسجل: ${s.models} موديل جديد، ${s.finishes} تشطيب، ${s.variants} منتج، ${s.pieces} قطعة طقم${s.images ? `، ${s.images} صورة اتحدّثت` : ""}${s.renamed ? `، ${s.renamed} تشطيب اسمه اتعدّل` : ""}${s.counts ? `، ${s.counts} قطعة عددها في الطقم اتعدّل` : ""}`;
          toast.success("الكتالوج اتحدّث");
          setDone(msg);
          ref.current?.reset();
        })
      }
    >
      <Field label="ملف الكتالوج (xlsx)" htmlFor="cf"><Input id="cf" name="file" type="file" accept=".xlsx" required /></Field>
      <Button type="submit" variant="primary" disabled={pending}>{pending ? "بيتراجع..." : "ارفع الكتالوج"}</Button>
      {done ? <p role="status" className="mt-3 rounded-[10px] bg-success-tint p-3 text-success">{done}</p> : null}
      <Errors list={errors} />
    </form>
  );
}

export function ImportOpening({ locations, labels }: { locations: { id: string; nameAr: string }[]; labels: boolean }) {
  const ref = useRef<HTMLFormElement>(null);
  const key = useRef(crypto.randomUUID());
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<{ count: number; unitIds: string[] } | null>(null);
  return (
    <form
      ref={ref}
      className="rounded-[10px] border border-sand bg-surface p-4"
      action={(fd) =>
        start(async () => {
          setErrors([]);
          setDone(null);
          fd.set("requestId", key.current);
          const r = await importOpeningAction(fd).catch(() => ({ ok: false as const, error: "ما اتسجلش — النت فيه مشكلة، جرّب تاني" }));
          if (!r.ok) { toast.error(r.error); setErrors([r.error]); return; }
          if (!r.data.ok) { setErrors(r.data.errors); return; }
          key.current = crypto.randomUUID();
          toast.success(`اتضاف ${r.data.result.count} قطعة`);
          setDone({ count: r.data.result.count, unitIds: r.data.result.unitIds });
          ref.current?.reset();
        })
      }
    >
      <Field label="المكان" htmlFor="ol">
        <Select id="ol" name="locationId" required>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
      </Field>
      <Field label="ملف الرصيد (xlsx)" htmlFor="of"><Input id="of" name="file" type="file" accept=".xlsx" required /></Field>
      <Button type="submit" variant="primary" disabled={pending}>{pending ? "بيتسجل..." : "ارفع الرصيد"}</Button>
      {done ? (
        <div role="status" className="mt-3 rounded-[10px] bg-success-tint p-3 text-success">
          <p className="font-bold">اتضاف {done.count} قطعة.</p>
          {labels ? <Button asChild variant="primary" className="mt-2"><a href={`/labels?units=${done.unitIds.join(",")}`} target="_blank" rel="noopener">اطبع الملصقات</a></Button> : null}
        </div>
      ) : null}
      <Errors list={errors} />
    </form>
  );
}
