import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { ROLE_AR } from "@/lib/permissions";
import { navFor, pageItem, type NavItem } from "@/lib/nav";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { logoutAction } from "@/app/(auth)/actions";
import { PageHeader, Section } from "@/components/domain/page";
import { NavIcon } from "@/components/domain/icon";
import { Button } from "@/components/ui/button";

export const metadata = { title: "المزيد" };

function Row({ l }: { l: NavItem }) {
  return (
    <Link href={l.href} aria-label={l.label} className="flex min-h-16 items-center gap-3 rounded-[10px] border border-sand bg-surface px-4 py-2.5 hover:border-ink-2">
      <NavIcon name={l.icon} className="size-6 shrink-0 text-ink-2" />
      <span className="min-w-0 flex-1">
        <span className="block font-bold">{l.label}</span>
        {l.hint ? <span className="block text-[15px] text-ink-2">{l.hint}</span> : null}
      </span>
      <ChevronLeft aria-hidden className="size-5 shrink-0 text-ink-3 ltr:rotate-180" />
    </Link>
  );
}

/** DECISIONS 123: everything a role opens now and then, by subject, each with a line on what it is for. */
export default async function MorePage() {
  const u = await requireUser();
  const nav = navFor(u, { labels: await labelsEnabled(prisma) });
  // Daily pages that found no room in the phone's tabs.
  const rest = nav.daily.filter((d) => !nav.tabs.some((t) => t.href === d.href));
  const account: NavItem[] = [
    { href: "/help", label: "إزاي أعمل…؟", icon: "help", hint: "خطوات كل حاجة بالراحة" },
    pageItem("/notifications"),
    { href: "/me", label: "حسابي", icon: "users", hint: `${u.nameAr} — ${ROLE_AR[u.role]}` },
  ];
  const groups = [...(rest.length ? [{ title: "كل يوم", items: rest }] : []), ...nav.rare, { title: "حسابي", items: account }];
  return (
    <>
      <PageHeader title="المزيد" subtitle="كل حاجة تانية في السيستم" />
      {groups.map((g) => (
        <Section key={g.title} title={g.title}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((l) => (
              <li key={l.href}>
                <Row l={l} />
              </li>
            ))}
          </ul>
        </Section>
      ))}
      <form action={logoutAction}>
        <Button type="submit">خروج</Button>
      </form>
    </>
  );
}
