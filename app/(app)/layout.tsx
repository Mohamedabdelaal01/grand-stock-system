import Image from "next/image";
import Link from "next/link";
import { LogOut } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { navFor } from "@/lib/nav";
import { can, canUseInbox, ROLE_AR, ROLE_HOME } from "@/lib/permissions";
import { company } from "@/config/company";
import { getBackupStatus } from "@/domain/backup/status";
import { domainStatus } from "@/domain/site/status";
import { LiveProvider } from "@/components/shell/live";
import { LabelsProvider } from "@/components/domain/serial";
import { BottomTabs, SidebarLinks } from "@/components/shell/nav-links";
import { BellLink } from "@/components/shell/bell";
import { logoutAction } from "@/app/(auth)/actions";
import { inboxCount } from "@/domain/queries/inbox";
import { whatsappProblems } from "@/domain/queries/whatsapp";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { RoleSwitcher } from "@/components/shell/role-switcher";
import { PushSetup } from "@/components/domain/push-setup";
import { myPush } from "@/domain/queries/push";
import { timeMachineState } from "@/domain/admin/time-machine";
import { weekdayLabel } from "@/domain/contracts/dates";
import { pendingFloorWhere } from "@/domain/contracts/floor";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const labels = await labelsEnabled(prisma);
  const { tabs, more } = navFor(user, { labels });
  const showBanner = can(user, "backup.view");
  const backup = showBanner ? await getBackupStatus() : null;
  const domain = showBanner ? await domainStatus() : null;
  const wa = showBanner ? await whatsappProblems() : [];
  // Follow-up 03: ADMIN must decide each factory manager's division (or "الاتنين").
  const undecidedFactory =
    can(user, "admin.users") ? await prisma.user.count({ where: { role: "FACTORY_MANAGER", isActive: true, factoryDivisionSetAt: null } }) : 0;
  // "جرّب كـ" / "اشتغل مكان": every active user for the tester, branch managers for the CEO.
  const switchOptions = user.switchScope
    ? (
        await prisma.user.findMany({
          where: { isActive: true, ...(user.switchScope === "branch-managers" ? { role: "BRANCH_MANAGER" as const } : {}) },
          include: { location: true, factoryDivision: true },
          orderBy: [{ role: "asc" }, { nameAr: "asc" }],
        })
      ).map((x) => ({
        id: x.id,
        group: ROLE_AR[x.role],
        label: [x.nameAr, ...[x.location?.nameAr, x.factoryDivision?.nameAr].filter((p): p is string => !!p && !x.nameAr.includes(p))].join(" — "),
      }))
    : [];
  // DECISIONS 94: a nudge to turn phone notifications on (the device stays the real person's own).
  const push = await myPush(user.realId ?? user.id);
  // Owner 2026-12-21: the demo's «آلة الزمن» — say plainly that the system lives on another day.
  const clock = timeMachineState();
  const shifted = clock.allowed && clock.offset > 0;
  const badges: Record<string, number> = {};
  if (canUseInbox(user) && user.locationId) badges["/inbox"] = await inboxCount(user.id, user.locationId);
  if (can(user, "transfer.approve")) {
    const waiting = await prisma.transfer.count({ where: { status: "DRAFT", needsAcceptance: true, acceptedAt: null } });
    badges["/dashboard"] = waiting;
    badges["/transfers"] = waiting;
  }
  if (can(user, "borrow.decide")) {
    badges["/dashboard"] = (badges["/dashboard"] ?? 0) + (await prisma.reservation.count({ where: { status: "PENDING", source: "DISPLAY_BORROW", holdExpiresAt: { gt: new Date() } } }));
    badges["/dashboard"] += await prisma.contractOutsideItem.count({ where: { ...pendingFloorWhere, contract: { status: "OPEN" } } });
  }

  return (
    <LiveProvider>
      <LabelsProvider value={labels}>
      {shifted ? (
        <>
          {/* The browser's clock moves with the server's, so countdowns and date pickers agree. */}
          <script
            dangerouslySetInnerHTML={{
              __html: `(function(){if(window.__gsClock)return;var R=Date,o=${clock.offset * 86_400_000};function S(){var a=[].slice.call(arguments);return a.length?new (Function.prototype.bind.apply(R,[null].concat(a)))():new R(R.now()+o)}S.prototype=R.prototype;S.now=function(){return R.now()+o};S.parse=R.parse;S.UTC=R.UTC;Object.defineProperty(S,Symbol.hasInstance,{value:function(x){return x instanceof R}});window.Date=S;window.__gsClock=1})();`,
            }}
          />
          <div className="no-print bg-[#FFF4D6] px-4 py-2 text-center text-[15px] text-ink" role="status" data-testid="time-machine-bar">
            آلة الزمن: السيستم شايف النهارده <b>{weekdayLabel(clock.today)}</b> (الحقيقي {weekdayLabel(clock.realToday)}).{" "}
            {can(user, "admin.settings") ? (
              <Link href="/admin/time-machine" className="underline underline-offset-4">
                غيّر اليوم
              </Link>
            ) : null}
          </div>
        </>
      ) : null}
      <div className="min-h-dvh lg:flex">
        <aside className="no-print hidden w-64 shrink-0 bg-side lg:flex lg:flex-col" aria-label="القائمة">
          <div className="mx-3 mt-4 rounded-[10px] bg-cream px-4 py-3">
            <Link href={ROLE_HOME[user.role]} aria-label="الرئيسية">
              <Image src={company.logoPath} alt={company.nameAr} width={104} height={32} className="h-8 w-auto" priority />
            </Link>
          </div>
          <nav className="flex-1 overflow-y-auto px-3 py-4">
            <SidebarLinks items={tabs} />
            {more.length ? (
              <>
                <div className="my-3 border-t border-side-line" />
                <SidebarLinks items={more} />
              </>
            ) : null}
          </nav>
          <div className="border-t border-side-line px-4 py-3 text-side-text">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-medium">{user.nameAr}</p>
                <p className="truncate text-[14px] opacity-80">
                  {ROLE_AR[user.role]}
                  {user.locationName ? ` — ${user.locationName}` : ""}
                  {user.factoryDivisionName ? ` — ${user.factoryDivisionName}` : ""}
                </p>
              </div>
              <BellLink dark />
            </div>
            <div className="mt-2 flex gap-2 text-[14px]">
              <Link href="/change-password" className="rounded-full px-3 py-2 hover:bg-white/10">
                غيّر الباسورد
              </Link>
              <form action={logoutAction}>
                <button type="submit" className="inline-flex items-center gap-1 rounded-full px-3 py-2 hover:bg-white/10">
                  <LogOut className="size-4 rtl:rotate-180" aria-hidden /> خروج
                </button>
              </form>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b border-sand bg-cream px-3 lg:hidden">
            <Link href={ROLE_HOME[user.role]} aria-label="الرئيسية" className="flex items-center">
              <Image src={company.logoPath} alt={company.nameAr} width={98} height={30} className="h-[30px] w-auto" priority />
            </Link>
            <div className="flex items-center">
              <BellLink />
              <Link href="/me" className="ms-1 rounded-full px-3 py-2 text-[15px] font-medium hover:bg-band" aria-label="حسابي">
                {user.nameAr.split(" ")[0]}
              </Link>
            </div>
          </header>
          {user.switchScope ? <RoleSwitcher options={switchOptions} currentId={user.id} actingFor={user.actingFor} scope={user.switchScope} /> : null}
          {backup && backup.problems.length ? (
            <div role="alert" className="no-print border-b border-danger bg-danger px-4 py-2 text-[15px] font-medium text-surface">
              <Link href="/backups" className="underline-offset-4 hover:underline">
                تنبيه حماية البيانات: {backup.problems.join(" — ")}
              </Link>
            </div>
          ) : null}
          {domain && domain.problems.length ? (
            <div role="alert" className="no-print border-b border-danger bg-danger px-4 py-2 text-[15px] font-medium text-surface">
              <Link href="/admin/settings" className="underline-offset-4 hover:underline">
                تنبيه الدومين: {domain.problems.join(" — ")}
              </Link>
            </div>
          ) : null}
          {wa.length ? (
            <div role="alert" className="no-print border-b border-danger bg-danger px-4 py-2 text-[15px] font-medium text-surface">
              <Link href={user.role === "ADMIN" ? "/admin/whatsapp" : "/dashboard"} className="underline-offset-4 hover:underline">
                تنبيه واتساب: {wa.join(" — ")}
              </Link>
            </div>
          ) : null}
          {undecidedFactory ? (
            <div role="status" className="no-print border-b border-held bg-held-tint px-4 py-2 text-[15px] font-medium text-held">
              <Link href="/admin/users?role=FACTORY_MANAGER" className="underline-offset-4 hover:underline">
                حدّد قسم كل مدير مصنع ({undecidedFactory}) — من المستخدمين
              </Link>
            </div>
          ) : null}
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-4 lg:px-8 lg:pb-10 lg:pt-6">
            {push.publicKey ? (
              <div className="no-print mb-4">
                <PushSetup publicKey={push.publicKey} myEndpoints={push.endpoints} compact />
              </div>
            ) : null}
            {children}
          </main>
        </div>
      </div>
      <BottomTabs items={tabs} badges={badges} />
      </LabelsProvider>
    </LiveProvider>
  );
}
