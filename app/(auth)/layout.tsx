import Image from "next/image";
import { company } from "@/config/company";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <Image
        src="/brand/grand-logo.png"
        alt={company.nameAr}
        width={160}
        height={49}
        priority
        className="mb-8 h-auto w-[160px]"
      />
      <div className="w-full max-w-sm rounded-[10px] border border-sand bg-surface p-6">{children}</div>
    </main>
  );
}
