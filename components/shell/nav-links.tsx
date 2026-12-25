"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { NavGroup, NavItem } from "@/lib/nav";
import { NavIcon } from "@/components/domain/icon";

const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** The one item to light: the longest address the page is under, else the item it was opened from. */
function activeHref(path: string, items: NavItem[]): string | null {
  const own = items.filter((i) => under(path, i.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return own?.href ?? items.find((i) => i.also?.some((a) => under(path, a)))?.href ?? null;
}

function Count({ n, className }: { n: number; className?: string }) {
  if (n <= 0) return null;
  return <span className={cn("min-w-6 rounded-full bg-brand px-1.5 text-center text-[13px] font-bold leading-6 text-ink num", className)}>{n > 99 ? "99+" : n}</span>;
}

function SideLink({ it, active, badge = 0, small = false }: { it: NavItem; active: boolean; badge?: number; small?: boolean }) {
  return (
    <Link
      href={it.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center gap-3 rounded-[10px] px-3 font-medium text-side-text hover:bg-white/5",
        small ? "h-10 text-[15px]" : "h-13 text-[17px]",
        active && "bg-white/10 text-white",
      )}
    >
      {active ? <span aria-hidden className="absolute inset-y-2 start-0 w-1 rounded-full bg-brand" /> : null}
      <NavIcon name={it.icon} className={small ? "size-5 opacity-80" : "size-6"} />
      <span className="flex-1">{it.label}</span>
      <Count n={badge} />
    </Link>
  );
}

/**
 * Owner 2026-12-22 (DECISIONS 123): what the role opens every day stays in sight, big; the rest is
 * folded in «حاجات تانية» (it opens by itself on one of its pages).
 */
export function SidebarNav({ daily, rare, badges }: { daily: NavItem[]; rare: NavGroup[]; badges?: Record<string, number> }) {
  const path = usePathname();
  const rareItems = rare.flatMap((g) => g.items);
  const active = activeHref(path, [...daily, ...rareItems]);
  const inRare = rareItems.some((i) => i.href === active);
  const [open, setOpen] = useState(false);
  const shown = open || inRare;
  return (
    <>
      <ul className="space-y-1" data-testid="nav-daily">
        {daily.map((it) => (
          <li key={it.href}>
            <SideLink it={it} active={active === it.href} badge={badges?.[it.href]} />
          </li>
        ))}
      </ul>
      {rareItems.length ? (
        <div className="mt-4 border-t border-side-line pt-3">
          <button
            type="button"
            aria-expanded={shown}
            aria-controls="nav-rare"
            onClick={() => setOpen(!shown)}
            className="flex h-11 w-full items-center gap-3 rounded-[10px] px-3 text-[16px] font-medium text-side-text hover:bg-white/5"
          >
            <NavIcon name="more" className="size-5" />
            <span className="flex-1 text-start">حاجات تانية</span>
            <ChevronDown aria-hidden className={cn("size-5 transition-transform", shown && "rotate-180")} />
          </button>
          <div id="nav-rare" hidden={!shown} data-testid="nav-rare">
            {rare.map((g) => (
              <div key={g.title} className="mt-2">
                <p className="px-3 text-[13px] text-side-text/60">{g.title}</p>
                <ul>
                  {g.items.map((it) => (
                    <li key={it.href}>
                      <SideLink it={it} active={active === it.href} badge={badges?.[it.href]} small />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}

const MORE: NavItem = { href: "/more", label: "المزيد", icon: "more", hint: "", also: ["/me", "/help", "/notifications", "/change-password"] };

/** Phone: the role's first four daily pages, then «المزيد» with everything else. */
export function BottomTabs({ items, all, badges }: { items: NavItem[]; all: NavItem[]; badges?: Record<string, number> }) {
  const path = usePathname();
  const tabs = [...items, MORE];
  const hit = activeHref(path, [...all, MORE]);
  // A page that is not one of the tabs was opened from «المزيد».
  const active = hit && !tabs.some((t) => t.href === hit) ? MORE.href : hit;
  return (
    <nav aria-label="التنقل" className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-sand bg-surface safe-bottom lg:hidden">
      <ul className="mx-auto flex max-w-lg">
        {tabs.map((it) => {
          const on = active === it.href;
          return (
            <li key={it.href} className="min-w-0 flex-1">
              <Link
                href={it.href}
                aria-current={on ? "page" : undefined}
                aria-label={it.tab ? it.label : undefined}
                className={cn("relative flex h-17 flex-col items-center justify-center gap-0.5 text-[13px] font-medium", on ? "font-bold text-ink" : "text-ink-2")}
              >
                {on ? <span aria-hidden className="absolute top-0 h-1 w-10 rounded-b-full bg-brand" /> : null}
                <span className="relative">
                  <NavIcon name={it.icon} className="size-6" />
                  <Count n={badges?.[it.href] ?? 0} className="absolute -end-3 -top-2 min-w-5 px-1 text-[12px] leading-5 ring-2 ring-surface" />
                </span>
                <span className="max-w-full truncate px-0.5">{it.tab ?? it.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
