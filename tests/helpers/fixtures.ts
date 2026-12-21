import { prisma } from "@/lib/db";
import type { Role, UnitStatus } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { codes } from "@/domain/core/codes";
import { withTx } from "@/lib/db";
import { createUnit } from "@/domain/stock/movements";

let counter = 0;
const uniq = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

export const rid = () => crypto.randomUUID();

function randomPhone() {
  return `010${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
}

export async function loc(code: string) {
  const l = await prisma.location.findUnique({ where: { code } });
  if (!l) throw new Error(`location ${code} missing`);
  return l;
}

export async function division(code: "UPH" | "WOOD") {
  return prisma.factoryDivision.findUniqueOrThrow({ where: { code } });
}

/** `divisionCode` only for FACTORY_MANAGER (follow-up 03); without it the manager covers both divisions. */
export async function makeUser(role: Role, locationCode?: string, divisionCode?: "UPH" | "WOOD"): Promise<Actor> {
  const location = locationCode ? await loc(locationCode) : null;
  const div = divisionCode ? await division(divisionCode) : null;
  const u = await prisma.user.create({
    data: {
      factoryDivisionId: div?.id ?? null,
      factoryDivisionSetAt: div ? new Date() : null,
      nameAr: `${role} ${uniq()}`,
      phone: randomPhone(),
      username: `u${uniq().toLowerCase()}`,
      role,
      locationId: location?.id ?? null,
      passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$dGVzdHNhbHR0ZXN0c2FsdA$J6t3h2D2m6Lr4mG4V4rJ1g",
      mustChangePassword: false,
    },
  });
  return { id: u.id, role: u.role, locationId: u.locationId, nameAr: u.nameAr, factoryDivisionId: u.factoryDivisionId };
}

/** A fresh model+finish with a set bill of pieces: e.g. [["سرير",1],["كومود",2]]. */
export async function makeVariant(pieces: [string, number][] = [["سرير", 1], ["دولاب", 1], ["كومود", 2]], category = "غرف نوم") {
  const cat = await prisma.category.findFirstOrThrow({ where: { nameAr: category } });
  const code = `M${uniq()}`;
  const model = await prisma.productModel.create({ data: { code, nameAr: `موديل ${code}`, categoryId: cat.id } });
  const fcode = `F${uniq()}`;
  const finish = await prisma.finish.create({ data: { code: fcode, nameAr: `تشطيب ${fcode}` } });
  const variant = await prisma.variant.create({ data: { modelId: model.id, finishId: finish.id, sku: `${code}-${fcode}` } });
  const skus: Record<string, { id: string; qtyPerSet: number }> = {};
  let i = 0;
  for (const [name, qty] of pieces) {
    const pt = await prisma.pieceType.findUniqueOrThrow({ where: { nameAr: name } });
    const ps = await prisma.pieceSku.create({
      data: { variantId: variant.id, pieceTypeId: pt.id, qtyPerSet: qty, sku: `${variant.sku}-P${++i}` },
    });
    skus[name] = { id: ps.id, qtyPerSet: qty };
  }
  return { variant, model, finish, skus };
}

export async function addUnits(pieceSkuId: string, locationCode: string, n: number, status: UnitStatus = "IN_STOCK") {
  const l = await loc(locationCode);
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const actor: Actor = { id: admin.id, role: "ADMIN", locationId: null, nameAr: "admin" };
  return withTx(async (tx) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const u = await createUnit(tx, actor, {
        serial: await codes.unitSerial(tx),
        qrToken: crypto.randomUUID(),
        pieceSkuId,
        locationId: l.id,
        status,
        type: "OPENING_BALANCE",
      });
      ids.push(u.id);
    }
    return ids;
  });
}

export async function unitStates(ids: string[]) {
  return prisma.stockUnit.findMany({ where: { id: { in: ids } }, orderBy: { serial: "asc" } });
}

export async function reqStatus(contractId: string) {
  const { requirementStatus } = await import("@/domain/contracts/requirements");
  return requirementStatus(prisma, [contractId]);
}

export async function makePdf(uploadedBy: string) {
  return prisma.attachment.create({
    data: {
      storageKey: `test/${crypto.randomUUID()}.pdf`,
      originalName: "spec.pdf",
      mime: "application/pdf",
      sizeBytes: 100,
      sha256: "0".repeat(64),
      uploadedBy,
    },
  });
}

/** A Cairo calendar day `n` days from today, as YYYY-MM-DD (promised delivery dates in tests). */
export function inDays(n: number) {
  const d = new Date(Date.now() + n * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);
}

/** Run `fn` with an app_settings override, then put the previous value back (rows can't be deleted). */
export async function withSetting<T>(key: string, value: unknown, fn: () => Promise<T>): Promise<T> {
  const { settings } = await import("@/config/company");
  const prev = (await prisma.appSetting.findUnique({ where: { key } }))?.value ?? (settings as Record<string, unknown>)[key];
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: value as never }, update: { value: value as never } });
  try {
    return await fn();
  } finally {
    await prisma.appSetting.upsert({ where: { key }, create: { key, value: prev as never }, update: { value: prev as never } });
  }
}

/** Follow-up 03 D3: deliver everything the actor may deliver on the contract, in one step. */
export async function deliverAll(actor: Actor, contractId: string) {
  const { deliveryPlan, deliverContract } = await import("@/domain/contracts/delivery");
  const plan = await deliveryPlan(prisma, actor, contractId);
  return deliverContract(actor, { requestId: rid(), contractId, unitIds: plan.units.map((u) => u.unitId), outsideIds: plan.outside.map((o) => o.id) });
}
