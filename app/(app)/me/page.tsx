import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { ROLE_AR } from "@/lib/permissions";
import { navFor } from "@/lib/nav";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { logoutAction } from "@/app/(auth)/actions";
import { PageHeader, Code } from "@/components/domain/page";
import { NavIcon } from "@/components/domain/icon";
import { Button } from "@/components/ui/button";

export const metadata = { title: "حسابي" };

export default async function MePage() {
  const u = await requireUser();
  const nav = navFor(u, { labels: await labelsEnabled(prisma) });
  const links = [...nav.tabs, ...nav.more].filter((l, i, a) => a.findIndex((x) => x.href === l.href) === i);
  return (
    <>
      <PageHeader title={u.nameAr} subtitle={`${ROLE_AR[u.role]}${u.locationName ? ` — ${u.locationName}` : ""}`} />
      <dl className="mb-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-[10px] border border-sand bg-surface p-4">
        <dt className="text-ink-2">اسم المستخدم</dt><dd><Code>{u.username}</Code></dd>
        <dt className="text-ink-2">الموبايل</dt><dd><Code>{u.phone}</Code></dd>
      </dl>
      <ul className="mb-6 grid gap-2 sm:grid-cols-2">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="flex min-h-12 items-center gap-3 rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
              <NavIcon name={l.icon} className="size-5 text-ink-2" />
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button asChild><Link href="/me/notifications">إعدادات الإشعارات</Link></Button>
        <Button asChild><Link href="/change-password">غيّر الباسورد</Link></Button>
        <form action={logoutAction}>
          <Button type="submit" variant="ghost">خروج</Button>
        </form>
      </div>
    </>
  );
}
