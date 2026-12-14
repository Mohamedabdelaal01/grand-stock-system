/**
 * Demo data (only when SEED_DEMO=true, or `pnpm db:seed:demo`). Everything is created through
 * the real domain services, so the movement ledger, audit log and notifications are consistent.
 * Idempotent: skipped when the demo CEO user already exists. All demo passwords: Demo@2026.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { prisma } from "@/lib/db";
import { company } from "@/config/company";
import { hashPassword } from "@/lib/auth/password";
import type { Actor } from "@/domain/core/actor";
import { seedBase } from "./seed";
import { addOpeningBalance, changeCondition } from "@/domain/stock/service";
import { createContractRequest, decideReservation, cancelContract } from "@/domain/contracts/service";
import { addDays, cairoToday } from "@/domain/contracts/dates";
import { requirementStatus } from "@/domain/contracts/requirements";
import { deliverScan } from "@/domain/contracts/delivery";
import { uploadPdf, uploadPhoto } from "@/domain/production/attachments";
import { decideReturn, fillShortageFromStock, recordReturn } from "@/domain/returns/service";
import { advanceProduction, createProductionRequest, receiveProduction, setFactoryInfo } from "@/domain/production/service";
import { createTransfer, dispatchTransfer, receiveTransferScan } from "@/domain/transfers/service";
import { approveCount, createCountSession, scanCount, submitCount } from "@/domain/counts/service";
import { saveFinish, saveModel, createVariant } from "@/domain/catalog/service";
import { seedWhatsappDemo } from "./seed-demo-whatsapp";

export const DEMO_PASSWORD = "Demo@2026";
const rid = () => randomUUID();
let phoneSeq = 0;
const phone = () => `010${String(20000000 + ++phoneSeq)}`;
const customerPhone = (i: number) => `011${String(40000000 + i * 7919).slice(0, 8)}`;

const FINISHES = [
  { code: "WALD", nameAr: "جوز غامق" },
  { code: "OAK", nameAr: "أرو فاتح" },
  { code: "WHT", nameAr: "أبيض لامع" },
  { code: "GRY", nameAr: "رمادي" },
  { code: "BEI", nameAr: "بيج" },
  { code: "BLK", nameAr: "أسود مطفي" },
];

type SetDef = [piece: string, qty: number][];
const MODELS: { code: string; nameAr: string; category: string; finishes: string[]; set: SetDef }[] = [
  { code: "LOTUS", nameAr: "لوتس", category: "غرف نوم", finishes: ["WALD", "WHT", "OAK"], set: [["سرير", 1], ["دولاب", 1], ["تسريحة", 1], ["كومود", 2]] },
  { code: "ROMA", nameAr: "روما", category: "غرف نوم", finishes: ["WALD", "WHT"], set: [["سرير", 1], ["دولاب", 1], ["تسريحة", 1], ["كومود", 2], ["شوفونيرة", 1]] },
  { code: "VENICE", nameAr: "فينيسيا", category: "غرف نوم", finishes: ["OAK", "GRY"], set: [["سرير", 1], ["دولاب", 1], ["كومود", 2]] },
  { code: "FLORENCE", nameAr: "فلورنسا", category: "غرف سفرة", finishes: ["WALD", "OAK"], set: [["ترابيزة سفرة", 1], ["كرسي", 8], ["بوفيه", 1], ["نيش", 1]] },
  { code: "MILANO", nameAr: "ميلانو", category: "غرف سفرة", finishes: ["BLK", "WHT"], set: [["ترابيزة سفرة", 1], ["كرسي", 6], ["بوفيه", 1]] },
  { code: "MODERN", nameAr: "مودرن", category: "انتريهات", finishes: ["GRY", "BEI"], set: [["كنبة 3", 1], ["كنبة 2", 1], ["فوتيه", 2]] },
  { code: "CLASSIC", nameAr: "كلاسيك", category: "انتريهات", finishes: ["BEI", "WALD"], set: [["كنبة 3", 1], ["كنبة 2", 1], ["فوتيه", 2], ["ترابيزة وسط", 1]] },
  { code: "OSLO", nameAr: "أوسلو", category: "ركنات", finishes: ["GRY", "BEI"], set: [["ركنة", 1], ["ترابيزة وسط", 1]] },
  { code: "BERLIN", nameAr: "برلين", category: "ركنات", finishes: ["BLK", "GRY"], set: [["ركنة", 1], ["فوتيه", 1]] },
  { code: "SPACE", nameAr: "سبيس", category: "غرف أطفال وشبابي", finishes: ["WHT", "GRY"], set: [["سرير أطفال", 1], ["دولاب أطفال", 1], ["مكتب", 1]] },
  { code: "STAR", nameAr: "ستار", category: "غرف أطفال وشبابي", finishes: ["WHT", "OAK"], set: [["سرير أطفال", 1], ["دولاب أطفال", 1]] },
  { code: "NOVA", nameAr: "نوفا", category: "مكملات", finishes: ["WALD", "BLK"], set: [["ترابيزة وسط", 1]] },
];

const CUSTOMERS = [
  "أحمد سمير", "منى عبد الله", "محمود فتحي", "سارة إبراهيم", "خالد يوسف", "دينا حسن", "عمرو مصطفى", "هبة علي", "كريم نبيل",
  "ياسمين طارق", "مصطفى رجب", "نهى شريف", "إسلام عادل", "رانيا جمال", "طارق السيد", "مي أشرف", "شريف حمدي", "أمل محمد",
  "حسام الدين", "نرمين سامي", "وليد عصام", "إيمان رضا", "باسم وجدي", "غادة منير", "هاني فاروق",
];

async function samplePdf(title: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("Grand Furniture - production request", { x: 50, y: 780, size: 18, font });
  page.drawText(title, { x: 50, y: 750, size: 12, font });
  page.drawText("Sample drawing for the demo data.", { x: 50, y: 720, size: 12, font });
  return Buffer.from(await doc.save());
}

/** A tiny real PNG so demo rejections and returns have a photo to open. */
const DEMO_PHOTO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function makeUser(nameAr: string, username: string, role: Actor["role"], locationId: string | null): Promise<Actor> {
  const existing = await prisma.user.findUnique({ where: { username } });
  const u =
    existing ??
    (await prisma.user.create({
      data: { nameAr, username, phone: phone(), role, locationId, passwordHash: await hashPassword(DEMO_PASSWORD), mustChangePassword: false },
    }));
  return { id: u.id, role: u.role, locationId: u.locationId, nameAr: u.nameAr };
}

