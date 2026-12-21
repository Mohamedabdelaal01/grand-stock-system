import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan, can, roleFor } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getProduction } from "@/domain/queries/production";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ModelImage } from "@/components/domain/model-image";
import { ProductionBadge, PurposeBadge, ReworkBadge, UrgentBadge } from "@/components/domain/status-badge";
import { RejectionList } from "@/components/domain/rejection-list";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { advanceProductionAction, cancelProductionAction } from "@/app/actions/production";
import { OrderFromSupplier } from "./order-supplier";
import { supplierChoices } from "@/domain/factory/supplier-capacity";
import { getSettings, labelsEnabled } from "@/domain/core/settings";
import { isReceivable } from "@/domain/production/state";
import { supplierDivisions } from "@/config/company";
import { bytes, formatDateTime, formatDay, isoDay } from "@/lib/format";
import { FactoryInfoForm } from "./factory-info";
import { ReceiveForm } from "./receive-form";
import { StartProduction } from "./start-production";
import { cairoToday, weekdayLabel } from "@/domain/contracts/dates";
import { formatSets, requestPlan } from "@/domain/factory/capacity";
import { contractState } from "@/domain/contracts/readiness";
import { ContractRest } from "@/components/domain/contract-rest";

export const metadata = { title: "طلب تصنيع" };

const ACTION_AR: Record<string, string> = {
  "production.create": "اتعمل الطلب",
  "production.in_progress": "المصنع بدأ",
  "production.ready": "جاهز للاستلام",
  "production.info": "تحديث من المصنع",
  "production.cancel": "اتلغى",
  "production.receive": "استلام في المخزن",
  "production.contract_cancelled": "العقد اتلغى",
  "offer.accept": "قطعة اتسكّنت من المخزون بدل التصنيع",
  "production.rework": "اترفض قطع في الاستلام — رجع للتصنيع",
  "production.reorder": "اتغيّر دوره في طابور المصنع",
  "production.supplier": "اتختار المورد",
  "production.supplier_order": "اتطلب من المورد",
};

