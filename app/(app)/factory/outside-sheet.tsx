"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { finishOutsideAction, orderOutsideAction } from "@/app/actions/production";
import type { FactoryOutsideRow } from "@/domain/contracts/outside";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useWide } from "@/hooks/use-wide";
import { OutsideCards } from "./cards";
import { DATE_COLS, EMPTY, HeaderFilter, type Range } from "./sheet";

const formatSets = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

interface Col {
  key: string;
  label: string;
  value: (r: FactoryOutsideRow) => string;
  width: string;
}
const COLS: Col[] = [
  { key: "contract", label: "العقد", value: (r) => r.contractNumber, width: "min-w-28" },
  { key: "model", label: "المطلوب", value: (r) => `${r.category} تصنيع`, width: "min-w-36" },
  { key: "status", label: "الحالة", value: (r) => r.statusText, width: "min-w-40" },
  { key: "delivery", label: "ميعاد التسليم", value: (r) => r.promised ?? EMPTY, width: "min-w-28" },
  { key: "supplier", label: "المورد", value: (r) => r.supplier ?? EMPTY, width: "min-w-36" },
  { key: "ordered", label: "اتطلب من المورد", value: (r) => r.orderedDay ?? EMPTY, width: "min-w-36" },
  { key: "pieces", label: "القطع", value: (r) => r.what, width: "min-w-40" },
  { key: "sets", label: "من الطاقة", value: (r) => `${formatSets(r.sets)} طقم`, width: "min-w-24" },
  { key: "branch", label: "الفرع", value: (r) => r.branch, width: "min-w-24" },
  { key: "note", label: "ملاحظة السيلز", value: (r) => r.note, width: "min-w-48" },
  { key: "created", label: "تاريخ كتابة العقد", value: (r) => r.createdDay, width: "min-w-28" },
];
const SUPPLIER_COLS = new Set(["supplier", "ordered"]);

/**
 * Owner 2026-12-21 (DECISIONS 119): «طلبات المخصوص» — the «تصنيع» lines of contracts as a sheet like
 * «طلبات الفروع الاستاندر»: same column filters and date ranges. The old system makes and hands
 * them over; here they take factory room (wood: until «خلصت»; upholstery: in the supplier's week
 * from «اتطلب من المورد» until «المورد بعته»).
 */
