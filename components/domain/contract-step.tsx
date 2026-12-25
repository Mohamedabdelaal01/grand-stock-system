import type { ContractStep, StepTone } from "@/domain/contracts/step";
import type { IconName } from "@/lib/nav";
import { NavIcon } from "./icon";
import { cn } from "@/lib/utils";

const TONE: Record<StepTone, string> = {
  good: "bg-success-tint text-success",
  wait: "bg-held-tint text-held",
  work: "bg-prod-tint text-prod",
  bad: "bg-danger-tint text-danger",
  done: "bg-band text-ink",
};
const ICON: Record<ContractStep["key"], IconName> = {
  cancelled: "alert",
  delivered: "check",
  ready: "check",
  ceo: "clock",
  manager: "clock",
  refused: "alert",
  receive: "inbox",
  making: "factory",
  ask: "alert",
  transit: "truck",
  special: "sofa",
  outside: "sofa",
  open: "clock",
};

/** The contract's one line in a list: a coloured strip with an icon and plain words. */
export function StepLine({ step, note }: { step: ContractStep; note?: string }) {
  return (
    <p className={cn("flex min-h-11 items-center gap-2 rounded-[8px] px-3 py-1.5 text-[16px] font-bold leading-snug", TONE[step.tone])} data-testid="contract-step">
      <NavIcon name={ICON[step.key]} className="size-5 shrink-0" />
      <span className="flex-1">{step.title}</span>
      {note ? <span className="text-[14px] font-medium">{note}</span> : null}
    </p>
  );
}

/** Top of the contract page: where it is, what happens next, and the one button that moves it. */
export function StepBox({ step, hint, children }: { step: ContractStep; hint?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className={cn("mb-4 rounded-[10px] px-4 py-4", TONE[step.tone])} data-testid="contract-step" aria-label="العقد وصل لفين">
      <div className="flex items-center gap-3">
        <NavIcon name={ICON[step.key]} className="size-8 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] leading-snug">{step.title}</h2>
          {hint ? <div className="text-[16px] text-ink">{hint}</div> : null}
        </div>
      </div>
      {children ? <div className="mt-3 flex flex-wrap items-center gap-2 text-ink">{children}</div> : null}
    </section>
  );
}

/** «جاهز 3 من 5 قطع» with a bar. */
export function ReadyBar({ ready, owed, pct }: { ready: number; owed: number; pct: number }) {
  if (!owed) return null;
  return (
    <div data-testid="ready-bar">
      <p className="mb-1 text-[15px] text-ink-2">
        جاهز <b className="num text-ink">{ready}</b> من <b className="num text-ink">{owed}</b> قطعة
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-band" role="meter" aria-valuemin={0} aria-valuemax={owed} aria-valuenow={ready} aria-label="القطع الجاهزة">
        <div className={cn("h-full rounded-full", pct === 100 ? "bg-success" : "bg-ink-2")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
