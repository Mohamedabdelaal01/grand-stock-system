import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { availableReports, isReportKind, REPORTS, reportDoc } from "@/domain/reports";
import { ReportView } from "@/components/domain/report-view";

export async function generateMetadata({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  return { title: isReportKind(kind) ? `تقرير ${REPORTS[kind]}` : "التقارير" };
}

export default async function ReportPage({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor();
  const { kind } = await params;
  if (!isReportKind(kind) || !(await availableReports(actor)).includes(kind)) notFound();
  const sp = await searchParams;
  const query = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const doc = await reportDoc(actor, kind, query);
  return <ReportView doc={doc} base={`/reports/${kind}`} />;
}
