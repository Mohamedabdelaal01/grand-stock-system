import { createHash, randomUUID } from "node:crypto";
import { prisma, type Tx } from "@/lib/db";
import type { AttachmentKind } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { getSettings } from "@/domain/core/settings";
import { actingRoles, assertCan, can, scopeMaintenance, type Action } from "@/lib/permissions";
import { storage } from "@/lib/storage";

/** R5: PDF only (magic bytes), size limit, random key, sha256 recorded. BRANCH_MANAGER only. */
export async function uploadPdf(actor: Actor, file: { name: string; type: string; bytes: Buffer }) {
  assertCan(actor, "attachment.upload", "رفع الملفات لمدير الفرع بس");
  const settings = await getSettings(prisma);
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    throw new DomainError("الملف لازم يكون PDF", "NOT_PDF");
  }
  if (file.bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new DomainError("الملف ده مش PDF سليم", "NOT_PDF");
  if (file.bytes.length > settings.pdfMaxMb * 1024 * 1024) throw new DomainError(`الملف أكبر من ${settings.pdfMaxMb} ميجا`, "TOO_BIG");
  if (file.bytes.length === 0) throw new DomainError("الملف فاضي", "EMPTY");
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const now = new Date();
  const key = `pdf/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.pdf`;
  await storage().put(key, file.bytes, "application/pdf");
  const att = await prisma.$transaction(async (tx) => {
    const a = await tx.attachment.create({
      data: {
        storageKey: key,
        originalName: file.name.slice(0, 200) || "file.pdf",
        mime: "application/pdf",
        sizeBytes: file.bytes.length,
        sha256,
        uploadedBy: actor.id,
      },
    });
    await audit(tx, actor, "attachment.upload", "attachment", a.id, null, { name: a.originalName, size: a.sizeBytes, sha256 });
    return a;
  });
  return { id: att.id, name: att.originalName, size: att.sizeBytes };
}

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const PHOTO_MAX_PER_ITEM = 3;
export type PhotoKind = Extract<AttachmentKind, "REJECTION_PHOTO" | "RETURN_PHOTO" | "UNIT_PHOTO" | "MAINTENANCE_PHOTO">;
export type PhotoEntity = "production_rejection" | "customer_return_item" | "stock_unit" | "maintenance_request";
export const PHOTO_KINDS: PhotoKind[] = ["REJECTION_PHOTO", "RETURN_PHOTO", "UNIT_PHOTO", "MAINTENANCE_PHOTO"];

const PHOTO_UPLOAD: Record<PhotoKind, Action> = {
  REJECTION_PHOTO: "production.reject",
  RETURN_PHOTO: "return.record",
  /** A photo of one physical piece (display pieces in another colour), shown to every branch. */
  UNIT_PHOTO: "units.photos",
  /** DECISIONS 114: the problem a customer reports at home. */
  MAINTENANCE_PHOTO: "maintenance.record",
};

/** Detects JPEG / PNG / WebP from the first bytes; anything else is refused. */
export function sniffImage(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;

/** B4: a rejection or return photo. JPEG/PNG/WebP by magic bytes, ≤ 10 MB, random key, sha256. */
export async function uploadPhoto(actor: Actor, kind: PhotoKind, file: { name: string; bytes: Buffer }) {
  assertCan(actor, PHOTO_UPLOAD[kind], "مش مسموحلك ترفع الصورة دي");
  if (file.bytes.length === 0) throw new DomainError("الصورة فاضية", "EMPTY");
  if (file.bytes.length > PHOTO_MAX_BYTES) throw new DomainError("الصورة أكبر من 10 ميجا", "TOO_BIG");
  const mime = sniffImage(file.bytes);
  if (!mime) throw new DomainError("الصورة لازم تكون JPG أو PNG أو WebP", "NOT_IMAGE");
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const now = new Date();
  const key = `photos/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${EXT[mime]}`;
  await storage().put(key, file.bytes, mime);
  const att = await prisma.$transaction(async (tx) => {
    const a = await tx.attachment.create({
      data: { storageKey: key, originalName: file.name.slice(0, 200) || `photo.${EXT[mime]}`, mime, sizeBytes: file.bytes.length, sha256, uploadedBy: actor.id, kind },
    });
    await audit(tx, actor, "attachment.upload", "attachment", a.id, null, { name: a.originalName, size: a.sizeBytes, sha256, kind });
    return a;
  });
  return { id: att.id, name: att.originalName, size: att.sizeBytes };
}

/** Link uploaded photos to an entity inside the caller's transaction. Only the uploader's unlinked photos. */
export async function linkPhotos(tx: Tx, actor: Actor, ids: string[], kind: PhotoKind, entityType: PhotoEntity, entityId: string) {
  const unique = [...new Set(ids)];
  if (unique.length > PHOTO_MAX_PER_ITEM) throw new DomainError(`أقصى عدد ${PHOTO_MAX_PER_ITEM} صور`, "TOO_MANY_PHOTOS");
  if (!unique.length) return;
  await tx.$queryRaw`SELECT id FROM attachments WHERE id = ANY(${unique}::uuid[]) ORDER BY id FOR UPDATE`;
  const rows = await tx.attachment.findMany({ where: { id: { in: unique } } });
  if (rows.length !== unique.length) throw new DomainError("فيه صورة مش موجودة — ارفعها تاني", "PHOTO_MISSING");
  for (const a of rows) {
    if (a.uploadedBy !== actor.id) throw new ForbiddenError("الصورة دي مش انت اللي رافعها");
    if (a.kind !== kind) throw new DomainError("نوع الصورة غلط", "BAD_PHOTO");
    if (a.linked) throw new DomainError("الصورة دي مربوطة بحاجة تانية — ارفعها تاني", "PHOTO_LINKED");
  }
  await tx.attachment.updateMany({ where: { id: { in: unique } }, data: { linked: true } });
  await tx.entityAttachment.createMany({ data: unique.map((attachmentId) => ({ attachmentId, entityType, entityId })) });
}

/**
 * The same uploaded photos on several entities (e.g. every unit of one opening-balance line).
 * The photos are checked and marked linked once, then linked to each entity.
 */
export async function linkPhotosToEach(tx: Tx, actor: Actor, ids: string[], kind: PhotoKind, entityType: PhotoEntity, entityIds: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length || !entityIds.length) return;
  await linkPhotos(tx, actor, unique, kind, entityType, entityIds[0]!);
  const rest = entityIds.slice(1);
  if (rest.length) {
    await tx.entityAttachment.createMany({ data: rest.flatMap((entityId) => unique.map((attachmentId) => ({ attachmentId, entityType, entityId }))) });
  }
}

