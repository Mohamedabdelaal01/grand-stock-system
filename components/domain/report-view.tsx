import Image from "next/image";
import Link from "next/link";
import { FileSpreadsheet } from "lucide-react";
import type { ReportCard, ReportDoc } from "@/domain/reports/doc";
import { company } from "@/config/company";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TONE } from "@/components/domain/status-badge";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { ModelImage } from "@/components/domain/model-image";
import { PrintButton } from "@/components/domain/print-button";
import { ReportTableView } from "@/components/domain/report-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

function withParams(query: string, set: Record<string, string | null>) {
  const u = new URLSearchParams(query);
  for (const [k, v] of Object.entries(set)) {
    if (v) u.set(k, v);
    else u.delete(k);
  }
  const s = u.toString();
  return s ? `?${s}` : "?";
}

/** One report page (DECISIONS 96). The Excel and the PDF are drawn from the same `doc`. */
export function ReportView({ doc, base }: { doc: ReportDoc; base: string }) {
  const show = new URLSearchParams(doc.query).get("show") ?? "";
  const view = doc.views.find((v) => v.value === doc.view)?.label;
  return (
    <div data-testid={`report-${doc.kind}`}>
      {/* Printed / PDF header: logo, title, time and the filters in force. */}
      <div className="mb-4 hidden items-center justify-between border-b-2 border-brand pb-3 print:flex">
        <div>
          <p className="text-2xl font-bold">{doc.title}</p>
          <p className="text-ink-2">
            {doc.scope} · اتعمل {formatDateTime(doc.generatedAt)}
          </p>
          <p className="text-[14px] text-ink-3">{[view ? `العرض: ${view}` : "", ...doc.applied].filter(Boolean).join("  ·  ")}</p>
        </div>
        <Image src={company.logoPath} alt={company.nameAr} width={150} height={46} className="h-11 w-auto" />
      </div>

      <div className="no-print">
        <PageHeader
          title={doc.title}
          subtitle={`${doc.scope} · آخر تحديث ${formatDateTime(doc.generatedAt)}`}
          back={{ href: "/reports", label: "التقارير" }}
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="primary">
                <a href={`/api/reports/${doc.kind}${withParams(doc.query, {})}`} data-testid="report-excel">
                  <FileSpreadsheet aria-hidden /> نزّل Excel
                </a>
              </Button>
              <PrintButton />
            </div>
          }
        />

        {doc.views.length > 1 ? (
          <nav className="mb-4 inline-flex rounded-full border border-sand bg-surface p-1" aria-label="طريقة العرض" data-testid="report-views">
            {doc.views.map((v) => (
              <Link
                key={v.value}
                href={`${base}${withParams(doc.query, { view: v.value })}`}
                aria-current={v.value === doc.view ? "page" : undefined}
                className={cn("rounded-full px-5 py-2 text-[15px] font-medium", v.value === doc.view ? "bg-ink text-cream" : "text-ink-2 hover:text-ink")}
              >
                {v.label}
              </Link>
            ))}
          </nav>
        ) : null}

        <LiveSearchForm className="mb-4 flex flex-wrap items-end gap-2">
          <input type="hidden" name="view" value={doc.view} />
          {show ? <input type="hidden" name="show" value={show} /> : null}
          {doc.filters.map((f) =>
            f.type === "select" ? (
              <label key={f.name} className="grid basis-40 gap-1 text-[13px] text-ink-2">
                {f.label}
                <Select name={f.name} defaultValue={f.value} aria-label={f.label} className="w-auto">
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </label>
            ) : f.type === "date" ? (
              <label key={f.name} className="grid basis-36 gap-1 text-[13px] text-ink-2">
                {f.label}
                <Input type="date" name={f.name} defaultValue={f.value} aria-label={f.label} />
              </label>
            ) : (
              <label key={f.name} className="grid min-w-0 flex-1 basis-56 gap-1 text-[13px] text-ink-2">
                {f.label}
                <Input name={f.name} defaultValue={f.value} placeholder={f.placeholder} aria-label={f.label} />
              </label>
            ),
          )}
          <Button type="submit">عرض</Button>
        </LiveSearchForm>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5" data-testid="report-tiles">
        {doc.tiles.map((t) => (
          <Link
            key={t.label}
            href={`${base}${withParams(doc.query, { show: t.show ?? null })}`}
            aria-current={t.active ? "true" : undefined}
            className={cn("rounded-[10px] px-3 py-3 text-center transition-shadow hover:shadow-sm", TONE[t.tone], t.active && "outline-2 outline-offset-2 outline-brand")}
          >
            <span className="block text-2xl font-bold num">{t.value}</span>
            <span className="block text-[13px] leading-5">{t.label}</span>
          </Link>
        ))}
      </div>

      {doc.applied.length ? (
        <p className="no-print mb-3 text-[14px] text-ink-2" data-testid="report-applied">
          {doc.applied.join(" · ")}
          {" · "}
          <Link href={`${base}?view=${doc.view}`} className="underline underline-offset-4">
            امسح الاختيارات
          </Link>
        </p>
      ) : null}

      {doc.sections.length === 0 ? (
        <EmptyState title={doc.empty} />
      ) : (
        doc.sections.map((s, i) => (
          <section key={i} className="mb-6">
            {s.title ? (
              <div className="mb-2 flex items-baseline gap-2 border-b border-sand pb-1">
                <h2 className="text-lg">{s.title}</h2>
                {s.subtitle ? <span className="text-[14px] text-ink-3">{s.subtitle}</span> : null}
              </div>
            ) : null}
            {s.items.some((it) => it.type === "card") ? (
              <div className="grid gap-3 md:grid-cols-2 print:grid-cols-2">
                {s.items.filter((it): it is ReportCard => it.type === "card").map((c) => (
                  <ReportCardView key={c.title} card={c} />
                ))}
              </div>
            ) : null}
            {s.items.some((it) => it.type === "table" && it.title) ? (
              <div className="grid gap-x-3 md:grid-cols-2 print:grid-cols-2">
                {s.items.map((it, j) => (it.type === "table" ? <ReportTableView key={j} table={it} /> : null))}
              </div>
            ) : (
              s.items.map((it, j) => (it.type === "table" ? <ReportTableView key={j} table={it} /> : null))
            )}
          </section>
        ))
      )}
    </div>
  );
}

