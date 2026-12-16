import ExcelJS from "exceljs";
import { prisma, withTx, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { ForbiddenError } from "@/domain/core/errors";
import { assertCan, canSeeCustomerPhone, roleFor, scopeContracts, scopeProduction, type PermSubject } from "@/lib/permissions";
import { STATUS_AR, COMMITMENT_AR } from "@/domain/stock/state";
import { movementLabel } from "@/domain/queries/units";
import { REJECTION_REASON_AR } from "@/domain/production/labels";
import { RETURN_CONDITION_AR, RETURN_DECISION_AR, RETURN_REASON_AR, RETURN_STATUS_AR } from "@/domain/returns/labels";

type Cell = string | number | boolean | Date | null;
interface SheetSpec {
  name: string;
  columns: { header: string; key: string; width?: number }[];
  rows: AsyncIterable<Record<string, Cell>> | Iterable<Record<string, Cell>>;
}

const BATCH = 2000;

/** Page through a table by primary key so huge tables never sit in memory at once. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function* paged<T extends { id: unknown }>(fetch: (cursor: any) => Promise<T[]>): AsyncGenerator<T> {
  let cursor: unknown;
  for (;;) {
    const rows = await fetch(cursor);
    for (const r of rows) yield r;
    if (rows.length < BATCH) return;
    cursor = rows[rows.length - 1]!.id;
  }
}

function styleHeader(ws: ExcelJS.Worksheet) {
  ws.views = [{ rightToLeft: true, state: "frozen", ySplit: 1 }];
  const h = ws.getRow(1);
  h.font = { bold: true };
  h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1ECE4" } };
}

/** Build an .xlsx workbook into a Buffer. Each sheet is right-to-left with a frozen header. */
export async function buildWorkbook(sheets: SheetSpec[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Grand Stock";
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    ws.columns = s.columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18 }));
    styleHeader(ws);
    for await (const r of s.rows as AsyncIterable<Record<string, Cell>>) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- D9: full workbook (CEO / ADMIN) ----------

