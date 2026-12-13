"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl">حصلت مشكلة</h1>
      <p className="text-ink-2">ما فيش حاجة اتسجلت غلط. جرّب تاني، ولو المشكلة فضلت كلّم مدير السيستم.</p>
      {error.digest ? <p className="text-[14px] text-ink-3">كود المشكلة: <bdi dir="ltr" className="font-mono">{error.digest}</bdi></p> : null}
      <div className="flex gap-2">
        <Button variant="primary" onClick={reset}>جرّب تاني</Button>
        <Button asChild><Link href="/">الرئيسية</Link></Button>
      </div>
    </main>
  );
}
