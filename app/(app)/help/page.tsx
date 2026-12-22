import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { helpFor } from "@/lib/help";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/domain/page";

export const metadata = { title: "إزاي أعمل…؟" };

/** DECISIONS 123: the role's own questions, each with short steps and a button to the page. */
export default async function HelpPage() {
  const user = await requireUser();
  const items = helpFor(user.role, (a) => can(user, a));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="إزاي أعمل…؟" subtitle="دوس على السؤال، وهتلاقي الخطوات." />
      <ul className="space-y-2.5" data-testid="help">
        {items.map((h) => (
          <li key={h.key}>
            <details name="help" className="group rounded-[10px] border border-sand bg-surface">
              <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
                <h2 className="flex-1 text-[18px] leading-snug">{h.q}</h2>
                <ChevronDown aria-hidden className="size-6 text-ink-2 transition-transform group-open:rotate-180" />
              </summary>
              <div className="border-t border-sand px-4 py-4">
                <ol className="space-y-3">
                  {h.steps.map((s, i) => (
                    <li key={i} className="flex gap-3 text-[17px] leading-relaxed">
                      <span className="num flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-[16px] font-bold text-surface">{i + 1}</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
                <Button asChild variant="primary" className="mt-4 min-h-12 w-full sm:w-auto">
                  <Link href={h.href}>{h.button}</Link>
                </Button>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