export async function fullExport(actor: Actor): Promise<Buffer> {
  assertCan(actor, "backup.export", "التنزيل الكامل لمدير الشركة والأدمن بس");
  const [locations, users] = await Promise.all([prisma.location.findMany(), prisma.user.findMany({ select: { id: true, nameAr: true } })]);
  const loc = (id: string | null | undefined) => (id ? locations.find((l) => l.id === id)?.nameAr ?? id : null);
  const usr = (id: string | null | undefined) => (id ? users.find((u) => u.id === id)?.nameAr ?? id : null);

  const sheets: SheetSpec[] = [
    {
      name: "العقود",
      columns: [
        { header: "رقم العقد", key: "n" }, { header: "الفرع", key: "b" }, { header: "السيلز", key: "s" }, { header: "العميل", key: "c", width: 24 },
        { header: "الموبايل", key: "p" }, { header: "الحالة", key: "st" }, { header: "سبب الإلغاء", key: "cr", width: 24 }, { header: "ملاحظات", key: "no", width: 30 },
        { header: "اتعمل", key: "at" }, { header: "اتسلّم", key: "d" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const c of paged((cur) => prisma.contract.findMany({ take: BATCH, orderBy: { id: "asc" }, ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}) })))
          yield { n: c.contractNumber, b: loc(c.branchId), s: usr(c.salesUserId), c: c.customerName, p: c.customerPhone, st: c.status, cr: c.cancelReason, no: c.notes, at: c.createdAt, d: c.deliveredAt, id: c.id };
      })(),
    },
    {
      name: "المطلوب في العقود",
      columns: [
        { header: "contract_id", key: "c", width: 38 }, { header: "الكود", key: "sku", width: 24 }, { header: "القطعة", key: "pn" },
        { header: "المطلوب", key: "q" }, { header: "اتسلّم", key: "d" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const r of paged((cur) =>
          prisma.contractRequirement.findMany({ take: BATCH, orderBy: { id: "asc" }, include: { pieceSku: { include: { pieceType: true } } }, ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}) }),
        ))
          yield { c: r.contractId, sku: r.pieceSku.sku, pn: r.pieceSku.pieceType.nameAr, q: r.qtyRequired, d: r.qtyDelivered, id: r.id };
      })(),
    },
    {
      name: "الحجوزات",
      columns: [
        { header: "الكود", key: "code" }, { header: "contract_id", key: "c", width: 38 }, { header: "الفرع", key: "b" }, { header: "المصدر", key: "src" },
        { header: "الحالة", key: "st" }, { header: "طلبها", key: "rb" }, { header: "قرّر", key: "db" }, { header: "وقت القرار", key: "da" },
        { header: "نهاية المسك", key: "exp" }, { header: "السبب", key: "r", width: 24 }, { header: "اتعمل", key: "at" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const r of paged((cur) => prisma.reservation.findMany({ take: BATCH, orderBy: { id: "asc" }, ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}) })))
          yield { code: r.code, c: r.contractId, b: loc(r.branchId), src: r.source, st: r.status, rb: usr(r.requestedBy), db: usr(r.decidedBy), da: r.decidedAt, exp: r.holdExpiresAt, r: r.reason, at: r.createdAt, id: r.id };
      })(),
    },
    {
      name: "التسكين",
      columns: [
        { header: "reservation_id", key: "r", width: 38 }, { header: "requirement_id", key: "q", width: 38 }, { header: "unit_id", key: "u", width: 38 },
        { header: "شغّال", key: "a" }, { header: "اتعمل", key: "at" }, { header: "اتفك", key: "rel" }, { header: "سبب الفك", key: "why", width: 24 }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const a of paged((cur) => prisma.allocation.findMany({ take: BATCH, orderBy: { id: "asc" }, ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}) })))
          yield { r: a.reservationId, q: a.requirementId, u: a.unitId, a: a.isActive, at: a.createdAt, rel: a.releasedAt, why: a.releaseReason, id: a.id };
      })(),
    },
    {
      name: "القطع",
      columns: [
        { header: "السيريال", key: "s" }, { header: "الكود", key: "sku", width: 24 }, { header: "القطعة", key: "pn" }, { header: "الموديل", key: "m" },
        { header: "التشطيب", key: "f" }, { header: "المكان", key: "l" }, { header: "الحالة", key: "st" }, { header: "الالتزام", key: "cm" },
        { header: "طلب التصنيع", key: "pr", width: 38 }, { header: "اتعملت", key: "at" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const u of paged((cur) =>
          prisma.stockUnit.findMany({
            take: BATCH,
            orderBy: { id: "asc" },
            include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
            ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}),
          }),
        ))
          yield {
            s: u.serial, sku: u.pieceSku.sku, pn: u.pieceSku.pieceType.nameAr, m: u.pieceSku.variant.model.nameAr, f: u.pieceSku.variant.finish.nameAr,
            l: loc(u.locationId), st: STATUS_AR[u.status], cm: COMMITMENT_AR[u.commitment], pr: u.productionRequestId, at: u.createdAt, id: u.id,
          };
      })(),
    },
    {
      name: "الحركات",
      columns: [
        { header: "#", key: "id" }, { header: "unit_id", key: "u", width: 38 }, { header: "الحركة", key: "t", width: 22 }, { header: "من", key: "fl" }, { header: "إلى", key: "tl" },
        { header: "من حالة", key: "fs" }, { header: "إلى حالة", key: "ts" }, { header: "مرجع", key: "rt" }, { header: "رقم المرجع", key: "ri", width: 38 },
        { header: "المستخدم", key: "us" }, { header: "ملاحظة", key: "n", width: 24 }, { header: "الوقت", key: "at" },
      ],
      rows: (async function* () {
        for await (const m of paged((cur) => prisma.stockMovement.findMany({ take: BATCH, orderBy: { id: "asc" }, ...(cur ? { cursor: { id: cur as bigint }, skip: 1 } : {}) })))
          yield {
            id: Number(m.id), u: m.unitId, t: movementLabel(m.type), fl: loc(m.fromLocationId), tl: loc(m.toLocationId), fs: m.fromStatus, ts: m.toStatus,
            rt: m.refType, ri: m.refId, us: usr(m.userId), n: m.note, at: m.createdAt,
          };
      })(),
    },
    {
      name: "طلبات التصنيع",
      columns: [
        { header: "الكود", key: "code" }, { header: "قسم المصنع", key: "dv" }, { header: "الفرع", key: "b" }, { header: "طلبها", key: "rb" }, { header: "الغرض", key: "p" }, { header: "contract_id", key: "c", width: 38 },
        { header: "المنتج", key: "v", width: 24 }, { header: "الحالة", key: "st" }, { header: "عاجل", key: "u" }, { header: "مطلوب قبل", key: "nb" },
        { header: "متوقع يجهز", key: "er" }, { header: "ملاحظات", key: "no", width: 30 }, { header: "سبب الإلغاء", key: "cr", width: 24 },
        { header: "اتعمل", key: "at" }, { header: "جهز", key: "ra" }, { header: "اتستلم", key: "rc" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const r of paged((cur) => prisma.productionRequest.findMany({ take: BATCH, orderBy: { id: "asc" }, include: { variant: true, division: true }, ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}) })))
          yield {
            code: r.code, dv: r.division.code, b: loc(r.branchId), rb: usr(r.requestedBy), p: r.purpose, c: r.contractId, v: r.variant.sku, st: r.status, u: r.priority === "URGENT",
            nb: r.neededBy, er: r.expectedReadyDate, no: r.notes, cr: r.cancelReason, at: r.createdAt, ra: r.readyAt, rc: r.receivedAt, id: r.id,
          };
      })(),
    },
    {
      name: "المرفوض في الاستلام",
      columns: [
        { header: "طلب التصنيع", key: "code" }, { header: "القطعة", key: "pc", width: 22 }, { header: "الكمية", key: "q" }, { header: "السبب", key: "r", width: 22 },
        { header: "ملاحظة", key: "no", width: 30 }, { header: "سجّلها", key: "by" }, { header: "اتسجل", key: "at" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const r of paged((cur) =>
          prisma.productionRejection.findMany({
            take: BATCH,
            orderBy: { id: "asc" },
            include: { requestLine: { include: { request: true, pieceSku: true } } },
            ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}),
          }),
        ))
          yield {
            code: r.requestLine.request.code, pc: r.requestLine.pieceSku.sku, q: r.qty, r: REJECTION_REASON_AR[r.reason], no: r.note,
            by: usr(r.createdBy), at: r.createdAt, id: r.id,
          };
      })(),
    },
    {
      name: "المرتجعات",
      columns: [
        { header: "الكود", key: "code" }, { header: "contract_id", key: "c", width: 38 }, { header: "الفرع", key: "b" }, { header: "اتستلم في", key: "l" },
        { header: "السيريال", key: "u" }, { header: "الحالة", key: "cd" }, { header: "السبب", key: "r", width: 22 }, { header: "ملاحظة", key: "no", width: 24 },
        { header: "القرار", key: "d", width: 18 }, { header: "سبب القرار", key: "dn", width: 24 }, { header: "سجّلها", key: "by" }, { header: "اتسجل", key: "at" },
        { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const i of paged((cur) =>
          prisma.customerReturnItem.findMany({
            take: BATCH,
            orderBy: { id: "asc" },
            include: { customerReturn: true, unit: { select: { serial: true } } },
            ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}),
          }),
        ))
          yield {
            code: i.customerReturn.code, c: i.customerReturn.contractId, b: loc(i.customerReturn.branchId), l: loc(i.customerReturn.receivedLocationId),
            u: i.unit.serial, cd: RETURN_CONDITION_AR[i.condition], r: RETURN_REASON_AR[i.reason], no: i.note,
            d: i.customerReturn.decision ? RETURN_DECISION_AR[i.customerReturn.decision] : RETURN_STATUS_AR[i.customerReturn.status],
            dn: i.customerReturn.decisionNote, by: usr(i.customerReturn.recordedBy), at: i.createdAt, id: i.id,
          };
      })(),
    },
    {
      name: "التحويلات",
      columns: [
        { header: "الكود", key: "code" }, { header: "من", key: "f" }, { header: "إلى", key: "t" }, { header: "السبب", key: "r" }, { header: "الحالة", key: "st" },
        { header: "عدد القطع", key: "n" }, { header: "اتبعت", key: "da" }, { header: "اتستلم", key: "ra" }, { header: "ملاحظة", key: "no", width: 24 }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const t of paged((cur) =>
          prisma.transfer.findMany({ take: BATCH, orderBy: { id: "asc" }, include: { _count: { select: { items: { where: { removed: false } } } } }, ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}) }),
        ))
          yield { code: t.code, f: loc(t.fromLocationId), t: loc(t.toLocationId), r: t.reason, st: t.status, n: t._count.items, da: t.dispatchedAt, ra: t.receivedAt, no: t.note, id: t.id };
      })(),
    },
    {
      name: "الجرد",
      columns: [
        { header: "الكود", key: "code" }, { header: "المكان", key: "l" }, { header: "النطاق", key: "sc" }, { header: "الحالة", key: "st" }, { header: "المسحات", key: "e" },
        { header: "الفروق", key: "v" }, { header: "اتعدّل", key: "a" }, { header: "اعتمدها", key: "ab" }, { header: "اتعتمدت", key: "aa" }, { header: "id", key: "id", width: 38 },
      ],
      rows: (async function* () {
        for await (const s of paged((cur) =>
          prisma.countSession.findMany({
            take: BATCH,
            orderBy: { id: "asc" },
            include: { _count: { select: { entries: { where: { voided: false } } } }, variances: { select: { resolution: true } } },
            ...(cur ? { cursor: { id: cur as string }, skip: 1 } : {}),
          }),
        ))
          yield {
            code: s.code, l: loc(s.locationId), sc: s.scope, st: s.status, e: s._count.entries, v: s.variances.length,
            a: s.variances.filter((v) => v.resolution === "ADJUST").length, ab: usr(s.approvedBy), aa: s.approvedAt, id: s.id,
          };
      })(),
    },
  ];
  const buf = await buildWorkbook(sheets);
  await withTx((tx) => audit(tx, actor, "export.full", "export", null, null, { bytes: buf.length }));
  return buf;
}