export default async function ProductionPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const labels = await labelsEnabled(prisma);
  assertCan(actor, "production.view");
  const { id } = await params;
  let r;
  try {
    r = await getProduction(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const isFactory = actsAs(actor, "production.advance", "FACTORY_MANAGER");
  const cancelAs = roleFor(actor, "production.cancel");
  const isOwnBM = cancelAs === "BRANCH_MANAGER" && actor.locationId === r.branchId;
  const isWH = can(actor, "production.receive");
  const receivable = isReceivable(r.status);
  // DECISIONS 103: upholstery is ordered from a supplier with one button; no manual status after that.
  const supplierFlow = (supplierDivisions as readonly string[]).includes(r.division.code);
  const warehouses = isWH && receivable ? await prisma.location.findMany({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } }) : [];
  const rest = r.contract && r.status !== "CANCELLED" ? await contractState(prisma, r.contract.id) : null;
  const plan = await requestPlan(prisma, r);
  // DECISIONS 113: each supplier's load and the day this request would be done there.
  const ordering = isFactory && supplierFlow && r.status === "NEW" ? await supplierChoices(prisma, r) : null;
  const backHref = isFactory ? "/factory/requests" : isWH ? "/warehouse" : "/production";

  return (
    <>
      <PageHeader
        back={{ href: backHref, label: "الطلبات" }}
        title={
          <span className="flex items-center gap-3">
            <ModelImage url={r.variant.model.imageUrl} name={r.variant.model.nameAr} size="md" />
            <span>
              {r.variant.model.nameAr} — {r.variant.finish.nameAr}
            </span>
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Code>{r.code}</Code>
            <ProductionBadge status={r.status} viaSupplier={!!r.supplierOrderedAt} />
            <PurposeBadge purpose={r.purpose} contractNumber={r.contract?.contractNumber} />
            {r.priority === "URGENT" ? <UrgentBadge /> : null}
            {r.reworkCount > 0 ? <ReworkBadge count={r.reworkCount} /> : null}
          </span>
        }
        action={
          isFactory && supplierFlow && r.status === "NEW" ? (
            <OrderFromSupplier id={r.id} supplier={r.supplier} suppliers={(await getSettings(prisma)).suppliers} choices={ordering?.choices} due={ordering?.due ?? null} />
          ) : isFactory && r.supplierOrderedAt && r.status === "IN_PROGRESS" ? (
            <ConfirmAction label="المورد بعته" variant="primary" title={`${r.supplier ?? "المورد"} بعت الطلب للمخزن؟`} confirmLabel="أيوه بعته" action={advanceProductionAction} payload={{ productionRequestId: r.id, to: "READY" }} success="المخزن جاله إشعار يستلمه" />
          ) : isFactory && (supplierFlow || r.supplierOrderedAt) ? undefined : isFactory && r.status === "NEW" ? (
            <StartProduction id={r.id} expected={isoDay(r.expectedReadyDate) || plan?.endDay || ""} planned={plan?.endDay ?? null} today={cairoToday()} />
          ) : isFactory && r.status === "IN_PROGRESS" ? (
            <ConfirmAction label="جاهز للاستلام" variant="primary" title="الطلب خلص وجاهز للمخزن؟" confirmLabel="جاهز" action={advanceProductionAction} payload={{ productionRequestId: r.id, to: "READY" }} success="المخزن جاله إشعار بالاستلام" />
          ) : undefined
        }
      />

      <Card className="mb-5">
        <CardBody className="grid gap-1 sm:grid-cols-2">
          <p><span className="text-ink-2">الفرع: </span>{r.branch.nameAr}</p>
          <p><span className="text-ink-2">قسم المصنع: </span>{r.division.nameAr}</p>
          <p><span className="text-ink-2">طلبه: </span>{r.requesterName}</p>
          {r.contract ? (
            <p>
              <span className="text-ink-2">العقد: </span>
              {actor.role === "FACTORY_MANAGER" ? (
                <Code>{r.contract.contractNumber}</Code>
              ) : (
                <Link href={`/contracts/${r.contract.id}`} className="underline underline-offset-4"><Code>{r.contract.contractNumber}</Code> — {r.contract.customerName}</Link>
              )}
            </p>
          ) : null}
          <p><span className="text-ink-2">رايح لـ: </span>{r.destination.nameAr}</p>
          <p><span className="text-ink-2">اتعمل: </span>{formatDateTime(r.createdAt)}</p>
          {r.neededBy ? <p><span className="text-ink-2">محتاجه يوم: </span>{formatDay(r.neededBy)}</p> : null}
          {r.supplier ? <p><span className="text-ink-2">المورد: </span>{r.supplier}</p> : null}
          {r.supplierOrderedAt ? <p><span className="text-ink-2">اتطلب من المورد: </span>{formatDateTime(r.supplierOrderedAt)}</p> : null}
          {r.expectedReadyDate ? <p><span className="text-ink-2">المصنع متوقع يخلص: </span>{formatDay(r.expectedReadyDate)}</p> : null}
          {plan ? (
            <p className="sm:col-span-2" data-testid="queue-plan">
              <span className="text-ink-2">دوره في المصنع: </span>
              رقم <span className="num">{plan.position}</span> من <span className="num">{plan.total}</span> — <span className="num">{formatSets(plan.sets)}</span> طقم — حسب طاقة القسم ({formatSets(plan.capacity)} في اليوم) يخلص {weekdayLabel(plan.endDay)}
            </p>
          ) : null}
          {r.factoryNote ? <p className="sm:col-span-2"><span className="text-ink-2">ملاحظة المصنع: </span>{r.factoryNote}</p> : null}
          {r.notes ? <p className="sm:col-span-2"><span className="text-ink-2">ملاحظات الفرع: </span>{r.notes}</p> : null}
          {r.cancelReason ? <p className="sm:col-span-2 text-danger">سبب الإلغاء: {r.cancelReason}</p> : null}
        </CardBody>
      </Card>

      {rest ? (
        <Section title="باقي العقد">
          <ContractRest state={rest} requestId={r.id} linkDivisionId={actor.role === "FACTORY_MANAGER" ? actor.factoryDivisionId ?? null : undefined} />
        </Section>
      ) : null}

      <Section title="القطع">
        <Table>
          <THead>
            <tr><TH>القطعة</TH><TH>المطلوب</TH><TH>اتستلم</TH></tr>
          </THead>
          <tbody>
            {r.lines.map((l) => (
              <TR key={l.id}>
                <TD>{l.pieceSku.pieceType.nameAr}</TD>
                <TD className="num">{l.qty}</TD>
                <TD className="num">{l.qtyReceived}</TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Section>

      {r.attachment ? (
        <Section title="ملف المواصفات">
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
            <FileText className="size-5" aria-hidden />
            <span className="flex-1">{r.attachment.originalName} <span className="text-ink-2 num">({bytes(r.attachment.sizeBytes)})</span></span>
            <Button asChild size="sm"><a href={`/api/attachments/${r.attachment.id}`} target="_blank" rel="noopener">افتح</a></Button>
            <Button asChild size="sm" variant="ghost"><a href={`/api/attachments/${r.attachment.id}?download=1`}>نزّل</a></Button>
          </div>
        </Section>
      ) : null}

      {isFactory && (r.status === "NEW" || r.status === "IN_PROGRESS" || r.status === "READY") ? (
        <Section title="الميعاد والملاحظة">
          <FactoryInfoForm id={r.id} expected={isoDay(r.expectedReadyDate)} note={r.factoryNote ?? ""} />
        </Section>
      ) : null}

      {isWH && !receivable && r.supplierOrderedAt && r.status === "IN_PROGRESS" ? (
        <Section title="استلام في المخزن">
          <p className="text-[15px] text-ink-2" data-testid="waiting-supplier">
            لسه عند {r.supplier ?? "المورد"}. تقدر تسجّل الاستلام بعد ما مدير الانتريهات يدوس «المورد بعته».
          </p>
        </Section>
      ) : null}

      {isWH && receivable ? (
        <Section title="استلام في المخزن">
          <ReceiveForm
            id={r.id}
            purpose={r.purpose}
            warehouses={warehouses.map((w) => ({ id: w.id, name: w.nameAr }))}
            lines={r.lines.filter((l) => l.qty - l.qtyReceived > 0).map((l) => ({ id: l.id, name: l.pieceSku.pieceType.nameAr, remaining: l.qty - l.qtyReceived }))}
            canReject={can(actor, "production.reject")}
            labels={labels && can(actor, "labels.print")}
            bins={(await getSettings(prisma)).warehouseBins}
          />
        </Section>
      ) : null}

      {r.rejections.length ? (
        <Section title={`المرفوض (${r.rejections.reduce((n, x) => n + x.qty, 0)})`}>
          <RejectionList rows={r.rejections} showRequest={false} />
          {r.status === "IN_PROGRESS" || r.status === "READY" ? (
            <p className="mt-2 text-[15px] text-ink-2">القطع المرفوضة لسه على المصنع — بتظهر على العقد &quot;تحت التصنيع&quot;.</p>
          ) : null}
        </Section>
      ) : null}

      {r.receivedUnitIds.length && labels && can(actor, "labels.print") ? (
        <Section title={`القطع اللي اتستلمت (${r.receivedUnitIds.length})`}>
          <Button asChild variant={r.status === "RECEIVED" ? "primary" : "secondary"}>
            <a href={`/labels?units=${r.receivedUnitIds.join(",")}`} target="_blank" rel="noopener">اطبع الملصقات</a>
          </Button>
        </Section>
      ) : null}

      {r.transfers.length ? (
        <Section title="تحويلات العرض">
          <ul className="space-y-2">
            {r.transfers.map((t) => (
              <li key={t.id}><Link className="underline underline-offset-4" href={`/transfers/${t.id}`}><Code>{t.code}</Code></Link></li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="اللي حصل">
        <ol className="space-y-2 border-s-2 border-sand ps-4">
          {r.timeline.map((t) => (
            <li key={t.id}>
              <p className="font-medium">{t.action === "production.ready" && r.supplierOrderedAt ? "المورد بعته" : ACTION_AR[t.action] ?? t.action}</p>
              <p className="text-[14px] text-ink-2">{t.userName} — {formatDateTime(t.createdAt)}</p>
            </li>
          ))}
        </ol>
      </Section>

      {(isOwnBM && r.status === "NEW") || (cancelAs === "FACTORY_MANAGER" && (r.status === "NEW" || r.status === "IN_PROGRESS")) ? (
        <div className="mt-8 border-t border-sand pt-4">
          <ConfirmAction
            label="الغي الطلب"
            variant="danger"
            title="تلغي طلب التصنيع؟"
            description={cancelAs === "FACTORY_MANAGER" ? "الفرع هيجيله إشعار بالسبب" : "المصنع هيجيله إشعار، والقطع هترجع ناقصة على العقد"}
            confirmLabel="الغي"
            confirmVariant="dangerSolid"
            reason="required"
            action={cancelProductionAction}
            payload={{ productionRequestId: r.id }}
            success="الطلب اتلغى"
          />
        </div>
      ) : null}
    </>
  );
}
