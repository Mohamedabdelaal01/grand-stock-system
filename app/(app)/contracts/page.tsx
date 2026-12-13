import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { listContracts } from "@/domain/queries/contracts";
import { agingReservations } from "@/domain/queries/dashboard";
import { expireOverdueFor } from "@/domain/contracts/service";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { formatDate } from "@/lib/format";

export const metadata = { title: "العقود" };

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; branch?: string; sales?: string; aging?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "contract.view");
  await expireOverdueFor(actor, actor.role === "BRANCH_MANAGER" || actor.role === "SALES" ? actor.locationId : null);
  const sp = await searchParams;
  const status = (["OPEN", "DELIVERED", "CANCELLED", "ALL"].includes(sp.status ?? "") ? sp.status : "OPEN") as "OPEN" | "DELIVERED" | "CANCELLED" | "ALL";
  const agingIds = sp.aging === "1" ? (await agingReservations(actor)).map((r) => r.contractId) : undefined;
  const contracts = await listContracts(actor, { q: sp.q, status, branchId: sp.branch || undefined, salesUserId: sp.sales || undefined, ids: agingIds });
  const filtered = !!(sp.branch || sp.sales || sp.aging);
  const title = actor.role === "SALES" ? "عقودي" : "العقود";
  return (
    <>
      <PageHeader
        title={title}
        subtitle={filtered ? <Link href="/contracts" className="underline underline-offset-4">{sp.aging === "1" ? "حجوزات قديمة ما اتسلّمتش — " : "فيه فلتر — "}اعرض الكل</Link> : undefined}
        action={can(actor, "contract.create") ? <Button asChild variant="primary"><Link href="/contracts/new">عقد جديد</Link></Button> : undefined}
      />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="رقم العقد أو اسم العميل" className="min-w-0 flex-1 basis-56" aria-label="بحث" />
        <Select name="status" defaultValue={status} className="w-auto basis-36" aria-label="الحالة">
          <option value="OPEN">المفتوحة</option>
          <option value="DELIVERED">اللي اتسلّمت</option>
          <option value="CANCELLED">الملغية</option>
          <option value="ALL">الكل</option>
        </Select>
        <Button type="submit">بحث</Button>
      </form>
      {contracts.length === 0 ? (
        <EmptyState
          title="مفيش عقود هنا"
          hint={can(actor, "contract.create") ? "سجّل أول عقد من زرار (عقد جديد)." : "العقود هتظهر هنا أول ما تتسجل."}
        />
      ) : (
        <ul className="space-y-3">
          {contracts.map((c) => (
            <li key={c.id}>
              <Link href={`/contracts/${c.id}`} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    عقد <Code>{c.contractNumber}</Code> — {c.customerName}
                  </p>
                  <ContractBadge status={c.status} />
                </div>
                <p className="mb-2 text-[15px] text-ink-2">
                  {c.branch.nameAr} — {c.salesName} — {formatDate(c.createdAt)}
                </p>
                <ContractProgress pieces={c.pieces} compact />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
