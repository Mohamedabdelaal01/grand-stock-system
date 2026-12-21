"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { loadDemoContractsAction } from "@/app/actions/admin";
import type { DemoLoadResult } from "@/domain/admin/demo-load";

/** Owner 2026-12-21: fill the demo with random contracts over the coming weeks and see what happens. */
export function DemoLoad() {
  const [count, setCount] = useState("40");
  const [spread, setSpread] = useState("30");
  const [result, setResult] = useState<DemoLoadResult | null>(null);
  const load = useAction(loadDemoContractsAction, { success: (o: DemoLoadResult) => `اتسجّل ${o.created} عقد تجربة`, onSuccess: (o: DemoLoadResult) => setResult(o) });
  return (
    <Card className="mt-6" data-testid="demo-load">
      <CardBody>
        <p className="mb-1 font-medium">املى الديمو بعقود تجربة</p>
        <p className="mb-3 text-[15px] text-ink-2">
          عقود عشوائية من كل الفروع: استاندر (من المخزن والناقص)، وتصنيع خاص، ومعروض. البيّاع بيكتب العقد ومدير الفرع بيوافق، والمواعيد متفرقة على الأيام الجاية. أرقامها بتبدأ بـ TST.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="عدد العقود (لحد 150)" htmlFor="dl-count">
            <Input id="dl-count" value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" dir="ltr" className="num w-24" />
          </Field>
          <Field label="المواعيد متفرقة على (يوم)" htmlFor="dl-spread">
            <Input id="dl-spread" value={spread} onChange={(e) => setSpread(e.target.value)} inputMode="numeric" dir="ltr" className="num w-24" />
          </Field>
          <Button variant="primary" className="mb-4" disabled={load.pending} onClick={() => void load.run({ count: Number(count), spreadDays: Number(spread) })}>
            {load.pending ? "بيسجّل… استنى دقيقة" : "املى الديمو"}
          </Button>
        </div>
        {result ? (
          <div className="mt-2 space-y-1 rounded-[10px] border border-sand bg-band/40 p-3 text-[15px]" data-testid="demo-load-result">
            <p>
              اتسجّل <b className="num">{result.created}</b> عقد: <span className="num">{result.far}</span> بعيد، <span className="num">{result.withMade}</span> فيه تصنيع خاص، <span className="num">{result.withDisplay}</span> فيه معروض.
              {result.failed ? <> ما اتسجّلش <span className="num">{result.failed}</span>.</> : null}
            </p>
            {result.wood ? (
              <p>
                مصنع الخشب: آخر شغل في الطابور يوم <span className="num">{result.wood.lastDay ?? "—"}</span>، فيه <span className="num">{result.wood.fullDays}</span> يوم مليان في الشهر الجاي، و
                <span className="num">{result.wood.late}</span> طلب هيخلص بعد المطلوب.
              </p>
            ) : null}
            <p>عقود مفتوحة متوقع تتأخر عن ميعاد العميل: <b className="num">{result.lateContracts}</b></p>
            {result.errors.length ? <p className="text-ink-2">أسباب اللي ما اتسجّلش: {result.errors.join(" — ")}</p> : null}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
