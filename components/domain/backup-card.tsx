import Link from "next/link";
import type { BackupStatus } from "@/domain/backup/status";
import { bytes, formatNumber, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/** D8: backup health at a glance (ADMIN / CEO home). */
export function BackupCard({ s, href = "/backups" }: { s: BackupStatus; href?: string }) {
  const max = Math.max(1, ...s.sizeTrend.map((t) => t.size));
  const ok = s.problems.length === 0;
  return (
    <Link href={href} className={cn("block rounded-[10px] border bg-surface p-4 hover:border-ink-2", ok ? "border-sand" : "border-danger")}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="font-bold">حماية البيانات</p>
        <span className={cn("rounded-full px-3 py-0.5 text-[14px] font-bold", ok ? "bg-success-tint text-success" : "bg-danger-tint text-danger")}>{ok ? "تمام" : "محتاج تدخّل"}</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[15px]">
        <div><dt className="text-ink-2">آخر نسخة احتياطية ناجحة</dt><dd className="font-medium">{s.lastDbOkAt ? timeAgo(s.lastDbOkAt) : "ولا مرة"}</dd></div>
        <div><dt className="text-ink-2">آخر اختبار استرجاع</dt><dd className="font-medium">{s.lastRestoreOkAt ? timeAgo(s.lastRestoreOkAt) : "ولا مرة"}</dd></div>
        <div><dt className="text-ink-2">ملفات PDF مستنية نسخ</dt><dd className="font-medium num">{formatNumber(s.pendingPdfs)}</dd></div>
        <div><dt className="text-ink-2">تنبيهات سلامة البيانات</dt><dd className={cn("font-medium num", s.unresolvedIntegrity ? "text-danger" : "")}>{formatNumber(s.unresolvedIntegrity)}</dd></div>
      </dl>
      {s.sizeTrend.length > 1 ? (
        <div className="mt-3">
          <p className="mb-1 text-[14px] text-ink-2">حجم النسخة (آخر {s.sizeTrend.length}) — آخر حجم {bytes(s.sizeTrend.at(-1)!.size)}</p>
          <div className="flex h-10 items-end gap-1" aria-hidden>
            {s.sizeTrend.map((t, i) => (
              <span key={i} className="flex-1 rounded-t-[3px] bg-ink-3" style={{ height: `${Math.max(8, (t.size / max) * 100)}%` }} />
            ))}
          </div>
        </div>
      ) : null}
      {!ok ? (
        <ul className="mt-3 list-disc space-y-1 ps-5 text-[15px] text-danger">
          {s.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      ) : null}
    </Link>
  );
}
