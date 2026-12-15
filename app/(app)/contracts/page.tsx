import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { lateContractIds, listContracts } from "@/domain/queries/contracts";
import { contractStates } from "@/domain/contracts/readiness";
import { dayLabel } from "@/domain/contracts/dates";
import { prisma } from "@/lib/db";
import { LateBadge, expectedLabel } from "@/components/domain/contract-timeline";
import { agingReservations } from "@/domain/queries/dashboard";
import { expireOverdueFor } from "@/domain/contracts/service";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { Input, Select } from "@/components/ui/input";
import { formatDate } from "@/lib/format";

export const metadata = { title: "العقود" };

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; branch?: string; sales?: string; aging?: string; late?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "contract.view");
  await expireOverdueFor(actor, actor.role === "BRANCH_MANAGER" || actor.role === "SALES" ? actor.locationId : null);
  const sp = await searchParams;
  const status = (["OPEN", "DELIVERED", "CANCELLED", "ALL"].includes(sp.status ?? "") ? sp.status : "OPEN") as "OPEN" | "DELIVERED" | "CANCELLED" | "ALL";
  const late = sp.late === "1";
  const agingIds = sp.aging === "1" ? (await agingReservations(actor)).map((r) => r.contractId) : undefined;
  const lateIds = late ? await lateContractIds(actor) : undefined;
  const ids = agingIds && lateIds ? agingIds.filter((id) => lateIds.includes(id)) : (agingIds ?? lateIds);
  const contracts = await listContracts(actor, { q: sp.q, status: late ? "OPEN" : status, branchId: sp.branch || undefined, salesUserId: sp.sales || undefined, ids });
  const states = await contractStates(prisma, contracts.filter((c) => c.status === "OPEN").map((c) => c.id));
  const filtered = !!(sp.branch || sp.sales || sp.aging || late);
  const title = actor.role === "SALES" ? "عقودي" : "العقود";
  return (
    <>
      <PageHeader
        title={title}
        subtitle={filtered ? <Link href="/contracts" className="underline underline-offset-4">{sp.aging === "1" ? "حجوزات قديمة ما اتسلّمتش — " : late ? "المتأخرة عن ميعاد العميل — " : "فيه فلتر — "}اعرض الكل</Link> : undefined}
        action={can(actor, "contract.create") ? <Button asChild variant="primary"><Link href="/contracts/new">عقد جديد</Link></Button> : undefined}
      />
      <LiveSearchForm className="mb-4 flex flex-wrap gap-2">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="رقم العقد أو اسم العميل" className="min-w-0 flex-1 basis-56" aria-label="بحث" />
        <Select name="status" defaultValue={status} className="w-auto basis-36" aria-label="الحالة">
          <option value="OPEN">المفتوحة</option>
          <option value="DELIVERED">اللي اتسلّمت</option>
          <option value="CANCELLED">الملغية</option>
          <option value="ALL">الكل</option>
        </Select>
        <label className="flex min-h-11 items-center gap-2 rounded-full border border-sand-2 bg-surface px-4">
          <input type="checkbox" name="late" value="1" defaultChecked={late} className="size-5" />
          متأخر
        </label>
        <Button type="submit">بحث</Button>
      </LiveSearchForm>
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
                {states.get(c.id) ? (
                  <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]" data-testid="contract-dates">
                    <span><span className="text-ink-2">ميعاد التسليم: </span>{states.get(c.id)!.promised ? dayLabel(states.get(c.id)!.promised!) : "—"}</span>
                    <span><span className="text-ink-2">متوقع يكتمل: </span>{states.get(c.id)!.ready ? "جاهز للتسليم" : expectedLabel(states.get(c.id)!)}</span>
                    {states.get(c.id)!.late ? <LateBadge /> : null}
                  </p>
                ) : null}
                <ContractProgress pieces={c.pieces} compact />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
