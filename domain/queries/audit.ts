import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { assertCan, roleFor } from "@/lib/permissions";

const ACTION_AR: Record<string, string> = {
  "contract.create": "سجّل عقد", "contract.cancel": "لغى عقد", "reservation.approve": "وافق على حجز", "reservation.reject": "رفض حجز",
  "reservation.expire": "انتهت مهلة حجز", "reservation.cancel": "لغى حجز", "production.create": "عمل طلب تصنيع", "production.advance": "غيّر حالة طلب تصنيع",
  "production.cancel": "لغى طلب تصنيع", "production.receive": "استلم من المصنع", "production.factory_info": "حدّث معاد المصنع",
  "delivery.unit": "سلّم قطعة لعميل", "delivery.contract": "سلّم عقد للعميل", "delivery.partial_approval": "وافق على تسليم جزئي", "contract.promised_date": "غيّر ميعاد التسليم للعميل", "category.division": "غيّر قسم المصنع لفئة", "transfer.create": "عمل تحويل", "transfer.dispatch": "بعت تحويل", "transfer.receive_unit": "استلم قطعة من تحويل",
  "transfer.finish": "قفل استلام تحويل", "transfer.cancel": "لغى تحويل", "transfer.edit": "عدّل تحويل", "count.create": "فتح جرد", "count.submit": "بعت جرد للاعتماد",
  "count.approve": "اعتمد جرد", "count.undo": "تراجع عن مسحة جرد", "units.opening": "رصيد افتتاحي", "labels.printed": "طبع ملصقات",
  "user.create": "ضاف مستخدم", "user.update": "عدّل مستخدم", "user.permissions": "غيّر صلاحيات حساب", "transfer.accept": "وافق على نقل", "transfer.reject": "رفض نقل", "transfer.receive_all": "استلم كل قطع تحويل", "location.create": "ضاف مكان", "location.update": "عدّل مكان", "settings.update": "غيّر الإعدادات", "production.reorder": "غيّر ترتيب طابور المصنع",
  "contract.request": "طلب حجز لعقد", "offer.accept": "سكّن قطعة فاضية على عقد", "offer.dismiss": "تجاهل عرض قطعة فاضية",
  "production.contract_cancelled": "طلب تصنيع اتأثر بإلغاء عقد", "production.info": "حدّث معاد المصنع", "production.in_progress": "بدأ التصنيع",
  "production.ready": "علّم الطلب جاهز", "attachment.upload": "رفع ملف PDF", "count.open": "رجّع جرد للعدّ", "count.cancelled": "لغى جرد",
  "export.full": "نزّل نسخة كاملة Excel", "export.report": "نزّل تقرير", "backup.manual": "طلب نسخة احتياطية", "auth.login": "دخل", "auth.password": "غيّر الباسورد",
  "auth.act_as": "بدأ يشتغل مكان حساب تاني", "auth.act_as_end": "رجع لحسابه",
};
export const actionLabel = (a: string) =>
  ACTION_AR[a] ?? (a.startsWith("unit.") ? "غيّر حالة قطعة" : a.startsWith("catalog") || /^(category|model|finish|variant|piece_type)\./.test(a) ? "عدّل الكتالوج" : a);

/** Audit viewer: CEO/ADMIN everything; managers see what happened on their own scope. */
export async function listAudit(actor: Actor, opts: { userId?: string; entity?: string; q?: string; before?: bigint; take?: number } = {}) {
  assertCan(actor, "audit.view");
  const and: Prisma.AuditLogWhereInput[] = [];
  if (opts.userId) and.push({ OR: [{ userId: opts.userId }, { actingUserId: opts.userId }] });
  if (opts.entity) and.push({ entityType: opts.entity });
  if (opts.q) and.push({ OR: [{ entityId: opts.q }, { action: { contains: opts.q } }] });
  if (opts.before) and.push({ id: { lt: opts.before } });
  const as = roleFor(actor, "audit.view");
  if (as === "BRANCH_MANAGER" || as === "WAREHOUSE_MANAGER" || as === "FACTORY_MANAGER") {
    const peers = await prisma.user.findMany({
      where:
        as === "BRANCH_MANAGER"
          ? { locationId: actor.locationId ?? "-" }
          : as === "WAREHOUSE_MANAGER"
            ? { role: { in: ["WAREHOUSE_MANAGER", "COUNTER"] } }
            : { role: "FACTORY_MANAGER" },
      select: { id: true },
    });
    and.push({ userId: { in: peers.map((p) => p.id) } });
  }
  const take = opts.take ?? 100;
  const rows = await prisma.auditLog.findMany({ where: { AND: and }, orderBy: { id: "desc" }, take });
  const ids = rows.flatMap((r) => [r.userId, r.actingUserId]).filter((x): x is string => !!x);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, nameAr: true } });
  const nameOf = (id: string) => users.find((u) => u.id === id)?.nameAr ?? "";
  return {
    rows: rows.map((r) => ({
      ...r,
      userName: r.userId ? nameOf(r.userId) : "السيستم",
      /** Owner 2026-12-17: who really did it while acting as `userName` (lib/auth/switch.ts). */
      actingName: r.actingUserId ? nameOf(r.actingUserId) : null,
    })),
    nextBefore: rows.length === take ? rows[rows.length - 1]!.id : null,
  };
}
