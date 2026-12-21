import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { PageHeader } from "@/components/domain/page";
import { Card, CardBody } from "@/components/ui/card";
import { timeMachineState } from "@/domain/admin/time-machine";
import { addDays, weekdayLabel } from "@/domain/contracts/dates";
import { TimeMachineForm } from "./form";
import { DemoLoad } from "./load";

export const metadata = { title: "آلة الزمن" };

/** Owner 2026-12-21: the demo's «آلة الزمن» — try any coming day as if it had come. */
export default async function TimeMachinePage() {
  const actor = await requireActor();
  assertCan(actor, "admin.settings");
  const s = timeMachineState();
  if (!s.allowed) notFound();
  return (
    <>
      <PageHeader title="آلة الزمن" subtitle="في الديمو بس: خلّي السيستم يشوف النهارده يوم تاني" />
      <Card className="mb-4" data-testid="time-machine-state">
        <CardBody>
          <p className="text-lg">
            السيستم شايف النهارده: <b>{weekdayLabel(s.today)}</b>
          </p>
          <p className="text-[15px] text-ink-2">
            {s.offset ? <>النهارده الحقيقي {weekdayLabel(s.realToday)} — يعني إنت قدّام بـ <span className="num">{s.offset}</span> يوم.</> : "ده النهارده الحقيقي."}
          </p>
        </CardBody>
      </Card>
      <TimeMachineForm today={s.today} realToday={s.realToday} max={addDays(s.realToday, 365)} />
      <p className="mt-4 text-[15px] text-ink-2">
        لما تغيّر اليوم، السيستم بيشغّل مهام اليوم على طول: التنبيهات، والحجز قبل ميعاد العميل، والمتابعة مع المورد، وقفل العقود اللي جه ميعادها. وأي حاجة تعملها بعد كده بتتسجّل بالتاريخ ده.
        مينفعش ترجع قبل النهارده الحقيقي.
      </p>
      <DemoLoad />
    </>
  );
}
