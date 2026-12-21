import { z } from "zod";
import { withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { SETTING_KEYS } from "@/domain/core/settings";
import { factoryDivisions, settings as companyDefaults } from "@/config/company";
import type { DivisionCode } from "@/domain/factory/divisions";
import { normalizeDigits, phoneSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { GONE_STATUSES } from "@/domain/stock/state";

const ROLES = ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "COUNTER", "FACTORY_MANAGER", "CEO", "ADMIN"] as const;
const NEEDS_BRANCH = new Set(["SALES", "BRANCH_MANAGER"]);

export const userSchema = z.object({
  id: uuidSchema.nullish(),
  nameAr: z.string().trim().min(2, { message: "اكتب الاسم" }).max(80),
  phone: phoneSchema,
  username: z
    .string()
    .transform((s) => normalizeDigits(s).trim().toLowerCase())
    .pipe(z.string().regex(/^[a-z0-9._-]{3,30}$/, { message: "اسم المستخدم حروف إنجليزي صغيرة وأرقام (3 لـ 30)" })),
  role: z.enum(ROLES),
  locationId: uuidSchema.nullish().or(z.literal("").transform(() => null)),
  isActive: z.boolean().default(true),
  password: z.string().optional().nullable(),
  /** FACTORY_MANAGER only (follow-up 03): a division id, "BOTH", or empty = not decided yet. */
  factoryDivision: z.union([z.literal("BOTH"), uuidSchema]).nullish().or(z.literal("").transform(() => null)),
});

function stripHash<T extends { passwordHash?: string }>(u: T) {
  const { passwordHash: _ignored, ...rest } = u;
  return rest;
}

export async function saveUser(actor: Actor, raw: z.input<typeof userSchema>) {
  assertCan(actor, "admin.users");
  const input = userSchema.parse(raw);
  if (NEEDS_BRANCH.has(input.role) && !input.locationId) throw new DomainError("السيلز ومدير الفرع لازم يتربطوا بفرع");
  if (input.password) {
    const p = passwordProblem(input.password);
    if (p) throw new DomainError(p);
  }
  return withTx(async (tx) => {
    if (input.locationId) {
      const loc = await tx.location.findUnique({ where: { id: input.locationId } });
      if (!loc) throw new DomainError("المكان مش موجود");
      if (NEEDS_BRANCH.has(input.role) && loc.type !== "BRANCH") throw new DomainError("لازم تختار فرع");
    }
    const dup = await tx.user.findFirst({
      where: { OR: [{ phone: input.phone }, { username: input.username }], ...(input.id ? { NOT: { id: input.id } } : {}) },
    });
    if (dup) throw new DomainError(dup.phone === input.phone ? "رقم الموبايل ده متسجل لمستخدم تاني" : "اسم المستخدم ده مستخدم");
    let factoryDivisionId: string | null = null;
    let factoryDivisionSetAt: Date | null = null;
    if (input.role === "FACTORY_MANAGER" && input.factoryDivision) {
      if (input.factoryDivision !== "BOTH") {
        const div = await tx.factoryDivision.findUnique({ where: { id: input.factoryDivision } });
        if (!div || !div.isActive) throw new DomainError("القسم ده مش موجود");
        factoryDivisionId = div.id;
      }
      const before = input.id ? await tx.user.findUnique({ where: { id: input.id }, select: { factoryDivisionId: true, factoryDivisionSetAt: true } }) : null;
      factoryDivisionSetAt = before?.factoryDivisionSetAt && before.factoryDivisionId === factoryDivisionId ? before.factoryDivisionSetAt : new Date();
    }
    const data = {
      factoryDivisionId,
      factoryDivisionSetAt,
      nameAr: input.nameAr,
      phone: input.phone,
      username: input.username,
      role: input.role,
      locationId: NEEDS_BRANCH.has(input.role) || input.role === "WAREHOUSE_MANAGER" || input.role === "COUNTER" ? input.locationId ?? null : null,
      isActive: input.isActive,
    };
    if (input.id) {
      const before = await tx.user.findUnique({ where: { id: input.id } });
      if (!before) throw new NotFoundError();
      if (before.id === actor.id && (!input.isActive || input.role !== "ADMIN")) {
        throw new DomainError("مينفعش توقف حسابك أو تغيّر دورك بنفسك");
      }
      const u = await tx.user.update({
        where: { id: input.id },
        data: {
          ...data,
          ...(input.password ? { passwordHash: await hashPassword(input.password), mustChangePassword: true } : {}),
          // Activating a self-registered account here counts as approving it.
          ...(before.signupStatus === "PENDING" && input.isActive ? { signupStatus: "APPROVED" as const, signupDecidedBy: actor.id, signupDecidedAt: new Date() } : {}),
        },
      });
      if (!input.isActive) await tx.session.deleteMany({ where: { userId: u.id } });
      await audit(tx, actor, "user.update", "user", u.id, stripHash(before), stripHash(u));
      return { id: u.id };
    }
    if (!input.password) throw new DomainError("اكتب باسورد مبدئي");
    const u = await tx.user.create({ data: { ...data, passwordHash: await hashPassword(input.password), mustChangePassword: true } });
    await audit(tx, actor, "user.create", "user", u.id, null, stripHash(u));
    return { id: u.id };
  });
}

export const locationSchema = z.object({
  id: uuidSchema.nullish(),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, { message: "الكود حروف إنجليزي وأرقام (2 لـ 8)" }),
  nameAr: z.string().trim().min(2).max(80),
  type: z.enum(["WAREHOUSE", "BRANCH", "FACTORY"]),
  isActive: z.boolean().default(true),
  sort: z.coerce.number().int().default(0),
});

