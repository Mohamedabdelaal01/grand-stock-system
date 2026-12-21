import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError, isDomainError } from "@/domain/core/errors";
import { assertCan } from "@/lib/permissions";
import { timeMachineAllowed } from "@/domain/core/clock";
import { createContractRequest, decideReservation, previewContract } from "@/domain/contracts/service";
import { decideFarContract } from "@/domain/contracts/far";
import { sendContractShortages } from "@/domain/contracts/shortages";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";
import { divisionSchedule } from "@/domain/factory/capacity";
import { contractStates } from "@/domain/contracts/readiness";
import { addDays, cairoToday, isoOf } from "@/domain/contracts/dates";

/**
 * Owner 2026-12-21 ("املي الديمو طلبات عشوائية كتير … لدرجة انه يملي الشهر"): on the DEMO only,
 * register many random contracts through the normal services (each branch's salesperson writes
 * it, its branch manager approves), with dates spread over the coming weeks, so the factory queue,
 * start days and warnings can be watched under load. Numbers start with «TST-».
 */
export const demoLoadSchema = z.object({
  requestId: z.string().uuid(),
  count: z.coerce.number().int().min(1, { message: "عدد العقود من 1 لـ 150" }).max(150, { message: "عدد العقود من 1 لـ 150" }),
  /** Promised dates fall between the earliest day and this many days later. */
  spreadDays: z.coerce.number().int().min(0).max(60).default(30),
});

const NAMES = ["أحمد", "منى", "محمود", "سارة", "كريم", "هبة", "عمرو", "ياسمين", "طارق", "نهى", "خالد", "دينا", "مصطفى", "ريم", "حسام", "إيمان"];
const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const chance = (p: number) => Math.random() < p;
const int = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

type U = { id: string; role: Actor["role"]; locationId: string | null; nameAr: string; factoryDivisionId: string | null; permGrants: string[]; permDenies: string[] };
const asActor = (u: U): Actor => ({ id: u.id, role: u.role, locationId: u.locationId, nameAr: u.nameAr, factoryDivisionId: u.factoryDivisionId, grants: u.permGrants, denies: u.permDenies });

export interface DemoLoadResult {
  created: number;
  far: number;
  withMade: number;
  withDisplay: number;
  failed: number;
  errors: string[];
  /** Wood queue after the run: last planned day, full days in the next 30, late items. */
  wood: { lastDay: string | null; fullDays: number; late: number } | null;
  /** Open contracts expected after the customer's day. */
  lateContracts: number;
}

