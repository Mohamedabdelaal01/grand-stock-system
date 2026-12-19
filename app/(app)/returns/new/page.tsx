import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { returnableContracts, returnableUnits } from "@/domain/queries/returns";
import { normalizeDigits } from "@/domain/core/validation";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ReturnForm } from "./form";

export const metadata = { title: "مرتجع من عميل" };

/** C1/C2: pick the contract, then scan the returned pieces. */
export default async function NewReturnPage({ searchParams }: { searchParams: Promise<{ q?: string; contract?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "return.record");
  const sp = await searchParams;
  if (sp.contract) {
    const c = await prisma.contract.findUnique({ where: { id: sp.contract }, include: { branch: true } });
    if (!c || (actsAs(actor, "return.record", "BRANCH_MANAGER") && c.branchId !== actor.locationId)) notFound();
    return (
      <>
        <PageHeader
          back={{ href: "/returns/new", label: "اختار عقد تاني" }}
          title={
            <>
              مرتجع على عقد <Code>{c.contractNumber}</Code>
            </>
          }
          subtitle={`${c.customerName} — ${c.branch.nameAr}`}
        />
        <ReturnForm contractId={c.id} pickable={await returnableUnits(c.id)} />
      </>
    );
  }
  const term = sp.q ? normalizeDigits(sp.q).trim() : undefined;
  const rows = await returnableContracts(actor, term);
  return (
    <>
      <PageHeader title="مرتجع من عميل" subtitle="اختار العقد اللي القطعة اتسلّمت عليه" />
      <form className="mb-4 flex gap-2" role="search">
        <label htmlFor="rq" className="sr-only">رقم العقد أو اسم العميل</label>
        <Input id="rq" name="q" defaultValue={sp.q ?? ""} placeholder="رقم العقد أو اسم العميل" className="max-w-xs" />
        <Button type="submit">دوّر</Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title={term ? "مفيش عقد بالرقم ده اتسلّم منه قطع" : "مفيش عقود اتسلّم منها قطع"} />
      ) : (
        <ul className="space-y-2">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/returns/new?contract=${c.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                <span className="font-bold">
                  عقد <Code>{c.contractNumber}</Code> — {c.customerName}
                </span>
                <span className="text-ink-2">{c.branch}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
