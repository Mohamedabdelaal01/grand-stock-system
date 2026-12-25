"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { setStockTargetAction } from "@/app/actions/production";
import { normalizeDigits } from "@/domain/core/validation";

const WIDE = "(min-width: 1024px)";

/** Open beside the requests on a computer; folded on a phone so the requests stay on top. */
export function SidePanel({ title, summary, short, children }: { title: string; summary: string; short: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && (window.matchMedia(WIDE).matches || window.location.hash === "#stock-panel")) ref.current.open = true;
  }, []);
  return (
    <details
      ref={ref}
      id="stock-panel"
      className="group mb-6 scroll-mt-20 rounded-[10px] border border-sand bg-cream p-3 lg:sticky lg:top-4 lg:mb-0 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto"
      data-testid="stock-panel"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <h2 className="text-lg">{title}</h2>
        <span className="flex items-center gap-1 text-[15px] text-ink-2">
          {short ? <span className="num rounded-full bg-brand px-2 text-[14px] font-bold text-ink">{short}</span> : null}
          {summary}
          <ChevronDown aria-hidden className="size-5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

/** CEO / ADMIN: how many sets of this model the warehouse should hold; empty = the shared number. */
export function TargetEdit({ variantId, target, own, shared }: { variantId: string; target: number; own: boolean; shared: number }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(own ? String(target) : "");
  const save = useAction(setStockTargetAction, {
    success: "اتحفظ",
    onSuccess: () => {
      setEditing(false);
      router.refresh();
    },
  });
  if (!editing) {
    return (
      <p className="mt-1 flex items-center justify-between gap-2 text-[14px] text-ink-2">
        <span>{own ? "رقم خاص بالموديل ده" : `نفس رقم الإعدادات (${shared})`}</span>
        <Button type="button" variant="ghost" size="sm" className="h-9 px-3" onClick={() => setEditing(true)}>
          غيّر المفروض
        </Button>
      </p>
    );
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = value.trim();
    void save.run({ variantId, target: t === "" ? null : Number(normalizeDigits(t)) });
  };
  return (
    <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-[14px]">
        المفروض يبقى في المخزن (طقم)
        <Input
          inputMode="numeric"
          className="h-10 w-24"
          value={value}
          placeholder={String(shared)}
          onChange={(e) => setValue(e.target.value)}
          aria-describedby={`t-${variantId}`}
          autoFocus
        />
      </label>
      <Button type="submit" variant="primary" size="sm" disabled={save.pending}>
        احفظ
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={save.pending}>
        رجوع
      </Button>
      <p id={`t-${variantId}`} className="w-full text-[13px] text-ink-2">
        سيبه فاضي عشان يمشي على رقم الإعدادات ({shared}).
      </p>
    </form>
  );
}
