import Link from "next/link";
import QRCode from "qrcode";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { qrPayload } from "@/domain/stock/qr";
import { labelQueue, unitsForLabels, type UnitRow } from "@/domain/queries/units";
import { company } from "@/config/company";
import { Button } from "@/components/ui/button";
import { PrintBar } from "./print-bar";

export const metadata = { title: "طباعة ملصقات" };

const PER_SHEET = 24; // A4, 3 × 8

async function qrSvg(payload: string) {
  return QRCode.toString(payload, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
}

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ units?: string; queue?: string; skip?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "labels.print");
  if (!(await labelsEnabled(prisma))) {
    // DECISIONS 105: the pieces carry no labels yet; the queue keeps every new unit for later.
    return (
      <main className="mx-auto max-w-xl px-4 py-10">
        <Link href="/" className="text-ink-2 hover:text-ink">رجوع</Link>
        <h1 className="mt-3 mb-2 text-2xl">طباعة ملصقات</h1>
        <p className="mb-4 text-ink-2">الملصقات والسيريال مقفولين دلوقتي، فمفيش طباعة. لما يتفتحوا من الإعدادات هتلاقي ملصقات كل القطع اللي اتسجلت مستنياك هنا.</p>
        {can(actor, "admin.settings") ? <Button asChild><Link href="/admin/settings">افتح الإعدادات</Link></Button> : null}
      </main>
    );
  }
  const sp = await searchParams;
  const ids = (sp.units ?? "").split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 480);
  const fromQueue = sp.queue === "1";
  const units: UnitRow[] = fromQueue ? await labelQueue(480) : await unitsForLabels(ids);
  const skip = Math.min(Math.max(Number(sp.skip ?? 0) || 0, 0), PER_SHEET - 1);

  if (!units.length) {
    const queued = fromQueue ? [] : await labelQueue(480);
    return (
      <main className="mx-auto max-w-xl px-4 py-10">
        <Link href="/" className="text-ink-2 hover:text-ink">رجوع</Link>
        <h1 className="mt-3 mb-2 text-2xl">طباعة ملصقات</h1>
        {queued.length ? (
          <>
            <p className="mb-4 text-ink-2">في {queued.length} قطعة مستنية ملصق (قطع جديدة من المصنع أو رصيد افتتاحي).</p>
            <Button asChild variant="primary"><Link href="/labels?queue=1">اطبع ملصقات الطابور</Link></Button>
          </>
        ) : (
          <p className="text-ink-2">مفيش قطع مستنية ملصقات. تقدر تطبع ملصق أي قطعة من صفحتها.</p>
        )}
      </main>
    );
  }

  const cells: (UnitRow | null)[] = [...Array<null>(skip).fill(null), ...units];
  const sheets: (UnitRow | null)[][] = [];
  for (let i = 0; i < cells.length; i += PER_SHEET) sheets.push(cells.slice(i, i + PER_SHEET));
  const svgs = new Map(await Promise.all(units.map(async (u) => [u.id, await qrSvg(qrPayload(u.serial, u.qrToken))] as const)));

  return (
    <>
      <style>{`
        @page { size: A4; margin: 0; }
        .sheet { width: 210mm; height: 297mm; display: grid; grid-template-columns: repeat(3, 70mm); grid-template-rows: repeat(8, 37.125mm); background: #fff; margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0,0,0,.15); break-after: page; }
        .label { box-sizing: border-box; padding: 3mm; display: flex; gap: 2.5mm; align-items: center; overflow: hidden; color: #1C1917; }
        .label .qr { width: 26mm; height: 26mm; flex-shrink: 0; }
        .label .qr svg { width: 100%; height: 100%; }
        @media print { .sheet { box-shadow: none; margin: 0; } body { background: #fff; } }
      `}</style>
      <PrintBar unitIds={units.map((u) => u.id)} count={units.length} sheets={sheets.length} skip={skip} />
      <div className="py-4 print:py-0">
        {sheets.map((sheet, si) => (
          <section key={si} className="sheet" aria-label={`صفحة ${si + 1}`}>
            {sheet.map((u, i) =>
              u ? (
                <div key={u.id} className="label">
                  <div className="qr" dangerouslySetInnerHTML={{ __html: svgs.get(u.id) ?? "" }} />
                  <div className="min-w-0 flex-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={company.logoPath} alt={company.nameAr} style={{ height: "5mm", width: "auto" }} />
                    <p dir="ltr" className="mt-[1mm] text-end font-mono text-[13pt] font-bold leading-tight">{u.serial}</p>
                    <p className="text-[8.5pt] font-bold leading-tight">{u.pieceSku.pieceType.nameAr}</p>
                    <p className="text-[8pt] leading-tight">{u.pieceSku.variant.model.nameAr} — {u.pieceSku.variant.finish.nameAr}</p>
                  </div>
                </div>
              ) : (
                <div key={`e${i}`} className="label" />
              ),
            )}
          </section>
        ))}
      </div>
    </>
  );
}
