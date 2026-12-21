import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { maintenancePieces } from "@/domain/maintenance/queries";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Code } from "@/components/domain/page";
import { MaintenanceForm } from "./form";

export const metadata = { title: "طلب صيانة" };

/** Owner 2026-12-21 (DECISIONS 114): opened from a contract with delivered pieces. */
export default async function NewMaintenancePage({ searchParams }: { searchParams: Promise<{ contract?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "maintenance.record");
  const { contract } = await searchParams;
  if (!contract) notFound();
  let data;
  try {
    data = await maintenancePieces(actor, contract);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  return (
    <>
      <PageHeader
        back={{ href: `/contracts/${data.contract.id}`, label: "العقد" }}
        title={
          <>
            طلب صيانة — عقد <Code>{data.contract.contractNumber}</Code>
          </>
        }
        subtitle={`${data.contract.customerName}. القطعة بتفضل عند العميل؛ لو هترجع اعمل مرتجع.`}
      />
      {data.pieces.length ? (
        <MaintenanceForm contractId={data.contract.id} pieces={data.pieces} />
      ) : (
        <p className="rounded-[10px] border border-sand bg-surface px-3 py-3 text-ink-2">العميل لسه ما استلمش قطع من العقد ده.</p>
      )}
    </>
  );
}
