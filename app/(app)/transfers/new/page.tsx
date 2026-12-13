import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/domain/page";
import { NewTransferForm } from "./form";

export const metadata = { title: "تحويل جديد" };

export default async function NewTransferPage() {
  const actor = await requireActor();
  if (!can(actor, "transfer.manage")) redirect("/transfers");
  const locations = await prisma.location.findMany({
    where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } },
    orderBy: [{ type: "desc" }, { sort: "asc" }],
    select: { id: true, nameAr: true, type: true },
  });
  return (
    <>
      <PageHeader back={{ href: "/transfers", label: "التحويلات" }} title="تحويل جديد" subtitle="بعد ما تعمله هتمسح القطع اللي خارجة" />
      <NewTransferForm locations={locations} />
    </>
  );
}
