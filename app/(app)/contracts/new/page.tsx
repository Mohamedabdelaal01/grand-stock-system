import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { catalogTree } from "@/domain/queries/catalog";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/domain/page";
import { ContractWizard } from "./wizard";
import { cairoToday } from "@/domain/contracts/dates";

export const metadata = { title: "عقد جديد" };

export default async function NewContractPage() {
  const actor = await requireActor();
  assertCan(actor, "contract.create", "تسجيل العقود للسيلز ومدير الفرع");
  const isManager = actsAs(actor, "reservation.decide", "BRANCH_MANAGER");
  const [tree, settings] = await Promise.all([catalogTree(), getSettings(prisma)]);
  return (
    <>
      <PageHeader
        title="عقد جديد"
        subtitle={isManager ? "اللي موجود هيتسكّن على العقد على طول" : "اللي موجود هيتمسك لحد موافقة مدير الفرع"}
      />
      <ContractWizard tree={tree} displayAllowed={settings.displayUnitsReservable} isManager={isManager} holdHours={settings.approvalHoldHours} promisedRequired={settings.promisedDateRequired} today={cairoToday()} />
    </>
  );
}
