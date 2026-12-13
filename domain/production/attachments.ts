import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { getSettings } from "@/domain/core/settings";
import { assertCan, can } from "@/lib/permissions";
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

/**
 * Download permission: requesting branch's manager, the contract's salesperson,
 * FACTORY_MANAGER, WAREHOUSE_MANAGER, CEO, ADMIN. Unlinked files only by their uploader.
 */
export async function authorizeAttachment(actor: Actor, id: string) {
  if (!can(actor, "attachment.view") && actor.role !== "BRANCH_MANAGER") throw new ForbiddenError();
  const att = await prisma.attachment.findUnique({
    where: { id },
    include: { prodRequests: { include: { contract: true } } },
  });
  if (!att) throw new NotFoundError("الملف مش موجود");
  if (!att.linked) {
    if (att.uploadedBy !== actor.id) throw new ForbiddenError("الملف ده مش ليك");
    return att;
  }
  if (["FACTORY_MANAGER", "WAREHOUSE_MANAGER", "CEO", "ADMIN"].includes(actor.role)) return att;
  const ok = att.prodRequests.some(
    (pr) =>
      (actor.role === "BRANCH_MANAGER" && actor.locationId === pr.branchId) ||
      (actor.role === "SALES" && pr.contract?.salesUserId === actor.id),
  );
  if (!ok) throw new ForbiddenError("مش مسموحلك تفتح الملف ده");
  return att;
}
