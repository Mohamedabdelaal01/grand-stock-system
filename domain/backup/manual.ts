import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { assertCan } from "@/lib/permissions";
import { logger } from "@/lib/logger";
import { depsFromEnv, runBackup } from "./run";
import { offsiteConfigured } from "./status";

/**
 * D9 "خد نسخة احتياطية دلوقتي": runs the D4 backup (reason MANUAL) in the background of the
 * web process. Its progress is visible as a RUNNING backup_runs row; failures alert as usual.
 */
export async function startManualBackup(actor: Actor) {
  assertCan(actor, "backup.run");
  if (!offsiteConfigured()) throw new DomainError("النسخ الخارجي مش متظبط — ظبط متغيرات BACKUP_S3_* و BACKUP_AGE_PUBLIC_KEY الأول");
  const running = await prisma.backupRun.findFirst({ where: { kind: "DB", status: "RUNNING", startedAt: { gt: new Date(Date.now() - 30 * 60_000) } } });
  if (running) throw new DomainError("فيه نسخة شغالة دلوقتي — استنى لحد ما تخلص");
  const deps = depsFromEnv();
  await withTx((tx) => audit(tx, actor, "backup.manual", "backup", null, null, { requestedAt: new Date() }));
  void runBackup(deps, { reason: "MANUAL", restoreTest: false, integrity: false, mirrorPdfs: true, prune: false }).catch((e) =>
    logger.error({ err: e }, "manual backup failed"),
  );
  return { started: true };
}

export async function resolveIntegrityAlert(actor: Actor, alertId: string, note: string) {
  assertCan(actor, "backup.run", "قفل تنبيهات السلامة للأدمن");
  if (note.trim().length < 3) throw new DomainError("اكتب اللي اتعمل في التنبيه ده");
  return withTx(async (tx) => {
    const a = await tx.integrityAlert.findUnique({ where: { id: alertId } });
    if (!a) throw new NotFoundError();
    if (a.resolvedAt) return { ok: true };
    await tx.integrityAlert.update({ where: { id: a.id }, data: { resolvedAt: new Date() } });
    await audit(tx, actor, "integrity.resolve", "integrity_alert", a.id, { resolvedAt: null }, { resolvedAt: new Date(), note: note.trim() });
    return { ok: true };
  });
}
