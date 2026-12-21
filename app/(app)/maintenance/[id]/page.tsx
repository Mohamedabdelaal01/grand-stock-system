import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { getMaintenance } from "@/domain/maintenance/queries";
import { MAINTENANCE_REASON_AR } from "@/domain/maintenance/labels";
import { isDomainError } from "@/domain/core/errors";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { Card, CardBody } from "@/components/ui/card";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { MaintenanceBadge } from "@/components/domain/maintenance-card";
import { cancelMaintenanceAction } from "@/app/actions/maintenance";
import { cairoToday } from "@/domain/contracts/dates";
import { formatDateTime, formatDay } from "@/lib/format";
import { ScheduleMaintenance, CompleteMaintenance } from "./actions";

export const metadata = { title: "طلب صيانة" };

export default async function MaintenanceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "maintenance.view");
  const { id } = await params;
  let m;
  try {
    m = await getMaintenance(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const open = m.status === "OPEN" || m.status === "SCHEDULED";
  const staff = open && m.canManage ? (await getSettings(prisma)).maintenanceStaff : [];
  return (
    <>
      <PageHeader
        back={{ href: "/maintenance", label: "الصيانة" }}
        title={
          <>
            صيانة <Code>{m.code}</Code>
          </>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <MaintenanceBadge status={m.status} /> {m.branch.nameAr}
          </span>
        }
      />
      <Card className="mb-5">
        <CardBody className="grid gap-1 sm:grid-cols-2">
          <p>
            <span className="text-ink-2">العقد: </span>
            <Link href={`/contracts/${m.contract.id}`} className="underline">
              <Code>{m.contract.contractNumber}</Code>
            </Link>
          </p>
          <p>
            <span className="text-ink-2">العميل: </span>
            {m.contract.customerName}
            {m.contract.customerPhone ? (
              <>
                {" "}— <bdi dir="ltr">{m.contract.customerPhone}</bdi>
              </>
            ) : null}
          </p>
          <p className="sm:col-span-2">
            <span className="text-ink-2">القطع: </span>
            {m.pieces.map((p) => `${p.label}${p.qty > 1 ? ` × ${p.qty}` : ""}`).join("، ")}
          </p>
          <p className="sm:col-span-2">
            <span className="text-ink-2">{MAINTENANCE_REASON_AR[m.reason]}: </span>
            {m.problem}
          </p>
          <p className="text-[14px] text-ink-2 sm:col-span-2">
            سجّله {m.createdByName} — {formatDateTime(m.createdAt)}
          </p>
        </CardBody>
      </Card>

      {m.photos.length ? (
        <Section title="الصور">
          <div className="flex flex-wrap gap-2">
            {m.photos.map((pid, i) => (
              <a key={pid} href={`/api/attachments/${pid}`} target="_blank" rel="noopener" aria-label={`صورة ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/attachments/${pid}`} alt={`صورة ${i + 1}`} className="size-24 rounded-[10px] border border-sand object-cover" />
              </a>
            ))}
          </div>
        </Section>
      ) : null}

      <Section title="مين هيروح">
        {m.visitDate ? (
          <p data-testid="maintenance-visit">
            <b>{m.technician}</b> يوم <span className="num">{formatDay(m.visitDate)}</span>
            {m.scheduledByName ? <span className="text-ink-2"> — حدده {m.scheduledByName}</span> : null}
          </p>
        ) : (
          <p className="text-ink-2">لسه ما اتحددش.</p>
        )}
        {open && m.canManage ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <ScheduleMaintenance maintenanceId={m.id} staff={staff} today={cairoToday()} again={m.status === "SCHEDULED"} />
            <CompleteMaintenance maintenanceId={m.id} />
            <ConfirmAction
              label="الغي الطلب"
              variant="ghost"
              title="تلغي طلب الصيانة؟"
              description="مثلاً العميل صلّحها بنفسه، أو القطعة هترجع مرتجع"
              confirmLabel="الغي"
              confirmVariant="dangerSolid"
              reason="required"
              action={cancelMaintenanceAction}
              payload={{ maintenanceId: m.id }}
              success="طلب الصيانة اتلغى"
            />
          </div>
        ) : null}
      </Section>

      {m.status === "DONE" ? (
        <Section title="خلصت">
          <p>{m.doneNote}</p>
          <p className="text-[14px] text-ink-2">
            {m.doneByName} — {m.doneAt ? formatDateTime(m.doneAt) : ""}
          </p>
        </Section>
      ) : null}
      {m.status === "CANCELLED" ? (
        <Section title="اتلغت">
          <p>{m.cancelReason}</p>
          <p className="text-[14px] text-ink-2">
            {m.cancelledByName} — {m.cancelledAt ? formatDateTime(m.cancelledAt) : ""}
          </p>
        </Section>
      ) : null}
    </>
  );
}
