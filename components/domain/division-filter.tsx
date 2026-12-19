import Link from "next/link";
import { cn } from "@/lib/utils";

/** Follow-up 03: a division-less factory manager (and CEO/ADMIN) can narrow factory screens. */
export function DivisionFilter({ base, current, divisions }: { base: string; current: string | null; divisions: { code: string; label: string }[] }) {
  const items = [{ code: null as string | null, label: "الكل" }, ...divisions];
  return (
    <nav aria-label="قسم المصنع" className="mb-4 flex flex-wrap gap-2">
      {items.map((d) => (
        <Link
          key={d.code ?? "all"}
          href={d.code ? `${base}${base.includes("?") ? "&" : "?"}div=${d.code}` : base}
          aria-current={current === d.code ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-[15px]",
            current === d.code ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2",
          )}
        >
          {d.label}
        </Link>
      ))}
    </nav>
  );
}
