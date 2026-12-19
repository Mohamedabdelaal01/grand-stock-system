import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { deliverableContracts } from "@/domain/queries/contracts";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { normalizeDigits } from "@/domain/core/validation";

export const metadata = { title: "تسليم لعميل" };

export default async function DeliverPickPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "delivery.deliver");
  const { q } = await searchParams;
  const term = q ? normalizeDigits(q).trim() : undefined;
  const rows = await deliverableContracts(actor, term);
  return (
    <>
      <PageHeader title="تسليم لعميل" subtitle="العقود الجاهزة كلها بس — اختار العقد وأكّد كل قطعة وهي خارجة، وبعدين سلّم" />
      <form className="mb-4 flex gap-2" role="search">
        <label htmlFor="dq" className="sr-only">رقم العقد</label>
        <Input id="dq" name="q" defaultValue={q ?? ""} placeholder="رقم العقد" inputMode="numeric" dir="ltr" className="max-w-xs text-start" />
        <Button type="submit">دوّر</Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState
          title={term ? "مفيش عقد بالرقم ده جاهز للتسليم" : "مفيش عقود جاهزة للتسليم"}
          hint={
            actsAs(actor, "delivery.deliver", "WAREHOUSE_MANAGER")
              ? "العقد بيظهر هنا لما يكمل كله ويبقى كل قطعه متسكّنة في المخزن — العميل بيستلم العقد كامل مرة واحدة."
              : "العقد بيظهر هنا لما يكمل كله ويبقى كل قطعه متسكّنة في فرعك — العميل بيستلم العقد كامل مرة واحدة."
          }
        />
      ) : (
        <ul className="space-y-2">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/deliver/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                <span className="font-bold">
                  عقد <Code>{c.contractNumber}</Code> — {c.customerName}
                </span>
                <span className="text-ink-2">
                  {c.branch} — {formatNumber(c.units)} قطعة {c.partial ? "(تسليم جزئي بموافقة)" : "— العقد كامل"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
