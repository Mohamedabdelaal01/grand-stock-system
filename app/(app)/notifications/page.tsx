import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { timeAgo } from "@/lib/format";
import { MarkAllRead, NotificationLink } from "./client";

export const metadata = { title: "الإشعارات" };

export default async function NotificationsPage() {
  const actor = await requireActor();
  const items = await prisma.notification.findMany({ where: { userId: actor.id }, orderBy: { createdAt: "desc" }, take: 100 });
  const unread = items.filter((i) => !i.readAt).length;
  return (
    <>
      <PageHeader title="الإشعارات" subtitle={unread ? `${unread} جديدة` : undefined} action={<div className="flex flex-wrap items-center gap-2">{unread ? <MarkAllRead /> : null}<Link href="/me/notifications" className="text-[15px] underline underline-offset-4">إعدادات الإشعارات</Link></div>} />
      {items.length === 0 ? (
        <EmptyState title="مفيش إشعارات" hint="هيوصلك هنا أي حاجة محتاجاك أو حصلت على شغلك." />
      ) : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li key={n.id}>
              <NotificationLink id={n.id} href={n.link} unread={!n.readAt}>
                <div className="flex items-start justify-between gap-3">
                  <p className="font-bold">{n.titleAr}</p>
                  <span className="shrink-0 text-[14px] text-ink-3">{timeAgo(n.createdAt)}</span>
                </div>
                {n.bodyAr ? <p className="text-[15px] text-ink-2">{n.bodyAr}</p> : null}
              </NotificationLink>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
