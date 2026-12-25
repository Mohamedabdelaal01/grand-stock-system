import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { HomeTask } from "@/domain/queries/home";
import type { IconName } from "@/lib/nav";
import { NavIcon } from "./icon";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** One thing to do: how many, what it is, and what to press. The whole card opens it. */
export function TaskCard({ t, quiet = false }: { t: HomeTask; quiet?: boolean }) {
  return (
    <Link
      href={t.href}
      data-testid={`task-${t.key}`}
      className={cn(
        "flex items-center gap-3 rounded-[10px] border bg-surface px-3 hover:border-ink-2",
        quiet ? "min-h-16 py-2.5" : "min-h-20 py-3.5 sm:px-4",
        t.late ? "border-danger" : "border-sand",
      )}
    >
      <span className={cn("flex shrink-0 items-center justify-center rounded-full", quiet ? "size-10" : "size-12", t.late ? "bg-danger-tint text-danger" : "bg-band text-ink")}>
        <NavIcon name={t.icon} className={quiet ? "size-5" : "size-6"} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block leading-snug font-bold", quiet ? "text-[16px]" : "text-[18px]", t.late && "text-danger")}>{t.title}</span>
        <span className="block text-[15px] text-ink-2">{t.hint}</span>
      </span>
      <span
        className={cn(
          "num shrink-0 rounded-full text-center font-bold",
          quiet ? "min-w-9 bg-band px-2 text-[16px] leading-8 text-ink" : "min-w-11 bg-brand px-2.5 text-[20px] leading-10 text-ink",
        )}
      >
        {formatNumber(t.count)}
      </span>
      <ChevronLeft aria-hidden className="size-5 shrink-0 text-ink-3 ltr:rotate-180" />
    </Link>
  );
}

/** A big button for something the person starts himself. */
export function ActionTile({ href, label, icon, primary = false }: { href: string; label: string; icon: IconName; primary?: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-[10px] border px-3 py-4 text-center text-[17px] font-bold leading-snug",
        primary ? "border-brand bg-brand text-ink hover:bg-brand-hover" : "border-sand-2 bg-surface hover:border-ink-2",
      )}
    >
      <NavIcon name={icon} className="size-8" />
      {label}
    </Link>
  );
}
