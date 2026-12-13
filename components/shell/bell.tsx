"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import Link from "next/link";

export function BellLink({ dark = false }: { dark?: boolean }) {
  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: async () => {
      const r = await fetch("/api/notifications", { cache: "no-store" });
      if (!r.ok) return { unread: 0 };
      return (await r.json()) as { unread: number };
    },
  });
  const n = data?.unread ?? 0;
  return (
    <Link
      href="/notifications"
      aria-label={n ? `الإشعارات — ${n} جديدة` : "الإشعارات"}
      className={`relative inline-flex size-12 items-center justify-center rounded-full ${dark ? "text-side-text hover:bg-white/10" : "text-ink hover:bg-band"}`}
    >
      <Bell className="size-6" aria-hidden />
      {n > 0 ? (
        <span className="absolute end-1.5 top-1.5 min-w-5 rounded-full bg-brand px-1 text-center text-[12px] font-bold leading-5 text-ink num">
          {n > 99 ? "99+" : n}
        </span>
      ) : null}
    </Link>
  );
}
