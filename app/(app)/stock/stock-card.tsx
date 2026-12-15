"use client";

import Link from "next/link";
import { Camera, ChevronDown } from "lucide-react";
import { useState } from "react";
import type { StockCard } from "@/domain/queries/stock";
import { ToneBadge } from "@/components/domain/status-badge";
import { ModelImage } from "@/components/domain/model-image";
import { cn } from "@/lib/utils";

export function StockCardView({ card, locations }: { card: StockCard; locations: { id: string; name: string; type: string }[] }) {
  const [open, setOpen] = useState(false);
  const sets = (id: string) => card.setsByLocation[id] ?? 0;
  const shown = (id: string) => card.displaySetsByLocation[id] ?? 0;
  const withSets = locations.filter((l) => sets(l.id) + shown(l.id) > 0);
  const photoLocs = locations.filter((l) => card.photosByLocation[l.id]?.length);
  return (
    <article className="rounded-[10px] border border-sand bg-surface">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-start"
      >
        <ModelImage url={card.modelImage} name={card.modelName} />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] text-ink-2">{card.categoryName}</p>
          <h2 className="text-lg">
            {card.modelName} <span className="font-medium text-ink-2">— {card.finishName}</span>
          </h2>
          <p className="mt-1 text-[15px]">
            {withSets.length ? (
              withSets.map((l, i) => (
                <span key={l.id}>
                  {i ? "، " : ""}
                  {l.name}:{" "}
                  {sets(l.id) ? <><b className="num">{sets(l.id)}</b> طقم</> : null}
                  {sets(l.id) && shown(l.id) ? " + " : null}
                  {shown(l.id) ? <><b className="num">{shown(l.id)}</b> طقم معروض</> : null}
                </span>
              ))
            ) : (
              <span className="text-ink-2">مفيش طقم كامل متاح دلوقتي</span>
            )}
          </p>
          {photoLocs.length ? (
            <p className="mt-1 flex items-center gap-1 text-[14px] text-ink-2">
              <Camera className="size-4" aria-hidden /> فيه صور قطع في {photoLocs.map((l) => l.name).join("، ")}
            </p>
          ) : null}
        </div>
        <ChevronDown aria-hidden className={cn("mt-2 size-5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="border-t border-sand px-4 py-3">
          {photoLocs.length ? (
            <section className="border-b border-sand pb-3" aria-label="صور القطع">
              <p className="font-medium">صور القطع</p>
              {photoLocs.map((l) => (
                <div key={l.id} className="mt-2">
                  <p className="text-[15px] text-ink-2">{l.name}</p>
                  <ul className="mt-1 flex flex-wrap gap-3">
                    {card.photosByLocation[l.id]!.map((u) => (
                      <li key={u.unitId} className="w-24">
                        <Link href={`/units/${u.unitId}`} className="block">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/attachments/${u.photoIds[0]}`} alt={`${u.pieceName} — ${l.name}`} loading="lazy" className="size-24 rounded-[10px] border border-sand object-cover" />
                          <span className="mt-0.5 block text-[14px] leading-tight">{u.pieceName}</span>
                          <span className="block text-[13px] text-ink-2">{u.onDisplay ? "معروضة" : "في المخزن"}{u.photoIds.length > 1 ? ` · ${u.photoIds.length} صور` : ""}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ) : null}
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