export async function loadDemoContracts(actor: Actor, raw: z.input<typeof demoLoadSchema>): Promise<DemoLoadResult> {
  assertCan(actor, "admin.settings", "للأدمن بس");
  if (!timeMachineAllowed()) throw new ForbiddenError("ده في الديمو بس");
  const input = demoLoadSchema.parse(raw);

  const [users, variants, categories, showrooms] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, role: { in: ["SALES", "BRANCH_MANAGER"] }, locationId: { not: null } } }),
    prisma.variant.findMany({
      where: { isActive: true, model: { isActive: true, category: { isActive: true } } },
      include: { finish: true, pieces: { where: { isActive: true } } },
    }),
    prisma.category.findMany({ where: { isActive: true } }),
    prisma.location.findMany({ where: { type: "BRANCH", isActive: true } }),
  ]);
  const standard = variants.filter((v) => !isCustomFinishCode(v.finish.code) && v.pieces.length);
  const branches = showrooms
    .map((b) => ({ b, sales: users.filter((u) => u.locationId === b.id && u.role === "SALES"), bm: users.find((u) => u.locationId === b.id && u.role === "BRANCH_MANAGER") }))
    .filter((x) => x.sales.length && x.bm);
  if (!branches.length || !standard.length) throw new ForbiddenError("مفيش بياعين أو موديلات في الديمو");

  const out: DemoLoadResult = { created: 0, far: 0, withMade: 0, withDisplay: 0, failed: 0, errors: [], wood: null, lateContracts: 0 };
  const today = cairoToday();
  const day = today.replaceAll("-", "").slice(2);
  for (let i = 0; i < input.count; i++) {
    const br = pick(branches);
    const sales = asActor(pick(br.sales));
    const bm = asActor(br.bm!);
    const lines = Array.from({ length: int(1, 3) }, () => {
      const v = pick(standard);
      return chance(0.75) ? { variantId: v.id, kind: "SET" as const, qty: 1 } : { variantId: v.id, kind: "PIECE" as const, pieceSkuId: pick(v.pieces).id, qty: int(1, 2) };
    });
    const outside: z.input<typeof import("@/domain/contracts/outside").outsideItemSchema>[] = [];
    if (chance(0.25)) {
      outside.push(chance(0.7)
        ? { kind: "MADE", categoryId: pick(categories).id, qty: 1, note: "تجربة — لون خاص" }
        : { kind: "MADE", categoryId: pick(categories).id, isPiece: true, qty: 2, pieces: [{ name: "قطعة تجربة", qty: int(1, 3) }], note: "تجربة — قطع خاصة" });
    }
    if (chance(0.1)) outside.push({ kind: "DISPLAY", categoryId: pick(categories).id, qty: 1, note: "تجربة — طقم معروض", displayLocationId: pick(showrooms).id, remake: true });
    try {
      const pv = await previewContract(prisma, sales, { lines, outside });
      const promised = addDays(pv.earliest.day, int(0, input.spreadDays));
      const r = await createContractRequest(sales, {
        requestId: randomUUID(),
        contractNumber: `TST-${day}-${String(i + 1).padStart(3, "0")}-${int(100, 999)}`,
        customerName: `${pick(NAMES)} (تجربة)`,
        customerPhone: `010${int(10_000_000, 99_999_999)}`,
        notes: "عقد تجربة من آلة الزمن",
        promisedDeliveryDate: promised,
        lines,
        outside,
      });
      out.created++;
      if (outside.some((o) => o.kind === "MADE")) out.withMade++;
      if (outside.some((o) => o.kind === "DISPLAY")) out.withDisplay++;
      if (r.far) {
        out.far++;
        await decideFarContract(bm, { requestId: randomUUID(), contractId: r.contractId, approve: true });
      } else {
        for (const res of await prisma.reservation.findMany({ where: { contractId: r.contractId, status: "PENDING", source: { not: "DISPLAY_BORROW" } } })) {
          await decideReservation(bm, { requestId: randomUUID(), reservationId: res.id, approve: true });
        }
        if (r.short > 0) await sendContractShortages(bm, { requestId: randomUUID(), contractId: r.contractId }).catch(() => undefined);
      }
    } catch (e) {
      out.failed++;
      const msg = isDomainError(e) ? e.message : (e as Error).message;
      if (out.errors.length < 5 && !out.errors.includes(msg)) out.errors.push(msg);
    }
  }

  const wood = await prisma.factoryDivision.findUnique({ where: { code: "WOOD" } });
  const s = wood ? await divisionSchedule(prisma, wood.id) : null;
  if (s) {
    const until = addDays(today, 30);
    out.wood = {
      lastDay: s.queue.reduce<string | null>((m, q) => (!m || q.endDay > m ? q.endDay : m), null),
      fullDays: s.days.filter((d) => d.day <= until && d.sets >= s.capacity - 1e-6).length,
      late: s.queue.filter((q) => q.neededBy && q.endDay > isoOf(q.neededBy)).length,
    };
  }
  const open = await prisma.contract.findMany({ where: { status: "OPEN" }, select: { id: true } });
  const states = await contractStates(prisma, open.map((c) => c.id));
  out.lateContracts = [...states.values()].filter((x) => x.late).length;
  return out;
}