export async function saveLocation(actor: Actor, raw: z.input<typeof locationSchema>) {
  assertCan(actor, "admin.locations");
  const input = locationSchema.parse(raw);
  return withTx(async (tx) => {
    const dup = await tx.location.findFirst({ where: { code: input.code, ...(input.id ? { NOT: { id: input.id } } : {}) } });
    if (dup) throw new DomainError("الكود ده مستخدم");
    if (input.id) {
      const before = await tx.location.findUnique({ where: { id: input.id } });
      if (!before) throw new NotFoundError();
      if (before.type === "TRANSIT") throw new DomainError("المكان ده بتاع السيستم");
      if (before.type !== input.type) {
        const used = await tx.stockUnit.count({ where: { locationId: before.id } });
        if (used) throw new DomainError("مينفعش تغيّر نوع مكان فيه قطع");
      }
      if (!input.isActive) {
        const live = await tx.stockUnit.count({ where: { locationId: before.id, status: { notIn: [...GONE_STATUSES] } } });
        if (live) throw new DomainError(`فيه ${live} قطعة في المكان ده — حوّلها الأول`);
      }
      const l = await tx.location.update({ where: { id: input.id }, data: { nameAr: input.nameAr, code: input.code, type: input.type, isActive: input.isActive, sort: input.sort } });
      await audit(tx, actor, "location.update", "location", l.id, before, l);
      return { id: l.id };
    }
    const l = await tx.location.create({ data: { code: input.code, nameAr: input.nameAr, type: input.type, sort: input.sort } });
    await audit(tx, actor, "location.create", "location", l.id, null, l);
    return { id: l.id };
  });
}

const nameList = (tooLong: string, tooMany: string) =>
  z
    .array(z.string().trim().max(30, { message: tooLong }))
    .max(80, { message: tooMany })
    .transform((l) => [...new Set(l.filter(Boolean))]);

