import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getBackupStatus } from "@/domain/backup/status";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { BackupCard } from "@/components/domain/backup-card";
import { ToneBadge, type Tone } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { bytes, formatDateTime } from "@/lib/format";
import { BackupNow, ResolveAlert } from "./client";

export const metadata = { title: "النسخ الاحتياطي" };

const KIND: Record<string, string> = { DB: "نسخة قاعدة البيانات", FILES: "نسخ ملفات PDF", RESTORE_TEST: "اختبار استرجاع", INTEGRITY: "فحص سلامة البيانات" };
const REASON: Record<string, string> = { SCHEDULED: "يومي", PRE_DEPLOY: "قبل تحديث", MANUAL: "يدوي" };
const STATUS: Record<string, { tone: Tone; label: string }> = {
  OK: { tone: "free", label: "نجح" },
  FAILED: { tone: "damaged", label: "فشل" },
  RUNNING: { tone: "transit", label: "شغال" },
};

export default async function BackupsPage() {
  const actor = await requireActor();
  assertCan(actor, "backup.view");
  const [s, runs, alerts] = await Promise.all([
    getBackupStatus(),
    prisma.backupRun.findMany({ orderBy: { startedAt: "desc" }, take: 60 }),
    prisma.integrityAlert.findMany({ where: { resolvedAt: null }, include: { unit: { select: { id: true, serial: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  return (
    <>
      <PageHeader
        title="النسخ الاحتياطي"
        subtitle="نسخة مشفّرة كل يوم الساعة 3 الفجر في مكان برّه Railway، واختبار استرجاع كل أحد"
        action={
          <div className="flex flex-wrap gap-2">
            {can(actor, "backup.run") ? <BackupNow /> : null}
            <Button asChild><a href="/api/export/full">تنزيل نسخة كاملة Excel</a></Button>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="space-y-4">
          <BackupCard s={s} href="#runs" />
          {!s.configured ? (
            <div className="rounded-[10px] border border-danger bg-danger-tint p-4 text-[15px] text-danger">
              <p className="font-bold">النسخ الخارجي مش متظبط</p>
              <p>لازم تتظبط متغيرات BACKUP_S3_* و BACKUP_AGE_PUBLIC_KEY — الخطوات في ملف README، فصل (حماية البيانات).</p>
            </div>
          ) : null}
        </div>
        <div>
          {alerts.length ? (
            <Section title={`تنبيهات سلامة البيانات (${alerts.length})`}>
              <ul className="space-y-2">
                {alerts.map((a) => (
                  <li key={a.id} className="rounded-[10px] border border-danger bg-surface px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link href={`/units/${a.unit.id}`} className="font-bold underline underline-offset-4"><Code>{a.unit.serial}</Code></Link>
                      <span className="text-[14px] text-ink-3">{formatDateTime(a.createdAt)}</span>
                    </div>
                    <p className="text-[15px] text-ink-2">سجل الحركات بيقول: <Code>{JSON.stringify(a.expected)}</Code></p>
                    <p className="text-[15px] text-ink-2">القطعة دلوقتي: <Code>{JSON.stringify(a.actual)}</Code></p>
                    {can(actor, "backup.run") ? <ResolveAlert alertId={a.id} /> : null}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title="آخر التشغيلات">
            <ul id="runs" className="space-y-2">
              {runs.length === 0 ? <li className="text-ink-2">لسه ما اتعملش أي نسخة.</li> : null}
              {runs.map((r) => (
                <li key={r.id} className="rounded-[10px] border border-sand bg-surface px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{KIND[r.kind]} — {REASON[r.reason]}</span>
                    <ToneBadge tone={STATUS[r.status]!.tone}>{STATUS[r.status]!.label}</ToneBadge>
                  </div>
                  <p className="text-[15px] text-ink-2">
                    {formatDateTime(r.startedAt)}
                    {r.sizeBytes ? ` — ${bytes(Number(r.sizeBytes))}` : ""}
                    {r.objectKey ? <> — <Code>{r.objectKey}</Code></> : null}
                  </p>
                  {r.error ? <p className="mt-1 break-words text-[14px] text-danger">{r.error}</p> : null}
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </>
  );
}
