"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { ProductionBadge, ToneBadge, UrgentBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { advanceProductionAction, factoryInfoAction, finishOutsideAction, orderFromSupplierAction, orderOutsideAction } from "@/app/actions/production";
import type { SheetRow } from "@/domain/queries/production";
import type { FactoryOutsideRow } from "@/domain/contracts/outside";
import { StartProduction } from "../production/[id]/start-production";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

const PURPOSE_AR = { CONTRACT: "عقد", DISPLAY: "للعرض", STOCK: "للمخزون" } as const;
const FIRST = 20;

function SupplierPick({ label, value, suppliers, hints, onChange, disabled }: { label: string; value: string; suppliers: string[]; hints: Record<string, string>; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <Select aria-label={label} className="h-12 min-w-0 flex-1 basis-44" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">اختار المورد</option>
      {suppliers.map((s) => (
        <option key={s} value={s}>{hints[s] ? `${s} (عنده ${hints[s]})` : s}</option>
      ))}
    </Select>
  );
}

// Orange is for what waits on this person now: start, order, or a day that passed (one look tells them apart).

/** Pick who makes it, then one press (DECISIONS 103). */
function OrderRow({ r, suppliers, hints }: { r: SheetRow; suppliers: string[]; hints: Record<string, string> }) {
  const router = useRouter();
  const [supplier, setSupplier] = useState(r.supplier ?? "");
  const order = useAction(orderFromSupplierAction, { success: "اتسجل — الحالة بقت تحت التصنيع", onSuccess: () => router.refresh() });
  const options = r.supplier && !suppliers.includes(r.supplier) ? [...suppliers, r.supplier] : suppliers;
  return (
    <>
      <SupplierPick label={`مورد ${r.code}`} value={supplier} suppliers={options} hints={hints} onChange={setSupplier} disabled={order.pending} />
      <Button variant="primary" className="min-h-12 flex-1 basis-40" disabled={order.pending || !supplier} onClick={() => void order.run({ productionRequestId: r.id, supplier })}>
        {order.pending ? "لحظة..." : "اتطلب من المورد"}
      </Button>
    </>
  );
}

/** Work that runs late needs a new day: one field, saved as soon as it is picked. */
function NewDay({ r, today }: { r: SheetRow; today: string }) {
  const router = useRouter();
  const [day, setDay] = useState(r.expected ?? "");
  const info = useAction(factoryInfoAction, { success: "الميعاد اتحفظ", onSuccess: () => router.refresh(), onError: () => setDay(r.expected ?? "") });
  return (
    <label className="flex w-full items-center gap-2 text-[15px]">
      <span className="text-ink-2">هيخلص يوم</span>
      <input
        type="date"
        dir="ltr"
        aria-label={`متوقع يجهز ${r.code}`}
        className="h-11 flex-1 rounded-[10px] border border-sand-2 bg-surface px-3"
        value={day}
        min={today}
        disabled={info.pending}
        onChange={(e) => {
          setDay(e.target.value);
          if (e.target.value >= today && e.target.value !== r.expected) void info.run({ productionRequestId: r.id, expectedReadyDate: e.target.value, factoryNote: r.note });
        }}
      />
    </label>
  );
}

function RequestCard({ r, suppliers, hints, canEdit, today }: { r: SheetRow; suppliers: string[]; hints: Record<string, string>; canEdit: boolean; today: string }) {
  const late = r.status === "IN_PROGRESS" && !!r.expected && r.expected < today;
  const closed = r.status === "RECEIVED" || r.status === "CANCELLED";
  return (
    <li className={cn("rounded-[10px] border bg-surface px-3 py-3", late ? "border-danger" : "border-sand", closed && "opacity-70")} data-testid={`card-${r.code}`}>
      <Link href={`/production/${r.id}`} className="block">
        <span className="flex flex-wrap items-start justify-between gap-2">
          <span className="text-[18px] font-bold leading-snug">{r.model} — {r.finish}</span>
          <span className="flex gap-1">
            {r.urgent ? <UrgentBadge /> : null}
            {r.status === "RECEIVED" ? <ToneBadge tone="done">{r.statusText}</ToneBadge> : <ProductionBadge status={r.status} viaSupplier={!!r.orderedDay} />}
          </span>
        </span>
        <span className="block text-[16px]">{r.pieces || "—"}</span>
        <span className="block text-[15px] text-ink-2">
          {r.contractNumber ? <>عقد <bdi dir="ltr" className="num">{r.contractNumber}</bdi></> : PURPOSE_AR[r.purpose]} — {r.branch}
          {r.deliveryDate ? <> — العميل هيستلم <span className="num">{formatDay(r.deliveryDate)}</span></> : null}
        </span>
        {r.supplier && r.status !== "NEW" ? <span className="block text-[15px] text-ink-2">المورد: <b className="text-ink">{r.supplier}</b></span> : null}
        {r.startOn && r.status === "NEW" ? (
          <span className="block text-[15px] text-ink-2" data-testid="order-on">
            لسه بدري: {r.supplierOn ? "اطلبه من المورد يوم" : "ابدأ فيه يوم"} <span className="num">{formatDay(r.startOn)}</span>
          </span>
        ) : null}
        {r.expected && r.status === "IN_PROGRESS" && !canEdit ? <span className="block text-[15px] text-ink-2">هيخلص يوم <span className="num">{formatDay(r.expected)}</span></span> : null}
        {late ? <span className="block text-[15px] font-bold text-danger">كان المفروض يخلص يوم <span className="num">{formatDay(r.expected)}</span></span> : null}
      </Link>
      {canEdit && (r.status === "NEW" || r.status === "IN_PROGRESS") ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {r.supplierOn && r.status === "NEW" ? <OrderRow r={r} suppliers={suppliers} hints={hints} /> : null}
          {r.supplierOn && r.status === "IN_PROGRESS" && r.orderedDay ? (
            <ConfirmAction label="المورد بعته" variant={late ? "primary" : "secondary"} className="min-h-12 flex-1" title={`${r.supplier ?? "المورد"} بعت الطلب للمخزن؟`} confirmLabel="أيوه بعته" action={advanceProductionAction} payload={{ productionRequestId: r.id, to: "READY" }} success="المخزن جاله إشعار يستلمه" />
          ) : null}
          {!r.supplierOn && r.status === "NEW" ? <StartProduction id={r.id} expected={r.expected && r.expected >= today ? r.expected : ""} today={today} className="min-h-12 flex-1" /> : null}
          {!r.supplierOn && r.status === "IN_PROGRESS" ? (
            <ConfirmAction label="خلص" variant={late ? "primary" : "secondary"} className="min-h-12 flex-1" title="الطلب خلص وجاهز للمخزن؟" confirmLabel="أيوه خلص" action={advanceProductionAction} payload={{ productionRequestId: r.id, to: "READY" }} success="المخزن جاله إشعار بالاستلام" />
          ) : null}
          {r.status === "IN_PROGRESS" ? <NewDay key={r.expected ?? ""} r={r} today={today} /> : null}
        </div>
      ) : null}
    </li>
  );
}

