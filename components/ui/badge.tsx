import * as React from "react";
import { cn } from "@/lib/utils";

export function Badge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[14px] font-medium leading-6",
        className,
      )}
      {...props}
    />
  );
}

/** Orange counter: only for "needs your action" numbers. */
export function ActionCount({ count, label }: { count: number; label?: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={label ?? `${count} محتاج إجراء`}
      className="inline-flex min-w-6 items-center justify-center rounded-full bg-brand px-1.5 text-[13px] font-bold leading-6 text-ink num"
    >
      {count}
    </span>
  );
}
