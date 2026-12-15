"use client";

import { useEffect, useRef, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

/** A text box (wait for a pause), as opposed to a select or checkbox (apply at once). */
function isTyping(t: EventTarget) {
  return t instanceof HTMLInputElement && t.type !== "checkbox" && t.type !== "radio";
}

/**
 * A GET search form that updates the page while you type (short pause) or change a filter, and
 * shows everything again as soon as the box is emptied. Enter and the button still work.
 */
export function LiveSearchForm({ className, children, delay = 300 }: { className?: string; children: React.ReactNode; delay?: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function go() {
    const form = formRef.current;
    if (!form) return;
    const u = new URLSearchParams();
    for (const [k, v] of new FormData(form)) {
      if (typeof v === "string" && v.trim() !== "") u.set(k, v.trim());
    }
    const qs = u.toString();
    if (qs === last.current) return;
    last.current = qs;
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  function schedule(wait: number) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(go, wait);
  }

  return (
    <form
      ref={formRef}
      role="search"
      aria-busy={pending}
      className={cn(className, pending && "opacity-90")}
      onInput={(e) => { if (isTyping(e.target)) schedule(delay); }}
      onChange={(e) => { if (!isTyping(e.target)) schedule(0); }}
      onSubmit={(e) => { e.preventDefault(); last.current = null; schedule(0); }}
    >
      {children}
    </form>
  );
}
