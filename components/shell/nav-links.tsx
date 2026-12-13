"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import type { NavItem } from "@/lib/nav";
import { NavIcon } from "@/components/domain/icon";

function isActive(path: string, href: string, all: NavItem[]) {
  if (path === href) return true;
  if (!path.startsWith(href + "/")) return false;
  // Prefer the most specific match (e.g. /contracts/new over /contracts).
  return !all.some((o) => o.href !== href && o.href.startsWith(href) && (path === o.href || path.startsWith(o.href + "/")));
}

export function SidebarLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <ul className="space-y-1">
      {items.map((it) => {
        const active = isActive(path, it.href, items);
        return (
          <li key={it.href}>
            <Link
              href={it.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex h-11 items-center gap-3 rounded-[10px] px-3 text-[15px] font-medium text-side-text hover:bg-white/5",
                active && "bg-white/10 text-white",
              )}
            >
              {active ? <span aria-hidden className="absolute inset-y-2 start-0 w-1 rounded-full bg-brand" /> : null}
              <NavIcon name={it.icon} />
              {it.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function BottomTabs({ items, badges }: { items: NavItem[]; badges?: Record<string, number> }) {
  const path = usePathname();
  return (
    <nav aria-label="التنقل" className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-sand bg-surface safe-bottom lg:hidden">
      <ul className="mx-auto flex max-w-lg">
        {items.map((it) => {
          const active = isActive(path, it.href, items);
          const badge = badges?.[it.href] ?? 0;
          return (
            <li key={it.href} className="flex-1">
              <Link
                href={it.href}
                aria-current={active ? "page" : undefined}
                className={cn("relative flex h-16 flex-col items-center justify-center gap-0.5 text-[13px] font-medium", active ? "text-ink" : "text-ink-2")}
              >
                {active ? <span aria-hidden className="absolute top-0 h-1 w-10 rounded-b-full bg-brand" /> : null}
                <span className="relative">
                  <NavIcon name={it.icon} className="size-6" />
                  {badge > 0 ? (
                    <span className="absolute -end-2.5 -top-1.5 min-w-5 rounded-full bg-brand ring-2 ring-surface px-1 text-center text-[12px] font-bold leading-5 text-ink num">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  ) : null}
                </span>
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
