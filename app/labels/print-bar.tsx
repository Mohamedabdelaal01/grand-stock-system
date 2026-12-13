"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { labelsPrintedAction } from "@/app/actions/ops";

export function PrintBar({ unitIds, count, sheets, skip }: { unitIds: string[]; count: number; sheets: number; skip: number }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [s, setS] = useState(String(skip));
  const [done, setDone] = useState(false);
  const a = useAction(labelsPrintedAction, { success: "اتسجل إن الملصقات اتطبعت", onSuccess: () => setDone(true) });
  return (
    <div className="no-print sticky top-0 z-10 border-b border-sand bg-cream/95 px-4 py-3 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
        <Link href="/" className="text-ink-2 hover:text-ink">رجوع</Link>
        <p className="font-bold">{count} ملصق — {sheets} صفحة A4</p>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const q = new URLSearchParams(sp.toString());
            q.set("skip", s);
            router.replace(`/labels?${q.toString()}`);
          }}
        >
          <label htmlFor="skip" className="text-[15px]">ابدأ بعد</label>
          <Input id="skip" className="h-10 w-16 text-center num" dir="ltr" inputMode="numeric" value={s} onChange={(e) => setS(e.target.value)} />
          <span className="text-[15px]">ملصق مستعمل</span>
          <Button type="submit" size="sm" variant="ghost">طبّق</Button>
        </form>
        <div className="ms-auto flex gap-2">
          <Button variant="primary" onClick={() => window.print()}>اطبع</Button>
          <Button disabled={done || a.pending} onClick={() => a.run({ unitIds })}>{done ? "اتسجلت" : "اتطبعت تمام"}</Button>
        </div>
      </div>
    </div>
  );
}
