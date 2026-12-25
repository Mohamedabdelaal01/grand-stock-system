import type { Role } from "@/lib/generated/prisma/enums";
import type { Action } from "@/lib/permissions";
import type { IconName } from "@/lib/nav";

export interface HomeAction {
  href: string;
  label: string;
  icon: IconName;
  /** Shown only to an account that may do it. */
  needs: Action;
}

/**
 * The big buttons of the home page: what the role starts itself, most used first (DECISIONS 123).
 * The first one is the role's main job, the only orange one.
 */
export const HOME_ACTIONS: Record<Role, readonly HomeAction[]> = {
  SALES: [
    { href: "/contracts/new", label: "سجّل عقد جديد", icon: "file-plus", needs: "contract.create" },
    { href: "/stock?avail=free", label: "شوف المتاح", icon: "sofa", needs: "stock.view" },
    { href: "/contracts", label: "دوّر على عقد", icon: "files", needs: "contract.view" },
    { href: "/contracts?view=delivered", label: "عميل استلم وعنده مشكلة", icon: "wrench", needs: "maintenance.record" },
  ],
  BRANCH_MANAGER: [
    { href: "/contracts/new", label: "سجّل عقد جديد", icon: "file-plus", needs: "contract.create" },
    { href: "/stock?avail=free", label: "شوف المتاح", icon: "sofa", needs: "stock.view" },
    { href: "/transfers/new", label: "انقل قطع لمكان تاني", icon: "truck", needs: "transfer.manage" },
    { href: "/returns/new", label: "عميل رجّع قطعة", icon: "undo", needs: "return.record" },
  ],
  WAREHOUSE_MANAGER: [
    { href: "/deliver", label: "سلّم لعميل", icon: "truck", needs: "delivery.deliver" },
    { href: "/warehouse", label: "استلم بضاعة", icon: "inbox", needs: "production.receive" },
    { href: "/transfers/new", label: "ابعت قطع لفرع", icon: "sofa", needs: "transfer.manage" },
    { href: "/returns/new", label: "عميل رجّع قطعة", icon: "undo", needs: "return.record" },
  ],
  COUNTER: [],
  FACTORY_MANAGER: [
    { href: "/factory", label: "كل الطلبات", icon: "factory", needs: "production.view" },
    { href: "/factory/schedule", label: "شغل كل يوم", icon: "list", needs: "production.view" },
  ],
  CEO: [
    { href: "/dashboard", label: "كل الأرقام", icon: "gauge", needs: "dashboard.view" },
    { href: "/reports", label: "التقارير", icon: "sheet", needs: "reports.view" },
  ],
  ADMIN: [
    { href: "/admin/users", label: "ضيف موظف", icon: "users", needs: "admin.users" },
    { href: "/catalog", label: "ضيف موديل", icon: "tags", needs: "catalog.edit" },
    { href: "/admin/settings", label: "غيّر الإعدادات", icon: "settings", needs: "admin.settings" },
    { href: "/admin", label: "كل صفحات الإدارة", icon: "gauge", needs: "admin.view" },
  ],
};
