"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import type { ReportCell, ReportTable } from "@/domain/reports/doc";
import { TONE } from "@/components/domain/status-badge";
import { Badge } from "@/components/ui/badge";
import { ModelImage } from "@/components/domain/model-image";
import { cn } from "@/lib/utils";

function Cell({ v, kind }: { v: ReportCell; kind?: string }) {
  if (v && typeof v === "object") return <Badge className={TONE[v.tone]}>{v.text}</Badge>;
  if (kind === "num" && v === 0) return <span className="text-ink-3">0</span>;
  if (kind === "code" || kind === "date")
    return (
      <bdi dir="ltr" className={kind === "code" ? "font-mono text-[0.95em]" : undefined}>
        {v ?? ""}
      </bdi>
    );
  return <>{v ?? ""}</>;
}

/** A report table: same columns as the Excel; rows with serials open under themselves. */
export function ReportTableView({ table }: { table: ReportTable }) {
  const [open, setOpen] = useState<number | null>(null);
  const hasDetails = table.rows.some((r) => r.details?.length);
  const cols = table.columns.length + (hasDetails ? 1 : 0);
  // Wide lists (contracts, requests…) read as one small card per row on a phone.
  const stacked = !table.title && table.columns.length > 5;
  return (
    <div className={cn("overflow-hidden rounded-[10px] border border-sand bg-surface", table.title && "mb-3 break-inside-avoid")} data-testid={table.title ? "report-card" : undefined}>
      {table.title ? (
        <header className="flex items-center gap-3 border-b border-sand bg-cream px-4 py-3">
          <ModelImage url={table.image} name={table.title} size="sm" />
          <div className="min-w-0">
            <h3 className="text-[17px] font-bold">{table.title}</h3>
            {table.subtitle ? <p className="text-[13px] text-ink-3">{table.subtitle}</p> : null}
          </div>
        </header>
      ) : null}
      {stacked ? <StackedRows table={table} /> : null}
      <div className={cn("overflow-x-auto print:block print:overflow-visible", stacked && "hidden md:block")}>
      <table className="w-full border-collapse text-[14px] num">
        <thead className="bg-band text-ink">
          <tr>
            {table.columns.map((c) => (
              <th key={c.key} className={cn("h-11 px-2 py-1 font-bold leading-5", c.kind === "num" ? "min-w-14 text-center text-[13px]" : c.kind === "badge" || c.kind === "date" ? "whitespace-nowrap text-center" : "whitespace-nowrap text-start")}>
                {c.label}
              </th>
            ))}
            {hasDetails ? <th className="w-10 print:hidden" aria-label="السيريالات" /> : null}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, i) => (
            <Fragment key={i}>
              <tr className={cn("border-t border-sand", r.details?.length && "cursor-pointer hover:bg-cream")} onClick={r.details?.length ? () => setOpen(open === i ? null : i) : undefined}>
                {table.columns.map((c, j) => (
                  <td key={c.key} className={cn("h-11 px-2 py-2 align-middle font-medium", c.kind === "num" || c.kind === "badge" || c.kind === "date" ? "text-center" : "text-start", c.kind === "num" && "text-[15px]")}>
                    {j === 0 && r.href ? (
                      <Link href={r.href} className="underline-offset-4 hover:underline">
                        <Cell v={r.cells[c.key] ?? null} kind={c.kind} />
                      </Link>
                    ) : (
                      <Cell v={r.cells[c.key] ?? null} kind={c.kind} />
                    )}
                  </td>
                ))}
                {hasDetails ? (
                  <td className="px-2 text-center print:hidden">
                    {r.details?.length ? (
                      <button type="button" aria-expanded={open === i} aria-label="السيريالات" className="rounded-full p-1 hover:bg-band" data-testid="report-row-toggle">
                        <ChevronDown className={cn("size-4 transition-transform", open === i && "rotate-180")} aria-hidden />
                      </button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
              {open === i && r.details?.length ? (
                <tr className="bg-cream">
                  <td colSpan={cols} className="px-3 py-3">
                    <div className="grid gap-2">
                      {r.details.map((d) => (
                        <div key={d.label}>
                          <p className="mb-1 text-[13px] text-ink-2">{d.label}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {d.serials.map((s) => (
                              <Link key={s.serial} href={s.href} className="rounded-full border border-sand bg-surface px-2.5 py-0.5 font-mono text-[13px] hover:border-ink" dir="ltr">
                                {s.serial}
                              </Link>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
        {table.totals ? (
          <tfoot className="bg-band">
            <tr className="border-t border-sand-2">
              {table.columns.map((c) => (
                <td key={c.key} className={cn("h-11 px-3 font-bold", c.kind === "num" ? "text-center text-[15px]" : "text-start")}>
                  <Cell v={table.totals![c.key] ?? null} kind={c.kind === "num" ? "num" : undefined} />
                </td>
              ))}
              {hasDetails ? <td className="print:hidden" /> : null}
            </tr>
          </tfoot>
        ) : null}
      </table>
      </div>
    </div>
  );
}

/** Phone layout of a wide table: the first column as the title, the badge beside it, the rest as label/value pairs. */
function StackedRows({ table }: { table: ReportTable }) {
  const [first, ...rest] = table.columns;
  const badge = rest.find((c) => c.kind === "badge");
  const others = rest.filter((c) => c !== badge);
  return (
    <ul className="divide-y divide-sand md:hidden print:hidden" data-testid="report-stacked">
      {table.rows.map((r, i) => (
        <li key={i} className="px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[16px] font-bold">
              {r.href ? (
                <Link href={r.href} className="underline-offset-4 hover:underline">
                  <Cell v={r.cells[first!.key] ?? null} kind={first!.kind} />
                </Link>
              ) : (
                <Cell v={r.cells[first!.key] ?? null} kind={first!.kind} />
              )}
            </span>
            {badge ? <Cell v={r.cells[badge.key] ?? null} kind="badge" /> : null}
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[14px]">
            {others.map((c) => (
              <div key={c.key} className="flex min-w-0 gap-1">
                <dt className="shrink-0 text-ink-3">{c.label}:</dt>
                <dd className="min-w-0 truncate font-medium">
                  <Cell v={r.cells[c.key] ?? null} kind={c.kind} />
                </dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
      {table.totals ? (
        <li className="flex flex-wrap gap-x-4 gap-y-1 bg-band px-4 py-3 text-[14px] font-bold">
          {table.columns
            .filter((c) => c.kind === "num" && table.totals![c.key] != null)
            .map((c) => (
              <span key={c.key}>
                {c.label}: <span className="num">{cellText(table.totals![c.key] ?? null)}</span>
              </span>
            ))}
        </li>
      ) : null}
    </ul>
  );
}

function cellText(v: ReportCell) {
  return v && typeof v === "object" ? v.text : String(v ?? "");
}
