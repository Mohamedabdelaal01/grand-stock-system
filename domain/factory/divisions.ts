import type { Db } from "@/lib/db";
import { factoryDivisions, unassignedCategoryDivision } from "@/config/company";
import type { Actor } from "@/domain/core/actor";
import { DomainError, ForbiddenError } from "@/domain/core/errors";

export type DivisionCode = (typeof factoryDivisions)[number]["code"];

/** Follow-up 03: the division code for a category name (unlisted categories → UNASSIGNED_CATEGORY_DIVISION). */
export function divisionCodeForCategory(categoryName: string): DivisionCode {
  for (const d of factoryDivisions) if ((d.categories as readonly string[]).includes(categoryName)) return d.code;
  return unassignedCategoryDivision;
}

/** Short label used in chips and filters ("الانتريهات والركنات"). */
export function divisionShortName(code: string): string {
  return factoryDivisions.find((d) => d.code === code)?.shortName ?? code;
}

/** Idempotent: divisions from config, then any category without a division gets the mapped one. */
export async function seedDivisions(db: Db) {
  for (const [i, d] of factoryDivisions.entries()) {
    const existing = await db.factoryDivision.findUnique({ where: { code: d.code } });
    if (!existing) await db.factoryDivision.create({ data: { code: d.code, nameAr: d.name, sort: i } });
  }
  const divisions = await db.factoryDivision.findMany();
  const byCode = new Map(divisions.map((d) => [d.code, d.id]));
  const unassigned = await db.category.findMany({ where: { divisionId: null } });
  for (const c of unassigned) {
    const id = byCode.get(divisionCodeForCategory(c.nameAr));
    if (id) await db.category.update({ where: { id: c.id }, data: { divisionId: id } });
  }
}

/** The division a new request for this variant goes to (its model's category division). */
export async function divisionForVariant(db: Db, variantId: string) {
  const v = await db.variant.findUnique({
    where: { id: variantId },
    select: { model: { select: { category: { select: { nameAr: true, division: true } } } } },
  });
  if (!v) throw new DomainError("الموديل ده مش موجود");
  const cat = v.model.category;
  if (cat.division) return cat.division;
  const fallback = await db.factoryDivision.findUnique({ where: { code: divisionCodeForCategory(cat.nameAr) } });
  if (!fallback) throw new DomainError("أقسام المصنع مش متسجلة — كلّم الأدمن");
  return fallback;
}

/** A factory manager with a division may only touch that division's requests (R14). */
export function assertDivisionAccess(actor: Actor, divisionId: string, message = "الطلب ده تبع القسم التاني في المصنع") {
  if (actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId && actor.factoryDivisionId !== divisionId) {
    throw new ForbiddenError(message);
  }
}

/** Whether the actor is a factory manager limited to one division. */
export const isDivisionManager = (actor: Pick<Actor, "role" | "factoryDivisionId">) =>
  actor.role === "FACTORY_MANAGER" && !!actor.factoryDivisionId;
