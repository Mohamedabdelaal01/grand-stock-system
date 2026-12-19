import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { PageHeader } from "@/components/domain/page";
import { NavIcon } from "@/components/domain/icon";
import type { IconName } from "@/lib/nav";
import { actsAs } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";

export const metadata = { title: "العمليات" };

const ITEMS: { href: string; label: string; hint: string; icon: IconName }[] = [
  { href: "/deliver", label: "تسليم لعميل", hint: "امسح القطع وهي خارجة للعميل", icon: "truck" },
  { href: "/returns/new", label: "مرتجع من عميل", hint: "امسح القطع الراجعة من عميل وسجّل حالتها", icon: "history" },
  { href: "/returns", label: "المرتجعات", hint: "اللي اترجع الشهر ده واللي مستني قرار", icon: "list" },
  { href: "/transfers/new", label: "تحويل جديد", hint: "من المخزن لفرع أو العكس", icon: "truck" },
  { href: "/transfers", label: "التحويلات", hint: "اللي في الطريق واللي لسه ما اتبعتش", icon: "list" },
  { href: "/counts", label: "الجرد", hint: "افتح جلسة جرد أو اعتمد الفروق", icon: "clipboard" },
  { href: "/labels", label: "طباعة ملصقات", hint: "ملصقات QR للقطع الجديدة", icon: "printer" },
  { href: "/opening-balance", label: "رصيد افتتاحي", hint: "دخّل القطع الموجودة فعلاً أول مرة", icon: "boxes" },
  { href: "/production", label: "طلبات التصنيع", hint: "اللي جاهز للاستلام من المصنع", icon: "factory" },
  { href: "/catalog", label: "الكتالوج", hint: "الموديلات والألوان ومكونات الطقم", icon: "tags" },
  { href: "/reports", label: "التقارير", hint: "تصدير Excel", icon: "sheet" },
];

/** DECISIONS 105: without labels nothing is scanned. */
const NO_LABEL_HINTS: Record<string, string> = {
  "/deliver": "علّم القطع وهي خارجة للعميل",
  "/returns/new": "اختار القطع الراجعة من عميل وسجّل حالتها",
};

export default async function OpsPage() {
  const actor = await requireActor();
  if (actor.role !== "WAREHOUSE_MANAGER" && !actsAs(actor, "production.receive", "WAREHOUSE_MANAGER")) redirect("/");
  const labels = await labelsEnabled(prisma);
  const items = labels ? ITEMS : ITEMS.filter((i) => i.href !== "/labels").map((i) => (NO_LABEL_HINTS[i.href] ? { ...i, hint: NO_LABEL_HINTS[i.href]! } : i));
  return (
    <>
      <PageHeader title="العمليات" />
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="flex min-h-16 items-center gap-3 rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
              <NavIcon name={i.icon} className="size-6 shrink-0 text-ink-2" />
              <span>
                <span className="block font-bold">{i.label}</span>
                <span className="block text-[15px] text-ink-2">{i.hint}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
