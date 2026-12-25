import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  subtitle,
  action,
  back,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <div className="mb-5">
      {back ? (
        <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-[15px] font-medium text-ink-2 hover:text-ink">
          <ChevronLeft className="size-4 rotate-180 rtl:rotate-0" aria-hidden />
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl">{title}</h1>
          {subtitle ? <div className="mt-1 text-ink-2">{subtitle}</div> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

export function EmptyState({ title, hint, action, className }: { title: string; hint?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-[10px] border border-dashed border-sand-2 bg-surface px-5 py-10 text-center", className)}>
      <p className="font-bold">{title}</p>
      {hint ? <p className="mt-1 text-ink-2">{hint}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function Section({ id, title, action, children, className }: { id?: string; title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={cn("mb-6 scroll-mt-20", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-lg">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Serials, contract numbers and phones always render LTR inside RTL text. */
export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={cn("font-mono text-[0.95em] num", className)}>
      {children}
    </bdi>
  );
}

export function Stat({ label, value, href, hint }: { label: string; value: React.ReactNode; href?: string; hint?: string }) {
  const body = (
    <>
      <p className="text-[15px] text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-bold num">{value}</p>
      {hint ? <p className="text-[14px] text-ink-3">{hint}</p> : null}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
      {body}
    </Link>
  ) : (
    <div className="rounded-[10px] border border-sand bg-surface px-4 py-3">{body}</div>
  );
}
