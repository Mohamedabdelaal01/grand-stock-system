import { requireActor } from "@/lib/auth/session";
import { myNotificationSettings } from "@/domain/queries/whatsapp";
import { PageHeader } from "@/components/domain/page";
import { NotificationSettings } from "./settings-form";

export const metadata = { title: "إعدادات الإشعارات" };

export default async function MyNotificationsPage() {
  const actor = await requireActor();
  const s = await myNotificationSettings(actor.id, actor.role);
  return (
    <>
      <PageHeader title="إعدادات الإشعارات" subtitle="إشعارات السيستم بتوصلك هنا دايمًا؛ اختار إيه اللي يوصلك كمان على واتساب" />
      <NotificationSettings s={s} isCeo={actor.role === "CEO"} />
    </>
  );
}
