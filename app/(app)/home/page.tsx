import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { homeTodo, homeWatch, todoCount } from "@/domain/queries/home";
import { expireOverdueFor } from "@/domain/contracts/service";
import { HOME_ACTIONS } from "@/lib/home-actions";
import { ActionTile, TaskCard } from "@/components/domain/task-card";
import { Section, Stat } from "@/components/domain/page";
import { NavIcon } from "@/components/domain/icon";
import { PushSetup } from "@/components/domain/push-setup";
import { myPush } from "@/domain/queries/push";
import { cairoToday, weekdayLabel } from "@/domain/contracts/dates";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "الرئيسية" };

/** DECISIONS 123: the same page for every role — what waits for you, then what you can start. */
export default async function HomePage() {
  const user = await requireUser();
  if (user.role === "BRANCH_MANAGER" || user.role === "SALES") await expireOverdueFor(user, user.locationId);
  const [todo, { watch, numbers }, push] = await Promise.all([
    homeTodo(user),
    homeWatch(user),
    // DECISIONS 94: a nudge to turn phone notifications on (the device stays the real person's own).
    myPush(user.realId ?? user.id),
  ]);
  const actions = HOME_ACTIONS[user.role].filter((a) => can(user, a.needs));
  const n = todoCount(todo);
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5">
        <h1 className="text-2xl">أهلاً {user.nameAr}</h1>
        <p className="mt-1 text-ink-2">{weekdayLabel(cairoToday())}</p>
      </div>

      {push.publicKey ? (
        <div className="mb-5">
          <PushSetup publicKey={push.publicKey} myEndpoints={push.endpoints} compact />
        </div>
      ) : null}

      <Section title={n ? `مستنيك دلوقتي (${formatNumber(n)})` : "مستنيك دلوقتي"}>
        {todo.length ? (
          <ul className="grid gap-2.5 md:grid-cols-2" data-testid="home-todo">
            {todo.map((t) => (
              <li key={t.key}>
                <TaskCard t={t} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex items-center gap-3 rounded-[10px] border border-sand bg-surface px-4 py-4" data-testid="home-clear">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-success-tint text-success">
              <NavIcon name="check" className="size-6" />
            </span>
            <div>
              <p className="text-[18px] font-bold">مفيش حاجة مستنياك</p>
              <p className="text-[15px] text-ink-2">أول ما يبقى فيه حاجة مطلوبة منك هتظهر هنا.</p>
            </div>
          </div>
        )}
      </Section>

      {actions.length ? (
        <Section title="عايز تعمل إيه؟">
          <ul className={cn("grid grid-cols-2 gap-2.5", actions.length > 2 && "md:grid-cols-4")} data-testid="home-actions">
            {actions.map((a, i) => (
              <li key={a.href}>
                <ActionTile href={a.href} label={a.label} icon={a.icon} primary={i === 0} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {numbers.length ? (
        <Section title="الشركة دلوقتي">
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {numbers.map((x) => (
              <Stat key={x.label} label={x.label} value={formatNumber(x.value)} href={x.href} />
            ))}
          </div>
        </Section>
      ) : null}

      {watch.length ? (
        <Section title="خلّي عينك على">
          <ul className="grid gap-2 md:grid-cols-2" data-testid="home-watch">
            {watch.map((t) => (
              <li key={t.key}>
                <TaskCard t={t} quiet />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Link href="/help" className="flex min-h-14 items-center gap-3 rounded-[10px] border border-dashed border-sand-2 px-4 text-[16px] font-medium hover:border-ink-2">
        <NavIcon name="help" className="size-6 text-ink-2" />
        مش عارف تعمل حاجة؟ شوف الخطوات بالراحة
      </Link>
    </div>
  );
}
