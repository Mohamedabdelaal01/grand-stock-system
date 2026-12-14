import Link from "next/link";
import type { ContractState } from "@/domain/contracts/readiness";
import { dayLabel } from "@/domain/contracts/dates";
import { Code } from "@/components/domain/page";
import { ProductionBadge } from "@/components/domain/status-badge";

/**
 * Follow-up 03 C2: the rest of the contract seen from one production request — the other open
 * requests (by division) and the pieces already reserved in stock. No customer data.
 */
export function ContractRest({ state, requestId, linkDivisionId }: { state: ContractState; requestId: string; linkDivisionId?: string | null }) {
  const parts = state.divisions
    .map((d) => ({ ...d, requests: d.requests.filter((r) => r.id !== requestId) }))
    .filter((d) => d.requests.length);
  const stock = new Map<string, number>();
  for (const u of state.units) stock.set(u.piece, (stock.get(u.piece) ?? 0) + 1);
  if (!parts.length && !stock.size) return <p className="text-ink-2">مفيش حاجة تانية على العقد غير الطلب ده.</p>;
  return (
    <div className="space-y-2" data-testid="contract-rest">
      {parts.map((d) => (
        <div key={d.divisionId} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
          <p className="mb-1 font-medium">{d.name}</p>
          <ul className="space-y-1">
            {d.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                {linkDivisionId === undefined || linkDivisionId === null || linkDivisionId === d.divisionId ? (
                  <Link href={`/production/${r.id}`} className="underline underline-offset-4"><Code>{r.code}</Code></Link>
                ) : (
                  <Code>{r.code}</Code>
                )}
                <span>{r.model}</span>
                <ProductionBadge status={r.status} />
                <span className="text-[14px] text-ink-2">{r.status === "READY" ? "جاهز مستني استلام" : r.expectedReadyDate ? `متوقع ${dayLabel(r.expectedReadyDate)}` : "من غير ميعاد"}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {stock.size ? (
        <div className="rounded-[10px] border border-sand bg-surface px-3 py-2">
          <p className="mb-1 font-medium">جاهز في المخزن</p>
          <p className="text-[15px]">{[...stock].map(([p, n]) => `${p} ${n}`).join("، ")}</p>
        </div>
      ) : null}
    </div>
  );
}
