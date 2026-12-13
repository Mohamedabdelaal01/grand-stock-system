import { prisma } from "@/lib/db";

export interface BackupStatus {
  configured: boolean;
  lastDbOkAt: Date | null;
  lastRestoreOkAt: Date | null;
  lastIntegrityOkAt: Date | null;
  lastFailedAt: Date | null;
  unresolvedIntegrity: number;
  pendingPdfs: number;
  sizeTrend: { at: Date; size: number }[];
  problems: string[];
}

export function offsiteConfigured(env = process.env): boolean {
  return !!(env.BACKUP_S3_BUCKET && env.BACKUP_S3_ACCESS_KEY_ID && env.BACKUP_S3_SECRET_ACCESS_KEY && env.BACKUP_AGE_PUBLIC_KEY);
}

/** D8: the status shown on ADMIN/CEO home screens and by GET /api/health/backups. */
export async function getBackupStatus(now = new Date()): Promise<BackupStatus> {
  const [lastDb, lastRestore, lastIntegrity, lastFailed, unresolvedIntegrity, pendingPdfs, trend] = await Promise.all([
    prisma.backupRun.findFirst({ where: { kind: "DB", status: "OK" }, orderBy: { startedAt: "desc" } }),
    prisma.backupRun.findFirst({ where: { kind: "RESTORE_TEST", status: "OK" }, orderBy: { startedAt: "desc" } }),
    prisma.backupRun.findFirst({ where: { kind: "INTEGRITY", status: "OK" }, orderBy: { startedAt: "desc" } }),
    prisma.backupRun.findFirst({ where: { status: "FAILED" }, orderBy: { startedAt: "desc" } }),
    prisma.integrityAlert.count({ where: { resolvedAt: null } }),
    prisma.attachment.count({ where: { linked: true, offsiteSyncedAt: null } }),
    prisma.backupRun.findMany({ where: { kind: "DB", status: "OK" }, orderBy: { startedAt: "desc" }, take: 14 }),
  ]);
  const configured = offsiteConfigured();
  const problems: string[] = [];
  const h = (d: Date | null | undefined) => (d ? (now.getTime() - d.getTime()) / 3600_000 : Infinity);
  if (!configured) problems.push("النسخ الاحتياطي الخارجي مش متظبط — الداتا مش محمية برّه Railway");
  if (h(lastDb?.finishedAt ?? lastDb?.startedAt) > 26) problems.push("آخر نسخة احتياطية ناجحة أقدم من 26 ساعة");
  if (h(lastRestore?.finishedAt ?? lastRestore?.startedAt) > 8 * 24) problems.push("آخر اختبار استرجاع أقدم من 8 أيام");
  if (unresolvedIntegrity > 0) problems.push(`فيه ${unresolvedIntegrity} تنبيه سلامة بيانات مفتوح`);
  if (lastFailed && (!lastDb || lastFailed.startedAt > lastDb.startedAt)) problems.push("آخر تشغيل للنسخ الاحتياطي فشل");
  return {
    configured,
    lastDbOkAt: lastDb?.finishedAt ?? null,
    lastRestoreOkAt: lastRestore?.finishedAt ?? null,
    lastIntegrityOkAt: lastIntegrity?.finishedAt ?? null,
    lastFailedAt: lastFailed?.startedAt ?? null,
    unresolvedIntegrity,
    pendingPdfs,
    sizeTrend: trend.reverse().map((r) => ({ at: r.startedAt, size: Number(r.sizeBytes ?? 0) })),
    problems,
  };
}
