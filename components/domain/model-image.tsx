"use client";

import { useState } from "react";
import { Sofa } from "lucide-react";
import { cn } from "@/lib/utils";

const SIZES = { sm: "size-12", md: "size-20", lg: "h-44 w-full sm:h-56" } as const;

/** A model's picture (catalog, contract form, contract page); a quiet placeholder when it has none. */
export function ModelImage({ url, name, size = "sm", className }: { url: string | null | undefined; name: string; size?: keyof typeof SIZES; className?: string }) {
  const [broken, setBroken] = useState(false);
  const box = cn("shrink-0 overflow-hidden rounded-[10px] border border-sand bg-band", SIZES[size], className);
  if (!url || broken) {
    return (
      <span className={cn(box, "flex items-center justify-center text-ink-2")} aria-hidden>
        <Sofa className="size-5" />
      </span>
    );
  }
  return (
    <span className={box}>
      {/* External catalog images (the website's CDN): plain img, no optimizer round-trip. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={name} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cn("size-full", size === "lg" ? "object-contain" : "object-cover")} />
    </span>
  );
}
