import { type ContractMilestones, milestoneLabel, promisedLabel } from "@/domain/contracts/milestones";

/** Owner 2026-12-19: factory done, warehouse received, customer received, and the promised day. */
export function ContractDates({ m, cancelled }: { m: ContractMilestones; cancelled: boolean }) {
  const rows: [string, string][] = [
    ["خلص في المصنع", milestoneLabel(m.factory, cancelled)],
    ["وصل المخزن", milestoneLabel(m.warehouse, cancelled)],
    ["استلمه العميل", milestoneLabel(m.customer, cancelled)],
    ["ميعاد العميل", promisedLabel(m.promised)],
  ];
  return (
    <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="contract-dates">
      {rows.map(([label, value]) => (
        <div key={label} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
          <p className="text-[14px] text-ink-2">{label}</p>
          <p className="font-medium">{value}</p>
        </div>
      ))}
    </div>
  );
}
