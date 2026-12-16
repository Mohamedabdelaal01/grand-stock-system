import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can, ROLE_AR } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { PageHeader, Code } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { timeAgo } from "@/lib/format";
import { UserDialog } from "./dialog";
import { PendingSignups } from "@/components/domain/pending-signups";
import { pendingSignups } from "@/domain/admin/signup";

export const metadata = { title: "المستخدمين" };

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ role?: string; loc?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "admin.view");
  const edit = can(actor, "admin.users");
  const sp = await searchParams;
  const [users, locations, divisions, signups] = await Promise.all([
    prisma.user.findMany({
      where: { ...(sp.role ? { role: sp.role as never } : {}), ...(sp.loc ? { locationId: sp.loc } : {}) },
      include: { location: true, factoryDivision: true },
      orderBy: [{ isActive: "desc" }, { role: "asc" }, { nameAr: "asc" }],
    }),
    prisma.location.findMany({ where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } }, orderBy: [{ type: "desc" }, { sort: "asc" }], select: { id: true, nameAr: true, type: true } }),
    prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true, nameAr: true } }),
    edit ? pendingSignups(actor) : Promise.resolve([]),
  ]);
  return (
    <>
      <PageHeader title="المستخدمين" subtitle="الدخول برقم الموبايل أو اسم المستخدم" action={edit ? <UserDialog locations={locations} divisions={divisions} /> : undefined} />
      <PendingSignups users={signups} />
      <form className="mb-4 flex flex-wrap gap-2">
        <label htmlFor="fr" className="sr-only">الدور</label>
        <Select id="fr" name="role" defaultValue={sp.role ?? ""} className="w-auto">
          <option value="">كل الأدوار</option>
          {Object.entries(ROLE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <label htmlFor="fl" className="sr-only">المكان</label>
        <Select id="fl" name="loc" defaultValue={sp.loc ?? ""} className="w-auto">
          <option value="">كل الأماكن</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
        <Button type="submit">فلتر</Button>
      </form>
      <ul className="space-y-2">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3">
            <div>
              <p className="font-bold">{u.nameAr} {u.role === "FACTORY_MANAGER" && u.isActive && !u.factoryDivisionSetAt ? <ToneBadge tone="held">حدّد القسم</ToneBadge> : null} {!u.isActive ? <ToneBadge tone={u.signupStatus === "PENDING" ? "held" : "done"}>{u.signupStatus === "PENDING" ? "مستني موافقة" : u.signupStatus === "REJECTED" ? "طلبه اترفض" : "موقوف"}</ToneBadge> : null} {u.mustChangePassword && u.isActive ? <ToneBadge tone="held">لسه ما غيّرش الباسورد</ToneBadge> : null}</p>
              <p className="text-[15px] text-ink-2">
                {ROLE_AR[u.role]}{u.location ? ` — ${u.location.nameAr}` : ""}{u.role === "FACTORY_MANAGER" && u.factoryDivisionSetAt ? ` — ${u.factoryDivision?.nameAr ?? "القسمين"}` : ""} — <Code>{u.phone}</Code> — <Code>{u.username}</Code>
                {u.lastLoginAt ? ` — آخر دخول ${timeAgo(u.lastLoginAt)}` : " — ما دخلش لسه"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="ghost">
              <Link href={`/admin/users/${u.id}/permissions`} data-testid="user-permissions">
                الصلاحيات{u.permGrants.length ? ` +${u.permGrants.length}` : ""}{u.permDenies.length ? ` −${u.permDenies.length}` : ""}
              </Link>
            </Button>
            {edit ? (
              <UserDialog
                locations={locations}
                divisions={divisions}
                user={{
                  id: u.id, nameAr: u.nameAr, phone: u.phone, username: u.username, role: u.role, locationId: u.locationId, isActive: u.isActive,
                  factoryDivision: u.factoryDivisionId ?? (u.factoryDivisionSetAt ? "BOTH" : ""),
                }}
                self={u.id === actor.id}
              />
            ) : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