/** DECISIONS 123: the sheet on a phone — a card per request with its one next step as a big button. */
export function RequestCards({ rows, ...rest }: { rows: SheetRow[]; suppliers: string[]; hints: Record<string, string>; canEdit: boolean; today: string }) {
  const [n, setN] = useState(FIRST);
  if (!rows.length) return <p className="rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-6 text-center text-ink-2">مفيش طلبات هنا</p>;
  return (
    <>
      <ul className="space-y-2.5">
        {rows.slice(0, n).map((r) => (
          <RequestCard key={r.id} r={r} {...rest} />
        ))}
      </ul>
      {rows.length > n ? (
        <Button className="mt-3 min-h-12 w-full" onClick={() => setN(n + FIRST)}>
          اعرض كمان (<span className="num">{rows.length - n}</span>)
        </Button>
      ) : null}
    </>
  );
}

function OutsideCard({ r, suppliers, hints, canEdit }: { r: FactoryOutsideRow; suppliers: string[]; hints: Record<string, string>; canEdit: boolean }) {
  const router = useRouter();
  const [supplier, setSupplier] = useState("");
  const order = useAction(orderOutsideAction, { success: (d) => `اتطلب من ${d.supplier} — بقى في شغله`, onSuccess: () => router.refresh() });
  const ordered = !!r.orderedDay;
  return (
    <li className={cn("rounded-[10px] border border-sand bg-surface px-3 py-3", !r.open && "opacity-70")} data-outside={r.id} data-testid={`outside-row-${r.contractNumber}`}>
      <p className="flex flex-wrap items-start justify-between gap-2">
        <span className="text-[18px] font-bold leading-snug">{r.category} تصنيع</span>
        <ToneBadge tone={r.open ? "prod" : "done"}>{r.statusText}</ToneBadge>
      </p>
      <p className="text-[16px]">{r.what}</p>
      <p className="text-[15px]">{r.note}</p>
      <p className="text-[15px] text-ink-2">
        عقد <bdi dir="ltr" className="num">{r.contractNumber}</bdi> — {r.branch}
        {r.promised ? <> — العميل هيستلم <span className="num">{formatDay(r.promised)}</span></> : null}
      </p>
      <p className="text-[15px] text-ink-2">
        بياخد <span className="num">{Math.round(r.sets * 10) / 10}</span> طقم من الطاقة
        {ordered && r.supplier ? <> — المورد: <b className="text-ink">{r.supplier}</b></> : null}
      </p>
      {r.startOn ? (
        <p className="text-[15px] text-ink-2" data-testid="order-on">
          لسه بدري: {r.supplierFlow ? "اطلبه من المورد يوم" : "يبدأ يوم"} <span className="num">{formatDay(r.startOn)}</span>
        </p>
      ) : null}
      {canEdit && r.open ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {r.supplierFlow && !ordered ? (
            <>
              <SupplierPick label={`مورد ${r.contractNumber}`} value={supplier} suppliers={suppliers} hints={hints} onChange={setSupplier} disabled={order.pending} />
              <Button variant="primary" className="min-h-12 flex-1 basis-40" disabled={order.pending || !supplier} onClick={() => void order.run({ itemId: r.id, supplier })}>
                {order.pending ? "لحظة..." : "اتطلب من المورد"}
              </Button>
            </>
          ) : (
            <ConfirmAction
              label={r.supplierFlow ? "المورد بعته" : "خلصت"}
              variant="primary"
              className="min-h-12 flex-1"
              title={r.supplierFlow ? `${r.supplier ?? "المورد"} بعته للمخزن؟` : "المصنع خلّصه؟"}
              confirmLabel={r.supplierFlow ? "أيوه بعته" : "أيوه خلص"}
              action={finishOutsideAction}
              payload={{ itemId: r.id }}
              success={r.supplierFlow ? "اتسجّل إن المورد بعته" : "اتسجّل إنه خلص"}
            />
          )}
        </div>
      ) : null}
    </li>
  );
}

export function OutsideCards({ rows, ...rest }: { rows: FactoryOutsideRow[]; suppliers: string[]; hints: Record<string, string>; canEdit: boolean }) {
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <OutsideCard key={r.id} r={r} {...rest} />
      ))}
    </ul>
  );
}
