"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Section } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { finishOutsideAction, orderOutsideAction } from "@/app/actions/production";
import type { FactoryOutsideRow } from "@/domain/contracts/outside";
import { formatDay } from "@/lib/format";

const formatSets = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

/**
 * DECISIONS 119: «تصنيع» lines of contracts. The old system (the sheet) makes and hands them
 * over; here they only take room — in the wood queue, or in the supplier's week once ordered —
 * until the manager presses «خلصت» / «المورد بعته».
 */
export function OutsideMade({ rows, suppliers, supplierHints, canEdit }: { rows: FactoryOutsideRow[]; suppliers: string[]; supplierHints: Record<string, string>; canEdit: boolean }) {
  if (!rows.length) return null;
  return (
    <Section title={`تصنيع خاص — من الشيت القديم (${rows.length})`}>
      <p className="mb-2 text-[15px] text-ink-2">
        حاجات مخصوصة في عقود جديدة: بتتعمل وتتسلّم من السيستم القديم، والسيستم بيحسبها بس في طاقة المصنع والموردين. الطقم بطقم والقطعة بخُمس طقم.
      </p>
      <ul className="space-y-2" data-testid="outside-made">
        {rows.map((r) => (
          <Row key={r.id} r={r} suppliers={suppliers} supplierHints={supplierHints} canEdit={canEdit} />
        ))}
      </ul>
    </Section>
  );
}

function Row({ r, suppliers, supplierHints, canEdit }: { r: FactoryOutsideRow; suppliers: string[]; supplierHints: Record<string, string>; canEdit: boolean }) {
  const [supplier, setSupplier] = useState("");
  const order = useAction(orderOutsideAction, { success: (d) => `اتطلب من ${d.supplier} — بقى في شغله` });
  const done = useAction(finishOutsideAction, { success: r.supplierFlow ? "اتسجّل إن المورد بعته" : "اتسجّل إنه خلص" });
  const ordered = !!r.orderedDay;
  return (
    <li className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-outside={r.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">
          عقد <bdi className="num">{r.contractNumber}</bdi> — {r.category} تصنيع ({r.isPiece ? "قطعة" : "طقم"} × <span className="num">{r.qty}</span>)
        </p>
        <ToneBadge tone="neutral">
          <span className="num">{formatSets(r.sets)}</span> طقم من الطاقة
        </ToneBadge>
      </div>
      <p className="text-[15px]">{r.note}</p>
      <p className="text-[15px] text-ink-2">
        {r.branch}
        {r.promised ? <> — ميعاد العميل <span className="num">{formatDay(r.promised)}</span></> : null}
      </p>
      {r.supplierFlow ? (
        <p className="text-[15px]">
          {ordered ? (
            <>
              عند <b>{r.supplier}</b> <span className="text-ink-2">— اتطلب <span className="num">{formatDay(r.orderedDay)}</span></span>
            </>
          ) : (
            <span className="font-medium text-danger">لسه ما اتطلبش من المورد</span>
          )}
        </p>
      ) : null}
      {canEdit ? (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          {r.supplierFlow && !ordered ? (
            <>
              <Select aria-label="المورد" value={supplier} onChange={(e) => setSupplier(e.target.value)} className="w-56">
                <option value="">اختار المورد</option>
                {suppliers.map((s) => (
                  <option key={s} value={s}>
                    {s}
                    {supplierHints[s] ? ` (عنده ${supplierHints[s]})` : ""}
                  </option>
                ))}
              </Select>
              <Button size="sm" variant="primary" disabled={!supplier || order.pending} onClick={() => order.run({ itemId: r.id, supplier })}>
                {order.pending ? "بيتسجل..." : "اتطلب من المورد"}
              </Button>
            </>
          ) : (
            <Button size="sm" disabled={done.pending} onClick={() => done.run({ itemId: r.id })}>
              {done.pending ? "بيتسجل..." : r.supplierFlow ? `${r.supplier ?? "المورد"} بعته` : "خلصت"}
            </Button>
          )}
        </div>
      ) : null}
      {order.error || done.error ? (
        <p role="alert" className="mt-2 text-[15px] text-danger">
          {order.error ?? done.error}
        </p>
      ) : null}
    </li>
  );
}