export function OutsideSheet({
  rows,
  suppliers,
  supplierHints,
  showSupplier,
  canEdit,
  today,
}: {
  rows: FactoryOutsideRow[];
  suppliers: string[];
  supplierHints: Record<string, string>;
  showSupplier: boolean;
  canEdit: boolean;
  today: string;
}) {
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [ranges, setRanges] = useState<Record<string, Range>>({});
  const cols = showSupplier ? COLS : COLS.filter((c) => !SUPPLIER_COLS.has(c.key));

  const passes = (r: FactoryOutsideRow, skip?: string) => {
    for (const c of cols) {
      if (c.key === skip) continue;
      const f = filters[c.key];
      if (f && !f.includes(c.value(r))) return false;
      const rg = ranges[c.key];
      if (rg) {
        const v = c.value(r);
        if (v === EMPTY || (rg.from && v < rg.from) || (rg.to && v > rg.to)) return false;
      }
    }
    const needle = q.trim();
    return !needle || cols.some((c) => c.value(r).includes(needle));
  };

  const visible = useMemo(() => {
    const out = rows.filter((r) => passes(r));
    if (sort) {
      const col = cols.find((c) => c.key === sort.key)!;
      out.sort((a, b) => col.value(a).localeCompare(col.value(b), "ar", { numeric: true }) * sort.dir);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filters, ranges, sort, q]);
  const active = Object.keys(filters).length > 0 || Object.keys(ranges).length > 0 || !!q.trim() || !!sort;
  const openRows = rows.filter((r) => r.open);
  const wide = useWide();
  // DECISIONS 123: nothing special made now = nothing to read.
  if (rows.length === 0) return null;

  return (
    <section id="outside" className="mb-6 scroll-mt-20" data-testid="outside-made">
      <h2 className="mb-1 text-lg">طلبات المخصوص</h2>
      <p className="mb-3 text-[15px] text-ink-2">
        «تصنيع» في عقود جديدة: بيتعمل ويتسلّم من السيستم القديم، والسيستم بيحسبه في طاقة المصنع والموردين (الطقم بطقم، وكل قطعة بخُمس طقم)
        {openRows.length ? (
          <>
            {" "}— مفتوح دلوقتي <span className="num">{openRows.length}</span> بـ <span className="num">{formatSets(openRows.reduce((s, r) => s + r.sets, 0))}</span> طقم.
          </>
        ) : (
          "."
        )}
      </p>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-sm">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-ink-2" />
              <Input aria-label="دوّر في طلبات المخصوص" placeholder="دوّر برقم العقد أو القطع" value={q} onChange={(e) => setQ(e.target.value)} className="ps-10" />
            </div>
            <span className="text-ink-2">
              <span className="num">{visible.length}</span> من <span className="num">{rows.length}</span> طلب
            </span>
            {active ? (
              <Button variant="ghost" onClick={() => { setFilters({}); setRanges({}); setQ(""); setSort(null); }}>
                امسح كل الفلاتر
              </Button>
            ) : null}
          </div>
          {!wide ? (
            <div className={cn(wide === null && "lg:invisible")}>
              <OutsideCards rows={visible} suppliers={suppliers} hints={supplierHints} canEdit={canEdit} />
            </div>
          ) : (
          <div className="max-h-[60dvh] overflow-auto rounded-[10px] border border-sand bg-surface">
            <table className="w-full min-w-[1150px] border-collapse text-[15px]">
              <thead>
                <tr>
                  {cols.map((c) => (
                    <th key={c.key} className={cn("sticky top-0 z-10 border-b border-sand bg-band px-2 py-1.5 text-start font-medium", c.key === "contract" && "start-0 z-20", c.width)}>
                      <HeaderFilter
                        col={c}
                        values={rows.filter((r) => passes(r, c.key)).map(c.value)}
                        selected={filters[c.key] ?? null}
                        sortDir={sort?.key === c.key ? sort.dir : null}
                        range={DATE_COLS.has(c.key) ? (ranges[c.key] ?? null) : undefined}
                        today={today}
                        onRange={(rg) =>
                          setRanges((x) => {
                            const { [c.key]: _, ...rest } = x;
                            return rg && (rg.from || rg.to) ? { ...rest, [c.key]: rg } : rest;
                          })
                        }
                        onSort={(dir) => setSort({ key: c.key, dir })}
                        onChange={(sel) =>
                          setFilters((f) => {
                            const { [c.key]: _, ...rest } = f;
                            return sel ? { ...rest, [c.key]: sel } : rest;
                          })
                        }
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={cols.length} className="px-3 py-6 text-center text-ink-2">مفيش طلبات بالفلاتر دي</td>
                  </tr>
                ) : (
                  visible.map((r) => <Line key={r.id} r={r} suppliers={suppliers} supplierHints={supplierHints} showSupplier={showSupplier} canEdit={canEdit} />)
                )}
              </tbody>
            </table>
          </div>
          )}
    </section>
  );
}

const cellSelect =
  "h-10 w-full rounded-[8px] border border-sand bg-surface px-2 text-[15px] focus-visible:outline-2 focus-visible:outline-brand disabled:bg-band disabled:text-ink-2";

function Line({ r, suppliers, supplierHints, showSupplier, canEdit }: { r: FactoryOutsideRow; suppliers: string[]; supplierHints: Record<string, string>; showSupplier: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [supplier, setSupplier] = useState("");
  const order = useAction(orderOutsideAction, { success: (d) => `اتطلب من ${d.supplier} — بقى في شغله`, onSuccess: () => router.refresh() });
  const done = useAction(finishOutsideAction, { success: r.supplierFlow ? "اتسجّل إن المورد بعته" : "اتسجّل إنه خلص", onSuccess: () => router.refresh() });
  const busy = order.pending || done.pending;
  const ordered = !!r.orderedDay;
  const td = "border-b border-sand px-2 py-1.5 align-middle";
  // Wood: «في المصنع» → «خلصت». Upholstery: once ordered, «عند المورد» → «المورد بعته».
  const canFinish = canEdit && r.open && (!r.supplierFlow || ordered);
  return (
    <tr className={cn(!r.open && "text-ink-2", busy && "opacity-60")} data-outside={r.id} data-testid={`outside-row-${r.contractNumber}`}>
      <td className={cn(td, "sticky start-0 z-[1] border-e bg-surface font-medium")}>
        <bdi dir="ltr" className="num">{r.contractNumber}</bdi>
      </td>
      <td className={td}>{r.category} تصنيع</td>
      <td className={td}>
        {canFinish ? (
          <select aria-label={`حالة ${r.contractNumber}`} className={cellSelect} value="OPEN" disabled={busy} onChange={(e) => e.target.value === "DONE" && void done.run({ itemId: r.id })}>
            <option value="OPEN">{r.statusText}</option>
            <option value="DONE">{r.supplierFlow ? "المورد بعته" : "خلصت"}</option>
          </select>
        ) : (
          <ToneBadge tone={r.open ? "prod" : "done"}>{r.statusText}</ToneBadge>
        )}
        {r.startOn && !r.supplierFlow ? <p className="mt-1 text-[14px] text-ink-2">يبدأ يوم <span className="num">{formatDay(r.startOn)}</span></p> : null}
      </td>
      <td className={cn(td, "num whitespace-nowrap")}>{formatDay(r.promised)}</td>
      {showSupplier ? (
        <td className={td}>
          {!r.supplierFlow ? (
            <span className="text-ink-3">—</span>
          ) : canEdit && r.open && !ordered ? (
            <select aria-label={`مورد ${r.contractNumber}`} className={cellSelect} value={supplier} disabled={busy} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">—</option>
              {suppliers.map((s) => (
                <option key={s} value={s}>
                  {supplierHints[s] ? `${s} (عنده ${supplierHints[s]})` : s}
                </option>
              ))}
            </select>
          ) : (
            (r.supplier ?? "—")
          )}
        </td>
      ) : null}
      {showSupplier ? (
        <td className={cn(td, "whitespace-nowrap")}>
          {!r.supplierFlow ? (
            <span className="text-ink-3">—</span>
          ) : r.orderedDay ? (
            <span className="num">{formatDay(r.orderedDay)}</span>
          ) : canEdit && r.open ? (
            <div className="flex flex-col items-start gap-1">
              {r.startOn ? <span className="text-[14px] text-ink-2" data-testid="order-on">اطلبه من المورد يوم <span className="num">{formatDay(r.startOn)}</span></span> : null}
              <Button size="sm" variant="secondary" disabled={busy || !supplier} onClick={() => void order.run({ itemId: r.id, supplier })}>
                {supplier ? "اتطلب من المورد" : "اختار المورد الأول"}
              </Button>
            </div>
          ) : r.startOn ? (
            <span className="text-[14px] text-ink-2">يتطلب يوم <span className="num">{formatDay(r.startOn)}</span></span>
          ) : (
            "—"
          )}
        </td>
      ) : null}
      <td className={td}>{r.what}</td>
      <td className={cn(td, "num whitespace-nowrap")}>{formatSets(r.sets)} طقم</td>
      <td className={cn(td, "whitespace-nowrap")}>{r.branch}</td>
      <td className={td}>{r.note}</td>
      <td className={cn(td, "num whitespace-nowrap")}>{formatDay(r.createdDay)}</td>
    </tr>
  );
}