// ---------- Scoped reports ----------

export const REPORTS = {
  stock: "المخزون (كل قطعة ومكانها وحالتها)",
  contracts: "العقود وتقدّم كل عقد",
  production: "طلبات التصنيع",
  transfers: "التحويلات",
  counts: "جلسات الجرد",
} as const;
export type ReportKind = keyof typeof REPORTS;

/** Which reports each role may download (Section 6: own branch / own warehouse / factory / everything). */
export function reportsFor(actor: PermSubject): ReportKind[] {
  switch (roleFor(actor, "reports.view")) {
    case "BRANCH_MANAGER":
      return ["stock", "contracts", "production"];
    case "WAREHOUSE_MANAGER":
      return ["stock", "production", "transfers", "counts"];
    case "FACTORY_MANAGER":
      return ["production"];
    case "CEO":
    case "ADMIN":
      return ["stock", "contracts", "production", "transfers", "counts"];
    default:
      return [];
  }
}

export async function buildReport(actor: Actor, kind: ReportKind): Promise<Buffer> {
  assertCan(actor, "reports.view");
  if (!reportsFor(actor).includes(kind)) throw new ForbiddenError("التقرير ده مش من صلاحيتك");
  const locations = await prisma.location.findMany();
  const loc = (id: string | null) => locations.find((l) => l.id === id)?.nameAr ?? "";
  let sheet: SheetSpec;
  if (kind === "stock") {
    const where: Prisma.StockUnitWhereInput = { status: { notIn: ["DELIVERED", "VOID"] } };
    const as = roleFor(actor, "reports.view");
    if (as === "BRANCH_MANAGER") where.locationId = actor.locationId ?? "-";
    if (as === "WAREHOUSE_MANAGER") where.location = { type: { in: ["WAREHOUSE", "TRANSIT"] } };
    const units = await prisma.stockUnit.findMany({
      where,
      include: { pieceSku: { include: { pieceType: true, variant: { include: { model: { include: { category: true } }, finish: true } } } } },
      orderBy: { serial: "asc" },
    });
    sheet = {
      name: "المخزون",
      columns: [
        { header: "السيريال", key: "s" }, { header: "الفئة", key: "c" }, { header: "الموديل", key: "m" }, { header: "التشطيب", key: "f" }, { header: "القطعة", key: "p" },
        { header: "الكود", key: "sku", width: 24 }, { header: "المكان", key: "l" }, { header: "الحالة", key: "st" }, { header: "الالتزام", key: "cm" }, { header: "من تاريخ", key: "at" },
      ],
      rows: units.map((u) => ({
        s: u.serial, c: u.pieceSku.variant.model.category.nameAr, m: u.pieceSku.variant.model.nameAr, f: u.pieceSku.variant.finish.nameAr, p: u.pieceSku.pieceType.nameAr,
        sku: u.pieceSku.sku, l: loc(u.locationId), st: STATUS_AR[u.status], cm: COMMITMENT_AR[u.commitment], at: u.createdAt,
      })),
    };
  } else if (kind === "contracts") {
    const contracts = await prisma.contract.findMany({
      where: scopeContracts(actor),
      include: { requirements: true },
      orderBy: { createdAt: "desc" },
    });
    const users = await prisma.user.findMany({ select: { id: true, nameAr: true } });
    const phone = canSeeCustomerPhone(actor);
    sheet = {
      name: "العقود",
      columns: [
        { header: "رقم العقد", key: "n" }, { header: "الفرع", key: "b" }, { header: "السيلز", key: "s" }, { header: "العميل", key: "c", width: 24 },
        ...(phone ? [{ header: "الموبايل", key: "p" }] : []),
        { header: "الحالة", key: "st" }, { header: "القطع المطلوبة", key: "q" }, { header: "اتسلّم", key: "d" }, { header: "اتعمل", key: "at" },
      ],
      rows: contracts.map((c) => ({
        n: c.contractNumber, b: loc(c.branchId), s: users.find((u) => u.id === c.salesUserId)?.nameAr ?? "", c: c.customerName,
        ...(phone ? { p: c.customerPhone } : {}),
        st: c.status, q: c.requirements.reduce((a, r) => a + r.qtyRequired, 0), d: c.requirements.reduce((a, r) => a + r.qtyDelivered, 0), at: c.createdAt,
      })),
    };
  } else if (kind === "production") {
    const rows = await prisma.productionRequest.findMany({
      where: scopeProduction(actor),
      include: { division: true, variant: { include: { model: true, finish: true } }, lines: true, contract: { select: { contractNumber: true } } },
      orderBy: { createdAt: "desc" },
    });
    sheet = {
      name: "طلبات التصنيع",
      columns: [
        { header: "الكود", key: "code" }, { header: "قسم المصنع", key: "dv" }, { header: "الفرع", key: "b" }, { header: "الغرض", key: "p" }, { header: "رقم العقد", key: "cn" }, { header: "الموديل", key: "m" },
        { header: "التشطيب", key: "f" }, { header: "عدد القطع", key: "q" }, { header: "اتستلم", key: "r" }, { header: "الحالة", key: "st" }, { header: "عاجل", key: "u" },
        { header: "مطلوب قبل", key: "nb" }, { header: "متوقع يجهز", key: "er" }, { header: "اتعمل", key: "at" }, { header: "جهز", key: "ra" },
      ],
      rows: rows.map((r) => ({
        code: r.code, dv: r.division.nameAr, b: loc(r.branchId), p: r.purpose, cn: r.contract?.contractNumber ?? null, m: r.variant.model.nameAr, f: r.variant.finish.nameAr,
        q: r.lines.reduce((a, l) => a + l.qty, 0), r: r.lines.reduce((a, l) => a + l.qtyReceived, 0), st: r.status, u: r.priority === "URGENT",
        nb: r.neededBy, er: r.expectedReadyDate, at: r.createdAt, ra: r.readyAt,
      })),
    };
  } else if (kind === "transfers") {
    const rows = await prisma.transfer.findMany({ include: { items: { where: { removed: false } } }, orderBy: { createdAt: "desc" } });
    sheet = {
      name: "التحويلات",
      columns: [
        { header: "الكود", key: "code" }, { header: "من", key: "f" }, { header: "إلى", key: "t" }, { header: "السبب", key: "r" }, { header: "الحالة", key: "st" },
        { header: "عدد القطع", key: "n" }, { header: "اتستلم", key: "rc" }, { header: "ما وصلش", key: "ms" }, { header: "اتعمل", key: "at" },
      ],
      rows: rows.map((t) => ({
        code: t.code, f: loc(t.fromLocationId), t: loc(t.toLocationId), r: t.reason, st: t.status, n: t.items.length,
        rc: t.items.filter((i) => i.received).length, ms: t.items.filter((i) => i.missing).length, at: t.createdAt,
      })),
    };
  } else {
    const rows = await prisma.countSession.findMany({
      include: { _count: { select: { entries: { where: { voided: false } } } }, variances: true },
      orderBy: { createdAt: "desc" },
    });
    sheet = {
      name: "الجرد",
      columns: [
        { header: "الكود", key: "code" }, { header: "المكان", key: "l" }, { header: "الحالة", key: "st" }, { header: "المسحات", key: "e" },
        { header: "ناقص", key: "mi" }, { header: "زيادة", key: "ex" }, { header: "مكان غلط", key: "wl" }, { header: "كود مش متسجل", key: "uk" }, { header: "اتعدّل", key: "a" }, { header: "اتعمل", key: "at" },
      ],
      rows: rows.map((s) => ({
        code: s.code, l: loc(s.locationId), st: s.status, e: s._count.entries,
        mi: s.variances.filter((v) => v.kind === "MISSING").length, ex: s.variances.filter((v) => v.kind === "UNEXPECTED").length,
        wl: s.variances.filter((v) => v.kind === "WRONG_LOCATION").length, uk: s.variances.filter((v) => v.kind === "UNKNOWN_LABEL").length,
        a: s.variances.filter((v) => v.resolution === "ADJUST").length, at: s.createdAt,
      })),
    };
  }
  const buf = await buildWorkbook([sheet]);
  await withTx((tx) => audit(tx, actor, "export.report", "export", null, null, { kind, bytes: buf.length }));
  return buf;
}
