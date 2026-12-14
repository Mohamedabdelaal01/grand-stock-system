"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { ProductionBadge, PurposeBadge, ToneBadge, UrgentBadge } from "@/components/domain/status-badge";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Demand {
  variantId: string;
  model: string;
  finish: string;
  category: string;
  sets: number;
  loose: { name: string; qty: number }[];
  inProgress: number;
  ready: number;
  freeNow: number;
  requests: number;
  oldest: string | null;
}
interface Req {
  id: string;
  code: string;
  status: "NEW" | "IN_PROGRESS" | "READY" | "RECEIVED" | "CANCELLED";
  branch: string;
  purpose: "CONTRACT" | "DISPLAY" | "STOCK";
  contractNumber: string | null;
  urgent: boolean;
  /** C3: the contract waits only on this division. */
  waiting?: boolean;
  lines: string;
}

export function DemandRow({ d, requests }: { d: Demand; requests: Req[] }) {
  const [open, setOpen] = useState(false);
  const waiting = requests.some((r) => r.waiting);
  const newText = [d.sets ? `${d.sets} طقم` : null, ...d.loose.map((l) => `${l.name} ${l.qty}`)].filter(Boolean).join(" + ") || "—";
  return (
    <div className="rounded-[10px] border border-sand bg-surface">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="grid w-full grid-cols-2 gap-2 px-4 py-3 text-start lg:grid-cols-[2fr_1.4fr_repeat(4,1fr)_1.2fr] lg:items-center">
        <span className="col-span-2 flex items-center gap-2 font-bold lg:col-span-1">
          <ChevronDown aria-hidden className={cn("size-5 shrink-0 transition-transform", open && "rotate-180")} />
          {d.model} — {d.finish}
          {waiting ? <ToneBadge tone="held">العقد مستنيك</ToneBadge> : null}
        </span>
        <span><span className="text-[14px] text-ink-2 lg:hidden">مطلوب: </span><b>{newText}</b></span>
        <span className="num"><span className="text-[14px] text-ink-2 lg:hidden">تحت التصنيع: </span>{d.inProgress}</span>
        <span className="num"><span className="text-[14px] text-ink-2 lg:hidden">جاهز: </span>{d.ready}</span>
        <span className="num"><span className="text-[14px] text-ink-2 lg:hidden">متاح في المخزن: </span>{d.freeNow}</span>
        <span className="num"><span className="text-[14px] text-ink-2 lg:hidden">طلبات: </span>{d.requests}</span>
        <span><span className="text-[14px] text-ink-2 lg:hidden">أقدم طلب: </span>{formatDate(d.oldest)}</span>
      </button>
      {open ? (
        <ul className="space-y-2 border-t border-sand px-4 py-3">
          {requests.map((r) => (
            <li key={r.id}>
              <Link href={`/production/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand px-3 py-2 hover:border-ink-2">
                <span>
                  <bdi dir="ltr" className="font-mono">{r.code}</bdi> — {r.branch} — {r.lines}
                </span>
                <span className="flex flex-wrap gap-1.5">
                  {r.urgent ? <UrgentBadge /> : null}
                  {r.waiting ? <ToneBadge tone="held">العقد مستنيك</ToneBadge> : null}
                  <PurposeBadge purpose={r.purpose} contractNumber={r.contractNumber} />
                  <ProductionBadge status={r.status} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