export const settingsSchema = z.object({
  approvalHoldHours: z.coerce.number().int().min(1).max(168),
  reservationAgingDays: z.coerce.number().int().min(1).max(365),
  displayUnitsReservable: z.boolean(),
  contractNumberScope: z.enum(["branch", "company"]),
  countApprovalThreshold: z.coerce.number().int().min(0).max(1000),
  pdfMaxMb: z.coerce.number().int().min(1).max(50),
  digits: z.enum(["latin", "arabic-indic"]),
  promisedDateRequired: z.boolean(),
  productionBufferDays: z.coerce.number().int().min(0).max(60),
  coordinationGapDays: z.coerce.number().int().min(0).max(60),
  partialDeliveryException: z.boolean(),
  lowStockSets: z.coerce.number().int().min(0).max(100),
  farContractDays: z.coerce.number().int().min(0).max(120),
  farReserveDays: z.coerce.number().int().min(0).max(30),
  /** Owner 2026-12-18: sets per working day per factory division (0 = no limit). */
  factoryDailySets: z.record(
    z.enum(factoryDivisions.map((d) => d.code) as [DivisionCode, ...DivisionCode[]]),
    z.coerce.number({ message: "اكتب رقم" }).min(0, { message: "الرقم لازم يكون 0 أو أكتر" }).max(500, { message: "رقم كبير أوي" }),
  ),
  factoryOffDays: z
    .array(z.number().int().min(0).max(6))
    .max(6, { message: "المصنع لازم يشتغل يوم واحد على الأقل" })
    .transform((d) => [...new Set(d)].sort()),
  /** Owner 2026-12-19 (DECISIONS 101): factory days per kind of piece, and the 100% payment reminder. */
  leadDaysWoodStandard: z.coerce.number().int().min(0).max(120).default(companyDefaults.leadDaysWoodStandard),
  leadDaysWoodCustom: z.coerce.number().int().min(0).max(120).default(companyDefaults.leadDaysWoodCustom),
  leadDaysUph: z.coerce.number().int().min(0).max(120).default(companyDefaults.leadDaysUph),
  /** Owner 2026-12-21 (DECISIONS 119): a contract with a «تصنيع» line, never before this many days. */
  outsideMadeDays: z.coerce.number().int().min(0).max(180).default(companyDefaults.outsideMadeDays),
  displayRemakeDays: z.coerce.number().int().min(0).max(180).default(companyDefaults.displayRemakeDays),
  paymentReminderDays: z.coerce.number().int().min(0).max(60).default(companyDefaults.paymentReminderDays),
  supplierFollowUpDays: z.coerce.number().int().min(0).max(30).default(companyDefaults.supplierFollowUpDays),
  /** Owner 2026-12-19 (DECISIONS 102): the factory sheet's supplier list. */
  suppliers: z
    .array(z.string().trim().max(40, { message: "اسم المورد طويل أوي" }))
    .max(60, { message: "قايمة الموردين كبيرة أوي" })
    .transform((l) => [...new Set(l.filter(Boolean))])
    .default(companyDefaults.suppliers),
  /** Owner 2026-12-21 (DECISIONS 117): sets a supplier finishes in a week (missing / 0 = no limit). */
  supplierWeeklySets: z
    .record(
      z.string().trim().max(40),
      z.coerce.number({ message: "اكتب رقم" }).min(0, { message: "الرقم لازم يكون 0 أو أكتر" }).max(1000, { message: "رقم كبير أوي" }),
    )
    .transform((m) => Object.fromEntries(Object.entries(m).filter(([k, v]) => k && v > 0)))
    .default(companyDefaults.supplierWeeklySets),
  /** Owner 2026-12-19 (DECISIONS 106): warehouse bays, delivery staff and shippers. */
  warehouseBins: nameList("اسم المكان طويل أوي", "قايمة الأماكن كبيرة أوي").default(companyDefaults.warehouseBins),
  deliveryStaff: nameList("الاسم طويل أوي", "القايمة كبيرة أوي").default(companyDefaults.deliveryStaff),
  shippers: nameList("الاسم طويل أوي", "القايمة كبيرة أوي").default(companyDefaults.shippers),
  /** Owner 2026-12-21 (DECISIONS 114): maintenance technicians. */
  maintenanceStaff: nameList("الاسم طويل أوي", "القايمة كبيرة أوي").default(companyDefaults.maintenanceStaff),
  /** Owner 2026-12-19 (DECISIONS 105): QR labels and serials (off until the pieces are labelled). */
  labelsEnabled: z.boolean().default(companyDefaults.labelsEnabled),
});

export async function saveSettings(actor: Actor, raw: z.input<typeof settingsSchema>) {
  assertCan(actor, "admin.settings");
  const input = settingsSchema.parse(raw);
  return withTx(async (tx) => {
    const before = await tx.appSetting.findMany();
    for (const key of SETTING_KEYS) {
      await tx.appSetting.upsert({
        where: { key },
        create: { key, value: input[key], updatedBy: actor.id },
        update: { value: input[key], updatedBy: actor.id },
      });
    }
    await audit(tx, actor, "settings.update", "app_settings", null, before, input);
    return { ok: true };
  });
}
