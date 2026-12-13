"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { StockCard } from "@/domain/queries/stock";
import { ToneBadge } from "@/components/domain/status-badge";
import { cn } from "@/lib/utils";

export function StockCardView({ card, locations }: { card: StockCard; locations: { id: string; name: string; type: string }[] }) {
  const [open, setOpen] = useState(false);
  const withSets = locations.filter((l) => (card.setsByLocation[l.id] ?? 0) > 0);
  return (
    <article className="rounded-[10px] border border-sand bg-surface">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-start"
      >
        <div className="min-w-0">
          <p className="text-[14px] text-ink-2">{card.categoryName}</p>
          <h2 className="text-lg">
            {card.modelName} <span className="font-medium text-ink-2">— {card.finishName}</span>
          </h2>
          <p className="mt-1 text-[15px]">
            {withSets.length ? (
              withSets.map((l, i) => (
                <span key={l.id}>
                  {i ? "، " : ""}
                  {l.name}: <b className="num">{card.setsByLocation[l.id]}</b> طقم
                </span>
              ))
            ) : (
              <span className="text-ink-2">مفيش طقم كامل متاح دلوقتي</span>
            )}
          </p>
        </div>
        <ChevronDown aria-hidden className={cn("mt-2 size-5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="border-t border-sand px-4 py-3">
          {card.pieces.map((p) => {
            const locs = locations.filter((l) => {
              const a = p.byLocation[l.id];
              return a && a.free + a.held + a.reserved + a.inTransit + a.onDisplayFree + a.damaged > 0;
            });
            return (
              <div key={p.pieceSkuId} className="border-b border-sand py-2 last:border-0">
                <p className="font-medium">
                  {p.pieceName} <span className="text-[14px] text-ink-2">({p.qtyPerSet} في الطقم)</span>
                </p>
                {locs.length === 0 ? (
                  <p className="text-[15px] text-ink-2">مش موجودة في أي مكان</p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {locs.map((l) => {
                      const a = p.byLocation[l.id]!;
                      return (
                        <li key={l.id} className="flex flex-wrap items-center gap-1.5 text-[15px]">
                          <span className="min-w-28 text-ink-2">{l.name}</span>
                          {a.free ? <ToneBadge tone="free">متاح {a.free}</ToneBadge> : null}
                          {a.onDisplayFree ? <ToneBadge tone="display">معروض {a.onDisplayFree}</ToneBadge> : null}
                          {a.held ? <ToneBadge tone="held">ممسوك مؤقتاً {a.held}</ToneBadge> : null}
                          {a.reserved ? <ToneBadge tone="reserved">متسكّن {a.reserved}</ToneBadge> : null}
                          {a.inTransit ? <ToneBadge tone="transit">في الطريق {a.inTransit}</ToneBadge> : null}
                          {a.damaged ? <ToneBadge tone="damaged">تالف {a.damaged}</ToneBadge> : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}