export async function seedDemo() {
  if (await prisma.user.findUnique({ where: { username: "ceo" } })) {
    console.log("seed-demo: already loaded — skipped");
    return;
  }
  await seedBase();
  const loc = Object.fromEntries((await prisma.location.findMany()).map((l) => [l.code, l]));
  const WH = loc[company.warehouses[0]!.code]!;
  const branches = company.branches.map((b) => loc[b.code]!);

  // ---- users: one per role per location ----
  const admin = await makeUser("أدمن تجريبي", "demo.admin", "ADMIN", null);
  await makeUser("مدير الشركة", "ceo", "CEO", null);
  const wm = await makeUser("مدير المخزن", "warehouse", "WAREHOUSE_MANAGER", WH.id);
  const counter = await makeUser("عدّاد الجرد", "counter", "COUNTER", WH.id);
  const fm = await makeUser("مدير المصنع", "factory", "FACTORY_MANAGER", null);
  const bm: Record<string, Actor> = {};
  const sales: Record<string, Actor> = {};
  for (const b of branches) {
    const c = b.code.toLowerCase();
    bm[b.code] = await makeUser(`مدير فرع ${b.nameAr}`, `bm.${c}`, "BRANCH_MANAGER", b.id);
    sales[b.code] = await makeUser(`سيلز ${b.nameAr}`, `sales.${c}`, "SALES", b.id);
  }

  // ---- catalog ----
  const finishId: Record<string, string> = {};
  for (const f of FINISHES) {
    const ex = await prisma.finish.findUnique({ where: { code: f.code } });
    finishId[f.code] = ex?.id ?? (await saveFinish(admin, f))!.id;
  }
  const categories = Object.fromEntries((await prisma.category.findMany()).map((c) => [c.nameAr, c.id]));
  const pieceTypes = Object.fromEntries((await prisma.pieceType.findMany()).map((p) => [p.nameAr, p.id]));
  const variant: Record<string, { id: string; skus: Record<string, string> }> = {};
  for (const m of MODELS) {
    const model = (await prisma.productModel.findUnique({ where: { code: m.code } })) ?? (await saveModel(admin, { code: m.code, nameAr: m.nameAr, categoryId: categories[m.category]! }))!;
    for (const f of m.finishes) {
      const v =
        (await prisma.variant.findUnique({ where: { modelId_finishId: { modelId: model.id, finishId: finishId[f]! } } })) ??
        (await createVariant(admin, { modelId: model.id, finishId: finishId[f]!, pieces: m.set.map(([p, q]) => ({ pieceTypeId: pieceTypes[p]!, qtyPerSet: q })) }));
      const skus = await prisma.pieceSku.findMany({ where: { variantId: v.id }, include: { pieceType: true } });
      variant[`${m.code}-${f}`] = { id: v.id, skus: Object.fromEntries(skus.map((s) => [s.pieceType.nameAr, s.id])) };
    }
  }
  const setOf = (code: string) => MODELS.find((m) => m.code === code.split("-")[0])!.set;

  // ---- stock (~400 units) ----
  // Sets in the main warehouse. Variants left out (or partial) on purpose feed the production scenarios.
  const fullSets: Record<string, number> = {
    "LOTUS-WHT": 6, "LOTUS-OAK": 3, "ROMA-WALD": 4, "VENICE-OAK": 4, "VENICE-GRY": 3, "FLORENCE-WALD": 3, "FLORENCE-OAK": 2,
    "MILANO-BLK": 3, "MODERN-GRY": 5, "MODERN-BEI": 4, "CLASSIC-BEI": 3, "OSLO-GRY": 5, "OSLO-BEI": 3, "BERLIN-BLK": 4,
    "SPACE-WHT": 4, "STAR-WHT": 4, "STAR-OAK": 3, "NOVA-WALD": 8, "NOVA-BLK": 6,
  };

  const whRows: { pieceSkuId: string; qty: number; status?: "IN_STOCK" | "ON_DISPLAY" | "DAMAGED" }[] = [];
  for (const [code, n] of Object.entries(fullSets)) for (const [p, q] of setOf(code)) whRows.push({ pieceSkuId: variant[code]!.skus[p]!, qty: q * n });
  // LOTUS-WALD: beds, wardrobes and dressers but NO nightstands → contracts come out partly short.
  for (const p of ["سرير", "دولاب", "تسريحة"]) whRows.push({ pieceSkuId: variant["LOTUS-WALD"]!.skus[p]!, qty: 3 });
  // Loose extra pieces customers often buy alone.
  for (const [code, p, q] of [["FLORENCE-WALD", "كرسي", 12], ["MILANO-BLK", "كرسي", 12], ["LOTUS-WHT", "كومود", 8], ["VENICE-OAK", "كومود", 6]] as const) {
    whRows.push({ pieceSkuId: variant[code]!.skus[p]!, qty: q });
  }
  // A couple of damaged pieces in the warehouse.
  whRows.push({ pieceSkuId: variant["MODERN-GRY"]!.skus["فوتيه"]!, qty: 2, status: "DAMAGED" });
  whRows.push({ pieceSkuId: variant["MILANO-BLK"]!.skus["كرسي"]!, qty: 3, status: "DAMAGED" });
  const opening = await addOpeningBalance(wm, { requestId: rid(), locationId: WH.id, rows: whRows });
  // Display sets in the branches.
  const display: [string, string][] = [["NSR", "LOTUS-WHT"], ["MAD", "MODERN-BEI"], ["HLW", "FLORENCE-OAK"], ["ALX", "OSLO-GRY"], ["FSL", "SPACE-WHT"], ["AIN", "CLASSIC-BEI"]];
  let units = opening.count;
  for (const [b, code] of display) {
    const r = await addOpeningBalance(wm, {
      requestId: rid(),
      locationId: loc[b]!.id,
      rows: setOf(code).map(([p, q]) => ({ pieceSkuId: variant[code]!.skus[p]!, qty: q, status: "ON_DISPLAY" as const })),
    });
    units += r.count;
  }
  // Loose spare pieces in two branches (count demo + transfers).
  const alxSpare = await addOpeningBalance(wm, {
    requestId: rid(),
    locationId: loc.ALX!.id,
    rows: [
      { pieceSkuId: variant["NOVA-WALD"]!.skus["ترابيزة وسط"]!, qty: 4 },
      { pieceSkuId: variant["STAR-OAK"]!.skus["سرير أطفال"]!, qty: 2 },
    ],
  });
  units += alxSpare.count;
  await prisma.labelQueue.updateMany({ where: { printedAt: null }, data: { printedAt: new Date() } });
  await prisma.stockUnit.updateMany({ data: { labelPrintedAt: new Date() } });
  // Some stock is old (dashboard: stock older than 90 days).
  const old = await prisma.stockUnit.findMany({ where: { pieceSku: { variant: { model: { code: "NOVA" } } }, locationId: WH.id }, select: { id: true }, take: 6 });
  await prisma.stockUnit.updateMany({ where: { id: { in: old.map((o) => o.id) } }, data: { createdAt: new Date(Date.now() - 120 * 86_400_000) } });

  // ---- contracts (25) ----
  let n = 0;
  const contract = async (actor: Actor, codes: string[], opts: { pieces?: [string, string, number][]; promisedInDays?: number } = {}) => {
    const i = n++;
    const lines = [
      ...codes.map((c) => ({ variantId: variant[c]!.id, kind: "SET" as const, qty: 1 })),
      ...(opts.pieces ?? []).map(([c, p, q]) => ({ variantId: variant[c]!.id, kind: "PIECE" as const, pieceSkuId: variant[c]!.skus[p]!, qty: q })),
    ];
    return createContractRequest(actor, {
      requestId: rid(),
      contractNumber: String(24100 + i * 7),
      customerName: CUSTOMERS[i % CUSTOMERS.length]!,
      customerPhone: customerPhone(i),
      promisedDeliveryDate: addDays(cairoToday(), opts.promisedInDays ?? 14 + (i % 4) * 7),
      lines,
    });
  };
  const approve = (branch: string, reservationId: string) => decideReservation(bm[branch]!, { requestId: rid(), reservationId, approve: true });
  const pdf = async (branch: string, title: string) => (await uploadPdf(bm[branch]!, { name: `${title}.pdf`, type: "application/pdf", bytes: await samplePdf(title) })).id;
  const shortLines = async (contractId: string) =>
    (await requirementStatus(prisma, [contractId])).filter((r) => r.qtyShort > 0).map((r) => ({ pieceSkuId: r.pieceSkuId, qty: r.qtyShort, requirementId: r.requirementId }));
  const produceFor = async (branch: string, contractId: string, code: string, notes: string, urgent = false) => {
    const lines = await shortLines(contractId);
    return createProductionRequest(bm[branch]!, {
      requestId: rid(), purpose: "CONTRACT", contractId, variantId: variant[code]!.id, attachmentId: await pdf(branch, `contract-${code}`),
      notes, urgent, lines, neededBy: new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10),
    });
  };
  const deliverAll = async (contractId: string) => {
    const allocs = await prisma.allocation.findMany({ where: { isActive: true, reservation: { contractId, status: "APPROVED" } }, include: { unit: { include: { location: true } } } });
    for (const a of allocs) {
      const actor = a.unit.location.type === "WAREHOUSE" ? wm : bm[a.unit.location.code]!;
      await deliverScan(actor, { requestId: rid(), contractId, scan: a.unit.serial });
    }
  };

  // 4 holds waiting for approval
  for (const [b, c] of [["NSR", "MODERN-GRY"], ["MAD", "OSLO-GRY"], ["HLW", "VENICE-OAK"], ["ALX", "STAR-WHT"]] as const) await contract(sales[b]!, [c]);
  // 4 approved by the branch manager + 2 entered by the manager (auto-approved)
  for (const [b, c] of [["NSR", "LOTUS-WHT"], ["FSL", "BERLIN-BLK"], ["AIN", "MODERN-BEI"], ["ALX", "OSLO-BEI"]] as const) {
    const r = await contract(sales[b]!, [c]);
    await approve(b, r.reservationId!);
  }
  const aged = await contract(bm.MAD!, ["NOVA-WALD"], { pieces: [["NOVA-BLK", "ترابيزة وسط", 1]] });
  await contract(bm.HLW!, ["SPACE-WHT"]);
  // One approved reservation is old (aging demo).
  await prisma.reservation.update({ where: { id: aged.reservationId! }, data: { decidedAt: new Date(Date.now() - 45 * 86_400_000) } });

  // 3 partly short (no nightstands) → manager approves held pieces and orders only the missing ones (NEW)
  for (const b of ["NSR", "FSL", "AIN"]) {
    const r = await contract(sales[b]!, ["LOTUS-WALD"]);
    await approve(b, r.reservationId!);
    await produceFor(b, r.contractId, "LOTUS-WALD", "الكومودينو بنفس لون الطقم بالظبط", b === "NSR");
  }
  const linesOf = (requestId: string) => prisma.productionRequestLine.findMany({ where: { requestId }, include: { pieceSku: { include: { pieceType: true } } } });
  const rejectionPhoto = async () => [(await uploadPhoto(wm, "REJECTION_PHOTO", { name: "rejected.png", bytes: DEMO_PHOTO })).id];
  // 2 fully manufactured, IN_PROGRESS (HLW's went back to the factory: one nightstand came scratched)
  for (const b of ["MAD", "HLW"]) {
    const r = await contract(bm[b]!, ["ROMA-WHT"]);
    const pr = await produceFor(b, r.contractId, "ROMA-WHT", "مقاس السرير 180×200");
    await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
    if (b === "HLW") {
      await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
      const photoIds = await rejectionPhoto();
      await receiveProduction(wm, {
        requestId: rid(), productionRequestId: pr.id, warehouseId: WH.id,
        lines: (await linesOf(pr.id)).map((l) =>
          l.pieceSku.pieceType.nameAr === "كومود"
            ? { lineId: l.id, qty: l.qty - 1, rejectedQty: 1, reason: "BROKEN_OR_SCRATCHED", note: "خدش في وش الدرج", photoIds }
            : { lineId: l.id, qty: l.qty },
        ),
      });
    }
    await setFactoryInfo(fm, { requestId: rid(), productionRequestId: pr.id, expectedReadyDate: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), factoryNote: "الخشب وصل" });
  }
  // 2 READY
  for (const b of ["ALX", "NSR"]) {
    const r = await contract(bm[b]!, ["MILANO-WHT"]);
    const pr = await produceFor(b, r.contractId, "MILANO-WHT", "");
    await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
    await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
  }
  // 2 received from the factory and assigned to the same contract
  // (FSL's had one armchair rejected for a manufacturing defect; the factory remade it and it was received)
  for (const b of ["FSL", "MAD"]) {
    const r = await contract(bm[b]!, ["CLASSIC-WALD"]);
    const pr = await produceFor(b, r.contractId, "CLASSIC-WALD", "");
    await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
    await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    if (b === "FSL") {
      await receiveProduction(wm, {
        requestId: rid(), productionRequestId: pr.id, warehouseId: WH.id,
        lines: (await linesOf(pr.id)).map((l) =>
          l.pieceSku.pieceType.nameAr === "فوتيه"
            ? { lineId: l.id, qty: l.qty - 1, rejectedQty: 1, reason: "MANUFACTURING_DEFECT", note: "الرجل مايلة", photoIds: [] }
            : { lineId: l.id, qty: l.qty },
        ),
      });
      await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    }
    const lines = await linesOf(pr.id);
    await receiveProduction(wm, { requestId: rid(), productionRequestId: pr.id, warehouseId: WH.id, lines: lines.filter((l) => l.qty > l.qtyReceived).map((l) => ({ lineId: l.id, qty: l.qty - l.qtyReceived })) });
  }
  // 3 delivered (+1 partly delivered)
  const delivered: Record<string, string> = {};
  for (const [b, c] of [["NSR", "NOVA-WALD"], ["AIN", "STAR-OAK"], ["HLW", "OSLO-GRY"]] as const) {
    const r = await contract(bm[b]!, [c]);
    await deliverAll(r.contractId);
    delivered[b] = r.contractId;
  }
  // 3 customer returns on them: one waiting for the manager's decision, one replaced from stock
  // and delivered again, one taken back without a replacement.
  const deliveredSerial = async (contractId: string, pieceType: string) =>
    (await prisma.stockUnit.findFirstOrThrow({
      where: { status: "DELIVERED", pieceSku: { pieceType: { nameAr: pieceType } }, allocations: { some: { reservation: { contractId } } } },
      orderBy: { serial: "asc" },
    })).serial;
  await recordReturn(wm, {
    requestId: rid(), contractId: delivered.HLW!,
    items: [{ scan: await deliveredSerial(delivered.HLW!, "ترابيزة وسط"), condition: "DAMAGED", reason: "TRANSPORT_OR_INSTALL_DAMAGE", note: "الإزاز اتشرخ في التركيب", photoIds: [(await uploadPhoto(wm, "RETURN_PHOTO", { name: "return.png", bytes: DEMO_PHOTO })).id] }],
  });
  {
    const ret = await recordReturn(bm.NSR!, {
      requestId: rid(), contractId: delivered.NSR!,
      items: [{ scan: await deliveredSerial(delivered.NSR!, "ترابيزة وسط"), condition: "DAMAGED", reason: "MANUFACTURING_DEFECT", note: "الرجل بتتهز من أول يوم", photoIds: [] }],
    });
    await decideReturn(bm.NSR!, { requestId: rid(), returnId: ret.returnId, decision: "REPLACEMENT", note: "العميل عايز نفس الترابيزة سليمة" });
    for (const s of await shortLines(delivered.NSR!)) await fillShortageFromStock(bm.NSR!, { requestId: rid(), contractId: delivered.NSR!, requirementId: s.requirementId });
    await deliverAll(delivered.NSR!);
  }
  {
    const ret = await recordReturn(wm, {
      requestId: rid(), contractId: delivered.AIN!,
      items: [{ scan: await deliveredSerial(delivered.AIN!, "دولاب أطفال"), condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND", note: null, photoIds: [] }],
    });
    await decideReturn(bm.AIN!, { requestId: rid(), returnId: ret.returnId, decision: "NO_REPLACEMENT", note: "العميل لقى دولاب عنده ومش محتاجه" });
  }
  {
    const r = await contract(bm.ALX!, ["VENICE-GRY"]);
    const allocs = await prisma.allocation.findMany({ where: { isActive: true, reservation: { contractId: r.contractId } }, include: { unit: true }, take: 2 });
    for (const a of allocs) await deliverScan(wm, { requestId: rid(), contractId: r.contractId, scan: a.unit.serial });
  }
  // 2 cancelled (one with a request in production → converted to STOCK)
  {
    const r = await contract(sales.FSL!, ["MODERN-GRY"]);
    await cancelContract(bm.FSL!, { requestId: rid(), contractId: r.contractId, reason: "العميل غيّر رأيه" });
    const r2 = await contract(bm.AIN!, ["VENICE-OAK", "ROMA-WHT"]);
    const pr = await produceFor("AIN", r2.contractId, "ROMA-WHT", "");
    await advanceProduction(fm, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
    await cancelContract(bm.AIN!, { requestId: rid(), contractId: r2.contractId, reason: "العميل اختار موديل تاني" });
  }

  // ---- DISPLAY (3) and STOCK (2) production requests ----
  const prodSimple = async (branch: string, purpose: "DISPLAY" | "STOCK", code: string, qtySets: number) =>
    createProductionRequest(bm[branch]!, {
      requestId: rid(), purpose, variantId: variant[code]!.id, destinationLocationId: purpose === "DISPLAY" ? loc[branch]!.id : WH.id,
      notes: purpose === "DISPLAY" ? "للعرض في الفرع" : "مخزون للمواسم",
      lines: setOf(code).map(([p, q]) => ({ pieceSkuId: variant[code]!.skus[p]!, qty: q * qtySets })),
    });
  await prodSimple("MAD", "DISPLAY", "ROMA-WALD", 1);
  const d2 = await prodSimple("ALX", "DISPLAY", "BERLIN-GRY", 1);
  await advanceProduction(fm, { requestId: rid(), productionRequestId: d2.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
  const d3 = await prodSimple("NSR", "DISPLAY", "SPACE-GRY", 1);
  await advanceProduction(fm, { requestId: rid(), productionRequestId: d3.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
  await advanceProduction(fm, { requestId: rid(), productionRequestId: d3.id, to: "READY" });
  const d3lines = await prisma.productionRequestLine.findMany({ where: { requestId: d3.id } });
  await receiveProduction(wm, { requestId: rid(), productionRequestId: d3.id, warehouseId: WH.id, lines: d3lines.map((l) => ({ lineId: l.id, qty: l.qty })) });
  await prodSimple("FSL", "STOCK", "MILANO-BLK", 2);
  const s2 = await prodSimple("HLW", "STOCK", "FLORENCE-WALD", 1);
  await advanceProduction(fm, { requestId: rid(), productionRequestId: s2.id, to: "IN_PROGRESS", expectedReadyDate: addDays(cairoToday(), 10) });
  await advanceProduction(fm, { requestId: rid(), productionRequestId: s2.id, to: "READY" });

  // ---- transfers (3 besides the DISPLAY one created by the receipt) ----
  const freeIn = async (locationId: string, model: string, take: number) =>
    (await prisma.stockUnit.findMany({ where: { locationId, status: "IN_STOCK", commitment: "FREE", pieceSku: { variant: { model: { code: model } } } }, take, orderBy: { serial: "asc" } })).map((u) => u.serial);
  await createTransfer(wm, { requestId: rid(), fromLocationId: WH.id, toLocationId: loc.HLW!.id, reason: "REBALANCE", note: "نقل ركنات للفرع", scans: await freeIn(WH.id, "BERLIN", 2) });
  const t2 = await createTransfer(wm, { requestId: rid(), fromLocationId: WH.id, toLocationId: loc.FSL!.id, reason: "DISPLAY", scans: await freeIn(WH.id, "STAR", 2) });
  await dispatchTransfer(wm, { requestId: rid(), transferId: t2.id });
  const t3serials = await freeIn(loc.ALX!.id, "STAR", 2);
  const t3 = await createTransfer(wm, { requestId: rid(), fromLocationId: loc.ALX!.id, toLocationId: WH.id, reason: "RETURN", scans: t3serials });
  await dispatchTransfer(wm, { requestId: rid(), transferId: t3.id });
  for (const s of t3serials) await receiveTransferScan(wm, { requestId: rid(), transferId: t3.id, scan: s });

  // ---- an approved count with variances (ALX, "مكملات") ----
  const cat = categories["مكملات"]!;
  const count = await createCountSession(wm, { requestId: rid(), locationId: loc.ALX!.id, categoryId: cat, assignedTo: counter.id, isBlind: true });
  const expected = await prisma.stockUnit.findMany({ where: { locationId: loc.ALX!.id, status: { in: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"] }, pieceSku: { variant: { model: { categoryId: cat } } } }, orderBy: { serial: "asc" } });
  for (const u of expected.slice(1)) await scanCount(counter, { requestId: rid(), sessionId: count.id, scan: u.serial });
  await scanCount(counter, { requestId: rid(), sessionId: count.id, scan: "U-999999" });
  await submitCount(counter, { requestId: rid(), sessionId: count.id });
  await approveCount(wm, { requestId: rid(), sessionId: count.id });

  // A damaged display piece in a branch (condition change) for the dashboards.
  const disp = await prisma.stockUnit.findFirst({ where: { locationId: WH.id, status: "IN_STOCK", commitment: "FREE", pieceSku: { variant: { model: { code: "OSLO" } } } } });
  if (disp) await changeCondition(wm, { requestId: rid(), unitId: disp.id, action: "MARK_DAMAGED", note: "خدش في الجنب" });

  await seedWhatsappDemo();

  const total = await prisma.stockUnit.count();
  console.log(`seed-demo: ${await prisma.user.count()} users, ${Object.keys(variant).length} products, ${total} units (${units} opening), ${n} contracts. Password: ${DEMO_PASSWORD}`);
}

if (process.argv[1]?.endsWith("seed-demo.ts")) {
  seedDemo()
    .then(() => prisma.$disconnect())
    .catch(async (e) => {
      console.error(e);
      await prisma.$disconnect();
      process.exit(1);
    });
}
