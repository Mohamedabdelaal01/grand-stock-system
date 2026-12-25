import Link from "next/link";
import { Code } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { formatSets, isWorkingDay, round, type DivisionSchedule } from "@/domain/factory/capacity";
import { addDays, isoOf, weekdayLabel } from "@/domain/contracts/dates";
import { cn } from "@/lib/utils";
import { QueueMove } from "./queue-move";

const PURPOSE_AR: Record<string, string> = { DISPLAY: "للعرض", STOCK: "للمخزن" };

/** Load of one day as "7.5 من 10" with a bar. */
function LoadBar({ sets, capacity, label }: { sets: number; capacity: number; label: string }) {
  const pct = Math.min(100, Math.round((sets / capacity) * 100));
  const full = sets >= capacity - 1e-6;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[15px]">
        <span>{label}</span>
        <span className={cn("num", full ? "font-bold" : "text-ink-2")}>
          {formatSets(sets)} من {formatSets(capacity)} طقم{full ? " — مليان" : ""}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-band" role="meter" aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={round(sets)} aria-label={label}>
        <div className={cn("h-full rounded-full", full ? "bg-ink" : "bg-ink-2")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** One division: today, the coming working days and the queue in order. */
export function ScheduleView({ s, canReorder, days = 10 }: { s: DivisionSchedule; canReorder: boolean; days?: number }) {
  const load = new Map(s.days.map((d) => [d.day, d]));
  const todayPlanned = load.get(s.today)?.sets ?? 0;
  const todayWorks = isWorkingDay(s.today, s.offDays);
  // The coming working days (after today), as many as the plan needs, at least a week.
  const last = s.days.at(-1)?.day ?? s.today;
  const upcoming: string[] = [];
  for (let d = addDays(s.today, 1); upcoming.length < days && (d <= last || upcoming.length < 6); d = addDays(d, 1)) {
    if (isWorkingDay(d, s.offDays)) upcoming.push(d);
  }
  const lastShown = upcoming.at(-1) ?? s.today;
  const later = s.days.filter((d) => d.day > lastShown);
  // Place inside each priority group, so "قدّم" shows only when someone is before it.
  const groupPlace = new Map<string, number>();
  const seen = { URGENT: 0, NORMAL: 0 };
  for (const q of s.queue) {
    if (q.status !== "NEW" || q.outside || q.notBefore) continue;
    const g = q.urgent ? "URGENT" : "NORMAL";
    groupPlace.set(q.id, seen[g]++);
  }
  const lastEnd = s.queue.reduce<string | null>((m, q) => (!m || q.endDay > m ? q.endDay : m), null);

  return (
    <section className="mb-8" data-testid={`schedule-${s.division.code}`}>
      <h2 className="mb-1 text-lg">{s.division.nameAr}</h2>
      <p className="mb-3 text-[15px] text-ink-2">
        الطاقة <span className="num">{formatSets(s.capacity)}</span> طقم في اليوم. القطعة لوحدها جزء من الطقم، والبوف مش بيتحسب.
        {lastEnd ? <> آخر طلب في الدور يخلص <b>{weekdayLabel(lastEnd)}</b>.</> : null}
      </p>

      <div className="mb-4 rounded-[10px] border border-sand bg-surface px-4 py-3" data-testid="today-load">
        {todayWorks ? (
          <>
            <LoadBar sets={round(s.doneToday + todayPlanned)} capacity={s.capacity} label={`النهارده (${weekdayLabel(s.today)})`} />
            <p className="mt-1 text-[14px] text-ink-2">
              خلص النهارده <span className="num">{formatSets(s.doneToday)}</span>، ومتخطط <span className="num">{formatSets(todayPlanned)}</span>
            </p>
          </>
        ) : (
          <p className="text-ink-2">النهارده إجازة المصنع ({weekdayLabel(s.today)}).</p>
        )}
      </div>

      <h3 className="mb-2 text-base">الأيام الجاية</h3>
      <ul className="mb-2 space-y-3 rounded-[10px] border border-sand bg-surface px-4 py-3">
        {upcoming.map((d) => (
          <li key={d}>
            <LoadBar sets={load.get(d)?.sets ?? 0} capacity={s.capacity} label={weekdayLabel(d)} />
          </li>
        ))}
      </ul>
      {later.length ? (
        <p className="mb-4 text-[15px] text-ink-2">
          وبعدها فيه شغل لحد {weekdayLabel(later.at(-1)!.day)} (<span className="num">{formatSets(later.reduce((n, d) => n + d.sets, 0))}</span> طقم كمان).
        </p>
      ) : (
        <div className="mb-4" />
      )}

      <h3 className="mb-2 text-base">
        الدور <span className="num text-ink-2">({s.queue.length})</span>
      </h3>
      {s.queue.length === 0 ? (
        <p className="rounded-[10px] border border-sand bg-surface px-3 py-3 text-ink-2">مفيش طلبات مستنية — أي طلب جديد هيتعمل النهارده.</p>
      ) : (
        <ol className="space-y-2" data-testid="queue">
          {s.queue.map((q, i) => {
            const late = q.neededBy && q.endDay > isoOf(q.neededBy);
            const place = groupPlace.get(q.id);
            return (
              <li key={q.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2.5" data-queue={q.code}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">
                      <span className="num text-ink-2">{i + 1}.</span>{" "}
                      {q.outside ? null : (
                        <>
                          <Link href={`/production/${q.id}`} className="underline-offset-4 hover:underline">
                            <Code>{q.code}</Code>
                          </Link>{" "}
                        </>
                      )}
                      {q.model} {q.finish}
                    </p>
                    <p className="text-[15px] text-ink-2">
                      {q.contractNumber ? <>عقد <Code>{q.contractNumber}</Code></> : (PURPOSE_AR[q.purpose] ?? "")} — {q.branch} — <span className="num">{formatSets(q.sets)}</span> طقم
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {q.outside ? <ToneBadge tone="transit">تصنيع خاص</ToneBadge> : null}
                      {q.notBefore ? <ToneBadge tone="neutral">مش قبل {weekdayLabel(q.notBefore)} — عشان ما يستناش في المخزن</ToneBadge> : null}
                      {q.status === "IN_PROGRESS" ? <ToneBadge tone="prod">بدأ</ToneBadge> : <ToneBadge tone="neutral">مستني دوره</ToneBadge>}
                      {q.urgent ? <ToneBadge tone="damaged">عاجل</ToneBadge> : null}
                      <ToneBadge tone="neutral">
                        {q.startDay === q.endDay ? `يتعمل ${weekdayLabel(q.endDay)}` : `من ${weekdayLabel(q.startDay)} لحد ${weekdayLabel(q.endDay)}`}
                      </ToneBadge>
                      {late ? <ToneBadge tone="held">بعد المطلوب ({weekdayLabel(isoOf(q.neededBy!))})</ToneBadge> : null}
                    </div>
                  </div>
                  {canReorder && place !== undefined && place > 0 ? <QueueMove id={q.id} code={q.code} canTop={place > 1} /> : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Short card for the factory home: today's load and a link to the plan. */
export function ScheduleSummary({ s, href }: { s: DivisionSchedule; href: string }) {
  const todayPlanned = s.days.find((d) => d.day === s.today)?.sets ?? 0;
  const lastEnd = s.queue.reduce<string | null>((m, q) => (!m || q.endDay > m ? q.endDay : m), null);
  return (
    <Link href={href} className="mb-3 block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2" data-testid={`schedule-summary-${s.division.code}`}>
      {isWorkingDay(s.today, s.offDays) ? (
        <LoadBar sets={round(s.doneToday + todayPlanned)} capacity={s.capacity} label={`النهارده — ${s.division.nameAr}`} />
      ) : (
        <p>النهارده إجازة — {s.division.nameAr}</p>
      )}
      <p className="mt-1 text-[14px] text-ink-2">
        {s.queue.length ? <>في الدور <span className="num">{s.queue.length}</span> طلب، آخرهم يخلص {weekdayLabel(lastEnd!)}.</> : "مفيش طلبات مستنية."} شوف الجدول ←
      </p>
    </Link>
  );
}