/** Photos of several entities of one type: entityId → attachment ids. */
export async function photosOf(db: Tx | typeof prisma, entityType: PhotoEntity, entityIds: string[]) {
  const out = new Map<string, string[]>();
  if (!entityIds.length) return out;
  const rows = await db.entityAttachment.findMany({ where: { entityType, entityId: { in: entityIds } }, orderBy: { createdAt: "asc" } });
  for (const r of rows) out.set(r.entityId, [...(out.get(r.entityId) ?? []), r.attachmentId]);
  return out;
}

/**
 * Download permission: requesting branch's manager, the contract's salesperson,
 * FACTORY_MANAGER, WAREHOUSE_MANAGER, CEO, ADMIN. Unlinked files only by their uploader.
 */
export async function authorizeAttachment(actor: Actor, id: string) {
  if (!can(actor, "attachment.view")) throw new ForbiddenError();
  const att = await prisma.attachment.findUnique({
    where: { id },
    include: { prodRequests: { include: { contract: true } }, links: true },
  });
  if (!att) throw new NotFoundError("الملف مش موجود");
  if (!att.linked) {
    if (att.uploadedBy !== actor.id) throw new ForbiddenError("الملف ده مش ليك");
    return att;
  }
  if (att.kind !== "REQUEST_PDF") {
    for (const link of att.links) if (await canSeeEntity(actor, link.entityType as PhotoEntity, link.entityId)) return att;
    throw new ForbiddenError("مش مسموحلك تفتح الصورة دي");
  }
  if (actor.role === "FACTORY_MANAGER") {
    // Follow-up 03: a division manager opens only his division's request PDFs.
    if (!actor.factoryDivisionId || att.prodRequests.some((pr) => pr.divisionId === actor.factoryDivisionId)) return att;
    throw new ForbiddenError("الملف ده تبع القسم التاني في المصنع");
  }
  const roles = actingRoles(actor);
  if (roles.some((r) => r === "WAREHOUSE_MANAGER" || r === "CEO" || r === "ADMIN" || r === "FACTORY_MANAGER")) return att;
  const ok = att.prodRequests.some(
    (pr) =>
      (roles.includes("BRANCH_MANAGER") && actor.locationId === pr.branchId) ||
      (roles.includes("SALES") && pr.contract?.salesUserId === actor.id),
  );
  if (!ok) throw new ForbiddenError("مش مسموحلك تفتح الملف ده");
  return att;
}

/** C7 / B3: who may see a rejection or a return item (and so its photos). */
async function canSeeEntity(actor: Actor, type: PhotoEntity, id: string): Promise<boolean> {
  const roles = actingRoles(actor);
  if (roles.some((r) => r === "CEO" || r === "ADMIN" || r === "WAREHOUSE_MANAGER")) return true;
  // A unit's photos show what a display piece looks like; every branch may see them (no customer data).
  if (type === "stock_unit") return true;
  if (type === "maintenance_request") {
    // DECISIONS 114: like the request itself (its branch, its salesperson; the factory never).
    const m = await prisma.maintenanceRequest.findFirst({ where: { AND: [{ id }, scopeMaintenance(actor)] }, select: { id: true } });
    return !!m;
  }
  if (type === "production_rejection") {
    const r = await prisma.productionRejection.findUnique({
      where: { id },
      include: { requestLine: { include: { request: { include: { contract: true } } } } },
    });
    if (!r) return false;
    const pr = r.requestLine.request;
    if (roles.includes("FACTORY_MANAGER") && (actor.role !== "FACTORY_MANAGER" || !actor.factoryDivisionId || pr.divisionId === actor.factoryDivisionId)) return true;
    if (roles.includes("BRANCH_MANAGER") && actor.locationId === pr.branchId) return true;
    return roles.includes("SALES") && pr.contract?.salesUserId === actor.id;
  }
  const item = await prisma.customerReturnItem.findUnique({
    where: { id },
    include: { customerReturn: { include: { contract: true } }, unit: { include: { pieceSku: { include: { variant: { include: { model: { include: { category: true } } } } } } } } },
  });
  if (!item) return false;
  const ret = item.customerReturn;
  // The factory sees manufacturing-defect photos only (they carry no customer data).
  if (actor.role === "FACTORY_MANAGER") {
    return item.reason === "MANUFACTURING_DEFECT" && (!actor.factoryDivisionId || item.unit.pieceSku.variant.model.category.divisionId === actor.factoryDivisionId);
  }
  if (roles.includes("FACTORY_MANAGER") && item.reason === "MANUFACTURING_DEFECT") return true;
  if (roles.includes("BRANCH_MANAGER") && actor.locationId === ret.branchId) return true;
  return roles.includes("SALES") && ret.contract.salesUserId === actor.id;
}
