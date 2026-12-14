import { prisma } from "@/lib/db";
import { factoryDivisions } from "@/config/company";
import type { Actor } from "@/domain/core/actor";

/**
 * Which division a factory screen shows: a division manager is locked to his own; everyone else
 * (division-less factory manager, CEO, ADMIN, warehouse) may pick one with ?div=UPH|WOOD.
 */
export async function factoryView(actor: Actor, divParam?: string | null) {
  const divisions = await prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } });
  const shortName = (code: string) => factoryDivisions.find((d) => d.code === code)?.shortName ?? code;
  if (actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId) {
    const own = divisions.find((d) => d.id === actor.factoryDivisionId) ?? null;
    return { locked: true as const, divisionId: actor.factoryDivisionId, divisionName: own?.nameAr ?? null, code: own?.code ?? null, options: [] };
  }
  const picked = divisions.find((d) => d.code === divParam) ?? null;
  return {
    locked: false as const,
    divisionId: picked?.id ?? null,
    divisionName: picked?.nameAr ?? null,
    code: picked?.code ?? null,
    options: divisions.map((d) => ({ code: d.code, label: shortName(d.code) })),
  };
}
