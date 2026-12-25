"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Popover } from "radix-ui";
import { ArrowDownAZ, ArrowUpAZ, Filter, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { ProductionBadge, ToneBadge, UrgentBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { advanceProductionAction, cancelProductionAction, factoryInfoAction, orderFromSupplierAction, setSupplierAction } from "@/app/actions/production";
import type { SheetRow } from "@/domain/queries/production";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useWide } from "@/hooks/use-wide";
import { RequestCards } from "./cards";
import { QUICK, type Quick } from "./quick";

type Status = SheetRow["status"];
const STATUS_AR: Record<Status, string> = {
  NEW: "جديد",
  IN_PROGRESS: "تحت التصنيع",
  READY: "جاهز للاستلام",
  RECEIVED: "اتستلم في المخزن",
  CANCELLED: "ملغي",
};
/** The steps the sheet offers from each status (the production state machine, R6/R13). */
const NEXT: Record<Status, Status[]> = { NEW: ["IN_PROGRESS", "CANCELLED"], IN_PROGRESS: ["READY", "CANCELLED"], READY: [], RECEIVED: [], CANCELLED: [] };
const PURPOSE_AR = { CONTRACT: "عقد", DISPLAY: "عرض", STOCK: "مخزون" } as const;
export const EMPTY = "(فاضي)";
const OPEN: Status[] = ["NEW", "IN_PROGRESS", "READY"];

interface Col {
  key: string;
  label: string;
  /** Text the column filters and sorts on. */
  value: (r: SheetRow) => string;
  width: string;
}
const COLS: Col[] = [
  { key: "contract", label: "العقد", value: (r) => r.contractNumber ?? PURPOSE_AR[r.purpose], width: "min-w-28" },
  { key: "model", label: "الموديل", value: (r) => `${r.model} — ${r.finish}`, width: "min-w-36" },
  { key: "status", label: "الحالة", value: (r) => r.statusText, width: "min-w-40" },
  { key: "delivery", label: "ميعاد التسليم", value: (r) => r.deliveryDate ?? EMPTY, width: "min-w-28" },
  { key: "supplier", label: "المورد", value: (r) => r.supplier ?? EMPTY, width: "min-w-36" },
  { key: "ordered", label: "اتطلب من المورد", value: (r) => r.orderedDay ?? EMPTY, width: "min-w-36" },
  { key: "pieces", label: "القطع", value: (r) => r.pieces || EMPTY, width: "min-w-40" },
  { key: "branch", label: "الفرع", value: (r) => r.branch, width: "min-w-24" },
  { key: "expected", label: "متوقع يجهز", value: (r) => r.expected ?? EMPTY, width: "min-w-36" },
  { key: "note", label: "ملاحظة", value: (r) => r.note ?? EMPTY, width: "min-w-48" },
  { key: "created", label: "تاريخ كتابة العقد", value: (r) => r.createdDay, width: "min-w-28" },
];
export const DATE_COLS = new Set(["delivery", "expected", "created", "ordered"]);
const SUPPLIER_COLS = new Set(["supplier", "ordered"]);
export type Range = { from: string; to: string };
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const shown = (key: string, v: string) => (DATE_COLS.has(key) && v !== EMPTY ? formatDay(v) : v);

export function FactorySheet({
  rows,
  show = null,
  suppliers,
  supplierHints = {},
  showSupplier,
  canEdit,
  canCancel,
  today,
}: {
  rows: SheetRow[];
  /** Open on one of the quick lists (the home page's links). */
  show?: Quick | null;
  suppliers: string[];
  /** DECISIONS 117: "what he has / his week" per supplier with a weekly limit, shown while picking. */
  supplierHints?: Record<string, string>;
  /** The supplier column (انتريهات وركنات); off when only wood is shown. */
  showSupplier: boolean;
  canEdit: boolean;
  canCancel: boolean;
  today: string;
}) {
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [ranges, setRanges] = useState<Record<string, Range>>({});
  const [quick, setQuick] = useState<Quick | null>(show);
  const wide = useWide();
  const cols = showSupplier ? COLS : COLS.filter((c) => !SUPPLIER_COLS.has(c.key));
  const only = QUICK.find((x) => x.key === quick);

  const passes = (r: SheetRow, skip?: string) => {
    if (only && !only.is(r, today)) return false;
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
    if (!q.trim()) return true;
    const needle = q.trim();
    return [r.code, ...cols.map((c) => c.value(r))].some((v) => v.includes(needle));
  };

  const visible = useMemo(() => {
    const out = rows.filter((r) => passes(r));
    if (sort) {
      const col = cols.find((c) => c.key === sort.key)!;
      out.sort((a, b) => col.value(a).localeCompare(col.value(b), "ar", { numeric: true }) * sort.dir);
    } else {
      // Like the old sheet: open requests by delivery day first, then the closed ones.
      out.sort(
        (a, b) =>
          Number(!OPEN.includes(a.status)) - Number(!OPEN.includes(b.status)) ||
          Number(b.urgent) - Number(a.urgent) ||
          (a.deliveryDate ?? "9999").localeCompare(b.deliveryDate ?? "9999") ||
          a.createdAt.localeCompare(b.createdAt),
      );
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filters, ranges, sort, q, quick]);

  const active = Object.keys(filters).length > 0 || Object.keys(ranges).length > 0 || !!q.trim() || !!sort || !!quick;

  return (
    <div data-testid="factory-sheet">
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="اعرض بس" data-testid="factory-quick">
        {[{ key: null, label: "الكل", n: rows.length }, ...QUICK.map((x) => ({ key: x.key, label: x.label, n: rows.filter((r) => x.is(r, today)).length }))].filter((x) => !x.key || x.n || quick === x.key).map((x) => (
          <button
            key={x.key ?? "all"}
            type="button"
            aria-pressed={quick === x.key}
            onClick={() => setQuick(x.key)}
            className={cn(
              "inline-flex min-h-12 items-center gap-2 rounded-full border px-4 text-[16px]",
              quick === x.key ? "border-ink bg-ink text-surface" : x.key === "late" && x.n ? "border-danger bg-surface text-danger" : "border-sand-2 bg-surface hover:border-ink-2",
            )}
          >
            {x.label} <span className="num">{x.n}</span>
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-ink-2" />
          <Input aria-label="دوّر في الجدول" placeholder={showSupplier ? "دوّر برقم العقد أو الموديل أو المورد" : "دوّر برقم العقد أو الموديل"} value={q} onChange={(e) => setQ(e.target.value)} className="ps-10" />
        </div>
        <span className={cn("text-ink-2", !active && "hidden lg:inline")}>
          <span className="num">{visible.length}</span> من <span className="num">{rows.length}</span> طلب
        </span>
        {active ? (
          <Button variant="ghost" onClick={() => { setFilters({}); setRanges({}); setQ(""); setSort(null); setQuick(null); }}>
            امسح كل الفلاتر
          </Button>
        ) : null}
      </div>
      {/* The server can't tell a phone from a computer: cards first, unseen on a computer until the sheet takes over. */}
      {!wide ? (
        <div className={cn(wide === null && "lg:invisible")} data-testid="factory-cards">
          <RequestCards key={`${quick}`} rows={visible} suppliers={suppliers} hints={supplierHints} canEdit={canEdit} today={today} />
        </div>
      ) : (
      <div className="max-h-[75dvh] overflow-auto rounded-[10px] border border-sand bg-surface">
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
              visible.map((r) => <SheetLine key={r.id} r={r} suppliers={suppliers} supplierHints={supplierHints} showSupplier={showSupplier} canEdit={canEdit} canCancel={canCancel} today={today} />)
            )}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}

/** Excel-style column filter: sort, search the column's values, tick the ones to show. */
export function HeaderFilter({
  col,
  values,
  selected,
  sortDir,
  onSort,
  onChange,
  range,
  today,
  onRange,
}: {
  col: { key: string; label: string };
  values: string[];
  selected: string[] | null;
  sortDir: 1 | -1 | null;
  onSort: (dir: 1 | -1) => void;
  onChange: (sel: string[] | null) => void;
  /** Date columns only: null = no range yet; undefined = not a date column. */
  range?: Range | null;
  today: string;
  onRange: (r: Range | null) => void;
}) {
  const [find, setFind] = useState("");
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
    for (const v of selected ?? []) if (!m.has(v)) m.set(v, 0);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "ar", { numeric: true }));
  }, [values, selected]);
  const list = counts.filter(([v]) => shown(col.key, v).includes(find.trim()));
  const isOn = (v: string) => !selected || selected.includes(v);
  const toggle = (v: string) => {
    const all = counts.map(([x]) => x);
    const cur = selected ?? all;
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    onChange(next.length === all.length ? null : next);
  };
  const filtered = !!selected || !!range;
  const isDate = range !== undefined;
  const quick: [string, Range][] = [
    ["متأخر", { from: "", to: addDays(today, -1) }],
    ["النهارده", { from: today, to: today }],
    ["بكرة", { from: addDays(today, 1), to: addDays(today, 1) }],
    ["الـ 7 أيام الجاية", { from: today, to: addDays(today, 6) }],
    ["الـ 30 يوم الجاية", { from: today, to: addDays(today, 29) }],
    ["آخر 7 أيام", { from: addDays(today, -6), to: today }],
  ];
  return (
    <Popover.Root onOpenChange={(o) => !o && setFind("")}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`فلتر ${col.label}`}
          className={cn("flex min-h-10 w-full items-center justify-between gap-1 rounded-[8px] px-1.5 hover:bg-surface", filtered && "bg-ink text-cream hover:bg-ink")}
        >
          <span className="whitespace-nowrap">{col.label}</span>
          <span className="flex items-center gap-0.5">
            {sortDir === 1 ? <ArrowDownAZ aria-label="مترتب تصاعدي" className="size-4" /> : sortDir === -1 ? <ArrowUpAZ aria-label="مترتب تنازلي" className="size-4" /> : null}
            <Filter aria-hidden className="size-4 opacity-70" />
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content dir="rtl" align="start" sideOffset={4} className="z-50 w-72 rounded-[10px] border border-sand bg-surface p-3 shadow-xl">
          <div className="mb-2 flex gap-2">
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => onSort(1)}><ArrowDownAZ aria-hidden className="size-4" /> رتّب من الأول</Button>
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => onSort(-1)}><ArrowUpAZ aria-hidden className="size-4" /> من الآخر</Button>
          </div>
          {isDate ? (
            <div className="mb-2 border-b border-sand pb-2" data-testid={`range-${col.key}`}>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {quick.map(([label, rg]) => {
                  const on = range?.from === rg.from && range?.to === rg.to;
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => onRange(on ? null : rg)}
                      className={cn("min-h-9 rounded-full border px-3 text-[14px]", on ? "border-ink bg-ink text-cream" : "border-sand-2 hover:border-ink-2")}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[14px] text-ink-2">
                  من
                  <Input type="date" dir="ltr" className="h-10" value={range?.from ?? ""} onChange={(e) => onRange({ from: e.target.value, to: range?.to ?? "" })} />
                </label>
                <label className="text-[14px] text-ink-2">
                  لحد
                  <Input type="date" dir="ltr" className="h-10" value={range?.to ?? ""} onChange={(e) => onRange({ from: range?.from ?? "", to: e.target.value })} />
                </label>
              </div>
            </div>
          ) : null}
          <Input aria-label={`دوّر في ${col.label}`} placeholder="دوّر" value={find} onChange={(e) => setFind(e.target.value)} className="mb-2 h-10" />
          <label className="flex min-h-10 items-center gap-2 border-b border-sand font-medium">
            <input type="checkbox" className="size-5 accent-ink" checked={!selected} onChange={(e) => onChange(e.target.checked ? null : [])} />
            الكل
          </label>
          <ul className="max-h-64 overflow-y-auto">
            {list.map(([v, n]) => (
              <li key={v}>
                <label className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" className="size-5 accent-ink" checked={isOn(v)} onChange={() => toggle(v)} />
                  <span className="flex-1">{shown(col.key, v)}</span>
                  <span className="num text-ink-2">{n}</span>
                </label>
              </li>
            ))}
          </ul>
          {filtered ? (
            <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => { onChange(null); onRange(null); }}>
              <X aria-hidden className="size-4" /> امسح الفلتر ده
            </Button>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function StatusText({ r }: { r: SheetRow }) {
  if (r.status === "RECEIVED") return <ToneBadge tone={r.statusText.startsWith("في الطريق") ? "transit" : "done"}>{r.statusText}</ToneBadge>;
  return <ProductionBadge status={r.status} viaSupplier={!!r.orderedDay} />;
}

const cellSelect =
  "h-10 w-full rounded-[8px] border border-sand bg-surface px-2 text-[15px] focus-visible:outline-2 focus-visible:outline-brand disabled:bg-band disabled:text-ink-2";

function SheetLine({ r, suppliers, supplierHints, showSupplier, canEdit, canCancel, today }: { r: SheetRow; suppliers: string[]; supplierHints: Record<string, string>; showSupplier: boolean; canEdit: boolean; canCancel: boolean; today: string }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const [dialog, setDialog] = useState<null | "start" | "cancel">(null);
  const [startDate, setStartDate] = useState(r.expected && r.expected >= today ? r.expected : "");
  const [reason, setReason] = useState("");
  const [expected, setExpected] = useState(r.expected ?? "");
  const [note, setNote] = useState(r.note ?? "");
  const adv = useAction(advanceProductionAction, {
    success: (o) => (o.status === "READY" ? (r.orderedDay ? "اتسجل إن المورد بعته — المخزن جاله إشعار" : "جاهز — المخزن جاله إشعار") : "اتحوّل تحت التصنيع — الفرع جاله إشعار"),
    onSuccess: () => { setDialog(null); refresh(); },
  });
  const cancel = useAction(cancelProductionAction, { success: "الطلب اتلغى", onSuccess: () => { setDialog(null); refresh(); } });
  const info = useAction(factoryInfoAction, { success: "اتحفظ", onSuccess: refresh, onError: () => { setExpected(r.expected ?? ""); setNote(r.note ?? ""); } });
  const sup = useAction(setSupplierAction, { success: "المورد اتحفظ", onSuccess: refresh });
  const order = useAction(orderFromSupplierAction, { success: "اتسجل — الحالة بقت تحت التصنيع", onSuccess: refresh });

  const open = OPEN.includes(r.status);
  const steps = NEXT[r.status].filter((s) => s !== "CANCELLED" || canCancel);
  const busy = adv.pending || cancel.pending || info.pending || sup.pending || order.pending;
  const supplierOptions = r.supplier && !suppliers.includes(r.supplier) ? [...suppliers, r.supplier] : suppliers;

  const onStatus = (to: Status) => {
    if (to === "CANCELLED") return setDialog("cancel");
    if (to === "IN_PROGRESS") {
      if (r.expected && r.expected >= today) return void adv.run({ productionRequestId: r.id, to, expectedReadyDate: r.expected });
      return setDialog("start");
    }
    if (to === "READY") void adv.run({ productionRequestId: r.id, to });
  };
  const saveInfo = (nextExpected: string, nextNote: string) => {
    if (nextExpected === (r.expected ?? "") && nextNote.trim() === (r.note ?? "")) return;
    void info.run({ productionRequestId: r.id, expectedReadyDate: nextExpected || null, factoryNote: nextNote.trim() || null });
  };

  const td = "border-b border-sand px-2 py-1.5 align-middle";
  return (
    <tr className={cn(!open && "text-ink-2", busy && "opacity-60")} data-testid={`sheet-row-${r.code}`}>
      <td className={cn(td, "sticky start-0 z-[1] border-e bg-surface")}>
        <Link href={`/production/${r.id}`} className="font-medium underline-offset-4 hover:underline">
          {r.contractNumber ? <bdi dir="ltr" className="num">{r.contractNumber}</bdi> : PURPOSE_AR[r.purpose]}
        </Link>
        <div className="whitespace-nowrap text-[13px] text-ink-2"><bdi dir="ltr" className="font-mono">{r.code}</bdi></div>
      </td>
      <td className={td}>
        {r.model} — {r.finish}
        {r.urgent ? <UrgentBadge /> : null}
      </td>
      <td className={td}>
        {r.supplierOn && r.orderedDay && r.status === "IN_PROGRESS" && canEdit ? (
          // DECISIONS 110: the one step after "اتطلب من المورد": the supplier sent it to the warehouse.
          <select aria-label={`حالة ${r.code}`} className={cellSelect} value={r.status} disabled={busy} onChange={(e) => onStatus(e.target.value as Status)}>
            <option value="IN_PROGRESS">عند المورد</option>
            <option value="READY">المورد بعته</option>
          </select>
        ) : r.supplierOn && (r.status !== "NEW" || !canEdit) ? (
          // DECISIONS 103: the rest of the upholstery status moves by itself (warehouse/showroom receipt).
          <StatusText r={r} />
        ) : r.supplierOn ? (
          canCancel ? (
            <select aria-label={`حالة ${r.code}`} className={cellSelect} value={r.status} disabled={busy} onChange={(e) => onStatus(e.target.value as Status)}>
              <option value={r.status}>{STATUS_AR.NEW}</option>
              <option value="CANCELLED">{STATUS_AR.CANCELLED}</option>
            </select>
          ) : (
            <StatusText r={r} />
          )
        ) : canEdit && steps.length > 0 ? (
          <select aria-label={`حالة ${r.code}`} className={cellSelect} value={r.status} disabled={busy} onChange={(e) => onStatus(e.target.value as Status)}>
            <option value={r.status}>{STATUS_AR[r.status]}</option>
            {steps.map((s) => <option key={s} value={s}>{STATUS_AR[s]}</option>)}
          </select>
        ) : (
          <StatusText r={r} />
        )}
      </td>
      <td className={cn(td, "num whitespace-nowrap")}>{formatDay(r.deliveryDate)}</td>
      {showSupplier ? (
      <td className={td}>
        {!r.supplierOn ? (
          <span className="text-ink-3">—</span>
        ) : canEdit && r.status !== "CANCELLED" ? (
          <select aria-label={`مورد ${r.code}`} className={cellSelect} value={r.supplier ?? ""} disabled={busy} onChange={(e) => void sup.run({ productionRequestId: r.id, supplier: e.target.value || null })}>
            <option value="">—</option>
            {supplierOptions.map((s) => (
              <option key={s} value={s}>
                {r.status === "NEW" && supplierHints[s] ? `${s} (عنده ${supplierHints[s]})` : s}
              </option>
            ))}
          </select>
        ) : (
          r.supplier ?? "—"
        )}
      </td>
      ) : null}
      {showSupplier ? (
        <td className={cn(td, "whitespace-nowrap")}>
          {!r.supplierOn ? (
            <span className="text-ink-3">—</span>
          ) : r.orderedDay ? (
            <span className="num">{formatDay(r.orderedDay)}</span>
          ) : canEdit && r.status === "NEW" ? (
            <div className="flex flex-col items-start gap-1">
              {r.startOn ? <span className="text-[14px] text-ink-2" data-testid="order-on">اطلبه من المورد يوم <span className="num">{formatDay(r.startOn)}</span></span> : null}
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !r.supplier}
                title={r.supplier ? undefined : "اختار المورد الأول"}
                onClick={() => void order.run({ productionRequestId: r.id })}
              >
                {r.supplier ? "اتطلب من المورد" : "اختار المورد الأول"}
              </Button>
            </div>
          ) : r.startOn ? (
            <span className="text-[14px] text-ink-2">يتطلب يوم <span className="num">{formatDay(r.startOn)}</span></span>
          ) : (
            "—"
          )}
        </td>
      ) : null}
      <td className={td}>{r.pieces}</td>
      <td className={cn(td, "whitespace-nowrap")}>{r.branch}</td>
      <td className={td}>
        {canEdit && open ? (
          <input
            type="date"
            aria-label={`متوقع يجهز ${r.code}`}
            dir="ltr"
            className={cellSelect}
            value={expected}
            disabled={busy}
            onChange={(e) => setExpected(e.target.value)}
            onBlur={() => saveInfo(expected, note)}
          />
        ) : (
          <span className="num">{formatDay(r.expected)}</span>
        )}
      </td>
      <td className={td}>
        {canEdit && open ? (
          <input
            aria-label={`ملاحظة ${r.code}`}
            className={cellSelect}
            value={note}
            disabled={busy}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => saveInfo(expected, note)}
            onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          />
        ) : (
          r.note ?? "—"
        )}
      </td>
      <td className={cn(td, "num whitespace-nowrap")}>{formatDay(r.createdDay)}
        {dialog === "start" ? (
          <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
            <DialogContent title={`تبدأ تصنيع ${r.model}؟`}>
              <Field label="متوقع يجهز يوم" htmlFor={`start-${r.id}`} error={adv.fieldErrors.expectedReadyDate} hint="الميعاد ده بيوصل للفرع">
                <Input id={`start-${r.id}`} type="date" min={today} value={startDate} onChange={(e) => setStartDate(e.target.value)} dir="ltr" className="w-48" />
              </Field>
              <Button variant="primary" disabled={adv.pending || !startDate} onClick={() => adv.run({ productionRequestId: r.id, to: "IN_PROGRESS", expectedReadyDate: startDate })}>
                {adv.pending ? "لحظة..." : "ابدأ"}
              </Button>
            </DialogContent>
          </Dialog>
        ) : null}
        {dialog === "cancel" ? (
          <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
            <DialogContent title={`تلغي طلب ${r.code}؟`} description="القطع بترجع ناقصة على العقد، والفرع بيوصله السبب.">
              <Field label="السبب" htmlFor={`cancel-${r.id}`} error={cancel.fieldErrors.reason}>
                <Textarea id={`cancel-${r.id}`} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <Button variant="danger" disabled={cancel.pending || reason.trim().length < 3} onClick={() => cancel.run({ productionRequestId: r.id, reason: reason.trim() })}>
                {cancel.pending ? "لحظة..." : "الغي الطلب"}
              </Button>
            </DialogContent>
          </Dialog>
        ) : null}
      </td>
    </tr>
  );
}