function SerialList({ serials }: { serials: { serial: string; href: string }[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {serials.map((s) => (
        <Link key={s.serial} href={s.href} className="rounded-full border border-sand bg-surface px-2.5 py-0.5 font-mono text-[13px] hover:border-ink" dir="ltr">
          {s.serial}
        </Link>
      ))}
    </div>
  );
}

function ReportCardView({ card }: { card: ReportCard }) {
  return (
    <article className="break-inside-avoid overflow-hidden rounded-[10px] border border-sand bg-surface" data-testid="report-card">
      <header className="flex items-center gap-3 border-b border-sand bg-cream px-4 py-3">
        <ModelImage url={card.image} name={card.title} size="md" />
        <div className="min-w-0">
          <h3 className="text-[17px] font-bold">{card.title}</h3>
          <p className="text-[13px] text-ink-3">{card.subtitle}</p>
        </div>
      </header>
      <div className="divide-y divide-sand">
        {card.lines.map((l) => (
          <div key={l.place} className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">{l.place}</span>
              {l.headlineSerials.length ? (
                <details className="group">
                  <summary className="cursor-pointer list-none">
                    <Badge className={cn(TONE[l.headlineTone], "text-[15px]")}>{l.headline}</Badge>
                  </summary>
                  <SerialList serials={l.headlineSerials} />
                </details>
              ) : (
                <Badge className={cn(TONE[l.headlineTone], "text-[15px]")}>{l.headline}</Badge>
              )}
            </div>
            {l.groups.length ? (
              <ul className="mt-2 grid gap-1.5">
                {l.groups.map((g) => (
                  <li key={g.key}>
                    <details>
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                        <Badge className={TONE[g.tone]}>{g.label}</Badge>
                        <span className="text-[15px] font-medium">{g.text}</span>
                      </summary>
                      <SerialList serials={g.serials} />
                    </details>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </div>
    </article>
  );
}
