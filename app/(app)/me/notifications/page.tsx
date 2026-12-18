import { requireActor } from "@/lib/auth/session";
import { myNotificationSettings } from "@/domain/queries/whatsapp";
import { PageHeader } from "@/components/domain/page";
import { NotificationSettings } from "./settings-form";
import { PushSetup } from "@/components/domain/push-setup";
import { myPush } from "@/domain/queries/push";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "إعدادات الإشعارات" };

export default async function MyNotificationsPage() {
  const actor = await requireActor();
  const s = await myNotificationSettings(actor.id, actor.role);
  const push = await myPush(actor.realId ?? actor.id);
  return (
    <>
      <PageHeader title="إعدادات الإشعارات" subtitle="إشعارات السيستم بتوصلك هنا دايمًا؛ اختار إيه اللي يوصلك كمان على الموبايل" />
      {push.publicKey ? (
        <div className="mb-6 space-y-2">
          <PushSetup publicKey={push.publicKey} myEndpoints={push.endpoints} />
          {push.devices.length ? (
            <p className="text-[14px] text-ink-2" data-testid="push-devices">
              شغالة على: {push.devices.map((d) => `${d.label ?? "جهاز"}${d.lastSuccessAt ? ` (آخر إشعار ${formatDateTime(d.lastSuccessAt)})` : ""}`).join("، ")}
            </p>
          ) : null}
        </div>
      ) : null}
      <NotificationSettings s={s} isCeo={actor.role === "CEO"} hasPush={push.devices.length > 0} />
    </>
  );
}
