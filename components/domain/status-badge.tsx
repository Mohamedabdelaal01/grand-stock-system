import type { Commitment, ContractStatus, ProductionStatus, ReservationStatus, TransferStatus, UnitStatus, CountStatus } from "@/lib/generated/prisma/enums";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** Status = Arabic word + color (never color alone). Brand orange is never used here. */
export const TONE = {
  free: "bg-success-tint text-success",
  held: "bg-held-tint text-held",
  reserved: "bg-ink text-cream",
  transit: "bg-transit-tint text-transit",
  display: "bg-display-tint text-display",
  damaged: "bg-danger-tint text-danger",
  prod: "bg-prod-tint text-prod",
  done: "border border-ink-2 text-ink-2",
  neutral: "bg-band text-ink",
  cancelled: "border border-danger text-danger",
} as const;
export type Tone = keyof typeof TONE;

export function ToneBadge({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return <Badge className={cn(TONE[tone], className)}>{children}</Badge>;
}

export function unitBadge(status: UnitStatus, commitment: Commitment): { tone: Tone; label: string } {
  if (status === "DELIVERED") return { tone: "done", label: "اتسلّم" };
  if (status === "LOST") return { tone: "damaged", label: "مفقود" };
  if (status === "VOID") return { tone: "cancelled", label: "اتلغت" };
  if (status === "DAMAGED") return { tone: "damaged", label: "تالف" };
  if (status === "IN_TRANSIT") return { tone: "transit", label: "في الطريق" };
  if (commitment === "HELD") return { tone: "held", label: "ممسوك مؤقتاً" };
  if (commitment === "RESERVED") return { tone: "reserved", label: "متسكّن على عقد" };
  if (status === "ON_DISPLAY") return { tone: "display", label: "معروض" };
  return { tone: "free", label: "متاح" };
}

export function UnitStatusBadge({ status, commitment }: { status: UnitStatus; commitment: Commitment }) {
  const b = unitBadge(status, commitment);
  return <ToneBadge tone={b.tone}>{b.label}</ToneBadge>;
}

const PROD: Record<ProductionStatus, { tone: Tone; label: string }> = {
  NEW: { tone: "neutral", label: "جديد" },
  IN_PROGRESS: { tone: "prod", label: "تحت التصنيع" },
  READY: { tone: "free", label: "جاهز للاستلام" },
  RECEIVED: { tone: "done", label: "اتستلم" },
  CANCELLED: { tone: "cancelled", label: "ملغي" },
};
/** DECISIONS 110: an upholstery request ordered from a supplier reads where it is. */
const VIA_SUPPLIER: Partial<Record<ProductionStatus, string>> = { IN_PROGRESS: "عند المورد", READY: "المورد بعته — في الطريق للمخزن" };
export function ProductionBadge({ status, viaSupplier = false }: { status: ProductionStatus; viaSupplier?: boolean }) {
  return <ToneBadge tone={PROD[status].tone}>{(viaSupplier && VIA_SUPPLIER[status]) || PROD[status].label}</ToneBadge>;
}

const RES: Record<ReservationStatus, { tone: Tone; label: string }> = {
  PENDING: { tone: "held", label: "ممسوك بانتظار الموافقة" },
  APPROVED: { tone: "reserved", label: "متسكّن" },
  REJECTED: { tone: "cancelled", label: "مرفوض" },
  EXPIRED: { tone: "done", label: "المهلة خلصت" },
  CANCELLED: { tone: "cancelled", label: "ملغي" },
};
export function ReservationBadge({ status }: { status: ReservationStatus }) {
  return <ToneBadge tone={RES[status].tone}>{RES[status].label}</ToneBadge>;
}

const CON: Record<ContractStatus, { tone: Tone; label: string }> = {
  OPEN: { tone: "neutral", label: "مفتوح" },
  DELIVERED: { tone: "done", label: "اتسلّم" },
  CANCELLED: { tone: "cancelled", label: "ملغي" },
};
export function ContractBadge({ status }: { status: ContractStatus }) {
  return <ToneBadge tone={CON[status].tone}>{CON[status].label}</ToneBadge>;
}

const TRF: Record<TransferStatus, { tone: Tone; label: string }> = {
  DRAFT: { tone: "neutral", label: "مسودة" },
  DISPATCHED: { tone: "transit", label: "في الطريق" },
  RECEIVED: { tone: "done", label: "اتستلم" },
  CANCELLED: { tone: "cancelled", label: "ملغي" },
};
/** With the acceptance fields: "مستني موافقة المدير" / "اتوافق — لسه ما اتبعتش" / "اترفض". */
export function TransferBadge({ status, t }: { status: TransferStatus; t?: { needsAcceptance: boolean; acceptedAt: Date | null; rejectedAt: Date | null } }) {
  if (t?.needsAcceptance && status === "DRAFT") {
    return t.acceptedAt ? <ToneBadge tone="held">اتوافق — لسه ما اتبعتش</ToneBadge> : <ToneBadge tone="held">مستني موافقة المدير</ToneBadge>;
  }
  if (status === "CANCELLED" && t?.rejectedAt) return <ToneBadge tone="cancelled">اترفض</ToneBadge>;
  return <ToneBadge tone={TRF[status].tone}>{TRF[status].label}</ToneBadge>;
}

const CNT: Record<CountStatus, { tone: Tone; label: string }> = {
  OPEN: { tone: "transit", label: "شغالة" },
  SUBMITTED: { tone: "held", label: "مستنية اعتماد" },
  APPROVED: { tone: "done", label: "اتعتمدت" },
  CANCELLED: { tone: "cancelled", label: "ملغية" },
};
export function CountBadge({ status }: { status: CountStatus }) {
  return <ToneBadge tone={CNT[status].tone}>{CNT[status].label}</ToneBadge>;
}

export function PurposeBadge({ purpose, contractNumber }: { purpose: "CONTRACT" | "DISPLAY" | "STOCK"; contractNumber?: string | null }) {
  if (purpose === "CONTRACT")
    return (
      <ToneBadge tone="neutral">
        عقد رقم <bdi dir="ltr">{contractNumber}</bdi>
      </ToneBadge>
    );
  return <ToneBadge tone="neutral">{purpose === "DISPLAY" ? "للعرض" : "للمخزون"}</ToneBadge>;
}

export function UrgentBadge() {
  return <ToneBadge tone="damaged">عاجل</ToneBadge>;
}

/** B3: the request had pieces rejected at receipt before. */
export function ReworkBadge({ count }: { count: number }) {
  return <ToneBadge tone="damaged">اترفض قبل كده{count > 1 ? ` (${count} مرات)` : ""}</ToneBadge>;
}
