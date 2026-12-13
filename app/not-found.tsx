import Link from "next/link";
import Image from "next/image";
import { company } from "@/config/company";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <Image src={company.logoPath} alt={company.nameAr} width={140} height={43} className="h-auto w-[140px]" />
      <h1 className="text-2xl">الصفحة دي مش موجودة</h1>
      <p className="text-ink-2">يمكن اللينك قديم أو الحاجة دي مش من صلاحيتك.</p>
      <Button asChild variant="primary"><Link href="/">ارجع للرئيسية</Link></Button>
    </main>
  );
}
