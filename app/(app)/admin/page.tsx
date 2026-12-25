import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { getBackupStatus } from "@/domain/backup/status";
import { PageHeader, Section, Stat } from "@/components/domain/page";
import { BackupCard } from "@/components/domain/backup-card";
import { NavIcon } from "@/components/domain/icon";
import type { IconName } from "@/lib/nav";
import { formatNumber } from "@/lib/format";
import { GONE_STATUSES } from "@/domain/stock/state";
import { timeMachineAllowed } from "@/domain/core/clock";

export const metadata = { title: "الإدارة" };

const LINKS: { href: string; label: string; hint: string; icon: IconName }[] = [
  { href: "/admin/users", label: "المستخدمين", hint: "ضيف موظف، غيّر دوره، اعمل له باسورد جديد", icon: "users" },
  { href: "/admin/locations", label: "الفروع والمخازن", hint: "الأماكن وأكوادها", icon: "map-pin" },
  { href: "/catalog", label: "الكتالوج", hint: "الموديلات والتشطيبات ومكونات الطقم", icon: "tags" },
  { href: "/admin/settings", label: "الإعدادات", hint: "مهلة المسك، حد اعتماد الجرد، وغيرها", icon: "settings" },
  { href: "/admin/excel", label: "استيراد وتصدير Excel", hint: "الكتالوج والرصيد الافتتاحي", icon: "sheet" },
  { href: "/admin/whatsapp", label: "واتساب", hint: "إشعارات واتساب: القوالب والرسايل والحد الشهري", icon: "bell" },
  { href: "/backups", label: "النسخ الاحتياطي", hint: "حالة النسخ واختبارات الاسترجاع", icon: "shield" },
  { href: "/audit", label: "سجل العمليات", hint: "مين عمل إيه وإمتى", icon: "history" },
  { href: "/labels", label: "طباعة ملصقات", hint: "ملصقات QR", icon: "printer" },
];

export default async function AdminPage() {
  const actor = await requireActor();
  assertCan(actor, "admin.view");
  const base = (await labelsEnabled(prisma)) ? LINKS : LINKS.filter((l) => l.href !== "/labels");
  // Owner 2026-12-21: the demo's «آلة الزمن» (never on the production domain).
  const links = timeMachineAllowed()
    ? [...base, { href: "/admin/time-machine", label: "آلة الزمن", hint: "في الديمو بس: خلّي النهارده يوم تاني وجرّب", icon: "history" as IconName }]
    : base;
  const [backup, users, locations, units] = await Promise.all([
    getBackupStatus(),
    prisma.user.count({ where: { isActive: true } }),
    prisma.location.count({ where: { isActive: true, type: { not: "TRANSIT" } } }),
    prisma.stockUnit.count({ where: { status: { notIn: [...GONE_STATUSES] } } }),
  ]);
  return (
    <>
      <PageHeader title="الإدارة" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div>
          <div className="mb-6 grid grid-cols-3 gap-3">
            <Stat label="مستخدم شغّال" value={formatNumber(users)} href="/admin/users" />
            <Stat label="مكان" value={formatNumber(locations)} href="/admin/locations" />
            <Stat label="قطعة في المخزون" value={formatNumber(units)} href="/units" />
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="flex min-h-16 items-center gap-3 rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                  <NavIcon name={l.icon} className="size-6 shrink-0 text-ink-2" />
                  <span><span className="block font-bold">{l.label}</span><span className="block text-[15px] text-ink-2">{l.hint}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <Section title="حماية البيانات"><BackupCard s={backup} /></Section>
      </div>
    </>
  );
}
