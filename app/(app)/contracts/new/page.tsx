import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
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
  const [tree, settings] = await Promise.all([catalogTree(), getSettings(prisma)]);
  return (
    <>
      <PageHeader
        title="عقد جديد"
        subtitle={actor.role === "BRANCH_MANAGER" ? "اللي موجود هيتسكّن على العقد على طول" : "اللي موجود هيتمسك لحد موافقة مدير الفرع"}
      />
      <ContractWizard tree={tree} displayAllowed={settings.displayUnitsReservable} isManager={actor.role === "BRANCH_MANAGER"} holdHours={settings.approvalHoldHours} promisedRequired={settings.promisedDateRequired} today={cairoToday()} />
    </>
  );
}
