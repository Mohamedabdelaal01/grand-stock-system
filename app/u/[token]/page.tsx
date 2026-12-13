import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

/** Target of the QR on every label: opens the unit for a signed-in user. */
export default async function QrRedirect({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(token)) notFound();
  await requireUser(`/u/${token}`);
  const u = await prisma.stockUnit.findUnique({ where: { qrToken: token.toLowerCase() }, select: { id: true } });
  if (!u) notFound();
  redirect(`/units/${u.id}`);
}
